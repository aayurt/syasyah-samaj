# Independent Accounting Validation

The application can return HTTP 200 with a report that is internally consistent
and still financially wrong. It can also return a report that disagrees with its
own ledger because of a classification or aggregation defect. Neither case is
visible to a test that reads the report and compares it with itself.

`validate_accounting` does not trust the application's reports. It loads the raw
posted data, recomputes every statement in TypeScript, compares the result with
the application's report endpoints, and separately checks amounts that the
scenario derived from the transactions it created.

## 1. Principles

1. **Recompute, do not copy.** Every statement is built from journal lines and
   document records, not from an API total.
2. **Posted data only.** Balance computations use lines whose entry status is
   `posted`. Draft and void lines are reported as evidence and excluded from
   balances.
3. **No application code.** The engine imports nothing from the Payload
   collections, posting services or report handlers. It has no database access.
4. **Compare explicitly.** The application's report values are fetched and
   compared field by field. A difference is a failed check, not a silent
   fallback.
5. **Expectations come from inputs.** A scenario passes the amounts implied by
   the transactions it created. It never reads an application total and feeds it
   back as the expected value.
6. **Failures keep evidence.** Each check reports expected, actual and
   difference, plus the dataset scope and any truncation warning.

The engine lives in `src/validation/`. It is invoked by the `validate_accounting`
and `validate_journal_entry` tools and by scenarios through `runValidation()`.

## 2. Input dataset

`loadAccountingDataset()` issues GET requests through the same `AppClient` used
by the rest of the toolkit. Nothing is written.

| Collection | Endpoint | Safety cap | Used for |
| --- | --- | --- | --- |
| GL accounts | `/api/gl-accounts` | 20,000 | Account types, classes, normal balances, posting flags, statement classification |
| Fiscal years | `/api/fiscal-years` | 1,000 | Period boundaries, status, opening/closing and carry-forward |
| Journal entries | `/api/journal-entries` | 20,000 (configurable) | Double-entry, ledger, trial balance, all statements |
| Tax types | `/api/tax-types` | 1,000 | VAT rate identification |
| Documents | `/api/documents` | 5,000 | VAT, sales/purchase value, inventory and receivable checks |
| Stock movements | `/api/stock-movements` | 20,000 | Inventory quantity and value reconciliation |
| Fixed assets | `/api/fixed-assets` | 2,000 | Depreciation and net book value |
| Opening balances | `/api/opening-balances` | 5,000 | Opening position and carry-forward |

Pagination uses a page limit of 100 and `depth: 0`. When a cap is reached the
engine adds a warning that later rows were not loaded; a truncated dataset can
make some checks inconclusive.

Records are normalised: ids to strings, money to numbers rounded to two
decimals, dates to `YYYY-MM-DD`, and tenant relationships resolved from the
various field names the application uses. Rows that belong to another tenant are
dropped with a warning, because a super-admin session can see more than the
selected company.

For a fiscal-year validation, entries explicitly belonging to another fiscal
year are excluded and counted in a warning. Draft entries are excluded unless
the loader is called with `includeDraft`. Void entries remain in the dataset so
void/reversal checks can see them, but their lines do not contribute to posted
balances.

## 3. Recomputation pipeline

```
load dataset
  ├─ double-entry checks         DE-*
  ├─ journal-entry checks        JW-*        (single-entry tool)
  ├─ trial balance               TB-*
  ├─ profit and loss             PL-*
  ├─ balance sheet               BS-*
  ├─ cash flow                   CF-*
  ├─ VAT summary                 VAT-*
  ├─ inventory                   INV-*
  ├─ fixed assets                FA-*
  ├─ opening/closing             OC-*
  ├─ API comparisons             API-*
  └─ scenario expectations       EXPECT-*
```

The engine returns structured statements, checks, warnings and a summary. Each
check carries `name`, `passed`, `expected`, `actual`, an optional `difference`,
`severity` and a `note` explaining the rule.

## 4. Rules

### 4.1 Double-entry integrity (`DE-*`)

