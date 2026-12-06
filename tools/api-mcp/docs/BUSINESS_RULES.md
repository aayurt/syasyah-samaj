# Business Rules — syasyah-samaj accounting engine

> Source of truth: the repository at `/Users/aayurtshrestha/Projects/supreme/syasyah-samaj`.
> Every rule below cites `file:line`. Verification level is stated per rule:
> **[ENFORCED]** = server rejects the write; **[HOOK]** = Payload collection hook rewrites/rejects;
> **[ADVISORY]** = only surfaced in a report/warning; **[UI]** = client-side only.
>
> This file is paired with `API_SURFACE_MAP.md` (endpoint catalog). Paths are repository-relative.

---

## 1. Double-entry and journal lines

### 1.1 Balance tolerance

`JOURNAL_EPSILON = 0.001` — `src/utilities/journalValidation.ts:8`.
A journal entry is balanced when `|Σdebit − Σcredit| ≤ 0.001`
(`src/utilities/journalValidation.ts:58`; trial-balance balanced flag at
`src/collections/JournalEntries/index.ts:169`). **[ENFORCED]**

### 1.2 Line-level validation

`validateJournalLines` — `src/utilities/journalValidation.ts:26`. Exact messages **[ENFORCED]**:

| Rule | Message | Line |
|---|---|---|
| at least one line | `At least one journal line is required.` | 31 |
| no negatives | `Debit and credit amounts cannot be negative.` | 46 |
| no both sides | `A journal line cannot have both debit and credit.` | 49 |
| every line must carry an amount | `Every journal line needs a debit or a credit amount.` | ~54 |
| account required | `Every journal line needs an account.` | ~39 |
| balanced | `Journal entry is not balanced: debits X vs credits Y.` | 60 |

Rounding helper `round2` converts to integer cents (`src/utilities/journalValidation.ts`), which is why
every exposed amount is a 2-decimal number.

### 1.3 Posting invariants

**[HOOK]** posted entries are immutable and void entries are final —
`src/collections/JournalEntries/index.ts:1187–1194` (`beforeChange`). The comment at
`:1027` states only a narration-only update of a posted entry is tolerated.

**[ENFORCED]** a closed fiscal year cannot receive postings —
`src/collections/JournalEntries/index.ts:1251`
`The fiscal year <label> is closed — no entries may be posted in this period.`

**[ENFORCED]** an accounting freeze date blocks back-dated postings —
`src/collections/JournalEntries/index.ts:1312`
`Entries cannot be posted before the freeze date (YYYY-MM-DD).`

**[ENFORCED]** posting a posted record keeps its original fiscal year —
`src/collections/JournalEntries/index.ts:1142`, via `resolveTransactionFiscalYear`
(`src/utilities/fiscalPeriod.ts:109`).

### 1.4 Void / reopen

`POST /api/journal-entries/:id/void` requires a `remark`
(`A remark is required to void an entry.`), only works on `posted`
(`Cannot void entry with status "…". Only posted entries can be voided.` —
`src/collections/JournalEntries/index.ts:1087`), and produces a **reversal** journal entry
(narration prefixed `[VOID]`). Reopen only works on `void`
(`src/collections/JournalEntries/index.ts:1120`). **[ENFORCED]**

Voided entries are never deleted — the original stays `void`, the reversal stays `posted`, so the
ledger remains an append-only audit trail. **[DESIGN]**

### 1.5 Only posted status affects reports

`sumPostedByAccount` forces `status = posted` into every `where` clause
(`src/utilities/journalSums.ts:9`). Draft and void lines never reach trial balance, P&L, balance
sheet or GL balances. **[ENFORCED at report layer]**

---

## 2. Documents (vouchers)

### 2.1 Totals are recomputed server-side

`recomputeTotals` — `src/collections/Documents/index.ts:88`. Client-supplied totals are overwritten.
**[ENFORCED]**

- Line amount = explicit `line.amount` else `qty × rate` (`:88`).
- `A document needs at least one line.` (`:95`).
- `Every document line needs a positive amount.` (`:105`).
- VAT disabled (`billing-settings.vatEnabled === false`) ⇒ `taxLines = []`, `taxRate = 0`,
  `taxTotal = 0`, `grossTotal = netTotal` (same function).

### 2.2 Tax computation

`taxAggregates` — `src/collections/Documents/index.ts:177`.

| `nature` | Formula |
|---|---|
| `inclusive` | `base = line / (1 + rate/100)`; `amount = line − base` |
| `additive` | `amount = base × rate/100` |
| `withholding` | `amount = base × rate/100`, subtracted from gross |

