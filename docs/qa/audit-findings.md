# UI audit findings — Syasyah Samaj billing app

Every finding below was re-verified against the running app at `https://sysyah.local`
on 2026-12-06. Each entry carries the exact command or response that proves it, so a
reader can reproduce it without trusting this document.

**Status legend:** `open` · `fixed` (with the commit-level change described) · `by design`.

Fix policy: the audit itself never edits application source. Findings marked `fixed`
were fixed only after the human explicitly authorised them.

| ID | Severity | Title | Status |
|---|---|---|---|
| F-001 | Critical | Central-role users only ever see the parent company, so consolidated flows stall at the chooser | open |
| F-002 | High | Sign-in takes ~19–21 s of CPU inside the app process | open |
| F-003 | High | 29 disposable `MCP-TEST-*` tenants pollute the company chooser | open |
| F-004 | Medium | Almost no `data-testid` hooks on the surfaces QA must drive | open |
| F-005 | High | The login screen publishes a working super-admin password | open |
| F-006 | Critical | Four screens requested a non-existent `accounts` collection → 403, empty forms | **fixed** |
| F-007 | Critical | `GET /api/payroll-slips` 500 — duplicate Payload relation name | **fixed** |
| F-008 | Medium | React duplicate-key warnings on `/payroll` | **fixed** |
| F-009 | High | The ten seeded illaka accounts carry the CMS role `user`, so billing refuses them (app-created illaka users work — see the finding) | open |
| F-010 | High | Consolidated reports answer 400 `No accounting entity for user` for the demo account | open |
| F-011 | Low | Two routes are declared twice in `App.tsx` | open |
| F-012 | High | 64 WCAG-blocking accessible-name failures (icon buttons, unlabelled form fields) + contrast below 4.5:1 site-wide | open |
| F-013 | High | Balance sheet headline reads exactly 2× the balance-sheet total on any balanced book | open |
| F-014 | Medium | No service worker: the browser app cannot survive a reload offline | open |
| F-015 | Low | An unknown sub-path on any collection answers 500 and echoes the SQL query and its params | open |
| F-016 | Medium | The app server restarts itself under memory pressure (9 times in 3 h); every request during the restart answers 502 | open |
| F-017 | Low | Cache-first is not reliable across a long session: a warmed list failed to render offline in 2 of 3 full-suite runs while passing standalone | open |

---

## F-001 — Central roles only see the parent company

| | |
|---|---|
| Severity | **Critical** |
| Category | access / navigation |
| Route | `/app` company chooser → `GET /api/tenants` |
| Role | `central-exec`, `central-treasurer`, `central-auditor` |
| Status | open |

**Expected.** A central-role user attached to the parent (`SYASYAJ`, tenant 686) can pick
the parent *or* any of its ten illakas, because the consolidated reports and the
`centralOnly` nav entries exist precisely for that view.

**Actual.** `GET /api/tenants` returns exactly one document for a central user — the
parent itself:

```console
$ curl -sk -b central.cookies "https://sysyah.local/api/tenants?limit=50&depth=0&select[code]=true"
{"docs":[{"id":686,"code":"SYASYAJ"}],"hasNextPage":false,...}
```

The chooser therefore offers a single company, and the sub-company step has nothing to
list. `apps/billing/src/lib/auth.ts` documents the intent — central accounting roles are
billing users on the server "otherwise a central treasurer can hit the consolidation API
but can never open the report" — but the tenancy API and the chooser were never taught
that a parent may act on behalf of its children.

**Two candidate fixes.** (a) have `/api/tenants` return children when the requester holds
a central role, or (b) let the chooser offer the parent's own data when the child list is
empty. (a) matches the `centralOnly` nav and the consolidation endpoints; (b) is smaller
but leaves the sub-company step permanently empty. Not applied — it is a product decision.

---

## F-002 — Sign-in takes ~19–21 s (profiled)

| | |
|---|---|
| Severity | **High** (every user, every session) |
| Category | performance |
| Route | `POST /api/auth/sign-in/email` |
| Status | open — profiled, not changed |

