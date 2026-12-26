# Bug List & Todo — QA Review (from `bug.docx`)

**Source:** `bug.docx` (extracted to `.cloud-attachments/...`) — QA review notes with screenshots.
**Created:** 2026-12-26
**Status:** Open items extracted, mapped to todo checklist below.

Notes:
- The source file mixes **bugs** and **requested improvements**. Both are kept, tagged with type.
- Several rows in the source have only a screenshot and no description. They are listed at the end as **Unclear — needs details**.
- One row states a scope decision: *"Not required as receipt and payment journal will drive the entry"* — recorded as **Decision D-01**, not a bug.

---

## Todo Checklist

### Phase 1 — Transactions: Payment
- [x] **BUG-01** (Bug / Enhance) Payee dropdown: support all standard payee categories and active sub-ledgers (vendors, employees, statutory bodies, members/donors, one-time/walk-in). **Fixed + UI-verified in parent company (Syasya Samaj, Yala):** one searchable picker in simple and detailed cash modes; groups Customers, Members/Donors, Members, Employees, Statutory bodies; badges; + Add new payee; + One-time / walk-in payee. Picking a member/employee/statutory body links or creates its party row. Caveats: the test company has no employees, so the Employees group was empty; no external payee was picked to avoid adding live data.
  - Group options by payee type.
  - Show a short tag (e.g. `[Vendor]`, `[Tax/IRD]`).
  - Add search/filtering.
  - Keep an inline **+ Add new payee** action at top or bottom.
- [~] **BUG-02** (Bug) Payment → **Detailed Line Items mode**: clearly distinguish, per line, whether it posts to an **Expense / Chart of Accounts ledger** (with optional tax/TDS) or settles an **open bill/invoice**. Remove conflicting header-vs-line totals. **UI fixed + verified:** each line has Post to (ledger / open bill) and an Account picker for ledger lines; bill lines show the party settlement note; line table Total matches bottom Total. **Server posting changed in code:** ledger lines debit/credit the chosen account, other lines settle AP/AR, tax legs added. **Not run-tested:** no payment was posted; server tests were not run (Vitest is not installed at repo root). Per-line open bill ref is held in Description; invoice linking still uses the single header Outstanding Invoices selector.
- [x] **BUG-03** (Bug) Payment → Detailed Line Items → Payment method = Cash: **Cash / Bank Account** dropdown is not filtered by payment method (shows bank/finance accounts when "Cash" is selected). Also has duplicate/inconsistent cash ledgers. **Fixed + verified in UI (detailed mode).** Note: simple mode keeps one combined Cash / Bank account field because it has no payment method field.
  - Filter the account list by the selected payment method.
  - Clean up duplicate/inconsistent cash ledgers in master data.
- [~] **BUG-12** (Bug) Header shows company name typo **"PVRIVATE"**. **Not reproduced.** No `PVRIVATE` value exists in code, git history or local DB (checked). Code path improved: voucher preview header now uses the Company Profile name (was hardcoded), Settings trims/collapses spaces on save, and the header text is normalized. **Still open:** the source record with the typo is not available, so the real header text was not seen corrected. Fix the Company Profile name if that company shows the typo.
- [~] **BUG-13** (Bug / Enhance) Cash & Bank forms (Payment, Receipt): **Partly fixed (same code as BUG-03/11; posting not run-tested).**
  - Keep **Cash / Bank Account** strictly filtered by payment method.
  - Separate open-bill settlement from direct ledger lines.

### Phase 2 — Parties (New Party drawer)
- [x] **BUG-04** (Bug) Contradictory label vs. validation on **AP account** in the New Party drawer. Also, non-payable/asset accounts are exposed in AR/AP selectors. **Fixed + verified in UI.**
  - **Label & validation coupling:** Switch the asterisk/label by **Type**:
    - Vendor → **AP account \*** required
    - Customer → **AR account \*** required
    - Customer & Vendor → both required
  - Show **Default (global AP)** only when a valid global AP mapping exists in **Account Mappings** (`/app/account-mappings`).
  - **Restrict CoA dropdowns by account class:** AR account → receivable control accounts only; AP account → payable control accounts only (prevents cash/bank/fixed-asset misbinding).
  - **Normalize casing & duplicate check:** trim/casing normalization (example: `jAYAN`). Warn on duplicate party name (e.g. against existing `Jayan Shrestha`) or matching PAN/Tax ID.