`netTotal = Σbase`, `taxTotal = additive+inclusive − withheld`, `grossTotal = net + add − withheld`.
Legacy single-rate path: `taxTotal = net × rate/100`, `gross = net + tax`. **[ENFORCED]**

Errors: `Tax "<name>" on this voucher references an unknown tax type.` and
`Tax type "<code>" has no sales|purchase account configured. Configure it in Tax Types before posting.`
(`src/collections/Documents/index.ts` posting builder).

### 2.3 Posting legs (double-entry mapping)

`buildPostingLines` — `src/collections/Documents/index.ts:600`. AR/AP control accounts are resolved
lazily through `resolveControlAccount` (account mappings first, then `billing-settings` defaults).

| docType | Debit | Credit |
|---|---|---|
| `sales-invoice` | AR (gross); tax-withholding leg → tax receivable; COGS | Revenue (net); tax (additive/inclusive); Inventory (AVCO cost) |
| `purchase-invoice` | Inventory (goods at cost); Expense (service lines); tax (debit; withholding → credit) | AP (gross) |
| `payment-voucher` | AP (net) | cash-or-bank (net − withheld, or gross); TDS payable |
| `receipt-voucher` | cash-or-bank; TDS receivable | AR |
| `membership-receipt` | cash-or-bank | `billing-settings.membershipFeeAccount` |
| `donation-receipt` | cash-or-bank | `billing-settings.donationAccount` |
| `credit-note` (sales side) | Sales returns | AR (+ Inventory restock on the debit side) |
| `credit-note` (purchase side) | AP | Purchases / cost |
| `debit-note` | inverse of credit-note | inverse |
| `petty-cash-voucher` | expense | petty-cash control account |
| `grn` | Inventory | GRN clearing |
| `delivery-challan` | COGS / delivery clearing | Inventory |

`journal-voucher` and `contra` have **no REST-reachable leg builder** because their inputs
(`journalLines`, `fromAccount`, `toAccount`) are not in the schema — see §9.1.

### 2.4 Posting creates the artefacts

`createPostingArtifacts` — `src/collections/Documents/index.ts:1129`:
1. computes the stock plan (AVCO),
2. creates one `journal-entries` doc `{date, narration, status:'posted', lines, referenceDoc, tenant}`,
3. creates one `stock-movements` doc per affected item `{item, doc, date, qtyIn|qtyOut, unitCost, tenant}`.

`postDocument` — `src/collections/Documents/index.ts:1206`:
- `Only draft documents can be posted.` (`:1231`) **[ENFORCED]**
- orders are status-only: `Orders are status-only documents (confirmed, not posted). Confirm the order to lock it, then raise the challan/invoice against it.` (`:1235`) **[ENFORCED]**
- assigns `number` from `doc-sequences`, sets `status:'posted'`, `journalEntry`, `postedAt`
- returns `{doc, journalEntry, number, stockMovements}`

### 2.5 Document lifecycle

```
draft ──post──▶ posted ──void──▶ void              (full reversal JE)
                  └──partial-void──▶ posted + credit-note  (line-level reversal)
orders: draft ──confirm──▶ confirmed ──cancel──▶ cancelled   (no accounting effect)
```

- `POST /:id/void` body `{reason?}` default `Full void`; refuses non-posted (409); returns
  `{doc, reversal:{id, amount}, reversedLines}`.
- `POST /:id/partial-void` body `{items:[{itemIndex, quantity, reason?}]}`; validates
  `Invalid itemIndex: N` and `Invalid quantity for item N: must be 1-<lineQty>`; only posted docs
  (`Only posted documents can be partially voided.`); creates a credit note as the reversal vehicle.
- `POST /:id/reopen` is **destructive**, not a status flip: it only accepts a `posted` document
  (`Only posted documents can be reopened.` → 409), refuses a closed fiscal year with
  `The fiscal year <label> is closed — transactions in this period cannot be reopened. Reopen it in Settings → Fiscal Years first.`
  and then, inside one DB transaction, **deletes** the linked journal entry and every `stock-movements`
  row before resetting `status:'draft'`, `journalEntry:null`, `number:''`, `postedAt:null`,
  `voidedItems:[]`, `voidedAmount:0` (`src/collections/Documents/index.ts:2079–2166`).
  Use `void` when the audit trail must survive; use `reopen` only to fix and re-post a document.
- Orders: `POST /:id/confirm` only for sales/purchase orders and only drafts
  (`Only sales orders and purchase orders can be confirmed.`, `Only draft orders can be confirmed.`);
  `POST /:id/cancel` closes them.

**[ENFORCED]** — all of the above are handler guards, not UI.

### 2.6 Numbering

`GET /api/documents/number/next?type=<docType>` previews the next number from `doc-sequences`:
`SI-2026-0001` in an AD year, `SI-2083-84-0001` when the fiscal year is BS-keyed. The number is
**assigned at post time**, not at draft creation. **[ENFORCED]**

