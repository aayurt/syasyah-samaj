const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'
import { purgeTestFixtures } from './testFixturesCleanup'

let payload: any = null
let dbAvailable = false
let parent: any, user: any, template: any, templateC: any, acctA: any, acctL: any

beforeAll(async () => {
  try {
    await purgeTestFixtures(['fbnd'], ['FBA', 'FBL'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload
    parent = await payload.create({ collection: 'tenants', data: { name: 'FBND', slug: 'fbnd', code: 'FBND', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parent.id }, overrideAccess: true })
    user = await payload.create({ collection: 'users', data: { email: 'fbnd@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parent.id }], tenant: parent.id }, overrideAccess: true })
    template = await payload.create({ collection: 'coa-template-accounts', data: { name: 'FBA', code: 'FBA', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    templateC = await payload.create({ collection: 'coa-template-accounts', data: { name: 'FBL', code: 'FBL', type: 'liability', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    acctA = await payload.create({ collection: 'gl-accounts', data: { code: 'FBA1', name: 'FBA1', type: 'asset', tenant: parent.id, sourceTemplateAccount: template.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    acctL = await payload.create({ collection: 'gl-accounts', data: { code: 'FBL1', name: 'FBL1', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateC.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctA.id, parentTemplateAccount: template.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
    await payload.create({ collection: 'account-mappings', data: { parentTenant: parent.id, sourceTenant: parent.id, sourceAccount: acctL.id, parentTemplateAccount: templateC.id, scope: 'parent', status: 'active', tenant: parent.id }, overrideAccess: true })
  } catch (e) { dbAvailable = false }
}, 120000)

afterAll(async () => { if (payload?.db?.destroy) await payload.db.destroy().catch(() => {}) })

const maybe = (name: string, fn: () => Promise<void>) => it(name, async () => {
  if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
  await fn()
})

function findRow(res: any, templateId: any) {
  return res.consolidated.mapped.find((r: any) => String(r.templateAccount.id) === String(templateId))
}

async function bsForAcct(fyId: any, from: string, to: string) {
  const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
  const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fyId, from, to })
  return res
}

describe('Fiscal-year date boundary (KTM)', () => {
  maybe('1) FY opening JE on first day - counted once', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB1', startDate: '2031-01-01', endDate: '2031-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 1000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -1000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2031-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 1000 }, { account: acctL.id, credit: 1000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2031-01-01', to: '2031-12-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(0)
    expect(row.periodDebit).toBe(1000)
    expect(row.closingDebit).toBe(1000)
  })

  maybe('2) Ordinary JE on first day stays period activity', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB2', startDate: '2032-01-01', endDate: '2032-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2032-01-01', narration: 'Day1', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 500 }, { account: acctL.id, credit: 500 }] }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2032-01-01', to: '2032-12-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(0)
    expect(row.periodDebit).toBe(500)
  })

  maybe('3) Full fiscal year - opening counted once', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB3', startDate: '2033-01-01', endDate: '2033-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 2000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -2000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2033-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 2000 }, { account: acctL.id, credit: 2000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2033-06-01', narration: 'Mid', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 300 }, { account: acctL.id, credit: 300 }] }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2033-01-01', to: '2033-12-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(0)
    expect(row.periodDebit).toBe(2300)
    expect(row.closingDebit).toBe(2300)
  })

  maybe('4) Report beginning on first day', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB4', startDate: '2034-01-01', endDate: '2034-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2034-01-01', narration: 'D1', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 100 }, { account: acctL.id, credit: 100 }] }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2034-02-01', narration: 'D2', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 200 }, { account: acctL.id, credit: 200 }] }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2034-01-01', to: '2034-03-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(0)
    expect(row.periodDebit).toBe(300)
  })

  maybe('5) Report beginning after first day - mid-year opening', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB5', startDate: '2035-01-01', endDate: '2035-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2035-01-01', narration: 'D1', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 100 }, { account: acctL.id, credit: 100 }] }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2035-03-01', narration: 'D2', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 200 }, { account: acctL.id, credit: 200 }] }, overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2035-02-01', to: '2035-03-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(100)
    expect(row.periodDebit).toBe(200)
    expect(row.closingDebit).toBe(300)
  })

  maybe('6) Asia/Kathmandu timezone boundary - FY start is not shifted to previous UTC day', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'FB6', startDate: '2036-01-01', endDate: '2036-12-31', status: 'open', isActive: true }, overrideAccess: true })
    // Verify stored FY start is KTM midnight (UTC 2035-12-31T18:15:00Z)
    const fyDoc = await payload.findByID({ collection: 'fiscal-years', id: fy.id, overrideAccess: true })
    const start = new Date(fyDoc.startDate)
    // The KTM date should be 2036-01-01
    const ktmDate = start.toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' })
    expect(ktmDate).toBe('2036-01-01')
    // OB JE on first day must not be double-counted in full-year report
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 700, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -700, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2036-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 700 }, { account: acctL.id, credit: 700 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { computeConsolidatedTrialBalance } = await import('./consolidatedTrialBalance')
    const res = await computeConsolidatedTrialBalance(payload, user, { fiscalYear: fy.id, from: '2036-01-01', to: '2036-12-31' })
    const row = findRow(res, template.id)
    expect(row.openingDebit).toBe(0)
    expect(row.periodDebit).toBe(700)
  })
})

export {}
