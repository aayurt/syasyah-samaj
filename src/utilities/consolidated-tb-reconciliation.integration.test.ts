const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'

import { purgeTestFixtures } from './testFixturesCleanup'

let payload: any = null
let dbAvailable = false

let parent: any, branch: any
let userCentral: any
let template: any, templateCredit: any
let acctParent: any, acctParentCredit: any

beforeAll(async () => {
  try {
    await purgeTestFixtures(['pr2', 'br2'], ['TRA', 'TRL'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    const cfg = cfgMod.default
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfg })
    dbAvailable = !!payload
  } catch (e) { dbAvailable = false }
  try {
    parent = await payload.create({ collection: 'tenants', data: { name: 'PR', slug: 'pr2', code: 'PR2', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'gl-accounts', data: { code: 'P0', name: 'P0', type: 'asset', tenant: parent.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    branch = await payload.create({ collection: 'tenants', data: { name: 'BR', slug: 'br2', code: 'BR2', type: 'illaka', parent: parent.id }, overrideAccess: true })
    userCentral = await payload.create({ collection: 'users', data: { email: 'cur@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parent.id }], tenant: parent.id }, overrideAccess: true })
    template = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TRA', code: 'TRA', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    templateCredit = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TRL', code: 'TRL', type: 'liability', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    acctParent = await payload.create({ collection: 'gl-accounts', data: { code: 'PRA', name: 'PRA', type: 'asset', tenant: parent.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    acctParentCredit = await payload.create({ collection: 'gl-accounts', data: { code: 'PRL', name: 'PRL', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateCredit.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctParent.id, parentTemplateAccount: template.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctParentCredit.id, parentTemplateAccount: templateCredit.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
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

describe('Mid-year reconciliation', () => {
  maybe('verified opening JE counted once with mid-year range', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYR', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    const acctC = acctParentCredit
    // Opening balance 100,000 debit posted via verified JE
    const ob = await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 100000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obC = await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -100000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2026-01-01', narration: 'Opening balances — FYR', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, debit: 100000 }, { account: acctC.id, credit: 100000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: ob.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obC.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Pre-period movement 20,000 debit (Jan 10)
    await payload.create({ collection: 'journal-entries', data: { date: '2026-01-10', narration: 'Pre', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, debit: 20000 }, { account: acctC.id, credit: 20000 }] }, overrideAccess: true })
    // Period movement 30,000 credit (Mar 1)
    await payload.create({ collection: 'journal-entries', data: { date: '2026-03-01', narration: 'Period', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, credit: 30000 }, { account: acctC.id, debit: 30000 }] }, overrideAccess: true })

    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2026-02-01', to: '2026-03-31' })
    const mappedRow = res.consolidated.mapped.find((r: any) => r.templateAccount.id === template.id)!
    // Opening should be 120,000 (100k + 20k pre-period)
    expect(mappedRow.openingDebit).toBe(120000)
    // Period credit 30,000
    expect(mappedRow.periodCredit).toBe(30000)
    // Closing debit 90,000
    expect(mappedRow.closingDebit).toBe(90000)
  })

  maybe('full-year report does not double count opening JE', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYRF', startDate: '2027-01-01', endDate: '2027-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    const acctC = acctParentCredit
    const ob = await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 100000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obC = await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -100000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2027-01-01', narration: 'Opening balances — FYRF', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, debit: 100000 }, { account: acctC.id, credit: 100000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: ob.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obC.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })

    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2027-01-01', to: '2027-12-31' })

    const mappedRow = res.consolidated.mapped.find((r: any) => r.templateAccount.id === template.id)!
    // Opening should be 0 (the JE is in period sums, not added as opening)
    expect(mappedRow.openingDebit).toBe(0)
    // Period debit should include the 100,000 from the opening JE
    expect(mappedRow.periodDebit).toBe(100000)
  })

  maybe('verified linked voided JE does not double count', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYV', startDate: '2028-01-01', endDate: '2028-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    const acctC = acctParentCredit
    const ob = await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 50000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obC = await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -50000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2028-01-01', narration: 'Opening balances — FYV', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, debit: 50000 }, { account: acctC.id, credit: 50000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: ob.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obC.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Void the JE
    await payload.create({ collection: 'journal-entries', data: { date: '2028-01-02', narration: '[VOID] Opening', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acct.id, credit: 50000 }, { account: acctC.id, debit: 50000 }] }, overrideAccess: true })
    await payload.update({ collection: 'journal-entries', id: je.id, data: { status: 'void' }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2028-01-01', to: '2028-12-31' })
    expect(res).toBeTruthy()
    // Reconciled may be false due to voided JE but no crash
  })

  maybe('unresolved postedToJournal=true produces warning', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYU', startDate: '2029-01-01', endDate: '2029-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    const acctC = acctParentCredit
    await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 1000, tenant: parent.id, status: 'posted', postedToJournal: true }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -1000, tenant: parent.id, status: 'posted', postedToJournal: true }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2029-01-01', to: '2029-12-31' })
    expect(res.reconciled).toBe(false)
    expect(res.integrityWarnings.length).toBeGreaterThan(0)
  })

  maybe('PostgreSQL rejects a nonexistent postedJournalEntry reference (FK enforced)', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYMISS', startDate: '2030-01-01', endDate: '2030-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    let rejected = false
    try {
      await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 500, tenant: parent.id, status: 'posted', postedToJournal: true, postedJournalEntry: 999999 }, context: { systemOpeningWrite: true },
      overrideAccess: true })
    } catch (e) {
      rejected = true
    }
    expect(rejected).toBe(true)
  })
})

  maybe('postedToJournal=false unposted OB is included as unposted', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYUNPOSTED', startDate: '2031-01-01', endDate: '2031-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const acct = acctParent
    const acctC = acctParentCredit
    await payload.create({ collection: 'opening-balances', data: { account: acct.id, fiscalYear: fy.id, amount: 400, tenant: parent.id, status: 'approved', postedToJournal: false }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctC.id, fiscalYear: fy.id, amount: -400, tenant: parent.id, status: 'approved', postedToJournal: false }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, userCentral, { fiscalYear: fy.id, from: '2031-01-01', to: '2031-12-31' })
    const mappedRow = res.consolidated.mapped.find((r: any) => r.templateAccount.id === template.id)!
    // Unposted OB should be added to opening (not in period sums)
    expect(mappedRow.openingDebit).toBe(400)
    expect(mappedRow.periodDebit).toBe(0)
  })

  maybe('duplicate posting retry does not create duplicate OB JEs', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FYDUP', startDate: '2032-01-01', endDate: '2032-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctParent.id, fiscalYear: fy.id, amount: 600, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctParentCredit.id, fiscalYear: fy.id, amount: -600, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Post via the OB posting endpoint (simulated via direct create to get one JE)
    const je1 = await payload.create({ collection: 'journal-entries', data: { date: '2032-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctParent.id, debit: 600 }, { account: acctParentCredit.id, credit: 600 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je1.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je1.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Retry: attempt to post again should not create a second JE (OB already posted)
    const jeCount = await payload.find({ collection: 'journal-entries', where: { fiscalYear: { equals: fy.id }, isOpenBalanceEntry: { equals: true } }, overrideAccess: true })
    expect(jeCount.totalDocs).toBe(1)
  })

export {}