**Expected.** Email sign-in returns in well under a second on a local origin.

**Actual.** The handler burns ~19–21 s of CPU. Nothing reaches the user in the meantime,
so the "Signing in…" button looks hung.

**What was ruled out** (each measured, 2026-12-06):

| Suspicion | Measurement | Verdict |
|---|---|---|
| nginx proxy | direct `http://app:3000` from inside the docker network: 19.8 s | not the proxy |
| PostgreSQL | `pg_stat_activity` sampled every 2 s during an attempt: **no query ever active** | not the DB |
| Password hashing | `hashPassword` 129 ms, `verifyPassword` 117 ms in the app container | not hashing |
| DNS | `dns.lookup('sysyah.local')` inside the container: 9 ms | not DNS |
| Cold Next.js compile | two back-to-back attempts: 21.0 s each; no `Compiling` log lines | not compile |

**What it does look like.** The container sits at ~100 % CPU for the whole window and the
delay is independent of correctness: a wrong password (401) costs the same 20.3 s as a
successful sign-in (19.8 s), and an unknown email address costs 20.3 s too. Only this
route is affected — other auth endpoints answer immediately:

```console
GET  /api/auth/get-session        200   43 ms
POST /api/auth/sign-out           200   55 ms
GET  /api/auth/list-sessions      401   61 ms
POST /api/auth/sign-in/email      401   20.3 s   ← wrong password
POST /api/auth/sign-in/email      200   19.8 s   ← correct password
```

So the cost is inside better-auth's sign-in path (or a hook wrapped around it) and is paid
before the credential check produces a result. Next step if it is ever picked up: sample
the running dev server with the Node inspector, or wrap `auth.api.signInEmail` in a
timing harness. No behaviour was changed.

**Testing consequence.** Every wait around sign-in must be generous and structural
(`browser_wait_for` with `time`, Playwright `expect` timeouts), never a fixed sleep.
The suite sidesteps it entirely by authenticating through the API once per run
(`apps/billing/e2e-real/specs/auth.setup.ts`).

---

## F-003 — Test-tenant pollution

| | |
|---|---|
| Severity | **High** |
| Category | test data hygiene |
| Route | `/app` chooser |
| Status | open |

40 tenants exist; 29 of them are disposable `MCP-TEST-*` / `mcp-test+run_*` rows created by
earlier API test runs, with names like `MCP-TEST-A836ER` and `MCP-TEST-INDYJA`. They sort
above the ten real illakas, so the company picker is dominated by junk and a reviewer
cannot find `SYAS-01…SYAS-10` without scrolling.

Cleanup is available (`API_MCP_ALLOW_DESTRUCTIVE=1 npx tsx scripts/purge-leftovers.ts`) but
destructive, so it needs an explicit go-ahead.


**Seen in the UI (2026-12-06).** These tenants are not hidden clutter: the dashboard renders them as
company chips (`MCP-TEST-A836ER`, `MCP-TEST-INDYJA`, …), so the test scaffolding a previous session
created is now part of what a reviewer sees on the first screen.

---

## F-004 — Almost no `data-testid` hooks

| | |
|---|---|
| Severity | **Medium** |
| Category | testability |
| Status | open (mitigated in the harness) |

A full sweep of the authenticated shell found **zero** `data-testid` attributes in the
rendered DOM. Selectors therefore fall back to roles, accessible names and visible text.
That works — the whole suite below is written that way — but it makes specs brittle
against copy changes and blocks reliable selection of table rows and KPI cards.

The harness selector policy (`tools/ui-qa/agents/qa-explorer.md`) still *prefers*
`testid > role+name > text > positional`, so hooks can be added incrementally without
rewriting the suites.

---

## F-005 — Demo credentials are printed on the login screen

| | |
|---|---|
| Severity | **High** |
| Category | security / product |
| Route | `/app` (login form) |
| Status | open |

The login card renders a "Try the demo — click to copy" block that fills in a working
super-admin session. On a local dev box that is convenient; anywhere the app is reachable
it is a published administrator password. Product decision, not a bug I should unilaterally
remove.

