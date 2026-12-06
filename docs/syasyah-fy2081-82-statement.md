# Syasyah Samaj — FY 2081/082 Statement

Reproduced from the posted books in the billing app. Fiscal year 2081/082 runs 2024-07-16 to 2025-07-15 (AD).

Organization: Syasyah Samaj (parent, SYASYAJ) with 10 illakas SYAS-01 … SYAS-10. Books: 14 posted journals, 4 fixed assets registered, opening balances as an `isOpenBalanceEntry` journal dated on the fiscal-year start.

## 1. Fixed assets (Schedule 3)

| Asset | Cost | Opening WDV | Addition | Depreciation | Closing WDV |
|---|---|---|---|---|---|
| Land | 2,713,908 | 2,713,908 | — | — | 2,713,908 |
| Building | 3,639,752 | 3,457,765 | — | 172,888 | 3,284,877 |
| Furniture, equipment & other | 166,800 | 79,500 | 30,400 | 27,475 | 82,425 |
| **Total** | **6,520,460** | **6,251,173** | **30,400** | **200,363** | **6,081,210** |

Four assets are registered in the register: FA-LAND, FA-BLDG, FA-OTHER (136,400) and FA-COMP (the 30,400 addition, bought 2024-11-15). Depreciation is charged on written-down value as in the source statement (building 5%, furniture and equipment 25%), not by the app's straight-line engine — it is posted as one journal: Dr 8200 Depreciation Expense 200,363, Cr 2091 Building 172,888, Cr 2092 Furniture 27,475. The addition was booked Dr 2040 / Cr 4000 so it increases the fund rather than leaving a negative bank balance.

The app's consolidated balance sheet returns non-current assets 6,281,573, accumulated depreciation 200,363, net assets 6,081,210 — tying to the closing WDV above.

## 2. Palishtha Day (Schedule 5)

| Item | Amount |
|---|---|
| Palishtha Day programme, Centre 1 (account 8130) | 523,304 |
| **Total** | **523,304** |

Booked as a single line in Centre 1's expense journal, so the ledger total ties; the statement's twenty underlying collection items were not itemised into the books (the source only carried amounts, no labels), so that detail is not broken out below the account.

## 3. Expenses by illaka (Schedule 7)

Each illaka has one journal: the expense lines debited, Donation Income (5810) credited for the column total. The ledger column is read back from the app.

| Illaka | Statement column | Ledger | Ties |
|---|---|---|---|
| Koshabas 1 | 3,099,426 | 3,099,426 | ✓ |
| Mangalbazar 2 | 337,313 | 337,313 | ✓ |
| Subiti 3 | 100,080 | 100,080 | ✓ |
| Tang, Imbalu 4 | 25,217 | 25,217 | ✓ |
| Purnachandi 5 | 47,658 | 47,658 | ✓ |
| Pulchowk 6 | 40,026 | 40,026 | ✓ |
| Nakbahil 7 | 29,988 | 29,988 | ✓ |
| Imadol 8 | 104,637 | 104,637 | ✓ |
| Ekantakuna 9 | 233,290 | 233,290 | ✓ |
| Kupondole 10 | 378,978 | 378,978 | ✓ |
| Central (printing, 7402) | 995 | 995 | ✓ |
| **Total** | **4,397,608** | **4,397,608** | ✓ |

Centre 1's column is the sum of its own lines (3,099,426); the printed subtotal on the source was 3,077,411, a 22,015 difference that comes from the source's own arithmetic, not from the posting.

## 4. Consolidated position

| Amount |
|---|
| Donation income (5810) | 4,397,608 |
| Programme expenses (8110–8192, 7202–7601) | 4,397,608 |
| Depreciation (8200) | 200,363 |
| **Net result for the year** | **(200,363)** |

| Balance sheet | Amount |
|---|---|
| Non-current assets (fixed assets at WDV before depreciation) | 6,281,573 |
| Accumulated depreciation (contra) | (200,363) |
| **Net assets** | **6,081,210** |
| Liabilities | — |
| Fund / capital (4000) | 6,281,573 |
| Current-year result | (200,363) |
| **Total fund** | **6,081,210** |

