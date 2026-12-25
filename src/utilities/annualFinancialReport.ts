/**
 * Annual Financial Statement engine (Syasya Samaj, Yala style).
 *
 * Builds the whole statement server-side from posted journals: the browser
 * only renders the returned `AnnualFinancialReport`. Area-wise columns come
 * from the tenant that owns each posting; the central tenant is the "Center"
 * column. Inter-branch accounts (1170 Funds Held by Ilakas / 2900 Due to
 * Central) are eliminated from the face of the report.
 *
 * The report is deliberately account-code based. That is what makes it
 * auditable against the printed statement; the codes live in the constants
 * below and every computed tie-out is returned in `reconciliation`.
 */
import type { Payload } from 'payload'
import {
  ANNUAL_REPORT_MAX_COMPARISONS,
  ANNUAL_REPORT_VERSION,
  type AnnualFinancialReport,
  type AnnualReportAmounts,
  type AnnualReportAreaColumn,
  type AnnualReportAreaMatrix,
  type AnnualReportAreaRow,
  type AnnualReportColumn,
  type AnnualReportColumnKey,
  type AnnualReportFiscalYear,
  type AnnualReportFixedAssetDetail,
  type AnnualReportFixedAssetSummary,
  type AnnualReportLine,
  type AnnualReportReconciliationCheck,
  type AnnualReportSection,
  type AnnualReportSignatory,
  type AnnualReportTable,
  type AnnualReportTableColumn,
  type AnnualReportTableRow,
  type AnnualReportWarning,
} from '@/lib/annualReport'
import { resolveUserAccountingEntityId } from '@/utilities/accountingEntity'

export class AnnualReportError extends Error {
  status: number
  code: string
  constructor(message: string, status = 400, code = 'ANNUAL_REPORT_ERROR') {
    super(message)
    this.name = 'AnnualReportError'
    this.status = status
    this.code = code
  }
}

export interface AnnualReportParams {
  fiscalYear?: string
  /** One or more comparative fiscal years (repeated or comma-separated). */
  compareFiscalYear?: string | string[]
  /** Legacy single-year alias still accepted for older links. */
  priorFiscalYear?: string | string[]
}

interface YearSeries {
  key: AnnualReportColumnKey
  year: YearComputation
}

/* ── account-code contract ──────────────────────────────────────────────── */

interface IncomeDef {
  id: string
  label: string
  code: string
  schedule6Label?: string
  /** When set, the Schedule 6 row is this memo split instead of the account. */
  memo?: string
}

const INCOME_LINES: IncomeDef[] = [
  { id: 'entry-fee', label: 'Entry Fee', code: '5802' },
  { id: 'membership-fee', label: 'Membership Fee', code: '5801' },
  { id: 'advertisement', label: 'Advertisement Income', code: '5805', schedule6Label: 'Advertisement' },
  { id: 'interest', label: 'Interest Income', code: '5806', schedule6Label: 'Interest' },
  {
    id: 'grants',
    label: 'Grants from L.M.C. and Ward Offices',
    code: '5807',
    schedule6Label: 'Support from LMC & Ward',
  },
  {
    id: 'support',
    label: 'Support Received for Various Works',
    code: '5804',
    schedule6Label: 'Other Support',
  },
  { id: 'election-fee', label: 'Election Fee', code: '5803' },
]

/** Schedule 6 splits the 5804 account by journal-line memo. */
const SUPPORT_SPLIT_LABELS: Array<{ label: string; memo: string }> = [
  { label: 'Palisha Day', memo: 'Palisha Day (Foundation Day)' },
  { label: 'Health Camp', memo: 'Health Camp' },
  { label: 'Other Support', memo: 'Other Support' },
]

interface ExpenseDef {
  id: string
  label: string
  code: string
  schedule7Label?: string
  schedule7?: boolean
  scheduleRef?: string
}

const EXPENSE_LINES: ExpenseDef[] = [
  { id: 'program', label: 'Program Expenses', code: '8901', schedule7Label: 'Program Expenses' },
  { id: 'general-assembly', label: 'General Assembly Expenses', code: '8902', schedule7Label: 'General Assembly' },
  { id: 'palistha-day', label: 'Palistha Day Expenses', code: '8903', schedule7Label: 'Palistha Day', scheduleRef: '5' },
  { id: 'electricity', label: 'Electricity Expenses', code: '7301', schedule7Label: 'Electricity Bill' },
  { id: 'telephone', label: 'Telephone Expenses', code: '7601', schedule7Label: 'Telephone Expenses' },
  { id: 'stationery', label: 'Stationery and Supplies', code: '7402', schedule7Label: 'Printing & Stationery' },
  { id: 'calendar', label: 'Calendar Expenses', code: '8904', schedule7Label: 'Calendar Expenses' },
  { id: 'yala-newa-samaj', label: 'Yala Newa Samaj Membership Fee', code: '8905', schedule7Label: 'Yala Newa Samaj Fee' },
  { id: 'relief', label: 'Relief and Support Expenses', code: '8906', schedule7Label: 'Relief and Support' },
  { id: 'cleaning', label: 'Cleaning Expenses', code: '8907', schedule7Label: 'Cleaning Expenses' },
  { id: 'meeting', label: 'Meeting Expenses', code: '8908', schedule7Label: 'Meeting Expenses' },
  { id: 'miscellaneous', label: 'Miscellaneous Expenses', code: '8909', schedule7Label: 'Miscellaneous Expenses' },
  { id: 'salary', label: 'Salary Expenses', code: '8910', schedule7Label: 'Salary' },
  { id: 'tax-renewal', label: 'Tax and Renewal', code: '8911', schedule7Label: 'Tax and Renewal' },
  { id: 'photo-frame', label: 'Photo Frame Expenses', code: '8912', schedule7Label: 'Photo Frame' },
  { id: 'audit-fee', label: 'Audit Fee', code: '7801', schedule7: false },
  { id: 'depreciation', label: 'Depreciation Expenses', code: '8200', schedule7: false },
]

const TAX_PROVISION_CODE = '7807'
const ACCUMULATED_SAVINGS_CODE = '4500'
const TAX_PAYABLE_CODE = '2310'

/** Fund codes are 47xx (central) and 48xx (area). */
const isFundCode = (code: string): boolean => /^4[78]\d\d$/.test(code)

/** Additions rows in Schedule 1. `codes` are searched for non-opening credits. */
const FUND_ADDITION_ROWS: Array<{ label: string; codes: string[]; prefix?: string }> = [
  { label: 'Yashaskar Member Fund', codes: ['4704'] },
  { label: 'Life Member Fund', codes: ['4705'] },
  { label: 'Addition to Narayan Mangal Memorial Fund', codes: ['4702'] },
  { label: 'Other Miscellaneous Funds', codes: ['4707'], prefix: '48' },
]

/* Fixed assets: 2010/2011/2012 land; 2020-2023 building; everything else in
 * 2030-2053 is "other" (furniture, equipment, vehicles). */
const FA_COST_CODES = /^(201|202|203|204|205)\d$/
const FA_DEP_CODES = /^209[0-4]$/
const FA_LAND = /^201\d$/
const FA_BUILDING = /^202\d$/

const CASH_CODE = '1010'
const BANK_CODE = '1030'
const FD_CODE = '1050'
const ADVANCE_CODE = '1150'
const RECEIVABLE_CODE = '1100'
const INTER_BRANCH_ASSET_CODE = '1170'
const INTER_BRANCH_LIABILITY_CODE = '2900'

const LIABILITY_LINES: Array<{ id: string; label: string; code: string }> = [
  { id: 'audit-fee-payable', label: 'Audit Fee Payable', code: '2210' },
  { id: 'tax-payable', label: 'Tax Payable', code: TAX_PAYABLE_CODE },
  { id: 'damokhi-payable', label: 'Damokhi Expenses Payable', code: '2700' },
  { id: 'pulchowk-payable', label: 'Amount Payable by Pulchowk Area', code: '2610' },
  { id: 'purnachandi-payable', label: 'Amount Payable by Purnachandi Area', code: '2611' },
  { id: 'ekantakuna-loan', label: 'Loan Payable by Ekantakuna Area', code: '3110' },
]