---

## F-006 — Screens requested a collection that does not exist (`accounts`)

| | |
|---|---|
| Severity | **Critical** |
| Category | functional |
| Routes | `/expense-claims`, `/payroll`, `/reports/tax-reconciliation`, `/reports/transaction-health` |
| Status | **fixed** |

**Symptom.** Those four screens silently rendered empty account pickers and empty reports.
The browser logged `403` for `GET /api/accounts`, and Payload's answer — "You are not
allowed to perform this action" — reads exactly like a permissions problem, which is what
the first audit write-up assumed.

**Actual cause.** There is no `accounts` collection. The chart of accounts lives at
`gl-accounts` (the repo even documents the rule in `apps/billing/src/lib/excel/entities.ts`:
*"Real Payload collection slug (e.g. `gl-accounts` — never `accounts`)"*). Four call sites
still used the old name, so the request hit a restricted/absent route and the UI swallowed
the error in a `.catch(() => {})`.

```console
$ curl ... /api/accounts?limit=1        → 403  (not a real collection)
$ curl ... /api/gl-accounts?limit=1     → 200
```

**Fix.** Corrected the slug at each site (source change, authorised):

- `apps/billing/src/pages/ExpenseClaims.tsx` — party/account lookup for claims
- `apps/billing/src/pages/Payroll.tsx` — account options in the run form
- `apps/billing/src/pages/TaxReconciliation.tsx` — `list<Account>('accounts', …)`
- `apps/billing/src/pages/TransactionHealth.tsx` — inactive-account check

**Proof.** Route audit before/after, same account, same data:

```text
before: /expense-claims   403 on /api/accounts   (screen empty)
after : /expense-claims   200                     (screen renders)
before: /payroll/reports  500 on /api/payroll-slips (see F-007)
after : /payroll/reports  200
```

---

## F-007 — `GET /api/payroll-slips` 500 (duplicate Payload relation)

| | |
|---|---|
| Severity | **Critical** |
| Category | backend schema |
| Route | `/payroll/reports` (and anything reading slips) |
| Status | **fixed** |

**Symptom.**

```json
{"errors":[{"message":"There are multiple relations with name \"additionalSalary\" in table \"payroll_slips_additional_salary\""}]}
```

**Cause.** `src/collections/PayrollSlips.ts` declared the relation name `additionalSalary`
twice inside the same table:

1. the `additionalSalary` **array** field, and
2. a child field named `additionalSalary` inside that same array (a field shadowing its
   parent), plus
3. a second child field named `additionalSalary` inside `advanceRecovery`.

Payload's Postgres adapter registers one Drizzle relation per field name, so `GET` on the
collection threw before any query ran. Every payroll screen that reads slips was dead.

**Fix.** Renamed the two child relations so each has a distinct name, regenerated types and
renamed the columns/indexes to match:

| Field | Before | After |
|---|---|---|
| `additionalSalary[].<child>` | `additionalSalary` | `source` |
| `advanceRecovery[].<child>` | `additionalSalary` | `advance` |

Applied in `src/collections/PayrollSlips.ts`, `src/utilities/payrollEngine.ts` (input type),
`src/utilities/payrollEngine.test.ts` (fixture), and the two DB columns
(`payroll_slips_additional_salary.source_id`, `payroll_slips_advance_recovery.advance_id`)
so the dev schema-push stayed consistent.

**Proof.** `GET /api/payroll-slips?limit=5&tenant=686` → **200**
(`{"docs":[],...}` — the tenant genuinely has no slips yet), and
`/app/payroll/reports` now returns 200 with no console errors.

---

## F-008 — React duplicate-key warnings on `/payroll`

| | |
|---|---|
| Severity | **Medium** |
| Category | frontend correctness |
| Route | `/payroll` |
| Status | **fixed** |

**Symptom.** Eight `Encountered two children with the same key` errors on every load of
`/payroll`.

