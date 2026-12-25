# Data Feasibility — FY 2081/082 Annual Financial Statement

**Status:** audit complete · 2026-12-25 · task-1
**Source report:** `~/Downloads/financial_report_fy_2081_082_syasya_samaj_yala.md` (dated 25 Dec)
**Books checked:** live PostgreSQL database via `syasyah-samaj-db-1`, tenant `761` (SYASYAJ) + illakas `762–771`, fiscal year id `1182` (`2081/082`). SQL used only posted journals.
**App code read:** `src/collections/JournalEntries/index.ts`, `src/utilities/consolidatedFinancialStatements.ts`, `src/utilities/fundLedger.ts`, `src/collections/FixedAssets/index.ts`, `src/utilities/statementSections.ts`, `tools/api-mcp/scripts/seed-syasyah-docs.ts`, `scripts/seeds/syasyah-fy-2081-082.json`.

## Bottom line

**Build the page from the books, not from the supplied file's per-area matrices.** All current-year top-level figures are available from existing data and tie to the report:

| Line | Live books | Supplied report |
| --- | ---: | ---: |
| Total income | 27,33,663 | 27,33,663 |
| Total expenditure | 27,13,354 | 27,13,354 |
| Surplus | 20,309 | 20,309 |
| Tax provision | 4,062 | 4,062 |
| Net surplus | 16,247 | 16,247 |
| Funds (Schedule 1) | 1,47,20,818 | 1,47,20,818 |
| Accumulated savings | 8,13,597 | 8,13,597 |
| Fixed assets (Schedule 3 closing) | 60,81,210 | 60,81,210 |
| Balance sheet total | 1,55,83,681 after elimination | 1,55,83,681 |

Verified live details: funds opening `1,36,98,263` + additions `10,22,555` = `1,47,20,818`; fixed-asset cost `64,90,060` − accumulated depreciation `4,08,850` (`2,08,487` opening + `2,00,363` current) = `60,81,210`; gross balance sheet `1,64,15,452` includes uneliminated inter-branch **1170 Funds Held by Ilakas `8,31,771`** and **2900 Due to Central `8,31,771`** (both sides). The supplied report omits both; the report utility must net them.

**The supplied Schedule 6 and 7 per-area tables do not add up** (details in §3.1). They do not agree with the live books at line level, only at I&E control totals. Prior-year I&E/Schedules data is not in the books at all (§3.2). These two gaps must be resolved or explicitly shown as "not available / unallocated", not silently hard-coded.

The current live books are the docs seed (`docs/syasya-data` / `seed-syasyah-docs.ts`), not a reproduction of the 25 Dec revision. The stale `docs/syasya-fy2081-82-statement.md` (tenant 686 / FY 1136) is not evidence for current state.

---

## 1. Line-item mapping

Verdicts: **Available** = direct account/data; **Partial** = computable only with an extra rule, memo parsing, or reconciliation; **Gap** = no source data.

### 1.1 Balance sheet

| Supplied line | App source | Verdict / note |
| --- | --- | --- |
| Memorial Fund and Other Funds (Sch. 1) | Closing credit balance of fund accounts **4701–4707** (central) + **4801–4808** (area) | **Available** — `1,47,20,818`. Use GL, not the `funds` collection. |
| Accumulated Savings | **4500** opening `7,97,350` + current-year net result `16,247` | **Available (computed)** — current result is not posted to 4500; must be derived from I&E. |
| Audit Fee Payable | **2210** closing credit balance | **Available** — `11,150`. |
| Tax Payable | **2310** closing credit balance | **Available** — `4,912`. |
| Damokhi Expenses Payable | **2700** | **Available** — `0` at year end. |
| Amount Payable by Pulchowk Area | **2610** | **Available** — `25,000`. |
| Amount Payable by Purnachandi Area | **2611** | **Available** — `0`. |
| Loan Payable by Ekantakuna Area | **3110** | **Available** — `8,204`. |
| Cash Balance (Sch. 2) | **1010** | **Available** — `1,30,860`. |
| Bank Balance (Sch. 2) | **1030** | **Partial** — live `27,26,545`; supplied `27,25,945`. The `600` difference sits in 1100 (net `-600`); source appears to have netted it. Needs a documented adjustment or display of the negative receivable. |
| Fixed Deposit Investment (Sch. 2) | **1050** | **Available** — `63,95,666`. |
| Advance for Land | **1150** | **Available** — `2,50,000`. |
| Fixed Assets (Sch. 3) | Net of **2010–2092**, or fixed-asset register WDV | **Available** — `60,81,210`. |
| Amount Receivable | **1100** | **Partial** — live net `-600`; supplied current-year blank; prior-year `15,381` is in opening balances. |
| *(not a supplied line)* inter-branch elimination | **1170** vs **2900**, each `8,31,771` | **Required computation** — omit from report; otherwise assets and liabilities are each overstated by `8,31,771`. |