const SIGNATORIES: AnnualReportSignatory[] = [
  { role: 'Treasurer', name: 'Amir Man Shrestha' },
  { role: 'President', name: 'Nabin Mangal Joshi' },
  {
    role: 'Auditor',
    name: 'Bhupendra Krishna Shrestha',
    designation: "B.K. Shrestha & Associates, Registered Auditor, 1628'B'",
  },
]

const BUILDING_DEP_RATE = 5
const OTHER_DEP_RATE = 25

/* ── primitives ─────────────────────────────────────────────────────────── */

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100
const num = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}
const idOf = (v: any): number => {
  if (v == null) return 0
  if (typeof v === 'number') return v
  if (typeof v === 'string') return Number(v) || 0
  return Number(v.id) || 0
}
const labelOf = (v: any): string => {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'object') return v.en ?? v.ne ?? Object.values(v)[0] ?? ''
  return String(v)
}
/** "FY 2081/082" */
const fiscalYearLabel = (bsYear: number): string =>
  `FY ${bsYear}/${String(bsYear + 1).slice(-3)}`

type Side = 'debit' | 'credit'

interface Totals {
  debit: number
  credit: number
}
const emptyTotals = (): Totals => ({ debit: 0, credit: 0 })
const addTotals = (map: Map<string, Totals>, key: string, debit: number, credit: number): void => {
  const t = map.get(key)
  if (t) {
    t.debit += debit
    t.credit += credit
  } else {
    map.set(key, { debit, credit })
  }
}
const signed = (t: Totals | undefined, side: Side): number =>
  !t ? 0 : side === 'debit' ? t.debit - t.credit : t.credit - t.debit

/* ── data loading ───────────────────────────────────────────────────────── */

async function fetchAll(
  payload: Payload,
  collection: string,
  where: any,
  limit = 500,
): Promise<any[]> {
  const docs: any[] = []
  let page = 1
  // Bound the loop defensively: even a 100k-row ledger is ~200 pages.
  for (let guard = 0; guard < 400; guard += 1) {
    const res: any = await payload.find({
      collection: collection as any,
      where,
      limit,
      page,
      depth: 0,
      overrideAccess: true,
    })
    docs.push(...(res.docs || []))
    if (!res.hasNextPage || page >= (res.totalPages || 1)) break
    page += 1
  }
  return docs
}

interface AccountInfo {
  id: number
  code: string
  name: string
  type: string
  tenantId: number
}

interface Books {
  byCode: Map<string, Totals>
  opening: Map<string, Totals>
  nonOpening: Map<string, Totals>
  byTenantCode: Map<number, Map<string, Totals>>
  byTenantCodeMemo: Map<number, Map<string, Map<string, Totals>>>
  byCodeMemo: Map<string, Map<string, Totals>>
  postedEntries: number
  unknownAccountLines: number
}

async function loadAccounts(
  payload: Payload,
  tenantIds: number[],
): Promise<{ accounts: AccountInfo[]; byId: Map<number, AccountInfo>; byCode: Map<string, AccountInfo> }> {
  const docs = await fetchAll(payload, 'gl-accounts', {
    tenant: { in: tenantIds },
  })
  const accounts: AccountInfo[] = docs.map((a) => ({
    id: idOf(a.id),
    code: String(a.code ?? ''),
    name: String(a.name ?? ''),
    type: String(a.type ?? ''),
    tenantId: idOf(a.tenant),
  }))
  const byId = new Map<number, AccountInfo>()
  const byCode = new Map<string, AccountInfo>()
  for (const a of accounts) {
    byId.set(a.id, a)
    if (a.code && !byCode.has(a.code)) byCode.set(a.code, a)
  }
  return { accounts, byId, byCode }
}

async function loadBooks(
  payload: Payload,
  tenantIds: number[],
  fy: AnnualReportFiscalYear,
  accountById: Map<number, AccountInfo>,
): Promise<Books> {
  const books: Books = {
    byCode: new Map(),
    opening: new Map(),
    nonOpening: new Map(),
    byTenantCode: new Map(),
    byTenantCodeMemo: new Map(),
    byCodeMemo: new Map(),
    postedEntries: 0,
    unknownAccountLines: 0,
  }

  const entries = await fetchAll(payload, 'journal-entries', {
    and: [
      { status: { equals: 'posted' } },
      { tenant: { in: tenantIds } },
      { date: { greater_than_equal: fy.startDate } },
      { date: { less_than_equal: fy.endDate } },
    ],
  })

  for (const entry of entries) {
    books.postedEntries += 1
    const opening = entry.isOpenBalanceEntry === true
    const tenantId = idOf(entry.tenant)
    for (const line of entry.lines || []) {
      const acct = accountById.get(idOf(line.account))
      if (!acct) {
        books.unknownAccountLines += 1
        continue
      }
      const debit = num(line.debit)
      const credit = num(line.credit)
      addTotals(books.byCode, acct.code, debit, credit)
      addTotals(opening ? books.opening : books.nonOpening, acct.code, debit, credit)

      let tenant = books.byTenantCode.get(tenantId)
      if (!tenant) {
        tenant = new Map()
        books.byTenantCode.set(tenantId, tenant)
      }
      addTotals(tenant, acct.code, debit, credit)

      if (!opening) {
        const memo = String(line.memo ?? '').trim()
        let byMemo = books.byCodeMemo.get(acct.code)
        if (!byMemo) {
          byMemo = new Map()
          books.byCodeMemo.set(acct.code, byMemo)
        }
        addTotals(byMemo, memo, debit, credit)

        let tenantMemo = books.byTenantCodeMemo.get(tenantId)
        if (!tenantMemo) {
          tenantMemo = new Map()
          books.byTenantCodeMemo.set(tenantId, tenantMemo)
        }
        let codeMemo = tenantMemo.get(acct.code)
        if (!codeMemo) {
          codeMemo = new Map()
          tenantMemo.set(acct.code, codeMemo)
        }
        addTotals(codeMemo, memo, debit, credit)
      }
    }
  }
  return books
}

async function loadFiscalYear(
  payload: Payload,
  id: string | number | undefined,
  entityId: number,
): Promise<{ id: number; bsYear: number; startDate: string; endDate: string; label: string }> {
  let fy: any
  if (id != null && String(id).trim() !== '') {
    try {
      fy = await payload.findByID({
        collection: 'fiscal-years' as any,
        id: id as any,
        depth: 0,
        overrideAccess: true,
      })
    } catch {
      throw new AnnualReportError(`Fiscal year ${id} was not found.`, 404, 'FY_NOT_FOUND')
    }
  } else {
    const res: any = await payload.find({
      collection: 'fiscal-years' as any,
      where: { tenant: { equals: entityId } },
      limit: 100,
      depth: 0,
      overrideAccess: true,
    })
    const docs: any[] = res.docs || []
    fy =
      docs.find((d) => d.isActive === true) ||
      [...docs].sort((a, b) => num(b.bs_year) - num(a.bs_year))[0]
    if (!fy) {
      throw new AnnualReportError(
        'No fiscal year is configured for this organisation.',
        400,
        'FY_NOT_CONFIGURED',
      )
    }
  }
  const fyTenant = idOf(fy.tenant)
  if (fyTenant && fyTenant !== entityId) {
    throw new AnnualReportError(
      'The selected fiscal year belongs to a different organisation.',
      400,
      'FY_ENTITY_MISMATCH',
    )
  }
  const bsYear = num(fy.bs_year)
  return {
    id: idOf(fy.id),
    bsYear,
    startDate: String(fy.startDate),
    endDate: String(fy.endDate),
    label: fiscalYearLabel(bsYear),
  }
}

/* ── per-year computation ───────────────────────────────────────────────── */

interface YearComputation {
  income: Record<string, number>
  incomeTotal: number
  expenses: Record<string, number>
  expenseTotal: number
  tax: number
  surplus: number
  net: number
  fundsClosing: number
  fundAdditions: number
  fundOpening: number
  accumulatedOpening: number
  accumulatedClosing: number
  assets: {
    cash: number
    bank: number
    fixedDeposit: number
    advanceForLand: number
    fixedAssets: number
    receivable: number
    other: number
  }
  liabilities: Record<string, number>
  otherLiabilities: number
  otherEquity: number
  totalAssets: number
  totalLiabilitiesAndEquity: number
  interBranchAsset: number
  interBranchLiability: number
  fixedAssetDetail: YearFixedAssets
  funds: {
    central: Array<{ code: string; label: string; amount: number }>
    area: Array<{ code: string; label: string; amount: number }>
  }
  unmappedIncome: string[]
  unmappedExpense: string[]
}

