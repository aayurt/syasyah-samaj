# Phase 5.3.2 — Shared Consolidated Financial Statements Calculation Engine

**Status:** Completed (pending user acceptance)
**Date:** 2026-12-13
**Completion report:** `phase-5.3.2-completion-report.md`
**Scope owner:** Accounting platform
**Related:** `phase-5.3.1-classification-closing-readiness.md`,
`phase-5.3.1-completion-report.md`, `20261121-completion-plan.md` (Phase 5.2.2
consolidated trial balance), Phase 4 year-end closing.

---

## 1. Problem statement

Phase 5.2.2 delivered a consolidated **trial balance** (debit/credit totals per
mapped template account) and Phase 5.3.1 delivered the classification
(`statementSection`), mapping-validation and closing-readiness foundations.
There is still no consolidated **Balance Sheet** or consolidated **Profit &
Loss**, and the two single-tenant statement endpoints built in Phase 5.2.1:

- do not consume the Phase 5.3.1 statement taxonomy (they group by `type`),
- do not exclude opening-balance or closing journal entries from P&L,
- inject a synthetic "retained earnings (current period)" row instead of
  deriving the current-year result from the fiscal-year-to-date P&L,
- cannot present a parent + branch group as one set of statements.

Phase 5.3.2 builds **one shared calculation engine** that produces both
consolidated statements from a single, provenance-aware read of the posted
journal. It does not redesign the accepted classification, mapping or closing
foundations; it consumes them.

## 2. Decision log

| ID | Decision | Rationale |
|----|----------|-----------|
| D1 | New engine module `src/utilities/consolidatedFinancialStatements.ts` exports `computeConsolidatedBalanceSheet()` and `computeConsolidatedProfitLoss()` over one shared data core (`buildConsolidatedScope`, `loadStatementMovements`, `consolidateAccountRows`). | "Shared" engine: both statements must agree on scope, provenance, mapping and rounding. A single core prevents the two statements drifting apart. |
| D2 | Scope = the user's accounting entity (parent) plus its direct branches, reusing `resolveUserAccountingEntityId` and the Phase 5.2.2 one-level rule. A `branch` parameter narrows the group to a single branch (parent excluded, as in the consolidated trial balance). | Two-level hierarchy is enforced by the tenancy model; no descendant traversal exists or is needed. |
| D3 | Branch (and parent) accounts consolidate onto parent template accounts through **valid active `account-mappings`**, validated with the real `computeMappingValidation()` + `isMappingActivatable()` policy (section and contra compatibility included). Accounts without a usable mapping are presented as their own rows and disclosed as consolidation exceptions; they are never silently dropped. | Builds directly on the accepted Phase 5.3.1 mapping/classification foundations; the accepted mapping validation gate — not a second, weaker rule — decides what consolidates. |
| D4 | When an account has no usable `statementSection`, the engine invokes the authoritative `classifyAccount()` classifier (explicit → contra name → group → closing role → verified type → unresolved) and marks the row `classificationSource: 'classifier-fallback'` with `requiresReview`. Unresolved accounts go to an explicit `unclassified` bucket. | Reports must show real charts that predate the 5.3.1 backfill, without inventing a parallel classification rule and without silently guessing asset/liability current-ness. |
| D5 | **Profit & Loss = movement for the selected period.** Period is the fiscal year narrowed by `from`/`to` (`resolveReportPeriod`). Posted entries only; entries with `isOpenBalanceEntry`, entries linked from `opening-balances`, and entries carrying a `closingBatch` are excluded. | The P&L is a movement statement; opening positions and year-end closing entries are balance-sheet events, not period income/expenditure. |
| D6 | **Balance Sheet = as-of-date position.** The as-of date (`to`) is authoritative; balances are the fiscal-year opening position plus posted movements from fiscal-year start through the as-of date. The selected P&L window never truncates the Balance Sheet. | An as-of-date statement must agree with the ledger at that date regardless of which P&L comparison window the user picked. |
| D7 | The Balance Sheet's **current-year result is fiscal-year-start → as-of-date**, not the selected P&L period. It is presented as a synthetic equity line (`currentYearResult`) and included in `liabilitiesAndEquity`. | Carried forward directly from the Phase 5.3.1 freeze: the BS result is YTD, not period-limited. |
| D8 | Opening positions per tenant and fiscal year are taken from `opening-balances` when present: an OB whose linked journal entry is posted is already in the journal and is counted **exactly once**; an unposted OB (`approved`/`posted` and not represented by a posted JE) is added once at opening. Only `draft` OB rows are ignored with a warning. When a tenant has no OB rows for the fiscal year the engine falls back to posted entries dated before the fiscal-year start (legacy/direct-cutover path) and discloses `openingSource: 'legacy-journal'`. | Preserves the accepted Phase 4/Phase 5.2.1 provenance contract and closes the "counted twice" failure mode; distinguishes "no OB module usage" from "OB row ignored". |
| D9 | Closing entries (`closingBatch` present) are excluded from the P&L statement but are included in Balance Sheet balances: their equity effect (retained earnings / accumulated fund) remains visible, and a Balance Sheet taken after a closing date shows the residual current-year result folded into equity. | Explicit Phase 5.3.1 freeze rule: closing JEs are not P&L movement but their equity balances remain in the Balance Sheet. |
| D10 | Mixed commercial + non-profit scope is **explicitly gated**: the engine refuses to mix models unless the caller opts in with `allowMixedModel=true`, and then returns `model: 'mixed'`, per-model tenant groups and per-model totals plus a `MIXED_ORGANISATION_MODEL` disclosure. No silent mixing. | Directly answers the Phase 5.3.1 readiness blocker `MIXED_ORGANISATION_MODEL`; combined statements across two accountability models are a policy decision that must be requested by the user. |
| D11 | Inter-branch eliminations remain **deferred** in v1. Statements present gross balances and disclose detected inter-illaka transfer entries (`transferRef`, clearing account `1999`) with `eliminationStatus: 'deferred'`. | Phase 5.3.1 exclusions explicitly defer elimination; v1 must disclose the limitation rather than pretend it is eliminated. |
| D12 | No schema change, no migration, no backfill and no manual DB write. New read-only endpoints `GET /journal-entries/consolidated-balance-sheet` and `GET /journal-entries/consolidated-profit-loss` are central-only. The existing single-tenant `/balance-sheet` and `/profit-loss` endpoints are **not modified** (Phase 5.2.1/5.2.2 regression protection). | The engine is a calculation layer over accepted data; new statements get new read surfaces. |
| D13 | Statement rows are deterministic: sections in canonical `SECTION_META` order, rows sorted by `code` then `name`, all amounts `round2`, balance tolerance `0.01`, no `Date.now()`-dependent ordering. Response carries `generatedAt` only as metadata. | Reproducible statements are a prerequisite for audit and for snapshot-based offline reports. |
| D14 | Amount sign convention: every row carries `debit`, `credit` and a signed `amount` computed with the section's declared normal balance. Contra sections carry their natural (reducing) side as positive `amount` and are **subtracted** in the derived subtotals (`netIncome = income − contra_income`, `netCostOfSales = cost_of_sales − contra_cost_of_sales`). | Mirrors the accepted `SECTION_META` taxonomy so reports, classification and closing readiness agree on the meaning of a contra balance. |