| Rule | Severity | What it proves |
| --- | --- | --- |
| `DE-ENTRIES-BALANCED` | critical | Every entry, whatever its status, has total debit = total credit within 0.01. |
| `DE-ONE-SIDE-PER-LINE` | high | No line carries both a debit and a credit. |
| `DE-POSITIVE-LINE-AMOUNTS` | high | Debit and credit amounts are non-negative; a negative would hide a reversal inside a line. |
| `DE-ZERO-LINE-AMOUNTS` | low | Zero-value lines are noise. |
| `DE-ENTRIES-WITHOUT-LINES` | medium | No empty entries. |
| `DE-VOID-REVERSALS` | high | A voided entry has an exact opposite posted reversal; the original and reversal net to zero. |
| `DE-DUPLICATE-POSTINGS` | high | One source document (`referenceDoc`) produces at most one posted entry. |
| `DE-UNKNOWN-ACCOUNTS` | high (info if no chart loaded) | Every line references an account in the loaded chart. |
| `DE-INVALID-STATUS` | low | Status is `draft`, `posted` or `void`. |
| `DE-OPENING-ENTRY-NOMINALS` | low | Opening entries touch balance-sheet accounts only. |
| `DE-STATUS-ISOLATION` | info | Reports how many posted, draft and void lines exist and confirms only posted lines enter balances. |
| `DE-SCOPE` | info | Records how many entries, lines and accounts were validated. |

### 4.2 Journal entry (`JW-*`)

`validate_journal_entry` applies the same invariants to one entry and adds
context checks:

- `JW-BALANCED` (critical) — debit equals credit.
- `JW-HAS-LINES` (high) — at least two lines.
- `JW-LINE-SIDE`, `JW-LINE-AMOUNTS` (high), `JW-ZERO-LINES` (low).
- `JW-ACCOUNT-EXISTS` (critical when a chart is available) and
  `JW-ACCOUNT-POSTABLE` (high) / `JW-ACCOUNT-ACTIVE` (medium).
- `JW-OPENING-ENTRY-NOMINALS` (low).
- `JW-FISCAL-YEAR` (high) — the date falls inside a loaded fiscal year;
  `JW-FISCAL-YEAR-MATCH` (high) — the entry's `fiscalYear` relationship is the
  year containing its date.
- `JW-CLOSED-YEAR` (high) — a non-draft entry does not fall in a closed year.
- `JW-DATE` (high) — a valid date exists.
- `JW-TENANT` (critical) — the entry belongs to the tenant being validated.
- `JW-STATUS` (low).
- `JW-DUPLICATE-SOURCE` (high) — the same source document has already been
  posted by another entry in the loaded ledger.
- `JW-SCOPE` (info) — records the entry, its line count and its debit/credit
  totals for traceability.

### 4.3 Trial balance (`TB-*`)

Built from posted lines grouped by account:

- `TB-DEBIT-CREDIT` (critical) — total debits equal total credits within 0.01.
- `TB-ROWS` (info) — rows exist, or the ledger is empty.
- `TB-NORMAL-SIGNS` (low) — accounts whose balance contradicts `normalBalance`.
  This is a review flag, not a hard failure: overdrawn banks and contra accounts
  are legitimate.
- `TB-SCOPE` (info) — line and account counts plus the date range.

A trial balance that balances is necessary but not sufficient. Equal and wrong
totals still balance, which is why P&L, balance sheet and expectations are also
checked.

### 4.4 Profit and loss (`PL-*`)

Accounts are classified from `statementSection`, `financialStatement`, type and
name. Revenue, cost of sales, operating expenses, other income and other expense
are aggregated from posted movements.

- `PL-ARITHMETIC` (info) — `netProfit = (revenue − costOfSales) − expenses +
  otherIncome − otherExpense`.
- `PL-UNCLASSIFIED-ACCOUNTS` (low) — accounts with movement but no usable
  classification are named, never silently dropped.
- `PL-FALLBACK-CLASSIFICATION` (low) — classification came from account type
  only; the income/expense split is reliable but the cost-of-sales split is not.
- `PL-HEURISTIC-COGS` (low) — cost of sales inferred from name/type rather than
  an explicit statement section.
- `PL-SCOPE`, `PL-OTHER-INCOME-PRESENTATION` (info).

`netProfit` is the P&L result for the range. The balance-sheet check keeps the
still-open result separate as `retainedResult`.

### 4.5 Balance sheet (`BS-*`)

Assets, liabilities and equity are cumulative through the range end. Closing
entries may or may not be posted, so both accepted interpretations are evaluated:

1. **Closed:** `assets − liabilities − equity = 0`.
2. **Open:** `assets − liabilities − equity = retainedResult`, where
   `retainedResult` is the current-period P&L result still sitting in nominal
   accounts.

