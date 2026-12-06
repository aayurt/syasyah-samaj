# UI QA harness (`tools/ui-qa`)

AI-assisted UI testing infrastructure for the Syasyah Samaj billing app. It pairs the
**official Playwright MCP server** (browser control for an AI agent) with **`tools/api-mcp`**
(test-data setup and independent backend/accounting validation), and a deterministic
**Playwright Test** suite for regression (see `apps/billing/e2e/`).

The rule that makes this useful: **a UI success message is never evidence.** Every
workflow is proven twice — what the screen shows, and what the API/ledger says.

## Status

| Piece | State |
|---|---|
| Playwright MCP (official, pinned `@playwright/mcp@0.0.86`) | working against `https://sysyah.local` |
| Real-login session helper (`lib/session.mjs`) | working (better-auth, persisted profile, identity verified) |
| Route/screen extraction + inventory | `data/routes.json` → `docs/qa/screen-inventory.md` |
| Exploratory route audit (Mode A) | `scripts/audit-routes.mjs` |
| Deterministic regression suites | **`apps/billing/e2e-real`** — 131 tests in 11 files (+34 in the opt-in `@sweep` report sweep): auth setup, shell (4), 70-route sweep, module data parity (13), settings flags (3), security boundary (8), responsive (12), persona (3), offline (3), accessibility (9), 6 pixel baselines (opt-in `VISUAL=1`) |
| Route reachability (`reachability.mjs`) | 🟡 crawler + report; hub tabs defeat the headless click, so read it as an upper bound |
| One-command run | `scripts/run-all.mjs` — preflight → reconcile → suite, summary in `.cache/qa-reports/run-summary.json` |
| Accessibility (axe 4.14.1, WCAG 2.1 A/AA) | `e2e-real/specs/a11y.spec.ts` — 9 screens, report at `.cache/qa-reports/a11y.json` |
| UI↔API↔independent reconciliation | `scripts/reconcile.mjs` — three-way comparison per statement → `docs/qa/reconciliation.md` |
| API MCP client | `lib/apiMcp.mjs` — stdio client for the 74-tool server, used by the reconciliation script |
| Module data parity | `e2e-real/specs/data.spec.ts` — every list screen's rows vs its collection count |
| Feature flags | `e2e-real/specs/settings.spec.ts` — stored flags (read from the API) drive sidebar + routes |
| Permission matrix | `scripts/persona-matrix.mjs` — seven personas created via the API MCP, probed with their own sessions |
| Branch persona | `e2e-real/specs/persona.spec.ts` — a real illaka login in the browser |
| Security boundary | `e2e-real/specs/security.spec.ts` — anonymous pages, collections and globals |
| Responsive/layout | `e2e-real/specs/responsive.spec.ts` — 4 widths × 3 heavy screens, overflow invariants |
| Offline behaviour | `e2e-real/specs/offline.spec.ts` — cache-first inside a loaded page; the reload boundary (F-014) |
| Disposable-company seeding via api-mcp | designed, still gated behind `API_MCP_ALLOW_DESTRUCTIVE` |

## Quick start

```bash
node tools/ui-qa/scripts/preflight.mjs     # environment checks (app up, caches, browser)
node tools/ui-qa/scripts/smoke-login.mjs   # navigate → real sign-in → authenticated shell
node tools/ui-qa/scripts/extract-routes.mjs && node tools/ui-qa/scripts/build-inventory.mjs
node tools/ui-qa/scripts/audit-routes.mjs --email demo@syasyahsamaj.com --password 'SyashaDemo2026!'
node tools/ui-qa/scripts/reconcile.mjs        # UI vs API vs independent recomputation
node tools/ui-qa/scripts/run-all.mjs          # everything, in the right order, one exit code
node tools/ui-qa/scripts/persona-matrix.mjs   # seven personas × read tools → docs/qa/permission-matrix.md

# deterministic regression suite against the real app
cd apps/billing && npx playwright test -c e2e-real/playwright.config.ts

# pixel baselines (opt-in — see "Visual regression" below)
cd apps/billing && VISUAL=1 npx playwright test -c e2e-real/playwright.config.ts specs/visual.spec.ts
```

`apps/billing/e2e-real` authenticates once through the API (`specs/auth.setup.ts`), walks the
company chooser once in a real browser, and saves the result as `storageState` — cookies
*and* `localStorage`, so every spec lands on a data screen instead of the chooser. Four
caveats, all learned the hard way:

- `baseURL` must be the **origin**, not `/app` — Playwright resolves `goto('/x')` with URL
  semantics, so a `/app` baseURL silently jumps to the site root (Payload 404 page).
- The saved state must include the company selection. A cookie-only state renders the
  chooser, and a test written against "the app" then asserts on the chooser and fails with
  "Sign out not found" — which looks like an auth bug and is not.
- Inside the app the shell shows **no** "Sign out" button in the header (it lives in the user
  menu) and module sections swap the sidebar (`/payroll` has no "Dashboard" link). Assert on
  `button[name=/Collapse sidebar/]`, which every authenticated screen has.