`1999 Inter-Illaka Clearing` nets to `0`; ignore unless non-zero. Assets = liabilities + equity only after the inter-branch elimination and after including the current-year result in accumulated savings.

### 1.2 Income and expenditure

| Supplied line | Account | Live amount | Verdict |
| --- | --- | ---: | --- |
| Entry Fee | **5802** | 10,200 | Available |
| Membership Fee | **5801** | 2,66,600 | Available |
| Advertisement Income | **5805** | 1,28,000 | Available |
| Interest Income | **5806** | 5,03,395 | Available |
| Grants from L.M.C. and Ward Offices | **5807** | 6,68,037 | Available |
| Support Received for Various Works | **5804** | 11,20,031 | Available for I&E total; **Partial** for Schedule 6 split (see §1.5) |
| Election Fee | **5803** | 37,400 | Available |
| Program Expenses | **8901** | 10,42,418 | Available |
| General Assembly Expenses | **8902** | 5,53,378 | Available |
| Palistha Day Expenses | **8903** | 5,23,304 | Available for total; **Partial** for Schedule 5 detail |
| Electricity Expenses | **7301** | 2,505 | Available |
| Telephone Expenses | **7601** | 8,500 | Available |
| Stationery and Supplies | **7402** | 14,590 | Available |
| Calendar Expenses | **8904** | 1,17,000 | Available |
| Yala Newa Samaj Membership Fee | **8905** | 6,000 | Available |
| Relief and Support Expenses | **8906** | 61,555 | Available |
| Cleaning Expenses | **8907** | 24,000 | Available |
| Meeting Expenses | **8908** | 18,270 | Available |
| Miscellaneous Expenses | **8909** | 31,511 | Available |
| Salary Expenses | **8910** | 70,000 | Available |
| Tax and Renewal | **8911** | 2,110 | Available |
| Photo Frame Expenses | **8912** | 26,550 | Available |
| Audit Fee | **7801** | 11,300 | Available; I&E expenditure line, **not** a Schedule 7 row |
| Depreciation Expenses | **8200** | 2,00,363 | Available; I&E expenditure line, **not** a Schedule 7 row |
| Provision for Income Tax | **7807** | 4,062 | Available; below-surplus line, **not** a Schedule 7 row |
| Accumulated Savings up to Last Year | **4500** opening | 7,97,350 | Available |
| Accumulated Savings up to This Year | 4500 + net result | 8,13,597 | Available (computed) |

Schedule 7's 15 rows equal I&E expenditure **less** audit fee and depreciation: `27,13,354 − 11,300 − 2,00,363 = 25,01,691`.

### 1.3 Schedule 1 — funds