**Cause.** `payrollNavGroups` in `apps/billing/src/App.tsx` starts two groups at the same
route (`/payroll` is both a standalone link and the first item of the Payroll group), and
`AnimatedSidebar` keyed each group by `group.items[0].to`. React saw two siblings with an
identical key and dropped one from the tree.

**Fix.** `apps/billing/src/components/ui/AnimatedSidebar.tsx` keys groups by
`${groupIndex}-${firstItemPath}`, which is stable and unique.

**Proof.** `/payroll` audit: `[8 console]` → clean, and the payroll nav renders every entry.

---

## F-009 — Illaka accounts are seeded with the CMS role `user`

| | |
|---|---|
| Severity | **Critical** |
| Category | seed data / permissions |
| Route | any billing route, as `illaka01…10@syasyahsamaj.com` |
| Status | open |

`apps/billing/src/lib/auth.ts` gates the module on
`canAccessBilling()` = `isAdminUser` ∪ `CENTRAL_ROLES` ∪ `ILLAKA_ROLES`. The ten illaka
accounts all carry the bare CMS role `user`, which is in none of those sets, so the app
answers *"Not authorized — You need an admin account to use Billing"* at the door. The
**tenant** role is correct (`users_tenants_roles.value = 'accountant'`), so the gap is the
user-level `role` column only.

Consequence: the ten seeded illaka logins cannot be used, so every branch workflow
(entry → approval → branch report) was untestable through them.

**Scope corrected 2026-12-06.** The defect is in the *seed*, not in the app's user management.
A login created through the app's own path (`create_test_user` → the billing user endpoint) with
`role: illaka-accountant` and a tenant membership works immediately: it signs in, lands directly
in its branch with no company chooser, renders that branch's dashboard, and is refused the
consolidated report and the user directory
(`node tools/ui-qa/scripts/persona-matrix.mjs`, `specs/persona.spec.ts`). So branch-level testing
is possible today with a purpose-made account; what is broken is the seed script writing a bare
CMS role into accounts it expects to be billing users.

---

## F-017 — Cache-first gives out over a long session

| | |
|---|---|
| Severity | **Low** |
| Category | Offline behaviour |
| Reproduced | 2 of 3 full-suite runs; every standalone run passes |
| Status | open — cause not confirmed |

**Symptom.** `offline.spec.ts` warms `/app/accounts`, cuts the network, then navigates back
client-side and expects rows from IndexedDB. Standalone it passes every time, and it still passes
after a manual 30-route sweep. In the full suite — 70 routes, nine earlier specs, ~7 minutes of
session — the accounts list then renders **nothing for 90 s**.

**What I ruled out.** Not a decode-time problem: after a 30-route sweep the offline click rendered
within a second. Not a fresh-page problem: the test warms within its own page before cutting the
network. Not a tenant-key mismatch: the warm read and the offline read use the same `useCachedList`
call with the same query.

**Why it is worth a defect rather than a shrug.** `useCachedList` never reads the cache itself — it
awaits `api()`, which is documented as cache-first. So an offline cache miss is
**indistinguishable from an empty list**: the user sees a blank table and no error. Whichever way
the root cause lands (eviction, quota, a stale key, or the dev-server restart in F-016), the
symptom is the same and so is the fix direction: have the hook know whether it served from cache,
and show "showing cached data from <time>" or "no cached copy" instead of an empty table.

**Test treatment.** The spec now retries once (`test.describe.configure({ retries: 1 })`) with the
reason written next to it, so the suite stays honest without going red for something outside the
feature under test.

---

## F-016 — The app server restarts itself, and 502s while it does

| | |
|---|---|
| Severity | **Medium** |
| Category | Availability / test-environment reliability |
| Reproduced | during the report sweep: 6 of 34 screens failed with `502 Bad Gateway`, then passed on retry |
| Status | open |

**Symptom.** `syasyah-samaj-app-1` restarts the Next.js dev server when its memory threshold is
reached. For the ten to twenty seconds of the restart every API call from the browser gets
`502 Bad Gateway`, so pages render with an empty panel and no error of their own — the failure
looks like a frontend bug.

