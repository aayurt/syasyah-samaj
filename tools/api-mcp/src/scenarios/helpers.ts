/**
 * Scenario helpers. Shared primitives keep each scenario focused on the
 * business behaviour it documents rather than on setup mechanics.
 */

import { config } from '../config.js'
import { round2 } from '../types.js'
import type { ScenarioContext } from '../runner/types.js'

/** Seeded default chart-of-accounts codes (src/utilities/defaultChartOfAccounts.ts). */
export const ACC = {
  cash: '1001',
  pettyCash: '1002',
  bank: '1101',
  receivable: '1201',
  inventory: '1301',
  prepaid: '1401',
  fixedAsset: '1501',
  accumulatedDepreciation: '1502',
  payable: '2001',
  vatPayable: '2101',
  accruedExpenses: '2201',
  capital: '3001',
  retainedEarnings: '3101',
  sales: '4001',
  serviceIncome: '4101',
  otherIncome: '4201',
  membershipIncome: '4301',
  donationIncome: '4401',
  cogs: '5001',
  salary: '5101',
  rent: '5201',
  utilities: '5301',
  officeSupplies: '5401',
  depreciation: '5501',
  otherExpenses: '5601',
  salesReturns: '5701',
} as const

export interface FiscalYearSpec {
  bsYear: number
  startDate: string
  endDate: string
  label: string
}

/**
 * Fiscal year containing `date` (Nepal practice: Shrawan 1 ≈ 17 July).
 * The BS year is derived the way the application derives it from the AD start
 * date so the pair stays internally consistent when years are chained.
 */
export function fiscalYearFor(date: Date): FiscalYearSpec {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()
  const startYear = month > 7 || (month === 7 && day >= 17) ? year : year - 1
  // BS year for a Shrawan-starting Nepali fiscal year (e.g. 2026 AD → 2083 BS).
  const bsYear = startYear + 57
  return {
    bsYear,
    startDate: `${startYear}-07-17`,
    endDate: `${startYear + 1}-07-16`,
    label: `${bsYear}-${String((bsYear + 1) % 100).padStart(2, '0')}`,
  }
}

export interface TenantSetup {
  orgId: string
  orgName: string
  orgCode: string
  fiscalYear: FiscalYearSpec
  fiscalYearId: string
  date: string
}

/** Create an isolated organization with a seeded chart of accounts and one active fiscal year. */
export async function setupTenant(
  ctx: ScenarioContext,
  options: {
    label?: string
    organisationType?: string
    modules?: Record<string, boolean>
    nonProfit?: boolean
    vatEnabled?: boolean
    date?: string
  } = {},
): Promise<TenantSetup> {
  const org = await ctx.createOrganization({
    name: `${config.safety.testOrgPrefix} ${options.label ?? ctx.scenarioId} ${ctx.runId}`,
    organisationType: options.organisationType,
    modules: options.modules,
    nonProfit: options.nonProfit,
    vatEnabled: options.vatEnabled,
    seedChart: true,
  })
  const date = options.date ?? ctx.today()
  const fiscalYear = fiscalYearFor(new Date(`${date}T00:00:00`))
  const fy = await ctx.data<{ id?: unknown }>('setup_fiscal_year', {
    tenantId: org.id,
    bsYear: fiscalYear.bsYear,
    startDate: fiscalYear.startDate,
    endDate: fiscalYear.endDate,
    makeActive: true,
  })
  const fiscalYearId = String(fy.id ?? '')
  if (!fiscalYearId) throw new Error('setup_fiscal_year did not return an id')
  ctx.record({ kind: 'fiscal-year', id: fiscalYearId, label: fiscalYear.label })
  return {
    orgId: org.id,
    orgName: org.name,
    orgCode: org.code,
    fiscalYear,
    fiscalYearId,
    date,
  }
}

/**
 * Point the shared billing-settings global at the test organization's accounts
 * for the duration of `fn`, restoring the previous values afterwards (also when
 * `fn` throws). Posting documents requires these defaults.
 */
