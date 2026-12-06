# Validation Engine — Implementation Notes

Independent, read-only accounting validation for the Syasyah Samaj API-MCP.

Everything under `src/validation/` is pure TypeScript over the raw API payloads:
it never imports application source, never writes to the database, and only
issues GETs when a client is involved. The single source of truth for the public
surface is `contract.ts` (Lead-owned; not modified here).

## Module map

| Module | Responsibility |
| --- | --- |
| `contract.ts` | Public interfaces (authoritative, read-only). |
| `index.ts` | `validationEngine: ValidationEngine`, re-exports, `createValidationEngine()`. |
| `util.ts` | Money math (`round2` half-away-from-zero, `TOLERANCE = 0.01`), date helpers, id normalisation, natural balances, range normalisation. |
| `classify.ts` | Account classification: statement (balance-sheet vs income-statement), P&L bucket, BS bucket, cash/VAT/inventory detection. |
| `checks.ts` | `check`, `moneyCheck`, `aggregateCheck`, `infoCheck`, `emptyDatasetCheck`, `summariseChecks`. |
| `load.ts` | `loadAccountingDataset`: paginated GETs, tenant filtering, normalisation, warnings. |
| `aggregate.ts` | Indexes (accounts, fiscal years), posted-line ranges, per-account movements. |
| `trial-balance.ts` | `computeTrialBalance`. |
| `pnl.ts` | `computeProfitAndLoss`. |
| `balance-sheet.ts` | `computeBalanceSheet`. |
| `cash-flow.ts` | `computeCashFlow`. |
| `vat.ts` | `computeVatSummary`. |
| `inventory.ts` | `computeInventory`. |
| `fixed-assets.ts` | `computeFixedAssets`. |
| `opening-closing.ts` | `computeOpeningClosing`. |
| `double-entry.ts` | `validateDoubleEntry` (ledger-wide entry integrity). |
| `ledger.ts` | `reconcileLedger` (per-account debit/credit vs entry totals vs GL). |
| `journal.ts` | `validateJournal` (pre-post write-path validation of one entry). |
| `compare.ts` | `compareWithApiReports` (independent vs app reports). |

## Sign conventions

- **Opening balances** (`/opening-balances.amount`) are debit-positive: assets
  and expenses positive, liabilities/equity/income negative.
- **Trial balance** rows are debit-positive (`debit`, `credit`, `balance =
  debit − credit`).
- **P&L** is signed in the "natural" income direction: revenue positive,
  expenses positive, and the arithmetic checks use
  `netProfit = income − cogs − otherExpense` (loan/other-income presentation is
  flagged separately).
- **Balance sheet** exposes `assets`, `liabilities`, `equity` as positive
  magnitudes plus `retainedResult` (the current-period P&L result), and the
  independent equation used is
  `difference = assets − (liabilities + equity + retainedResult)`.
  `BS-ASSETS-EQUATION` and `BS-RETAINED-RESULT-EQUATION` both accept either
  convention (retained result folded into or kept out of equity) so a correctly
  booked closing entry is not falsely flagged.
- **Fixed assets** are debit-positive cost/accumulated depreciation subtracts.
- **Cash flow** is net change in cash accounts between range boundaries.

## Classification precedence

`classifyAccount` resolves in this order:

1. `statementSection` (when the API provides one; it is `null` in current data).
2. `financialStatement` / account `type`:
   `asset`/`liability`/`equity` → balance sheet; `income`/`expense` → P&L.
3. Name/code heuristics (e.g. bank, VAT, inventory, cost-of-sales, retained
   earnings) for rows whose type is missing or non-standard.

Fallbacks are reported by `PL-FALLBACK-CLASSIFICATION` /
`BS-FALLBACK-CLASSIFICATION` with `severity: 'low'`, rather than silently
guessed.

Cash/bank detection uses the account `class` (`cash`, `bank`) first, then code
prefixes (1000s) and name keywords. VAT detection uses VAT/tax keywords in
name/code and `tax-types` nature. Inventory detection uses stock/inventory
keywords and the account mapping derived from stock movements.

