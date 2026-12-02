# Phase 5.3.2 — Completion Report
## Shared Consolidated Financial Statements Calculation Engine

**Status:** Complete (pending user acceptance)
**Date:** 2026-12-13
**Plan:** `docs/plans/phase-5.3.2-consolidated-financial-statements.md`
**Predecessor:** Phase 5.3.1 (frozen: classification, mapping validation, closing readiness)
**Environment:** local Docker stack (`proxy`, `app`, `billing`, `db`), PostgreSQL 16, Payload 3.75, Next.js 15, SPA at `apps/billing`.

---

## 1. Summary

Phase 5.3.2 adds **one shared calculation engine** that produces a consolidated
(parent + branches) **Balance Sheet** and consolidated **Profit & Loss** from a
single provenance-aware read of the posted journal, plus central-only API
endpoints and report UI. It consumes the accepted Phase 5.3.1 classification and
mapping-validation foundations without modifying them (only the stale mixed-model
warning string in `closingReadiness.ts` was updated; its code and behaviour are
unchanged).

Key accounting rules implemented:

- **Balance Sheet is an as-of-date position** (FY-start opening position plus
  posted movements through the as-of date). The selected P&L window never
  truncates it.
- **Current-year result on the Balance Sheet is FY-start → as-of**, not the
  selected P&L period. It is derived from P&L-account balances over all posted
  entries in scope (including closing entries, so it stays correct after
  year-end close).
- **Opening-balance provenance**: a posted opening-balance JE that is linked from
  `opening-balances` rows is counted **exactly once**; approved unposted opening
  balances are added once; draft opening balances are ignored with a disclosure;
  legacy prior-JE fallback remains for tenants without OB rows.
- **P&L is period movement**: opening-balance JEs, JE rows linked from
  `opening-balances`, and closing-batch JEs are excluded. Closing JEs still move
  equity in the Balance Sheet.
- **Mixed commercial/non-profit scope** is denied by default (`409
  MIXED_ORGANISATION_MODEL`) and only allowed with explicit `allowMixedModel`,
  with per-model scope groups and a disclosure note.
- **Inter-branch eliminations remain deferred** (v1 presents gross balances with
  a disclosure).
- Contra sections net with the accepted sign convention; all amounts are
  deterministic (`round2`, epsilon 0.01, stable code/name ordering).

---

## 2. Delivered files

### Server

| File | Change |
|------|--------|
| `src/utilities/consolidatedFinancialStatements.ts` | **New.** Shared engine: scope resolution, provenance-aware journal loads for both statements, active-mapping consolidation with classifier fallback, row assembly, contra netting, exceptions/disclosures, deterministic output. Exports `computeConsolidatedBalanceSheet`, `computeConsolidatedProfitLoss`, `ConsolidatedStatementError`. |
| `src/collections/JournalEntries/index.ts` | **Modified.** Two central-only GET endpoints added after `/consolidated-trial-balance`: `/consolidated-profit-loss`, `/consolidated-balance-sheet`. 401 for anonymous/non-billing users, 403 for branch users, engine errors mapped to 400/409 with `{ error, code }`. No existing endpoint touched. |
| `src/utilities/closingReadiness.ts` | **Modified (text only).** Stale “not implemented in Phase 5.3.1” mixed-model warning now points at the explicit 5.3.2 opt-in. Blocker code and readiness semantics unchanged. |
| `src/utilities/consolidated-statements.integration.test.ts` | **New.** 15 integration tests (A1–A12 + endpoint auth/error contract + scope guards). |

### SPA (`apps/billing`)

| File | Change |
|------|--------|
| `src/lib/types.ts` | Consolidated statement response/scope/section/exception/disclosure types. |
| `src/hooks/useConsolidatedStatement.ts` | **New.** Monotonic-request report hook (no stale overwrite on filter change). |
| `src/components/ConsolidatedStatementReport.tsx` | **New.** Shared report renderer: filters (period, branch, mixed-model opt-in), totals cards, section tables, unclassified bucket, exceptions, integrity warnings, disclosures, CSV/PDF/print. |
| `src/pages/reports/ConsolidatedBalanceSheet.tsx` | **New.** Thin page (central-only report). |
| `src/pages/reports/ConsolidatedProfitLoss.tsx` | **New.** Thin page (central-only report). |
| `src/pages/reports/ReportsHub.tsx` | Two new cards under **Business Status**. |
| `src/pages/reports/index.ts` | Barrel exports for the two pages. |
| `src/App.tsx` | Imports, routes `/reports/consolidated-balance-sheet` and `/reports/consolidated-profit-loss`, sidebar entries with `centralOnly: true`. |
| `src/lib/offline/syncEngine.ts` | Both endpoints added to `REPORT_PATHS` so offline report snapshots work. |