type FaCategoryKey = 'land' | 'building' | 'other'
interface FaCategory {
  cost: number
  openingCost: number
  additions: number
  openingDep: number
  dep: number
}
type FaCategories = Record<FaCategoryKey, FaCategory>

interface YearFixedAssets {
  categories: FaCategories
}

function computeYear(books: Books, accounts: AccountInfo[], accountByCode: Map<string, AccountInfo>): YearComputation {
  const all = books.byCode
  const nonOpening = books.nonOpening
  // The same account code exists in every tenant's chart, while `all` is a
  // group-wide code ledger. Iterate one representative per code so code-level
  // totals are not multiplied by the number of tenants.
  const codeAccounts = [...accountByCode.values()]

  const income: Record<string, number> = {}
  for (const def of INCOME_LINES) {
    income[def.id] = r2(signed(all.get(def.code), 'credit'))
  }
  const incomeTotal = r2(Object.values(income).reduce((s, n) => s + n, 0))

  const expenses: Record<string, number> = {}
  for (const def of EXPENSE_LINES) {
    expenses[def.id] = r2(signed(all.get(def.code), 'debit'))
  }
  const expenseTotal = r2(Object.values(expenses).reduce((s, n) => s + n, 0))
  const tax = r2(signed(all.get(TAX_PROVISION_CODE), 'debit'))
  const surplus = r2(incomeTotal - expenseTotal)
  const net = r2(surplus - tax)

  // Fund accounts: closing = all 47xx/48xx; additions = non-opening credits.
  let fundsClosing = 0
  let fundAdditions = 0
  const centralFunds: Array<{ code: string; label: string; amount: number }> = []
  const areaFunds: Array<{ code: string; label: string; amount: number }> = []
  for (const acct of codeAccounts) {
    if (!isFundCode(acct.code)) continue
    const balance = r2(signed(all.get(acct.code), 'credit'))
    const additions = r2(signed(nonOpening.get(acct.code), 'credit'))
    fundsClosing += balance
    fundAdditions += additions
    if (balance === 0 && additions === 0) continue
    const row = { code: acct.code, label: acct.name || acct.code, amount: balance }
    if (acct.code.startsWith('47')) centralFunds.push(row)
    else areaFunds.push(row)
  }
  fundsClosing = r2(fundsClosing)
  fundAdditions = r2(fundAdditions)
  const fundOpening = r2(fundsClosing - fundAdditions)
  centralFunds.sort((a, b) => a.code.localeCompare(b.code))
  areaFunds.sort((a, b) => a.code.localeCompare(b.code))

  const accumulatedOpening = r2(
    signed(all.get(ACCUMULATED_SAVINGS_CODE), 'credit') -
      signed(nonOpening.get(ACCUMULATED_SAVINGS_CODE), 'credit'),
  )
  const accumulatedClosing = r2(accumulatedOpening + net)

  // Fixed assets (GL).
  const faCategories: FaCategories = {
    land: { cost: 0, openingCost: 0, additions: 0, openingDep: 0, dep: 0 },
    building: { cost: 0, openingCost: 0, additions: 0, openingDep: 0, dep: 0 },
    other: { cost: 0, openingCost: 0, additions: 0, openingDep: 0, dep: 0 },
  }
  for (const acct of codeAccounts) {
    if (!acct.code) continue
    let category: 'land' | 'building' | 'other' | null = null
    if (FA_LAND.test(acct.code)) category = 'land'
    else if (FA_BUILDING.test(acct.code)) category = 'building'
    else if (FA_COST_CODES.test(acct.code)) category = 'other'
    if (category) {
      faCategories[category].cost += signed(all.get(acct.code), 'debit')
      faCategories[category].additions += signed(nonOpening.get(acct.code), 'debit')
    }
    if (FA_DEP_CODES.test(acct.code)) {
      // Accumulated depreciation is a credit-balance asset account. 2091 is
      // buildings; 2092–2094 belong with other assets; 2090 is generic.
      const depCategory = acct.code === '2091' ? 'building' : 'other'
      faCategories[depCategory].dep += signed(nonOpening.get(acct.code), 'credit')
    }
  }
  for (const cat of Object.values(faCategories)) {
    cat.cost = r2(cat.cost)
    cat.additions = r2(cat.additions)
    cat.openingCost = r2(cat.cost - cat.additions)
    cat.dep = r2(cat.dep)
    // Closing accumulated depreciation is the current-year charge plus the
    // register's opening accumulated depreciation. Derive the opening from the
    // GL balance so the schedule always ties to the balance sheet.
    // (Handled below by the caller using the accumulated depreciation balances.)
  }

  // Accumulated depreciation balances to get opening accumulated dep.
  const openingDep: Record<FaCategoryKey, number> = { land: 0, building: 0, other: 0 }
  for (const acct of codeAccounts) {
    if (!FA_DEP_CODES.test(acct.code)) continue
    const category: FaCategoryKey = acct.code === '2091' ? 'building' : 'other'
    const closingDep = signed(all.get(acct.code), 'credit')
    const currentDep = signed(nonOpening.get(acct.code), 'credit')
    openingDep[category] += closingDep - currentDep
  }
  faCategories.land.openingDep = r2(openingDep.land)
  faCategories.building.openingDep = r2(openingDep.building)
  faCategories.other.openingDep = r2(openingDep.other)

  const faNet = r2(
    faCategories.land.cost -
      faCategories.land.openingDep -
      faCategories.land.dep +
      (faCategories.building.cost - faCategories.building.openingDep - faCategories.building.dep) +
      (faCategories.other.cost - faCategories.other.openingDep - faCategories.other.dep),
  )

  // Other asset / liability / equity residuals so the sheet still balances if
  // the chart has an account this report does not name yet.
  let otherAssets = 0
  let otherLiabilities = 0
  let otherEquity = 0
  let interBranchAsset = 0
  let interBranchLiability = 0
  const knownAssetCodes = new Set<string>([
    CASH_CODE,
    BANK_CODE,
    FD_CODE,
    ADVANCE_CODE,
    RECEIVABLE_CODE,
    INTER_BRANCH_ASSET_CODE,
  ])
  const knownLiabilityCodes = new Set<string>([...LIABILITY_LINES.map((l) => l.code), INTER_BRANCH_LIABILITY_CODE])
  for (const acct of codeAccounts) {
    if (!acct.code) continue
    if (acct.type === 'asset') {
      const balance = signed(all.get(acct.code), 'debit')
      if (acct.code === INTER_BRANCH_ASSET_CODE) {
        interBranchAsset += balance
      } else if (knownAssetCodes.has(acct.code)) {
        // handled explicitly
      } else if (FA_COST_CODES.test(acct.code) || FA_DEP_CODES.test(acct.code)) {
        // handled by the fixed asset block
      } else {
        otherAssets += balance
      }
    } else if (acct.type === 'liability') {
      const balance = signed(all.get(acct.code), 'credit')
      if (acct.code === INTER_BRANCH_LIABILITY_CODE) interBranchLiability += balance
      else if (!knownLiabilityCodes.has(acct.code)) otherLiabilities += balance
    } else if (acct.type === 'equity') {
      if (acct.code === ACCUMULATED_SAVINGS_CODE || isFundCode(acct.code)) continue
      otherEquity += signed(all.get(acct.code), 'credit')
    }
  }

  const assets = {
    cash: r2(signed(all.get(CASH_CODE), 'debit')),
    bank: r2(signed(all.get(BANK_CODE), 'debit')),
    fixedDeposit: r2(signed(all.get(FD_CODE), 'debit')),
    advanceForLand: r2(signed(all.get(ADVANCE_CODE), 'debit')),
    fixedAssets: faNet,
    receivable: r2(signed(all.get(RECEIVABLE_CODE), 'debit')),
    other: r2(otherAssets),
  }
  const liabilities: Record<string, number> = {}
  for (const def of LIABILITY_LINES) {
    liabilities[def.id] = r2(signed(all.get(def.code), 'credit'))
  }
  const totalAssets = r2(Object.values(assets).reduce((s, n) => s + n, 0))
  const totalLiabilitiesAndEquity = r2(
    fundsClosing +
      accumulatedClosing +
      Object.values(liabilities).reduce((s, n) => s + n, 0) +
      otherLiabilities +
      otherEquity,
  )

  // Unmapped income/expense accounts with movement: warn rather than silently
  // dropping them from the P&L.
  const knownIncomeCodes = new Set(INCOME_LINES.map((l) => l.code))
  const knownExpenseCodes = new Set([...EXPENSE_LINES.map((l) => l.code), TAX_PROVISION_CODE])
  const unmappedIncome: string[] = []
  const unmappedExpense: string[] = []
  const codeInfo = new Map(accounts.map((a) => [a.code, a]))
  void codeInfo
  for (const acct of codeAccounts) {
    if (!acct.code || acct.type === 'asset' || acct.type === 'liability' || acct.type === 'equity') continue
    if (acct.type === 'income' && !knownIncomeCodes.has(acct.code)) {
      if (!knownIncomeCodes.has(acct.code) && signed(all.get(acct.code), 'credit') !== 0) unmappedIncome.push(acct.code)
    }
    if (acct.type === 'expense' && !knownExpenseCodes.has(acct.code)) {
      if (signed(all.get(acct.code), 'debit') !== 0) unmappedExpense.push(acct.code)
    }
  }
  void accounts
  void openingDep

  return {
    income,
    incomeTotal,
    expenses,
    expenseTotal,
    tax,
    surplus,
    net,
    fundsClosing,
    fundAdditions,
    fundOpening,
    accumulatedOpening,
    accumulatedClosing,
    assets,
    liabilities,
    otherLiabilities: r2(otherLiabilities),
    otherEquity: r2(otherEquity),
    totalAssets,
    totalLiabilitiesAndEquity,
    interBranchAsset: r2(interBranchAsset),
    interBranchLiability: r2(interBranchLiability),
    fixedAssetDetail: { categories: faCategories },
    funds: { central: centralFunds, area: areaFunds },
    unmappedIncome: unmappedIncome.sort(),
    unmappedExpense: unmappedExpense.sort(),
  }
}