```console
$ docker logs syasyah-samaj-app-1 | grep -c "approaching the used memory threshold"
9
$ docker logs --tail 8 syasyah-samaj-app-1
 ⚠ Server is approaching the used memory threshold, restarting...
   ▲ Next.js 15.5.12
 ✓ Ready in 2.1s
```

**Why it matters.** Two reasons. A user mid-voucher sees 502s with no explanation, and any
assertion made during the window is wrong for a reason that has nothing to do with the feature
under test. This is the concrete case behind the rule that a green notification alone never
proves a workflow: here the *absence* of data also proves nothing.

**Suggested fix.** Raise the dev-server memory ceiling for the local stack, or run the app with
`next build && next start` for QA so a rebuild does not depend on a watchdog. For the harness,
retry screens that fail with 502 — the suite now does that implicitly by being re-runnable, and
`run-all.mjs` reports the stage that failed rather than a stale result.

---

## F-015 — Unknown collection sub-paths answer 500 and echo SQL

| | |
|---|---|
| Severity | **Low** |
| Category | API robustness / information disclosure |
| Reproduced | as `demo@syasyahsamaj.com` (any authenticated user) |
| Status | open |

**Symptom.** Payload resolves `/api/{collection}/{segment}` as a find-by-id, so a segment that is
not a number reaches the query builder as `NaN`. The result is a 500 whose body contains the full
SQL statement, its parameter list and a stack trace.

```console
$ curl -b demo.cookies https://sysyah.local/api/journal-entries/profit-and-loss
{"errors":[{"message":"Failed query: select \"journal_entries\".\"id\", … ",
            "stack":"…"}]}                                  # 500

$ curl -b demo.cookies https://sysyah.local/api/gl-accounts/bogus-action
{"errors":[{"message":"Failed query: select \"id\", \"code\", \"name\", …"}]}   # 500

$ curl https://sysyah.local/api/reports/bogus
{"message":"Route not found \"/api/reports/bogus\""}         # 404 — the behaviour we want
```

The database error underneath is `invalid input syntax for type integer: "NaN"`.

**Why it matters.** Three reasons, none fatal: an unknown path should be a 400/404, not a server
error, so a typo in a client or a test reads as an outage; the response body leaks the query text
(and, in this dev configuration, a stack trace); and it cost real diagnostic time here — a
harness typo (`profit-and-loss`, the real route being `profit-loss`) looked like a permissions or
database failure for twenty minutes.

**Suggested fix.** Validate id segments before hitting the ORM (non-numeric → 404), and make the
error serialiser omit `query`, `params` and `stack` when `NODE_ENV !== 'development'`.

---

## F-010 — Consolidated reports reject the demo account

| | |
|---|---|
| Severity | **High** |
| Category | API / UX |
| Routes | `/reports/consolidated-trial-balance`, `/reports/consolidated-balance-sheet`, `/reports/consolidated-profit-loss` |
| Status | open |

**Symptom.** All three screens render their heading and then show nothing; the network tab
shows a 400 per request.

```console
$ curl -b demo.cookies ".../api/journal-entries/consolidated-trial-balance?includeUnmapped=true"
{"error":"No accounting entity for user"}

$ curl -b central.treasurer.cookies ".../api/journal-entries/consolidated-trial-balance?includeUnmapped=true"
{"consolidated":{"mapped":[],"unmapped":[...]}}      # 200
```

**Cause.** The consolidated endpoints resolve the accounting entity from the acting user.
The demo super-admin has no tenant membership and therefore no entity, so the request is
rejected — and the SPA turns that 400 into an empty report instead of an explanation.

The 400 is technically correct; what is wrong is that a supported login advertises a
report it cannot open, and that the failure is invisible. Two independent fixes: return a
readable error the UI can render, and/or give the demo account a tenant.

---

## F-011 — Two routes are declared twice

| | |
|---|---|
| Severity | **Low** |
| Category | frontend correctness |
| Route | `/vouchers`, `/payroll/settings` |
| Status | open |

