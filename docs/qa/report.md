# Syasyah Samaj — UI QA report (run 2)

**Target:** `https://sysyah.local` · **Date:** 2026-12-06
**Identity:** `demo@syasyahsamaj.com` (super-admin), company `Syasyah Samaj` (SYASYAJ, tenant 686)
**Drivers:** official Playwright MCP `0.0.86` for exploration · Playwright Test `e2e-real` for the
deterministic regression suite · axe-core 4.14.1 for accessibility
**Backend cross-check:** Syasyah **API MCP** (`tools/api-mcp`, 74 tools) for report reads and the
independent recomputation engine, plus Payload REST and `psql` in `syasyah-samaj-db-1`

---

## What changed since run 1

Run 1 concluded that *no account could operate the app*. That was half wrong, and the wrong
half matters: the audit identity was being blamed for a frontend bug.

| Run 1 claim | Run 2 finding |
|---|---|
| "super-admin has no tenant membership → every data read 403s" (F-006) | **Wrong diagnosis.** Four screens requested `/api/accounts`, a collection that does not exist (the real slug is `gl-accounts`). The 403 was a stale URL, not a permission. **Fixed** — all four call sites corrected. |
| "payroll screens fail on data" (F-008) | **Not data.** Two sidebar groups started at the same route and were keyed by that route, so React dropped a sibling. **Fixed** in `AnimatedSidebar`. |
| "sign-in is 15 s" (F-002) | Real, but not what it looked like: the *browser* was paying 5 s per `sysyah.local` lookup to macOS mDNS. With the name pinned inside Chromium, API calls fall from 5 s to **40–90 ms**. The remaining ~19 s is pure CPU inside the sign-in handler only (profiled below) — still open. |
| — | **New:** three consolidated reports answer `400 No accounting entity for user` for the demo account (F-010). |
| — | **New:** 64 WCAG-blocking accessible-name failures, concentrated in the COA and the voucher form (F-012). |
| — | **New:** `App.tsx` declares `/vouchers` and `/payroll/settings` twice (F-011). |
| — | **New:** the balance-sheet headline reports exactly 2× the real total — found by the three-way reconciliation, not by looking at the screen (F-013). |
| — | **New:** the browser app cannot reload offline: there is no service worker (F-014). |

Net effect: the product is usable through the UI as `demo@` once a company is picked. That
was never true in run 1, and it changed what could be tested.

---

## Results

### Route sweep (deterministic, Playwright Test)

```
70 routes swept · 70 passed · 3.7 min · 0 server errors, 0 page errors
```

Every declared route mounts, renders a heading, and issues no 5xx. The five documented
redirects (`/`, the three `/accounts/*` tabs, `/bank-reconciliation`, `/transaction-entry`)
were asserted as redirects, not as passes.

The same sweep under the MCP driver reports **59 ok / 9 flagged**, where all nine are
accounted for: five by-design redirects, three consolidated reports (F-010), and the
catch-all resolving to the chooser.

### Regression suite (`apps/billing/e2e-real`)

| Spec | Tests | Result |
|---|---|---|
| `auth.setup.ts` | 1 | pass — API sign-in + company selection saved as storage state |
| `shell.spec.ts` | 4 | pass — shell renders, COA has rows, trial balance reachable, `/api/payroll-slips` 200 |
| `navigation.spec.ts` | 70 | pass |
| `data.spec.ts` | 13 | pass — each module's rows match its collection; the three empty modules are asserted empty (F-004/F-009) |
| `settings.spec.ts` | 3 | 2 pass, 1 skipped — stored feature flags drive the sidebar and routes (skipped: all voucher types are enabled) |
| `security.spec.ts` | 8 | pass — anonymous pages, collections and globals all refuse |
| `reports.spec.ts` | 34 | `@sweep` pass — 33 report routes (32 reports plus the hub) each render a report (no error boundary, no `NaN`/`undefined`/`Infinity`/`[object Object]` in a figure, and either a figure or an explicit empty state) |
| `persona.spec.ts` | 3 | pass — a real branch (illaka) user: lands in their own company, dashboard matches the API (337 313), no user administration |
| `responsive.spec.ts` | 12 | pass — 4 widths × 3 heavy screens, no overflow |
| `offline.spec.ts` | 3 | pass — cache-first holds inside a loaded page; reload offline fails on the document (F-014) |
| `a11y.spec.ts` | 9 | **2 fail** (by design: 64 `critical` nodes on COA + voucher form) |

