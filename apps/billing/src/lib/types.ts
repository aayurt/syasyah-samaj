import { isImplementedType } from '@shared/transactionCatalog'

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export type AccountClass = 'cash' | 'bank' | 'other'
export type EntryStatus = 'draft' | 'posted' | 'void'
export type DocumentStatus = 'draft' | 'posted' | 'void'
export type Currency = 'NPR' | 'USD'

export const CURRENCIES: { code: Currency; label: string }[] = [
  { code: 'NPR', label: 'NPR (Nepali Rupee)' },
  { code: 'USD', label: 'USD (US Dollar)' },
]

/** Base currency of the tenant — falls back to NPR when unset. */
export function baseCurrencyOf(settings: { defaultCurrency?: Currency } | null | undefined): Currency {
  const c = settings?.defaultCurrency
  return (c === 'NPR' || c === 'USD') ? c : 'NPR'
}

/** Convert a document-local amount to base currency using the document's exchange rate.
 *  ponytail: ceiling — rate source is the doc only; no rate table/history. Add when
 *  server stores exchange rates per currency pair. */
export function toBaseCurrency(amount: number, doc: { currency?: Currency; exchangeRate?: number } | null | undefined, base: Currency): number {
  const rate = doc?.exchangeRate == null ? 1 : Number(doc.exchangeRate)
  if (!doc?.currency || doc.currency === base || !rate || !Number.isFinite(rate)) return amount
  return amount * rate
}

export type DocType =
  | 'sales-quote'
  | 'sales-order'
  | 'sales-invoice'
  | 'purchase-order'
  | 'purchase-invoice'
  | 'payment-voucher'
  | 'receipt-voucher'
  | 'credit-note'
  | 'debit-note'
  | 'petty-cash-voucher'
  | 'grn'
  | 'delivery-challan'
  | 'journal-voucher'
  | 'contra'
  | 'membership-receipt'
  | 'donation-receipt'

export const DOC_TYPE_LABELS: Record<string, string> = {
  'sales-quote': 'Quote',
  'sales-order': 'Sales Order',
  'sales-invoice': 'Sales Invoice',
  'purchase-order': 'Purchase Order',
  'purchase-invoice': 'Purchase Invoice',
  'payment-voucher': 'Payment',
  'receipt-voucher': 'Receipt',
  'credit-note': 'Credit Note',
  'debit-note': 'Debit Note',
  'petty-cash-voucher': 'Petty Cash',
  grn: 'Goods Received (GRN)',
  'delivery-challan': 'Delivery Challan',
  'journal-voucher': 'Journal Entry',
  contra: 'Contra Entry',
  'membership-receipt': 'Membership Receipt',
  'donation-receipt': 'Donation Receipt',
  // Registered for number series only — no posting flow yet, so these are NOT
  // in the `DocType` union above and never appear in the voucher type picker.
  // The labels exist so Settings' series table and activity feeds can name them.
  'purchase-return': 'Purchase Return',
  'sales-return': 'Sales Return',
  'expense-voucher': 'Expense Voucher',
  'bank-payment': 'Bank Payment',
  'bank-receipt': 'Bank Receipt',
  'bank-transfer': 'Bank Transfer',
  'opening-balance': 'Opening Balance',
  'fixed-asset-acquisition': 'Fixed Asset Acquisition',
  'asset-disposal': 'Asset Disposal',
  'depreciation-journal': 'Depreciation Journal',
  'stock-adjustment': 'Stock Adjustment',
  'stock-transfer': 'Stock Transfer',
  'stock-issue': 'Stock Issue',
}

/**
 * Short aliases used by older links and dashboard quick actions. The canonical
 * DocType values are the `-voucher` slugs; these keep old bookmarks working.
 */
const DOC_TYPE_ALIASES: Record<string, DocType> = {
  receipt: 'receipt-voucher',
  payment: 'payment-voucher',
  journal: 'journal-voucher',
  'journal-entry': 'journal-voucher',
}

/**
 * Normalize a URL/parameter value to a DocType, or null when unknown.
 *
 * Types registered for numbering only (see `@shared/transactionCatalog`) have
 * labels but no posting flow — they normalize to `null` so a typed URL cannot
 * open a voucher form for a document type that cannot be saved.
 */
export function normalizeDocType(value: string | null | undefined): DocType | null {
  if (!value) return null
  const key = value.trim().toLowerCase()
  if (key in DOC_TYPE_LABELS) return isImplementedType(key) ? (key as DocType) : null
  return DOC_TYPE_ALIASES[key] ?? null
}