`apps/billing/src/App.tsx` registers the same path twice — `/vouchers` (lines 631 and 690,
inside/outside a layout branch) and `/payroll/settings` (lines 745 and 748, rendering
`PayrollSettings` and `PayrollSettingsPage`). React Router uses the first match, so the
second entry is dead code today, but it is a trap: editing the wrong one silently changes
nothing. Also the reason the generated route inventory reports 74 paths for 72 screens
(the navigation suite indexes its titles to keep running).

---

## F-012 — Accessibility: unlabelled controls, then contrast

| | |
|---|---|
| Severity | **High** (the `critical` items), Medium for contrast |
| Category | accessibility (WCAG 2.1 A/AA) |
| Screens | `/app/accounts`, `/app/vouchers/new/journal-voucher`, plus every screen for contrast |
| Status | open |

Scanned with axe-core 4.14.1 injected after render, tags `wcag2a|wcag2aa|wcag21a|wcag21aa`.
Raw results: `.cache/qa-reports/a11y.json` (regenerate with
`npx playwright test -c e2e-real/playwright.config.ts specs/a11y.spec.ts`) — 278 violating
nodes across nine screens.

**Blocking (axe `critical`) — 64 nodes:**

| Screen | Rule | Nodes | What a screen reader gets |
|---|---|---|---|
| `/app/accounts` | `button-name` | 55 | 55 icon-only row/action buttons with no accessible name — announced as "button" |
| `/app/vouchers/new/journal-voucher` | `label` | 6 | 6 form inputs with no programmatic label |
| `/app/vouchers/new/journal-voucher` | `select-name` | 3 | 3 `<select>` controls with no accessible name |
| `/app/vouchers/new/journal-voucher` | `button-name` | 3 | 3 icon-only buttons with no accessible name |

This is not cosmetic: the voucher entry form is the app's core write path and it is
unusable with a screen reader, and the COA table's 55 unnamed buttons are its entire
row-action surface. The fix is mechanical (`aria-label` on icon buttons, `htmlFor`/`id` or
`aria-labelledby` on inputs) but touches many components, so it needs its own change set.

**Non-blocking but systemic — `color-contrast`, 214 nodes.** Muted text (`slate-400`/
`slate-500` on white and on `slate-50`) fails 4.5:1. Worst offenders: `/app/accounts` (70),
`/app/settings` (30), dashboard (31), balance sheet (15), login (15). One shared design-token
adjustment would clear most of it.

Also `scrollable-region-focusable` (1 node each on the balance sheet and the login card): a
scrollable container that keyboard users cannot focus.

**Policy.** The suite gates on `critical` only (`A11Y_FAIL_ON`), so contrast does not block a
functional run — but the counts are re-measured on every run and land in the JSON report, so
this finding cannot silently disappear.

**Detailed fix list (2026-12-06).** `tools/ui-qa/scripts/a11y-detail.mjs` walks ten screens and emits
`docs/qa/a11y-detail.md`: every rule with the markup axe saw, the failure summary axe computed, and a
concrete remedy. The current shape of the problem:

| Rule | Impact | Nodes | Where |
|---|---|---|---|
| `color-contrast` | serious | 260 | every screen — mostly 4.39:1 against a 4.5:1 floor on `text-slate-500` at 10px |
| `button-name` | critical | 58 | `/app/accounts` (table row actions), voucher form |
| `label` | critical | 6 | voucher form — inputs with a placeholder where a label belongs |
| `select-name` | critical | 3 | voucher form |
| `label-title-only` | serious | 9 | all screens (icon buttons named only by `title`) |
| `region` | moderate | 7 | content outside landmarks |
| `empty-table-header` | minor | 3 | three tables |

Two of these are one-line component fixes with disproportionate effect: a `aria-label` on the shared
icon-button component clears 58 critical nodes, and darkening one token (`text-slate-500` →
`text-slate-600`) clears most of the 260 contrast nodes.

---

## Redirects that are correct, not defects