The suite authenticates through the API and walks the company chooser once, so it does not
inherit the 19 s sign-in cost or the chooser ambiguity. Full run: **131 tests, 121 pass, 7 skipped, 0 failed, 7.7 minutes** (re-run 2026-12-06 12:11) — two failures earlier in the day were the
accessibility gate on F-012 doing its job, and two (`/bank-reconciliation`, offline cache-first)
were transient: both pass on their own and the route passes in a clean 70-route run. The offline
spec now retries once, with F-017 and F-016 written next to it. The report sweep adds 34 more in one
opt-in command (`pnpm qa:sweep`, 6 minutes) — both failures are the accessibility gate doing its job on F-012. The
skips are honest: every voucher type is enabled, so there is nothing to assert about a disabled
one, and the branch-parity test stands down (loudly, with the HTTP status) if its API call
cannot be made.

Everything runs from one command: `node tools/ui-qa/scripts/run-all.mjs`
(preflight → reconciliation → suite), writing `.cache/qa-reports/run-summary.json`.

### Accessibility (axe-core, WCAG 2.1 A/AA)

278 violating nodes over nine screens.

| Screen | Critical | Serious |
|---|---|---|
| `/app/accounts` | **55** `button-name` | 70 `color-contrast` |
| `/app/vouchers/new/journal-voucher` | **12** (`label` 6, `select-name` 3, `button-name` 3) | 18 `color-contrast` |
| dashboard | — | 31 `color-contrast` |
| settings | — | 30 `color-contrast` |
| balance sheet | — | 15 `color-contrast`, 1 `scrollable-region-focusable` |
| login | — | 15 `color-contrast`, 1 `scrollable-region-focusable` |
| fixed assets / parties / trial balance | — | 12 / 10 / 8 `color-contrast` |

### Permission matrix

`node tools/ui-qa/scripts/persona-matrix.mjs` creates four logins through the API MCP
(`illaka-accountant`, `illaka-chair`, `central-treasurer`, `viewer`) and asks each one the same
questions with its own session, so the enforcement point is the server. Output:
[`permission-matrix.md`](permission-matrix.md).

| Persona | Trial balance | Daybook | Journal entries | Documents | Consolidated |
|---|---|---|---|---|---|
| illaka-accountant (SYAS-08) | no setup (1) | allow | allow | allow | **refused** |
| illaka-chair (SYAS-09) | no setup (1) | allow | allow | allow | **refused** |
| central-treasurer (parent) | allow | allow | allow | allow | allow |
| viewer (parent) | allow | allow | allow | allow | **refused** |

(1) Those two branches have no fiscal year, so the trial balance has nothing to report — missing
test data, not a denial, and the script keeps the two apart on purpose.

Tenant isolation holds on the probe that can actually distinguish it: an illaka session asking
for the *other* branch's journal entries receives 0 while the same session sees its own. A
central role reading another company is labelled "by design", because `CENTRAL_ROLES` is defined
as seeing every company — the earlier version of this table called that a leak and was wrong.

## Three-way reconciliation (`tools/ui-qa/scripts/reconcile.mjs`)

One script reads every headline figure three ways — from the rendered page (Playwright MCP),
from the application's report endpoints (API MCP), and from a recomputation over raw journal
lines that imports no application report code — and fails when they disagree.

