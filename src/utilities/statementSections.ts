/**
 * Phase 5.3.1 — statement section taxonomy.
 *
 * A single source of truth for how a chart-of-accounts line is presented on the
 * Balance Sheet (Statement of Financial Position) and the Profit & Loss
 * (Income & Expenditure) statement.
 *
 * This module is deliberately dependency-free so it can be imported from
 * collections, migrations, scripts and tests.
 */

export type StatementSection =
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

export type FinancialStatement = 'balance-sheet' | 'income-statement'
export type NormalBalance = 'debit' | 'credit'
export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export type ClosingRole = 'none' | 'retained_earnings' | 'accumulated_fund'

export const BALANCE_SHEET_SECTIONS: readonly StatementSection[] = [
  'current_asset',
  'non_current_asset',
  'contra_asset',
  'current_liability',
  'non_current_liability',
  'equity_capital',
  'equity_retained_earnings',
  'equity_accumulated_fund',
  'equity_other',
] as const

export const PNL_SECTIONS: readonly StatementSection[] = [
  'income',
  'contra_income',
  'cost_of_sales',
  'contra_cost_of_sales',
  'operating_expense',
  'other_income',
  'other_expense',
] as const

export const STATEMENT_SECTIONS: readonly StatementSection[] = [
  ...BALANCE_SHEET_SECTIONS,
  ...PNL_SECTIONS,
] as const

export interface StatementSectionMeta {
  /** Human label used by admin UI / reports. */
  label: string
  /** Which statement this section belongs to. */
  financialStatement: FinancialStatement
  /** The account type this section normally belongs to. */
  defaultType: AccountType
  /** Expected natural side of a positive balance in this section. */
  normalBalance: NormalBalance
  /** Contra sections reduce their parent section. */
  isContra: boolean
  /** Equity closing role implied by this section (if any). */
  closingRole?: Exclude<ClosingRole, 'none'>
  /** Whether this section is an equity section. */
  isEquity: boolean
}

export const SECTION_META: Record<StatementSection, StatementSectionMeta> = {
  current_asset: {
    label: 'Current Assets',
    financialStatement: 'balance-sheet',
    defaultType: 'asset',
    normalBalance: 'debit',
    isContra: false,
    isEquity: false,
  },
  non_current_asset: {
    label: 'Non-Current Assets',
    financialStatement: 'balance-sheet',
    defaultType: 'asset',
    normalBalance: 'debit',
    isContra: false,
    isEquity: false,
  },
  contra_asset: {
    label: 'Contra-Assets (Accumulated Depreciation / Provisions)',
    financialStatement: 'balance-sheet',
    defaultType: 'asset',
    normalBalance: 'credit',
    isContra: true,
    isEquity: false,
  },
  current_liability: {
    label: 'Current Liabilities',
    financialStatement: 'balance-sheet',
    defaultType: 'liability',
    normalBalance: 'credit',
    isContra: false,
    isEquity: false,
  },
  non_current_liability: {
    label: 'Non-Current Liabilities',
    financialStatement: 'balance-sheet',
    defaultType: 'liability',
    normalBalance: 'credit',
    isContra: false,
    isEquity: false,
  },
  equity_capital: {
    label: 'Capital',
    financialStatement: 'balance-sheet',
    defaultType: 'equity',
    normalBalance: 'credit',
    isContra: false,
    isEquity: true,
  },
  equity_retained_earnings: {
    label: 'Retained Earnings',
    financialStatement: 'balance-sheet',
    defaultType: 'equity',
    normalBalance: 'credit',
    isContra: false,
    closingRole: 'retained_earnings',
    isEquity: true,
  },
  equity_accumulated_fund: {
    label: 'Accumulated Fund',
    financialStatement: 'balance-sheet',
    defaultType: 'equity',
    normalBalance: 'credit',
    isContra: false,
    closingRole: 'accumulated_fund',
    isEquity: true,
  },
  equity_other: {
    label: 'Other Equity / Funds',
    financialStatement: 'balance-sheet',
    defaultType: 'equity',
    normalBalance: 'credit',
    isContra: false,
    isEquity: true,
  },
  income: {
    label: 'Income',
    financialStatement: 'income-statement',
    defaultType: 'income',
    normalBalance: 'credit',
    isContra: false,
    isEquity: false,
  },
  contra_income: {
    label: 'Contra-Income (Sales Returns, Discounts Allowed)',
    financialStatement: 'income-statement',
    defaultType: 'income',
    normalBalance: 'debit',
    isContra: true,
    isEquity: false,
  },
  cost_of_sales: {
    label: 'Cost of Sales',
    financialStatement: 'income-statement',
    defaultType: 'expense',
    normalBalance: 'debit',
    isContra: false,
    isEquity: false,
  },
  contra_cost_of_sales: {
    label: 'Contra-Cost of Sales (Purchase Returns, Discounts Received)',
    financialStatement: 'income-statement',
    defaultType: 'expense',
    normalBalance: 'credit',
    isContra: true,
    isEquity: false,
  },
  operating_expense: {
    label: 'Operating Expenses',
    financialStatement: 'income-statement',
    defaultType: 'expense',
    normalBalance: 'debit',
    isContra: false,
    isEquity: false,
  },
  other_income: {
    label: 'Other Income',
    financialStatement: 'income-statement',
    defaultType: 'income',
    normalBalance: 'credit',
    isContra: false,
    isEquity: false,
  },
  other_expense: {
    label: 'Other Expenses',
    financialStatement: 'income-statement',
    defaultType: 'expense',
    normalBalance: 'debit',
    isContra: false,
    isEquity: false,
  },
}