export interface AccountGroup {
  id: number
  code?: string
  name: string
  description?: string
  type: AccountType
  parent?: number | AccountGroup | null
  level?: number
  tenant?: number | null
}

export interface Account {
  id: number
  code?: string
  name: string
  description?: string
  group?: number | AccountGroup | null
  parent?: number | Account | null
  type: AccountType
  class?: AccountClass
  openingBalance?: number
  active?: boolean
  allowManualPosting?: boolean
  currency?: Currency
  tenant?: number | null
}

export interface JournalLine {
  id?: string
  account: number | string | null
  debit?: number
  credit?: number
  memo?: string
}

export type TaxNature = 'additive' | 'inclusive' | 'withholding'

export interface TaxType {
  id: number
  code: string
  name: string
  nature: TaxNature
  rate: number
  salesAccount?: number | Account | null
  purchaseAccount?: number | Account | null
  active?: boolean
  tenant?: number | null
}

export interface TaxLine {
  id?: string
  taxType: number | string | null
  nature: TaxNature
  rate: number
  baseAmount?: number
  amount?: number
}

export interface JournalEntry {
  id: number
  date: string
  narration?: string
  status: EntryStatus
  postedAt?: string
  lines: JournalLine[]
  tenant?: number | null
  updatedAt?: string
  /** Source voucher number (e.g. JV-2083-84-0001), attached server-side. */
  docNumber?: string | null
  /** Source voucher type (e.g. journal-voucher). */
  docType?: string | null
  /** Source voucher (relationship to documents; populated object at depth 1). */
  referenceDoc?: number | Document | null
}

export interface TrialBalanceRow {
  account: { id: number; name: string; code: string; type: string }
  debit: number
  credit: number
  balance: number
}

export interface LedgerRow {
  id: number
  date: string
  narration: string
  status: EntryStatus
  debit: number
  credit: number
  balance: number
  runningBalance: number
  /** Source voucher (doc) id + number when the entry came from a voucher. */
  docId?: number | null
  docNumber?: string | null
  docType?: string | null
}

export interface Party {
  id: number
  type: 'customer' | 'vendor' | 'both'
  name: string
  email?: string
  phone?: string
  taxId?: string
  address?: string
  openingBalance?: number
  receivableAccount?: number | Account | null
  payableAccount?: number | Account | null
  tenant?: number | null
}

export interface DocumentLine {
  id?: string
  item?: number | Item | null
  account?: number | Account | null   // ponytail: GL account posted by this line
  description: string
  unit?: string
  qty?: number
  rate?: number
  taxRate?: number
  amount?: number
}

export interface Document {
  id: number
  docType: DocType
  number?: string
  date: string
  createdAt?: string
  updatedAt?: string
  party?: number | Party | null
  narration?: string
  status: DocumentStatus
  /**
   * Order lifecycle — set on sales-order / purchase-order documents only.
   * Orders are confirmed (never posted), so `status` stays 'draft' for the
   * whole order life; `orderStatus` carries the real state.
   */
  orderStatus?: 'draft' | 'confirmed' | 'cancelled' | null
  postedAt?: string
  journalEntry?: number | null
  referenceTo?: number | null
  referenceToDocType?: string | null
  linkedInvoice?: number | null
  paymentMethod?: 'cash' | 'bank'
  bankAccount?: number | null
  fromAccount?: number | null
  toAccount?: number | null
  lines?: DocumentLine[]
  journalLines?: JournalLine[]
  taxRate?: number
  taxLines?: TaxLine[]
  netTotal?: number
  taxTotal?: number
  grossTotal?: number
  discountTotal?: number
  discountMode?: 'pct' | 'amt'
  discountValue?: number
  tenant?: number | null
  voidedItems?: Array<{
    itemIndex: number
    quantity: number
    reason?: string
    creditNoteId?: number | null
    noteNumber?: string
    voidedAt?: string
    voidedBy?: string
  }>
  voidedAmount?: number
  attachment?: number | { id: number; url?: string; filename?: string } | null
  /** Document currency (NPR | USD). Defaults to tenant base currency. */
  currency?: Currency
  /** Exchange rate: 1 unit of `currency` = N base units. Only meaningful when currency !== base. */
  exchangeRate?: number
}