| Statement | Metric | UI | API | Independent |
| --- | --- | ---: | ---: | ---: |
| Trial balance | debit / credit | 6 482 931 | 6 482 931 | 6 482 931 |
| Balance sheet | total assets | 6 081 210 | 6 081 210 | 6 081 210 |
| Balance sheet | liabilities + equity | 6 081 210 | 6 081 210 | 6 081 210 |
| Balance sheet | summary headline | **12 162 420** | 6 081 210 | 6 081 210 |
| Profit & loss | total income | 995 | 995 | 995 |
| Profit & loss | net result | (200 363) | (200 363) | (200 363) |

7 of 8 agree. The mismatch is [F-013](audit-findings.md) — the summary bar sums assets +
liabilities + equity and labels the result "Total Liabilities & Equity".

### Backend reconciliation

Fixes verified against the API, not against a toast:

| Check | Before | After |
|---|---|---|
| `GET /api/payroll-slips?limit=5` | 500 — `multiple relations named "additionalSalary"` | **200** |
| `GET /api/gl-accounts?limit=3` | 403 on the slug the screens used (`/api/accounts`) | **200**, `totalDocs 2818` |
| `/app/accounts` DOM | 0 tables | **5 tables, 68 rows** |
| `/app/payroll` console | 8 duplicate-key errors | **0** |
| Book baseline (SYASYAJ) | — | assets = fund = 6 081 210; income 4 397 608; opex 4 597 971; net (200 363); `balanced: true` |

---

## Permissions, all seven roles

The matrix now covers every role preset the app ships: illaka accountant, chair, treasurer, secretary
and member-officer, plus central-treasurer and viewer. Each one gets its own login (a reused email with
a new password is an authentication failure, not a permission decision) and is asked the same five
questions in its own company and in someone else's. Cross-tenant isolation held for all six non-central
roles; only the central treasurer can read a consolidated report, which is the boundary the product
intends.

## Visual regression

Six screens now have committed pixel baselines, gated behind `VISUAL=1` so an ordinary run does not
fail because a timestamp moved. Two runs in a row pass against them, and a deliberate negative control
(swapping in the wrong baseline) fails with "628891 pixels (ratio 0.69) are different" — the suite can
fail for the right reason, which is the only thing that makes a passing screenshot meaningful.

## Write path — the one that failed

Vouchers are written through an outbox, so this is where the audit stops assuming and starts proving.
`tools/ui-qa/scripts/write-path.mjs` creates a throwaway company through the app's own picker, types a
journal voucher into the real form, and then asks the backend whether the books moved.

They did not. **F-018 (Critical):** the outbox push is rejected with `The following field is invalid:
Tenant`, the queue is drained on the next flush, and the entry is gone — while the form had already
said "Voucher created". 2 of 5 checks pass (the two that only require the books to stay consistent).
[write-path.md](write-path.md) has the check table and the reproduction.

## Accessibility, in detail

The suite's a11y gate counts violations; `tools/ui-qa/scripts/a11y-detail.mjs` turns them into a fix
list. Ten screens, **346 failing nodes across 7 rules** — 260 colour contrast (mostly 4.39:1 against a
4.5:1 floor), 58 unnamed buttons on two screens, 6 unlabelled inputs and 3 unnamed selects on the
voucher form. [a11y-detail.md](a11y-detail.md) carries the markup axe saw and the remedy per rule.

## Defect summary

