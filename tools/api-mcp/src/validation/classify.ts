/**
 * Explicit account classification for the independent statements.
 *
 * The engine NEVER calls the application's report grouping code. It derives
 * presentation buckets only from fields carried on the chart of accounts
 * (`statementSection`, `financialStatement`, `type`, `normalBalance`) and from
 * documented name heuristics where the chart is unclassified. Anything that
 * cannot be classified is reported — never silently dropped.
 */

import type { AccountInfo } from './contract.js'
import { defaultNormalForType, naturalBalance, round2 } from './util.js'

export type PnlBucket =
  | 'revenue'
  | 'contra_revenue'
  | 'cost_of_sales'
  | 'contra_cost_of_sales'
  | 'operating_expense'
  | 'other_income'
  | 'other_expense'

export type BalanceSheetBucket =
  | 'current_asset'
  | 'non_current_asset'
  | 'contra_asset'
  | 'current_liability'
  | 'non_current_liability'
  | 'equity'

export type ClassificationBasis =
  | 'statementSection'
  | 'financialStatement'
  | 'accountType'
  | 'nameHeuristic'
  | 'unknown'

export interface AccountClassification {
  /** Which statement the account belongs on. */
  statement: 'balance-sheet' | 'income-statement' | 'unknown'
  /** P&L bucket when `statement === 'income-statement'`. */
  pnlBucket: PnlBucket | null
  /** Balance-sheet bucket when `statement === 'balance-sheet'`. */
  bsBucket: BalanceSheetBucket | null
  /** True when the account reduces its natural parent section (contra). */
  contra: boolean
  /** How the classification was decided. */
  basis: ClassificationBasis
  /** Human note when the classification rests on a fallback. */
  note?: string
}

const BS_SECTION_MAP: Record<string, AccountClassification> = {
  current_asset: cls('balance-sheet', null, 'current_asset', false, 'statementSection'),
  non_current_asset: cls('balance-sheet', null, 'non_current_asset', false, 'statementSection'),
  contra_asset: cls('balance-sheet', null, 'contra_asset', true, 'statementSection'),
  current_liability: cls('balance-sheet', null, 'current_liability', false, 'statementSection'),
  non_current_liability: cls('balance-sheet', null, 'non_current_liability', false, 'statementSection'),
  equity_capital: cls('balance-sheet', null, 'equity', false, 'statementSection'),
  equity_retained_earnings: cls('balance-sheet', null, 'equity', false, 'statementSection'),
  equity_accumulated_fund: cls('balance-sheet', null, 'equity', false, 'statementSection'),
  equity_other: cls('balance-sheet', null, 'equity', false, 'statementSection'),
}

const PNL_SECTION_MAP: Record<string, AccountClassification> = {
  income: cls('income-statement', 'revenue', null, false, 'statementSection'),
  contra_income: cls('income-statement', 'contra_revenue', null, true, 'statementSection'),
  cost_of_sales: cls('income-statement', 'cost_of_sales', null, false, 'statementSection'),
  contra_cost_of_sales: cls('income-statement', 'contra_cost_of_sales', null, true, 'statementSection'),
  operating_expense: cls('income-statement', 'operating_expense', null, false, 'statementSection'),
  other_income: cls('income-statement', 'other_income', null, false, 'statementSection'),
  other_expense: cls('income-statement', 'other_expense', null, false, 'statementSection'),
}

function cls(
  statement: AccountClassification['statement'],
  pnlBucket: PnlBucket | null,
  bsBucket: BalanceSheetBucket | null,
  contra: boolean,
  basis: ClassificationBasis,
  note?: string,
): AccountClassification {
  return { statement, pnlBucket, bsBucket, contra, basis, ...(note ? { note } : {}) }
}