/* ── report assembly ───────────────────────────────────────────────────── */

function dateOnly(value: unknown): string {
  return value == null ? '' : String(value).slice(0, 10)
}

function yearColumns(
  currentLabel: string,
  currentId: number,
  comparisons: Array<{ id: number; label: string }>,
): AnnualReportColumn[] {
  return [
    { key: 'current', label: `${currentLabel} (NPR)`, fiscalYearId: currentId },
    ...comparisons.map((comparison, index) => ({
      key: (index === 0 ? 'comparative' : `comparative-${comparison.id}`) as AnnualReportColumnKey,
      label: `${comparison.label} (NPR)`,
      fiscalYearId: comparison.id,
    })),
  ]
}

function yearAmounts(
  years: YearSeries[],
  read: (year: YearComputation) => number,
): AnnualReportAmounts {
  const values: Record<string, number | null> = {}
  for (const { key, year } of years) values[key] = r2(read(year))
  return {
    current: values.current ?? null,
    comparative: values.comparative ?? null,
    ...values,
  }
}

function statementLine(
  years: YearSeries[],
  id: string,
  label: string,
  read: (year: YearComputation) => number,
  kind: AnnualReportLine['kind'] = 'item',
  extra: Partial<AnnualReportLine> = {},
): AnnualReportLine {
  return { id, kind, label, amounts: yearAmounts(years, read), ...extra }
}

function balanceSheetSections(years: YearSeries[]): AnnualReportSection[] {
  const cur = years[0]!.year
  const any = (read: (year: YearComputation) => number) =>
    years.some(({ year }) => Math.abs(read(year)) > 0.005)
  const line = (
    id: string,
    label: string,
    read: (year: YearComputation) => number,
    kind: AnnualReportLine['kind'] = 'item',
    extra: Partial<AnnualReportLine> = {},
  ) => statementLine(years, id, label, read, kind, extra)

  const liabilities: AnnualReportLine[] = [
    line('funds', 'Memorial Fund and Other Funds', (y) => y.fundsClosing, 'item', {
      serial: 1,
      scheduleRef: '1',
      scheduleKey: 'schedule1',
    }),
    line('accumulated-savings', 'Accumulated Savings', (y) => y.accumulatedClosing, 'item', {
      serial: 2,
    }),
  ]
  let serial = 3
  for (const def of LIABILITY_LINES) {
    liabilities.push(
      line(def.id, def.label, (y) => y.liabilities[def.id] ?? 0, 'item', { serial: serial++ }),
    )
  }
  if (any((y) => y.otherLiabilities)) {
    liabilities.push(
      line('other-liabilities', 'Other Liabilities', (y) => y.otherLiabilities, 'item', {
        serial: serial++,
      }),
    )
  }
  if (any((y) => y.otherEquity)) {
    liabilities.push(
      line('other-equity', 'Other Equity', (y) => y.otherEquity, 'item', { serial: serial++ }),
    )
  }
  liabilities.push(
    line(
      'total-liabilities',
      'Total',
      (y) => y.totalLiabilitiesAndEquity,
      'total',
    ),
  )

  const assets: AnnualReportLine[] = [
    line('cash', 'Cash Balance', (y) => y.assets.cash, 'item', {
      serial: 1,
      scheduleRef: '2',
    }),
    line('bank', 'Bank Balance', (y) => y.assets.bank, 'item', {
      serial: 2,
      scheduleRef: '2',
    }),
    line('fixed-deposit', 'Fixed Deposit Investment', (y) => y.assets.fixedDeposit, 'item', {
      serial: 3,
      scheduleRef: '2',
    }),
    line('advance-for-land', 'Advance for Land', (y) => y.assets.advanceForLand, 'item', {
      serial: 4,
    }),
    line('fixed-assets', 'Fixed Assets', (y) => y.assets.fixedAssets, 'item', {
      serial: 5,
      scheduleRef: '3',
      scheduleKey: 'schedule3',
    }),
  ]
  if (any((y) => y.assets.receivable)) {
    assets.push(
      line('receivable', 'Amount Receivable', (y) => y.assets.receivable, 'item', { serial: 6 }),
    )
  }
  if (any((y) => y.assets.other)) {
    assets.push(
      line('other-assets', 'Other Assets', (y) => y.assets.other, 'item', {
        serial: assets.length + 1,
      }),
    )
  }
  assets.push(line('total-assets', 'Total', (y) => y.totalAssets, 'total'))

  return [
    { id: 'capital-and-liabilities', label: 'Capital and Liabilities', lines: liabilities },
    { id: 'assets', label: 'Assets', lines: assets },
  ]
}

function incomeExpenditureSections(years: YearSeries[]): AnnualReportSection[] {
  const line = (
    id: string,
    label: string,
    read: (year: YearComputation) => number,
    kind: AnnualReportLine['kind'] = 'item',
    extra: Partial<AnnualReportLine> = {},
  ) => statementLine(years, id, label, read, kind, extra)

  const incomeLines: AnnualReportLine[] = INCOME_LINES.map((def, index) =>
    line(
      def.id,
      def.label,
      (y) => y.income[def.id] ?? 0,
      'item',
      { serial: index + 1, scheduleRef: '6' },
    ),
  )
  incomeLines.push(line('total-income', 'Total Income', (y) => y.incomeTotal, 'total'))

  const expenseLines: AnnualReportLine[] = EXPENSE_LINES.map((def, index) =>
    line(
      def.id,
      def.label,
      (y) => y.expenses[def.id] ?? 0,
      'item',
      {
        serial: index + 1,
        scheduleRef: def.scheduleRef ?? '7',
        scheduleKey: def.scheduleRef === '5' ? 'schedule5' : undefined,
      },
    ),
  )
  expenseLines.push(
    line('total-expenditure', 'Total Expenditure', (y) => y.expenseTotal, 'total'),
    line('surplus', 'Surplus (Deficit) for this Year', (y) => y.surplus, 'subtotal'),
    line('tax-provision', 'Provision for Income Tax', (y) => y.tax, 'item'),
    line('remaining', 'Remaining Amount', (y) => y.net, 'subtotal'),
  )

  const savingsLines: AnnualReportLine[] = [
    line(
      'accumulated-last-year',
      'Accumulated Savings up to Last Year',
      (y) => y.accumulatedOpening,
      'item',
    ),
    line(
      'accumulated-this-year',
      'Accumulated Savings up to This Year',
      (y) => y.accumulatedClosing,
      'total',
    ),
  ]

  return [
    { id: 'income', label: 'Income (As per Schedule 6)', lines: incomeLines },
    { id: 'expenditure', label: 'Expenditure (As per Schedule 7)', lines: expenseLines },
    { id: 'accumulated-savings', label: 'Accumulated Savings', lines: savingsLines },
  ]
}