/** Effective amount of a document after subtracting voided items.
 *  Used by reports so partially-voided invoices don't inflate totals. */
export function effectiveAmount(d: Document): number {
  return (Number(d.grossTotal) || 0) - (Number(d.voidedAmount) || 0)
}

/** Effective net amount (for tax reports that use netTotal). */
export function effectiveNet(d: Document): number {
  const base = Number(d.netTotal) || Number(d.grossTotal) || 0
  return base - (Number(d.voidedAmount) || 0)
}

export interface Item {
  id: number
  code?: string
  name: string
  unit?: string
  itemType?: 'inventory' | 'non-inventory'
  accountId?: number | null   // ponytail: default GL account auto-selected when item is picked on a voucher line
  salesAccount?: number | null
  purchaseAccount?: number | null
  salesTaxCode?: number | null
  purchaseTaxCode?: number | null
  defaultDescription?: string
  valuationMethod?: 'avco' | 'fifo'
  reorderLevel?: number
  openingStock?: number
  salePrice?: number
  purchasePrice?: number
  active?: boolean
  tenant?: number | null
}

export interface StockMovement {
  id: number
  item: number | Item
  doc?: number | null
  date: string
  qtyIn?: number
  qtyOut?: number
  unitCost?: number
  location?: string
}

export interface StockLevel {
  item: { id: number; code?: string; name: string; unit?: string }
  onHand: number
  avgCost: number
  value: number
  belowReorder: boolean
}

export interface StockLedgerRow {
  id?: number | null
  date: string
  docId?: number | null
  docNumber?: string | null
  qtyIn: number
  qtyOut: number
  unitCost: number
  qtyOnHand: number
  avgCost: number
  balanceValue: number
  location?: string | null
}

export interface PnlRow {
  account: { id: number | null; code?: string; name: string }
  amount: number
}

export interface PnlResponse {
  income: PnlRow[]
  expense: PnlRow[] // backward compat – equals otherExpense (COGS removed)
  cogs: PnlRow[]
  otherExpense: PnlRow[]
  incomeTotal: number
  cogsTotal: number
  otherExpenseTotal: number
  totals: { income: number; cogs: number; grossProfit: number; otherExpense: number; expense: number; netProfit: number }
}

export interface BsRow {
  account: { id: number | null; code?: string; name: string }
  balance: number
}

export interface BalanceSheetResponse {
  assets: BsRow[]
  liabilities: BsRow[]
  equity: BsRow[]
  totals: {
    assets: number
    liabilities: number
    equity: number
    liabilitiesEquity: number
  }
  balanced: boolean
}

export type DaybookType =
  | 'cash'
  | 'petty-cash'
  | 'sales'
  | 'purchase'
  | 'journal'
  | 'all'

export interface DaybookRow {
  id: number
  date: string
  narration: string
  accountName: string
  debit: number
  credit: number
  runningBalance?: number
  docId?: number | string | null
  docNumber?: string | null
  docType?: string | null
}

export interface DaybookResponse {
  type: DaybookType
  rows: DaybookRow[]
  totals: { debit: number; credit: number }
  closingBalance: number
}

export interface FiscalYear {
  id: number
  label?: string | null
  startDate?: string | null
  endDate?: string | null
  status?: 'active' | 'open' | 'closed' | null
  isActive?: boolean | null
  bs_year?: number | null
  tenant?: number | { id: number } | null
}

export interface OpeningBalance {
  id: number
  account: number | Account
  fiscalYear: number | FiscalYear
  amount?: number
  tenant?: number | null
}
export interface OpeningBalancesForYear {
  docs: OpeningBalance[]
}

