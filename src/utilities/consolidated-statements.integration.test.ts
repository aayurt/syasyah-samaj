/**
 * Phase 5.3.2 — consolidated Balance Sheet + Profit & Loss integration tests.
 *
 * Real Payload + PostgreSQL; never silently skipped. Covers acceptance rules
 * A1–A12 declared in docs/plans/phase-5.3.2-consolidated-financial-statements.md.
 */
import { purgeTestFixtures } from './testFixturesCleanup'
import { SECTION_META, type StatementSection } from './statementSections'

const DB_URL =
// Fixtures create elevated-role users; the users hook otherwise flattens them to 'user'.
process.env.SEED_LOCAL = 'true'
  process.env.DATABASE_URI ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@localhost:5432/syasyah'

const SLUGS = ['p532', 'b532', 'pob532', 'pmix532', 'bmix532']
const TEMPLATE_CODES = [
  'T532-ASSET',
  'T532-INC',
  'T532-EXP',
  'T532-LIAB',
  'T532-COGS',
  'T532-CCS',
  'T532-CI',
  'T532-CA',
  'T532-EQ',
  'T532-AF',
]

let payload: any = null
let dbAvailable = false

let parentA: any, branchA: any, userA: any, userIllaka: any
let parentOB: any, userOB: any
let parentMix: any, branchMix: any, userMix: any

let fy26: any, fy27: any, fy28: any

// Scope A fixture handles
let acct: Record<string, any> = {}
let tmpl: Record<string, any> = {}

async function makeAccount(
  tenantId: number,
  code: string,
  section: StatementSection,
  extra: Record<string, any> = {},
) {
  const meta = SECTION_META[section]
  return payload.create({
    collection: 'gl-accounts',
    data: {
      code,
      name: code,
      type: meta.defaultType,
      tenant: tenantId,
      financialStatement: meta.financialStatement,
      statementSection: section,
      currencyCode: 'NPR',
      normalBalance: meta.normalBalance,
      ...extra,
    },
    overrideAccess: true,
  })
}

async function makeTemplate(code: string, section: StatementSection) {
  const meta = SECTION_META[section]
  return payload.create({
    collection: 'coa-template-accounts',
    data: {
      code,
      name: code,
      type: meta.defaultType,
      active: true,
      financialStatement: meta.financialStatement,
      statementSection: section,
      currencyCode: 'NPR',
      normalBalance: meta.normalBalance,
    },
    overrideAccess: true,
  })
}

async function makeMapping(tenantId: number, accountId: number, templateId: number, scope: string) {
  return payload.create({
    collection: 'account-mappings',
    data: {
      parentTenant: parentA.id,
      sourceTenant: tenantId,
      sourceAccount: accountId,
      parentTemplateAccount: templateId,
      scope,
      status: 'active',
      tenant: tenantId,
    },
    overrideAccess: true,
  })
}

async function makeJE(tenantId: number, date: string, lines: any[], extra: Record<string, any> = {}) {
  return payload.create({
    collection: 'journal-entries',
    data: {
      date,
      narration: 'phase-5.3.2 test',
      status: 'posted',
      tenant: tenantId,
      lines,
      ...extra,
    },
    overrideAccess: true,
  })
}

async function makeFiscalYear(
  tenantId: number,
  label: string,
  startDate: string,
  endDate: string,
  isActive = true,
) {
  return payload.create({
    collection: 'fiscal-years',
    data: { tenant: tenantId, label, startDate, endDate, status: 'open', isActive },
    overrideAccess: true,
  })
}

async function makeCentralUser(email: string, tenantId: number) {
  return payload.create({
    collection: 'users',
    data: {
      email,
      password: 'password1234',
      role: 'central-treasurer',
      tenants: [{ tenant: tenantId }],
      tenant: tenantId,
    },
    overrideAccess: true,
  })
}

