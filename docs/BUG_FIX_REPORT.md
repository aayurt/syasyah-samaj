# Bug Fix Report — Syasyah Samaj Billing

**Date:** 2026-12-26 (rechecked, second pass)
**Source list:** `docs/BUG_LIST.md`
**Tested on:** `https://sysyah.local` — parent company `Syasya Samaj, Yala` (consolidated company view, has 6 member rows and 5 party rows) and `Illaka 8 — Ikhachhen` (SYAS-08).

## What this report says

Not every bug is fully fixed. This report separates:
- **Verified in UI:** seen in the running app with screenshots.
- **Code only:** changed in code and typechecked, but not run in the app.
- **Open:** not finished or not reproducible.

## Checks

- `cd apps/billing && npx tsc --noEmit` → passed.
- Full billing Vitest suite: `1306` tests passed (`138` files). One earlier run had a flaky `FixedAssets` failure; it passed alone and the full rerun passed.
- Server `npx tsc --noEmit -p tsconfig.json` → passed.
- **Not run:** server Vitest tests (Vitest is not installed at repo root). No live payment or receipt was saved or posted. No live company config or member data was changed.

## Status table

| Bug | Status | Verified | Caveat / remaining |
|-----|--------|----------|--------------------|
| BUG-01 | Fixed, UI-verified | One searchable payee picker in simple and detailed cash modes. In the parent company it shows Customers, Members/Donors, Members and Statutory bodies with badges. Search, `+ Add new payee`, `+ One-time / walk-in payee` are present. Picking a member / employee / statutory body links or creates its party row. | The test company has no employees, so the Employees group was empty. No external payee was picked (it would add live data). |
| BUG-02 | Partial (UI verified, posting code only) | Each detailed line has Post to: Expense / CoA ledger or Open bill / invoice settlement. Ledger lines show an Account picker (AR/AP control accounts removed). Bill lines show the party settlement note. Line table Total matches bottom Total (Rs. 3,600.00). | Server posting in `src/collections/Documents/index.ts` now debits/credits ledger lines to the chosen account, posts the rest to AP/AR, and adds tax legs. This was typechecked only, not posted. A per-line bill reference is kept in Description; invoice linking still uses the single header selector. |
| BUG-03 | Fixed, UI-verified | Payment method Cash shows only cash accounts in detailed mode. Duplicate ledgers are removed. | Simple mode has one combined Cash / Bank field with no method field. |
| BUG-04 | Fixed, UI-verified | New Party drawer AR/AP labels follow Type, selects filter to control accounts, global default only when mapped, duplicate name/PAN check. | — |
| BUG-05 | Partial, UI-verified | Table shows Member ID (`MEM-00027`), Contact, Email, Type, Status (active/inactive) last before Actions. Form shows read-only MEMBER ID and FORM NO. | Both form fields show the same auto-generated code. The server has only one series (`memberCode`); there are not two separate setup series. |
| BUG-06 | Fixed, UI-verified | With real member data: Edit from row menu, change Full Name, click Cancel → "Discard unsaved changes?" confirm → back to list, row unchanged. | The confirm box was auto-accepted in the browser test. |
| BUG-07 | Fixed, UI-verified | Photo box has Upload / Change photo button, type/size hint and inline error. | — |
| BUG-08 | Partial, UI-verified | Item line has search placeholder, working search icon, tax-rate auto-fill, Items (n) count, pinned Name and Total, scroll hint and stock badge. | QTY, RATE and TAX still scroll (not pinned). No inline + New inventory item shortcut. |
| BUG-09 | Fixed, UI-verified | Journal has Auto-balance; Contra hides the opposite selected account. | — |
| BUG-10 | Open | Uses the same item line as BUG-08. | QTY, RATE and TAX are not pinned without clipping across sales/purchase documents. |
| BUG-11 | Partial | Account filter, dedupe, ledger vs bill line split are done. | Posting not run-tested. Company typo data still open (BUG-12). |
| BUG-12 | Not reproduced; code path improved | No `PVRIVATE` text in code, git history or local DB. Voucher preview header now uses the Company Profile name. Settings trims and collapses spaces before save. Header text is normalized. | The company record with the typo was not available, so the corrected header was not seen. Correct the typo in Settings → Company Profile if that company shows it. |
| BUG-13 | Partial | Same code as BUG-03/11. | Posting not run-tested. |
| BUG-14 | Fixed, UI-verified | With real member data: row three-dot menu opens fixed to the viewport and is clickable. Clicking Edit opened the member form. | Delete, Pay fee and View receipt were not clicked to avoid changing live data. |
| BUG-15 | Fixed, UI-verified | New Item drawer has searchable Code · Name account pickers, type filters, tax code selects, and hides stock fields for service items. | — |
| BUG-16 | Partial | Feature toggle dependency cascade works on the checkboxes. | Save was not clicked, to avoid changing live company config. |