## 3. Scope

In scope:

1. Shared engine for consolidated Balance Sheet and consolidated Profit & Loss,
   with unit-consistent provenance, opening balances, closing entries and
   mapping-based consolidation.
2. P&L presentation by the 7 P&L sections with derived subtotals (net income,
   net cost of sales, gross profit, operating result, net profit) and contra
   netting.
3. Balance Sheet presentation by the 9 BS sections with derived totals
   (`assets`, `contraAssets`, `netAssets`, `liabilities`, `equity`,
   `currentYearResult`, `liabilitiesAndEquity`) and the balanced check.
4. Consolidation exceptions/disclosures: unmapped accounts, inactive/invalid
   mappings, mapping-scope mismatches, classifier fallbacks, unresolved
   classifications, mixed-model disclosure, deferred inter-branch elimination,
   opening-balance provenance warnings.
5. Central-only read endpoints and Reports Hub pages for the two consolidated
   statements.
6. Focused integration tests proving the accounting invariants below; Phase
   5.2.1 regression suites must stay green.

Out of scope (explicit exclusions):

- Inter-branch elimination, unrealised profit elimination, minority interests,
  currency translation (NPR only).
- Multi-level (branch-of-branch) consolidation.
- Changes to the existing single-tenant `/balance-sheet` and `/profit-loss`
  endpoints, to `consolidatedTrialBalance`, `statementSections`,
  `statementClassification`, `accountMappingValidation`, `closingReadiness`
  behaviour (message text only), `fiscalPeriod`, Phase 4 closing or the Phase
  5.2.2 CTB API/UI.
- Cash-flow statement, segment reporting, comparative prior-period columns.
- Schema changes, migrations, data backfill, dev fixture cleanup.

## 4. Accounting semantics (acceptance rules)

The engine must satisfy all of the following. Each is covered by an explicit
test (see §7).

- **A1 As-of-date Balance Sheet:** with P&L `from` set mid-period and a later
  `to`, the Balance Sheet still includes fiscal-year-start → as-of movements,
  not just the selected P&L window.