function normaliseSection(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function normaliseType(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

/**
 * Classify one chart-of-accounts row.
 *
 * Precedence:
 *  1. `statementSection` (the app's own presentation taxonomy stored on the
 *     account — using the stored field value is data, not copied report code);
 *  2. `financialStatement` (balance-sheet vs income-statement) + account type;
 *  3. account `type` alone (+ `normalBalance` for contra-asset detection);
 *  4. documented name heuristic for cost-of-sales accounts that are typed
 *     `expense` but carry no section — the classification is still flagged as
 *     heuristic so the caller can surface it as an ambiguity;
 *  5. unknown (reported).
 */
export function classifyAccount(account: AccountInfo): AccountClassification {
  const section = normaliseSection(account.statementSection)
  if (section) {
    const mapped = BS_SECTION_MAP[section] ?? PNL_SECTION_MAP[section]
    if (mapped) return mapped
    return cls('unknown', null, null, false, 'unknown', `Unrecognised statementSection "${account.statementSection}"`)
  }

  const statement = normaliseSection(account.financialStatement)
  const type = normaliseType(account.type)
  const normal = (account.normalBalance ?? '').toLowerCase()

  if (statement === 'balance_sheet') {
    const bucket = bsBucketForType(type, normal)
    if (bucket) {
      return cls('balance-sheet', null, bucket, bucket === 'contra_asset', 'financialStatement', 'No statementSection; classified from financialStatement + type')
    }
  }
  if (statement === 'income_statement') {
    const bucket = pnlBucketForType(type, account)
    if (bucket) {
      return cls('income-statement', bucket, null, bucket === 'contra_revenue' || bucket === 'contra_cost_of_sales', 'financialStatement', 'No statementSection; classified from financialStatement + type')
    }
  }

  const bsBucket = bsBucketForType(type, normal)
  if (bsBucket) {
    return cls('balance-sheet', null, bsBucket, bsBucket === 'contra_asset', 'accountType', 'No statementSection/financialStatement; classified from account type')
  }

  const pnlBucket = pnlBucketForType(type, account)
  if (pnlBucket) {
    return cls(
      'income-statement',
      pnlBucket,
      null,
      pnlBucket === 'contra_revenue' || pnlBucket === 'contra_cost_of_sales',
      pnlBucket === 'cost_of_sales' || pnlBucket === 'contra_cost_of_sales' ? 'nameHeuristic' : 'accountType',
      pnlBucket === 'cost_of_sales' || pnlBucket === 'contra_cost_of_sales'
        ? 'No statementSection; cost-of-sales inferred from the account name — verify'
        : 'No statementSection/financialStatement; classified from account type',
    )
  }

  return cls('unknown', null, null, false, 'unknown', `Unclassifiable account type "${account.type}"`)
}

function bsBucketForType(type: string, normal: string): BalanceSheetBucket | null {
  switch (type) {
    case 'asset':
      return normal === 'credit' ? 'contra_asset' : 'current_asset'
    case 'liability':
      return 'current_liability'
    case 'equity':
      return 'equity'
    default:
      return null
  }
}

const COST_OF_SALES_NAME = /\bcost of (goods |sales|services )?sold\b|\bcogs\b|\bdirect (cost|labour|labor|material)\b|\bpurchases?\b/i

function pnlBucketForType(type: string, account: AccountInfo): PnlBucket | null {
  if (type === 'income') return 'revenue'
  if (type === 'expense') {
    if (COST_OF_SALES_NAME.test(account.name) || COST_OF_SALES_NAME.test(account.code)) return 'cost_of_sales'
    return 'operating_expense'
  }
  return null
}

/**
 * Contribution of one account's movement to its statement, signed so that it can
 * simply be added into the statement bucket:
 *
 * - revenue-like buckets (revenue, contra revenue, other income): credit minus
 *   debit. A debit balance on a revenue account (sales return) is therefore
 *   negative and naturally reduces revenue.
 * - expense-like buckets (cost of sales, contra cost of sales, operating
 *   expense, other expense): debit minus credit, so a credit balance on a
 *   purchase-return account naturally reduces cost of sales.
 * - balance sheet: natural orientation (assets debit-positive, L/E
 *   credit-positive).
 */
export function signedAccountAmount(account: AccountInfo, debit: number, credit: number): number {
  const classification = classifyAccount(account)
  if (classification.statement === 'income-statement') {
    const revenueLike =
      classification.pnlBucket === 'revenue' ||
      classification.pnlBucket === 'contra_revenue' ||
      classification.pnlBucket === 'other_income'
    return round2(revenueLike ? credit - debit : debit - credit)
  }
  // Balance-sheet: natural orientation (assets debit-positive, L/E credit-positive).
  return naturalBalance(account.normalBalance, debit, credit, account.type)
}

/** Cash & bank accounts are tagged by the app's `class` field. */
export function isCashOrBankAccount(account: AccountInfo): boolean {
  const cls = (account.class ?? '').toLowerCase()
  return cls === 'cash' || cls === 'bank'
}

/** Fallback cash detection used only when `class` is missing (reported, never silent). */
export function looksLikeCashAccountByName(account: AccountInfo): boolean {
  return /\bcash\b|\bbank\b/i.test(account.name)
}

/** VAT ledger account detection by name/code (the app has a single taxAccount mapping). */
export function isVatAccount(account: AccountInfo): boolean {
  return /\bvat\b|value added tax/i.test(`${account.name} ${account.code}`)
}

export function vatAccountDirection(account: AccountInfo): 'output' | 'input' | 'unknown' {
  const text = `${account.name} ${account.code}`.toLowerCase()
  if (/input|purchase|receivable|credit/.test(text)) return 'input'
  if (/output|sales|payable|debit/.test(text)) return 'output'
  return 'unknown'
}

/** Plausible inventory GL account: asset account named/coded inventory or stock. */
export function isInventoryAccount(account: AccountInfo): boolean {
  if ((account.type ?? '').toLowerCase() !== 'asset') return false
  return /inventory|stock(\s|-)?(on\s?hand|in\s?hand)?/i.test(`${account.name} ${account.code}`)
}

/** Equity accounts that look like a year-end closing / retained-result bucket. */
export function isClosingEquityAccount(account: AccountInfo): boolean {
  if ((account.type ?? '').toLowerCase() !== 'equity') return false
  return /retained|accumulated fund|current year (profit|earnings|loss|result)/i.test(`${account.name}`)
}

export function isBalanceSheetAccount(account: AccountInfo): boolean {
  return classifyAccount(account).statement === 'balance-sheet'
}

export function isPnlAccount(account: AccountInfo): boolean {
  return classifyAccount(account).statement === 'income-statement'
}

/** Normal balance implied by the account row (falls back to its type). */
export function normalOf(account: AccountInfo): 'debit' | 'credit' {
  return ((account.normalBalance ?? defaultNormalForType(account.type) ?? 'debit').toLowerCase() === 'credit' ? 'credit' : 'debit')
}