### Phase 3 — Members
- [~] **BUG-05** (Bug / Enhance) Members table and Application Form schema alignment: **Partly fixed + UI-verified with real member data.** Table shows Member ID (falls back to `memberCode`), Contact, Email, Type (membership tier) and Status (membership status) last before Actions. Form shows read-only MEMBER ID and FORM NO. **Gap:** both show the same auto-generated value (`MEM-00027`) because the server generates only `memberCode`; they are not two separate number series from setup.
  - Table and Application Form share one schema.
  - **MEMBER ID** and **FORM NO** auto-generated from setup, visible and read-only in the form.
  - Capture essential contact details (e.g. phone/mobile) in the form and show them in the table.
  - Map **TYPE** (membership tier from **Membership Types**, `/app/membership-types`) in both form and table.
  - **STATUS** sits as the last column (or right before ACTIONS if row actions stay in a separate column).
- [x] **BUG-06** (Enhance) Editing an existing member: **Fixed + UI-verified with real member data.** Opened Edit from the row menu, changed Full Name, clicked Cancel: `Discard unsaved changes?` confirm appeared, returned to the member list, and the row stayed unchanged. (The confirm box was auto-accepted in the browser test.)
  - Add a clear **Cancel** action that discards unsaved edits.
  - Ask for confirmation if the form has unsaved edits (dirty).
  - Return to the member list or a clean view.
  - Separate "start a fresh record" from "cancel an edit".
- [x] **BUG-07** (Bug) Member Application Form photo upload box: **Fixed + verified in UI.**
  - Add a clear upload trigger (button/label).
  - Show file-type and size feedback.
  - Add error handling for failed/rejected uploads.

### Phase 4 — Sales Invoice line items
- [~] **BUG-08** (Bug / Enhance) Invoice item line: **Partly fixed + UI-verified.** Done: placeholder, enabled search icon, tax-rate auto-fill, Items (n) valid-line count, pinned Name and Total columns, scroll hint, stock badge. **Not done:** QTY, RATE and TAX columns still scroll (not pinned), and there is no inline + New inventory item shortcut on the line.
  - No clear item picker/placeholder.
  - Inputs clipped/unreadable in the viewport.
  - Not connected to **Inventory** master items.
  - **Connect to Inventory** (`/app/inventory`):
    - Bind **NAME** to an Inventory item picker with SKU/item code, UOM, current stock badge, and inline **+ New inventory item** shortcut.
    - Auto-fill **ACCOUNT**, **SUB-ACCOUNT**, default **RATE**, **TAX CODE / TAX RATE (%)** from the item master. Allow authorized overrides.
  - **Layout & placeholders:**
    - Replace bare `Enter Item name` with a clear combobox/search input and placeholder.
    - Fix horizontal scroll/pinning so **QTY**, **RATE**, **TAX RATE (%)**, **TOTAL** stay visible, or add clear column headers and scroll cues.
  - **Summary & validation counters:**
    - Make **Items (n)** count valid non-empty lines.
    - Align it with the bottom **Required** checklist (Party, Date, Items) and **Save & post** gating.
    - Add boundary/overflow checks for extreme `QTY × RATE` (example: `1111122116 × 111` gives `Rs. 12,334,543,765.00`).
    - Verify Nepali words formatting.

### Phase 5 — Vouchers & entry screens
- [x] **BUG-09** (Enhance) **Accounting (Journal Entry, Contra):** **Fixed + verified in UI (Auto-balance, from≠to).** (Petty Cash removed — see D-02)
  - Swap line items for searchable **Debit / Credit** rows.
  - Add a live **Dr = Cr** balance check and an **Auto-balance** action.
  - Restrict **Contra** to cash/bank source-to-destination pairs.