export interface BillingSettings {
  calendarType?: 'AD' | 'BS'
  dateFormat?: string
  timeFormat?: '12h' | '24h'
  activeFiscalYear?: number | FiscalYear | null
  fiscalYearStart?: string
  freezeDate?: string
  receivableAccount?: number | Account | null
  payableAccount?: number | Account | null
  revenueAccount?: number | Account | null
  expenseAccount?: number | Account | null
  taxAccount?: number | Account | null
  cashAccount?: number | Account | null
  bankAccount?: number | Account | null
  pettyCashAccount?: number | Account | null
  inventoryAccount?: number | Account | null
  cogsAccount?: number | Account | null
  returnsAccount?: number | Account | null
  accruedPayableAccount?: number | Account | null
  depreciationAccount?: number | Account | null
  accumulatedDepreciationAccount?: number | Account | null
  payrollEnabled?: boolean
  bankReconciliationEnabled?: boolean
  simplifiedInvoiceEnabled?: boolean
  simplifiedInvoiceThreshold?: number
  demoSeedEnabled?: boolean
  nepaliDigitsEnabled?: boolean
  nepaliWordsOnPrintEnabled?: boolean
  multiCompanyEnabled?: boolean
  tooltipEnabled?: boolean
  dataEpoch?: number
  membershipFeeAccount?: number | Account | null
  donationAccount?: number | Account | null
  companyName?: string
  companyPan?: string
  companyContact?: string
  companyEmail?: string
  companyAddress?: string
  companyLogo?: string
  isProfitMaking?: boolean
  defAccountOrder?: string[]
  defaultCurrency?: Currency
  /**
   * Donation recognition policy — mirrors the server's BillingSettings group.
   * Restricted donations are income by default; deferral/refundable treatment
   * and the in-kind rules are deliberate accountant choices, never hard-coded.
   */
  donationPolicy?: {
    restrictedHandling?: 'income' | 'deferred-liability' | 'refundable-advance' | null
    donatedServicesPolicy?: 'memo-only' | 'income-and-expense' | null
    inKindAssetPolicy?: 'capitalise' | 'expense' | null
    inKindConsumablePolicy?: 'inventory' | 'expense' | null
    donationApprovalEnabled?: boolean | null
    unrestrictedIncomeAccount?: number | Account | null
    restrictedIncomeAccount?: number | Account | null
    deferredLiabilityAccount?: number | Account | null
    refundableAdvanceAccount?: number | Account | null
    inKindAssetCostAccount?: number | Account | null
    inKindExpenseAccount?: number | Account | null
    allowFundOverdraw?: boolean | null
  }
  /**
   * Membership fee recognition policy — mirrors the server's BillingSettings
   * group. Lifetime fees are always recognised on receipt.
   */
  membershipPolicy?: {
    deferralPolicy?: 'recognise-immediately' | 'defer' | null
    membershipApprovalEnabled?: boolean | null
    prorateRefunds?: boolean | null
    deferredMembershipIncomeAccount?: number | Account | null
    membershipFeeIncomeAccount?: number | Account | null
    membershipDiscountAccount?: number | Account | null
  }
}

/** Number series for document numbering. Backed by the doc-sequences collection. */
export interface DocSequence {
  id: number
  key: string
  name: string
  docType: string
  prefix: string
  fiscalYearId: number | null
  lastNumber: number
  /** Series number — the first number this series may issue. */
  startNumber: number
  /** Assign the next number automatically; false means manual numbering. */
  incremental: boolean
  /** A disabled series stops issuing automatic numbers. */
  status: 'enabled' | 'disabled'
  /** Owning branch, or null/absent for a company-wide series. */
  tenant?: number | { id: number } | null
}

export type ClaimStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'reimbursed'

export interface ExpenseClaim {
  id: number
  claimNumber: string
  claimant: string
  date: string
  status: ClaimStatus
  lines: Array<{
    id?: string
    description: string
    amount: number
    account?: number | Account | null
  }>
  totalAmount: number
  billable: boolean
  party?: number | Party | null
  billedInvoiceId?: number
  submittedAt?: string
  approvedAt?: string
  approvedBy?: string
  rejectedAt?: string
  rejectionReason?: string
  reimbursedAt?: string
  journalEntry?: number
  paymentJournalEntry?: number
  tenant?: number | null
}

export type RecurringFrequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'
export type RecurringStatus = 'active' | 'paused' | 'completed'

export interface RecurringSchedule {
  id: number
  name: string
  docType: DocType
  frequency: RecurringFrequency
  dayOfMonth?: number
  party: number | Party | null
  lines: Array<{
    id?: string
    description: string
    qty?: number
    rate: number
    amount?: number
    item?: number | Item | null
  }>
  taxRate?: number
  narration?: string
  startDate: string
  endDate?: string
  nextRunDate: string
  lastRunDate?: string
  lastDocId?: number
  status: RecurringStatus
  generatedCount: number
  tenant?: number | null
}

export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+'

export interface AgingRow {
  party: { id: number; name: string }
  docId: number
  docType: DocType
  number: string
  date: string
  amount: number
  days: number
  bucket: AgingBucket
}

export interface AgingParty {
  party: { id: number; name: string }
  total: number
  buckets: Record<AgingBucket, number>
}