---

## 3. Fiscal years

### 3.1 Resolution

`resolveTransactionFiscalYear` — `src/utilities/fiscalPeriod.ts:109`:
- posted records keep their stored fiscal year;
- a date that falls in a **closed** fiscal year is rejected;
- a date outside **all** fiscal years of the tenant's accounting entity is rejected;
- no fiscal years at all ⇒ `null` (posting is allowed without FY attribution only where the caller
  tolerates null).

Date helpers use Asia/Kathmandu with a fixed `+05:45` offset:
`toAccountingLocalISO`, `toAccountingDateUTCISO` (dates are stored as UTC midnight of the local day).

### 3.2 Branches inherit the parent's calendar

`resolveAccountingEntityId` walks `tenant.parent` once — branches (illakas) share their parent's fiscal
calendar, chart of accounts and reporting entity (`src/utilities/accountingEntity.ts:10`).
`resolveUserAccountingEntityId` (`:38`) and `resolveRequestAccountingEntityId` (`:59`) build on it.

### 3.3 Year-end close

`POST /api/fiscal-years/:id/close` — `src/collections/FiscalYears/index.ts:234`:
- central users only (`isCentralUser` gate on create/update/delete);
- **requires a successor fiscal year to already exist** — otherwise
  `Create the next fiscal year first — it must be BS X → Y …`;
- already closed ⇒ `This fiscal year is already closed.`;
- carries **balance-sheet** balances into the successor's opening balances and zeroes all
  income/expense accounts into the equity closing account (`closingRole`).

`closingRole` (`none | retained_earnings | accumulated_fund`) drives which equity section absorbs the
result: `expectedSectionForClosingRole` (`src/utilities/statementSections.ts:252`) maps
`retained_earnings → equity_retained_earnings` and `accumulated_fund → equity_accumulated_fund`.
**[ENFORCED]**

---

## 4. Opening balances

### 4.1 Directional sign convention

`amount` is `debit − credit`: **positive = debit, negative = credit**, independent of account type.
`src/collections/OpeningBalances/index.ts:1321`:
> DIRECTIONAL sign convention: positive = debit, negative = credit — independent of account type,
> so liabilities/equity openings are stored negative.

Also documented at `:30`. Consumers must use the value directly and never re-sign by account type.
**[ENFORCED by convention; no hook flips the sign]**

### 4.2 Workflow

```
draft ──approve──▶ approved ──post──▶ posted ──reverse──▶ reversed
   └──reject──▶ rejected
```

| Transition | Endpoint | Guard |
|---|---|---|
| approve | `POST /opening-balances/approve` | billing user **and** central (`:764`) |
| reject | `POST /opening-balances/reject` | billing + central (`:822`), stores `rejectionReason` |
| post | `POST /opening-balances/post` | `admin` or `super-admin` only (`:883`) |
| reverse | `POST /opening-balances/reverse` | billing (`:1051`) |

### 4.3 The post step never absorbs a residual

`src/collections/OpeningBalances/index.ts:969–988`: debits and credits are summed from approved rows;
if `|Σdebit − Σcredit| ≥ 0.01` the post fails with
`Opening balances are not balanced. Debit X ≠ Credit Y (diff Z). Post rejected — post an adjustment journal first.`

The JE create + status flip happen in **one DB transaction** with rollback on any failure
(comment at `:988–994`, "Atomic: journal create + balance marks in one DB transaction").

A closed fiscal year cannot receive opening balances:
`Cannot post opening balances for a closed fiscal year.` **[ENFORCED]**

### 4.4 Wizard validation (`POST /opening-balances/save-wizard`)

`src/collections/OpeningBalances/index.ts:511`. Saving drafts is *not* posting, but the batch is
validated as if it were going to post:

- Only **balance-sheet** accounts may carry an opening balance. Income/expense lines are rejected with
  `OPEN-012`: `line N: opening balances can only be set for balance-sheet accounts; "<code> — <name>" is an income|expense account.`
  (`:630`). Rationale in the comment: income/expense are closed through the P&L, never opened.
- Non-posting accounts are rejected — `OPEN-004`
  `line N: non-posting account "<code> — <name>" cannot receive an opening balance. Choose a posting (ledger) account.` (`:649`)
- Inactive accounts are rejected — `OPEN-005`
  `line N: inactive account "<code> — <name>" cannot receive an opening balance.` (`:657`)
- Missing/deleted accounts — `OPEN-003` (`:630`)
- Same account twice with different amounts — `OPEN-009`
  `line N: account #<id> appears multiple times with conflicting amounts (A vs B). Consolidate it into a single line.` (`:266`)