The consolidated balance sheet reports `balanced: true` with assets equal to fund at 6,081,210 and no warnings.

## 5. How this was posted

Data wiped per tenant and rebuilt with the MCP toolkit (`tools/api-mcp`), one illaka journal per statement column.

Seed: `API_MCP_ALLOW_DESTRUCTIVE=1 SEED_RESUME=1 npx tsx scripts/seed-syasyah.ts` (resume mode reuses existing tenants and posts only the books).

Verify: `npx tsx scripts/verify-syasyah.ts` (raw reports) and `npx tsx scripts/verify-syasyah-detail.ts` (asserts every figure below).

### Logins

| User | Role | Password |
|---|---|---|
| central.treasurer@syasyahsamaj.com | central treasurer (parent, company-admin) | Syasyah@2081 |
| central.auditor@syasyahsamaj.com | central auditor | Syasyah@2081 |
| illaka01…10@syasyahsamaj.com | illaka accountant | Syasyah@2081 |

Super-admin login unchanged.

Note: both the single-company Balance Sheet report and the consolidated statements net accumulated depreciation against assets. The parent balance sheet returns assets = fund = 6,081,210 with `balanced: true`.

## 6. Live verification — 2026-12-05 22:2x (Asia/Katmandu)

Re-read from the running app at `https://sysyah.local` (containers up: db, billing, app, proxy) after the statement was written. Nothing was posted or changed during this pass — it is a read-back only.

| Check | Source | Result |
|---|---|---|
| Fiscal year 2081-82 period | `fiscal_years` id 1136 | 2024-07-16 → 2025-07-15, active, owned by parent 686 ✓ |
| Journals posted | `journal_entries` | 14 total (4 parent + 1 per illaka), all `status = posted` ✓ |
| Opening-balance journal | entry 1313 | Dr 2010 2,713,908 + 2020 3,457,765 + 2030 79,500 / Cr 4000 6,251,173, dated 2024-07-16, `is_open_balance_entry` ✓ |
| Depreciation journal | entry 1314 | Dr 8200 200,363 / Cr 2091 172,888, Cr 2092 27,475 ✓ |
| Addition journal | entry 1328 | Dr 2040 30,400 / Cr 4000 30,400, dated 2024-11-15 ✓ |
| Printing journal | entry 1316 | Dr 7402 995 / Cr 5810 995 ✓ |
| Fixed asset register | `fixed_assets` | 4 assets: FA-LAND 2,713,908 · FA-BLDG 3,639,752 · FA-OTHER 136,400 · FA-COMP 30,400 (computer, 2024-11-15) = cost 6,520,460 ✓ |
| Auto depreciation schedule | `fixed_assets_depreciation_rows` | 0 rows — confirms the WDV charge could not come from the app engine and was posted by hand ✓ |
| Per-illaka ledger columns | `get_profit_and_loss` × 10 | all ten equal their statement column, total 4,397,608 ✓ |
| Palishtha Day | 8130 in Centre 1 | 523,304 ✓ |
| Central printing | 7402 on parent | 995 ✓ |
| Consolidated P&L | `get_consolidated_report` | income 4,397,608 · operating expense 4,597,971 · net result (200,363) ✓ |
| Consolidated balance sheet | `get_consolidated_report` | non-current 6,281,573 · contra 200,363 · assets 6,081,210 · total equity 6,081,210 · liabilities 0 · `balanced: true` ✓ |
| Users | `users` | 17 total (10 illaka logins + central treasurer/auditor + 5 pre-existing central) ✓ |

Result: **all ties**, first pass. Two figures in the source are carried forward unchanged and are properties of the statement, not the posting:

- The 30,400 computer bought 2024-11-15 takes a full-year 25% charge (7,600); pro-rating from mid-November would give ~5,067, a 2,533 difference. The source statement charges the full year.
- Centre 1's printed subtotal (3,077,411) is 22,015 below the sum of its own lines; the books carry the lines, not the printed subtotal.

Reproduce with:

```bash
cd tools/api-mcp
API_MCP_LOG_LEVEL=error npx tsx scripts/verify-syasyah.ts        # raw reports
API_MCP_LOG_LEVEL=error npx tsx scripts/verify-syasyah-detail.ts # asserted checks
```