## New fixes in this pass

- **BUG-01:** Unified payee picker for simple and detailed cash modes. Added active sub-ledger groups: Members (from `/members`) and Employees (from `/employees`), plus statutory bodies (IRD, VAT Office). Picking one links an existing party or creates one, so posting has a real sub-ledger.
- **BUG-02:** Detailed cash lines now store a real ledger `account` when kind is ledger. Server payment/receipt posting uses that account (debit for payment, credit for receipt), settles the remaining amount to AP/AR, and adds tax legs for additive tax. UI validates missing ledger account and missing party for bill lines. Screenshot shows both kinds on one voucher; total is consistent.
- **BUG-05:** Table Member ID now falls back to `memberCode` when `memberId` is empty (real member rows have `memberId` empty). Status column now shows membership status (active/inactive) last before Actions, instead of payment status.
- **BUG-12:** Settings company name is trimmed and spaces collapsed on save. Voucher preview header normalizes the Company Profile name. Still not reproducible: no `PVRIVATE` value exists locally.
- **BUG-06 / BUG-14:** Verified with real member data in the parent company view (`Syasya Samaj, Yala`, 6 members).

## Screenshots

All screenshots have a red banner and red outlines. Files are in `docs/qa/proof/`.

### BUG-01 — Payee dropdown (parent company)
![BUG-01](qa/proof/bug-01-payee-dropdown.png)

### BUG-02 — Payment detailed lines: ledger + open bill
![BUG-02](qa/proof/bug-02-payment-detailed-lines.png)

### BUG-03 — Payment cash account filter
![BUG-03](qa/proof/bug-03-payment-cash-filter.png)

### BUG-04 — New Party drawer AP/AR
![BUG-04](qa/proof/bug-04-parties.png)

### BUG-05 — Members form read-only IDs
![BUG-05 form](qa/proof/bug-05-members-form-fields.png)

### BUG-05 — Members table (Member ID, Contact, Status last)
![BUG-05 table](qa/proof/bug-05-members-table.png)

### BUG-06 — Member edit Cancel with unsaved changes
![BUG-06](qa/proof/bug-06-member-cancel.png)

### BUG-07 — Photo upload
![BUG-07](qa/proof/bug-07-photo-upload.png)

### BUG-08 / BUG-10 — Item line and pinned columns
![BUG-08](qa/proof/bug-08-pinned-columns.png)

### BUG-09 — Journal auto-balance
![BUG-09](qa/proof/bug-09-journal-autobalance.png)

### BUG-12 — no screenshot (typo not reproducible locally)

### BUG-14 — Member row three-dot menu
![BUG-14](qa/proof/bug-14-member-menu.png)

### BUG-15 — New Item drawer
![BUG-15](qa/proof/bug-15-new-item-drawer.png)

### BUG-16 — Feature toggles
![BUG-16](qa/proof/bug-16-feature-toggles.png)