## Tolerances

- Money comparisons: `0.01` absolute.
- VAT line rounding: `0.02` per document (`VAT-LINE-ROUNDING`, medium).
- Fiscal-year id comparison: `0.5` (ids are often numeric strings).
- Rounding is sign-symmetric half-away-from-zero so `+x` and `−x` round alike.

## Check catalogue (by module)

Severities: `critical` (data corruption / unbalanced), `high`, `medium`, `low`,
`info`.

- **Trial balance**: `TB-DEBIT-CREDIT` (critical), `TB-ROWS`, `TB-NORMAL-SIGNS`,
  `TB-SCOPE`, `TB-EMPTY-DATASET`.
- **P&L**: `PL-ARITHMETIC`, `PL-UNCLASSIFIED-ACCOUNTS`,
  `PL-FALLBACK-CLASSIFICATION`, `PL-HEURISTIC-COGS`,
  `PL-OTHER-INCOME-PRESENTATION`, `PL-SCOPE`.
- **Balance sheet**: `BS-INTERPRETATION`, `BS-ASSETS-EQUATION`,
  `BS-RETAINED-RESULT-EQUATION`, `BS-CLOSING-EQUITY-MOVEMENT`,
  `BS-UNCLASSIFIED-ACCOUNTS`, `BS-FALLBACK-CLASSIFICATION`, `BS-SCOPE`.
- **Cash flow**: `CF-RECONCILE`, `CF-CLASSIFICATION` (fails honestly while the
  app has no activity classification), `CF-UNCLASSIFIED-COUNTERPARTS`,
  `CF-CASH-ACCOUNTS`, `CF-OPENING-SOURCE`, `CF-CASH-LIKE-WITHOUT-CLASS`,
  `CF-SCOPE`.
- **VAT**: `VAT-LINE-ROUNDING`, `VAT-DOC-TOTALS`, `VAT-LEDGER-RECONCILE`,
  `VAT-UNCLASSIFIED-DOC-TYPES`, `VAT-DOCUMENT-BASIS`,
  `VAT-WITHHOLDING-PRESENT`, `VAT-ACCOUNT-MAPPING`, empty check.
- **Inventory**: `INV-NEGATIVE-STOCK` (high), `INV-GL-RECONCILE`,
  `INV-MISSING-RATE`, `INV-COGS-QUANTITY`, `INV-DATA-PRESENT`,
  `INV-ACCOUNT-MAPPING`, `INV-UNTRACKED-SOLD-ITEMS`, empty check.
- **Fixed assets**: `FA-POSTED-CHARGE`, `FA-NET-BOOK-VALUE`, `FA-TOTALS`,
  `FA-MISSING-LIFE` (low), `FA-METHOD`, `FA-DISPOSALS`,
  `FA-SCOPE`, empty check.
- **Opening/closing**: `OC-OPENING-NETS-ZERO`, `OC-OPENING-VS-POSTED`,
  `OC-OPENING-EFFECTIVE`, `OC-NOMINAL-OPENING`, `OC-CARRY-FORWARD` (high),
  `OC-OPENING-SOURCES`, `OC-TRANSITIONS`, `OC-CUMULATIVE-CLOSING`.
- **Double entry**: `DE-ENTRIES-BALANCED` (critical), `DE-ONE-SIDE-PER-LINE`,
  `DE-POSITIVE-LINE-AMOUNTS`, `DE-ZERO-LINE-AMOUNTS`,
  `DE-ENTRIES-WITHOUT-LINES`, `DE-VOID-REVERSALS`, `DE-DUPLICATE-POSTINGS`,
  `DE-UNKNOWN-ACCOUNTS` (high), `DE-INVALID-STATUS`,
  `DE-OPENING-ENTRY-NOMINALS`, `DE-STATUS-ISOLATION`, `DE-SCOPE`.