| Supplied line | App source | Verdict |
| --- | --- | --- |
| Amount from Last Year (opening) | Opening journals (`is_open_balance_entry`) on fund accounts | **Available** — `1,36,98,263`; equals closing − additions. |
| Additions → Yashaskar | **4704** receipt journals (`2,00,000`) | Available |
| Additions → Life Member | **4705** (`1,45,000`) | Available |
| Additions → Narayan Mangal | **4702** (`1,00,000`) | Available |
| Additions → Other Misc. | **4707** (`5,77,555`, includes area receipts) | Available |
| Total | Opening + additions | **Available** — `1,47,20,818` |
| Central funds detail | **4701–4707** closing balances | Available — `1,40,37,655` |
| Area funds detail | **4801–4808** closing balances, grouped by tenant | Available — `6,83,163` |
| Prior-year columns | Only prior-year closing balances exist (in the opening entry) | **Partial** — prior-year opening/additions are not seeded; see §3.2 |

The `funds` / `fund-ledger-entries` collections are **not** used for Syasyah; the live rows there are QA-test funds. Schedule 1 must be built from GL accounts. Additions are identifiable by the current-year receipt journals and their memos.

### 1.4 Schedule 3 — fixed assets

| Supplied line | App source | Verdict |
| --- | --- | --- |
| Cost of Assets | Fixed-asset register `purchase_cost` by category; GL **2010 / 2020 / 2030 / 2040** | **Partial** — books/detail total `64,90,060`; supplied summary row says `64,59,660` but its own detail says `64,90,060`. Presentation decision required. |
| Opening Balance | Register cost − opening accumulated rows − current additions (`64,90,060 − 2,08,487 − 30,400 = 62,51,173`) | **Partial** — the register's own opening WDV is `62,81,573` because the `30,400` is inside its cost. |
| Additions this Year | Separate purchase journal: Dr **2040** `30,400` / Cr bank | **Partial** — not a separate fixed-asset register row (`FA-*`); no asset was added to the register for this purchase. |
| Depreciation Expenses | `fixed_assets_depreciation_rows` current-year rows; I&E **8200** | **Available** — `2,00,363` (bldg `1,72,888`, other `27,475`). |
| Closing Balance | Cost − (opening + current accumulated depreciation) | **Available** — `60,81,210`. |
| Details of Other Assets | 7 furniture/equipment register assets | **Available** — the live register matches the detail. Filter out assets dated after FY end (two future-dated test "Ultrasound machine" rows exist). |

The 30,400 is posted in the GL and visible in the purchase journal (narration "Fixed asset purchase during FY 2081/082"), not in the fixed-asset register. To show the supplied opening/additions split, subtract current-year asset-account debits from the register's opening WDV or add the asset to the register. The current branch has 9 source assets, plus 2 future-dated QA assets.

### 1.5 Schedule 5 — Palistha Day

| Supplied line | App source | Verdict |
| --- | --- | --- |
| 20 item lines | Journal lines on **8903** in central journal `1434`; each line's `memo` matches the item | **Partial — memo-only.** |
| Total | **8903** | Available — `5,23,304`. |

All 20 items exist as separate journal lines with memos (e.g. "Press Conference Expenses", "Banner, Flex, and Welcome Gate", …). There is no item-level account/tag; changing or merging memos breaks the breakdown. Treat memos as a controlled vocabulary and include an "Unmapped 8903 lines" warning.

### 1.6 Schedule 6 — area-wise income

Rows map to the I&E accounts above, grouped by **tenant** (`761` = Center, `762–771` = areas 1–10). Use the report's area order 1–10.

| Supplied row | Mapping | Verdict |
| --- | --- | --- |
| Entry Fee … Election Fee | 5802, 5801, 5805, 5806, 5807, 5804, 5803 | **Available** per account/tenant |
| Palistha Day / Health Camp / Other Support | All **5804**; split by line `memo` ("Palisha Day (Foundation Day)", "Health Camp", "Other Support") | **Partial** — memo-only, not a dimension. |
| Prior-year columns | Not in books | **Gap** (§3.2) |
| Below-total "Life Member Fund Received", "Yashaskar Fund Received", "Narayan Mangal Memorial Fund", "Received for Other Funds" | Fund receipt journals on **4705 / 4704 / 4702 / 4707** | **Partial** — derivable, but not ordinary income; needs its own mapping. |
| "Received from Areas", "Received from Center & Area" | No dedicated account/tag identified | **Gap** — needs derived rule or manual schedule |
| "Last Year's Amount Received" | **1100** collection (journal 1460) | Partial — by narration/account |
| "Loan Received" | **3110** (journal 1459) | Partial — by narration/account |

