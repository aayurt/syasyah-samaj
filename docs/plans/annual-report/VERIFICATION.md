# Annual Financial Statement — Verification Report

- **Verified:** 2026-12-25 against the live database and `https://sysyah.local`
- **Endpoint:** `GET https://sysyah.local/api/journal-entries/annual-financial-statement`
- **Session:** central (super-admin); comparative checks also used an authenticated central session
- **Scope:** read-only verification. No source code or ledger data was changed.
- **Result:** **FY 2081/082 (fiscalYear `1182`) has no numeric mismatches.** All booked figures, schedule totals and nine reconciliation checks independently tie to the live ledger. The remaining items are data/configuration gaps and source-parity omissions listed below.

## FY 2081/082 numeric tie-outs

All amounts below were recomputed directly from posted `journal_entries` / `journal_entries_lines` for tenants 761–771, not taken from the endpoint's own reconciliation flags.

### Balance Sheet

| Line | Live endpoint | Independent ledger check |
| --- | ---: | --- |
| Memorial Fund and Other Funds | 14,720,818 | 14,720,818 (central 14,037,655 + area 683,163) |
| Accumulated Savings | 813,597 | 797,350 opening + 16,247 net |
| Audit Fee Payable | 11,150 | 11,150 |
| Tax Payable | 4,912 | 4,912 |
| Damokhi Expenses Payable | 0 | 0 |
| Amount Payable by Pulchowk Area | 25,000 | 25,000 |
| Amount Payable by Purnachandi Area | 0 | 0 |
| Loan Payable by Ekantakuna Area | 8,204 | 8,204 |
| Cash Balance | 130,860 | 130,860 |
| Bank Balance | 2,726,545 | 2,726,545 |
| Fixed Deposit Investment | 6,395,666 | 6,395,666 |
| Advance for Land | 250,000 | 250,000 |
| Fixed Assets | 6,081,210 | 6,490,060 cost − 408,850 accumulated depreciation |
| Amount Receivable | -600 | -600 (three posted QA receipts of 200 each) |
| **Total (each side)** | **15,583,681** | **15,583,681** |

- The source report nets the 600 receivable into bank (bank 2,725,945, no receivable); the live ledgers carry bank 2,726,545 and receivable -600. Assets total is unchanged and the endpoint emits the expected `Amount Receivable (1100) is negative` warning.
- Inter-branch accounts 1170 and 2900 both equal 831,771 and are eliminated from the face of the report with a warning.

### Income & Expenditure

| Income | Amount | Expenditure | Amount |
| --- | ---: | --- | ---: |
| Entry Fee | 10,200 | Program Expenses | 1,042,418 |
| Membership Fee | 266,600 | General Assembly Expenses | 553,378 |
| Advertisement Income | 128,000 | Palistha Day Expenses | 523,304 |
| Interest Income | 503,395 | Electricity Expenses | 2,505 |
| Grants from L.M.C. and Ward Offices | 668,037 | Telephone Expenses | 8,500 |
| Support Received for Various Works | 1,120,031 | Stationery and Supplies | 14,590 |
| Election Fee | 37,400 | Calendar Expenses | 117,000 |
| | | Yala Newa Samaj Membership Fee | 6,000 |
| | | Relief and Support Expenses | 61,555 |
| | | Cleaning Expenses | 24,000 |
| | | Meeting Expenses | 18,270 |
| | | Miscellaneous Expenses | 31,511 |
| | | Salary Expenses | 70,000 |
| | | Tax and Renewal | 2,110 |
| | | Photo Frame Expenses | 26,550 |
| | | Audit Fee | 11,300 |
| | | Depreciation Expenses | 200,363 |
| **Total Income** | **2,733,663** | **Total Expenditure** | **2,713,354** |

- Surplus (Deficit): **20,309**; provision for income tax: **4,062**; remaining amount: **16,247**.
- Accumulated Savings section: opening **797,350**, closing **813,597**.
- Schedule 7 total **2,501,691** + Audit Fee **11,300** + Depreciation **200,363** = **2,713,354**.

### Schedules

| Schedule | Independent result |
| --- | --- |
| Schedule 1 — Funds | Opening 13,698,263 + additions 1,022,555 = **14,720,818**; central 14,037,655 + area 683,163 = 14,720,818 |
| Schedule 3 — Fixed Assets | Cost 6,490,060; opening 6,251,173; additions 30,400; total 6,281,573; depreciation 200,363; closing **6,081,210** |
| Schedule 3 — Other Assets detail | Cost 136,400; value before depreciation 109,900; depreciation 27,475; closing **82,425**; ties to the fixed-asset register |
| Schedule 5 — Palistha Day | 20 rows summing to **523,304**; equals the Palistha Day expense |
| Schedule 6 — Income by area | Total **2,733,663**; all 11 area columns and the row totals foot to the I&E income total |
| Schedule 7 — Expenses by area | Total **2,501,691**; all 11 area columns and the row totals foot; plus audit and depreciation ties to I&E |

