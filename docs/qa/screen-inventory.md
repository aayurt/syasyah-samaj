# Application screen inventory

Generated from `apps/billing/src/App.tsx` by `tools/ui-qa/scripts/build-inventory.mjs`.
Routes declared: **74** · sidebar nav entries: **43** · settings sub-sections: **17** · live-audited: **68**

Live status comes from an authenticated Playwright MCP run against `https://sysyah.local` (`scripts/audit-routes.mjs`). "not audited" means exactly that — nothing has been assumed.

| Route | Component | Nav label | Gating | Live status |
|---|---|---|---|---|
| **Overview** | | | | |
| `/` | Dashboard | Dashboard | — | redirect → `/app` (by design) |
| **Onboarding** | | | | |
| `/setup` | SetupWizard | — | — | ok · "Setup Wizard" |
| **Transactions** | | | | |
| `/bank-reconciliation` | BankReconciliation | Bank Management | feature: bankReconciliationEnabled | redirect → `/app` (by design) |
| `/daybooks` | Daybooks | Daybook | — | ok · "Daybooks" |
| `/expense-claims` | ExpenseClaims | Expenses | feature: expenses | ok · "Expense Claims" |
| `/journal` | Journal | — | — | ok · "Journal" |
| `/recurring-billing` | RecurringBilling | Billing | — | ok · "Recurring Billing" |
| `/transfers` | Transfers | Transfers | — | ok · "Transfers" |
| `/vouchers` | Vouchers | — | — | ok · "Transactions" |
| `/vouchers` | Vouchers | — | — | ok · "Transactions" |
| `/vouchers/edit/:id` | VoucherForm | — | parameterised | not audited |
| `/vouchers/new/:docType?` | VoucherForm | — | parameterised | not audited |
| **Masters** | | | | |
| `/account-mappings` | AccountMappings | Account Mappings | — | ok · "Account Mappings" |
| `/accounts` | React | Chart of Accounts | feature: coaUnifiedUi | ok · "Chart of Accounts" · 1 net fail |
| `/accounts/groups` | React | — | — | redirect → `/accounts` (by design) |
| `/accounts/mappings` | React | — | — | redirect → `/accounts` (by design) |
| `/accounts/templates` | React | — | — | redirect → `/accounts` (by design) |
| `/membership-types` | MembershipTypes | Membership Types | feature: membership | ok · "Membership Types" |
| `/opening-balances` | SetupOpeningBalances | Opening Balances | — | ok · "Opening Balances" |
| **Operations** | | | | |
| `/fixed-assets` | FixedAssets | Fixed Assets | feature: fixedAssets | ok · "Fixed Assets" |
| `/inventory` | Items | Inventory | feature: inventory | ok · "Inventory" |
| `/members` | Members | Members | feature: membership | ok · "Members" |
| `/parties` | Parties | Parties | — | ok · "Parties" |
| **Reports** | | | | |
| `/aging` | Aging | — | — | ok · "AR Aging — Accounts Receivable" |
| `/reports` | ReportsHub | Reports | — | ok · "Browse Various Reports" |
| `/reports/balance-sheet` | BalanceSheet | Balance Sheet | — | ok · "Balance Sheet" |
| `/reports/bank-statement` | BankStatement | — | — | ok · "Bank Statement" |
| `/reports/cash-flow` | CashFlowStatement | — | — | ok · "Cash Flow Statement" |
| `/reports/cash-statement` | CashStatement | — | — | ok · "Cash Statement" |
| `/reports/consolidated-balance-sheet` | ConsolidatedBalanceSheet | Consolidated Balance Sheet | central only | FAIL · "Consolidated Balance Sheet" · 3 console err · 3 net fail |
| `/reports/consolidated-profit-loss` | ConsolidatedProfitLoss | Consolidated Profit & Loss | central only | FAIL · "Consolidated Profit & Loss" · 3 console err · 3 net fail |
| `/reports/consolidated-trial-balance` | ConsolidatedTrialBalance | Consolidated Trial Balance | central only | FAIL · "Consolidated Trial Balance" · 3 console err · 3 net fail |
| `/reports/depreciation-schedule` | DepreciationSchedule | Depreciation Schedule | feature: fixedAssets | ok · "Depreciation Schedule" |
| `/reports/donation-summary` | DonationSummary | Donation Summary | feature: donations | ok · "Donation Summary" |
| `/reports/expense-category` | ExpenseCategory | — | — | ok · "Expense Category" |
| `/reports/fixed-asset-summary` | FixedAssetSummary | Fixed Asset Summary | feature: fixedAssets | ok · "Fixed Asset Summary" |
| `/reports/general-ledger` | GeneralLedger | — | — | ok · "General Ledger" |
| `/reports/income-category` | IncomeCategory | — | — | ok · "Income Category" |
| `/reports/inventory-valuation` | InventoryValuation | — | — | ok · "Inventory Valuation" |
| `/reports/low-stock` | LowStockSummary | — | — | ok · "Low Stock Summary" |
| `/reports/membership-fee-collection` | MembershipFeeCollection | Membership Fee Collection | feature: membership | ok · "Membership Fee Collection" |
| `/reports/party-statement` | PartyStatement | — | — | ok · "Party Statement" |
| `/reports/payables` | Payables | — | — | ok · "Payables" |
| `/reports/pnl` | ProfitLoss | Profit & Loss | — | ok · "Profit & Loss" |
| `/reports/purchase` | PurchaseReport | — | — | ok · "Purchase Report" |
| `/reports/receivables` | Receivables | — | — | ok · "Receivables" |
| `/reports/sales` | SalesReport | — | — | ok · "Sales Report" |
| `/reports/stock-quantity` | StockQuantity | — | — | ok · "Stock Quantity" |
| `/reports/tax-purchase` | TaxPurchase | — | — | ok · "Tax Purchase" |
| `/reports/tax-reconciliation` | TaxReconciliation | — | — | ok · "Tax Reconciliation" |
| `/reports/tax-sales` | TaxSales | — | — | ok · "Tax Sales" |
| `/reports/tax-summary` | TaxSummary | — | — | ok · "Tax Summary" |
| `/reports/taxable-purchases-supplier` | TaxablePurchasesPerSupplier | — | — | ok · "Taxable Purchases per Supplier" |
| `/reports/taxable-sales-customer` | TaxableSalesPerCustomer | — | — | ok · "Taxable Sales per Customer" |
| `/reports/transaction-health` | TransactionHealth | — | — | ok · "Transaction Health" |
| `/reports/vat-register` | VatRegister | — | — | ok · "VAT Register" |
| `/trial-balance` | TrialBalance | Trial Balance | — | ok · "Trial Balance" |
| **Payroll** | | | | |
| `/payroll` | Payroll | Payroll Runs | — | ok · "Payroll" |
| `/payroll/batch` | PayrollBatch | Payroll Batch | — | ok · "Payroll Batch" |
| `/payroll/employees` | Payroll | Employees | — | ok · "Payroll" |
| `/payroll/groups` | PayrollGroups | Payroll Groups | — | ok · "Payroll Groups" |
| `/payroll/registers` | PayrollRegisters | Statutory Registers | — | ok · "Statutory Registers" |
| `/payroll/reports` | PayrollReports | Payroll Reports | — | ok · "Payroll Reports" |
| `/payroll/settings` | PayrollSettings | Payroll Settings | — | ok · "Payroll Settings" |
| `/payroll/settings` | PayrollSettingsPage | Payroll Settings | — | ok · "Payroll Settings" |
| **Admin** | | | | |
| `/activity` | RecentActivity | Recent Activity | — | ok · "Recent Activity" |
| `/ai` | AIPage | AI Import | — | ok · "Chart of Accounts" |
| `/audit` | AuditLog | Audit Log | — | ok · "Audit Log" |
| `/data-management` | DataManagement | Data Management | — | ok |
| `/posting` | Posting | Posting | — | ok · "Posting" |
| **Settings** | | | | |
| `/settings` | Settings | Settings | — | ok · "Settings" |
| `/settings/:section` | Settings | — | parameterised | not audited |
| **Other** | | | | |
| `*` | — | — | — | not audited |
| `/transaction-entry` | — | — | — | redirect → `/vouchers/new/journal-voucher` (by design) |

