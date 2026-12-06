/**
 * Contract between the MCP tool layer and the independent accounting
 * validation engine.
 *
 * The engine is deliberately independent of the application's report code:
 * it loads raw posted ledger data from the existing APIs and recomputes
 * balances from first principles, then compares against the application's
 * report endpoints. Implementations live in `src/validation/`.
 */

import type { CheckResult, Severity } from '../types.js'
import type { AppClient } from '../http/client.js'

export type EntryStatus = 'draft' | 'posted' | 'void' | string

export interface AccountInfo {
  id: string
  code: string
  name: string
  type: string
  class: string | null
  parentId: string | null
  groupId: string | null
  normalBalance: string | null
  statementSection: string | null
  financialStatement: string | null
  postingAllowed: boolean
  active: boolean
}

export interface FiscalYearInfo {
  id: string
  label: string
  bsYear: number | null
  startDate: string
  endDate: string
  status: string
}

export interface LedgerLine {
  entryId: string
  lineIndex: number
  date: string
  accountId: string
  debit: number
  credit: number
  entryStatus: EntryStatus
  entryNumber: string | null
  tenantId: string | null
  fiscalYearId: string | null
  isOpenBalanceEntry: boolean
  narration: string | null
  sourceDocument: string | null
}

export interface JournalEntryRecord {
  id: string
  date: string
  status: EntryStatus
  entryNumber: string | null
  tenantId: string | null
  fiscalYearId: string | null
  isOpenBalanceEntry: boolean
  narration: string | null
  sourceDocument: string | null
  linesCount: number
  totalDebit: number
  totalCredit: number
}

export interface TaxTypeRecord {
  id: string
  name: string
  rate: number
  isVat: boolean
}

export interface DocumentLineRecord {
  accountId: string | null
  itemId: string | null
  description: string | null
  quantity: number
  rate: number
  taxTypeId: string | null
  taxRate: number
  taxAmount: number
  amount: number
  isTaxInclusive: boolean
}

export interface DocumentRecord {
  id: string
  docType: string
  date: string
  status: string
  tenantId: string | null
  partyId: string | null
  subTotal: number
  taxTotal: number
  total: number
  lines: DocumentLineRecord[]
  postedAt: string | null
}

export interface StockMovementRecord {
  id: string
  itemId: string | null
  date: string
  tenantId: string | null
  qtyIn: number
  qtyOut: number
  rate: number
  value: number
  reference: string | null
  direction: string | null
}

export interface FixedAssetRecord {
  id: string
  name: string
  acquisitionDate: string | null
  acquisitionCost: number
  openingAccumulatedDepreciation: number
  usefulLifeYears: number | null
  residualValue: number
  depreciationMethod: string | null
  status: string | null
  tenantId: string | null
  disposalDate: string | null
  disposalProceeds: number | null
}

export interface OpeningBalanceRecord {
  id: string
  accountId: string | null
  fiscalYearId: string | null
  amount: number
  status: string
  postedJournalEntry: string | null
  tenantId: string | null
}

export interface AccountingDataset {
  tenantId: string
  fiscalYears: FiscalYearInfo[]
  accounts: AccountInfo[]
  entries: JournalEntryRecord[]
  lines: LedgerLine[]
  taxes: TaxTypeRecord[]
  documents: DocumentRecord[]
  stockMovements: StockMovementRecord[]
  fixedAssets: FixedAssetRecord[]
  openingBalances: OpeningBalanceRecord[]
  fetchedAt: string
  warnings: string[]
}

export interface LoadDatasetOptions {
  tenantId: string | number
  fiscalYearId?: string | number
  from?: string
  to?: string
  /** Default: posted only (voided entries are still counted for reversal checks). */
  includeDraft?: boolean
  sessionLabel?: string
  maxEntries?: number
}

export interface DateRange {
  from?: string
  to?: string
}

export interface TrialBalanceRow {
  accountId: string
  code: string
  name: string
  type: string
  debit: number
  credit: number
  balance: number
}