- **A2 Current-year result is FY-start → as-of:** the Balance Sheet synthetic
  current-year-result line equals the FY-to-date P&L result (pre-closing), even
  when the P&L statement is requested for a narrower window.
- **A3 Posted OB journal entry counted once:** an `opening-balances` row linked
  to a posted opening-balance JE contributes exactly once to the Balance Sheet
  (not twice: once from the OB row and once from the JE).
- **A4 OB JEs excluded from P&L:** an `isOpenBalanceEntry` JE inside the P&L
  period is excluded from revenue/expense and net profit.
- **A5 Closing JEs excluded from P&L, equity preserved in BS:** a
  `closingBatch` JE inside the period is excluded from P&L; its credit to the
  closing equity account remains in Balance Sheet equity. A Balance Sheet
  taken after the closing date shows a zero residual current-year result (the
  result is in equity, not double counted).
- **A6 Unposted opening balances follow provenance rules:** an unposted
  `approved` OB contributes to the Balance Sheet opening position once; a
  `draft` OB does not contribute and is disclosed; a posted-but-unlinked OB
  claim is not silently accepted.
- **A7 Mixed-commercial/non-profit consolidation is explicit:** mixed scope is
  rejected by default with `MIXED_ORGANISATION_MODEL`; with
  `allowMixedModel=true` the response carries `model: 'mixed'`, model groups,
  per-model totals and the same disclosure.
- **A8 Inter-branch eliminations deferred:** the response states
  `eliminationStatus: 'deferred'`, presents gross balances, and discloses
  detected inter-illaka transfer entries when present.
- **A9 Mapping-based consolidation:** a branch account with a valid active
  mapping is consolidated into the parent template row; an unmapped branch
  account is presented as its own row and disclosed, never dropped.
- **A10 Contra netting:** `contra_income` and `contra_cost_of_sales` reduce
  their parent sections in the P&L subtotals and `contra_asset` reduces total
  assets in the Balance Sheet.
- **A11 Balanced balance sheet:** assets = liabilities + equity + current-year
  result within 0.01 for consistent fixtures; `balanced: true`.
- **A12 Deterministic output:** repeated calls with unchanged data produce
  byte-identical statement rows and totals (metadata `generatedAt` excepted).

## 5. Engine architecture

```
params (fiscalYear, from, to, branch, allowMixedModel)
        │
        ▼
buildConsolidatedScope()          tenants + model detection + mixed gate
        │
        ▼
resolveReportPeriod()             FY-authoritative period, fyStart/asOf
        │
        ▼
loadStatementMovements()          posted journal (classified by provenance):
        │                           - opening balance JEs
        │                           - closing batch JEs
        │                           - ordinary movements
        │                         + opening-balances (posted-once rules)
        ▼
consolidateAccountRows()          account → mapped template / own row,
        │                           section (explicit or classifier fallback),
        │                           statement grouping, exceptions
        ├──────────────► buildProfitLoss()   period movement only
        └──────────────► buildBalanceSheet()  opening + FY-to-as-of position
```

Shared core guarantees: one scope, one period resolution, one account/metadata
load, one mapping validation pass, one rounding/sorting policy.

## 6. API contract

Both endpoints are central-only (`isBillingUser` + `isCentralUser`).

### `GET /api/journal-entries/consolidated-profit-loss`

Query: `fiscalYear`, `from`, `to`, `branch`, `allowMixedModel` (`true`/`false`).

Response (abridged):

```jsonc
{
  "statement": "profit-loss",
  "scope": { "parentTenant": {...}, "tenants": [...], "model": "commercial",
             "mixedModel": false, "modelGroups": [...], "branchFilter": null },
  "period": { "fiscalYearId": 1, "fiscalYearLabel": "2083-84",
              "from": "...", "to": "...", "fyStart": "..." },
  "sections": {
    "income": { "label": "Income", "total": 12000, "rows": [ {"code","name","amount","debit","credit","mapped","source"} ] },
    "contra_income": { ... }, "cost_of_sales": { ... },
    "contra_cost_of_sales": { ... }, "operating_expense": { ... },
    "other_income": { ... }, "other_expense": { ... }
  },
  "totals": { "income": 12000, "contraIncome": 500, "netIncome": 11500,
              "costOfSales": 4000, "contraCostOfSales": 250, "netCostOfSales": 3750,
              "grossProfit": 7750, "operatingExpense": 2750,
              "operatingResult": 5000, "otherIncome": 300, "otherExpense": 200,
              "netProfit": 5100 },
  "exceptions": [ { "type": "unmapped-account" | "inactive-mapping" | "invalid-mapping" |
                    "mapping-scope-mismatch" | "classification-unresolved" |
                    "classifier-fallback", "account": {...}, "tenant": ..., "amount": ... } ],
  "disclosures": { "mixedModel": {...}, "interBranchElimination": {...},
                   "modelBasisNote": "..." },
  "integrityWarnings": [],
  "reconciled": true,
  "metadata": { "generatedAt": "...", "engineVersion": "5.3.2" }
}
```