- Non-finite or absurd amounts — `OPEN-012` (`:244`, `:251`)
- **Draft replacement guard (QA-007)**: if a draft batch already exists and `confirmReplace !== true`,
  the endpoint returns **409** `A draft batch already exists for this fiscal year (N records). Set confirmReplace: true to replace it.`
- An **all-zero** submit is not an error — it clears the non-posted rows and reports
  `Cleared N non-posted opening-balance record(s); no opening balances set.` (this is how the wizard
  resets a year).
- A **posted** batch for the same FY+tenant blocks any further save:
  `A posted opening-balance batch already exists for this fiscal year. Use the reversal workflow instead.`
- A closed fiscal year cannot receive openings:
  `Cannot set opening balances for a closed fiscal year.`

**[ENFORCED]**

### 4.5 Reporting composition (`summarizeOpeningPositions`)

`src/utilities/openingPositions.ts:106`:

| Row state | Treatment |
|---|---|
| linked JE is `posted` | counted exactly once via the JE sums — **not** added again (`postedLinked`) |
| `draft` | ignored + warning `Opening balance N (account X) is still a draft and was not included in the opening position.` |
| `approved` / `posted` without a posted linked JE | added as an unposted opening position (`unpostedAdded`) |
| `reversed` | ignored (`openingReversedIgnored`) |
| orphan `postedJournalEntry` reference | amount still included + warning |
| `postedToJournal: true` but no JE link | amount included + warning |

A tenant that has **any** `opening-balances` row (even amount 0) uses the opening-balances store
exclusively; the legacy `gl-accounts.openingBalance` field is not mixed in.

`GET /api/opening-balances/validate` surfaces these counts plus
`partyReconciliation.receivable|payable = {gl, parties, difference}` and a `warnings[]` array.
**[ADVISORY for warnings; ENFORCED for the balanced flag]**

### 4.6 Inter-illaka transfers

`POST /api/journal-entries/transfers` (central only) requires an inter-illaka clearing account:
code `1999` or `billing-settings.interIllakaClearingAccount`, else
`No inter-illaka clearing account for …`. `transferRef` = `TXF-<base36>`, voided via
`POST /transfers/:ref/void`. **[ENFORCED]**

---

## 5. Multi-company / accounting entity model

- A `tenant` is `central` (parent) or `illaka` (branch, the default —
  `src/collections/Tenants/index.ts` field defs).
- **Branches report inside their parent entity**: chart of accounts, fiscal calendar, opening balances
  and consolidation all resolve to the parent (`src/utilities/accountingEntity.ts:10`).
- Only a **super-admin** may create a parent company —
  `src/collections/Tenants/index.ts:100` `Only a super-admin can create a parent company.`
- Organisation-profile changes (non-profit / VAT / sub-companies) on a parent are super-admin only —
  `src/collections/Tenants/index.ts:114`
  `Only a super-admin can change a parent company's organisation profile (non-profit / VAT / sub-companies).`
- `allowSubCompanies: false` is blocked while children exist —
  `src/collections/Tenants/index.ts:78`
  `This company still has N sub-company/ies. Remove or reassign them before turning off sub-companies.`
  Conversely, creating a child under a parent with `allowSubCompanies: false` is rejected —
  `src/collections/Tenants/index.ts:148`
  `This parent company is set up to work on its own and cannot have sub-companies. Enable "Allow sub-companies" on the parent first.`
- **The hierarchy is exactly two levels**: parent company → branches (illakas). A branch can never own
  sub-companies (`src/collections/Tenants/index.ts:151`, comment in the `beforeValidate` hook).
- Central roles (`isCentralUser`, `src/access/tenantScoped.ts:32`) =
  `super-admin, admin, central-exec, central-treasurer, central-auditor`
  (`CENTRAL_ROLES`, `src/access/tenantScoped.ts:13–19`).
  Illaka roles (`isIllakaUser`) = `illaka-chair, illaka-treasurer, illaka-secretary, illaka-accountant,
  illaka-member-officer` (`ILLAKA_ROLES`, `:21–27`).
  Consolidated reports and inter-illaka transfers require a central role.
  Note: **`Tenants/index.ts` keeps a second local `isCentralUser` helper (`:19`) built on the same set** —
  both resolve identically.
- Tenant scoping for data access comes from Payload `access` functions plus `?tenant=`;
  the `x-active-company-id` middleware gate is **only wired for `/api/sync`**
  (`src/middleware.ts:11–33`, comment: *"Only /api/sync is enforced today"*). **[ENFORCED for /api/sync only]**

---

## 6. Chart of accounts & financial statements

### 6.1 Account classification