**Current-books vs supplied per-area income:** Center `14,40,777` vs `14,40,697` (+80), Kobahal `3,80,865` vs `3,40,865` (+40,000), Mangalbazar `24,513` vs `24,593` (−80), Ekantakuna `2,43,025` vs `2,73,025` (−30,000); all other areas tie. Net difference across columns: `+10,000`. This is the exact amount by which the supplied Schedule 6 fails to add, and the center `80` is the same rounding difference the docs seed flags between Schedule 6 interest and I&E interest.

### 1.7 Schedule 7 — area-wise expenditure

Rows map to unique accounts, grouped by tenant. Verdict for all 15 rows: **Available** for the printed-row totals (books tie); **Partial/Gap** for reproducing the supplied per-area cells.

| Supplied row | Account |
| --- | --- |
| Program Expenses | 8901 |
| General Assembly | 8902 |
| Palistha Day | 8903 |
| Electricity Bill | 7301 |
| Telephone Expenses | 7601 |
| Printing & Stationery | 7402 |
| Calendar Expenses | 8904 |
| Yala Newa Samaj Fee | 8905 |
| Relief and Support | 8906 |
| Cleaning Expenses | 8907 |
| Meeting Expenses | 8908 |
| Miscellaneous Expenses | 8909 |
| Salary | 8910 |
| Tax and Renewal | 8911 |
| Photo Frame | 8912 |

Below-total rows: "Deposited at Center", "Deposited in Area", "Last Year's Payment", "Fixed Asset Purchase". **No report tags**; they are encoded as transfer/settlement journals or, for the fixed asset purchase, a Dr to **2040** `30,400`. Mark **Partial/Gap** for the first three; "Fixed Asset Purchase" can be derived from current-year debit to fixed-asset accounts.

**Current-books vs supplied:** e.g. Program: books match the old per-area values (Center `1,86,780`, Kobahal `2,72,660`, Tanga `7,610`, Purnachandi `63,463`, Ikhachhen `2,03,245`, Ekantakuna `2,84,515`); the supplied file shows reallocations (`2,79,660`, `9,610`, `63,563`, `2,03,925`, `2,74,935`) that sum 200 more than its own printed row total. The books generate `25,01,691` total; the supplied matrix does not add internally.

Schedules 2 and 4 are referenced by the supplied file but are not included in it. The books support Schedule 2 only at aggregate level (no bank sub-accounts used for Syasyah postings) and Schedule 4 only via **8901** line memos. Treat both as out of scope for the first build unless the client supplies the tables.

---

## 2. Computation analysis

