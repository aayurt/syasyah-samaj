# Playwright MCP for the billing app — plan

Status: proposed, 2026-12-05. Sibling to `tools/api-mcp` (the API-side toolkit that
verified the FY 2081/082 books today).

## 1. Problem

`tools/api-mcp` proves the *ledgers* are right by reading the API and recomputing
every statement from raw journals. Nothing proves the *screens* are right. Today:

- `apps/billing/e2e` has 31 Playwright specs, but they run against an offline SPA on
  `localhost:5174` with `localStorage.__e2e_bypass__` — no real auth, no real API, no
  `sysyah.local`. They test rendering, not the deployed app.
- `data-testid` coverage is thin (11 source files); specs lean on visible English text,
  and the app defaults to Nepali. English-label selectors are a flake generator.
- An agent cannot currently answer "open the consolidated balance sheet and tell me what
  it shows" without a human driving a browser.

## 2. Goal

An agent-drivable UI toolkit that opens the **real app at `https://sysyah.local`** with
**real logins**, reads what the screen shows, and **cross-checks those numbers against
`api-mcp`'s recomputation** — the UI equivalent of api-mcp's independent recompute.

Non-goals: replacing the existing 31 e2e specs, pixel-diff visual regression, load/perf
testing, or driving the desktop Electron build.

## 3. Build vs adopt (recommendation: both, in layers)

| Option | What it gives | Cost | Verdict |
|---|---|---|---|
| **A. Adopt `@playwright/mcp`** (official Microsoft server) | ~40 generic tools: navigate, click, type, a11y snapshot, screenshot, PDF | Zero code, config only | Keep for exploration, but it knows nothing about Syasyah: no role logins, no statement parsing, no assertions, no safety gates |
| **B. Bespoke `tools/ui-mcp`** | Domain tools, page objects, scenario suites, run reports, UI↔API cross-check | ~5 days | The actual deliverable |
| **C. Hybrid (recommended)** | `ui-mcp` owns the browser and exposes domain tools; `@playwright/mcp` stays registered for ad-hoc poking | B + 1h | **Recommended** — but run one at a time; two Chromium drivers fighting over the same session is the obvious foot-gun |

## 4. Architecture (mirrors `tools/api-mcp`)

```
tools/ui-mcp/
  src/index.ts            stdio MCP server (same {ok, operation, data, checks, errors, meta} envelope)
  src/config.ts           UI_MCP_ORIGIN, UI_MCP_READ_ONLY, UI_MCP_ALLOW_DESTRUCTIVE, UI_MCP_ENV, artifacts dir
  src/browser/            context pool per role, storageState cache, tracing, video, artifact pruning
  src/pages/              page objects: login, shell, fiscalYear, tenantSelector, journal, statements, hub
  src/tools/              tool registrations grouped as in api-mcp (session | navigation | read | write | evidence | runner)
  src/verify/             DOM-vs-API comparators built on api-mcp helpers (money, tolerance, section maps)
  src/runner/             scenarios + suites: ui-smoke, ui-readonly, ui-write, full
  src/reports/            run_<id>/report.md + report.json, same shape as api-mcp
  scripts/                seed-ui-fixtures.ts (provisions disposable orgs through api-mcp), run-suite.ts
  tests/                  vitest unit tests for parsers, comparators, page-object selector logic
```

**Tool surface (~20, read-heavy by default)**

| Group | Tools |
|---|---|
| Session | `ui_open_session(role)`, `ui_close_session`, `ui_list_sessions`, `ui_health` |
| Navigation | `ui_goto(path)`, `ui_snapshot`, `ui_click`, `ui_fill`, `ui_select`, `ui_press`, `ui_wait_for` |
| Read | `ui_read_table`, `ui_read_kv`, `ui_expect_text`, `ui_get_console`, `ui_get_network` |
| App-aware | `ui_set_fiscal_year`, `ui_switch_tenant`, `ui_open_statement(which)` |
| Verify | `ui_assert_statement(which, basis)` — reads the DOM and diffs against `get_balance_sheet` / `get_profit_and_loss` / `get_consolidated_report` |
| Write (gated) | `ui_post_journal(lines)`, `ui_run_suite(name)` (write suites only), `ui_get_run_report` |
| Evidence | `ui_screenshot`, `ui_axe_scan` |

