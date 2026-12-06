const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'
// Fixtures create elevated-role users; the users hook otherwise flattens them to 'user'.
process.env.SEED_LOCAL = 'true'
import { purgeTestFixtures } from './testFixturesCleanup'

let payload: any = null
let dbAvailable = false
let parent: any, user: any
let acctA: any, acctL: any, templateA: any, templateL: any

async function callBsEndpoint(params: Record<string, string>, authUser: any = user) {
  // Exercise the actual registered endpoint handler
  const { JournalEntries } = await import('../collections/JournalEntries')
  const ep = (JournalEntries as any).endpoints.find((e: any) => e.path === '/balance-sheet')
  const qs = new URLSearchParams(params).toString()
  const req = {
    user: authUser,
    payload,
    url: `http://localhost/api/journal-entries/balance-sheet?${qs}`,
  } as any
  const res = await ep.handler(req)
  const body = await res.json()
  return { status: res.status, body }
}

beforeAll(async () => {
  try {
    await purgeTestFixtures(['bsep'], ['BSEA', 'BSEL'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload
    parent = await payload.create({ collection: 'tenants', data: { name: 'BSEP', slug: 'bsep', code: 'BSEP', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parent.id }, overrideAccess: true })
    user = await payload.create({ collection: 'users', data: { email: 'bsep@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parent.id }], tenant: parent.id }, overrideAccess: true })
    templateA = await payload.create({ collection: 'coa-template-accounts', data: { name: 'BS-EA', code: 'BSEA', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    templateL = await payload.create({ collection: 'coa-template-accounts', data: { name: 'BS-EL', code: 'BSEL', type: 'liability', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
    acctA = await payload.create({ collection: 'gl-accounts', data: { code: 'BSEA1', name: 'BSEA1', type: 'asset', tenant: parent.id, sourceTemplateAccount: templateA.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    acctL = await payload.create({ collection: 'gl-accounts', data: { code: 'BSEL1', name: 'BSEL1', type: 'liability', tenant: parent.id, sourceTemplateAccount: templateL.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' }, overrideAccess: true })
  } catch (e) { dbAvailable = false }
}, 120000)

afterAll(async () => { if (payload?.db?.destroy) await payload.db.destroy().catch(() => {}) })

const maybe = (name: string, fn: () => Promise<void>) => it(name, async () => {
  if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
  await fn()
})

function assetBalance(body: any) { return body.totals?.assets ?? 0 }

describe('Balance Sheet endpoint (actual handler)', () => {
  maybe('1) verified linked OB JE counted once', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE1', startDate: '2041-01-01', endDate: '2041-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 1000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -1000, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2041-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 1000 }, { account: acctL.id, credit: 1000 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2041-02-01', to: '2041-12-31', fiscalYear: String(fy.id) })
    expect(body.reconciled).toBe(true)
    expect(assetBalance(body)).toBe(1000)
  })

  maybe('2) voided OB JE + reversal do not re-add original OB', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE2', startDate: '2042-01-01', endDate: '2042-12-31', status: 'open', isActive: true }, overrideAccess: true })
    const obA = await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 500, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const obL = await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -500, tenant: parent.id, status: 'approved' }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const je = await payload.create({ collection: 'journal-entries', data: { date: '2042-01-01', narration: 'OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 500 }, { account: acctL.id, credit: 500 }], isOpenBalanceEntry: true }, overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obA.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.update({ collection: 'opening-balances', id: obL.id, data: { status: 'posted', postedToJournal: true, postedJournalEntry: je.id }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    // Actual void workflow: create reversal + mark void
    await payload.create({ collection: 'journal-entries', data: { date: '2042-01-02', narration: '[VOID] OB', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, credit: 500 }, { account: acctL.id, debit: 500 }] }, overrideAccess: true })
    await payload.update({ collection: 'journal-entries', id: je.id, data: { status: 'void' }, overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2042-02-01', to: '2042-12-31', fiscalYear: String(fy.id) })
    // Voided original JE excluded from sums; reversal is a real posted JE.
    // OB doc not re-added. Net = reversal only = -500 (no double counting).
    expect(assetBalance(body)).toBe(-500)
  })

  maybe('3) unresolved postedToJournal=true returns integrity warning and unreconciled', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE3', startDate: '2043-01-01', endDate: '2043-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 300, tenant: parent.id, status: 'posted', postedToJournal: true }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -300, tenant: parent.id, status: 'posted', postedToJournal: true }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2043-02-01', to: '2043-12-31', fiscalYear: String(fy.id) })
    expect(body.reconciled).toBe(false)
    expect(body.integrityWarnings.length).toBeGreaterThan(0)
  })

  maybe('4) missing linked JE - FK rejects (PG enforced)', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE4', startDate: '2044-01-01', endDate: '2044-12-31', status: 'open', isActive: true }, overrideAccess: true })
    let rejected = false
    try {
      await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 200, tenant: parent.id, status: 'posted', postedToJournal: true, postedJournalEntry: 999999 }, context: { systemOpeningWrite: true },
      overrideAccess: true })
    } catch (e) { rejected = true }
    expect(rejected).toBe(true)
  })

  maybe('5) unposted OB (postedToJournal=false) included as unposted opening balance', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE5', startDate: '2045-01-01', endDate: '2045-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctA.id, fiscalYear: fy.id, amount: 400, tenant: parent.id, status: 'approved', postedToJournal: false }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    await payload.create({ collection: 'opening-balances', data: { account: acctL.id, fiscalYear: fy.id, amount: -400, tenant: parent.id, status: 'approved', postedToJournal: false }, context: { systemOpeningWrite: true },
    overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2045-01-01', to: '2045-12-31', fiscalYear: String(fy.id) })
    expect(assetBalance(body)).toBe(400)
  })

  maybe('6) mid-year: opening and closing match consolidated TB', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE6', startDate: '2046-01-01', endDate: '2046-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2046-01-10', narration: 'Pre', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 100 }, { account: acctL.id, credit: 100 }] }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2046-03-01', narration: 'Period', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 50 }, { account: acctL.id, credit: 50 }] }, overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2046-02-01', to: '2046-03-31', fiscalYear: String(fy.id) })
    expect(assetBalance(body)).toBe(150) // 100 opening + 50 period
  })

  maybe('7) full-year + first-day unrelated JE stays period activity', async () => {
    const fy = await payload.create({ collection: 'fiscal-years', data: { tenant: parent.id, label: 'BSE7', startDate: '2047-01-01', endDate: '2047-12-31', status: 'open', isActive: true }, overrideAccess: true })
    await payload.create({ collection: 'journal-entries', data: { date: '2047-01-01', narration: 'Day1', status: 'posted', tenant: parent.id, fiscalYear: fy.id, lines: [{ account: acctA.id, debit: 250 }, { account: acctL.id, credit: 250 }] }, overrideAccess: true })
    const { body } = await callBsEndpoint({ tenant: String(parent.id), from: '2047-01-01', to: '2047-12-31', fiscalYear: String(fy.id) })
    expect(assetBalance(body)).toBe(250)
  })
})

export {}