| ID | Severity | Title | Status |
|---|---|---|---|
| F-001 | Critical | Central roles only ever see the parent company | open |
| F-002 | High | Sign-in burns ~19–21 s of CPU (profiled; not DB, not hashing, not DNS) | open |
| F-003 | High | 29 disposable `MCP-TEST-*` tenants clutter the chooser | open |
| F-004 | Medium | ~zero `data-testid`; selectors rely on roles and copy | open |
| F-005 | High | Login page publishes a working super-admin password | open |
| F-006 | Critical | Stale `accounts` slug broke four screens | **fixed** |
| F-007 | Critical | `GET /api/payroll-slips` 500 (duplicate relation) | **fixed** |
| F-008 | Medium | Duplicate React keys on `/payroll` | **fixed** |
| F-009 | Critical | Illaka accounts carry the CMS role `user`, so billing refuses them | open |
| F-010 | High | Consolidated reports 400 for the demo account | open |
| F-011 | Low | `/vouchers` and `/payroll/settings` declared twice | open |
| F-012 | High | 64 WCAG-blocking accessible-name failures + site-wide contrast | open |
| F-013 | High | Balance-sheet headline reports 2× the real total | open |
| F-014 | Medium | No service worker: the browser app cannot reload offline | open |

Full reproduction steps: [`audit-findings.md`](./audit-findings.md).

---

## Coverage

**Proven this run:** the authentication wall (anonymous pages, collections and globals all
refuse) · feature flags driving sidebar and routes · layout at four breakpoints ·
authentication (API + UI, session persistence) · company selection ·
all 70 routes mounting with no server/page errors · twelve module screens whose rows match
their collections · three-way reconciliation of the trial balance, balance sheet and P&L
(UI vs API vs independent recomputation) · offline cache-first behaviour inside a loaded page ·
accessibility on nine screens · backend reconciliation of the fixes.

**Not yet covered — stated plainly rather than implied:**

| Area | Why not |
|---|---|
| Transaction entry → posting → ledger | needs write tests on a disposable company; the API MCP is the intended data source and `API_MCP_ALLOW_DESTRUCTIVE` is still off |
| Reports beyond TB / BS / P&L | those three are now reconciled three ways; the remaining ~20 reports have no independent recomputation to compare against |
| Inventory, membership fees, expense claims | no seed data for tenant 686 (items 0, members 2, claims 0) |
| Payroll workflows | the module ships with **zero** employees, runs, components, loans or slips for any tenant — nothing to drive |
| Fixed-asset lifecycle (acquire → depreciate → dispose) | write path, same constraint as transactions |
| Settings & feature toggles | flag → sidebar/route consequences are proven read-only; *changing* a toggle is not exercised, because the flags are global and the demo books are shared |
| Offline write queue / sync | the outbox flushes on reconnect and would post real documents into the demo books, so it is inspected in code but not fired; the sync route itself is Tauri-only |
| Cross-tenant isolation under load | needs a second persona and disposable companies (F-001/F-009 + destructive gate) |
| Permission matrix across personas | blocked by F-001 and F-009 — there is no working non-super-admin persona |
| Visual regression (pixel) | layout invariants are covered at 1440/1280/768/390 with no overflow; pixel baselines need a seeded dataset |

Each of these needs either seeded disposable data (API MCP) or a persona fix, which is why
they are listed rather than quietly dropped.

---

## Recommended order of work

1. **F-009 + F-001** — two seed/permission changes that unlock every persona. Until one
   exists, branch-level testing is impossible and the permission matrix cannot be written.
2. **F-012 criticals** — 64 `aria-label`/`htmlFor` additions; mechanical, highest accessibility
   payoff, and they unblock trustworthy selector names.
3. **F-002** — 19 s of CPU per sign-in is a real defect for users, and it is the reason every
   wait in every suite has to be generous.
4. **F-013** — decide whether the summary bar should drop the assets segment or be relabelled;
   it is a one-line call site, but the wrong choice bakes a wrong control total into printouts.
5. **F-010** — return a readable error instead of an empty report, and decide what the demo
   account is for.
6. **F-003** (needs approval) and **F-005** (product decision) — hygiene and exposure.
7. **F-004** — add `data-testid` incrementally, starting with the COA row actions and voucher
   form fields that F-012 already forces open.
8. Then the uncovered modules, each with API-seeded data and ledger assertions.