No schema change, no migration, no manual DB writes.

---

## 3. API contract (as built)

Both endpoints are GET under `/api/journal-entries`, central-only.

Query: `fiscalYear`, `from`, `to`, `branch`, `allowMixedModel`, `tenant`.

**P&L** returns `statement: 'profit-loss'`, `sections`, `totals`
(`income`, `contraIncome`, `netIncome`, `costOfSales`, `contraCostOfSales`,
`netCostOfSales`, `grossProfit`, `operatingExpense`, `operatingResult`,
`otherIncome`, `otherExpense`, `netProfit`), `exceptions`, `unclassified`,
`disclosures`, `integrityWarnings`, `reconciled`, `scope`, `period`, `metadata`.

**Balance Sheet** returns `statement: 'balance-sheet'`, `sections`, `totals`
(`currentAssets`, `nonCurrentAssets`, `contraAssets`, `netAssets`, `assets`,
`liabilities`, `currentLiabilities`, `nonCurrentLiabilities`, `equity`,
`currentYearResult`, `totalEquity`, `liabilitiesAndEquity`), `resultBasis`
(`fromFiscalYearStart`, `asOf`, `basis`, `preClosingResult`,
`closingPostedWithinScope`, `currentYearResult`), `exceptions`, `unclassified`,
`unclassifiedTotals`, `disclosures`, `integrityWarnings`, `balanced`,
`reconciled`, `scope`, `period`, `metadata`.

Numbers are `round2`; ordering is deterministic; `metadata.generatedAt` is the
only intentionally varying field.

---

## 4. Acceptance evidence (executed)

Command:

```bash
docker compose exec -T app env SEED_LOCAL=true NODE_OPTIONS=--experimental-vm-modules \
  node_modules/.bin/jest --config jest.integration.config.cjs \
  --forceExit --runInBand --colors=false \
  src/utilities/consolidated-statements.integration.test.ts
```

Result: **1 suite passed / 15 tests passed / 0 failed** (~5 s).

| Acceptance area | Test | Result |
|---|---|---|
| A1 as-of BS includes movements outside selected P&L window | A1/A2/A11 | PASS |
| A2 narrow P&L window does not truncate BS current-year result | A1/A2/A11, A2 | PASS |
| A3 OB counted exactly once; drafts ignored and disclosed | A3/A6 | PASS |
| A4 OB JEs excluded from P&L | A4 | PASS |
| A5 closing JEs excluded from P&L, equity kept in BS | A5 | PASS |
| A6 unposted/approved OB added once; warnings mention drafts | A3/A6 | PASS |
| A7 mixed model requires explicit opt-in (409 code, then `scope.model = mixed`) | A7 + endpoint 409 test | PASS |
| A8 inter-branch elimination disclosed as deferred | A8 | PASS |
| A9 branch accounts consolidate through valid active mappings onto template rows; unmapped disclosed and kept | A9/A10 | PASS |
| A10 contra sections present positive and net correctly | A9/A10 | PASS |
| A11 Balance Sheet balances (assets = liabilities + total equity) | A1/A2/A11 | PASS |
| A12 repeated calls deterministic | A12 | PASS |
| Endpoint auth: 401 anonymous, 403 branch user | Central-only API endpoints | PASS |
| Endpoint happy path for both statements | Central-only API endpoints | PASS |
| Scope guard rejects foreign branch; branch filter narrows scope | Consolidation policy | PASS |

---

## 5. Verification evidence (all executed)

| Check | Command | Result |
|---|---|---|
| New integration suite | see §4 | **15/15 pass** |
| SPA typecheck | `cd apps/billing && ../../node_modules/.bin/tsc --noEmit` | **pass** |
| SPA production build | `cd apps/billing && pnpm build` | **pass** (`vite build` 7.79 s) |
| Phase 5.2.1 regression baseline | jest on `balance-sheet-provenance`, `balance-sheet-endpoint`, `consolidated-tb-reconciliation` | **16/17 pass, 1 pre-existing failure** (§6) |
| Graphify refresh | `graphify update .` | **pass** |
| Live HTTP smoke (Docker stack) | node `fetch` against `http://localhost:3000` with login + `Origin: https://sysyah.local` | **anonymous → 401 `{ "error": "Unauthorized" }`; authenticated dev user without an accounting entity → structured 400 `NO_ACCOUNTING_ENTITY`.** Confirms routes, auth gate and JSON error contract are wired on the running server; the full success path is covered by the handler-level integration tests. |