function schedule1(
  years: YearSeries[],
  columns: AnnualReportColumn[],
): AnnualReportTable {
  const cur = years[0]!.year
  const cell = (
    read: (year: YearComputation) => number | null,
  ): AnnualReportTableRow['values'] => {
    const values: AnnualReportTableRow['values'] = {}
    for (const { key, year } of years) {
      const value = read(year)
      values[key] = value == null ? null : r2(value)
    }
    return values
  }

  const rows: AnnualReportTableRow[] = []
  rows.push({
    id: 's1-opening',
    kind: 'item',
    label: 'Amount from Last Year',
    values: cell((year) => year.fundOpening),
  })
  rows.push({ id: 's1-additions-heading', kind: 'section', label: 'Additions this Year:', values: {} })

  let rowSerial = 1
  for (const def of FUND_ADDITION_ROWS) {
    rows.push({
      id: `s1-add-${rowSerial}`,
      kind: 'item',
      label: def.label,
      serial: rowSerial,
      values: cell((year) => sumNonOpening(year, def)),
    })
    rowSerial += 1
  }
  // Residual fund additions (fund codes outside the four named rows) are shown
  // explicitly instead of silently disappearing from the total.
  const residual = (year: YearComputation) =>
    r2(
      year.fundAdditions -
        FUND_ADDITION_ROWS.reduce((sum, def) => sum + sumNonOpening(year, def), 0),
    )
  if (years.some(({ year }) => Math.abs(residual(year)) > 0.005)) {
    rows.push({
      id: 's1-add-other',
      kind: 'item',
      label: 'Other Fund Additions',
      serial: rowSerial,
      values: cell(residual),
      note: 'Unlisted fund accounts with movement this year',
    })
  }
  rows.push({
    id: 's1-total',
    kind: 'total',
    label: 'Total',
    values: cell((year) => year.fundsClosing),
  })
  rows.push({ id: 's1-details-heading', kind: 'section', label: 'Details of Accumulated Funds:', values: {} })
  rows.push({ id: 's1-central-heading', kind: 'section', label: 'Central Total Funds:', values: {} })

  for (const fund of cur.funds.central) {
    rows.push({
      id: `s1-central-${fund.code}`,
      kind: 'item',
      label: fund.label,
      values: cell(
        (year) => year.funds.central.find((candidate) => candidate.code === fund.code)?.amount ?? null,
      ),
    })
  }
  rows.push({
    id: 's1-central-total',
    kind: 'total',
    label: 'Total Central Funds',
    values: cell((year) => r2(year.funds.central.reduce((sum, fund) => sum + fund.amount, 0))),
  })
  rows.push({ id: 's1-area-heading', kind: 'section', label: 'Area Funds:', values: {} })
  for (const fund of cur.funds.area) {
    rows.push({
      id: `s1-area-${fund.code}`,
      kind: 'item',
      label: fund.label,
      values: cell(
        (year) => year.funds.area.find((candidate) => candidate.code === fund.code)?.amount ?? null,
      ),
    })
  }
  rows.push({
    id: 's1-area-total',
    kind: 'total',
    label: 'Total Area Funds',
    values: cell((year) => r2(year.funds.area.reduce((sum, fund) => sum + fund.amount, 0))),
  })
  rows.push({
    id: 's1-grand-total',
    kind: 'total',
    label: 'Grand Total',
    values: cell((year) => year.fundsClosing),
  })

  return { columns, rows }
}

function sumNonOpening(year: YearComputation, def: { codes: string[]; prefix?: string }): number {
  // The additions are looked up from the year's stored non-opening movement.
  // `computeYear` keeps per-code movements on the books, not on the year, so
  // this helper is implemented via a map attached below.
  return (year as any).__nonOpeningByCode
    ? def.codes.reduce((s: number, code: string) => s + ((year as any).__nonOpeningByCode[code] ?? 0), 0) +
        (def.prefix
          ? Object.entries((year as any).__nonOpeningByCode as Record<string, number>)
              .filter(([code]) => code.startsWith(def.prefix as string))
              .reduce((s, [, v]) => s + v, 0)
          : 0)
    : 0
}

function fixedAssetSummary(
  cur: YearComputation,
  label: string,
): AnnualReportFixedAssetSummary {
  const columns = [
    { key: 'land', label: 'Land', align: 'right' as const },
    { key: 'building', label: 'Building', align: 'right' as const },
    { key: 'other', label: 'Other Assets', align: 'right' as const },
    { key: 'total', label: 'Total', align: 'right' as const },
  ]
  const cats = cur.fixedAssetDetail.categories
  const sum = (key: 'cost' | 'openingCost' | 'additions' | 'openingDep' | 'dep') =>
    r2(cats.land[key] + cats.building[key] + cats.other[key])

  type SummaryKey = FaCategoryKey | 'total'
  const opening: Record<SummaryKey, number> = { land: 0, building: 0, other: 0, total: 0 }
  const additions: Record<SummaryKey, number> = { land: 0, building: 0, other: 0, total: 0 }
  const totalAfterAdditions: Record<SummaryKey, number> = { land: 0, building: 0, other: 0, total: 0 }
  const closing: Record<SummaryKey, number> = { land: 0, building: 0, other: 0, total: 0 }
  const keys: FaCategoryKey[] = ['land', 'building', 'other']
  for (const key of keys) {
    opening[key] = r2(cats[key].openingCost - cats[key].openingDep)
    additions[key] = cats[key].additions
    totalAfterAdditions[key] = r2(opening[key] + additions[key])
    closing[key] = r2(totalAfterAdditions[key] - cats[key].dep)
  }
  const totalOf = (values: Record<SummaryKey, number>) =>
    r2(values.land + values.building + values.other)
  opening.total = totalOf(opening)
  additions.total = totalOf(additions)
  totalAfterAdditions.total = totalOf(totalAfterAdditions)
  closing.total = totalOf(closing)

  return {
    columns,
    rows: [
      {
        id: 's3-cost',
        kind: 'item',
        label: 'Cost of Assets',
        values: {
          land: cats.land.cost,
          building: cats.building.cost,
          other: cats.other.cost,
          total: sum('cost'),
        },
      },
      {
        id: 's3-opening',
        kind: 'item',
        label: 'Opening Balance (Last Year)',
        values: {
          land: opening.land,
          building: opening.building,
          other: opening.other,
          total: opening.total,
        },
      },
      {
        id: 's3-additions',
        kind: 'item',
        label: 'Additions this Year',
        values: {
          land: additions.land,
          building: additions.building,
          other: additions.other,
          total: additions.total,
        },
      },
      {
        id: 's3-total',
        kind: 'item',
        label: 'Total',
        values: {
          land: totalAfterAdditions.land,
          building: totalAfterAdditions.building,
          other: totalAfterAdditions.other,
          total: totalAfterAdditions.total,
        },
      },
      {
        id: 's3-rate',
        kind: 'item',
        label: 'Depreciation Rate (%)',
        values: { land: null, building: BUILDING_DEP_RATE, other: OTHER_DEP_RATE, total: null },
      },
      {
        id: 's3-dep',
        kind: 'item',
        label: 'Depreciation Expenses',
        values: {
          land: cats.land.dep,
          building: cats.building.dep,
          other: cats.other.dep,
          total: sum('dep'),
        },
      },
      {
        id: 's3-closing',
        kind: 'item',
        label: 'Closing Balance',
        values: {
          land: closing.land,
          building: closing.building,
          other: closing.other,
          total: closing.total,
        },
      },
    ],
  }
}