**Auth**: real login through the app's better-auth form (`authClient.signIn.email`), one
`storageState` per role in `.state/auth/<role>.json` (central treasurer, central auditor,
illaka01). Reuse across calls, re-login once on 401/redirect. Verify the cookie is scoped
to `sysyah.local` at session open — a `localhost` cookie silently breaks the whole run.

**Safety**: the Syasyah books (tenants 686–696) are **read-only** — no posting, no edits,
no fiscal-year close, ever. All write scenarios provision disposable `MCP-TEST-*` companies
through api-mcp's testkit and drive the UI against those. Write tools require
`UI_MCP_ENV=test` + `UI_MCP_ALLOW_DESTRUCTIVE=1`, exactly like api-mcp.

**Cross-check (the point of the exercise)**: for each statement, extract the DOM numbers,
normalise with the existing `money()` helper in `apps/billing/e2e/helpers/money.ts`, and
diff against the api-mcp report for the same tenant/FY. Tolerance 0.01. Baseline for the
first run is the FY 2081/082 statement already in
[`docs/syasyah-fy2081-82-statement.md`](../syasyah-fy2081-82-statement.md): assets =
fund = 6,081,210, income 4,397,608, net result (200,363).

## 5. Phases

| # | Phase | Scope | Exit criteria |
|---|---|---|---|
| P0 | Foundations (0.5 d) | package + config + envelope + browser context + artifacts; `ui_health` | Session opens as central treasurer on `https://sysyah.local`; dashboard screenshot saved; console/network captured |
| P1 | Read-only navigation (1 d) | goto/snapshot/click/fill/read/expect/console/network | Navigate to `/reports/balance-sheet`; `ui_read_kv` returns net assets 6,081,210 for the parent; all ten illakas reachable |
| P2 | Statement cross-check (1 d) | `ui_assert_statement` for P&L, balance sheet, consolidated variants | Parent + consolidated statements tie to api-mcp on every figure; mismatch report names the exact cell |
| P3 | Write path on throwaway data (1.5 d) | provision `MCP-TEST-*` org via api-mcp; post a journal through the UI; RBAC probe | UI-posted journal shows the same amount in the API ledger; an illaka user is refused the consolidated routes |
| P4 | Suites + reports (1 d) | `ui-smoke`, `ui-readonly`, `ui-write`, `full`; md + json reports; artifact retention | `ui_run_suite(full)` green and reproducible twice in a row |
| P5 | Hardening (1 d) | `data-testid` manifest on the surfaces `ui-mcp` depends on; deterministic waits; `ui_axe_scan`; CI job | Zero text-label selectors in the read path; suite stable across 5 consecutive runs |

Total ≈ 5 working days, with P1–P2 usable from day two.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Self-signed TLS at `sysyah.local` | `ignoreHTTPSErrors` in the context (already the norm for this project); never fall back to a `localhost:<port>` variant (see USER.md) |
| Two browser drivers (A + C) fighting | One at a time; `ui-mcp` holds a single persistent profile |
| Nepali-default labels break selectors | Contract of `data-testid` on read surfaces; role/name only where the label is stable and asserted |
| BS dates in the UI (`NepaliDateInput` modes) | Reuse `setVoucherDate` logic from `apps/billing/e2e/helpers/ui.ts`; drive AD mode explicitly |
| SPA bundle staleness in Docker | `ui_health` reports the loaded bundle hash/build id; compare against expected |
| Writes leaking into real books | Tenant allow-list in config: refuse any mutating tool unless `tenant.code` starts with `MCP-TEST` |
| Flaky money parsing (Nepali digits, parentheses, "—") | Extend the existing `money()` helper with unit tests before use in assertions |

## 7. Decisions to confirm

1. Scope: hybrid (official `@playwright/mcp` + bespoke `tools/ui-mcp`) vs bespoke only.
2. First milestone: read-only statement cross-check (P1–P2) vs write flows (P3) first.
3. Browser: bundled Chromium headless, or headed Chrome for debugging; Lightpanda is a
   separate experiment (`LIGHTPANDA_PLAN.md`) and is not a drop-in for a11y-tree tooling.
