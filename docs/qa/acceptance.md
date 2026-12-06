# Acceptance evidence map

What the QA infrastructure was asked to deliver, and the artefact that proves each part exists
and works. Anything that is not yet true is stated as such — this page is the honest scoreboard,
not a summary written to look finished.

**Verified on:** 2026-12-06 · `https://sysyah.local` · identity `demo@syasyahsamaj.com`
(super-admin) · company `Syasyah Samaj` (SYASYAJ, tenant 686)

---

## 1. Infrastructure

| Requirement | Evidence | State |
|---|---|---|
| Official Playwright MCP, not a bespoke driver | `tools/ui-qa/lib/mcp.mjs` pins `@playwright/mcp@0.0.86`; `mcp.config.json` carries the resolver map | working |
| MCP can sign in as a real user | `scripts/smoke-login.mjs` (fill → click → authenticated shell, 0 console errors) | working |
| Reusable session + company chooser helpers | `lib/session.mjs` (`ensureSession`, `chooseCompany`, `whoami`) | working |
| API MCP as the backend source | `lib/apiMcp.mjs` — stdio client over the 74-tool server; health 85 ms | working |
| Deterministic regression suite | `apps/billing/e2e-real` — 131 tests in 11 files (6 pixel baselines skip unless `VISUAL=1`), one command (`run-all.mjs`) | working |
| One-command repeatable run | `node tools/ui-qa/scripts/run-all.mjs` → preflight → reconcile → suite → `run-summary.json` | working |
| QA agent instruction set | `tools/ui-qa/agents/qa-explorer.md` — modes A–E, safety gates, selector policy, defect schema | working |

## 2. Deliverables

| Deliverable | Artefact | State |
|---|---|---|
| Screen inventory | `docs/qa/screen-inventory.md` — 74 declared routes, 68 live-audited, redirects attributed | done |
| Exploratory audit | `docs/qa/report.md` + `tools/ui-qa/data/audit-status.json` | done |
| Functional coverage | `specs/{shell,navigation,data,settings,security,persona,responsive,reports,offline,a11y}.spec.ts` — 125 tests | done |
| UI ↔ API reconciliation | `scripts/reconcile.mjs` → `docs/qa/reconciliation.md` (three-way, 8 metrics) | done |
| Backend/accounting validation | API MCP `validate_accounting` (82 checks, 78 pass, 4 known low-severity observations) | done |
| Visual regression | six screens with committed pixel baselines, opt-in via `VISUAL=1`, negative control verified — `e2e-real/specs/visual.spec.ts` | met |
| Write path | voucher typed through the UI, then verified in `journal-entries` + trial balance — `docs/qa/write-path.md` | blocked by F-018 |
| Accessibility detail | `docs/qa/a11y-detail.md` — 346 nodes over 10 screens, with markup + remedy per rule | done |
| Accessibility checks | `specs/a11y.spec.ts`, axe-core 4.14.1, `.cache/qa-reports/a11y.json` | done — gate fails on F-012 by design |
| Offline/sync tests | `specs/offline.spec.ts` — cache-first inside a page; reload boundary (F-014) | done for the browser; Tauri sync untested |
| Layout invariants | `specs/responsive.spec.ts` — 4 widths × 3 heavy screens, overflow and reachability | done |
| Security boundary | `specs/security.spec.ts` — anonymous pages, collections, globals | done |
| Permission matrix | `scripts/persona-matrix.mjs` → `docs/qa/permission-matrix.md` (7 personas, API-enforced) | done |
| Branch-persona UI | `specs/persona.spec.ts` — real illaka login: own company, API parity, no admin surface | done |
| Structured defect reports | `docs/qa/audit-findings.md` — 18 findings, Critical→Low, reproduction + verification | done |
| Repeatable suite | `run-all.mjs`, `run-summary.json`, HTML report at `.cache/pw-test-report` | done |
| Unit-test guard for fixed defects | `apps/billing/src/lib/collectionSlugs.test.ts` + 883 existing tests | done |
| This acceptance map | `docs/qa/acceptance.md` | done |

## 3. Module coverage — what is actually exercised

Depth legend: **A** route mounts · **B** rows match the API · **C** numbers reconciled three ways · **D** write path asserted end-to-end.

| Module | Depth | Note |
|---|---|---|
| Authentication | A B (security) | anonymous wall + API refusal proven; sign-in 19 s is F-002 |
| Dashboard | A | renders, KPI strip |
| Chart of accounts | A B C | 2 818 accounts, 68 rendered rows, 5 grouped tables |
| Accounting config (groups/mappings/templates/opening) | A B | mappings screen reads real data; 3 sub-routes redirect by design |
| Transactions (vouchers, daybook, transfers) | A B | list parity; **entry → posting → ledger not yet driven (D)** |
| Reports | A B C | TB, BS, P&L reconciled; ~20 other reports mount only |
| Fixed assets | A B | list parity; lifecycle not driven (D) |
| Inventory | A | zero items in this environment — asserted empty |
| Membership | A B | 2 members; fee collection flow not driven (D) |
| Payroll | A B | zero employees/runs for any tenant — asserted empty |
| Users & permissions | A B C | seven personas probed at the API, one driven through the browser; isolation holds for all six non-central roles (F-009 narrowed to the seed script) |
| Settings & feature toggles | A B | flag → sidebar/route consequences proven read-only |
| Offline/sync | A | browser cache-first proven; Tauri sync out of scope |
| Accessibility | A | 9 screens, 278 nodes, 64 critical (F-012) |
| Visual/responsive | A | 4 breakpoints no overflow + 6 pixel baselines |

## 4. Not verified, and why

| Gap | Blocker |
|---|---|
| Write paths: fixed-asset lifecycle, membership fees, expense claims | no seeded company can be written to without either the destructive gate or a per-module throwaway company; voucher entry is the one driven end-to-end, and it exposed F-018 |
| Cross-tenant isolation during writes | same gate, plus F-003 cleanup of 29 `MCP-TEST-*` tenants |
| Full role × module matrix | all seven role presets now probed for data access (treasurer, secretary, member-officer added); per-module *route* gates for each role are still asserted only for the two browser personas |
| Offline write queue / Tauri sync | flushing the outbox on reconnect would post real documents into the demo books; the sync route is Tauri-only |
| Payroll workflows | the module has no employees, runs, components, loans or slips for any tenant |

Each of these needs a decision from the product owner (approve destructive seeding, fix the
persona seed) rather than more harness work — which is why they are listed, not worked around.

## 5. Reproduce everything

```bash
node tools/ui-qa/scripts/run-all.mjs                  # preflight → reconcile → 125-test suite
node tools/ui-qa/scripts/reconcile.mjs                # numbers only
cd apps/billing && npx playwright test -c e2e-real/playwright.config.ts specs/data.spec.ts
node tools/ui-qa/scripts/audit-routes.mjs --email demo@syasyahsamaj.com --password 'SyashaDemo2026!'
```

Expected result today: every stage passes except the accessibility gate (F-012) and the
reconciliation's balance-sheet headline (F-013). Both are open defects, not harness faults.