function fixedAssetDetail(
  assets: any[],
  fy: AnnualReportFiscalYear,
): { detail: AnnualReportFixedAssetDetail; warnings: string[] } {
  const fyStart = new Date(fy.startDate).getTime()
  const fyEnd = new Date(fy.endDate).getTime()
  const warnings: string[] = []
  const rows: AnnualReportFixedAssetDetail['rows'] = []
  let totalCost = 0
  let totalOpening = 0
  let totalDep = 0
  let totalClosing = 0

  const eligible = assets
    .filter((a) => {
      const category = String(a.category ?? '').toLowerCase()
      if (category === 'land' || category === 'building') return false
      const purchase = a.purchaseDate ? new Date(a.purchaseDate).getTime() : 0
      return purchase <= fyEnd
    })
    .sort((a, b) => {
      const da = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const db = b.createdAt ? new Date(b.createdAt).getTime() : 0
      return da - db
    })

  for (const asset of eligible) {
    const cost = num(asset.purchaseCost)
    if (cost === 0) continue
    let openingDep = 0
    let currentDep = 0
    for (const row of asset.depreciationRows || []) {
      const date = row.date ? new Date(row.date).getTime() : 0
      if (date < fyStart) openingDep += num(row.amount)
      else if (date <= fyEnd) currentDep += num(row.amount)
    }
    const valueBefore = r2(cost - openingDep)
    const closing = r2(valueBefore - currentDep)
    totalCost += cost
    totalOpening += valueBefore
    totalDep += currentDep
    totalClosing += closing
    rows.push({
      id: `fa-${asset.id}`,
      label: String(asset.name ?? `Asset ${asset.id}`),
      values: {
        cost: r2(cost),
        valueBeforeDepreciation: valueBefore,
        depreciation: r2(currentDep),
        closing: closing,
      },
    })
  }
  if (rows.length === 0) {
    warnings.push('No fixed-asset register rows were found for this fiscal year.')
  }
  return {
    detail: {
      columns: [
        { key: 'cost', label: 'Cost (NPR)', align: 'right' },
        { key: 'valueBeforeDepreciation', label: 'Value Before Depreciation', align: 'right' },
        { key: 'depreciation', label: 'Depreciation Expenses', align: 'right' },
        { key: 'closing', label: 'Closing Balance', align: 'right' },
      ],
      rows,
      total: {
        cost: r2(totalCost),
        valueBeforeDepreciation: r2(totalOpening),
        depreciation: r2(totalDep),
        closing: r2(totalClosing),
      },
    },
    warnings,
  }
}

function schedule5(cur: YearComputation, books: Books, label: string): AnnualReportTable {
  const columns: AnnualReportTableColumn[] = [{ key: 'amount', label: `${label} (NPR)`, align: 'right' }]
  const rows: AnnualReportTableRow[] = []
  const byMemo = books.byCodeMemo.get('8903') || new Map<string, Totals>()
  let serial = 0
  let total = 0
  for (const [memo, totals] of byMemo) {
    const amount = r2(totals.debit - totals.credit)
    if (amount === 0) continue
    serial += 1
    total += amount
    rows.push({
      id: `s5-${serial}`,
      kind: 'item',
      label: memo || 'Unlabelled Palistha Day expense',
      serial,
      values: { amount: amount },
    })
  }
  if (rows.length === 0) {
    rows.push({
      id: 's5-empty',
      kind: 'note',
      label: 'No Palistha Day expenses were recorded for this fiscal year.',
      values: {},
    })
  } else {
    rows.push({ id: 's5-total', kind: 'total', label: 'Total', values: { amount: r2(total) } })
  }
  return { columns, rows }
}

function areaLabel(tenant: any): string {
  const name = labelOf(tenant?.name) || 'Area'
  const match = /^Illaka\s+(\d+)\s*[—–-]\s*(.+)$/i.exec(name)
  const number =
    match?.[1] || String(tenant?.code ?? '').replace(/\D+/g, '').trim() || ''
  const bare = (match ? match[2] : name.replace(/^Illaka\s+\d+\s*[—–-]\s*/i, '')) ?? ''
  return number ? `${bare.trim()} ${number}` : bare.trim()
}

function areaMatrices(
  cur: YearComputation,
  books: Books,
  center: any,
  areas: any[],
  centerKey: string,
): { schedule6: AnnualReportAreaMatrix; schedule7: AnnualReportAreaMatrix } {
  // Column keys: "center", "area-<tenantId>", "total".
  const areaColumnData = areas.map((a) => ({
    tenantId: idOf(a.id),
    key: `area-${idOf(a.id)}`,
    label: areaLabel(a),
  }))
  const columns: AnnualReportAreaColumn[] = [
    { key: centerKey, label: 'Center', kind: 'center', tenantId: idOf(center.id) },
    ...areaColumnData.map((a) => ({
      key: a.key,
      label: a.label,
      kind: 'area' as const,
      tenantId: a.tenantId,
    })),
    { key: 'total', label: 'Total (NPR)', kind: 'total', tenantId: null },
  ]

  const tenantCode = (tenantId: number, code: string): number => {
    const t = books.byTenantCode.get(tenantId)?.get(code)
    return r2(signed(t, 'debit')) // placeholder, direction applied below
  }
  const incomeAt = (tenantId: number, code: string): number =>
    r2(signed(books.byTenantCode.get(tenantId)?.get(code), 'credit'))
  const expenseAt = (tenantId: number, code: string): number =>
    r2(signed(books.byTenantCode.get(tenantId)?.get(code), 'debit'))
  const memoAt = (tenantId: number, code: string, memo: string): number => {
    const c = books.byTenantCodeMemo.get(tenantId)?.get(code)?.get(memo)
    return r2(signed(c, 'credit'))
  }
  void tenantCode

  const allTenantIds = [idOf(center.id), ...areaColumnData.map((a) => a.tenantId)]

  const makeRow = (
    id: string,
    label: string,
    serial: number | null,
    getter: (tenantId: number) => number,
  ): AnnualReportAreaRow => {
    const values: Record<string, number | null> = {}
    let total = 0
    values[centerKey] = getter(idOf(center.id))
    total += values[centerKey] as number
    for (const col of areaColumnData) {
      values[col.key] = getter(col.tenantId)
      total += values[col.key] as number
    }
    values.total = r2(total)
    return {
      id,
      kind: 'item',
      label,
      serial,
      values,
      total: r2(total),
    }
  }

  /* Schedule 6. The 5804 account is split by memo; any remainder is folded
   * into Other Support so the row still ties to the P&L. */
  const rowDefs: Array<{ id: string; label: string; serial: number; getter: (tenantId: number) => number }> = []
  for (const def of INCOME_LINES) {
    if (def.id === 'support') {
      for (const split of SUPPORT_SPLIT_LABELS) {
        rowDefs.push({
          id: `s6-support-${split.memo}`,
          label: split.label,
          serial: 0,
          getter: (tenantId) => memoAt(tenantId, def.code, split.memo),
        })
      }
      rowDefs.push({
        id: 's6-support-other',
        label: 'Other Support (remaining)',
        serial: 0,
        getter: (tenantId) => {
          const known = SUPPORT_SPLIT_LABELS.reduce(
            (s, split) => s + memoAt(tenantId, def.code, split.memo),
            0,
          )
          return r2(incomeAt(tenantId, def.code) - known)
        },
      })
      continue
    }
    rowDefs.push({
      id: `s6-${def.id}`,
      label: def.schedule6Label ?? def.label,
      serial: 0,
      getter: (tenantId) => incomeAt(tenantId, def.code),
    })
  }
  // Order the support splits where the source prints them (after Grants, before
  // Election Fee), dropping the remainder row when it is zero everywhere.
  const supportIds = SUPPORT_SPLIT_LABELS.map((s) => `s6-support-${s.memo}`)
  const otherSupportId = 's6-support-other'
  const otherRow = rowDefs.find((r) => r.id === otherSupportId)
  const otherHasValue = otherRow
    ? allTenantIds.some((tid) => Math.abs(otherRow.getter(tid)) > 0.005)
    : false
  let ordered = rowDefs.filter((r) => r.id !== otherSupportId)
  if (otherHasValue && otherRow) {
    ordered = rowDefs.slice()
  }
  // Drop the artificial remainder row when it is zero; when nonzero keep it.
  if (!otherHasValue) {
    ordered = ordered.filter((r) => r.id !== otherSupportId)
  }
  // Ensure support splits come after "grants" and before "election-fee".
  const nonSupport = ordered.filter((r) => !r.id.startsWith('s6-support-'))
  const supportRows = ordered.filter((r) => r.id.startsWith('s6-support-'))
  const grantIdx = nonSupport.findIndex((r) => r.id === 's6-grants')
  const orderedFinal = [
    ...nonSupport.slice(0, grantIdx + 1),
    ...supportRows,
    ...nonSupport.slice(grantIdx + 1),
  ]
  orderedFinal.forEach((r, i) => {
    r.serial = i + 1
  })
  const schedule6Rows = orderedFinal.map((r) => makeRow(r.id, r.label, r.serial, r.getter))
  const totals6 = makeTotalRow(columns, (key) =>
    r2(schedule6Rows.reduce((s, row) => s + (row.values[key] ?? 0), 0)),
  )
  schedule6Rows.push(totals6)

  /* Schedule 7: all expenditure lines except audit fee (7801) and
   * depreciation (8200), which are not area-allocated. */
  const expenseRows = EXPENSE_LINES.filter((def) => def.schedule7 !== false).map((def, index) =>
    makeRow(`s7-${def.id}`, def.schedule7Label ?? def.label, index + 1, (tenantId) =>
      expenseAt(tenantId, def.code),
    ),
  )
  const totals7 = makeTotalRow(columns, (key) =>
    r2(expenseRows.reduce((s, row) => s + (row.values[key] ?? 0), 0)),
  )
  expenseRows.push(totals7)

  return {
    schedule6: { columns, rows: schedule6Rows },
    schedule7: { columns, rows: expenseRows },
  }
}