- [ ] **BUG-10** (Enhance) **Sales & Purchases (Quote, Sales/Purchase Order, Invoice, Credit/Debit Note, GRN, Challan):**
  - Bind rows to **Inventory** items (SKU, UOM, stock badge, default rate).
  - Keep **QTY**, **RATE**, **TAX**, **TOTAL** pinned without clipping.
- [~] **BUG-11** (See also BUG-12, BUG-13) **Cash & Bank (Payment, Receipt):** **Partly fixed.** Account filter, dedupe and separate ledger vs open-bill lines are done in UI and code. **Not verified:** posting a mixed payment/receipt; **not fixed:** company-name typo data (see BUG-12).
  - Strict payment-method filtering for **Cash / Bank Account**.
  - Separate open-bill settlement from direct ledger lines.
  - Fix the **PVRIVATE** company-name typo.

### Phase 6 — Row actions
- [x] **BUG-14** (Bug) **Three-dot menu is not clickable** and the row cannot be edited. **Fixed + UI-verified with real member data.** Menu opens fixed to the viewport with View / Edit / Delete / View receipt / Pay fee; clicked Edit and the member opened in the form. Delete, Pay fee and View receipt were not clicked (to avoid changing live data).

### Phase 7 — New Item drawer (Inventory)
- [x] **BUG-15** (Enhance) New Item drawer improvements: **Fixed + verified in UI.**
  - **Searchable CoA & Tax comboboxes:** replace raw ID placeholders (`GL account id`, `Tax type id`) with searchable **Code · Name** selectors and type badges for **Sales account**, **Purchase account**, **Sales tax code**, **Purchase tax code**.
  - **Type-aware account filtering:** **Sales account** prioritizes Revenue/Income ledgers; **Purchase account** filters to Inventory/Asset or Expense ledgers based on item type.
  - **Conditional inventory fields:** hide or disable stock-only fields (Opening stock, Reorder level, UOM stock tracking) when a non-inventory/service item is selected.
  - **Pricing & controls:** group **Sale price**, **Purchase price**, unit/SKU metadata, and **Save / Cancel** actions cleanly at the bottom of the drawer.

### Phase 8 — Settings
- [~] **BUG-16** (Bug) Settings → **Feature Toggles**: saving module configuration fails with dependency/validation errors when enabling or disabling modules. **Partly verified:** dependency cascade works in UI; Save button was not clicked (to avoid changing live company config), so a real save was not seen.
  - **Screen:** Settings → Feature Toggles (module configuration).
  - **Expected:** A module enable/disable setting saves correctly. Dependent modules are handled, and the change is saved.
  - **Actual:** Saving fails with dependency/validation errors when enabling or disabling modules.
  - **Fix:** Show clear dependency messages, auto-select required modules or block with a clear reason, and let valid changes save.

---

## Resolved rows from `bug.docx` screenshots

Rows in `bug.docx` that had a screenshot but no text. Details confirmed by the reporter on 2026-12-26.

| Source row | Screen | Expected | Actual | Mapped to |
|------------|--------|----------|--------|-----------|
| 10 | New Transaction → Petty Cash | Payment and Receipt journals drive the accounting entries; a separate Petty Cash entry is not needed. | A separate Petty Cash entry exists, but it is not needed. | Decision **D-02** (out of scope) |
| 11 | — | — | — | Skipped — empty row in source |
| 12 | Sales & Purchase transactions (item rows) | Item rows bind to Inventory master items. QTY, RATE, TAX, TOTAL stay visible and readable. | Item rows are not integrated with Inventory. Key columns (QTY, RATE, TAX, TOTAL) are clipped or hard to read. | Covered by **BUG-08** and **BUG-10** |
| 13 | Settings → Feature Toggles | Module enable/disable settings save correctly, with dependency rules respected. | Saving module configuration fails with dependency/validation errors when enabling or disabling modules. | **BUG-16** |
| 15 | — | — | — | Skipped — empty row in source |

