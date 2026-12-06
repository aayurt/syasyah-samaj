/**
 * Machine-readable catalog of the application surface exposed to AI agents.
 *
 * This module is deliberately declarative: it describes *what exists* in the
 * application (organisation types, modules, transaction types, collections and
 * HTTP operations). The authoritative source for behaviour is the application
 * itself — `src/lib/capabilities.ts`, the Payload collections config and the
 * live endpoints — and this catalog is kept aligned with it. Discovery tools
 * still probe the live app for health and reachability; the catalog exists so
 * an agent can plan work without opening the repository.
 */

export type RiskLevel = 'read' | 'write' | 'posting' | 'destructive'

export interface ApiOperation {
  id: string
  module: string
  summary: string
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** Path relative to /api, with :params. */
  path: string
  auth: 'public' | 'session' | 'central' | 'super-admin'
  tenantScoped: boolean
  risk: RiskLevel
  input?: Record<string, string>
  output?: string
  notes?: string
}

export interface EntityType {
  slug: string
  label: string
  description: string
  tenantScoped: boolean
  keyFields: string[]
  customEndpoints: string[]
}

export interface ModuleDefinition {
  key: string
  label: string
  description: string
  category: string
  core: boolean
  dependencies: string[]
  defaultEnabled: boolean
}

export const ORGANISATION_TYPES = [
  { value: 'general', label: 'General / Other', description: 'A bit of everything — sales, purchases, expenses and banking.' },
  { value: 'trading', label: 'Trading / Retail', description: 'Buy and sell goods, track stock and value inventory.' },
  { value: 'service', label: 'Service Business', description: 'Bill clients for services, projects and time.' },
  { value: 'non-profit', label: 'Non-Profit / NGO', description: 'Donations, grants and restricted funds with VAT awareness.' },
  { value: 'membership', label: 'Membership Organisation', description: 'Members, subscriptions and membership receipts.' },
  { value: 'other', label: 'Other', description: 'Start minimal and enable modules as needed.' },
] as const

export type OrganisationTypeValue = (typeof ORGANISATION_TYPES)[number]['value']

export const MODULES: ModuleDefinition[] = [
  { key: 'sales', label: 'Sales', description: 'Quotes, orders, sales invoices, credit notes and customer billing.', category: 'sales', core: true, dependencies: [], defaultEnabled: true },
  { key: 'purchases', label: 'Purchases', description: 'Purchase orders and bills from suppliers.', category: 'purchasing', core: true, dependencies: [], defaultEnabled: true },
  { key: 'inventory', label: 'Inventory', description: 'Stock movements, goods received notes and delivery challans.', category: 'inventory', core: false, dependencies: ['sales', 'purchases'], defaultEnabled: true },
  { key: 'fixedAssets', label: 'Fixed Assets', description: 'Asset register, depreciation and disposals.', category: 'finance', core: false, dependencies: [], defaultEnabled: true },
  { key: 'expenses', label: 'Expenses', description: 'Expense claims and petty cash.', category: 'finance', core: false, dependencies: [], defaultEnabled: true },
  { key: 'bankReconciliation', label: 'Bank Reconciliation', description: 'Bank statements, matching and transfers.', category: 'finance', core: false, dependencies: [], defaultEnabled: true },
  { key: 'payroll', label: 'Payroll', description: 'Salary structures, runs and statutory deductions.', category: 'people', core: false, dependencies: [], defaultEnabled: false },
  { key: 'membership', label: 'Membership', description: 'Members, subscriptions and membership receipts.', category: 'organisation', core: false, dependencies: [], defaultEnabled: true },
  { key: 'donations', label: 'Donations', description: 'Donation receipts and donor tracking.', category: 'organisation', core: false, dependencies: [], defaultEnabled: false },
  { key: 'grants', label: 'Grants', description: 'Grant income and restricted funds.', category: 'organisation', core: false, dependencies: [], defaultEnabled: false },
  { key: 'projectAccounting', label: 'Project Accounting', description: 'Project-level income and expenditure.', category: 'finance', core: false, dependencies: [], defaultEnabled: false },
  { key: 'costCentres', label: 'Cost Centres', description: 'Cost centre tagging and reporting.', category: 'finance', core: false, dependencies: [], defaultEnabled: false },
  { key: 'departments', label: 'Departments', description: 'Department tagging and reporting.', category: 'organisation', core: false, dependencies: [], defaultEnabled: false },
]