## Settings sub-sections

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

## Routes not reachable from the sidebar

- `*` (nested)
- `/accounts/groups` (React)
- `/accounts/mappings` (React)
- `/accounts/templates` (React)
- `/aging` (Aging)
- `/journal` (Journal)
- `/reports/bank-statement` (BankStatement)
- `/reports/cash-flow` (CashFlowStatement)
- `/reports/cash-statement` (CashStatement)
- `/reports/expense-category` (ExpenseCategory)
- `/reports/general-ledger` (GeneralLedger)
- `/reports/income-category` (IncomeCategory)
- `/reports/inventory-valuation` (InventoryValuation)
- `/reports/low-stock` (LowStockSummary)
- `/reports/party-statement` (PartyStatement)
- `/reports/payables` (Payables)
- `/reports/purchase` (PurchaseReport)
- `/reports/receivables` (Receivables)
- `/reports/sales` (SalesReport)
- `/reports/stock-quantity` (StockQuantity)
- `/reports/tax-purchase` (TaxPurchase)
- `/reports/tax-reconciliation` (TaxReconciliation)
- `/reports/tax-sales` (TaxSales)
- `/reports/tax-summary` (TaxSummary)
- `/reports/taxable-purchases-supplier` (TaxablePurchasesPerSupplier)
- `/reports/taxable-sales-customer` (TaxableSalesPerCustomer)
- `/reports/transaction-health` (TransactionHealth)
- `/reports/vat-register` (VatRegister)
- `/settings/:section` (Settings)
- `/setup` (SetupWizard)
- `/transaction-entry` (nested)
- `/vouchers` (Vouchers)
- `/vouchers` (Vouchers)
- `/vouchers/edit/:id` (VoucherForm)
- `/vouchers/new/:docType?` (VoucherForm)