- **Ledger reconciliation**: `LEDGER-DEBIT-CREDIT`, `LEDGER-BALANCE-SUM-ZERO`,
  `LEDGER-ENTRY-TOTAL-MISMATCH`, `LEDGER-OPENING-LINKAGE`,
  `LEDGER-OPENING-AMOUNTS`, `LEDGER-UNKNOWN-ACCOUNTS`,
  `LEDGER-GL-BALANCES-SHAPE` (info), `LEDGER-SCOPE`.
- **Journal validation** (write path): `JW-BALANCED` (critical), `JW-HAS-LINES`,
  `JW-LINE-SIDE`, `JW-LINE-AMOUNTS`, `JW-ZERO-LINES`, `JW-ACCOUNT-EXISTS`,
  `JW-ACCOUNT-POSTABLE`, `JW-ACCOUNT-ACTIVE`, `JW-OPENING-ENTRY-NOMINALS`,
  `JW-DATE`, `JW-FISCAL-YEAR`, `JW-FISCAL-YEAR-MATCH`, `JW-CLOSED-YEAR`,
  `JW-TENANT` (critical), `JW-STATUS`, `JW-DUPLICATE-SOURCE`, `JW-SCOPE`.
- **Report comparison**: `API-<report>-FETCH` (critical on failure),
  `API-TB-TOTALS-DEBIT/CREDIT`, `API-TB-BALANCED-FLAG`,
  `API-TB-ACCOUNT-ROWS/COVERAGE`, `API-PL-*`, `API-BS-*`,
  `API-GLB-ACCOUNT-ROWS`, `API-GLB-BALANCE-COLUMN`.

## Dataset loading & normalisation

- Collections: `/gl-accounts`, `/fiscal-years`, `/journal-entries`,
  `/tax-types`, `/documents`, `/stock-movements`, `/fixed-assets`,
  `/opening-balances`.
- Pagination: `limit=1000&page=N&depth=0`, looped while `hasNextPage`/`hasMore`
  with safety caps; rows are fetched **sequentially** (see concurrency note).
- Draft entries are excluded unless `includeDraft: true`; entries of another
  fiscal year are dropped with a warning when `fiscalYearId` is supplied; the
  dataset carries all lines needed for cumulative statements.
- Client-side tenant filter: each record's `tenant` relationship must match the
  requested tenant; foreign rows are dropped with a counted warning, unowned
  rows are kept with a warning.