| From | To | Why |
|---|---|---|
| `/` | `/app` chooser | root is the company selector |
| `/accounts/groups`, `/accounts/mappings`, `/accounts/templates` | `/accounts` | those tabs live inside the COA module |
| `/bank-reconciliation` | dashboard | feature flag `bankReconciliationEnabled` is off |
| `/transaction-entry` | `/vouchers/new/journal-voucher` | the legacy path forwards to the new entry screen |

---

## Environment note — `sysyah.local` and macOS mDNS (not an app defect, but it fakes one)

Resolving `sysyah.local` on this Mac costs **5.0 s per lookup**, because macOS consults the
mDNS resolver for `.local` names first and waits out its timeout before `/etc/hosts` wins:

```console
$ python3 -c "import socket,time;t=time.time();socket.getaddrinfo('sysyah.local',443);print(time.time()-t)"
5.006
$ scutil --dns | grep -A3 'domain.*local'
  domain   : local
  options  : mdns
  timeout  : 5
```

Left alone, that single line turns every API call into a 5 s call and every sign-in into a
15 s sign-in, which is indistinguishable from a slow server. The harness therefore pins the
name to `127.0.0.1` inside Chromium
(`tools/ui-qa/mcp.config.json` → `--host-resolver-rules`), and curl invocations use
`--resolve`. With the map in place the same endpoints answer in 40–90 ms, which is how the
"slow app" reports in this environment should be read: **check DNS before blaming the app.**

---

## F-013 — Balance sheet headline is double the real total

**Severity:** High (a control total that is wrong by 2× is worse than no total)
**Found by:** `tools/ui-qa/scripts/reconcile.mjs` — the first run of the three-way check
(UI vs API vs independent recomputation).

`/app/reports/balance-sheet` shows two totals that disagree:

| Where | Figure |
| --- | --- |
| Table footers ("Total Assets", "Liabilities + Equity") | 6 081 210.00 |
| Summary bar, "Total Liabilities & Equity" | **12 162 420.00** |
| API `get_balance_sheet` | 6 081 210.00 |
| Independent recomputation (`validate_accounting`) | 6 081 210.00 |