export interface AgingResponse {
  side: 'ar' | 'ap'
  asOf: string
  rows: AgingRow[]
  parties: AgingParty[]
  totals: { total: number; buckets: Record<AgingBucket, number> }
}

/* ── Payroll (MVP) ───────────────────────────────────────────── */

export interface PayrollEarning {
  label: string
  amount: number
}

export interface PayrollDeduction {
  label: string
  amount: number
  account?: number | Account | null
}

export interface Employee {
  id: number
  employeeId: string
  name: string
  position?: string
  phone?: string
  pan?: string
  bankName?: string | null
  bankAccountNumber?: string | null
  annualSalary?: number | null
  joiningDate?: string | null
  terminationDate?: string | null
  /** Work state — drives PT slabs and LWF frequency (india-payroll). */
  employmentState?: string | null
  /** EPF Universal Account Number. */
  uan?: string | null
  /** ESIC IP number. */
  esicNumber?: string | null
  gender?: 'Female' | 'Male' | 'Other' | null
  /** Income-tax regime for the TDS projection. */
  taxRegime?: 'new' | 'old' | null
  epfApplicable?: boolean | null
  lwfExempt?: boolean | null
  /** Voluntary Provident Fund — extra monthly employee contribution. */
  vpfAmount?: number | null
  active?: boolean
  basicSalary: number
  allowances: PayrollEarning[]
  deductions: PayrollDeduction[]
  tenant?: number | null
}

export interface PayrollGroup {
  id: number
  name: string
  frequency: 'MONTHLY' | 'WEEKLY' | 'FORTNIGHTLY' | 'FOUR_WEEKLY'
  periodsPerYear: number
  fiscalYear: number | null
  active: boolean
  tenant?: number | null
}

export type PayrollRunStatus = 'draft' | 'calculated' | 'posted' | 'void'

export interface PayrollRun {
  id: number
  batchNumber: string
  approvalStatus: 'Draft' | 'Submitted' | 'Approved' | 'Rejected'
  varianceReview: boolean
  runNumber: string
  /** Pay period, YYYY-MM. */
  period: string
  /** Pay / journal date, YYYY-MM-DD. */
  payDate: string
  status: PayrollRunStatus
  lines: PayrollRunLine[]
  grossPay: number
  totalDeductions: number
  netPay: number
  expenseAccount?: number | Account | null
  paymentAccount?: number | Account | null
  employerContributions?: PayrollEmployerContribution[]
  statutoryExpenseAccount?: number | Account | null
  journalEntry?: number | null
  postedAt?: string
  postedBy?: string
  voidedAt?: string
  tenant?: number | null
}

/** Per-line India-payroll snapshot stored on a run (register reports read it). */
export interface PayrollStatutorySnapshot {
  pfWage?: number
  esiWage?: number
  epf?: {
    cappedWage: number
    employee: number
    eps: number
    employerEpf: number
    edli: number
    admin: number
  }
  esi?: { covered: boolean; ceiling: number; employee: number; employer: number }
  pt?: number
  lwf?: { employee: number; employer: number }
  tds?: number
}

/** Run-level employer statutory contribution accrued on post. */
export interface PayrollEmployerContribution {
  label: string
  amount: number
  account?: number | Account | null
}

/** /globals/payroll-settings — supports Nepal (SSF/PF/CIT) and India (EPF/ESIC/PT/LWF/TDS). */
export interface PayrollSettings {
  country?: 'Nepal' | 'India'
  // Nepal
  ssfEnabled?: boolean
  pfEnabled?: boolean
  citEnabled?: boolean
  ssfRate?: number
  pfRate?: number
  ssfMinBasic?: number
  ssfNumber?: string | null
  pfNumber?: string | null
  panNumber?: string | null
  ssfPayableAccount?: number | Account | null
  pfPayableAccount?: number | Account | null
  citPayableAccount?: number | Account | null
  // India (kept for backward compatibility)
  epfEnabled?: boolean
  esicEnabled?: boolean
  professionalTaxEnabled?: boolean
  lwfEnabled?: boolean
  tdsEnabled?: boolean
  esiNumber?: string | null
  lwfNumber?: string | null
  defaultEmploymentState?: string | null
  epfPayableAccount?: number | Account | null
  epsPayableAccount?: number | Account | null
  edliPayableAccount?: number | Account | null
  esicPayableAccount?: number | Account | null
  ptPayableAccount?: number | Account | null
  lwfPayableAccount?: number | Account | null
  tdsPayableAccount?: number | Account | null
  statutoryExpenseAccount?: number | Account | null
}

