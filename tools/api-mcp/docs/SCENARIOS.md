# Executable Scenarios

A scenario is a TypeScript function that drives the MCP tool layer through a
real business workflow, asserts the observed behaviour, and returns evidence.
A suite is an ordered selection of scenarios. The runner, the scenarios and the
tools share one implementation: scenario code invokes the same `toolHandler`
that an external MCP client invokes.

There are nine scenario definitions: eight backend validation scenarios plus the
RBAC permission matrix. The `full` suite runs all nine.

## 1. Running scenarios

From `tools/api-mcp`:

```bash
pnpm cli run smoke        # fast confidence run (CLI default is smoke)
pnpm cli run accounting
pnpm cli run security
pnpm cli run full         # all nine scenarios, in dependency order
```

Run a single scenario:

```bash
pnpm cli run full --scenario=sales-and-payment
```

Stop after the first failure and attach a label to the run:

```bash
pnpm cli run accounting --stop-on-failure=true --run-id=accounting-check-1
```

Through MCP:

```json
{
  "suiteId": "full",
  "notes": ["release candidate 2026-12-05"]
}
```

`run_test_suite` also accepts `scenarioIds`, `runId`, `stopOnFailure` and
`timeoutMs` (10,000 to 3,600,000 ms, default 900,000 ms per scenario). Unlike
the CLI, the MCP tool defaults to the `full` suite.

Running scenarios creates real test companies and posts real accounting records.
It requires `API_MCP_ENV=test` and `API_MCP_ALLOW_DESTRUCTIVE=1`, and the
service credentials in `tools/api-mcp/.env`.

## 2. Suites

| Suite | Purpose | Scenarios |
| --- | --- | --- |
| `smoke` | Fast confidence run: setup, a minimal accounting cycle and negative guards. | `basic-org-setup`, `basic-accounting-cycle`, `negative-testing` |
| `accounting` | Full accounting behaviour across sales, purchases, close and non-profit reporting. | `basic-accounting-cycle`, `sales-and-payment`, `purchase-and-payment`, `fiscal-year-transition`, `non-profit-org` |
| `security` | Cross-tenant isolation, RBAC enforcement and rejected operations. | `multi-company-isolation`, `rbac-permission-matrix`, `negative-testing` |
| `full` | Every backend validation scenario plus the RBAC matrix. | All nine scenarios, in the order listed in `src/scenarios/index.ts` |

Suite membership is defined in `src/runner/suites.ts`; scenario order is defined
by `allScenarios` in `src/scenarios/index.ts`.

## 3. Scenario matrix

| Scenario | smoke | accounting | security | full |
| --- | --- | --- | --- | --- |
| `basic-org-setup` | yes |  |  | yes |
| `basic-accounting-cycle` | yes | yes |  | yes |
| `sales-and-payment` |  | yes |  | yes |
| `purchase-and-payment` |  | yes |  | yes |
| `negative-testing` | yes |  | yes | yes |
| `multi-company-isolation` |  |  | yes | yes |
| `fiscal-year-transition` |  | yes |  | yes |
| `non-profit-org` |  | yes |  | yes |
| `rbac-permission-matrix` |  |  | yes | yes |

## 4. Scenario definitions

### `basic-org-setup`

**Title:** Basic organization setup

**What it verifies:** An isolated company can be created with a seeded chart of
accounts, configured modules, an active fiscal year and a working company login;
unmarked test companies are rejected.

**Expected behaviour**

- A test organisation can be created with a seeded chart of accounts.
- Account groups and the standard posting accounts exist before any transaction.
- Module configuration can be changed and is reflected by the configuration API.
- A fiscal year covering the current accounting date can be created and activated.
- A company user can sign in and effective permissions reflect the assigned roles.
- Organisations without the configured test prefix are rejected.

**Checks:** `ORG-CREATED`, `COA-SEEDED` (at least 20 accounts plus codes `1001`,
`1101`, `1201`, `2001`, `3001`, `4001`, `5201`), `COA-TYPES` (asset, liability,
equity, income, expense), `MODULE-CONFIG-APPLIED`, `FY-CREATED`,
`COMPANY-USER-SIGNIN`, `EFFECTIVE-PERMISSIONS`, `TEST-PREFIX-GUARD`,
`ORG-VISIBLE`.

**Suites:** `smoke`, `full`.

### `basic-accounting-cycle`

**Title:** Basic accounting cycle

**What it verifies:** Balanced journal entries post and appear in the ledger;
unbalanced entries are rejected; trial balance, P&L and balance sheet agree with
independently computed values.

**Expected behaviour**

- Balanced journal entries post and appear in the ledger.
- Unbalanced journal entries are rejected by the app.
- Trial balance debits equal credits and match independently computed totals.
- Profit & loss shows exactly the expense and income that were entered.
- Balance sheet satisfies assets = liabilities + equity + net income.

**Inputs:** capital `100000` (bank/capital) and rent `5000` (rent/bank).