const SECTION_SET = new Set<string>(STATEMENT_SECTIONS)

export function isStatementSection(value: unknown): value is StatementSection {
  return typeof value === 'string' && SECTION_SET.has(value)
}

export function isBalanceSheetSection(section: unknown): section is StatementSection {
  return isStatementSection(section) && BALANCE_SHEET_SECTIONS.includes(section)
}

export function isIncomeStatementSection(section: unknown): section is StatementSection {
  return isStatementSection(section) && PNL_SECTIONS.includes(section)
}

export function sectionFinancialStatement(section: StatementSection): FinancialStatement {
  return SECTION_META[section].financialStatement
}

export function sectionDefaultType(section: StatementSection): AccountType {
  return SECTION_META[section].defaultType
}

export function sectionNormalBalance(section: StatementSection): NormalBalance {
  return SECTION_META[section].normalBalance
}

export function isContraSection(section: unknown): boolean {
  return isStatementSection(section) && SECTION_META[section].isContra
}

export function isEquitySection(section: unknown): boolean {
  return isStatementSection(section) && SECTION_META[section].isEquity
}

/** Closing role implied by an equity section (undefined for non-closing sections). */
export function sectionClosingRole(section: unknown): ClosingRole | undefined {
  return isStatementSection(section) ? (SECTION_META[section].closingRole ?? 'none') : undefined
}

/** The equity section expected for a closing role. */
export function expectedSectionForClosingRole(
  role: Exclude<ClosingRole, 'none'>,
): StatementSection {
  return role === 'accumulated_fund' ? 'equity_accumulated_fund' : 'equity_retained_earnings'
}

/**
 * Validate a section against the statement it claims to belong to.
 * Missing `financialStatement` is tolerated (legacy rows) — validation only
 * rejects an explicit contradiction.
 */
export function validateSectionForStatement(
  section: unknown,
  financialStatement: unknown,
): string | null {
  if (section == null || section === '') return null
  if (!isStatementSection(section)) {
    return `Unknown statement section '${String(section)}'.`
  }
  if (financialStatement == null || financialStatement === '') return null
  const expected = sectionFinancialStatement(section)
  if (financialStatement !== expected) {
    return `Statement section '${section}' belongs to '${expected}', not '${String(
      financialStatement,
    )}'.`
  }
  return null
}