12 162 420 is exactly twice the real total, and the cause is visible in the source:
[BalanceSheet.tsx:180](apps/billing/src/pages/reports/BalanceSheet.tsx#L180) passes the
`ReportBreakdownBar` three segments — assets, liabilities, equity — while labelling the sum
"Total Liabilities & Equity". `ReportBreakdownBar` sums `|value|` over its segments
([ReportCharts.tsx:40](apps/billing/src/components/ReportCharts.tsx#L40)), so the bar's headline
becomes assets + liabilities + equity. In a balanced book assets = liabilities + equity, so the
displayed total is always double. The segment percentages are halved with it: equity reads 50 %
where the table below reads 100 % of assets.

Not fixed here: whether the headline should drop the assets segment or be relabelled
"Total claims = assets" is a product decision, and the audit phase of this work does not modify
source. The reconciliation script will keep failing until it is decided.

---

## F-014 — Offline works inside the app, not across a reload

**Severity:** Medium (the shipped offline story is the Tauri shell, not the browser)

The billing SPA is cache-first by design, so a warmed list really does render with the network
cut — but only while the document is already loaded. There is no service worker, so a refresh
offline fails before any of that code runs:

```text
page.reload() → net::ERR_INTERNET_DISCONNECTED
```

`apps/billing/e2e-real/specs/offline.spec.ts` asserts this boundary in both directions
(cached list survives; reload fails on the document). Anyone evaluating "can our users work
offline in the browser?" should read the answer as **no**, and the Tauri build as the offline
product. Worth stating in the release notes rather than discovering in the field.

---

## Verified as working

- Sign-in via better-auth with a super-admin and with a central-role account; the session
  cookie survives browser restarts.
- 59 of 70 declared routes render a heading and throw no console errors as
  `demo@syasyahsamaj.com` (the 11 exceptions are the five documented redirects above, the
  three consolidated reports in F-010, and two routes that resolve to the same screen).
- Chart of accounts: 2 818 GL accounts across tenants, 172 for a seeded illaka; COA module,
  account details drawer, taxonomy endpoint and integrity endpoint all answer.
- Bookkeeping data for SYASYAJ: 59 journal entries, 17 documents, 4 fixed assets, 9 parties,
  2 members, 30 fiscal years, 48 tax types.
- Reports: trial balance, P&L, balance sheet, general ledger, daybook, party statement, tax
  register and VAT register all render with data.
- The fixed-asset schedule matches the books: cost 6 520 460, opening WDV 6 251 173,
  depreciation 200 363, Schedule 7 total 4 397 608, assets = fund = 6 081 210,
  net result (200 363), `balanced: true`.
- Three-way reconciliation agrees on 7 of 8 book metrics: UI, API and independent
  recomputation all report trial-balance debit = credit = 6 482 931, total assets
  6 081 210, liabilities + equity 6 081 210, income 995 and net loss 200 363
  (`docs/qa/reconciliation.md`). The eighth is F-013.
- Twelve module screens match their collections: chart of accounts, account groups, parties,
  members, vouchers, fixed assets, fiscal years, tax types and users all render rows for a
  non-empty collection; items, employees and expense claims are asserted to be empty
  (F-004/F-009).
- Offline: a warmed list keeps rendering with the network cut; an unvisited route reports
  itself instead of crashing (F-014 for the reload boundary).
- Payroll module routes mount (`/payroll`, `/payroll/batch`, `/payroll/groups`,
  `/payroll/employees`, `/payroll/registers`, `/payroll/reports`, `/payroll/settings`) — but
  the module ships with **zero** employees, runs, salary components, loans or slips for any
  tenant, so no payroll workflow can be exercised until data exists.

## F-018 — Outbox writes never reach the server; the queue is then drained and the data is lost

| | |
|---|---|
| Severity | **Critical** (every create made while the app writes through its outbox) |
| Category | functional / data integrity |
| Route | `POST /api/sync` → `payload.create()` |
| Status | open — reproduced, not changed |

**Expected.** Saving a voucher persists it. If the server refuses, the user is told and the change is
kept so it can be retried or discarded deliberately.

**Actual.** The voucher is written to the local cache with a `local-*` id and queued in the outbox.
The push to `/api/sync` comes back `200` with a conflict — `The following field is invalid: Tenant` —
and the next flush sends `operations: []`, so the queued create is gone. Nothing exists in the books.
The form still reported **"Voucher created"**.

**Reproduction without a browser** (pure API, same session, same company, same payload):

```console
POST /api/sync       # operations: [create documents {tenant: 737, journalLines: …}]
200 {"applied":[],"conflicts":[{"index":0,"reason":"The following field is invalid: Tenant"}]}

POST /api/documents  # the identical data object
201 {"doc":{"id":88,"docType":"journal-voucher","status":"draft",…}}
```

So the payload is valid and the collection accepts it — the sync path is what fails.

**Where it fails.** `src/app/api/sync/route.ts` — `processOperation()`:

```ts
const reqOpts = transactionID ? { transactionID } : {}
const doc = await payload.create({ collection, data, overrideAccess: true, req: reqOpts })
```

`reqOpts` is a *partial* request. Passing `req` at all replaces Payload's request context, so the
documents collection validates its `tenant` relationship without an authenticated user and reports the
field as invalid. Suggested fix: keep the real request and only add the transaction id
(`{ ...req, transactionID }`), so access and relationship validation run in the caller's context.

**Why it is Critical rather than High.** Three failures compound: the write is rejected, the rejection
is reported as a *conflict* the UI never shows, and the operation is dropped from the queue rather than
retained. The user believes the voucher exists. Anything typed while the app writes through the outbox —
which is every create — is at risk, and the books silently disagree with what was on screen.

**Evidence run:** `node tools/ui-qa/scripts/write-path.mjs` → 2/5 checks, with
[write-path.md](write-path.md) recording the notice, the conflict and the empty trial balance. Tenants
736/737 (QA Write Test) are the throwaway company used for this; the demo and illaka books are untouched.

---