### Reconciliation checks

All nine checks returned `ok` for FY 1182: `bs-balanced`, `expense-tie`, `income-tie`, `fund-tie`, `fa-tie`, `palistha-tie`, `accumulated-savings-tie`, `inter-branch-zero`, `fa-register-tie`.

## Independent SQL checks

Core aggregation run against Postgres (`docker exec syasyah-samaj-db-1 psql -U postgres -d syasyah`):

```sql
SELECT j.tenant_id, a.code,
       COALESCE(SUM(l.debit), 0)  AS debit,
       COALESCE(SUM(l.credit), 0) AS credit
FROM journal_entries j
JOIN journal_entries_lines l ON l._parent_id = j.id
JOIN gl_accounts a ON a.id = l.account_id
WHERE j.tenant_id BETWEEN 761 AND 771
  AND j.fiscal_year_id = 1182
  AND j.status = 'posted'
GROUP BY 1, 2
ORDER BY 1, 2;
```

- Balance-sheet, fund, accumulated-savings and fixed-asset values were recomputed from posted GL balances using side-aware aggregation (debit − credit for assets/expenses, credit − debit for liabilities/equity/income).
- **NULL handling matters:** several lines store only one side. Summing `debit - credit` row-wise silently drops those rows; the checks above coalesce each side. For example, the -600 receivable is three 200 credits with no debit.
- Opening vs current-year movements were split using `journal_entries.is_open_balance_entry` to verify the funds roll-forward (opening 13,698,263, additions 1,022,555).
- Schedule 6 and 7 item cells were checked per tenant against income/expense account balances.
- All posted FY 1182 entries fall inside the FY date range; there are no journals whose `fiscal_year_id` and date period disagree.
- The supplied source report's area columns do not foot to its printed totals (Schedule 6 columns sum to 2,723,663 vs printed 2,733,663; Schedule 7 columns sum to 2,591,071 vs printed 2,501,691). The endpoint correctly follows the live ledger and foots internally, so its per-area split is not expected to mirror the source columns exactly.

## Auth and edge-case matrix

| Case | Result |
| --- | --- |
| No session | **401** `Unauthorized` |
| Central super-admin | **200** |
| Central treasurer | **200** |
| Central auditor | **200** |
| Illaka billing user (`illaka-accountant`, tenant 769) | **403** `Forbidden` |
| Seeded generic illaka user (`illaka01`, role `user`, tenant 762) | **401** — rejected by the billing-role gate before the central-role check |
| `fiscalYear=999999` / `fiscalYear=abc` | **404** `FY_NOT_FOUND` |
| `fiscalYear=1184` (belongs to another entity) | **400** `FY_ENTITY_MISMATCH` |
| `compareFiscalYear` equal to current FY | **400** `SAME_FY` |
| Invalid `compareFiscalYear` | **404** `FY_NOT_FOUND` |
| No `fiscalYear` supplied | **200**, defaults to active FY 1183 (see below) |
| `priorFiscalYear` alias | Accepted; behaves the same as `compareFiscalYear` |
| Valid comparative (1182 ↔ 1183) | **200**, both columns populated |

## Multi-comparison update (2026-12-25)

The report now accepts **one to five comparative fiscal years**, each rendered as its
own value column in the Balance Sheet, Income & Expenditure and Schedule 1. Schedules
2, 3, 5, 6, 7 and the cover metadata remain current-year only.

### Contract and API

- `compareFiscalYear` may be repeated (`?compareFiscalYear=1183&compareFiscalYear=1182`)
  or comma-separated (`?compareFiscalYear=1183,1182`). `priorFiscalYear` remains as a
  legacy single-year alias.
- Comparison years are de-duplicated, rejected if equal to the current year
  (`400 SAME_FY`), and capped at five (`400 TOO_MANY_COMPARISONS`). A year from another
  organisation still returns `400 FY_ENTITY_MISMATCH`; a missing year returns
  `404 FY_NOT_FOUND`.
- A requested year with no posted journals is omitted, with a `COMPARATIVE_NO_DATA`
  warning. `NO_COMPARATIVE` is emitted only when no comparison survives.