/** True when a section satisfies an explicit financial statement (or no statement given). */
export function sectionCompatibleWithStatement(
  section: unknown,
  financialStatement: unknown,
): boolean {
  return validateSectionForStatement(section, financialStatement) === null
}

/**
 * Canonical statement-template seeds, one deterministic set per parent
 * accounting entity. Codes are namespaced (`STMT-*`) so they can never collide
 * with a customer chart code, and seeding is keyed on (tenant, code).
 */
export interface CanonicalStatementTemplate {
  code: string
  name: string
  type: AccountType
  statementSection: StatementSection
  financialStatement: FinancialStatement
  normalBalance: NormalBalance
  /** True for section placeholder templates that should never be posted to. */
  isSystem: boolean
}

export const CANONICAL_STATEMENT_TEMPLATES: readonly CanonicalStatementTemplate[] = [
  {
    code: 'STMT-1000',
    name: 'Current Assets (template)',
    type: 'asset',
    statementSection: 'current_asset',
    financialStatement: 'balance-sheet',
    normalBalance: 'debit',
    isSystem: true,
  },
  {
    code: 'STMT-1100',
    name: 'Non-Current Assets (template)',
    type: 'asset',
    statementSection: 'non_current_asset',
    financialStatement: 'balance-sheet',
    normalBalance: 'debit',
    isSystem: true,
  },
  {
    code: 'STMT-1190',
    name: 'Accumulated Depreciation / Contra-Assets (template)',
    type: 'asset',
    statementSection: 'contra_asset',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-2000',
    name: 'Current Liabilities (template)',
    type: 'liability',
    statementSection: 'current_liability',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-2100',
    name: 'Non-Current Liabilities (template)',
    type: 'liability',
    statementSection: 'non_current_liability',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-3000',
    name: 'Capital (template)',
    type: 'equity',
    statementSection: 'equity_capital',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-3100',
    name: 'Retained Earnings (template)',
    type: 'equity',
    statementSection: 'equity_retained_earnings',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-3200',
    name: 'Accumulated Fund (template)',
    type: 'equity',
    statementSection: 'equity_accumulated_fund',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-3900',
    name: 'Other Equity / Funds (template)',
    type: 'equity',
    statementSection: 'equity_other',
    financialStatement: 'balance-sheet',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-4000',
    name: 'Income (template)',
    type: 'income',
    statementSection: 'income',
    financialStatement: 'income-statement',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-4900',
    name: 'Sales Returns & Discounts Allowed (template)',
    type: 'income',
    statementSection: 'contra_income',
    financialStatement: 'income-statement',
    normalBalance: 'debit',
    isSystem: true,
  },
  {
    code: 'STMT-5000',
    name: 'Cost of Sales (template)',
    type: 'expense',
    statementSection: 'cost_of_sales',
    financialStatement: 'income-statement',
    normalBalance: 'debit',
    isSystem: true,
  },
  {
    code: 'STMT-5900',
    name: 'Purchase Returns & Discounts Received (template)',
    type: 'expense',
    statementSection: 'contra_cost_of_sales',
    financialStatement: 'income-statement',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-6000',
    name: 'Operating Expenses (template)',
    type: 'expense',
    statementSection: 'operating_expense',
    financialStatement: 'income-statement',
    normalBalance: 'debit',
    isSystem: true,
  },
  {
    code: 'STMT-7000',
    name: 'Other Income (template)',
    type: 'income',
    statementSection: 'other_income',
    financialStatement: 'income-statement',
    normalBalance: 'credit',
    isSystem: true,
  },
  {
    code: 'STMT-8000',
    name: 'Other Expenses (template)',
    type: 'expense',
    statementSection: 'other_expense',
    financialStatement: 'income-statement',
    normalBalance: 'debit',
    isSystem: true,
  },
] as const

/** Payload `select` options for the `statementSection` field. */
export const statementSectionOptions = STATEMENT_SECTIONS.map((value) => ({
  label: SECTION_META[value].label,
  value,
}))