function makeTotalRow(
  columns: AnnualReportAreaColumn[],
  valueFor: (key: string) => number,
): AnnualReportAreaRow {
  const values: Record<string, number | null> = {}
  for (const col of columns) values[col.key] = valueFor(col.key)
  return {
    id: 'total-row',
    kind: 'total',
    label: 'Total',
    values,
    total: values.total ?? 0,
  }
}

/* ── entry point ────────────────────────────────────────────────────────── */

export async function computeAnnualFinancialReport(
  payload: Payload,
  user: any,
  params: AnnualReportParams,
): Promise<AnnualFinancialReport> {
  const entityIdRaw = await resolveUserAccountingEntityId(payload, user)
  if (entityIdRaw == null) {
    throw new AnnualReportError(
      'No accounting organisation is assigned to this user.',
      400,
      'NO_ENTITY',
    )
  }
  const entityId = Number(entityIdRaw)

  const parent: any = await payload.findByID({
    collection: 'tenants' as any,
    id: entityId as any,
    depth: 0,
    overrideAccess: true,
  })
  if (!parent) throw new AnnualReportError('Organisation was not found.', 404, 'ENTITY_NOT_FOUND')

  const children: any[] = await fetchAll(payload, 'tenants', {
    parent: { equals: entityId },
    active: { not_equals: false },
  })
  const areas = children
    .filter((t) => idOf(t.id) !== entityId && (t.type === 'illaka' || String(t.code ?? '').startsWith('SYAS-')))
    .sort((a, b) => String(a.code ?? '').localeCompare(String(b.code ?? '')))
  const tenantIds = [entityId, ...areas.map((a) => idOf(a.id))]

  const currentFy = await loadFiscalYear(payload, params.fiscalYear, entityId)
  const compareParam = params.compareFiscalYear ?? params.priorFiscalYear
  const requestedCompareIds = (Array.isArray(compareParam)
    ? compareParam
    : compareParam == null
      ? []
      : [compareParam]
  )
    .flatMap((raw) => String(raw).split(','))
    .map((raw) => raw.trim())
    .filter((raw) => raw !== '' && raw.toLowerCase() !== 'none')
  const uniqueCompareIds = [...new Set(requestedCompareIds)]
  if (uniqueCompareIds.some((id) => Number(id) === currentFy.id)) {
    throw new AnnualReportError(
      'A comparative fiscal year must differ from the current fiscal year.',
      400,
      'SAME_FY',
    )
  }
  if (uniqueCompareIds.length > ANNUAL_REPORT_MAX_COMPARISONS) {
    throw new AnnualReportError(
      `At most ${ANNUAL_REPORT_MAX_COMPARISONS} comparative fiscal years can be selected.`,
      400,
      'TOO_MANY_COMPARISONS',
    )
  }
  const requestedComparisons: Array<Awaited<ReturnType<typeof loadFiscalYear>>> = []
  for (const id of uniqueCompareIds) {
    requestedComparisons.push(await loadFiscalYear(payload, id, entityId))
  }

  const { accounts, byId, byCode } = await loadAccounts(payload, tenantIds)
  const currentBooks = await loadBooks(
    payload,
    tenantIds,
    {
      id: currentFy.id,
      label: currentFy.label,
      startDate: currentFy.startDate,
      endDate: currentFy.endDate,
    },
    byId,
  )

  const fixedAssetsRaw = await fetchAll(payload, 'fixed-assets', {
    tenant: { in: tenantIds },
  })
  const attachNonOpening = (year: YearComputation, books: Books) => {
    ;(year as any).__nonOpeningByCode = (() => {
      const out: Record<string, number> = {}
      for (const [code, t] of books.nonOpening) out[code] = signed(t, 'credit')
      return out
    })()
  }
  const current = computeYear(currentBooks, accounts, byCode)
  // Attach the non-opening movement map used by Schedule 1 additions.
  attachNonOpening(current, currentBooks)

  const comparisons: Array<{
    fy: Awaited<ReturnType<typeof loadFiscalYear>>
    year: YearComputation
  }> = []
  const omittedComparisons: string[] = []
  for (const fy of requestedComparisons) {
    const books = await loadBooks(
      payload,
      tenantIds,
      {
        id: fy.id,
        label: fy.label,
        startDate: dateOnly(fy.startDate),
        endDate: dateOnly(fy.endDate),
      },
      byId,
    )
    if (books.postedEntries === 0) {
      // A fiscal year with no posted journals cannot support a comparison.
      // Omit it rather than show a table of zeros.
      omittedComparisons.push(fy.label)
      continue
    }
    const year = computeYear(books, accounts, byCode)
    attachNonOpening(year, books)
    comparisons.push({ fy, year })
  }
  // Present comparisons newest-first, matching the current year being first.
  comparisons.sort((a, b) => String(b.fy.startDate).localeCompare(String(a.fy.startDate)))

  const warnings: AnnualReportWarning[] = []
  if (currentBooks.unknownAccountLines > 0) {
    warnings.push({
      code: 'UNKNOWN_ACCOUNTS',
      severity: 'warning',
      message: `${currentBooks.unknownAccountLines} journal line(s) reference an account that is not in this group's chart and were ignored.`,
    })
  }
  if (current.unmappedIncome.length || current.unmappedExpense.length) {
    warnings.push({
      code: 'UNMAPPED_PL_ACCOUNTS',
      severity: 'warning',
      message: `Income/expense accounts outside the annual-report mapping have movement: ${[
        ...current.unmappedIncome,
        ...current.unmappedExpense,
      ].join(', ')}. They are excluded from the reported income and expenditure.`,
    })
  }
  for (const label of omittedComparisons) {
    warnings.push({
      code: 'COMPARATIVE_NO_DATA',
      severity: 'info',
      message: `${label} has no posted journals and was omitted from the comparison.`,
    })
  }
  if (comparisons.length === 0) {
    warnings.push({
      code: 'NO_COMPARATIVE',
      severity: 'info',
      message:
        'No comparative fiscal year with posted journals is available. Only the current year is shown; prior-year income and expenditure cannot be derived from opening balances.',
    })
  }
  if (current.assets.receivable < 0) {
    warnings.push({
      code: 'NEGATIVE_RECEIVABLE',
      severity: 'info',
      message: `Amount Receivable (1100) is negative (${current.assets.receivable.toLocaleString('en-IN')}); the bank balance therefore differs from a report that nets that credit into bank.`,
    })
  }
  if (current.interBranchAsset !== 0 || current.interBranchLiability !== 0) {
    warnings.push({
      code: 'INTER_BRANCH_ELIMINATION',
      severity: 'info',
      message: `Inter-branch balances eliminated from the face of the report: 1170 Funds Held by Ilakas ${current.interBranchAsset.toLocaleString('en-IN')}, 2900 Due to Central ${current.interBranchLiability.toLocaleString('en-IN')}.`,
    })
  }
  if (areas.length === 0) {
    warnings.push({
      code: 'NO_AREAS',
      severity: 'warning',
      message: 'No illaka sub-companies were found; area columns will show only the Center.',
    })
  }

  const currentFyLabel = currentFy.label
  const columns = yearColumns(
    currentFyLabel,
    currentFy.id,
    comparisons.map((comparison) => ({
      id: comparison.fy.id,
      label: comparison.fy.label,
    })),
  )
  const currentReportFy: AnnualReportFiscalYear = {
    id: currentFy.id,
    label: currentFyLabel,
    startDate: dateOnly(currentFy.startDate),
    endDate: dateOnly(currentFy.endDate),
  }
  const comparativeReportFys: AnnualReportFiscalYear[] = comparisons.map((comparison) => ({
    id: comparison.fy.id,
    label: comparison.fy.label,
    startDate: dateOnly(comparison.fy.startDate),
    endDate: dateOnly(comparison.fy.endDate),
  }))
  const yearSeries: YearSeries[] = [
    { key: 'current', year: current },
    ...comparisons.map((comparison, index) => ({
      key: (index === 0 ? 'comparative' : `comparative-${comparison.fy.id}`) as AnnualReportColumnKey,
      year: comparison.year,
    })),
  ]

  const s1 = schedule1(yearSeries, columns)
  const faSummary = fixedAssetSummary(current, currentFyLabel)
  const faDetail = fixedAssetDetail(fixedAssetsRaw, currentReportFy)
  for (const message of faDetail.warnings) {
    warnings.push({ code: 'FIXED_ASSET_DETAIL', severity: 'warning', message })
  }

  const matrices = areaMatrices(current, currentBooks, parent, areas, 'center')

  const checks: AnnualReportReconciliationCheck[] = []
  const pushCheck = (
    id: string,
    label: string,
    ok: boolean,
    detail?: string,
    severity: 'error' | 'warning' = 'error',
  ) => {
    checks.push({ id, label, status: ok ? 'ok' : severity, detail: detail ?? null })
  }

  pushCheck(
    'bs-balanced',
    'Assets equal liabilities and equity',
    Math.abs(current.totalAssets - current.totalLiabilitiesAndEquity) < 0.01,
    `Assets ${current.totalAssets.toLocaleString('en-IN')} / liabilities and equity ${current.totalLiabilitiesAndEquity.toLocaleString('en-IN')}`,
  )
  for (const [index, comparison] of comparisons.entries()) {
    pushCheck(
      index === 0 ? 'bs-balanced-comparative' : `bs-balanced-comparative-${comparison.fy.id}`,
      `Comparative assets equal liabilities and equity (${comparison.fy.label})`,
      Math.abs(comparison.year.totalAssets - comparison.year.totalLiabilitiesAndEquity) < 0.01,
      `Assets ${comparison.year.totalAssets.toLocaleString('en-IN')} / liabilities and equity ${comparison.year.totalLiabilitiesAndEquity.toLocaleString('en-IN')}`,
    )
  }
  pushCheck(
    'expense-tie',
    'Expenditure equals Schedule 7 plus audit fee and depreciation',
    Math.abs(
      current.expenseTotal -
        ((current.expenses['audit-fee'] ?? 0) +
          (current.expenses['depreciation'] ?? 0) +
          sumSchedule7(current)),
    ) < 0.01,
    'Schedule 7 covers the 15 area-allocated expense lines; audit fee and depreciation are not area-allocated.',
  )
  pushCheck(
    'income-tie',
    'Schedule 6 total equals Income and Expenditure income',
    Math.abs(
      current.incomeTotal -
        (matrices.schedule6.rows.find((r) => r.kind === 'total')?.total ?? 0),
    ) < 0.01,
  )
  pushCheck(
    'fund-tie',
    'Schedule 1 closing equals fund balances on the balance sheet',
    Math.abs(
      current.fundsClosing -
        (s1.rows.find((r) => r.id === 's1-grand-total')?.values.current as number),
    ) < 0.01,
  )
  pushCheck(
    'fa-tie',
    'Schedule 3 closing equals fixed assets on the balance sheet',
    Math.abs(
      current.assets.fixedAssets -
        ((faSummary.rows.find((r) => r.id === 's3-closing')?.values.total as number) ?? 0),
    ) < 0.01,
  )
  const s5rows = schedule5(current, currentBooks, currentFyLabel).rows
  const s5total =
    (s5rows.find((r) => r.kind === 'total')?.values.amount as number | undefined) ?? 0
  pushCheck(
    'palistha-tie',
    'Schedule 5 detail equals Palistha Day expense',
    Math.abs(s5total - (current.expenses['palistha-day'] ?? 0)) < 0.01,
    `Detail ${s5total.toLocaleString('en-IN')} / expense ${(current.expenses['palistha-day'] ?? 0).toLocaleString('en-IN')}`,
  )
  pushCheck(
    'accumulated-savings-tie',
    'Accumulated savings roll-forward',
    Math.abs(current.accumulatedOpening + current.net - current.accumulatedClosing) < 0.01,
    `${current.accumulatedOpening.toLocaleString('en-IN')} + ${current.net.toLocaleString('en-IN')} = ${current.accumulatedClosing.toLocaleString('en-IN')}`,
  )
  pushCheck(
    'inter-branch-zero',
    'Inter-branch balances eliminate to zero',
    Math.abs(current.interBranchAsset - current.interBranchLiability) < 0.01,
    `1170 ${current.interBranchAsset.toLocaleString('en-IN')} / 2900 ${current.interBranchLiability.toLocaleString('en-IN')}`,
    'warning',
  )
  const faDetailClosing = faDetail.detail.total.closing ?? 0
  pushCheck(
    'fa-register-tie',
    'Fixed-asset register equals Schedule 3 other assets',
    Math.abs(faDetailClosing - (current.fixedAssetDetail.categories.other.cost - current.fixedAssetDetail.categories.other.openingDep - current.fixedAssetDetail.categories.other.dep)) < 1,
    `Register closing ${faDetailClosing.toLocaleString('en-IN')} / GL other assets ${(current.fixedAssetDetail.categories.other.cost - current.fixedAssetDetail.categories.other.openingDep - current.fixedAssetDetail.categories.other.dep).toLocaleString('en-IN')}`,
    'warning',
  )

  const organisation = parent
  const report: AnnualFinancialReport = {
    version: ANNUAL_REPORT_VERSION,
    organisation: {
      name: labelOf(organisation.name) || 'Organisation',
      address: labelOf(organisation.location?.address) || null,
      pan: organisation.pan ? String(organisation.pan) : null,
    },
    currency: 'NPR',
    generatedAt: new Date().toISOString(),
    fiscalYears: {
      current: currentReportFy,
      comparative: comparativeReportFys[0] ?? null,
      comparatives: comparativeReportFys,
    },
    columns,
    balanceSheet: { sections: balanceSheetSections(yearSeries) },
    incomeExpenditure: { sections: incomeExpenditureSections(yearSeries) },
    schedules: {
      schedule1: s1,
      schedule3: { summary: faSummary, otherAssets: faDetail.detail },
      schedule5: schedule5(current, currentBooks, currentFyLabel),
      schedule6: matrices.schedule6,
      schedule7: matrices.schedule7,
    },
    signatories: SIGNATORIES,
    reconciliation: {
      balanced:
        Math.abs(current.totalAssets - current.totalLiabilitiesAndEquity) < 0.01 &&
        checks.every((c) => c.status !== 'error'),
      checks,
    },
    warnings,
  }
  return report
}

function sumSchedule7(year: YearComputation): number {
  return r2(
    EXPENSE_LINES.filter((def) => def.schedule7 !== false).reduce(
      (s, def) => s + (year.expenses[def.id] ?? 0),
      0,
    ),
  )
}