beforeAll(async () => {
  try {
    await purgeTestFixtures(SLUGS, TEMPLATE_CODES)
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Phase 5.3.2 bootstrap failed', e)
    dbAvailable = false
    return
  }

  try {
    // ---- Scope A: commercial parent + commercial branch -------------------
    parentA = await payload.create({
      collection: 'tenants',
      data: { name: 'P532', slug: 'p532', code: 'P532', type: 'central' },
      overrideAccess: true,
    })
    // The tenancy guard requires a configured chart before a branch can exist.
    await payload.create({
      collection: 'account-groups',
      data: { name: 'G532', code: 'G532', type: 'asset', tenant: parentA.id },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'gl-accounts',
      data: { code: 'P-BOOT', name: 'P-BOOT', type: 'asset', tenant: parentA.id },
      overrideAccess: true,
    })
    branchA = await payload.create({
      collection: 'tenants',
      data: { name: 'B532', slug: 'b532', code: 'B532', type: 'illaka', parent: parentA.id },
      overrideAccess: true,
    })
    userA = await makeCentralUser('p532@test.local', parentA.id)
    userIllaka = await payload.create({
      collection: 'users',
      data: {
        email: 'b532@test.local',
        password: 'password1234',
        role: 'illaka-treasurer',
        tenants: [{ tenant: branchA.id }],
        tenant: branchA.id,
      },
      overrideAccess: true,
    })

    tmpl.asset = await makeTemplate('T532-ASSET', 'current_asset')
    tmpl.inc = await makeTemplate('T532-INC', 'income')
    tmpl.exp = await makeTemplate('T532-EXP', 'operating_expense')
    tmpl.liab = await makeTemplate('T532-LIAB', 'current_liability')

    acct.pCash = await makeAccount(parentA.id, 'P-CASH', 'current_asset')
    acct.pCap = await makeAccount(parentA.id, 'P-CAP', 'equity_capital')
    acct.pInc = await makeAccount(parentA.id, 'P-INC', 'income')
    acct.pCi = await makeAccount(parentA.id, 'P-CI', 'contra_income')
    acct.pCogs = await makeAccount(parentA.id, 'P-COGS', 'cost_of_sales')
    acct.pCcs = await makeAccount(parentA.id, 'P-CCS', 'contra_cost_of_sales')
    acct.pExp = await makeAccount(parentA.id, 'P-EXP', 'operating_expense')
    acct.pCa = await makeAccount(parentA.id, 'P-CA', 'contra_asset')

    acct.bCash = await makeAccount(branchA.id, 'B-CASH', 'current_asset')
    acct.bInc = await makeAccount(branchA.id, 'B-INC', 'income')
    acct.bExp = await makeAccount(branchA.id, 'B-EXP', 'operating_expense')
    acct.bLiab = await makeAccount(branchA.id, 'B-LIAB', 'current_liability')
    acct.bUnm = await makeAccount(branchA.id, 'B-UNM', 'current_asset')

    await makeMapping(branchA.id, acct.bCash.id, tmpl.asset.id, 'branch')
    await makeMapping(branchA.id, acct.bInc.id, tmpl.inc.id, 'branch')
    await makeMapping(branchA.id, acct.bExp.id, tmpl.exp.id, 'branch')
    await makeMapping(branchA.id, acct.bLiab.id, tmpl.liab.id, 'branch')

    fy26 = await makeFiscalYear(parentA.id, 'FY2026', '2026-01-01', '2026-12-31')

    await makeJE(parentA.id, '2026-01-05', [
      { account: acct.pCash.id, debit: 1000 },
      { account: acct.pCap.id, credit: 1000 },
    ])
    await makeJE(parentA.id, '2026-03-01', [
      { account: acct.pCash.id, debit: 600 },
      { account: acct.pInc.id, credit: 600 },
    ])
    await makeJE(parentA.id, '2026-03-05', [
      { account: acct.pExp.id, debit: 150 },
      { account: acct.pCash.id, credit: 150 },
    ])
    await makeJE(parentA.id, '2026-03-10', [
      { account: acct.pCash.id, debit: 800 },
      { account: acct.pInc.id, credit: 800 },
    ])
    await makeJE(parentA.id, '2026-03-12', [
      { account: acct.pCi.id, debit: 100 },
      { account: acct.pCash.id, credit: 100 },
    ])
    await makeJE(parentA.id, '2026-03-15', [
      { account: acct.pCogs.id, debit: 400 },
      { account: acct.pCash.id, credit: 400 },
    ])
    await makeJE(parentA.id, '2026-03-20', [
      { account: acct.pCash.id, debit: 50 },
      { account: acct.pCcs.id, credit: 50 },
    ])
    await makeJE(branchA.id, '2026-03-22', [
      { account: acct.bCash.id, debit: 250 },
      { account: acct.bInc.id, credit: 250 },
    ])
    await makeJE(branchA.id, '2026-03-25', [
      { account: acct.bUnm.id, debit: 75 },
      { account: acct.bLiab.id, credit: 75 },
    ])
    await makeJE(branchA.id, '2026-03-28', [
      { account: acct.bExp.id, debit: 60 },
      { account: acct.bCash.id, credit: 60 },
    ])
    await makeJE(parentA.id, '2026-06-01', [
      { account: acct.pExp.id, debit: 80 },
      { account: acct.pCa.id, credit: 80 },
    ])

    // ---- Scope OB: provenance / opening-balance / closing fixtures --------
    parentOB = await payload.create({
      collection: 'tenants',
      data: { name: 'POB532', slug: 'pob532', code: 'POB532', type: 'central' },
      overrideAccess: true,
    })
    userOB = await makeCentralUser('pob532@test.local', parentOB.id)
    fy27 = await makeFiscalYear(parentOB.id, 'FY2027', '2027-01-01', '2027-12-31')
    fy28 = await makeFiscalYear(parentOB.id, 'FY2028', '2028-01-01', '2028-12-31', false)

    acct.obA = await makeAccount(parentOB.id, 'O-A', 'current_asset')
    acct.obEq = await makeAccount(parentOB.id, 'O-EQ', 'equity_capital')

    // Posted opening balance: OB row + linked posted OB JE (counted once).
    const obJe = await makeJE(
      parentOB.id,
      '2027-01-01',
      [
        { account: acct.obA.id, debit: 500 },
        { account: acct.obEq.id, credit: 500 },
      ],
      { isOpenBalanceEntry: true },
    )
    await payload.create({
      collection: 'opening-balances',
      data: {
        account: acct.obA.id,
        fiscalYear: fy27.id,
        amount: 500,
        tenant: parentOB.id,
        status: 'posted',
        postedToJournal: true,
        postedJournalEntry: obJe.id,
      },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'opening-balances',
      data: {
        account: acct.obEq.id,
        fiscalYear: fy27.id,
        amount: -500,
        tenant: parentOB.id,
        status: 'posted',
        postedToJournal: true,
        postedJournalEntry: obJe.id,
      },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })

    // Unposted approved OB: added once at opening.
    acct.uA = await makeAccount(parentOB.id, 'U-A', 'current_asset')
    acct.uEq = await makeAccount(parentOB.id, 'U-EQ', 'equity_retained_earnings')
    await payload.create({
      collection: 'opening-balances',
      data: { account: acct.uA.id, fiscalYear: fy27.id, amount: 200, tenant: parentOB.id, status: 'approved' },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'opening-balances',
      data: { account: acct.uEq.id, fiscalYear: fy27.id, amount: -200, tenant: parentOB.id, status: 'approved' },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })

    // Draft OB: ignored + disclosed.
    acct.dA = await makeAccount(parentOB.id, 'D-A', 'current_asset')
    acct.dEq = await makeAccount(parentOB.id, 'D-EQ', 'equity_other')
    await payload.create({
      collection: 'opening-balances',
      data: { account: acct.dA.id, fiscalYear: fy27.id, amount: 999, tenant: parentOB.id, status: 'draft' },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'opening-balances',
      data: { account: acct.dEq.id, fiscalYear: fy27.id, amount: -999, tenant: parentOB.id, status: 'draft' },
      context: { systemOpeningWrite: true },
      overrideAccess: true,
    })

    // Opening-balance JE with a P&L line: excluded from P&L.
    acct.obrevA = await makeAccount(parentOB.id, 'OBREV-A', 'current_asset')
    acct.obrevInc = await makeAccount(parentOB.id, 'OBREV-INC', 'income')
    await makeJE(
      parentOB.id,
      '2027-01-01',
      [
        { account: acct.obrevA.id, debit: 300 },
        { account: acct.obrevInc.id, credit: 300 },
      ],
      { isOpenBalanceEntry: true },
    )

    // Ordinary FY2027 movement.
    acct.ordA = await makeAccount(parentOB.id, 'ORD-A', 'current_asset')
    acct.ordInc = await makeAccount(parentOB.id, 'ORD-INC', 'income')
    await makeJE(parentOB.id, '2027-02-01', [
      { account: acct.ordA.id, debit: 100 },
      { account: acct.ordInc.id, credit: 100 },
    ])

    // ---- Scope mixed: commercial parent + non-profit branch --------------
    parentMix = await payload.create({
      collection: 'tenants',
      data: { name: 'PMIX532', slug: 'pmix532', code: 'PMIX532', type: 'central' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'account-groups',
      data: { name: 'GMIX532', code: 'GMIX532', type: 'asset', tenant: parentMix.id },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'gl-accounts',
      data: { code: 'PMIX-BOOT', name: 'PMIX-BOOT', type: 'asset', tenant: parentMix.id },
      overrideAccess: true,
    })
    branchMix = await payload.create({
      collection: 'tenants',
      data: {
        name: 'BMIX532',
        slug: 'bmix532',
        code: 'BMIX532',
        type: 'illaka',
        parent: parentMix.id,
        isNonProfit: true,
      },
      overrideAccess: true,
    })
    userMix = await makeCentralUser('pmix532@test.local', parentMix.id)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Phase 5.3.2 fixture creation failed:', (e as any)?.data?.errors?.[0]?.message || (e as any)?.message || e)
    dbAvailable = false
  }
}, 180000)

afterAll(async () => {
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
}, 60000)

const maybe = (name: string, fn: () => Promise<void>, timeout = 60000) =>
  it(
    name,
    async () => {
      if (!dbAvailable) {
        throw new Error('Payload/DB not available - integration test cannot be skipped silently')
      }
      await fn()
    },
    timeout,
  )

describe('Consolidated Profit & Loss', () => {
  maybe('A9/A10: mapped branch accounts consolidate; contra sections net correctly', async () => {
    const { computeConsolidatedProfitLoss } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedProfitLoss(payload, userA, {
      fiscalYear: fy26.id,
      from: '2026-01-01',
      to: '2026-12-31',
    })

    expect(res.statement).toBe('profit-loss')
    expect(res.scope.model).toBe('commercial')
    // Income: parent 600+800 explicit rows + branch 250 mapped onto T532-INC.
    expect(res.totals.income).toBeCloseTo(1650, 2)
    expect(res.totals.contraIncome).toBeCloseTo(100, 2)
    expect(res.totals.netIncome).toBeCloseTo(1550, 2)
    expect(res.totals.costOfSales).toBeCloseTo(400, 2)
    expect(res.totals.contraCostOfSales).toBeCloseTo(50, 2)
    expect(res.totals.netCostOfSales).toBeCloseTo(350, 2)
    expect(res.totals.grossProfit).toBeCloseTo(1200, 2)
    expect(res.totals.operatingExpense).toBeCloseTo(290, 2)
    expect(res.totals.operatingResult).toBeCloseTo(910, 2)
    expect(res.totals.netProfit).toBeCloseTo(910, 2)

    // Contra rows are presented positively and flagged.
    expect(res.sections.contra_income!.total).toBeCloseTo(100, 2)
    expect(res.sections.contra_cost_of_sales!.total).toBeCloseTo(50, 2)
    expect(res.sections.contra_income!.isContra).toBe(true)

    // Branch mapped account lives on the template row, not its own row.
    const incomeRows = res.sections.income!.rows
    const mappedRow = incomeRows.find((r: any) => String(r.account.code) === 'T532-INC')
    expect(mappedRow).toBeTruthy()
    expect(mappedRow!.amount).toBeCloseTo(250, 2)
    expect(mappedRow!.mapped).toBe(true)
    expect(incomeRows.some((r: any) => String(r.account.code) === 'B-INC')).toBe(false)

    // Unmapped branch account is disclosed, never dropped.
    const unmapped = res.exceptions.find(
      (e: any) => e.type === 'unmapped-account' && String(e.account?.code) === 'B-UNM',
    )
    expect(unmapped).toBeTruthy()
    expect(res.integrityWarnings).toEqual([])
    expect(res.reconciled).toBe(true)
  })

  maybe('A4: opening-balance journal entries are excluded from P&L', async () => {
    const { computeConsolidatedProfitLoss } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedProfitLoss(payload, userOB, {
      fiscalYear: fy27.id,
      from: '2027-01-01',
      to: '2027-12-31',
    })
    // OBREV-INC 300 is an isOpenBalanceEntry JE and must not be revenue.
    expect(res.totals.income).toBeCloseTo(100, 2)
    expect(res.totals.netProfit).toBeCloseTo(100, 2)
    expect(res.disclosures.openingBalances.excludedOpeningEntries).toBeGreaterThanOrEqual(2)
    expect(res.sections.income!.rows.some((r: any) => String(r.account.code) === 'OBREV-INC')).toBe(false)
  })

  maybe('A12: repeated calls are deterministic', async () => {
    const { computeConsolidatedProfitLoss } = await import('./consolidatedFinancialStatements')
    const params = { fiscalYear: fy26.id, from: '2026-01-01', to: '2026-12-31' }
    const first = await computeConsolidatedProfitLoss(payload, userA, params)
    const second = await computeConsolidatedProfitLoss(payload, userA, params)
    expect(JSON.stringify(first.sections)).toBe(JSON.stringify(second.sections))
    expect(JSON.stringify(first.totals)).toBe(JSON.stringify(second.totals))
  })

  maybe('A2: narrow P&L window does not change the FY-to-date result base', async () => {
    const { computeConsolidatedProfitLoss } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedProfitLoss(payload, userA, {
      fiscalYear: fy26.id,
      from: '2026-07-01',
      to: '2026-12-31',
    })
    // No ordinary movement after June in scope A: the narrow window is empty,
    // while the Balance Sheet current-year result remains 910.
    expect(res.totals.netProfit).toBeCloseTo(0, 2)
    expect(res.period.to).toContain('2026-12-31')
  })
})

describe('Consolidated Balance Sheet', () => {
  maybe('A1/A2/A11: as-of position includes FY movements outside the P&L window', async () => {
    const { computeConsolidatedBalanceSheet } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedBalanceSheet(payload, userA, {
      fiscalYear: fy26.id,
      from: '2026-07-01',
      to: '2026-12-31',
    })

    // Cash: parent 1800 + branch 190; B-UNM 75 → gross current assets 2065,
    // netted by the 80 contra-asset to 1985 (engine reports net section totals).
    expect(res.totals.currentAssets).toBeCloseTo(1985, 2)
    expect(res.totals.contraAssets).toBeCloseTo(80, 2)
    expect(res.totals.netAssets).toBeCloseTo(1985, 2)
    expect(res.totals.assets).toBeCloseTo(1985, 2)
    expect(res.totals.liabilities).toBeCloseTo(75, 2)
    expect(res.totals.equity).toBeCloseTo(1000, 2)
    // Current-year result = FY start → as-of (not the Jul–Dec P&L window).
    expect(res.totals.currentYearResult).toBeCloseTo(910, 2)
    expect(res.resultBasis.currentYearResult).toBeCloseTo(910, 2)
    expect(res.resultBasis.asOf).toContain('2026-12-31')
    expect(res.balanced).toBe(true)
    expect(res.totals.liabilitiesAndEquity).toBeCloseTo(1985, 2)
    expect(res.reconciled).toBe(true)
  })

  maybe('A3/A6: opening balances count exactly once; draft ignored and disclosed', async () => {
    const { computeConsolidatedBalanceSheet } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedBalanceSheet(payload, userOB, {
      fiscalYear: fy27.id,
      to: '2027-12-31',
    })

    // Posted linked OB 500 counted once + unposted approved 200 + OBREV JE 300
    // + ordinary 100. Draft 999 must be absent.
    expect(res.totals.assets).toBeCloseTo(1100, 2)
    expect(res.totals.assets).not.toBeCloseTo(1600, 2) // no double count
    expect(res.disclosures.openingBalances.source).toBe('opening-balances')
    expect(res.disclosures.openingBalances.unpostedEntriesAdded).toBe(2)
    expect(res.disclosures.openingBalances.draftEntriesIgnored).toBe(2)
    expect(
      res.integrityWarnings.some((w: string) => /draft/i.test(w)),
    ).toBe(true)
    // The draft amount never leaks into the statement.
    expect(res.totals.assets).toBeLessThan(2000)
    expect(res.balanced).toBe(true)
  })

  maybe('A5: closing entries excluded from P&L but their equity effect stays in the BS', async () => {
    const { computeConsolidatedProfitLoss, computeConsolidatedBalanceSheet } = await import(
      './consolidatedFinancialStatements'
    )
    const batch = await payload.create({
      collection: 'closing-batches',
      data: {
        parent: parentOB.id,
        sourceFiscalYear: fy27.id,
        successorFiscalYear: fy28.id,
        status: 'completed',
      },
      overrideAccess: true,
    })
    // Zero the FY2027 income to retained earnings (the accepted closing shape).
    await makeJE(
      parentOB.id,
      '2027-12-31',
      [
        { account: acct.obrevInc.id, debit: 300 },
        { account: acct.ordInc.id, debit: 100 },
        { account: acct.uEq.id, credit: 400 },
      ],
      { closingBatch: batch.id },
    )

    const pl = await computeConsolidatedProfitLoss(payload, userOB, {
      fiscalYear: fy27.id,
      from: '2027-01-01',
      to: '2027-12-31',
    })
    // Closing JE excluded from P&L: only the 100 ordinary income remains
    // (the 300 OBREV income came from an opening-balance JE and is excluded).
    expect(pl.totals.income).toBeCloseTo(100, 2)
    expect(pl.totals.netProfit).toBeCloseTo(100, 2)
    expect(pl.disclosures.openingBalances.excludedClosingEntries).toBeGreaterThanOrEqual(1)

    const bs = await computeConsolidatedBalanceSheet(payload, userOB, {
      fiscalYear: fy27.id,
      to: '2027-12-31',
    })
    // Result is folded into retained earnings; residual current-year result is 0.
    expect(bs.resultBasis.closingPostedWithinScope).toBe(true)
    expect(bs.totals.currentYearResult).toBeCloseTo(0, 2)
    // Equity retains the closed result: 500 capital + 200 OB retained + 400 closed.
    expect(bs.totals.equity).toBeCloseTo(1100, 2)
    expect(bs.balanced).toBe(true)
  })
})

describe('Consolidation policy', () => {
  maybe('A7: mixed commercial/non-profit scope requires explicit opt-in', async () => {
    const { computeConsolidatedProfitLoss, ConsolidatedStatementError } = await import(
      './consolidatedFinancialStatements'
    )
    let error: any = null
    try {
      await computeConsolidatedProfitLoss(payload, userMix, {
        fiscalYear: fy26.id,
        from: '2026-01-01',
        to: '2026-12-31',
      })
    } catch (e) {
      error = e
    }
    expect(error).toBeTruthy()
    expect(error instanceof ConsolidatedStatementError).toBe(true)
    expect(error.code).toBe('MIXED_ORGANISATION_MODEL')

    const allowed = await computeConsolidatedProfitLoss(payload, userMix, {
      fiscalYear: fy26.id,
      from: '2026-01-01',
      to: '2026-12-31',
      allowMixedModel: true,
    })
    expect(allowed.scope.model).toBe('mixed')
    expect(allowed.scope.mixedModel).toBe(true)
    expect(allowed.disclosures.mixedModel.mixed).toBe(true)
    expect(allowed.scope.modelGroups.length).toBe(2)
  })

  maybe('A8: inter-branch elimination is explicitly deferred', async () => {
    const { computeConsolidatedBalanceSheet } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedBalanceSheet(payload, userA, {
      fiscalYear: fy26.id,
      to: '2026-12-31',
    })
    expect(res.disclosures.interBranchElimination.status).toBe('deferred')
    expect(typeof res.disclosures.interBranchElimination.detectedTransferEntries).toBe('number')
  })

  maybe('scope guard: foreign branch is rejected', async () => {
    const { computeConsolidatedBalanceSheet } = await import('./consolidatedFinancialStatements')
    await expect(
      computeConsolidatedBalanceSheet(payload, userA, { branch: parentMix.id, to: '2026-12-31' }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED_TENANT' })
  })

  maybe('branch filter narrows scope to the branch only', async () => {
    const { computeConsolidatedBalanceSheet } = await import('./consolidatedFinancialStatements')
    const res = await computeConsolidatedBalanceSheet(payload, userA, {
      fiscalYear: fy26.id,
      branch: branchA.id,
      to: '2026-12-31',
    })
    expect(res.scope.branchFilter).toBe(Number(branchA.id))
    expect(res.scope.tenants.length).toBe(1)
    expect(res.scope.tenants[0]!.id).toBe(Number(branchA.id))
  })
})

describe('Central-only API endpoints', () => {
  const call = async (path: string, params: Record<string, string>, authUser: any) => {
    const { JournalEntries } = await import('../collections/JournalEntries')
    const ep = (JournalEntries as any).endpoints.find((e: any) => e.path === path)
    const qs = new URLSearchParams(params).toString()
    const req = {
      user: authUser,
      payload,
      url: `http://localhost/api/journal-entries${path}?${qs}`,
    } as any
    const res = await ep.handler(req)
    return { status: res.status, body: await res.json() }
  }

  maybe('endpoints reject anonymous callers with 401', async () => {
    for (const path of ['/consolidated-profit-loss', '/consolidated-balance-sheet']) {
      const { status } = await call(path, { tenant: String(parentA.id) }, null)
      expect(status).toBe(401)
    }
  })

  maybe('endpoints reject branch users with 403', async () => {
    for (const path of ['/consolidated-profit-loss', '/consolidated-balance-sheet']) {
      const { status } = await call(path, { tenant: String(parentA.id) }, userIllaka)
      expect(status).toBe(403)
    }
  })

  maybe('central user receives consolidated statements over the endpoint', async () => {
    const pl = await call(
      '/consolidated-profit-loss',
      { tenant: String(parentA.id), fiscalYear: String(fy26.id) },
      userA,
    )
    expect(pl.status).toBe(200)
    expect(pl.body.statement).toBe('profit-loss')
    expect(pl.body.totals.netProfit).toBeCloseTo(910, 2)

    const bs = await call(
      '/consolidated-balance-sheet',
      { tenant: String(parentA.id), fiscalYear: String(fy26.id) },
      userA,
    )
    expect(bs.status).toBe(200)
    expect(bs.body.balanced).toBe(true)
    expect(bs.body.totals.liabilitiesAndEquity).toBeCloseTo(1985, 2)
  })

  maybe('mixed-model endpoint returns 409 with a machine-readable code', async () => {
    const denied = await call(
      '/consolidated-profit-loss',
      { tenant: String(parentMix.id), fiscalYear: String(fy26.id) },
      userMix,
    )
    expect(denied.status).toBe(409)
    expect(denied.body.code).toBe('MIXED_ORGANISATION_MODEL')

    const allowed = await call(
      '/consolidated-profit-loss',
      {
        tenant: String(parentMix.id),
        fiscalYear: String(fy26.id),
        allowMixedModel: 'true',
      },
      userMix,
    )
    expect(allowed.status).toBe(200)
    expect(allowed.body.scope.model).toBe('mixed')
  })
})