**Checks:** `JE-POSTED`, `DOUBLE-ENTRY-ENFORCED`,
`TRIAL-BALANCE-BALANCED`, `TRIAL-BALANCE-EXPECTED-TOTALS` (debit = credit =
`105000`), `P&L-EXPENSE` (`5000`), `P&L-NET-PROFIT` (`-5000`),
`BALANCE-SHEET-EQUATION` (assets `95000`), plus `INDEPENDENT-*` checks from
`validate_accounting` with expectations `revenue=0`, `expenses=5000`,
`netIncome=-5000`, `totalAssets=95000`, `totalLiabilities=0`,
`totalEquity=100000`, `bank=95000`.

**Suites:** `smoke`, `accounting`, `full`.

### `sales-and-payment`

**Title:** Sales invoice, VAT and customer receipt

**What it verifies:** A VAT sales invoice posts a balanced entry, a receipt clears
the receivable, VAT is a liability, and revenue, VAT and cash agree with
independent figures.

**Expected behaviour**

- A sales invoice posts a balanced journal entry (AR = revenue + output VAT).
- VAT is recorded as a liability at the configured rate.
- A receipt voucher clears the receivable against cash.
- Reported revenue, VAT and receivable match independently calculated amounts.

**Inputs:** VAT `13%` (`VAT13`), net `10000`, tax `1300`, gross `11300`, then a
receipt voucher for `11300` against cash.

**Checks:** `SALES-DOC-TOTALS` (`10000 / 1300 / 11300`), `P&L-REVENUE`
(`10000`), `RECEIVABLE-CLEARED` (AR debit equals AR credit), `VAT-LIABILITY`
(credit `1300`), `CASH-RECEIVED` (debit `11300`), plus `INDEPENDENT-*` checks
with expectations `revenue=10000`, `netIncome=10000`, `totalAssets=11300`,
`totalLiabilities=1300`, `totalEquity=10000`, `cash=11300`, `vatPayable=1300`,
`receivable=0`.

**Suites:** `accounting`, `full`.

### `purchase-and-payment`

**Title:** Purchase invoice, input VAT and vendor payment

**What it verifies:** A VAT purchase invoice creates expense and input VAT, and a
bank payment clears the payable.

**Expected behaviour**

- A purchase invoice posts a balanced journal entry (expense + input VAT = AP).
- Paying the vendor clears the payable.
- Input VAT is posted to the configured tax ledger.
- Reported expenses match independently calculated amounts and the balance sheet
  balances.

**Inputs:** purchase net `5000`, input VAT `650`, gross `5650`, paid through the
bank.

**Checks:** `PURCHASE-DOC-TOTALS` (`5000 / 650 / 5650`), `P&L-EXPENSE`
(`5000`), `PAYABLE-CLEARED`, `INPUT-VAT-POSTED` (VAT debit `650`), `BANK-PAYMENT`
(credit `5650`), plus `INDEPENDENT-*` checks with expectations `revenue=0`,
`expenses=5000`, `netIncome=-5000`, `payable=0`.

**Suites:** `accounting`, `full`.

### `negative-testing`

**Title:** Negative and authorization testing

**What it verifies:** Invalid accounting input, cross-tenant reads and
read-only writes are actively rejected.

**Expected behaviour**

- Unauthenticated API access is rejected.
- Unknown account codes and unbalanced journals are rejected.
- A document cannot be voided without a reason.
- A fiscal year with an invalid span is rejected.
- A branch user cannot read another company's data.
- A read-only user cannot post journal entries.

**Checks:** `NEG-UNAUTHENTICATED` (401/403), `NEG-UNKNOWN-ACCOUNT` (code
`ZZZZ`), `NEG-FY-SPAN` (a span shorter than 300 days), `NEG-VOID-REASON`
(empty reason), `NEG-CROSS-TENANT-READ` (branch accountant cannot see the other
test company), `NEG-READONLY-POST` (viewer cannot post a journal entry).

**Suites:** `smoke`, `security`, `full`.

### `multi-company-isolation`

**Title:** Multi-company isolation and consolidation

**What it verifies:** Two independent companies and a child company keep separate
ledgers; branch reads are blocked across companies; consolidation includes only
the parent group; database integrity finds no cross-tenant lines.

**Expected behaviour**

- Journals posted in company A never appear in company B reports.
- A branch user cannot read data belonging to another company.
- Company totals are reported per company, not mixed.
- A central company can consolidate its own child company without including
  unrelated companies.
- Database integrity checks find no cross-tenant journal lines.

**Inputs:** company A capital `70000`, company B capital `21000`, child company
capital `3000`.

**Checks:** `TENANT-A-TOTALS` (`70000 / 70000`), `TENANT-B-TOTALS`
(`21000 / 21000`), `CHILD-COMPANY-CREATED`, `CHILD-POSTING`,
`CROSS-TENANT-READ-BLOCKED`, `CONSOLIDATED-INCLUDES-CHILD` (debit `73000`),
`NO-CROSS-TENANT-INTEGRITY-ISSUES` from `inspect_database_integrity`.

**Suites:** `security`, `full`.

### `fiscal-year-transition`

**Title:** Fiscal year close and carry-forward

**What it verifies:** A fiscal year cannot close without a successor; after close
the old year rejects postings; balance-sheet balances carry forward, income and
expense reset, and the successor trial balance is balanced.