Server typecheck was checked during development; the repo-wide `tsc --noEmit`
continues to report only the pre-existing baseline noise (`Cannot find module
'pg'`, `CoaTemplateAccount.docs`, `OpeningBalance` fields,
`year-end-closing.pg.integration.test.ts`) and **zero errors in the new engine
or the modified `JournalEntries/index.ts`**.

---

## 6. Regression baseline and the one failing test

The Phase 5.2.1 regression suites run as:

```bash
docker compose exec -T app env SEED_LOCAL=true NODE_OPTIONS=--experimental-vm-modules \
  node_modules/.bin/jest --config jest.integration.config.cjs \
  --forceExit --runInBand --colors=false \
  src/utilities/balance-sheet-provenance.integration.test.ts \
  src/utilities/balance-sheet-endpoint.integration.test.ts \
  src/utilities/consolidated-tb-reconciliation.integration.test.ts
```

Result: **3 suites, 17 tests → 16 pass, 1 fail**:
`balance-sheet-endpoint.integration.test.ts › 5) unposted OB
(postedToJournal=false) included as unposted opening balance` expects
`assets = 400`, receives `0` (failure message reads “Expected: 400, Received:
0”).

This is the **pre-existing baseline failure** recorded before Phase 5.3.2
(`balance-sheet-endpoint` 6/7). It was re-run standalone and reproduces
identically; Phase 5.3.2 did not modify the single-tenant `/balance-sheet`
endpoint, OB provenance logic, or `fiscalPeriod.ts`, so it is not caused by this
phase. Per the Phase 5.3.1 freeze it is tracked as separate dev-environment
maintenance rather than fixed inside this scope.

No other regression suite changed status.

---

## 7. Implementation notes and deviations

1. **Netted section totals.** `totals.currentAssets` is reported net of
   `contra_asset` (gross current assets 2065 − contra 80 = 1985 in the fixture),
   consistent with `netAssets`. Contra amounts remain separately visible in
   `sections.contra_*` and `totals.contraAssets`. This matches the engine’s
   single sign convention and is covered by tests.
2. **Unmapped accounts are never dropped.** A branch account without a usable
   active mapping is shown on its own row (`acct:<id>`) with an
   `unmapped-account` exception and still contributes to the balance, so the
   Balance Sheet remains balanced. Such disclosures do not by themselves set
   `reconciled = false`; unresolved/ambiguous classification does.
3. **Mixed model default-deny.** Default behaviour throws
   `ConsolidatedStatementError('MIXED_ORGANISATION_MODEL', 409)`; the explicit
   `allowMixedModel` flag returns both model groups and a disclosure note. This
   preserves the Phase 5.3.1 closing-readiness blocker while enabling review.
4. **Legacy period fallback.** When no fiscal years exist, the engine keeps the
   historical all-posted-to-date basis (reported via `resultBasis.basis`) rather
   than fabricating a fiscal-year window.
5. **Draft OB disclosure.** Draft opening balances are excluded from the numbers
   and reported both in `disclosures.openingBalances.draftEntriesIgnored` and in
   `integrityWarnings`.
6. **Response envelope.** Endpoints return the statement object directly (not
   wrapped in `{ data }`), matching the engine contract and the UI hook.

---

## 8. Deferred / out of scope (unchanged)

- Inter-branch (inter-illaka) eliminations — v1 presents gross balances with a
  disclosure; clearing account `1999` and `transferRef` detection counts are
  reported for future elimination work.
- Changes to the single-tenant `/balance-sheet` and `/profit-loss` endpoints.
- Schema changes, migrations, template reseeding.
- Fixing the pre-existing `balance-sheet-endpoint` test 5 failure (dev
  maintenance, see §6).

---

## 9. Freeze compliance

Not modified in this phase: `consolidatedTrialBalance.ts`, the single-tenant
statement endpoints’ logic, OB provenance rules in `OpeningBalances`/
`JournalEntries` (only new endpoint routes appended), `fiscalPeriod.ts`,
Phase 5.2.2 CTB API/UI, Phase 4 year-end closing behaviour, template
ownership/seeding, and closing-readiness semantics (warning text only). No
migrations or manual DB writes.

Residual integration fixtures from the new suite are purged by its own
`beforeAll` on the next run (`purgeTestFixtures(['p532','b532','pob532',
'pmix532','bmix532'], …)`); they are isolated test tenants and do not affect the
dev seed data.

---

## 10. Next step

User acceptance review of Phase 5.3.2, then freeze. Graphify artifacts were
refreshed after the code changes (`graphify-out/` is expected to be dirty).