Each `gl-account` carries `type` (`asset|liability|equity|income|expense`), `normalBalance`
(`debit|credit`), `financialStatement` (`balance-sheet|income-statement`) and `statementSection`
(16 values). `SECTION_META` (`src/utilities/statementSections.ts:79`) is the authoritative mapping from
section → statement + default type + normal balance + contra flag:

| Section | Statement | Default type | Normal balance | Contra |
|---|---|---|---|---|
| `current_asset` | balance-sheet | asset | debit | no |
| `non_current_asset` | balance-sheet | asset | debit | no |
| `contra_asset` | balance-sheet | asset | **credit** | **yes** |
| `current_liability` | balance-sheet | liability | credit | no |
| `non_current_liability` | balance-sheet | liability | credit | no |
| `equity_capital` | balance-sheet | equity | credit | no |
| `equity_retained_earnings` | balance-sheet | equity | credit | no |
| `equity_accumulated_fund` | balance-sheet | equity | credit | no |
| `equity_other` | balance-sheet | equity | credit | no |
| `income` | income-statement | income | credit | no |
| `contra_income` | income-statement | income | **debit** | **yes** |
| `cost_of_sales` | income-statement | expense | debit | no |
| `contra_cost_of_sales` | income-statement | expense | **credit** | **yes** |
| `operating_expense` | income-statement | expense | debit | no |
| `other_income` | income-statement | income | credit | no |
| `other_expense` | income-statement | expense | debit | no |

### 6.2 Section / statement consistency

`validateSectionForStatement` (`src/utilities/statementSections.ts:263`):
- unknown section ⇒ `Unknown statement section '<x>'.`
- explicit contradiction ⇒ `Statement section '<s>' belongs to '<expected>', not '<actual>'.`
- missing statement or section is tolerated (legacy rows).

**[ENFORCED]** on account create/update; `GET /api/gl-accounts/meta` exposes the same tables to clients.

### 6.3 Statement mapping (P&L / balance sheet)

`GET /api/journal-entries/profit-loss` buckets posted balances into `income`, `cogs`, `otherExpense`
(`src/collections/JournalEntries/index.ts:387`). `GET /balance-sheet` buckets into `assets`,
`liabilities`, `equity` (`:489`) and returns `balanced` + `integrityWarnings[]` + `reconciled`.
Accounts with **no** `statementSection` fall back to the type-based default bucket.

Contra sections flip the sign: `contra_asset` (accumulated depreciation) is a **credit** balance inside
assets, so the balance sheet reports assets net of accumulated depreciation.

### 6.4 Protected account fields

`GET /api/gl-accounts/:id/integrity` reports `protectedFields`:
`code, type, group, parent, class, normalBalance, financialStatement, postingAllowed, controlAccount`.
Accounts with accounting activity cannot be deleted
(`It has accounting activity (journal entries, opening balances, documents or bank statements).`).
**[ENFORCED]**

### 6.5 Statement-section backfill

`POST /api/gl-accounts/backfill-statement-sections` (super-admin) is a **dry-run planner** unless
`apply: true` (`src/collections/Accounts/index.ts:1185`). `classifyAccount`
(`src/utilities/statementClassification.ts:261`) returns a
`{source, confidence: high|medium|low, section}` decision; low-confidence rows are left untouched by
the apply step. **[ADVISORY then ENFORCED on apply]**

---

## 7. VAT

- Master switch: `billing-settings.vatEnabled`. When false, documents carry **no** tax:
  `taxLines = []`, `taxRate = 0`, `taxTotal = 0`, `grossTotal = netTotal`
  (`src/collections/Documents/index.ts:88`).
- Tax types are tenant-scoped: `code`, `name`, `nature` (`additive|inclusive|withholding`),
  `rate ≥ 0`, `salesAccount`, `purchaseAccount`
  (`src/collections/TaxTypes/index.ts`).
- Negative rate ⇒ `Tax rate cannot be negative.` **[ENFORCED]**
- A voucher line naming an unknown tax ⇒
  `Tax "<name>" on this voucher references an unknown tax type.` **[ENFORCED]**
- A tax type without the needed side's GL account ⇒
  `Tax type "<code>" has no sales|purchase account configured. Configure it in Tax Types before posting.` **[ENFORCED]**
- `withholding` taxes never inflate gross: their amount is **subtracted**
  (`grossTotal = net + additive+inclusive − withheld`).
- Inclusive taxes are backed out of the line amount, so `netTotal` is the ex-VAT base even when the
  operator types gross figures.

Per-tenant `vatEnabled` also exists on `tenants`; the document engine gates on `billing-settings.vatEnabled`.

---

## 8. Inventory valuation

`computeStockLedger` — `src/utilities/stockValuation.ts:30`:

1. Opening stock is valued at `item.purchasePrice` (`:50`).
2. Movements are sorted by `date`, then `id` (stable ordering for same-day movements).
3. Receipt: `avgCost = (avgCost × onHand + cost × qtyIn) / (onHand + qtyIn)` (`:74`).
4. Issue: valued at the running `avgCost`.
5. `avgCost` is rounded per movement (`:80`); `balanceValue = round2(onHand × avgCost)`.

Method is **weighted average (AVCO)** — there is no FIFO/LIFO implementation. Document posting reads
this ledger to compute COGS/Inventory legs (`buildPostingLines`
`src/collections/Documents/index.ts:600`) and to write `stock-movements`
(`createPostingArtifacts`, `:1129`). **[ENFORCED]**

Consequences:
- Negative stock is possible if documents are posted out of order; the ledger will still produce a
  running average (there is no hard block).
- Manually created `stock-movements` change valuation and therefore future COGS. Prefer posting
  documents.

---

## 9. Fixed assets

`src/collections/FixedAssets/index.ts`:

- Straight line: `monthly = (purchaseCost − salvageValue) / (usefulLifeYears × 12)` — rule comment at
  `:133`, single-asset implementation `:194`, batch variant `:338`.
- `depreciableBase = max(0, cost − salvage)` (`:94, :184, :334, :488`);
  `accumulated` is capped so it never exceeds the base (`:202`, `:335`).
- Depreciation starts the month **after** `purchaseDate` (field description in the collection schema).
- Each posting month creates one JE `Dr depreciationAccount / Cr accumulatedDepreciationAccount`
  (accounts from `billing-settings`).
- Guards:
  - `Asset has no useful life (usefulLifeYears must be > 0).` (`:187`)
  - `Depreciation accounts are not configured. Set Depreciation Expense and Accumulated Depreciation in Billing Settings.` (409)
  - `Nothing to depreciate for this period.` (409)
  - `Asset is fully depreciated.` (409)
- Batch: `POST /depreciation-run {asOf?, dryRun?}` — `dryRun: true` posts nothing, so it is the safe
  way for an MCP client to preview a period.
- Disposal: `POST /:id/dispose` writes the disposal JE and sets `status: 'disposed'`.

**[ENFORCED]**

---

## 10. Payroll statutory rules (Nepal)

`src/utilities/taxCalculator.ts`:

| Constant | Value | Line |
|---|---|---|
| `SSF_RATE` | 0.11 employee + 0.11 employer | 64 |
| `PF_RATE` | 0.10 employee + 0.10 employer | 65 |
| `SSF_MIN_BASIC` | NPR 7,000 | 66 |
| `STANDARD_DEDUCTION` | NPR 500,000 | 67 |
| `CIT_SLABS` | 1 % ≤ 500k · 15 % 500k–700k · 25 % 700k–2.2M · 25 % > 2.2M | 57 |

- **SSF takes precedence over PF** — when SSF is enabled PF is not deducted (comment `:72`, logic `:103`).
- SSF/PF only apply when `basic ≥ 7,000` (`:98`, `:164–167`).
- Annual taxable income = `gross × periods − 500,000` (`:114`), then slab-wise CIT (`:117`).

**[ENFORCED]** inside payroll run generation.

---

## 11. Closing (year-end consolidation across branches)

`src/collections/ClosingBatches/index.ts`:

- `POST /initiate` (central only) requires a successor fiscal year
  (`Create the successor fiscal year (BS N) first.`), a resolvable parent entity, and at least one branch
  (`No branches found for parent accounting entity.`). Duplicate in-progress ⇒ 409
  `Closing is already in progress for this fiscal year.`; completed replay is idempotent.
- Readiness (`GET /readiness`) is **read-only** — the comment at `:757` is explicit:
  *"No writes: never creates, selects or reassigns a closing account."*
- Readiness checks: `MISSING_CLOSING_ROLE`, `DUPLICATE_CLOSING_ROLE`, `DUAL_CLOSING_ROLE`
  (verified live); expected section comes from `expectedSectionForClosingRole`
  (`src/utilities/statementSections.ts:252`).
- `POST /:id/reopen` (central only) is blocked when the successor year already has activity —
  `:620` journal activity, `:631` unrelated opening balances, `:647` opening-balance batch,
  `:656` stock movements, `:666` other collections. Reopen reverses the generated records and
  **preserves independently recognized balances** (`:752`).

**[ENFORCED]**

---

## 12. Company configuration gates

`src/utilities/companyConfiguration.ts`:

- `assertTransactionEnabled` (`:229`) — a transaction type switched off in Settings produces
  `The "<label>" transaction type is turned off for this company. Enable it in Settings → Transaction Types to create or post it.` **[ENFORCED]**