**Expected behaviour**

- Closing requires a successor fiscal year; closing without one is rejected.
- After close, the old year is read-only and posting into it is rejected.
- Balance-sheet balances (cash, capital) carry into the new year as opening
  balances.
- Current-year profit is transferred to retained earnings/equity and
  income/expense ledgers start at zero.
- The new year trial balance remains balanced.

**Inputs:** capital `60000`, consulting income `20000`, rent `5000`; expected
carry-forward bank balance `75000`; profit `15000`.

**Checks:** `CLOSE-REQUIRES-SUCCESSOR`, `SUCCESSOR-FY-CREATED`, `FY-CLOSED`,
`CLOSED-YEAR-READONLY`, `NEW-YEAR-TRIAL-BALANCE`, `CARRY-FORWARD-ASSETS`
(`75000`), `CARRY-FORWARD-EQUITY` (capital `60000`),
`PROFIT-TO-RETAINED-EARNINGS` (`15000`, or `0` when the build does not post the
transfer), `INCOME-EXPENSE-RESET`.

**Suites:** `accounting`, `full`.

### `non-profit-org`

**Title:** Non-profit organization accounting

**What it verifies:** Non-profit flags persist, donation and membership receipts
classify to separate income accounts, no VAT is created, and the balance sheet
balances.

**Expected behaviour**

- Non-profit flags (`isNonProfit`, `vatEnabled=false`) persist and are visible
  on the organisation.
- A donation receipt posts cash against donation income.
- A membership receipt posts cash against membership fee income.
- Both income streams appear separately in the profit & loss statement.
- No VAT liability is created by non-profit receipts.
- The balance sheet balances and independent validation agrees with the app.

**Inputs:** donation `25000`, membership fee `1500`, total cash `26500`, VAT
disabled.

**Checks:** `ORG-NONPROFIT-FLAGS`, `DONATION-INCOME-ACCOUNT` (credit `25000`),
`MEMBERSHIP-INCOME-ACCOUNT` (credit `1500`), `CASH-COLLECTED` (debit `26500`),
`NO-VAT-LIABILITY`, `P&L-TOTAL-INCOME` (`26500`),
`BALANCE-SHEET-EQUATION`, plus `INDEPENDENT-*` checks with expectations
`revenue=26500`, `expenses=0`, `netIncome=26500`, `totalAssets=26500`.

**Suites:** `accounting`, `full`.

### `rbac-permission-matrix`

**Title:** RBAC and multi-tenant permission matrix

**What it verifies:** Actual read/write behaviour of a branch accountant, a
read-only viewer and a central treasurer, authenticated as those principals
rather than inferred from role definitions.

**Expected behaviour**

- A branch accountant can read and post within their own company.
- A branch accountant cannot read or post into another company.
- A read-only viewer can read reports but cannot post journal entries.
- A central treasurer can read across companies.
- Role assignments are reflected by the effective permission endpoint.

**Inputs:** company A `5000`, company B `9000`; three principals:
`illaka-accountant` + `accountant`, `viewer` + `tenant-viewer`, and
`central-treasurer`.

**Checks:** `ACCOUNTANT-READ-OWN`, `ACCOUNTANT-PERMISSIONS`,
`ACCOUNTANT-READ-FOREIGN-BLOCKED`, `ACCOUNTANT-POST-FOREIGN-BLOCKED`,
`VIEWER-CAN-READ` (`5000`), `VIEWER-POST-BLOCKED`,
`CENTRAL-TREASURER-READ-ALL`, `CENTRAL-TREASURER-POST`.

**Suites:** `security`, `full`.

## 5. Execution model

Each scenario runs in its own context:

- `ctx.createOrganization()` creates a company named
  `<prefix> <label> <runId>-<scenarioId>` and records its id.
- `ctx.data()` invokes a tool and fails the scenario on `ok: false`.
- `ctx.tool()` invokes a tool and returns the full envelope for tests that expect
  failure.
- `ctx.check()` records a named check with expected, actual, difference and
  severity.
- `ctx.record()` adds a record id to the evidence; `ctx.note()` adds a note.
- `ctx.writeArtefact()` writes a scenario file under the run directory.

Scenarios that post documents wrap the work in `withBillingSettings`. That helper
reads the shared global billing settings, points the relevant account mappings at
the scenario company's accounts, and restores the original document in `finally`.

A scenario status is:

- `passed` — at least one check and every check passed;
- `failed` — any check failed or the scenario threw;
- `blocked` — it timed out, raised `ScenarioBlocked`, or produced no checks.

## 6. Reading the result

The runner returns:

- `runId`, suite, scenario statuses, totals and severity counts;
- `artefacts.json` and `artefacts.markdown` paths;
- each scenario's failed checks with expected/actual values;
- failure repro steps built from the tool calls and created record ids.

Reports are written to `reports/<runId>/report.json` and
`reports/<runId>/report.md`. Use `get_run_report`, `get_latest_run_report` or
`export_run_report_markdown` over MCP, or `pnpm cli report <runId>` locally.