- **Balance sheet.** Aggregate posted journals by account + tenant; use signed natural-side balances. Add assets, liabilities, equity; deduct accumulated depreciation from fixed assets (or use the asset register WDV). **Net 1170/2900** rather than displaying them. Include the current-year result in accumulated savings. Add a hard check `assets == liabilities + equity`; the books pass after elimination.
- **Fund schedule.** `closing` = 4701–4707 + 4801–4808 closing balances. `opening` = opening-entry lines on those accounts. `additions` = current-year credits minus debits on those accounts. The live books reconcile exactly (`13,698,263 + 1,022,555 = 14,720,818`). Central/area split comes from the account number prefix and/or tenant; the report's central total is `1,40,37,655` and area total `6,83,163`. Build additions from receipt journals, not from the difference of two closing balances, so the rows show the four named funds.
- **Accumulated savings.** Opening `4500` (`7,97,350`) + current result `16,247` = `8,13,597`. Current result = income − expenditure − income-tax provision. No closing journal is needed.
- **Payables/receivables.** Direct GL balances on 2210, 2310, 2610, 2611, 2700, 3110 and 1100. Current payable/receivable lines match the supplied report except **1100 (`-600`)** and its relationship to the `600` bank difference. Exclude inter-branch 1170/2900 from the face of the report.
- **Cash/bank/FD/advance.** Direct 1010/1030/1050/1150 balances. Aggregate total `1,01,30,471` differs from supplied cash + bank + FD (`92,52,471`) by `-600` on bank / +`-600` receivable; the BS total still ties only because 1100 is carried net. Decide whether to show 1100 (`-600`) or net it into bank, and document it.
- **Fixed assets and depreciation.** Fixed-asset register supplies cost, category, opening accumulated and current depreciation rows; current-year `Depreciation Expense` is 8200. Reconcile register cost to fixed-asset GL accounts (2010, 2020, 2030, 2040) and register WDV to Schedule 3 closing. The 30,400 addition is GL-only; use a specific rule for it. Filter assets to the organization and FY (`purchase_date <= FY end`, not disposed).
- **Prior-year comparatives.** The FY 2081/082 opening journals hold the FY 2080/081 closing balance sheet (including `4500` opening, payables, assets, funds), but there are **no FY 2080/081 journals** and no FY 2080/081 fiscal-year row. So prior-year BS/schedule-1 closing balances are available; prior-year I&E, Schedule 5, 6 and 7 are not computable from the books. Query exists only for FY 1182 and 1183.
- **Area-wise matrix.** Tenant is the only area dimension. All 11 tenants (parent + 10 illakas) can be read in one server request. A single area's P&L/ledger can be produced by tenant, but there is no cost-centre/allocation dimension inside a tenant; central income/expense can only appear in the Center column, not be split across areas. Supplied per-area values that differ from the books cannot be produced without changing postings.
- **Palistha Day grouping.** Group 8903 lines by memo for the central tenant. This is the only current path to the 20-line Schedule 5; account-level totals give only `5,23,304`. Same approach for the 5804 split (Palistha/Health Camp/Other Support) and 8901 program details (if Schedule 4 is ever needed).

---

## 3. Gaps and blockers

### 3.1 P0 — the supplied Schedule 6/7 contain arithmetic errors

The I&E lines tie to the books, but the supplied per-area matrices do not add to those totals. Reproducing them exactly is impossible from any consistent ledger.

- **Schedule 6:** Other Support area values sum to `5,07,421`, printed total `5,17,421`; all Schedule 6 column values sum to `27,23,663` versus printed grand total `27,33,663`. The books give `5,17,421` for Other Support and `27,33,663` in total; at area level the books differ as listed in §1.6.
- **Schedule 7:** Program area values sum to `10,42,618` vs printed `10,42,418` (+200); General Assembly `5,79,759` vs `5,53,378` (+26,381); Printing `17,590` vs `14,590` (+3,000); Relief `66,555` vs `61,555` (+5,000); Meeting `18,470` vs `18,270` (+200). Column value sums differ from printed column totals too (Center −27,004; Kobahal +9,002; Lunhiti −100; Purnachandi −399; Nakabahil −28,176; Ikha Chhen −120; Ekantakuna −8,800).
- **Schedule 3:** printed cost row other assets `1,06,000`/total `64,59,660` conflicts with its own detail cost total `1,36,400`/`64,90,060`.

**Required:** decide with the client which figures are authoritative. Recommendation: keep I&E printed totals and book-derived business data; regenerate Schedules 6 and 7 from the ledger and display "difference from supplied report" as a warning. Do not hard-code the supplied cells.

### 3.2 P0 — prior-year I&E and Schedules 1/5/6/7 are not in the books

The prior-year BS can come from the FY 2081/082 opening balances. Prior-year income/expenditure and per-area figures have no journals and no FY 2080/081 record. For the first build, either omit the prior-year column for those sections, mark the cells N/A, or add a manual/imported prior-year data layer. Boundaries for the prior-year BS depend on the opening entry, not on FY 2080/081 activity.

### 3.3 P1 — no report-line mapping model