- Normalisation details:
  - documents: `netTotal → subTotal`, `grossTotal → total`, tax-inclusive lines
    are detected from `taxLines[].nature === 'inclusive'`, missing `taxAmount`
    is recomputed from quantity/rate/amount and `taxRate`;
    `taxLines[].nature === 'withholding'` adds an internal `_hasWithholding`
    flag (not in the contract; used only by `VAT-WITHHOLDING-PRESENT`).
  - stock movements: `value` falls back to `(qtyIn − qtyOut) × rate`
    (`rate` falls back to `unitCost`), direction is `in`/`out`/`none`.
  - fixed assets: `purchaseCost → acquisitionCost`,
    `purchaseDate → acquisitionDate`, `salvageValue → residualValue`,
    `depreciationRows` retained and `openingAccumulatedDepreciation` summed for
    rows dated before the fiscal-year start (the loader's opening boundary).
  - opening balances: `amount` kept debit-positive; `status` lower-cased.
  - tax types: no `isVat` field in the API — derived from VAT keywords in
    name/code.

## Statements — implemented rules

- **Trial balance**: posted entries in the range; per-account debit/credit sums
  and `balance = debit − credit`; totals must balance.
- **P&L**: posted entries in the range; buckets from classification
  (revenue/cost-of-sales/expenses), `grossProfit = revenue − costOfSales`,
  `netProfit = grossProfit − expenses`, arithmetic re-checked.
- **Balance sheet**: cumulative posted lines through `range.to` (default: latest
  active fiscal year end); assets/liabilities/equity buckets plus
  `retainedResult` from P&L through the same date.
- **Cash flow**: opening cash (pre-range ledger, else posted opening entry in
  range, else fiscal-year opening balances) → closing cash, `netChange`,
  `difference = closing − (opening + netChange)`; counterpart accounts are
  listed so the missing activity classification is visible.
- **VAT**: output/input VAT from VAT accounts and from document lines; taxable
  base counts only lines with non-zero tax (zero-rate lines counted as exempt);
  net payable = output − input; ledger reconciliation by account.
- **Inventory**: per-item quantity in/out/available and value from stock
  movements; GL reconciliation between computed inventory value and inventory
  account movements; COGS quantity consistency.
- **Fixed assets**: straight-line depreciation over `usefulLifeYears`, whole
  months, month-end periods counted inclusively; charge stops at the disposal
  month and is capped at `disposalDate`; period defaults to the whole fiscal
  year containing the latest posted entry; posted depreciation charges are
  compared against the computed charge; NBV = cost − accumulated − current
  charge; gains/losses on disposal are surfaced via `FA-DISPOSALS`.
- **Opening/closing**: opening balances must net to zero per fiscal year,
  agree with posted opening entries, nominal accounts may not carry opening
  balances, prior-year results must carry forward, fiscal-year transitions and
  cumulative closing balances are checked.

## Live API shapes observed (evidence)

- List endpoints: `{docs, totalDocs, limit, page, hasNextPage, nextPage, …}`.
  `limit=1000` is honoured by the app (verified: `/gl-accounts` returned all 942
  global rows in one response, `hasNextPage: false`).
- `/journal-entries`: `{id, date, narration, status: draft|posted|void,
  isOpenBalanceEntry, postedAt, lines: [{account, debit, credit, qty, rate,
  taxRate, taxAmount, memo}], tenant, fiscalYear, referenceDoc, closingBatch,
  transferRef}`. `where[fiscalYear][equals]=<id>` works; date filters are
  unreliable, so dates are filtered client-side.
- `/gl-accounts`: `{id, code, name, type, class, active, allowManualPosting,
  normalBalance, closingRole, financialStatement, statementSection,
  postingAllowed, parent, group, tenant}`; `statementSection` is `null` in
  practice.
- `/fiscal-years`: `{id, bs_year, label, startDate, endDate, status:
  active|open|closed, isActive, tenant}`.
- `/opening-balances`: `{id, account, fiscalYear, amount (debit-positive),
  postedToJournal, postedJournalEntry, tenant, status: draft|approved|posted|
  reversed|rejected, sourceBatch, closingBatch}`.
- `/tax-types`: `{id, code, name, nature: additive|inclusive|withholding, rate,
  salesAccount, purchaseAccount, active, tenant}` — no `isVat`.
- `/journal-entries/trial-balance`: `{docs: [{account: {id, name, code, type},
  debit, credit, balance}], totals: {debit, credit}, balanced, total, hasMore,
  limit, offset}` (`balance = debit − credit`).
- `/journal-entries/profit-loss`: `{income[], cogs, otherExpense, incomeTotal,
  cogsTotal, otherExpenseTotal, totals: {income, grossProfit, otherExpense,
  expense, netProfit}}`.
- `/journal-entries/balance-sheet`: `{assets[], liabilities[], equity[],
  assetsTotal, liabilitiesTotal, equityTotal, totals: {assets, liabilities,
  equity, liabilitiesEquity}, balanced, integrityWarnings, reconciled}`; the
  equity array can contain a synthetic row
  `{id: null, code: '', name: 'Retained earnings (current period)'}`.
- `/gl-accounts/balances`: `{docs: [{account: {id, code, name}, debit, credit,
  openingBalance, balance}], total, hasMore, limit, offset, openingSource,
  openingFiscalYear, warnings}`.
- `/documents`, `/stock-movements`, `/fixed-assets` return 0 docs on the
  inspected live tenants; their logic is covered by fixtures only. As a
  consequence `VAT-DOCUMENT-BASIS`, inventory document checks and
  fixed-asset posted-charge checks run on documents/fixed assets only when
  data exists.

## Defects / gaps found (with evidence)

1. **Cross-tenant leakage on super-admin reads.** With `tenant=<id>` set,
   `/gl-accounts` returned 942 rows of which 915 belonged to other companies;
   `/fiscal-years` 36 rows → 35 foreign; `/opening-balances` 39 → 37 foreign.
   The loader filters these client-side and warns, but the app should scope
   these collections server-side. This is a real data-exposure defect.
2. **No activity classification for cash flow.** `/gl-accounts` carries
   `financialStatement`/`statementSection` but no operating/investing/financing
   activity, so `CF-CLASSIFICATION` cannot pass honestly (low severity,
   expected failure). Counterpart accounts are reported so a human can classify.
3. **`statementSection` is never populated** on live accounts, so P&L/BS
   groupings fall back to account `type` + name/code heuristics; fallbacks are
   flagged (`PL-FALLBACK-CLASSIFICATION`, `BS-FALLBACK-CLASSIFICATION`, low).
4. **App report payloads are not version-stable.** On tenant 534/FY 1007 the
   independent trial balance (debit 10 000 = credit 10 000) matches the app
   trial-balance report exactly, but the live balance-sheet comparison reports
   `assets`/`equity` as 1/2 row counts (no usable `assetsTotal`), and
   `/gl-accounts/balances` returns `balance`/`openingBalance` combinations that
   cannot be reconciled to movement + opening. `API-BS-ASSETS` /
   `API-GLB-BALANCE-COLUMN` therefore fail on live data while TB totals pass;
   documented as an app-report representation gap, not an engine defect.
5. **Concurrent collection reads fail.** Firing the eight collection GETs in
   parallel against the local nginx/app pair produced intermittent
   `fetch failed` for most collections; the loader fetches sequentially.
   Requests also take ~5 s each (app latency), so a full supervised load takes
   ~45–60 s; the live test uses a 300 s timeout.
6. **`/account-mappings` is a chart-of-accounts template, not a VAT mapping**;
   do not rely on it for VAT account resolution. VAT accounts are resolved from
   account names/codes.
7. **`tax-types` has no VAT flag** and `taxLines` nature drives inclusive vs
   additive computation; withholding presence is recorded internally because
   the contract has no field for it.

## Known limitations

- Cash flow classification is not derivable from the current API; the engine
  surfaces counterparts instead of guessing.
- Documents/stock movements/fixed assets are empty live, so those checks are
  fixture-tested only.
- Balance-sheet and GL-balance report comparison can only be as good as the app
  report payload; both conventions (retained result folded/unfolded) are
  accepted for the independent equation.
- Opening/closing carry-forward checks depend on prior fiscal years being
  loaded; when a dataset only contains one year the engine reports what it can
  and says so in the check notes.
- Fixed-asset depreciation defaults to the fiscal year containing the latest
  posted entry; tenants without posted depreciation entries rely on
  `FA-POSTED-CHARGE`/`FA-NET-BOOK-VALUE` only for rows with data.

## Tests

- `tests/validation/util.test.ts` — money/date/id helpers.
- `tests/validation/accounting.test.ts` — classification, TB, P&L, BS (both
  interpretations), CF, opening/closing, double entry, ledger, engine surface.
- `tests/validation/vat-inventory-fixed.test.ts` — VAT, inventory, fixed assets.
- `tests/validation/journal.test.ts` — write-path journal validation.
- `tests/validation/loader.test.ts` — fake `AppClient`: pagination, tenant
  filtering, normalisers, fetch failures.
- `tests/validation/compare.test.ts` — fake client: report comparisons,
  mismatches, fetch failures, pagination.
- `tests/validation/live.test.ts` — opt-in (`API_MCP_LIVE=1`) smoke test
  against tenants 534/FY 1007 and 533/FY 1006; verifies load, statement math,
  no critical ledger failures and that every app report is fetchable.

Run: `cd tools/api-mcp && npx vitest run tests/validation` (101 tests, live
skipped by default). Typecheck: `npx tsc --noEmit` from `tools/api-mcp`.