- Never run this suite while an MCP audit is signing in: sign-in needs ~20 s of CPU per
  attempt, and the two clients starve each other into timeouts.

Run a single spec while iterating: `npx playwright test -c e2e-real/playwright.config.ts
specs/shell.spec.ts` (the `auth` project runs first automatically).

### Reconciliation (`scripts/reconcile.mjs`)

The strongest check in the harness. For each statement it reads the same figure three ways and
fails when they disagree:

1. **UI** — parsed from the rendered page through the Playwright MCP (`browser_evaluate`).
2. **API** — the application's own report endpoints, called through the API MCP.
3. **Independent** — `validate_accounting`, which recomputes the statements from raw journal
   lines and imports no application report code.

A metric whose UI value cannot be parsed counts as a **failure**, never as agreement — that is
how a silently broken parser (or a screen that stopped rendering the figure) would otherwise
look like a pass. Output: `docs/qa/reconciliation.md` + `.cache/qa-reports/reconciliation.json`.

Two traps it encodes: Playwright MCP wraps `browser_evaluate` output in a `### Result` section
followed by a `### Ran Playwright code` block, so the JSON must be cut at the next marker before
parsing; and `get_profit_and_loss` returns rounded presentation groups — its `totals` object is
the authoritative figure.

### Accessibility gate