### `GET /api/journal-entries/consolidated-balance-sheet`

Query: same as P&L (`from` does not truncate the position).

Response (abridged):

```jsonc
{
  "statement": "balance-sheet",
  "scope": { ... },
  "period": { "fiscalYearId": 1, "asOf": "...", "fyStart": "...",
              "openingSource": "opening-balances" | "legacy-journal" },
  "sections": {
    "current_asset": {...}, "non_current_asset": {...}, "contra_asset": {...},
    "current_liability": {...}, "non_current_liability": {...},
    "equity_capital": {...}, "equity_retained_earnings": {...},
    "equity_accumulated_fund": {...}, "equity_other": {...}
  },
  "totals": { "assets": ..., "contraAssets": ..., "netAssets": ...,
              "liabilities": ..., "equity": ..., "currentYearResult": ...,
              "totalEquity": ..., "liabilitiesAndEquity": ... },
  "resultBasis": { "fromFiscalYearStart": "...", "asOf": "...",
                   "preClosingResult": ..., "closingPostedWithinScope": false },
  "exceptions": [...], "disclosures": {...},
  "balanced": true, "integrityWarnings": [], "reconciled": true,
  "metadata": { "generatedAt": "...", "engineVersion": "5.3.2" }
}
```

Errors: `401` unauthorised, `403` non-central, `400` invalid scope/period,
`409` `MIXED_ORGANISATION_MODEL` when mixed scope is not explicitly allowed.

## 7. Verification plan

New suite `src/utilities/consolidated-statements.integration.test.ts`
(real Payload + PostgreSQL, no mocks) covering A1–A12, plus focused
re-execution of the Phase 5.2.1 statement/CTB regression suites:

- `src/utilities/balance-sheet-provenance.integration.test.ts`
- `src/utilities/consolidated-trial-balance.integration.test.ts`
- `src/utilities/consolidated-tb-reconciliation.integration.test.ts`

Static checks: `pnpm exec tsc --noEmit` for the touched server files,
`pnpm --dir apps/billing exec tsc --noEmit` for the SPA, and `pnpm exec jest`
for unit suites that import the classifier/section helpers.

## 8. Preserved behaviour (must not regress)

- `consolidatedTrialBalance.ts` output, mapping validity subset and OB warnings.
- OB provenance decisions of the Phase 5.2.1 `/balance-sheet` endpoint.
- `fiscalPeriod.ts` FY-authoritative period resolution.
- Phase 5.2.2 CTB API/UI and Phase 5.3.1 mapping-validation tests.
- Phase 4 year-end closing batches (including successor OBs).
- Statement template ownership/seeding and closing readiness semantics; only
  the stale mixed-model warning text is updated to reference the new explicit
  opt-in.

## 9. Traceability

| Acceptance area | Requirement source | Evidence |
|-----------------|--------------------|----------|
| A1–A2 as-of & YTD result | Phase 5.3.1 freeze, Balance Sheet rules | integration tests |
| A3/A6 OB provenance | Phase 4/5.2.1 provenance contract | integration tests |
| A4/A5 OB+closing exclusions | Phase 5.3.1 freeze, closing readiness | integration tests |
| A7 mixed model | Closing readiness `MIXED_ORGANISATION_MODEL` | integration tests + disclosure |
| A8 eliminations deferred | Phase 5.3.1 §10 exclusions | response disclosure + test |
| A9 mapping consolidation | Phase 5.3.1 mapping validation | integration tests |
| A10 contra netting | `SECTION_META.isContra` taxonomy | integration tests |
| A11/A12 balance & determinism | Statement acceptance | integration tests |

## 10. Deliverables

1. `src/utilities/consolidatedFinancialStatements.ts` — shared engine.
2. `src/collections/JournalEntries/index.ts` — two central-only read endpoints.
3. `src/utilities/consolidated-statements.integration.test.ts` — A1–A12 tests.
4. SPA: consolidated Balance Sheet and P&L pages, data hook, routes, Reports
   Hub cards, report paths in the offline sync engine, response types.
5. `src/utilities/closingReadiness.ts` — mixed-model warning text only.
6. `docs/plans/phase-5.3.2-completion-report.md` — completion evidence.