| Rule | Severity | Meaning |
| --- | --- | --- |
| `BS-ASSETS-EQUATION` | critical when neither interpretation holds; high when it does | `A − L − E` equals 0 or the open result. |
| `BS-RETAINED-RESULT-EQUATION` | critical when neither holds | The difference equals the still-open period result. |
| `BS-INTERPRETATION` | critical when neither holds | States which interpretation reconciled, or the exact gap. |
| `BS-CLOSING-EQUITY-MOVEMENT` | info | A retained-earnings/accumulated-fund equity account moved, consistent with closing entries. |
| `BS-UNCLASSIFIED-ACCOUNTS` | low | Balance-sheet movements without a usable type are excluded and named. |
| `BS-FALLBACK-CLASSIFICATION` | low | Side inferred from account type only; totals unaffected, presentation may differ. |
| `BS-SCOPE` | info | Cumulative scope and line/account counts. |

Checking both interpretations avoids a false failure in a build that does not
post closing entries, while still failing when neither identity holds.

### 4.6 Cash flow (`CF-*`)

Cash and bank accounts are identified from the account `class` field. Opening
cash comes from opening balances or posted opening entries; closing cash is the
independently summed balance at the range end.

- `CF-RECONCILE` (high) — `openingCash + netChange = closingCash`.
- `CF-CLASSIFICATION` (low, always reports `false`) — the application stores no
  operating/investing/financing classification. The engine reports the entire
  movement as operating and states `classified: false`; it does not pretend to
  know the split.
- `CF-UNCLASSIFIED-COUNTERPARTS` (low) — every non-cash account with movement is
  listed for manual classification.
- `CF-CASH-ACCOUNTS` (medium) — at least one cash/bank account was found.
- `CF-OPENING-SOURCE` (info) — where opening cash came from.
- `CF-CASH-LIKE-WITHOUT-CLASS` (low) — asset accounts that look like cash by name
  but are not tagged with class `cash` or `bank`.
- `CF-SCOPE` (info).

The reconciliation identity is validated. The activity split is not, and is
labelled as such.

### 4.7 VAT (`VAT-*`)

VAT is computed from posted documents, using their line tax amounts and tax
types. Output VAT comes from sales invoices and credit notes; input VAT from
purchase invoices and debit notes.

- `VAT-LINE-ROUNDING` (medium) — the sum of line VAT agrees with the document
  `taxTotal` within a rounding tolerance.
- `VAT-DOC-TOTALS` (medium) — `grossTotal = netTotal + taxTotal`. Withholding
  documents are excluded because the application nets withheld tax out of the
  gross.
- `VAT-LEDGER-RECONCILE` (low) — net document VAT versus net credit movement on
  VAT-named ledger accounts. The mapping is name-based.
- `VAT-UNCLASSIFIED-DOC-TYPES` (low) — documents with tax but an unrecognised
  type are excluded from output/input VAT and named.
- `VAT-DOCUMENT-BASIS` (info) — document counts, taxable sales/purchases, exempt
  sales, output, input and net payable.
- `VAT-WITHHOLDING-PRESENT` (info) — some documents carry withholding-nature
  tax. It is included in `taxTotal` but is not VAT payable; the exact split is
  not available because the dataset keeps only a flag.
- `VAT-ACCOUNT-MAPPING` (low) — no VAT-named account was found, so the ledger
  reconciliation is zero by definition.

### 4.8 Inventory (`INV-*`)

Stock movements are grouped by item.

- `INV-NEGATIVE-STOCK` (high) — `qtyOut > qtyIn` implies negative on-hand stock:
  an issue without a receipt, back-dated movements, or incomplete tracking.
- `INV-COGS-QUANTITY` (low) — units sold on posted sales documents versus units
  moved out, for inventory items only.
- `INV-GL-RECONCILE` (low) — net value change implied by movements versus
  movement on inventory-named GL accounts. The account is matched by name because
  the dataset has no explicit inventory account mapping.
- `INV-MISSING-RATE` (low) — movements with quantity but zero unit cost, which
  understates derived inventory value.
- `INV-DATA-PRESENT`, `INV-UNTRACKED-SOLD-ITEMS` (info) — movement counts and
  items sold without stock movements.
- `INV-ACCOUNT-MAPPING` (low) — no inventory-named account exists.

Inventory value is an estimate from movements, not a valuation policy. The
checks are designed to surface inconsistencies, not to replace a costing engine.

### 4.9 Fixed assets (`FA-*`)

Depreciation is recomputed straight-line:

```
monthlyCharge = (cost − residual) / (usefulLifeYears × 12)
periodCharge  = monthlyCharge × months in period, capped at depreciable base
netBookValue  = cost − accumulatedDepreciation
```