`specs/a11y.spec.ts` injects `axe-core` (installed under `tools/ui-qa/node_modules` — no
change to the app's dependencies) after the SPA renders and writes
`.cache/qa-reports/a11y.json` for every screen that ran. Policy: `critical` fails the run,
`serious`/`moderate` are recorded. Override with `A11Y_FAIL_ON=serious|none` when you want a
stricter or informational run. Current state: 64 `critical` nodes (F-012).

## Environment constraints (all learned the hard way — keep them)

This machine runs the agent under a file sandbox, which breaks Playwright in three ways.
`mcp.json` already encodes every fix:

1. **`HOME` must point inside the workspace** (`.cache/home`). Playwright writes its
   browser registry to `~/Library/Caches/ms-playwright`, and the sandbox denies it
   (`EPERM: operation not permitted, mkdir '.../ms-playwright-mcp'`).
2. **`--no-sandbox` is required.** Chrome's own sandbox cannot initialise here:
   `sandbox initialization failed: Operation not permitted` → GPU process crash →
   the browser dies with `SIGTRAP` and MCP calls hang until timeout with no error.
3. **Browsers must be pre-installed for the MCP's pinned version.** The MCP bundles
   `playwright-core 1.66.0-alpha-2026-11-18`, whose Chromium (r1255) differs from the
   repo's `@playwright/test 1.64` browsers (r1248). Install once:

   ```bash
   PLAYWRIGHT_BROWSERS_PATH=.cache/home/pw-browsers \
     npx playwright@1.66.0-alpha-2026-11-18 install chromium chromium-headless-shell
   ```

Plus three cross-cutting rules:

- **Origin is always `https://sysyah.local`** — never `localhost:<port>` (see USER.md).
  `--ignore-https-errors` is needed for the self-signed certificate.
- **Pin `sysyah.local` to `127.0.0.1` inside every browser.** macOS resolves `.local` through
  mDNS first and waits out its 5 s timeout before `/etc/hosts` answers, so an unpinned browser
  pays 5 s *per request* — that is what made the app look like it had a 15 s sign-in.
  `mcp.config.json` passes `--host-resolver-rules=MAP sysyah.local 127.0.0.1`; the Playwright
  config passes the same flag in `launchOptions.args`. For curl use
  `--resolve sysyah.local:443:127.0.0.1`. Measured: `getaddrinfo` 5.006 s → API 40–90 ms.
- **Sign-in burns ~19–21 s of CPU server-side** (`POST /api/auth/sign-in/email 200 in
  19829ms` — profiled in F-002). Waits under 25 s will fail; `browser_wait_for` uses a 5 s
  default, so pass `time: 30`. The Playwright suite avoids it by authenticating through the
  API once per run.

## Layout

```
tools/ui-qa/
  mcp.json                    server registration (copy into your agent's MCP config)
  lib/mcp.mjs                 spawn the MCP with the right env, plus call()/refsFor()
  lib/session.mjs             identity-verified sign-in, user switching, company chooser
  scripts/preflight.mjs       environment gate
  scripts/smoke-login.mjs     minimal end-to-end proof (navigate → sign in → shell)
  scripts/extract-routes.mjs  App.tsx → data/routes.json
  scripts/build-inventory.mjs data/routes.json (+ audit results) → docs/qa/screen-inventory.md
  scripts/audit-routes.mjs    Mode A walker: every route, console/network/heading, screenshots on failure
  agents/qa-explorer.md       the QA agent's operating instructions
  data/                       generated inventories and audit results
  mcp.config.json             browser args the MCP must launch with (resolver map)
```

And the regression suite it drives:

```
apps/billing/e2e-real/
  playwright.config.ts        origin baseURL, workers 1, resolver map, traces on failure
  lib/ensureCompany.ts        walks the two-step chooser when a spec starts cold
  specs/auth.setup.ts         API sign-in + chooser → storageState (cookies + localStorage)
  specs/shell.spec.ts         shell renders, COA rows, trial balance, payroll-slips 200
  specs/navigation.spec.ts    70-route sweep from tools/ui-qa/data/routes.json
  specs/a11y.spec.ts          axe WCAG 2.1 A/AA over nine screens → .cache/qa-reports/a11y.json
```

## Safety

- The Syasyah books (tenants 686–696) are **read-only** for QA. Nothing in this harness
  posts, edits or deletes in them.
- Any write scenario must run against a disposable `MCP-TEST-*` company provisioned via
  api-mcp, and must be gated behind explicit flags (see `agents/qa-explorer.md`).
- Artifacts go to `.cache/pw-mcp-out/` (gitignored). Credentials are never written to
  reports or screenshots.

### Visual regression (`visual.spec.ts`)

Six screens — dashboard, chart of accounts, voucher form, trial balance, balance sheet, settings —
compared against committed PNGs in `specs/visual.spec.ts-snapshots/`. `responsive.spec.ts` already
covers layout collapse at four widths; this catches the quieter change: a spacing shift, a colour that
drifted, an icon that stopped rendering, when every assertion still passes.

```bash
VISUAL=1 npx playwright test -c e2e-real/playwright.config.ts specs/visual.spec.ts      # compare
VISUAL=1 npx playwright test -c e2e-real/playwright.config.ts specs/visual.spec.ts -u   # refresh
```

Gated behind `VISUAL=1` on purpose: pixel diffing against a live dataset on every run produces
failures that have nothing to do with the change under test. Default suite skips them.

- Volatile chrome is masked (`footer`, the company switcher, `[data-volatile]`) instead of hoped over;
  `maxDiffPixelRatio: 0.02` absorbs sub-pixel font rasterisation, nothing else.
- Tests wait for `main` text to stop changing rather than a fixed sleep — the same trap the report
  sweep hit.
- Baselines are platform-suffixed (`-chromium-darwin.png`). A run on another OS writes its own set;
  review them before committing, they are not interchangeable.
- Verified by negative control: swapping the settings baseline for the dashboard image turns the run
  red with "628891 pixels (ratio 0.69) are different", so a pass means the comparison really ran.

### Report sweep (`reports.spec.ts`)

34 opt-in tests covering 32 report screens plus the hub. Excluded from the default run so the
everyday suite stays under ten minutes:

```bash
cd apps/billing && pnpm qa:sweep        # PLAYWRIGHT_SWEEP=1 + reports.spec.ts
```

Each route must render a heading, must not show an error boundary, must not print
`NaN` / `undefined` / `Infinity` / `[object Object]` where a figure belongs, and must show either a
figure or an explicit empty state. No totals are asserted — a company with no data has no correct
number. The numeric statements are pinned three ways by `reconcile.mjs`.

### Write path (`write-path.mjs`, `create-qa-company.mjs`)

```bash
node tools/ui-qa/scripts/create-qa-company.mjs       # once: a throwaway company, created through the app's own picker
node tools/ui-qa/scripts/write-path.mjs              # type a voucher, then verify it in the books
```

`create-qa-company.mjs` drives the real post-login company screen (parent, then a sub-company — a
parent with no branch cannot be entered). `write-path.mjs` types a two-line journal voucher into the
live form and then ignores the success notice: it asserts the entry exists, its lines balance, it is
`posted`, the trial balance grew by exactly that amount, and the same voucher shows in the list screen.
Both companies are named `QA Write Test …` / `QAW1`, so they are obvious in a tenant list and safe to
delete later.

Current result: **2/5 checks** — the write is rejected by the sync endpoint (F-018), and a direct
`POST /api/documents` with the same payload succeeds, which is what makes it a defect rather than a
scripting mistake.

### Accessibility detail (`a11y-detail.mjs`)

```bash
node tools/ui-qa/scripts/a11y-detail.mjs [--samples=3]
```

Runs axe over ten screens, groups the failures by rule, and writes `docs/qa/a11y-detail.md` with the
offending markup, axe's own failure summary and a remedy per rule — the fix list behind F-012. Use it
when a count ("278 nodes fail") needs to become something a developer can act on.

### Reachability (`reachability.mjs`)

```bash
node tools/ui-qa/scripts/reachability.mjs [--depth=4] [--nodes=120]
```

Crawls from the dashboard, following links (and clicking view-switch buttons that are not
dangerous), and writes `docs/qa/reachability.md`: which declared routes a user can actually reach,
at what depth, and which are unreachable. Read the unreachable list as an **upper bound** — the
reports hub hides cards behind category buttons a headless click cannot always reach, so verify in
`ReportsHub.tsx` before filing anything.