export interface TrialBalanceResult {
  rows: TrialBalanceRow[]
  totals: { debit: number; credit: number; difference: number }
  balanced: boolean
  checks: CheckResult[]
}

export interface StatementLine {
  key: string
  label: string
  amount: number
  accountIds?: string[]
  note?: string
}

export interface ProfitAndLossResult {
  revenue: number
  costOfSales: number
  grossProfit: number
  expenses: number
  otherIncome: number
  netProfit: number
  lines: StatementLine[]
  checks: CheckResult[]
}

export interface BalanceSheetResult {
  assets: number
  liabilities: number
  equity: number
  retainedResult: number
  totalLiabilitiesAndEquity: number
  difference: number
  lines: StatementLine[]
  checks: CheckResult[]
}

export interface CashFlowResult {
  operating: number
  investing: number
  financing: number
  netChange: number
  openingCash: number
  closingCash: number
  computedClosing: number
  classified: boolean
  unclassifiedAccounts: string[]
  lines: StatementLine[]
  checks: CheckResult[]
}

export interface VatSummaryResult {
  outputVat: number
  inputVat: number
  netPayable: number
  taxableSales: number
  taxablePurchases: number
  exemptSales: number
  documents: Array<{ id: string; docType: string; taxAmount: number; taxableAmount: number }>
  checks: CheckResult[]
}

export interface InventoryResult {
  byItem: Array<{
    itemId: string
    qtyIn: number
    qtyOut: number
    available: number
    value: number
    averageRate: number
  }>
  totalValue: number
  negativeItems: string[]
  checks: CheckResult[]
}

export interface DepreciationRow {
  assetId: string
  name: string
  cost: number
  openingAccumulated: number
  periodCharge: number
  closingAccumulated: number
  netBookValue: number
  method: string | null
}

export interface FixedAssetResult {
  rows: DepreciationRow[]
  totals: { cost: number; openingAccumulated: number; periodCharge: number; closingAccumulated: number; netBookValue: number }
  checks: CheckResult[]
}

export interface OpeningClosingResult {
  openingBalanceTotal: number
  postedOpeningTotal: number
  priorYearClosing: number | null
  currentYearOpening: number | null
  checks: CheckResult[]
  transitions: Array<Record<string, unknown>>
}

export interface ReportComparison {
  report: string
  endpoint: string
  passed: boolean
  checks: CheckResult[]
  apiValue: unknown
  independentValue: unknown
}

export interface CheckSummary {
  total: number
  passed: number
  failed: number
  bySeverity: Record<Severity, number>
  failures: CheckResult[]
}

export interface ValidationEngine {
  loadAccountingDataset(client: AppClient, options: LoadDatasetOptions): Promise<AccountingDataset>
  computeTrialBalance(dataset: AccountingDataset, range?: DateRange): TrialBalanceResult
  computeProfitAndLoss(dataset: AccountingDataset, range?: DateRange): ProfitAndLossResult
  computeBalanceSheet(dataset: AccountingDataset, range?: DateRange): BalanceSheetResult
  computeCashFlow(dataset: AccountingDataset, range?: DateRange): CashFlowResult
  computeVatSummary(dataset: AccountingDataset, range?: DateRange): VatSummaryResult
  computeInventory(dataset: AccountingDataset, range?: DateRange): InventoryResult
  computeFixedAssets(dataset: AccountingDataset, range?: DateRange): FixedAssetResult
  computeOpeningClosing(dataset: AccountingDataset, fiscalYearId?: string | number): OpeningClosingResult
  validateDoubleEntry(dataset: AccountingDataset): CheckResult[]
  reconcileLedger(dataset: AccountingDataset): CheckResult[]
  validateJournal(entry: JournalEntryRecord | Record<string, unknown>, dataset: AccountingDataset): CheckResult[]
  compareWithApiReports(
    client: AppClient,
    dataset: AccountingDataset,
    options: { range?: DateRange; fiscalYearId?: string | number; tenantId: string | number },
  ): Promise<ReportComparison[]>
  summariseChecks(checks: CheckResult[]): CheckSummary
}