export interface TransactionTypeDefinition {
  key: string
  label: string
  description: string
  module: string
  category: string
  core: boolean
  requires: string[]
}

export const TRANSACTION_TYPES: TransactionTypeDefinition[] = [
  { key: 'sales-quote', label: 'Sales Quote', description: 'A priced offer to a customer, convertible to a sales invoice.', module: 'sales', category: 'sales', core: false, requires: [] },
  { key: 'sales-order', label: 'Sales Order', description: 'A confirmed customer order, fulfilled by a delivery challan or invoice.', module: 'sales', category: 'sales', core: false, requires: [] },
  { key: 'sales-invoice', label: 'Sales Invoice', description: 'A customer bill that posts revenue and receivable.', module: 'sales', category: 'sales', core: false, requires: ['parties', 'gl-accounts', 'fiscal-years'] },
  { key: 'credit-note', label: 'Credit Note', description: 'A sales return or reduction issued to a customer.', module: 'sales', category: 'sales', core: false, requires: ['parties', 'gl-accounts', 'fiscal-years'] },
  { key: 'purchase-order', label: 'Purchase Order', description: 'An order placed with a supplier.', module: 'purchases', category: 'purchases', core: false, requires: [] },
  { key: 'purchase-invoice', label: 'Purchase Invoice', description: 'A supplier bill that posts expense or inventory and payable.', module: 'purchases', category: 'purchases', core: false, requires: ['parties', 'gl-accounts', 'fiscal-years'] },
  { key: 'debit-note', label: 'Debit Note', description: 'A purchase return or reduction from a supplier.', module: 'purchases', category: 'purchases', core: false, requires: ['parties', 'gl-accounts', 'fiscal-years'] },
  { key: 'receipt-voucher', label: 'Receipt Voucher', description: 'Money received into cash or bank.', module: 'sales', category: 'cash', core: true, requires: ['gl-accounts', 'fiscal-years'] },
  { key: 'payment-voucher', label: 'Payment Voucher', description: 'Money paid out of cash or bank.', module: 'purchases', category: 'cash', core: true, requires: ['gl-accounts', 'fiscal-years'] },
  { key: 'journal-voucher', label: 'Journal Voucher', description: 'A manual double-entry adjustment.', module: 'sales', category: 'journal', core: true, requires: ['gl-accounts', 'fiscal-years'] },
  { key: 'contra', label: 'Contra Voucher', description: 'A transfer between cash and bank accounts.', module: 'sales', category: 'journal', core: true, requires: ['gl-accounts', 'fiscal-years'] },
  { key: 'petty-cash-voucher', label: 'Petty Cash Voucher', description: 'Small cash expenses paid from the petty cash float.', module: 'expenses', category: 'cash', core: false, requires: ['gl-accounts', 'fiscal-years'] },
  { key: 'grn', label: 'Goods Received Note', description: 'Records goods received against a purchase order.', module: 'inventory', category: 'inventory', core: false, requires: ['items', 'stock-movements', 'gl-accounts'] },
  { key: 'delivery-challan', label: 'Delivery Challan', description: 'Records goods delivered against a sales order.', module: 'inventory', category: 'inventory', core: false, requires: ['items', 'stock-movements', 'gl-accounts'] },
  { key: 'membership-receipt', label: 'Membership Receipt', description: 'Membership subscription collected from a member.', module: 'membership', category: 'membership', core: false, requires: ['members', 'membership-types', 'gl-accounts'] },
  { key: 'donation-receipt', label: 'Donation Receipt', description: 'A donation received from a donor.', module: 'donations', category: 'donations', core: false, requires: ['gl-accounts'] },
]