## Decisions
- **D-01:** One item is marked *"Not required as receipt and payment journal will drive the entry."* — out of scope / not required.
- **D-02:** **Petty Cash** entry is not needed. Payment and Receipt journals should drive the accounting entries. Remove Petty Cash from the Accounting scope.

---

## Recheck & Fix Progress (2026-12-26, second pass)

Legend: **[x]** done and verified in UI; **[~]** done in code / partly verified (caveat written); **[ ]** open.

Checks run this pass:
- `cd apps/billing && npx tsc --noEmit` → passed.
- Full billing Vitest suite: `1306` tests passed (`138` files). One earlier run had a flaky `FixedAssets` failure; it passed alone and the full rerun passed.
- `npx tsc --noEmit -p tsconfig.json` (server) → passed.
- **Not run:** server posting tests (Vitest is not installed at repo root). No live payment/receipt was saved or posted, so server posting changes are typechecked only.
- UI verification used the parent company (`All Syasya Samaj, Yala data`) because it has 6 member rows and 5 party rows.

| Bug | Status | Verified | Caveat / remaining | Proof |
|-----|--------|----------|--------------------|-------|
| BUG-01 | [x] | UI: grouped payee dropdown in parent company (Customers, Members/Donors, Members, Statutory bodies), search, add/walk-in actions; same picker in simple and detailed mode | Employees group empty (no employee rows); did not pick an external payee (would create party data) | `qa/proof/bug-01-payee-dropdown.png` |
| BUG-02 | [~] | UI: Post to (ledger / open bill), ledger Account picker, bill note, total matches | Server posting changed in `src/collections/Documents/index.ts`; not run-tested; per-line bill ref is in Description, invoice link stays header-level | `qa/proof/bug-02-payment-detailed-lines.png` |
| BUG-03 | [x] | UI: detailed Cash/Bank follows Payment method; duplicates removed | Simple mode has one combined Cash/Bank field | `qa/proof/bug-03-payment-cash-filter.png` |
| BUG-04 | [x] | UI: party drawer AR/AP labels, class filter, duplicate check | — | `qa/proof/bug-04-parties.png` |
| BUG-05 | [~] | UI: table Member ID `MEM-00027`, Contact, Type, Status last before Actions; form read-only Member ID / Form No | Both fields show the same auto code; no separate setup series for each | `qa/proof/bug-05-members-form-fields.png`, `qa/proof/bug-05-members-table.png` |
| BUG-06 | [x] | UI: Edit from row menu → change Full Name → Cancel → confirm shown → returned to list, row unchanged | Confirm auto-accepted in test | `qa/proof/bug-06-member-cancel.png` |
| BUG-07 | [x] | UI: visible upload button, type/size hint and inline error | — | `qa/proof/bug-07-photo-upload.png` |
| BUG-08 | [~] | UI: placeholder, search icon, tax rate, Items (n), pinned Name/Total, stock badge | QTY/RATE/TAX still scroll; no inline + New inventory item shortcut | `qa/proof/bug-08-pinned-columns.png` |
| BUG-09 | [x] | UI: Auto-balance; Contra hides opposite account | — | `qa/proof/bug-09-journal-autobalance.png` |
| BUG-10 | [ ] | Not finished (shares screen with BUG-08) | QTY/RATE/TAX not pinned across sales/purchase docs | `qa/proof/bug-08-pinned-columns.png` |
| BUG-11 | [~] | UI: account filter, dedupe, ledger vs bill line split | Posting not run-tested; typo data open (BUG-12) | `qa/proof/bug-03-payment-cash-filter.png` |
| BUG-12 | [~] | Code: header uses Company Profile name; Settings trims/collapses spaces | **Not reproduced:** no `PVRIVATE` in code, git history or local DB; actual typo record unavailable | — |
| BUG-13 | [~] | Same code as BUG-03/11 | Posting not run-tested | `qa/proof/bug-03-payment-cash-filter.png` |
| BUG-14 | [x] | UI: row menu fixed and clickable; Edit opened member form | Delete / Pay fee / View receipt not clicked (live data) | `qa/proof/bug-14-member-menu.png` |
| BUG-15 | [x] | UI: searchable account/tax selects, type filters, stock fields hidden for service items | — | `qa/proof/bug-15-new-item-drawer.png` |
| BUG-16 | [~] | UI: dependency cascade works on checkboxes | Save not clicked (live config) | `qa/proof/bug-16-feature-toggles.png` |

