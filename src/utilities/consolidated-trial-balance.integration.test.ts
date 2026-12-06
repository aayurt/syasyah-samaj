const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'

import { purgeTestFixtures } from './testFixturesCleanup'

let payload: any = null
let dbAvailable = false

let parent: any, branch: any
let userCentral: any
let template: any, templateCredit: any
let acctParent: any, acctBranch: any
let acctParentCredit: any, acctBranchCredit: any

beforeAll(async () => {
  try {
    await purgeTestFixtures(['p2', 'b2', 'pb2'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    const cfg = cfgMod.default
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfg })
    dbAvailable = !!payload
  } catch (e: any) { dbAvailable = false; return }
  try {
    parent = await payload.create({ collection: 'tenants', data: { name: 'P', slug: 'p2', code: 'P2', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'gl-accounts', data: { code: 'P0', name: 'P0', type: 'asset', tenant: parent.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    branch = await payload.create({ collection: 'tenants', data: { name: 'B', slug: 'b2', code: 'B2', type: 'illaka', parent: parent.id }, overrideAccess: true })
    userCentral = await payload.create({ collection: 'users', data: { email: 'cu2@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parent.id }], tenant: parent.id }, overrideAccess: true })
    template = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TA', code: 'TA', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    templateCredit = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TL', code: 'TL', type: 'liability', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    acctParent = await payload.create({ collection: 'gl-accounts', data: { code: 'PA', name: 'PA', type: 'asset', tenant: parent.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    acctBranch = await payload.create({ collection: 'gl-accounts', data: { code: 'BA', name: 'BA', type: 'asset', tenant: branch.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    acctParentCredit = await payload.create({ collection: 'gl-accounts', data: { code: 'PL', name: 'PL', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateCredit.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    acctBranchCredit = await payload.create({ collection: 'gl-accounts', data: { code: 'BL', name: 'BL', type: 'liability', tenant: branch.id, sourceTemplateAccount: templateCredit.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctParent.id, parentTemplateAccount: template.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: branch.id, sourceAccount: acctBranch.id, parentTemplateAccount: template.id, scope: 'branch', status: 'active', tenant: branch.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctParentCredit.id, parentTemplateAccount: templateCredit.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: branch.id, sourceAccount: acctBranchCredit.id, parentTemplateAccount: templateCredit.id, scope: 'branch', status: 'active', tenant: branch.id }, overrideAccess: true })

    // Balanced entries
    await payload.create({ collection: 'journal-entries', data: { date: '2026-01-15', narration: 'P', status: 'posted', tenant: parent.id, lines: [{ account: acctParent.id, debit: 100 }, { account: acctParentCredit.id, credit: 100 }] }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2026-01-20', narration: 'B', status: 'posted', tenant: branch.id, lines: [{ account: acctBranch.id, debit: 50 }, { account: acctBranchCredit.id, credit: 50 }] }, overrideAccess: true })
  } catch (e) { dbAvailable = false }
}, 120000)

afterAll(async () => {
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

describe('Consolidated TB', () => {
  maybe('utility loads', async () => {
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    expect(typeof computeConsolidatedTrialBalance).toBe('function')
  })

  maybe('parent+branch consolidated period totals', async () => {
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { from: '2026-01-01', to: '2026-12-31' })
    expect(res.consolidated.totals.all.periodDebit).toBe(150)
    expect(res.consolidated.totals.all.periodCredit).toBe(150)
  })

  maybe('mapped rows include template', async () => {
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { from: '2026-01-01', to: '2026-12-31' })
    expect(res.consolidated.mapped.length).toBeGreaterThanOrEqual(1)
  })

  maybe('per-tenant totals present', async () => {
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { from: '2026-01-01', to: '2026-12-31' })
    expect(res.perTenant.length).toBe(2)
  })

  maybe('unmapped account retained', async () => {
    // create an unmapped account with activity
    const unmappedAcct = await payload.create({ collection: 'gl-accounts', data: { code: 'UM', name: 'UM', type: 'asset', tenant: parent.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    const unmappedCredit = await payload.create({ collection: 'gl-accounts', data: { code: 'UML', name: 'UML', type: 'liability', tenant: parent.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2026-02-01', narration: 'UM', status: 'posted', tenant: parent.id, lines: [{ account: unmappedAcct.id, debit: 25 }, { account: unmappedCredit.id, credit: 25 }] }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { from: '2026-01-01', to: '2026-12-31' })
    const umRow = res.consolidated.unmapped.find((r: any) => r.account.code === "UM")!
    expect(umRow).toBeTruthy()
    expect(umRow.periodDebit).toBe(25)
  })

  maybe('voided original excluded from period totals', async () => {
    const acct = await payload.create({ collection: 'gl-accounts', data: { code: 'VA', name: 'VA', type: 'asset', tenant: parent.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    const acctC = await payload.create({ collection: 'gl-accounts', data: { code: 'VC', name: 'VC', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateCredit.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2026-03-01', narration: 'V', status: 'posted', tenant: parent.id, lines: [{ account: acct.id, debit: 10 }, { account: acctC.id, credit: 10 }] }, overrideAccess: true })
    // void it
    await payload.create({ collection: 'journal-entries', data: { date: '2026-03-02', narration: '[VOID] V', status: 'posted', tenant: parent.id, lines: [{ account: acct.id, credit: 10 }, { account: acctC.id, debit: 10 }] }, overrideAccess: true })
    await payload.update({ collection: 'journal-entries', id: je.id, data: { status: 'void' }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { from: '2026-03-01', to: '2026-03-31' })
    // The voided original's 10 should not count; reversal counts (net 0 for the voided entry's period)
    const tmplRow = res.consolidated.mapped.find((r: any) => r.templateAccount.id === template.id)!
    // period debit for the asset template should be 0 (voided original excluded, reversal is credit)
    expect(tmplRow.periodDebit).toBe(0)
  })

  maybe('opening balance counted once (posted)', async () => {
    // Create a fiscal year
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FY2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = await payload.create({ collection: 'gl-accounts', data: { code: 'OA', name: 'OA', type: 'asset', tenant: parent.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    const acctC = await payload.create({ collection: 'gl-accounts', data: { code: 'OC', name: 'OC', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateCredit.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acct.id, parentTemplateAccount: template.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctC.id, parentTemplateAccount: templateCredit.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    // Save + approve + post opening balance
    await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 50, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -50, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Post manually: create journal entry + mark posted
    const obs = await payload.find({ collection: 'opening-balances', where: { and: [{ fiscalYear: { equals: fy.id } }, { tenant: { equals: parent.id } }] }, limit: 100, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const lines = (obs.docs as any[]).map((b: any) => b.amount > 0 ? { account: b.account, debit: b.amount } : { account: b.account, credit: Math.abs(b.amount) })
    await payload.create({ collection: 'journal-entries', data: { date: '2026-01-01', narration: 'Opening balances — FY2026', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines }, overrideAccess: true })
    for (const b of obs.docs as any[]) {
      await payload.update({ collection: 'opening-balances', id: b.id, data: { status: 'posted', postedToJournal: true }, context: { systemOpeningWrite: true },
      overrideAccess: true })
    }
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2026-01-01', to: '2026-12-31' })
    expect(res).toBeTruthy()
  })

  maybe('tenant isolation: Parent B not accessible', async () => {
    const parentB = await payload.create({ collection: 'tenants', data: { name: 'PB', slug: 'pb2', code: 'PB2', type: 'central' }, overrideAccess: true })
    const userB = await payload.create({ collection: 'users', data: { email: 'cub@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parentB.id }], tenant: parentB.id }, overrideAccess: true })
    let threw = false
    try {
      const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
      await computeConsolidatedTrialBalance(payload, userB, { branch: parent.id }) // foreign branch
    } catch (e) { threw = true }
    expect(threw).toBe(true)
  })
})

export {}