- `assertModuleEnabled` — module switched off blocks the feature.
- `assertPermission` (`:285`) — `super-admin` and `admin` bypass; everyone else resolves effective
  permissions per tenant and, on failure:
  `You do not have permission to <action> <resource> in this company. Ask a Company Administrator to grant it under Settings → Roles & Permissions.` **[ENFORCED]**
- `assertCompanyAccess` (`:312`) — combines module + permission; skips when there is no `req.user` or
  `SEED_LOCAL=true`, which is why seeding works without an actor.
- `companyRolesForUser` (`:245`) reads `user.tenants[].roles[]` for the given tenant.
- Permission model: `permissions.patterns`, `permissions.permissions`, `permissions.roles`,
  `isSuperAdmin`, `isCompanyAdmin` (verified via `GET /api/company-configuration`).

`GET /api/company-configuration` source of truth order: `company` config → `legacy` tenant.configuration
→ `defaults` (verified live: tenant 533 reports `source: "company"`; no `?tenant=` reports
`tenantId: null, source: "defaults"`).

---

## 13. Sync / offline rules

`src/app/api/sync/route.ts`:

- Batch cap 100 (`MAX_BATCH_SIZE`), one DB transaction for the whole batch, rollback ⇒ every applied
  index becomes `Transaction rolled back`.
- Cross-company writes are impossible: `data.tenant` is **forced** to the verified active company on
  create (`:225`), and update/delete of a document owned by another company is refused
  (`:190` `Document <id> belongs to company X but active company is Y. Access denied.`).
- Optimistic concurrency: a server `updatedAt` newer than the client's by more than
  **5,000 ms** is a conflict (`:381–384`) —
  `Conflict: server version is newer. Discard this change to keep the server version.`
- Deletes are idempotent: a missing row returns `already deleted`.
- Sync uses `overrideAccess: true` ⇒ **Payload access control is bypassed but collection hooks still
  run**. Journal balance validation, VAT recomputation, fiscal-year checks and immutability hooks all
  still apply. Sync is not a validation escape hatch.
- Pull: 14 collections filtered by `updatedAt > lastSyncAt` and `tenant`, `limit 500`, `depth 0`.

**[ENFORCED]**

---

## 14. Report-level integrity signals

Endpoints that report (rather than enforce) integrity — useful for the MCP's validation tooling:

| Endpoint | Signal |
|---|---|
| `GET /api/journal-entries/trial-balance` | `balanced: |Σdebit − Σcredit| ≤ 0.001` |
| `GET /api/journal-entries/balance-sheet` | `balanced`, `integrityWarnings[]`, `reconciled` |
| `GET /api/opening-balances/validate` | `balanced`, `difference`, `statusCounts`, `partyReconciliation`, `warnings[]` |
| `GET /api/gl-accounts/balances` | `openingSource`, `openingPostedLinked`, `openingUnpostedAdded`, `openingDraftIgnored`, `openingReversedIgnored`, `warnings[]` |
| `GET /api/gl-accounts/:id/integrity` | `references`, `canDelete`, `deleteReasons` |
| `GET /api/account-mappings/unmapped` | posting accounts with no active mapping |
| `GET /api/closing-batches/readiness` | `ready`, per-entity `checks[]`, `blockers[]` |
| `GET /api/documents/aging` | AR/AP bucketing `0-30/31-60/61-90/90+` |

All of these are read-only and safe for an MCP validation suite.

---

## 15. Known quirks and bugs

### 15.1 Documents schema drift — JV / contra unreachable over REST (BLOCKING)

`buildPostingLines` (`src/collections/Documents/index.ts:600`) consumes `doc.journalLines`,
`doc.fromAccount`, `doc.toAccount`. Those columns still exist in the **stale** generated schema
(`src/payload-generated-schema.ts:2300` `documents_journal_lines`, `:2385` `documents.fromAccount`,
`:2388` `documents.toAccount`) but are **absent** from the Documents `fields` array
(`Documents/index.ts:2707–2935`) and from `src/payload-types.ts`.

Result: `POST /api/documents` with `docType: "journal-voucher"` or `"contra"` silently discards the
lines/accounts and posting cannot build a balanced JE.

**Rule:** create journal vouchers and contra entries via `POST /api/journal-entries` (and
`POST /api/journal-entries/transfers` for inter-company contra). Do not attempt them through
`/api/documents`.

### 15.2 Two gl-accounts handlers are broken

`GET /api/gl-accounts/:id/children` and `GET /api/gl-accounts/:id/ledger` return **HTTP 500**
`Cannot read properties of undefined (reading 'id')` — they read `(req as any).params.id`
instead of Payload 3's `req.routeParams.id` (`src/collections/Accounts/index.ts:712` and `:742`).