- The first (newest) comparison keeps the legacy column key `comparative`; later ones
  use `comparative-<fiscalYearId>`. A comparison's amount map carries both its key and
  the legacy `comparative` alias where applicable. `fiscalYears.comparatives` lists
  every comparison in column order and `fiscalYears.comparative` remains the first.
- Each comparison now gets its own balance check: `bs-balanced-comparative` for the
  first, `bs-balanced-comparative-<id>` for additional years.

### UI and exports

- The report filter has an **Add comparison year** control and an **×** remove button
  per comparison row. Current-year changes reset the selection to the closest earlier
  year; Add is disabled at five comparisons or when no unused fiscal year remains.
- The cover lists `Comparatives: …` and warns when the server omitted a requested year
  that has no posted journals.
- PDF and Excel exports use the same dynamic column keys, list every comparison in the
  subtitle/meta, and were manually opened after download to confirm headings and amounts.

### Verified

- **Browser (Playwright, central-treasurer session, group 761):** current FY 2083/84
  defaulted to comparison FY 2081/82 and disabled Add with “No other fiscal years
  available”; switching current to FY 2081/082 cleared the comparison; Add added
  FY 2083/84 and rendered `FY 2081/082 (NPR)` and `FY 2083/084 (NPR)` columns in the
  Balance Sheet and Schedule 1; remove returned to a single column. No console errors.
- **Exports:** downloaded `annual-financial-statement-FY-2083-084.pdf` and `.xlsx` with
  both columns; the PDF text and the Excel shared strings contain both year headers and
  the three-year-style subtitle `FY 2083/084 compared with FY 2081/082`.
- **API edge cases:** repeated/comma-separated params, duplicate removal, `SAME_FY`,
  `TOO_MANY_COMPARISONS`, `FY_NOT_FOUND` and the legacy single-year path all returned
  the expected status.
- **Automated:** billing TypeScript clean; full Vitest suite **138 files / 1,306 tests
  passed**; the annual-report format/export/i18n tests include 3-column fixtures.
- **Live-data limit:** group 761 currently has only two fiscal years (1182 and 1183), and
  1183 is the active QA year. The live browser could therefore exercise only one
  comparison. Three-column rendering/export is covered by the checked-in fixture tests;
  a live two-comparison run needs a third posted fiscal year in the group.

## Known gaps and notes

1. **FY 1183 is not empty and is the active fiscal year.** No `fiscalYear` parameter returns FY 1183 with 17 posted journals dated 2026-12-08/09 (QA/policy-smoke tests plus one Sales Invoice). The resulting report shows Total Assets **116,000** versus Capital & Liabilities **6,500**; `reconciliation.balanced=false`, `bs-balanced=error`, `fa-register-tie=warning`, and an `UNMAPPED_PL_ACCOUNTS` warning for accounts 5000, 5100 and 5808. The API returns 200 rather than 500. The UI defaults to the active fiscal year, so users must select **FY 2081/082** explicitly. Tenant 761 currently has only FY 1182 and active FY 1183 configured (no 2082/083).
2. **Schedules 6 and 7 omit the source's below-total rows and grand totals.** The endpoint stops after the income/expense Total rows. Missing from Schedule 6: Life Member Fund Received, Yashaskar Fund Received, Narayan Mangal Memorial Fund, Received for Other Funds, Received from Areas, Received from Center & Area, Last Year's Amount Received, Loan Received, and the source Grand Total (38,38,800). Missing from Schedule 7: Deposited at Center, Deposited in Area, Last Year's Payment, Fixed Asset Purchase, and the source Grand Total (30,50,870). [UI_PLAN.md](UI_PLAN.md) §288 and its acceptance criteria expect mid-table totals, extra receipts and grand totals. This is a content/parity gap, not an arithmetic error.
3. **`columns[].fiscalYearId` schema nit — fixed.** The initial live response returned `null` for both columns; the current response returns `1182` and `1183` for current/comparative. No frontend impact either way because the UI only reads `key`.
4. **Area labels are cosmetic mismatches from the source.** Current labels come from tenant names: `Mangal Bazar 2` (source `Mangalbazar 2`), `Lunkhusi 3` (source `Lunhiti 3`), `Tangal, Ikhalkhu 4` (source `Tanga, Ikhalkhu 4`), `Ikhachhen 8` (source `Ikha Chhen 8`), `Kupandol 10` (source `Kupondole 10`). The other five areas and Center match.
5. **Source arithmetic discrepancies** are as noted above: the supplied report's printed area columns do not sum to its printed total rows. No attempt should be made to force the endpoint's per-area matrix to those figures.

No code or data changes were made as part of this verification.
