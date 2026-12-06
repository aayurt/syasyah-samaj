# Route reachability

Crawled from the dashboard to depth 4 on https://sysyah.local (56 screens visited).

- declared routes: **71**
- reachable by clicking: **34**
- not reachable: 37 — of which **30 are real screens**, 3 are sections inside a reachable page, 4 redirect by design

## Screens with no navigation path

These are declared `<Route>`s that render correctly when reached by URL — the route sweep proves
that — but no link or button led the crawler to them.

> **Read this as an upper bound.** The reports hub groups its cards behind category tabs that are
> plain `<button>`s, and a click on them is intercepted by an overlay in the headless run. Cards
> behind an unclicked tab therefore look unreachable. Spot-checking showed `/reports/sales`,
> `/reports/receivables` and `/reports/vat-register` all exist in `ReportsHub.tsx`, so those are
> reachable by a real user and are **not** defects. Treat the list as "worth a manual check", not
> as a bug list.

- `/journal`
- `/payroll`
- `/payroll/batch`
- `/payroll/employees`
- `/payroll/groups`
- `/payroll/registers`
- `/payroll/reports`
- `/payroll/settings`
- `/reports/bank-statement`
- `/reports/cash-flow`
- `/reports/expense-category`
- `/reports/general-ledger`
- `/reports/income-category`
- `/reports/inventory-valuation`
- `/reports/low-stock`
- `/reports/party-statement`
- `/reports/payables`
- `/reports/purchase`
- `/reports/receivables`
- `/reports/sales`
- `/reports/stock-quantity`
- `/reports/tax-purchase`
- `/reports/tax-reconciliation`
- `/reports/tax-sales`
- `/reports/tax-summary`
- `/reports/taxable-purchases-supplier`
- `/reports/taxable-sales-customer`
- `/reports/transaction-health`
- `/reports/vat-register`
- `/setup`

## Sections inside a reachable page (not defects)

`routes.json` lists each section of a parameterised route as if it were its own screen.

- `/settings/:section` — /settings › :section
- `/vouchers/edit/:id` — /vouchers/edit › :id
- `/vouchers/new/:docType?` — /vouchers/new › :docType?

## Redirects (by design)

- `/accounts/groups` → `/accounts`
- `/accounts/mappings` → `/accounts`
- `/accounts/templates` → `/accounts`
- `/transaction-entry` → `/vouchers/new/journal-voucher`

## Reachable, and how deep

| Route | Depth | First seen from |
|---|---|---|
| `/` | 0 | start |
| `/account-mappings` | 1 | `/` |
| `/accounts` | 1 | `/` |
| `/activity` | 1 | `/` |
| `/aging` | 1 | `/` |
| `/ai` | 1 | `/` |
| `/audit` | 1 | `/` |
| `/bank-reconciliation` | 1 | `/` |
| `/data-management` | 1 | `/` |
| `/daybooks` | 1 | `/` |
| `/expense-claims` | 1 | `/` |
| `/fixed-assets` | 1 | `/` |
| `/inventory` | 1 | `/` |
| `/members` | 1 | `/` |
| `/membership-types` | 1 | `/` |
| `/opening-balances` | 1 | `/` |
| `/parties` | 1 | `/` |
| `/posting` | 1 | `/` |
| `/recurring-billing` | 1 | `/` |
| `/reports` | 1 | `/` |
| `/reports/balance-sheet` | 1 | `/` |
| `/reports/cash-statement` | 1 | `/` |
| `/reports/consolidated-balance-sheet` | 1 | `/` |
| `/reports/consolidated-profit-loss` | 1 | `/` |
| `/reports/consolidated-trial-balance` | 1 | `/` |
| `/reports/depreciation-schedule` | 1 | `/` |
| `/reports/donation-summary` | 1 | `/` |
| `/reports/fixed-asset-summary` | 1 | `/` |
| `/reports/membership-fee-collection` | 1 | `/` |
| `/reports/pnl` | 1 | `/` |
| `/settings` | 1 | `/` |
| `/transfers` | 1 | `/` |
| `/trial-balance` | 1 | `/` |
| `/vouchers` | 1 | `/` |

## Visited but not in `routes.json`

- `/vouchers/new/journal-voucher`
- `/vouchers/new/receipt`
- `/vouchers/new/payment`
- `/vouchers/new/journal`
- `/vouchers/new`
- `/settings/company`
- `/settings/features`
- `/settings/transactions`
- `/settings/accounting`
- `/settings/fiscal`
- `/settings/calendar`
- `/settings/tax`
- `/settings/inventory`
- `/settings/fixed-assets`
- `/settings/users`
- `/settings/roles`
- `/settings/approvals`
- `/settings/default-accounts`
- `/settings/coa`
- `/settings/sequences`
- `/settings/language`
- `/settings/account`