GL accounts only carry a coarse `statementSection`. There is no configuration mapping accounts → annual-report line, no per-line memo-key vocabulary, and no separation between "normal balances" and report presentation (e.g. tax below surplus, audit/depreciation excluded from Schedule 7). Mapping should be a versioned, server-side configuration (or code constants), not client logic. New accounts need an explicit mapping or they will be dropped from the report.

### 3.4 P1 — line detail lives in memos

Schedule 5's 20 lines, Schedule 6's 5804 split, and Schedule 4's program lines are only distinguishable by journal-line `memo`. This is fragile for user-entered data. Recommended: for this release, group by memo with a tolerance warning; medium-term, add a report-tag/dimension to journal lines or split accounts (e.g. 5804-1/5804-2/5804-3). The existing report endpoints do not expose memos/line-level grouping, so a new aggregation utility is needed.

### 3.5 P1 — inter-branch and below-the-total rows

Existing consolidated statements do not eliminate 1170/2900 (`8,31,771` each), and no standard mappings exist for the below-total Schedule 6/7 rows (Deposited at Center/Area, Last Year's Payment, Received from Areas, etc.). These need explicit rules or manual figures for the first build, plus tests that the face of the BS and I&E ties.

### 3.6 P1 — `600` cash/bank reconciliation difference

Live 1030 is `27,26,545`, 1100 is `-600`; the supplied report shows bank `27,25,945` and no current receivable. Total BS is unchanged. This is a presentational/nets question that should be decided once, not worked around in each schedule.

### 3.7 P2 — fixed-asset register addition and cost presentation

The 30,400 addition is a GL purchase, not a fixed-asset register row, and the source's own cost row conflicts with its detail. Decide whether the annual report uses the register or GL asset accounts as primary and how to show purchased-but-not-registered assets.

### 3.8 P2 — tenant model has no area order/name guarantee for the report

Area columns should use the canonical 10 illaka order and report labels. Don't derive area order from slugs or tenant IDs. Use the same central parent + child tenant IDs (`761–771`) and exclude QA/test tenants/assets (two future-dated test assets and QA funds exist in the DB).

### 3.9 Permission blocker (by design)

Consolidated statements are central-only. An annual report mixing all 11 tenants must be **central only**. Illaka users cannot be allowed to call it and must not see the all-area matrix.

---

## 4. Recommended implementation approach

### Dedicated backend endpoint, not client-side composition

**Recommendation: a single central-only backend endpoint that returns the full annual statement payload.**

Why not compose in the browser:
- `/journal-entries/consolidated-*` rows expose only `tenants: [id…]`; there are **no per-tenant amounts**, so the area matrices cannot be built from them.
- Per-area calls would need 11+ requests to `/profit-loss`/`/balance-sheet`, cannot cover Schedule 5/6 memo groupings or prior-year, and would duplicate mapping logic on the client.
- The client would still need the inter-branch elimination, accumulated savings roll-forward, tax-below-surplus logic, and Schedule 7 round-trip checks. Those should be tested once on the server.
- Server-side enforcement of the central-only rule is mandatory.

An interim client can call the new endpoint once; it should not compose financial statements from existing endpoints.

### Endpoint shape (suggested)

`GET /api/journal-entries/annual-financial-statement?fiscalYear=<fyId>&priorFiscalYear=<optional fyId>`

- Auth: `req.user` + `isCentralUser(req.user)`; otherwise `401/403`. No `tenant` scoping that could leak area data to an illaka user.
- Resolve the organization parent (SYASYAJ `761`) and its child tenants (`762–771`); validate all 11 are included. Reject callers from other organizations.
- `fiscalYear` required (or default the central org's current/active FY); `priorFiscalYear` optional. Only `posted` journals; normally use the FY date window and store the exact window in `meta`.
- Aggregate once by `(tenantId, accountId, memo, isOpenBalanceEntry)`; reuse a new utility, e.g. `src/utilities/annualFinancialStatement.ts`, and keep mapping constants in a separate `annualReportMapping.ts`. Existing `sumPostedByAccount` is account-only; it is insufficient for area + memo + prior-year. Direct SQL is the simplest reliable read; keep permission gating in the endpoint and cover with tests.
- Response (illustrative):

```ts
{
  meta: { tenantIds, fiscalYear: { id, label, start, end }, priorFiscalYear, generatedAt },
  balanceSheet: {
    liabilities: ReportLine[], assets: ReportLine[],
    eliminations: { interBranch: number, lines: [...] },
    totals: { assets, liabilitiesAndEquity }, balanced: boolean
  },
  incomeExpenditure: {
    income: ReportLine[], expenditure: ReportLine[],
    totals: { income, expenditure, surplus, taxProvision, netSurplus },
    accumulatedSavings: { opening, currentResult, closing }
  },
  schedules: {
    funds: { opening, additions: [...], closing, central: [...], area: [...] },
    fixedAssets: { summary: [...], items: [...] },
    palishaDay: { items: [{ label, amount }], total },
    areaIncome: { areas: Area[], rows: AreaRow[], total, belowTheTotal: [...] },
    areaExpenses: { areas: Area[], rows: AreaRow[], total, belowTheTotal: [...], grandTotal }
  },
  integrity: { checks: [{ key, ok, expected, actual }], warnings: [...] }
}
// ReportLine: { key, label, amount, prior?: number|null, accounts: string[], source: 'gl'|'memo'|'computed'|'manual' }
// AreaRow: { key, label, byArea: Record<tenantId, number>, total, priorTotal?: number|null }
```

- Put `prior: null` / `priorTotal: null` where the books cannot supply prior-year figures; do not emit fabricated zeros.
- Include integrity checks: BS balance, income/expenditure totals vs source I&E, funds opening + additions = closing, fixed-asset roll-forward, Schedule 6/7 row and column sums, and a "memo-unmapped" check. Expose differences rather than clamping values.
- For Schedule 6/7 totals, render the **book** numbers. If the product must show the supplied file's errors, that should be an explicit, labelled comparison, not the default.

### Permissions and UI

- Central roles only (`super-admin`, `admin`, `central-exec`, `central-treasurer`, `central-auditor`) and central UI nav. A 403 on the endpoint for illaka/billing-tenants.
- The page should allow choosing FY and prior FY (if prior data exists), preview the full statement, and print/export it. The existing report pages call `/profit-loss` and `/balance-sheet`; the new page must call the new endpoint, not compose old ones.
- Illaka users who need scoped statements should get a separate tenant-scoped report later; do not weaken this endpoint.

### Test fixture expectations (current books)

Use these as endpoint acceptance tests:

`income 2,733,663 · expenditure 2,713,354 · surplus 20,309 · tax 4,062 · net 16,247 · funds 14,720,818 · accumulated savings 813,597 · fixed assets 6,081,210 · BS total 15,583,681 · inter-branch elimination 831,771 · funds opening 13,698,263 · additions 1,022,555 · Palistha total 523,304`.

---

## Appendix — files that were relevant

- `tools/api-mcp/scripts/seed-syasyah-docs.ts`: current books layout (tenants, fund accounts, receipt journals, fixed assets, depreciation, reconciliation journals). It notes the 80-rupee Schedule 6 vs I&E interest difference in its `INCOME_ACCOUNTS` comment.
- `src/utilities/consolidatedFinancialStatements.ts`: consolidation engine; no inter-branch elimination and no per-tenant amounts.
- `src/utilities/statementSections.ts`: coarse section enum for GL accounts.
- `src/collections/FixedAssets/index.ts`: register reads `depreciationRows` only; does not include opening accumulated in the register aggregate.
- `src/collections/JournalEntries/index.ts`: existing `/profit-loss`, `/balance-sheet`, `/consolidated-*` endpoints — useful patterns, not sufficient for this report.
- `docs/syasya-data/*.md` and `scripts/seeds/syasyah-fy-2081-082.json`: previous extraction/seed used to load current books; shows the same I&E totals but different Schedule 6/7 allocations from the 25 Dec file.
- `memory/2026-12-07.md`: live reseed tie-out and known 831,771 inter-branch gross-up.