**Workaround:** `GET /api/journal-entries/ledger?account=<id>&tenant=&fiscalYear=`.

### 15.3 Opening balance party reconciliation can look wrong by design

`GET /api/opening-balances/validate` reported (live, tenant 533 / FY 1006):
```
partyReconciliation.receivable = {gl: -1500, parties: 1500, difference: -3000}
partyReconciliation.payable    = {gl:  1500, parties: -1500, difference: 3000}
```
`gl` is a **directional** sum (`debit − credit`) while `parties` is a natural-side sum, so the two
differ by a sign convention. Do not report a false "party mismatch bug" from this alone — the
`difference` field compares across conventions. Read `warnings[]` for the authoritative message.

### 15.4 Error-code asymmetry

Payload access denial = **403** with a generic
`{"errors":[{"message":"You are not allowed to perform this action."}]}`.
Custom handler guards = **401** `{"error":"Unauthorized"}` — even for authenticated users lacking a
required global role (e.g. a non-central user calling `POST /opening-balances/post`).
Never treat 401 as proof of a bad session.

### 15.5 Seeded super-admin has no tenant assignment

`resolveUserAccountingEntityId` (`src/utilities/accountingEntity.ts:38`) returns `undefined` for the
seeded super-admin, so entity-scoped endpoints fail closed with `No accounting entity for user`
(verified live on consolidated reports). Always pass `?tenant=`.

### 15.6 Sign convention traps

- Opening balance `amount`: positive = debit, negative = credit (`OpeningBalances/index.ts:1321`).
- `gl-accounts` `balances.openingBalance` is the same directional value.
- Contra sections invert the reported sign (`contra_asset` = credit inside assets).
- `withholding` taxes subtract from `grossTotal`.

### 15.7 Fiscal-years access split

Read: central sees all; illaka users are filtered to `{tenant: {equals: parentEntityId}}`.
Write (create/update/delete) and `/:id/close`: `isCentralUser` only.
A branch accountant can therefore read the calendar but cannot create or close a year.

### 15.8 Document `number` is assigned at post, not at draft

A draft document has `number: null`. Any UI/client that expects numbering at creation is wrong; use
`GET /api/documents/number/next?type=<docType>` for a preview only.

### 15.9 `x-active-company-id` is not a universal tenant header

Only `/api/sync` enforces it. Reports need `?tenant=`; `company-configuration` reads `?tenant=`/`x-tenant`.
Sending only `x-active-company-id` to `GET /api/company-configuration` yields
`tenantId: null, source: "defaults"` (verified live).

### 15.10 Mixed JS/TS in App Router

`src/app/api/tenants/by-slug/[slug]/route.ts` is plain JavaScript; the rest of the new API routes are
TypeScript. Do not assume type safety when reading those files.

---

## 16. Validation checklist for an MCP contract test

Ordered, all read-only except where marked:

1. `GET /api/auth/get-session` → authenticated, `role` present.
2. `GET /api/tenants/by-slug/<slug>` → tenant id + slug agree. *(public)*
3. `GET /api/company-configuration?tenant=<id>` → `tenantId` matches, `source ∈ {company, legacy, defaults}`.
4. `GET /api/gl-accounts/meta` → 16 statement sections present.
5. `GET /api/gl-accounts/tree?tenant=<id>` → non-empty; every account has `type` and `normalBalance`.
6. `GET /api/gl-accounts/balances?tenant=<id>&fiscalYear=<fy>` → `warnings[]` acceptable; opening source sane.
7. `GET /api/fiscal-years?where[tenant][equals]=<id>` → exactly one `active`/`open` year today.
8. `GET /api/journal-entries/trial-balance?tenant=<id>&fiscalYear=<fy>` → `balanced === true`.
9. `GET /api/journal-entries/balance-sheet?tenant=<id>&fiscalYear=<fy>` → `balanced === true`, `reconciled`.
10. `GET /api/opening-balances/validate?tenant=<id>&fiscalYear=<fy>` → `balanced === true`.
11. `GET /api/account-mappings/unmapped?tenant=<id>` → list of unmapped posting accounts (setup gap signal).
12. `GET /api/closing-batches/readiness?tenant=<id>` → `ready`, `blockers[]` explain any false.
13. `GET /api/documents/number/next?type=sales-invoice` → numbering configured. *(no writes)*
14. `GET /api/documents/aging?side=ar&tenant=<id>` → report renders.
15. `POST /api/fiscal-years/:id/close` — **never in a smoke test** (destructive).
    `POST /api/data-ops/reset`, `/cleanup`, `/seed-demo` — **only** behind the MCP's explicit
    destructive-tool switches and `API_MCP_ENV=test`.