export async function withBillingSettings<T>(
  ctx: ScenarioContext,
  tenantId: string,
  fn: () => Promise<T>,
  accounts: Record<string, string> = {
    receivableAccount: ACC.receivable,
    payableAccount: ACC.payable,
    revenueAccount: ACC.sales,
    expenseAccount: ACC.otherExpenses,
    taxAccount: ACC.vatPayable,
    cashAccount: ACC.cash,
    bankAccount: ACC.bank,
    pettyCashAccount: ACC.pettyCash,
    membershipFeeAccount: ACC.membershipIncome,
    donationAccount: ACC.donationIncome,
    inventoryAccount: ACC.inventory,
    cogsAccount: ACC.cogs,
    returnsAccount: ACC.salesReturns,
    depreciationAccount: ACC.depreciation,
    accumulatedDepreciationAccount: ACC.accumulatedDepreciation,
    fixedAssetCostAccount: ACC.fixedAsset,
  },
  policies?: {
    donationPolicy?: Record<string, string | number | boolean | null>
    membershipPolicy?: Record<string, string | number | boolean | null>
  },
): Promise<T> {
  const current = await ctx.data<{
    snapshot: {
      capturedAt: string
      accounts: Record<string, string | null>
      policies?: Record<string, Record<string, unknown> | null>
    }
  }>('get_billing_settings')
  const snapshot = current.snapshot
  // Test organizations are central companies, so policy account mappings from
  // the global settings would otherwise leak into them and fail account
  // integrity. Clear every account-valued policy field unless the scenario
  // supplies its own mapping (partial maps are merged onto the cleared state).
  const clearedPolicies = {
    donationPolicy: {
      unrestrictedIncomeAccount: null,
      restrictedIncomeAccount: null,
      deferredLiabilityAccount: null,
      refundableAdvanceAccount: null,
      inKindAssetCostAccount: null,
      inKindExpenseAccount: null,
      ...(policies?.donationPolicy ?? {}),
    },
    membershipPolicy: {
      deferredMembershipIncomeAccount: null,
      membershipFeeIncomeAccount: null,
      membershipDiscountAccount: null,
      ...(policies?.membershipPolicy ?? {}),
    },
  }
  await ctx.data('configure_billing_settings', {
    tenantId,
    accounts,
    ...clearedPolicies,
  })
  try {
    return await fn()
  } finally {
    await ctx.data('restore_billing_settings', { snapshot })
    ctx.note('Billing settings restored to the pre-run snapshot.')
  }
}

export interface InvoiceInput {
  tenantId: string
  partyId: string
  date: string
  net: number
  docType?: 'sales-invoice' | 'purchase-invoice'
  accountCode?: string
  taxRate?: number
  taxCode?: string
  description?: string
}

/**
 * Create + post a tax-bearing invoice. Returns ids, the app-computed totals and
 * the raw inputs needed for independent expectation calculation.
 */
export async function postInvoice(ctx: ScenarioContext, input: InvoiceInput): Promise<{
  id: string
  journalEntryId: string | null
  net: number
  tax: number
  gross: number
  taxRate: number
}> {
  const docType = input.docType ?? 'sales-invoice'
  const taxRate = input.taxRate ?? 0
  const accountCode = input.accountCode ?? ACC.sales
  const created = await ctx.data<{
    id: string
    netTotal: number
    taxTotal: number
    grossTotal: number
    posted: boolean
    journalEntry?: { id?: unknown } | null
  }>('create_document', {
    tenantId: input.tenantId,
    docType,
    date: input.date,
    partyId: input.partyId,
    lines: [
      {
        description: input.description ?? 'Scenario line',
        accountCode,
        qty: 1,
        rate: input.net,
        amount: input.net,
      },
    ],
    // The legacy single-rate `taxRate` path posts VAT correctly and keeps the
    // routine scenarios focused on their own subject. The multi-tax
    // `taxes[]` path is covered by MULTITAX-POSTING in the sales scenario.
    ...(taxRate > 0 ? { taxRate } : {}),
    autoPost: false,
  })
  const id = String(created.id)
  ctx.record({ kind: 'document', id, label: `${docType} ${input.net}`, note: `scenario ${ctx.scenarioId}` })
  const posted = await ctx.data<{
    id: string
    number: string
    journalEntry?: { id?: unknown } | null
    grossTotal: number
    netTotal: number
    taxTotal: number
  }>('post_document', { tenantId: input.tenantId, documentId: id })
  const journalEntryId = posted.journalEntry?.id ? String(posted.journalEntry.id) : null
  if (journalEntryId) ctx.record({ kind: 'journal-entry', id: journalEntryId, label: `${docType} posting` })
  return {
    id,
    journalEntryId,
    net: input.net,
    tax: round2((input.net * taxRate) / 100),
    gross: round2(input.net + (input.net * taxRate) / 100),
    taxRate,
  }
}

/** Create and post a balanced journal entry. */
export async function postJournal(
  ctx: ScenarioContext,
  input: {
    tenantId: string
    date: string
    narration: string
    lines: Array<{ accountCode: string; debit?: number; credit?: number; memo?: string }>
  },
): Promise<{ id: string }> {
  const created = await ctx.data<{ id: string }>('create_journal_entry', {
    tenantId: input.tenantId,
    date: input.date,
    narration: input.narration,
    status: 'posted',
    lines: input.lines,
  })
  ctx.record({ kind: 'journal-entry', id: created.id, label: input.narration })
  return created
}