export interface PayrollRunLine {
  employee?: number | Employee | null
  /** Employee code snapshot at run time. */
  empCode?: string
  name: string
  basic: number
  allowances: PayrollEarning[]
  gross: number
  deductions: PayrollDeduction[]
  net: number
  statutory?: PayrollStatutorySnapshot | null
}


// ── Consolidated Trial Balance (Phase 5.2.1/5.2.2) ──────────────────

export interface ConsolidatedSourceAccount {
  id: number
  code?: string | null
  name?: string | null
  tenant?: number | string | { id: number | string } | null
  openingDebit?: number
  openingCredit?: number
  periodDebit?: number
  periodCredit?: number
  closingDebit?: number
  closingCredit?: number
}

export interface ConsolidatedTemplateAccount {
  id: number
  code?: string | null
  name?: string | null
  type?: string | null
  group?: number | string | { id: number | string } | null
}

export interface ConsolidatedMappedRow {
  templateAccount: ConsolidatedTemplateAccount
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
  sourceAccounts: ConsolidatedSourceAccount[]
}

export interface ConsolidatedAccountRef {
  id: number
  code?: string | null
  name?: string | null
  type?: string | null
  tenant?: number | string | { id: number | string } | null
}

export interface ConsolidatedUnmappedAccount {
  account: ConsolidatedAccountRef
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
}

export type ConsolidatedExceptionType = 'inactive-mapping' | 'invalid-mapping'

export interface ConsolidatedException {
  type: ConsolidatedExceptionType
  account: ConsolidatedAccountRef
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
}

export interface ConsolidatedTotalsBucket {
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
}

export interface ConsolidatedTrialBalanceTotals {
  mapped: ConsolidatedTotalsBucket
  unmapped: ConsolidatedTotalsBucket
  exceptions: ConsolidatedTotalsBucket
  all: ConsolidatedTotalsBucket
}

export interface ConsolidatedTenantTotal extends ConsolidatedTotalsBucket {
  tenant: number | string
}

export interface ConsolidatedMetadata {
  parentTenant: number | string
  selectedTenants: Array<number | string>
  branchTenants: Array<number | string>
  fiscalYear: number | string | null
  from: string | null
  to: string | null
  generatedAt: string
}

export interface ConsolidatedTrialBalanceResponse {
  consolidated: {
    mapped: ConsolidatedMappedRow[]
    unmapped: ConsolidatedUnmappedAccount[]
    exceptions: ConsolidatedException[]
    totals: ConsolidatedTrialBalanceTotals
    balanced: boolean
  }
  perTenant: ConsolidatedTenantTotal[]
  branchComparison: ConsolidatedTenantTotal[] | null
  integrityWarnings: string[]
  reconciled: boolean
  metadata: ConsolidatedMetadata
}

// ---------------------------------------------------------------------------
// Phase 5.3.2 — consolidated financial statements (Balance Sheet + P&L)
// ---------------------------------------------------------------------------

export type ConsolidatedStatementSection =
  | 'current_asset'
  | 'non_current_asset'
  | 'contra_asset'
  | 'current_liability'
  | 'non_current_liability'
  | 'equity_capital'
  | 'equity_retained_earnings'
  | 'equity_accumulated_fund'
  | 'equity_other'
  | 'income'
  | 'contra_income'
  | 'cost_of_sales'
  | 'contra_cost_of_sales'
  | 'operating_expense'
  | 'other_income'
  | 'other_expense'

export interface ConsolidatedStatementAccountRef {
  id: number | null
  code?: string | null
  name: string | Record<string, unknown>
}

export interface ConsolidatedStatementRow {
  key: string
  account: ConsolidatedStatementAccountRef | null
  section: ConsolidatedStatementSection | null
  statement: 'balance-sheet' | 'income-statement' | null
  contra: boolean
  normalBalance: 'debit' | 'credit'
  debit: number
  credit: number
  amount: number
  mapped: boolean
  source: string
  requiresReview: boolean
  accountIds: number[]
  tenants: number[]
}

export interface ConsolidatedStatementSectionBlock {
  section: ConsolidatedStatementSection
  label: string
  isContra: boolean
  total: number
  rows: ConsolidatedStatementRow[]
}