Full write-up with screenshots: `docs/BUG_FIX_REPORT.md`.

---

## Screen & Code Map (graphify)

Mapped on 2026-12-26. Graph updated first with `graphify update .` (11,659 nodes, 22,681 edges).
The graph points to the page components below; line numbers are from the current code.

| Bug | Screen(s) | Code files (lines) | Notes |
|-----|-----------|--------------------|-------|
| BUG-01 Payee dropdown | Transaction → Payment → Party picker (searchable dropdown) | `apps/billing/src/pages/VoucherForm.tsx` L650 (parties list), L1020-1033 (`filteredParties`), L1586-1640 (dropdown UI: type label, `+ Add new party`); `apps/billing/src/pages/Parties.tsx` L22 (`TYPES = customer / vendor / both`) | Dropdown shows only party name, phone, locality. It shows raw `p.type` with no badges. Party types have no employee / member / statutory / walk-in categories. |
| BUG-02 Payment detailed lines vs open bills | Transaction → Payment → Detailed Line Items mode | `apps/billing/src/pages/VoucherForm.tsx` L847-858 (`cashDetailed` state), L2093-2108 (`OutstandingInvoices`), L2109-2180 (simple strip), L2190-2252 (detailed table: Description / Amount only), L2254-2303 (payment method, tax, total), L1090-1100 (`grandTotal`) | The detailed table rows have no type (expense ledger vs open bill). Its total is `lineTotals` (L2246), while the bottom bar uses `grandTotal` (which adds VAT / discount / TDS). That causes the conflicting totals. |
| BUG-03 Cash account not filtered | Payment / Receipt → Simple mode and Detailed Line Items mode | `apps/billing/src/pages/VoucherForm.tsx` L1018-1019 (`bankAccounts`, `cashBankAccounts = class 'cash' \|\| 'bank'`), L2155-2166 and L2259-2270 (Cash / Bank select renders `cashBankAccounts`), L2254-2258 (Payment Method select) | The account select always lists both cash and bank accounts. The payment method select does not filter it. Changing the account also overwrites `paymentMethod` (L2159-2162, L2261-2264). Duplicate cash ledgers come from the `gl-accounts` data (`useCachedList('gl-accounts')`, L651). |
| BUG-04 New Party drawer AP/AR | Parties → New party / Edit Party drawer | `apps/billing/src/pages/Parties.tsx` L22-27 (type list/labels), L63-73 (account load: only `type in [asset, liability]`), L114-135 (`validateForm`: AR required for customer, AP required for vendor, both for both), L395-440 (AR/AP selects, both labelled "optional", "Default (global AR/AP)" always shown), L140-175 (`save`, no duplicate-name check) | Account list is filtered only by asset/liability type, so cash, bank and fixed-asset accounts show in AR/AP selects. The label says "(optional)" but validation makes it required. There is no trim/case normalization and no duplicate-name or PAN check. Backend: `src/collections/Parties/index.ts`. |
| BUG-05 Members schema alignment | Members → Application Form and Members table | `apps/billing/src/pages/Members.tsx` L78-124 (`blankForm` / `toFormState`), L588-1115 (`ApplicationForm`), L1117+ (page), L1404-1414 (table columns: Name, Member ID, Email, Type, Status, Renewal, Updated, Actions), L1416-1445 (row cells, contact shown under Name); `apps/billing/src/lib/memberFormLabels.ts`; `apps/billing/src/lib/memberValidation.ts`; `apps/billing/src/components/MemberViewModal.tsx`; backend `src/collections/Members/index.ts` | The form has phone (`phoneNumber`, L946) and mobile fields and a membership type picker (L1040-1050). It does not show MEMBER ID or FORM NO (no such form fields in Members.tsx). Table shows Member ID but not the contact as a column; STATUS is before Renewal / Updated / Actions. |
| BUG-06 Member edit Cancel | Members → Application Form (edit mode) | `apps/billing/src/pages/Members.tsx` L665-671 (`startNew`), L806-830 (edit picker, "New" button), L1060-1105 (Update member, Print form, Print blank form, "Start new") | There is no Cancel action. `startNew` clears the form at once, with no confirmation. It also serves as the only way to leave edit mode. |
| BUG-07 Photo upload | Members → Application Form → top-right photo box | `apps/billing/src/pages/Members.tsx` L262-344 (`PhotoUpload`: clickable dashed frame, hidden `<input type="file" accept="image/*">`, upload to `/api/media`, toast on error), L787-791 (used in form header) | No visible upload button. No file-type or size check or hint. Errors only show a toast. |
| BUG-08 Sales Invoice lines / item picker | Transaction → Sales Invoice (also Purchase, Credit/Debit Note, GRN, Challan) → Item Lines table | `apps/billing/src/pages/VoucherForm.tsx` L96-105 (`INVENTORY_TYPES`, `isItemDocType`), L1685-1748 (table header: `overflow-x-auto` plus min-w columns, rows via `TransactionLine`), L1130 (Items checklist = boolean `some`), L2353 / L2437 / L2459 (Required checklist and Save & post gating), L962; `apps/billing/src/components/TransactionLine.tsx` L126-150 (auto-fill account / rate / unit / tax on item pick), L225-320 (item text input, placeholder `Enter item`, disabled search icon, dropdown with code + name only, `+ Add Item`), L340-350 (type / account chips), L480-680 (inline Add Item modal); `apps/billing/src/lib/transactionCalc.ts` (`calcLine`), `apps/billing/src/lib/nepaliNumbers.ts` | Items ARE wired to the Inventory collection (VoucherForm L652 `useCachedList('items')`). Gaps: the search icon is disabled, placeholder is `Enter item`, the picker shows no UOM or stock badge, tax rate is cleared after auto-fill (L141), and `Save & post` uses max-width columns with `overflow-x-auto`. |
| BUG-09 Journal / Contra | Transaction → Journal Entry and Contra | `apps/billing/src/pages/VoucherForm.tsx` L1992-2067 (Journal Lines: Account select, Debit, Credit, Memo, Dr/Cr totals and balanced/diff label, no Auto-balance button), L1060-1066 (`jTotals`, `journalBalanced`), L2459 (post block when not balanced), L2069-2092 (Contra: From / To account selects use `cashBankAccounts`, plus Amount) | Journal rows are a fixed Account + Debit + Credit grid (not line items). There is no auto-balance action. Contra selects already use `cashBankAccounts` (cash or bank), but from == to is not blocked in the UI. |
| BUG-10 Sales & Purchase rows | Sales / Purchase documents (Quote, Order, Invoice, Credit/Debit Note, GRN, Challan) | Same as BUG-08: `apps/billing/src/pages/VoucherForm.tsx` L96-97, L1685-1748; `apps/billing/src/components/TransactionLine.tsx` (whole file) | Same item-line component and layout for all `INVENTORY_TYPES`. QTY / RATE / TAX / TOTAL are right-side columns inside the horizontal scroll area. |
| BUG-11 Cash & Bank forms | Transaction → Payment and Receipt | Same as BUG-03 and BUG-12: `apps/billing/src/pages/VoucherForm.tsx` L1018-1019, L2093-2303 | Open-bill settlement is a separate `OutstandingInvoices` block (L2093-2108). In detailed mode, the line table has no settlement type. |
| BUG-12 "PVRIVATE" typo | Header company name / printed voucher header | No code match for `PVRIVATE`. Source is data: company name from `/globals/billing-settings` saved in `apps/billing/src/pages/Settings.tsx` L1711 and L3841 (Settings → Company Profile), and tenant `name` (Settings.tsx L1722-1791). Shown in `apps/billing/src/pages/VoucherForm.tsx` L1430-1434 ("Posting into: {activeTenant.name}"), `apps/billing/src/components/CompanySwitcher.tsx` L107 / L117, `apps/billing/src/pages/Vouchers.tsx` L300-316, L1690, L2313 → `apps/billing/src/components/PrintVoucher.tsx` (`orgName` prop), and `Vouchers.tsx` L1742 (hardcoded `t('sidebar.orgName', ...)`) | Fix the value in Settings → Company Profile and/or the tenant record. Check which of the two headers in the screenshot shows it before editing code. |
| BUG-13 Cash & Bank (Payment, Receipt) | Transaction → Payment and Receipt | Same code as BUG-03, BUG-11, BUG-12: `apps/billing/src/pages/VoucherForm.tsx` L1018-1019, L2093-2303 | Duplicate scope of BUG-11. Keep one row and close the duplicate. |
| BUG-14 Three-dot menu unclickable | Members table row actions (most likely) or Vouchers table row actions | `apps/billing/src/pages/Members.tsx` L1476-1535 (custom ⋮ menu inside a table inside `<div className="overflow-x-auto">` at L1403; menu is `absolute` with a `fixed inset-0` backdrop); `apps/billing/src/components/ActionMenu.tsx` (shared ⋮ menu used by `apps/billing/src/pages/Vouchers.tsx`) | The Members menu is rendered inside the horizontal scroll container, so it can be clipped and the backdrop can block clicks. Confirm the screen in the screenshot, then fix there. |
| BUG-15 New Item drawer | Items → New Item / Edit Item drawer | `apps/billing/src/pages/Items.tsx` L315-475 (drawer form): L350-360 item type select, L366-379 Sales account = number input with placeholder "GL account id", L380-391 Purchase account = number input, L392-405 Sales tax code = number input "Tax type id", L406-416 Purchase tax code = number input, L417-433 Opening stock, L434-448 Reorder level, L161-190 `save`; `apps/billing/src/components/TransactionLine.tsx` L480-680 (separate Add Item modal that already uses `AccountSelect`) | No CoA or tax combobox, no `Code · Name` labels, no account-type filtering, and stock fields are always shown for non-inventory items. Uses raw numeric IDs. |
| BUG-16 Feature Toggles save fails | Settings → Features & Modules | `apps/billing/src/pages/Settings.tsx` L1093-1123 (`moduleDraft`, `moduleDirty`), L1133-1151 (`saveModules` calls `withModuleEnabled` then `companyConfiguration.saveConfiguration({ modules, transactions, preset: 'custom' })`), L2690-2760 (checkbox list, Save button, module availability text); `src/lib/capabilities.ts` (`MODULES`, `withModuleEnabled`), `apps/billing/src/lib/companyConfiguration.tsx` (`saveConfiguration`); `src/utilities/companyConfiguration.ts` (server side) | Error text comes from `saveConfiguration` or the server response and is shown as a toast. Check the module dependency rules in `src/lib/capabilities.ts` and the server validation in `src/utilities/companyConfiguration.ts`. |

### Graphify note
- `graphify explain VoucherForm` → `apps/billing/src/pages/VoucherForm.tsx` L608 (main component), community 31.
- `graphify explain Members` → `apps/billing/src/pages/Members.tsx` L1117 (page), community 31.
- `graphify explain Items` → `apps/billing/src/pages/Items.tsx` L39, community 31.
- `graphify explain AccountMappings` → `apps/billing/src/pages/AccountMappings.tsx` L96.
- `graphify query` was also run for the payment / payee / bill settlement areas. Its results were noisy, so the exact files above were confirmed with direct code search.

---

## Summary
- **Bugs / Enhancements tracked:** 16 (BUG-01 to BUG-16)
- **Decisions:** 2 (D-01, D-02)
- **Unclear items:** 0 — all 5 rows resolved (2 skipped as empty)
- **Open / partial after recheck:** BUG-02, BUG-05, BUG-08, BUG-10, BUG-11, BUG-12, BUG-13, BUG-16 need the caveats above. BUG-10 is still open.