export const ENTITY_TYPES: EntityType[] = [
  { slug: 'tenants', label: 'Tenant / Organisation', description: 'Company, ilaka or organisation root; carries type and capability profile.', tenantScoped: false, keyFields: ['name', 'code', 'slug', 'type', 'parent', 'active', 'enabled', 'isNonProfit', 'vatEnabled', 'allowSubCompanies'], customEndpoints: ['/api/company-configuration'] },
  { slug: 'users', label: 'User', description: 'Login account with a global role and per-tenant company roles.', tenantScoped: false, keyFields: ['email', 'name', 'role', 'tenants[].roles'], customEndpoints: ['/api/users/me', '/api/company-users (POST)'] },
  { slug: 'fiscal-years', label: 'Fiscal Year', description: 'Accounting period, stored with a Bikram Sambat year and AD date range.', tenantScoped: true, keyFields: ['bs_year', 'label', 'startDate', 'endDate', 'status', 'closedAt', 'tenant'], customEndpoints: ['/api/fiscal-years/:id/close'] },
  { slug: 'account-groups', label: 'Account Group', description: 'Chart-of-accounts hierarchy grouping (category / group / subgroup).', tenantScoped: true, keyFields: ['name', 'category', 'type', 'parent', 'code'], customEndpoints: [] },
  { slug: 'gl-accounts', label: 'General Ledger Account', description: 'Leaf ledger account used by journal lines and reports.', tenantScoped: true, keyFields: ['code', 'name', 'type', 'group', 'parent', 'level', 'openingBalance', 'openingBalanceType', 'isActive', 'statementSection'], customEndpoints: ['/api/gl-accounts/meta', '/api/gl-accounts/balances', '/api/gl-accounts/tree', '/api/gl-accounts/:id/ledger', '/api/gl-accounts/:id/integrity', '/api/gl-accounts/:id/children', '/api/gl-accounts/seed-defaults', '/api/gl-accounts/initialize-chart', '/api/gl-accounts/import', '/api/gl-accounts/export', '/api/gl-accounts/clone-from-parent', '/api/gl-accounts/backfill-statement-sections'] },
  { slug: 'opening-balances', label: 'Opening Balance', description: 'Per-account opening position for a fiscal year; posted via the opening-balance lifecycle.', tenantScoped: true, keyFields: ['fiscalYear', 'balances[].account', 'balances[].amount', 'status', 'tenant'], customEndpoints: ['/api/opening-balances/for-year', '/api/opening-balances/save-wizard', '/api/opening-balances/validate', '/api/opening-balances/approve', '/api/opening-balances/reject', '/api/opening-balances/post', '/api/opening-balances/reverse'] },
  { slug: 'documents', label: 'Transaction Document / Voucher', description: 'All business documents (invoices, notes, receipts, payments, journals, contra, delivery/GRN, membership and donation receipts).', tenantScoped: true, keyFields: ['docType', 'type', 'voucherNumber', 'date', 'party', 'lines[]', 'status', 'total', 'taxTotal', 'tenant'], customEndpoints: ['/api/documents/:id/post', '/api/documents/:id/void', '/api/documents/:id/partial-void', '/api/documents/:id/reopen', '/api/documents/:id/confirm', '/api/documents/:id/cancel', '/api/documents/:id/copy-to-invoice', '/api/documents/aging', '/api/documents/donations', '/api/documents/number/next', '/api/documents/orders'] },
  { slug: 'journal-entries', label: 'Journal Entry', description: 'Posted double-entry ledger entries; the accounting source of truth for reports.', tenantScoped: true, keyFields: ['entryNumber', 'date', 'narration', 'lines[].account', 'lines[].debit', 'lines[].credit', 'status', 'fiscalYear', 'tenant', 'isOpenBalanceEntry', 'sourceDocument'], customEndpoints: ['/api/journal-entries/trial-balance', '/api/journal-entries/ledger', '/api/journal-entries/profit-loss', '/api/journal-entries/balance-sheet', '/api/journal-entries/daybook', '/api/journal-entries/transfers', '/api/journal-entries/transfers/:ref/void', '/api/journal-entries/:id/void', '/api/journal-entries/:id/reopen', '/api/journal-entries/consolidated-trial-balance', '/api/journal-entries/consolidated-profit-loss', '/api/journal-entries/consolidated-balance-sheet'] },
  { slug: 'parties', label: 'Party', description: 'Customer / supplier master.', tenantScoped: true, keyFields: ['name', 'type', 'phone', 'gstNumber', 'pan', 'openingBalance'], customEndpoints: [] },
  { slug: 'items', label: 'Item', description: 'Product / service master with rate and tax type.', tenantScoped: true, keyFields: ['code', 'name', 'unit', 'rate', 'taxType', 'isTracked', 'reorderLevel', 'openQty'], customEndpoints: [] },
  { slug: 'tax-types', label: 'Tax Type', description: 'VAT / tax rate definitions used by invoice and voucher lines.', tenantScoped: true, keyFields: ['name', 'rate', 'isVat', 'code'], customEndpoints: [] },
  { slug: 'stock-movements', label: 'Stock Movement', description: 'Inventory in/out movements produced by documents.', tenantScoped: true, keyFields: ['item', 'date', 'qtyIn', 'qtyOut', 'rate', 'value', 'reference', 'tenant'], customEndpoints: [] },
  { slug: 'fixed-assets', label: 'Fixed Asset', description: 'Asset register with cost, depreciation and disposal.', tenantScoped: true, keyFields: ['name', 'code', 'acquisitionDate', 'acquisitionCost', 'usefulLifeYears', 'residualValue', 'depreciationMethod', 'accumulatedDepreciation'], customEndpoints: [] },
  { slug: 'members', label: 'Member', description: 'Community member master used by membership module.', tenantScoped: true, keyFields: ['memberId', 'fullName', 'phone', 'email', 'membershipType', 'status'], customEndpoints: [] },
  { slug: 'membership-types', label: 'Membership Type', description: 'Membership fee structure.', tenantScoped: true, keyFields: ['name', 'fee', 'durationMonths'], customEndpoints: [] },
  { slug: 'doc-sequences', label: 'Document Sequence', description: 'Voucher numbering counters per document type.', tenantScoped: true, keyFields: ['docType', 'prefix', 'nextNumber'], customEndpoints: [] },
  { slug: 'audit-logs', label: 'Audit Log', description: 'Audit trail for changes.', tenantScoped: true, keyFields: ['action', 'collection', 'documentId', 'user', 'timestamp'], customEndpoints: [] },
  { slug: 'bank-statements', label: 'Bank Statement', description: 'Bank statement import and reconciliation.', tenantScoped: true, keyFields: ['account', 'statementDate', 'lines[]'], customEndpoints: [] },
  { slug: 'recurring-schedules', label: 'Recurring Schedule', description: 'Recurring billing templates.', tenantScoped: true, keyFields: ['name', 'docType', 'frequency', 'nextRun'], customEndpoints: [] },
  { slug: 'expense-claims', label: 'Expense Claim', description: 'Employee expense claims with approval flow.', tenantScoped: true, keyFields: ['claimNumber', 'employee', 'lines[]', 'status', 'total'], customEndpoints: [] },
  { slug: 'payroll-runs', label: 'Payroll Run', description: 'Payroll processing run and slips.', tenantScoped: true, keyFields: ['period', 'status', 'employees[]'], customEndpoints: [] },
  { slug: 'account-mappings', label: 'Account Mapping', description: 'Maps business events (sales, VAT, receivable...) to GL accounts.', tenantScoped: true, keyFields: ['key', 'account', 'tenant'], customEndpoints: [] },
  { slug: 'data-ops', label: 'Data Operation', description: 'Bulk data import/export operations.', tenantScoped: false, keyFields: ['operation', 'status', 'summary'], customEndpoints: ['/api/data-ops'] },
]