/** The latest values the reports endpoint returns for a tenant + fiscal year. */
export async function readReports(
  ctx: ScenarioContext,
  tenantId: string,
  fiscalYearId: string,
): Promise<{
  trialBalance: Record<string, unknown>
  profitAndLoss: Record<string, unknown>
  balanceSheet: Record<string, unknown>
  cashFlow: Record<string, unknown>
}> {
  const [tb, pl, bs, cf] = await Promise.all([
    ctx.data<Record<string, unknown>>('get_trial_balance', { tenantId, fiscalYearId }),
    ctx.data<Record<string, unknown>>('get_profit_and_loss', { tenantId, fiscalYearId }),
    ctx.data<Record<string, unknown>>('get_balance_sheet', { tenantId, fiscalYearId }),
    ctx.data<Record<string, unknown>>('get_cash_flow', { tenantId, fiscalYearId }).catch(() => ({} as Record<string, unknown>)),
  ])
  return {
    trialBalance: (tb.trialBalance ?? tb) as Record<string, unknown>,
    profitAndLoss: (pl.profitAndLoss ?? pl) as Record<string, unknown>,
    balanceSheet: (bs.balanceSheet ?? bs) as Record<string, unknown>,
    cashFlow: (cf.cashFlow ?? cf) as Record<string, unknown>,
  }
}

/** Numeric helper for report fields that may be nested or stringified. */
export function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback
}

export function approxEqual(a: number, b: number, tolerance = 0.01): boolean {
  return Math.abs(a - b) <= tolerance
}

/** Pull a balance for an account code out of a trial-balance/tree response. */
export function findAccountBalance(
  report: unknown,
  code: string,
): { debit: number; credit: number; balance: number; found: boolean } {
  let found: { debit: number; credit: number; balance: number; found: boolean } = {
    debit: 0,
    credit: 0,
    balance: 0,
    found: false,
  }
  const walk = (node: unknown): void => {
    if (!node) return
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (typeof node !== 'object') return
    const record = node as Record<string, unknown>
    const nestedAccount = record.account as Record<string, unknown> | undefined
    const nodeCode = String(record.code ?? record.accountCode ?? nestedAccount?.code ?? '')
    if (nodeCode === code) {
      found = {
        debit: num(record.debit ?? record.totalDebit),
        credit: num(record.credit ?? record.totalCredit),
        balance: num(record.balance ?? (record.balance === undefined ? num(record.debit) - num(record.credit) : 0)),
        found: true,
      }
      return
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === 'object') walk(value)
    }
  }
  walk(report)
  return found
}

/** Depth-first search for the first numeric value under one of `names`. */
export function findNumber(root: unknown, names: string[]): number | null {
  let result: number | null = null
  const wanted = new Set(names.map((name) => name.toLowerCase()))
  const walk = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false
    if (Array.isArray(node)) {
      for (const item of node) if (walk(item)) return true
      return false
    }
    const record = node as Record<string, unknown>
    for (const [key, value] of Object.entries(record)) {
      if (wanted.has(key.toLowerCase()) && (typeof value === 'number' || typeof value === 'string')) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
          result = parsed
          return true
        }
      }
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === 'object' && walk(value)) return true
    }
    return false
  }
  walk(root)
  return result
}

/** Tolerantly read the app trial balance. */
export function trialBalanceTotals(data: Record<string, unknown>): {
  debit: number
  credit: number
  balanced: boolean | null
} {
  const totals = (data.totals ?? {}) as Record<string, unknown>
  return {
    debit: num(totals.debit),
    credit: num(totals.credit),
    balanced: typeof data.balanced === 'boolean' ? data.balanced : null,
  }
}

/** Read app P&L totals. */
export function profitLossTotals(data: Record<string, unknown>): {
  income: number
  expense: number
  netProfit: number
} {
  const totals = (data.totals ?? {}) as Record<string, unknown>
  return {
    income: num(totals.income ?? totals.revenue),
    expense: num(totals.expense ?? totals.expenses),
    netProfit: num(totals.netProfit ?? totals.netIncome),
  }
}

/**
 * Run the independent validation engine and helper comparisons for one
 * organization, and return the structured result. `expectations` are computed
 * by the scenario from the raw inputs it created — never copied from the API.
 */
export async function runValidation(
  ctx: ScenarioContext,
  tenantId: string,
  fiscalYearId: string | null,
  expectations: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const result = await ctx.data<Record<string, unknown>>('validate_accounting', {
    tenantId,
    ...(fiscalYearId ? { fiscalYearId } : {}),
    ...(Object.keys(expectations).length ? { expectations } : {}),
  })
  return result
}

/** Read one account's debit/credit straight from the app trial balance. */
export async function accountTotals(
  ctx: ScenarioContext,
  tenantId: string,
  fiscalYearId: string,
  code: string,
): Promise<{ debit: number; credit: number; found: boolean }> {
  const tb = await ctx.data<Record<string, unknown>>('get_trial_balance', { tenantId, fiscalYearId })
  const data = (tb.trialBalance ?? tb) as Record<string, unknown>
  const match = findAccountBalance(data, code)
  return { debit: match.debit, credit: match.credit, found: match.found }
}
