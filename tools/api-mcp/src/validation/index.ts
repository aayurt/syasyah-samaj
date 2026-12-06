/**
 * Independent accounting validation engine.
 *
 * Public entry point for the MCP validation tools and for tests. Everything in
 * this directory is pure TypeScript over the raw API dataset: no imports from
 * application source code, no database access, GET-only when a client is used.
 */

import type { AccountingDataset, CheckSummary, DateRange, LoadDatasetOptions, ValidationEngine } from './contract.js'
import type { CheckResult } from '../types.js'
import type { AppClient } from '../http/client.js'
import { loadAccountingDataset } from './load.js'
import { computeTrialBalance } from './trial-balance.js'
import { computeProfitAndLoss } from './pnl.js'
import { computeBalanceSheet } from './balance-sheet.js'
import { computeCashFlow } from './cash-flow.js'
import { computeVatSummary } from './vat.js'
import { computeInventory } from './inventory.js'
import { computeFixedAssets } from './fixed-assets.js'
import { computeOpeningClosing } from './opening-closing.js'
import { validateDoubleEntry } from './double-entry.js'
import { reconcileLedger } from './ledger.js'
import { validateJournal } from './journal.js'
import { compareWithApiReports } from './compare.js'
import { summariseChecks } from './checks.js'

export const validationEngine: ValidationEngine = {
  loadAccountingDataset,
  computeTrialBalance,
  computeProfitAndLoss,
  computeBalanceSheet,
  computeCashFlow,
  computeVatSummary,
  computeInventory,
  computeFixedAssets,
  computeOpeningClosing,
  validateDoubleEntry,
  reconcileLedger,
  validateJournal,
  compareWithApiReports,
  summariseChecks,
}

export { loadAccountingDataset }
export { computeTrialBalance }
export { computeProfitAndLoss }
export { computeBalanceSheet }
export { computeCashFlow }
export { computeVatSummary }
export { computeInventory }
export { computeFixedAssets }
export { computeOpeningClosing }
export { validateDoubleEntry }
export { reconcileLedger }
export { validateJournal }
export { compareWithApiReports }
export { summariseChecks }

export { classifyAccount, isCashOrBankAccount, isVatAccount, isInventoryAccount } from './classify.js'
export type { AccountClassification, PnlBucket, BalanceSheetBucket } from './classify.js'
export { loadAccountingDataset as loadDataset } from './load.js'

export type {
  AccountInfo,
  AccountingDataset,
  BalanceSheetResult,
  CashFlowResult,
  CheckSummary,
  DateRange,
  DepreciationRow,
  DocumentRecord,
  FiscalYearInfo,
  FixedAssetResult,
  FixedAssetRecord,
  InventoryResult,
  JournalEntryRecord,
  LedgerLine,
  LoadDatasetOptions,
  OpeningBalanceRecord,
  OpeningClosingResult,
  ProfitAndLossResult,
  ReportComparison,
  StockMovementRecord,
  TaxTypeRecord,
  TrialBalanceResult,
  TrialBalanceRow,
  ValidationEngine,
  VatSummaryResult,
} from './contract.js'

/** Convenience helper mirroring the contract's interface for ad-hoc scripts. */
export function createValidationEngine(): ValidationEngine {
  return validationEngine
}

export type { CheckResult, Severity } from '../types.js'
export type { AccountingDataset as Dataset } from './contract.js'

// Re-exported for consumers that prefer a single object entry point.
export type ValidationEngineDeps = {
  loadAccountingDataset: (client: AppClient, options: LoadDatasetOptions) => Promise<AccountingDataset>
  computeTrialBalance: (dataset: AccountingDataset, range?: DateRange) => ReturnType<typeof computeTrialBalance>
  summariseChecks: (checks: CheckResult[]) => CheckSummary
}