/** Every operation the MCP layer knows how to reason about. */
export const OPERATIONS: ApiOperation[] = [
  // Discovery / health
  { id: 'discovery.auth.session', module: 'discovery', summary: 'Return the session shape for an authenticated caller (also works as a health probe).', method: 'GET', path: '/auth/get-session', auth: 'public', tenantScoped: false, risk: 'read' },
  { id: 'discovery.tenants.list', module: 'discovery', summary: 'List tenants (organisations) the caller can see.', method: 'GET', path: '/tenants', auth: 'session', tenantScoped: false, risk: 'read', input: { limit: 'number', page: 'number', depth: 'number' } },
  // Auth
  { id: 'auth.signIn', module: 'auth', summary: 'Email/password sign-in through better-auth; returns a session cookie.', method: 'POST', path: '/auth/sign-in/email', auth: 'public', tenantScoped: false, risk: 'write', input: { email: 'string', password: 'string' } },
  { id: 'auth.signOut', module: 'auth', summary: 'Revoke the current session.', method: 'POST', path: '/auth/sign-out', auth: 'session', tenantScoped: false, risk: 'write' },
  { id: 'auth.me', module: 'auth', summary: 'Current user profile including role and tenant memberships.', method: 'GET', path: '/users/me', auth: 'session', tenantScoped: false, risk: 'read' },
  { id: 'auth.companyUser.create', module: 'auth', summary: 'Create a company-scoped login with roles (hashes password through better-auth).', method: 'POST', path: '/company-users', auth: 'central', tenantScoped: true, risk: 'write', input: { tenantId: 'number', email: 'string', name: 'string', password: 'string', roles: 'string[]' } },
  // Organisations
  { id: 'organisations.create', module: 'organisations', summary: 'Create a tenant / organisation (super-admin for parent companies).', method: 'POST', path: '/tenants', auth: 'super-admin', tenantScoped: false, risk: 'write', input: { name: 'string', code: 'string', type: 'string', parent: 'number', isNonProfit: 'boolean', vatEnabled: 'boolean' } },
  { id: 'organisations.update', module: 'organisations', summary: 'Update organisation profile, capability flags or activation status.', method: 'PATCH', path: '/tenants/:id', auth: 'central', tenantScoped: false, risk: 'write' },
  { id: 'organisations.configuration.get', module: 'organisations', summary: 'Resolved module/transaction/permission configuration for a company.', method: 'GET', path: '/company-configuration', auth: 'session', tenantScoped: true, risk: 'read', input: { tenantId: 'number' } },
  // Accounting setup
  { id: 'accounting.fiscalYear.create', module: 'accounting-setup', summary: 'Create a fiscal year for the company.', method: 'POST', path: '/fiscal-years', auth: 'session', tenantScoped: true, risk: 'write', input: { bs_year: 'number', label: 'string', startDate: 'string', endDate: 'string', tenant: 'number' } },
  { id: 'accounting.fiscalYear.close', module: 'accounting-setup', summary: 'Close a fiscal year (server-side closing checks).', method: 'POST', path: '/fiscal-years/:id/close', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'accounting.accountGroup.create', module: 'accounting-setup', summary: 'Create an account group.', method: 'POST', path: '/account-groups', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'accounting.account.create', module: 'accounting-setup', summary: 'Create a GL account.', method: 'POST', path: '/gl-accounts', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'accounting.account.seedDefaults', module: 'accounting-setup', summary: 'Seed the default chart of accounts for a company.', method: 'POST', path: '/gl-accounts/seed-defaults', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'accounting.account.initializeChart', module: 'accounting-setup', summary: 'Initialize chart-of-accounts from a template.', method: 'POST', path: '/gl-accounts/initialize-chart', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'accounting.account.balances', module: 'accounting-setup', summary: 'Account balances (opening, movement, closing) for a period.', method: 'GET', path: '/gl-accounts/balances', auth: 'session', tenantScoped: true, risk: 'read' },
  { id: 'accounting.openingBalance.saveWizard', module: 'accounting-setup', summary: 'Save opening balances for a fiscal year (draft).', method: 'POST', path: '/opening-balances/save-wizard', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'accounting.openingBalance.post', module: 'accounting-setup', summary: 'Post opening balances; creates the opening journal entry.', method: 'POST', path: '/opening-balances/post', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'accounting.taxType.create', module: 'accounting-setup', summary: 'Create a tax type (VAT rate).', method: 'POST', path: '/tax-types', auth: 'session', tenantScoped: true, risk: 'write' },
  // Business operations
  { id: 'transactions.document.create', module: 'transactions', summary: 'Create a draft document (invoice, note, voucher, receipt, payment...).', method: 'POST', path: '/documents', auth: 'session', tenantScoped: true, risk: 'write', input: { docType: 'string', date: 'string', party: 'number', lines: 'array', tenant: 'number' } },
  { id: 'transactions.document.post', module: 'transactions', summary: 'Post a draft document — the same engine the UI uses (journal entries + stock movements).', method: 'POST', path: '/documents/:id/post', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'transactions.document.void', module: 'transactions', summary: 'Void a posted document with a reversal.', method: 'POST', path: '/documents/:id/void', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'transactions.document.reopen', module: 'transactions', summary: 'Reopen a posted document back to draft (where allowed).', method: 'POST', path: '/documents/:id/reopen', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'transactions.journal.create', module: 'transactions', summary: 'Create a manual journal entry.', method: 'POST', path: '/journal-entries', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.journal.void', module: 'transactions', summary: 'Void a posted journal entry with a reversal.', method: 'POST', path: '/journal-entries/:id/void', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'transactions.journal.reopen', module: 'transactions', summary: 'Reopen a voided journal entry.', method: 'POST', path: '/journal-entries/:id/reopen', auth: 'session', tenantScoped: true, risk: 'posting' },
  { id: 'transactions.party.create', module: 'transactions', summary: 'Create a customer/supplier party.', method: 'POST', path: '/parties', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.item.create', module: 'transactions', summary: 'Create an item (product/service).', method: 'POST', path: '/items', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.stockMovement.create', module: 'transactions', summary: 'Create a stock movement directly (inventory module).', method: 'POST', path: '/stock-movements', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.fixedAsset.create', module: 'transactions', summary: 'Create a fixed asset register row.', method: 'POST', path: '/fixed-assets', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.member.create', module: 'transactions', summary: 'Create a member.', method: 'POST', path: '/members', auth: 'session', tenantScoped: true, risk: 'write' },
  { id: 'transactions.membershipType.create', module: 'transactions', summary: 'Create a membership type.', method: 'POST', path: '/membership-types', auth: 'session', tenantScoped: true, risk: 'write' },
  // Reports
  { id: 'reports.trialBalance', module: 'reports', summary: 'Trial balance for a company/fiscal year/period, computed by the application.', method: 'GET', path: '/journal-entries/trial-balance', auth: 'session', tenantScoped: true, risk: 'read', input: { tenant: 'number', fiscalYear: 'number', from: 'date', to: 'date', limit: 'number', offset: 'number' } },
  { id: 'reports.ledger', module: 'reports', summary: 'Account ledger with movements for a period.', method: 'GET', path: '/journal-entries/ledger', auth: 'session', tenantScoped: true, risk: 'read', input: { account: 'number', tenant: 'number', fiscalYear: 'number', from: 'date', to: 'date' } },
  { id: 'reports.profitLoss', module: 'reports', summary: 'Profit & loss statement for a company/fiscal year/period.', method: 'GET', path: '/journal-entries/profit-loss', auth: 'session', tenantScoped: true, risk: 'read', input: { tenant: 'number', fiscalYear: 'number', from: 'date', to: 'date' } },
  { id: 'reports.balanceSheet', module: 'reports', summary: 'Balance sheet for a company/fiscal year/period.', method: 'GET', path: '/journal-entries/balance-sheet', auth: 'session', tenantScoped: true, risk: 'read', input: { tenant: 'number', fiscalYear: 'number', asOf: 'date', from: 'date', to: 'date' } },
  { id: 'reports.daybook', module: 'reports', summary: 'Daybook (chronological posted entries) for a period.', method: 'GET', path: '/journal-entries/daybook', auth: 'session', tenantScoped: true, risk: 'read' },
  { id: 'reports.aging', module: 'reports', summary: 'Receivables/payables aging.', method: 'GET', path: '/documents/aging', auth: 'session', tenantScoped: true, risk: 'read' },
  { id: 'reports.accountBalances', module: 'reports', summary: 'Account balances including opening and closing positions.', method: 'GET', path: '/gl-accounts/balances', auth: 'session', tenantScoped: true, risk: 'read' },
  { id: 'reports.accountLedger', module: 'reports', summary: 'Ledger for one GL account.', method: 'GET', path: '/gl-accounts/:id/ledger', auth: 'session', tenantScoped: true, risk: 'read' },
  { id: 'reports.taxSummary', module: 'reports', summary: 'VAT/tax summary registers (where the SPA endpoint exists).', method: 'GET', path: '/documents/tax-summary', auth: 'session', tenantScoped: true, risk: 'read', notes: 'Not yet a server endpoint — derived by MCP from posted documents; see BUSINESS_RULES.md.' },
  // Sync
  { id: 'sync.batch', module: 'sync', summary: 'Batch push/pull used by the offline SPA (create/update/delete operations, conflict reporting).', method: 'POST', path: '/sync', auth: 'session', tenantScoped: true, risk: 'write', input: { lastSyncAt: 'date', operations: 'SyncOperation[]' }, notes: 'Requires x-active-company-id header. Allowed collections are whitelisted server-side.' },
  // Data ops
  { id: 'dataOps.list', module: 'data-ops', summary: 'List bulk data operations and their status.', method: 'GET', path: '/data-ops', auth: 'session', tenantScoped: false, risk: 'read' },
]

/** Operations grouped by module for discovery. */
export function operationsByModule(): Record<string, ApiOperation[]> {
  const grouped: Record<string, ApiOperation[]> = {}
  for (const op of OPERATIONS) {
    ;(grouped[op.module] ||= []).push(op)
  }
  return grouped
}

export function findOperation(id: string): ApiOperation | undefined {
  return OPERATIONS.find((op) => op.id === id || op.path === id)
}

export interface BusinessRuleTopic {
  id: string
  title: string
  summary: string
  /** Document section in tools/api-mcp/docs/BUSINESS_RULES.md. */
  docHeading: string
}

export const BUSINESS_RULE_TOPICS: BusinessRuleTopic[] = [
  { id: 'double-entry', title: 'Double-entry accounting', summary: 'Debits must equal credits; each line carries one side; reversals/voids must net to zero.', docHeading: 'Double-Entry Rules' },
  { id: 'posting-lifecycle', title: 'Posting lifecycle', summary: 'Draft → posted → void; only posted entries affect reports; documents post through the server engine.', docHeading: 'Posting Lifecycle' },
  { id: 'fiscal-year', title: 'Fiscal year & periods', summary: 'Entries must fall inside a configured fiscal year; close/reopen rules; BS year mapping.', docHeading: 'Fiscal Year And Period Rules' },
  { id: 'opening-balances', title: 'Opening balances', summary: 'Opening balances post a journal entry with isOpenBalanceEntry; carry-forward from prior year closing.', docHeading: 'Opening Balance Rules' },
  { id: 'trial-balance', title: 'Trial balance', summary: 'Sum of posted debit/credit movements per account within a period; must balance.', docHeading: 'Trial Balance' },
  { id: 'profit-loss', title: 'Profit and loss', summary: 'Income less direct and indirect expenses for a period; gross and net profit.', docHeading: 'Profit And Loss' },
  { id: 'balance-sheet', title: 'Balance sheet', summary: 'Assets = liabilities + equity; retained earnings/accumulated surplus includes prior-period result.', docHeading: 'Balance Sheet' },
  { id: 'cash-flow', title: 'Cash flow', summary: 'Operating/investing/financing classification of cash movements; only where the app defines it.', docHeading: 'Cash Flow' },
  { id: 'vat', title: 'VAT and tax', summary: 'Taxable amount, rate, inclusive vs exclusive, input/output VAT, rounding.', docHeading: 'VAT And Tax' },
  { id: 'inventory', title: 'Inventory valuation', summary: 'Qty in/out, available quantity, valuation, COGS and inventory account reconciliation.', docHeading: 'Inventory' },
  { id: 'fixed-assets', title: 'Fixed assets', summary: 'Cost, accumulated depreciation, period charge, NBV, disposals, useful life and residual value.', docHeading: 'Fixed Assets' },
  { id: 'multi-tenancy', title: 'Multi-tenant isolation', summary: 'Company scope via tenant field and x-active-company-id; cross-company access must fail.', docHeading: 'Multi-Tenancy' },
  { id: 'permissions', title: 'Roles and permissions', summary: 'Global roles identify central vs company roles; company roles gate actions server-side.', docHeading: 'Permissions' },
]