export interface ConsolidatedStatementScopeTenant {
  id: number
  name: string | Record<string, unknown>
  code?: string | null
  type?: string | null
  isNonProfit: boolean
  role: 'parent' | 'branch'
}

export interface ConsolidatedStatementScope {
  parentTenant: { id: number; name: string | Record<string, unknown>; code?: string | null }
  tenants: ConsolidatedStatementScopeTenant[]
  model: 'commercial' | 'non_profit' | 'mixed'
  mixedModel: boolean
  modelGroups: Array<{
    model: 'commercial' | 'non_profit'
    isNonProfit: boolean
    tenantIds: number[]
  }>
  branchFilter: number | null
}

export interface ConsolidatedStatementPeriod {
  fiscalYearId?: number | string | null
  fiscalYearLabel?: string | null
  from: string | null
  to: string | null
  fyStart: string | null
  asOf: string | null
}

export interface ConsolidatedStatementException {
  type:
    | 'unmapped-account'
    | 'inactive-mapping'
    | 'invalid-mapping'
    | 'mapping-scope-mismatch'
    | 'classification-unresolved'
    | 'classifier-fallback'
  account: ConsolidatedStatementAccountRef | null
  tenant: number | null
  amount?: number
  message: string
}

export interface ConsolidatedStatementDisclosures {
  interBranchElimination: {
    status: 'deferred'
    detectedTransferEntries: number
    grossTransferAmount: number
    note: string
  }
  mixedModel: {
    mixed: boolean
    model: 'commercial' | 'non_profit' | 'mixed'
    groups: ConsolidatedStatementScope['modelGroups']
    note: string | null
  }
  openingBalances: Record<string, unknown>
  modelBasisNote: string
}

export interface ConsolidatedProfitLossResponse {
  statement: 'profit-loss'
  financialStatement: 'income-statement'
  scope: ConsolidatedStatementScope
  period: ConsolidatedStatementPeriod
  sections: Record<string, ConsolidatedStatementSectionBlock>
  totals: {
    income: number
    contraIncome: number
    netIncome: number
    costOfSales: number
    contraCostOfSales: number
    netCostOfSales: number
    grossProfit: number
    operatingExpense: number
    operatingResult: number
    otherIncome: number
    otherExpense: number
    netProfit: number
  }
  exceptions: ConsolidatedStatementException[]
  unclassified: ConsolidatedStatementRow[]
  disclosures: ConsolidatedStatementDisclosures
  integrityWarnings: string[]
  reconciled: boolean
  metadata: { generatedAt: string; engineVersion: string }
}

export interface ConsolidatedBalanceSheetResponse {
  statement: 'balance-sheet'
  financialStatement: 'balance-sheet'
  scope: ConsolidatedStatementScope
  period: ConsolidatedStatementPeriod
  sections: Record<string, ConsolidatedStatementSectionBlock>
  totals: {
    currentAssets: number
    nonCurrentAssets: number
    contraAssets: number
    netAssets: number
    assets: number
    liabilities: number
    currentLiabilities: number
    nonCurrentLiabilities: number
    equity: number
    currentYearResult: number
    totalEquity: number
    liabilitiesAndEquity: number
  }
  resultBasis: {
    fromFiscalYearStart: string | null
    asOf: string | null
    basis: 'fiscal-year-to-date' | 'all-posted-to-date'
    preClosingResult: number
    closingPostedWithinScope: boolean
    currentYearResult: number
  }
  exceptions: ConsolidatedStatementException[]
  unclassified: ConsolidatedStatementRow[]
  unclassifiedTotals: { debit: number; credit: number }
  disclosures: ConsolidatedStatementDisclosures
  integrityWarnings: string[]
  balanced: boolean
  reconciled: boolean
  metadata: { generatedAt: string; engineVersion: string }
}

/* ─── Donation & membership module extensions ───────────────────────
 * Canonical shapes live in `lib/donations.ts` / `lib/membership.ts`; these
 * aliases give pages one import surface and keep the API contract visible
 * alongside the rest of the SPA types. */
export type { Donor, DonorType, DonorStatus } from './donations'
export type {
  DonationDocument,
  DonationInfo,
  DonationInKind,
  DonationRow,
  DocApproval,
  FundRecord,
  FundBalance,
  FundLedgerRow,
} from './donations'
export type {
  MemberRecord,
  MembershipCategory,
  MembershipFeeSchedule,
  MembershipTransaction,
} from './membership'