- `FA-POSTED-CHARGE` (medium) — recomputed period charge matches the
  depreciation rows the application posted.
- `FA-NET-BOOK-VALUE` (high) — NBV is never negative and accumulated
  depreciation never exceeds cost.
- `FA-TOTALS` (info) — `NBV total = cost total − closing accumulated total`.
- `FA-MISSING-LIFE` (low) — assets without a usable life cannot be validated.
- `FA-METHOD` (info) — states that straight-line is an engine assumption; the
  application stores no depreciation method.
- `FA-DISPOSALS` (low) — disposal proceeds versus NBV, reported as gain/loss for
  review.
- `FA-SCOPE` (info) — records the recomputed charge and asset count when a
  generic depreciation-expense mapping is unavailable, so no ledger
  cross-check is invented.

### 4.10 Opening and closing balances (`OC-*`)

- `OC-OPENING-NETS-ZERO` (medium) — effective opening balances net to zero
  across balance-sheet accounts.
- `OC-OPENING-VS-POSTED` (low) — opening rows linked to a posted entry equal the
  posted opening journal lines.
- `OC-OPENING-EFFECTIVE` (low) — posted opening lines plus approved-but-unposted
  rows equal the effective opening total.
- `OC-NOMINAL-OPENING` (low) — income-statement accounts are not carried forward.
- `OC-CARRY-FORWARD` (high when mismatched) — prior-year closing balance equals
  current-year effective opening, per account. When no prior year or prior lines
  are loaded, the check is informational rather than a silent pass.
- `OC-OPENING-SOURCES`, `OC-TRANSITIONS` (info) — effective/draft/reversed/
  rejected row counts and the fiscal-year transitions used.
- `OC-CUMULATIVE-CLOSING` (info) — cumulative balance-sheet closing balance.

## 5. Expectation mechanism

Scenarios derive an expectation from the raw inputs they created and pass it as
`expectations` to `validate_accounting`:

```json
{
  "revenue": 10000,
  "expenses": 0,
  "netIncome": 10000,
  "totalAssets": 11300,
  "totalLiabilities": 1300,
  "totalEquity": 10000,
  "cash": 11300,
  "vatPayable": 1300,
  "receivable": 0,
  "tolerance": 0.02
}
```

Supported keys:

| Key | Check | Compared with |
| --- | --- | --- |
| `revenue` | `EXPECT-REVENUE` | P&L revenue |
| `expenses` | `EXPECT-EXPENSES` | P&L expenses |
| `netIncome` | `EXPECT-NET-INCOME` | P&L net profit |
| `totalAssets` | `EXPECT-TOTAL-ASSETS` | Balance-sheet assets |
| `totalLiabilities` | `EXPECT-TOTAL-LIABILITIES` | Balance-sheet liabilities (critical) |
| `totalEquity` | `EXPECT-TOTAL-EQUITY` | Equity, or equity plus retained result (critical) |
| `trialBalanceDebit` | `EXPECT-TB-DEBIT` | Trial-balance debit total (critical) |
| `trialBalanceCredit` | `EXPECT-TB-CREDIT` | Trial-balance credit total (critical) |
| `cash` | `EXPECT-CASH` | Account code `1001` balance |
| `bank` | `EXPECT-BANK` | Account code `1101` balance |
| `receivable` | `EXPECT-RECEIVABLE` | Account code `1201` balance |
| `inventory` | `EXPECT-INVENTORY` | Account code `1301` balance |
| `payable` | `EXPECT-PAYABLE` | Account code `2001` balance |
| `vatPayable` | `EXPECT-VATPAYABLE` | Account code `2101` balance |
| `capital` | `EXPECT-CAPITAL` | Account code `3001` balance |
| `cogs` | `EXPECT-COGS` | Account code `5001` balance |
| `sales` | `EXPECT-SALES` | Account code `4001` balance |
| `tolerance` | — | Absolute tolerance, default `0.02` |

`totalEquity` passes when the expectation matches either `equity` or
`equity + retainedResult`, because the application may present either shape.
Expectation checks are high severity by default, with liabilities, equity and
trial-balance totals critical.

The scenario helper `runValidation()` forwards the expectations and prefixes the
returned checks with `INDEPENDENT-` in the scenario evidence. A scenario that
hard-codes an amount the application told it would be worthless; the amounts in
this table come from the transactions the scenario created.

## 6. Comparison with application reports

`compareWithApiReports()` fetches four application endpoints and compares them
with the recomputed statements:

| Application endpoint | Independent value | Checks |
| --- | --- | --- |
| `/api/journal-entries/trial-balance` | `computeTrialBalance` | `API-TB-TOTALS-DEBIT`, `API-TB-TOTALS-CREDIT`, `API-TB-BALANCED-FLAG`, `API-TB-ACCOUNT-ROWS`, `API-TB-ACCOUNT-COVERAGE` |
| `/api/journal-entries/profit-loss` | `computeProfitAndLoss` | `API-PL-NET-PROFIT`, `API-PL-INCOME`, `API-PL-GROSS-PROFIT` when the fields exist |
| `/api/journal-entries/balance-sheet` | `computeBalanceSheet` | `API-BS-ASSETS`, `API-BS-LIABILITIES`, `API-BS-EQUITY`, `API-BS-BALANCED-FLAG` |
| `/api/gl-accounts/balances` | per-account ledger balance | `API-GLB-ACCOUNT-ROWS`, `API-GLB-BALANCE-COLUMN` |

Totals are compared within the same 0.02 tolerance. Account-row comparisons
match by account id or code and report missing, extra and value mismatches.

If a report endpoint cannot be fetched, the engine emits
`API-<REPORT>-FETCH` as a **critical** failed check with the HTTP error. It does
not skip the comparison and it does not fall back to the application's number.

The comparison is deliberately one-directional: independent values are computed
first, then the application's value is read. There is no path where the
application's total becomes the expected total.

## 7. Severity semantics

| Severity | Meaning | Examples |
| --- | --- | --- |
| `critical` | Financial corruption, cross-tenant data exposure, authentication/authorization bypass, unbalanced statements, or a report endpoint that cannot be verified. A run with a critical failure is not shippable. | Unbalanced journal entry, `A ≠ L + E` under both interpretations, cross-tenant journal line, failed report fetch. |
| `high` | Wrong financial statements or a major workflow failure that does not corrupt stored data. | Wrong P&L net profit, revenue or VAT; receivable/payable not cleared; closing without a successor accepted; posting into a closed year accepted. |
| `medium` | A limited calculation error, a missing or unreachable capability, or a data-quality issue that affects part of the result. | Posted depreciation differs from recomputation, document totals do not add up, no cash/bank account found. |
| `low` | Minor data quality, presentation or classification issues that do not change the primary totals. | Zero-value lines, normal-balance sign anomalies, unclassified accounts, name-based mapping gaps, no activity classification. |
| `info` | Evidence and scope, not a defect. | Row counts, opening source, method assumptions. |

Scenario status follows the checks: any failed check fails the scenario, and a
critical or high failure dominates the report's severity summary. A check marked
`low` or `info` does not by itself fail a scenario unless the scenario asserts
it explicitly.

## 8. Why HTTP 200 is never sufficient

A report endpoint can return 200 and still be wrong in ways only recomputation
catches:

- **Both sides copied from the same source.** If the report aggregates the same
  defective lines the engine recomputes from different rules, a 200 only proves
  that the endpoint ran.
- **Balanced but misclassified.** Debits can equal credits while revenue sits in
  a liability account, or cost of sales sits in operating expense. The trial
  balance still balances; the P&L is wrong.
- **Cached or stale results.** A 200 may describe a period that does not include
  the just-posted document. The engine compares against the raw data for the
  requested range and fiscal year.
- **Silent omissions.** A report can drop accounts it cannot classify. The engine
  names unclassified accounts instead of ignoring them.
- **Tenant leakage hidden by totals.** A consolidated or super-admin response
  can include another company's rows while the grand total still looks
  plausible. Tenant filtering and the database integrity checks catch this.
- **Wrong sign, wrong normal balance.** A 200 with a negative asset or a
  credit-balance expense is still a 200. The engine checks signs and normal
  balances.

The report comparison is therefore evidence about the application's output, and
the independent computation is evidence about the underlying data. A run is only
meaningful when both agree and the scenario's own expectations hold.

## 9. Limits

- The engine validates the data it can load. A capped or truncated load produces
  a warning, and checks over the missing rows are inconclusive.
- Cash-flow activity classification, inventory account mapping, VAT account
  mapping and the depreciation method are not stored explicitly by the
  application. Those checks use names or explicit assumptions and are labelled
  accordingly.
- Withholding tax is included in `taxTotal` but is not split from VAT payable.
- Unclassified accounts are excluded from statement totals and reported; they
  are never guessed into a category silently.
- The engine does not repair data. A failed check is a finding, not a mutation.
