/**
 * Phase 2 — fiscal-close carry-forward provenance integration tests.
 *
 * Real Payload + PostgreSQL; the suite fails loudly when the DB is unavailable
 * instead of silently skipping.
 *
 * Regression covered here: posting an opening-balance batch creates a posted
 * journal entry (`isOpenBalanceEntry: true`) dated on the fiscal-year start
 * date, i.e. *inside* the closing period. The old close logic added the
 * opening-balance row amounts on top of that journal entry, so every posted
 * opening batch was counted twice and the successor year received a doubled
 * carry-forward. The close endpoint now mirrors
 * `loadJournalForBalanceSheet`: rows represented by a posted JE are skipped,
 * approved/posted unposted rows are added exactly once, drafts and
 * reversed/rejected rows are ignored.
 *
 * Also covered:
 *  - a target year with posted opening balances aborts the close (400) instead
 *    of deleting ledger-backed rows;
 *  - an unbalanced current-year opening position aborts before any carry (400);
 *  - re-closing replaces draft carry rows without duplicating them;
 *  - income/expense accounts are never carried forward (closed to zero);
 *  - reversing an opening-balance batch leaves a zero carry (no resurrection).
 */
const DB_URL =
  process.env.DATABASE_URI ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@localhost:5432/syasyah'

import { purgeTestFixtures } from './testFixturesCleanup'

let payload: any = null
let dbAvailable = false

let parent: any
let userAdmin: any
let acctAsset: any
let acctLiab: any
let acctIncome: any
let acctExpense: any

// Non-overlapping BS/AD year pairs used by the individual scenarios. A new
// pair is allocated per test so tests do not depend on execution order.
const BS_YEAR_BASE = 2090
const AD_YEAR_BASE = 2041
let pairCounter = 0

async function makeYear(label: string, bsYear: number, adYear: number) {
  return payload.create({
    collection: 'fiscal-years',
    data: {
      tenant: parent.id,
      label,
      bs_year: bsYear,
      startDate: `${adYear}-01-01`,
      endDate: `${adYear}-12-31`,
      status: 'open',
      isActive: false,
    },
    overrideAccess: true,
  })
}

/** Allocate a contiguous source/successor fiscal-year pair. */
async function makeYearPair(): Promise<{ source: any; target: any }> {
  const n = pairCounter++
  const bs = BS_YEAR_BASE + n * 2
  const ad = AD_YEAR_BASE + n * 2
  const source = await makeYear(`FCOB-${bs}`, bs, ad)
  const target = await makeYear(`FCOB-${bs + 1}`, bs + 1, ad + 1)
  return { source, target }
}

function endpointOf(collection: any, path: string) {
  return (collection as any).endpoints.find((e: any) => e.path === path)
}

async function callClose(fiscalYearId: number | string, user: any = userAdmin) {
  const { FiscalYears } = await import('../collections/FiscalYears')
  const ep = endpointOf(FiscalYears, '/:id/close')
  const req = {
    user,
    payload,
    routeParams: { id: String(fiscalYearId) },
    url: `http://localhost/api/fiscal-years/${fiscalYearId}/close`,
  } as any
  const res = await ep.handler(req)
  return { status: res.status, body: await res.json() }
}

async function callOpeningBalances(path: string, body: any, user: any = userAdmin) {
  const { OpeningBalances } = await import('../collections/OpeningBalances')
  const ep = endpointOf(OpeningBalances, path)
  const req = {
    user,
    payload,
    url: `http://localhost/api/opening-balances${path}`,
    json: async () => body,
  } as any
  const res = await ep.handler(req)
  return { status: res.status, body: await res.json() }
}

async function makeOpeningRow(
  fiscalYearId: number | string,
  accountId: number | string,
  amount: number,
) {
  // Direct CRUD is demoted to `draft` by the workflow guard; approval goes
  // through the real /approve endpoint so the fixture follows the user flow.
  return payload.create({
    collection: 'opening-balances',
    data: {
      account: accountId,
      fiscalYear: fiscalYearId,
      amount,
      tenant: parent.id,
    },
    overrideAccess: true,
  })
}

async function approveOpeningBalances(fiscalYearId: number | string) {
  return callOpeningBalances('/approve', { fiscalYear: fiscalYearId, tenant: parent.id })
}

/**
 * Seed the exact end state of a posted opening-balance batch: one posted
 * `isOpenBalanceEntry` journal entry dated on the fiscal-year start date (i.e.
 * inside the closing period) plus the posted opening-balance rows that point at
 * it. This mirrors what POST /api/opening-balances/post produces, without
 * depending on that endpoint's internals.
 */
async function seedPostedOpeningBatch(
  fiscalYearId: number | string,
  date: string,
  asset: number,
  liability: number,
) {
  const journal = await makePostedJournal(fiscalYearId, date, 'Opening balances', [
    { account: acctAsset.id, debit: Math.abs(asset) },
    { account: acctLiab.id, credit: Math.abs(liability) },
  ], { isOpenBalanceEntry: true })

  // Trusted workflow context: the Phase 3 guards freeze posted/reversed rows
  // and demote untrusted direct writes to draft.
  const trusted = { openingWorkflow: true }
  const a = await payload.create({
    collection: 'opening-balances',
    data: {
      account: acctAsset.id,
      fiscalYear: fiscalYearId,
      amount: asset,
      tenant: parent.id,
      status: 'posted',
      postedToJournal: true,
      postedJournalEntry: journal.id,
    },
    overrideAccess: true,
    context: trusted,
  })
  const l = await payload.create({
    collection: 'opening-balances',
    data: {
      account: acctLiab.id,
      fiscalYear: fiscalYearId,
      amount: liability,
      tenant: parent.id,
      status: 'posted',
      postedToJournal: true,
      postedJournalEntry: journal.id,
    },
    overrideAccess: true,
    context: trusted,
  })
  return { journal, a, l }
}

async function getOpeningBalances(fiscalYearId: number | string) {
  const res = await payload.find({
    collection: 'opening-balances',
    where: {
      and: [
        { fiscalYear: { equals: fiscalYearId } },
        { tenant: { equals: parent.id } },
      ],
    },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  return res.docs as any[]
}

async function amountByAccount(fiscalYearId: number | string): Promise<Map<number, number>> {
  const rows = await getOpeningBalances(fiscalYearId)
  const map = new Map<number, number>()
  for (const row of rows) {
    const accountId = Number(
      typeof row.account === 'object' && row.account ? row.account.id : row.account,
    )
    if (!Number.isFinite(accountId)) continue
    map.set(accountId, (map.get(accountId) ?? 0) + Number(row.amount || 0))
  }
  return map
}

async function makePostedJournal(
  fiscalYearId: number | string,
  date: string,
  narration: string,
  lines: any[],
  extra: Record<string, any> = {},
) {
  return payload.create({
    collection: 'journal-entries',
    data: {
      date,
      narration,
      status: 'posted',
      tenant: parent.id,
      fiscalYear: fiscalYearId,
      lines,
      ...extra,
    },
    overrideAccess: true,
  })
}

beforeAll(async () => {
  try {
    await purgeTestFixtures(['fcob'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    const cfg = cfgMod.default
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfg })
    dbAvailable = !!payload
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('DB setup failed', e)
    dbAvailable = false
    return
  }
  try {
    parent = await payload.create({
      collection: 'tenants',
      data: { name: 'FCOB', slug: 'fcob', code: 'FCOB', type: 'central' },
      overrideAccess: true,
    })
    // Trusted local fixture: without SEED_LOCAL the users beforeChange hook
    // demotes every role to 'user' when no authenticated req.user is present.
    process.env.SEED_LOCAL = 'true'
    userAdmin = await payload.create({
      collection: 'users',
      data: {
        email: 'fcob@test.local',
        password: 'password1234',
        role: 'admin',
        tenants: [{ tenant: parent.id }],
        tenant: parent.id,
      },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'account-groups',
      data: { name: 'FCOB-G', code: 'FCOB-G', type: 'asset', tenant: parent.id },
      overrideAccess: true,
    })
    acctAsset = await payload.create({
      collection: 'gl-accounts',
      data: {
        code: 'FCOB-A',
        name: 'FCOB Asset',
        type: 'asset',
        tenant: parent.id,
        financialStatement: 'balance-sheet',
        normalBalance: 'debit',
        currencyCode: 'NPR',
      },
      overrideAccess: true,
    })
    acctLiab = await payload.create({
      collection: 'gl-accounts',
      data: {
        code: 'FCOB-L',
        name: 'FCOB Liability',
        type: 'liability',
        tenant: parent.id,
        financialStatement: 'balance-sheet',
        normalBalance: 'credit',
        currencyCode: 'NPR',
      },
      overrideAccess: true,
    })
    acctIncome = await payload.create({
      collection: 'gl-accounts',
      data: {
        code: 'FCOB-I',
        name: 'FCOB Income',
        type: 'income',
        tenant: parent.id,
        financialStatement: 'income-statement',
        normalBalance: 'credit',
        currencyCode: 'NPR',
      },
      overrideAccess: true,
    })
    acctExpense = await payload.create({
      collection: 'gl-accounts',
      data: {
        code: 'FCOB-E',
        name: 'FCOB Expense',
        type: 'expense',
        tenant: parent.id,
        financialStatement: 'income-statement',
        normalBalance: 'debit',
        currencyCode: 'NPR',
      },
      overrideAccess: true,
    })
  } catch (e) {
    dbAvailable = false
  }
}, 120000)

afterAll(async () => {
  delete process.env.SEED_LOCAL
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

describe('Fiscal close carry-forward provenance', () => {
  maybe(
    'posted opening-balance batch is carried exactly once (not doubled)',
    async () => {
      const { source, target } = await makeYearPair()

      // Opening position: asset Dr 1000 / liability Cr 1000, posted as an
      // `isOpenBalanceEntry` journal entry dated on the FY start (inside the
      // closing period) and linked from the matching posted OB rows.
      const seeded = await seedPostedOpeningBatch(source.id, `${AD_YEAR_BASE}-01-01`, 1000, -1000)
      expect(seeded.journal.id).toBeTruthy()

      // Ordinary posted movement inside the period: asset Dr 200 / liability Cr 200.
      await makePostedJournal(source.id, `${AD_YEAR_BASE}-06-15`, 'ordinary movement', [
        { account: acctAsset.id, debit: 200 },
        { account: acctLiab.id, credit: 200 },
      ])

      // Income/expense activity that nets to zero on the balance sheet, so the
      // carry stays balanced while proving nominal accounts are not carried.
      await makePostedJournal(source.id, `${AD_YEAR_BASE}-07-01`, 'revenue', [
        { account: acctAsset.id, debit: 100 },
        { account: acctIncome.id, credit: 100 },
      ])
      await makePostedJournal(source.id, `${AD_YEAR_BASE}-07-02`, 'expense', [
        { account: acctExpense.id, debit: 100 },
        { account: acctAsset.id, credit: 100 },
      ])

      const close = await callClose(source.id)
      expect(close.status).toBe(200)
      expect(close.body.carriedForward).toBe(2)

      // Asset: 1000 opening + 200 movement (income/expense net to zero) = 1200.
      // The old buggy close produced 2200 (opening counted twice).
      const carried = await amountByAccount(target.id)
      expect(carried.size).toBe(2)
      expect(carried.get(Number(acctAsset.id))).toBe(1200)
      expect(carried.get(Number(acctLiab.id))).toBe(-1200)
      expect(carried.get(Number(acctAsset.id))).not.toBe(2200)

      // Nominal accounts are closed to zero and never appear in the successor.
      expect(carried.has(Number(acctIncome.id))).toBe(false)
      expect(carried.has(Number(acctExpense.id))).toBe(false)

      // Source year is closed.
      const closedFy = await payload.findByID({
        collection: 'fiscal-years',
        id: source.id,
        depth: 0,
        overrideAccess: true,
      })
      expect(closedFy.status).toBe('closed')
    },
  )

  maybe('re-closing a reopened year replaces draft carry rows without duplicating them', async () => {
    const { source, target } = await makeYearPair()

    await seedPostedOpeningBatch(source.id, `${AD_YEAR_BASE + 2}-01-01`, 750, -750)

    const first = await callClose(source.id)
    expect(first.status).toBe(200)
    expect(first.body.carriedForward).toBe(2)
    expect((await getOpeningBalances(target.id)).length).toBe(2)

    // Reopen the source year and close it again: the previously generated
    // draft rows must be replaced, not stacked.
    await payload.update({
      collection: 'fiscal-years',
      id: source.id,
      data: { status: 'open' },
      context: { currentId: source.id },
      overrideAccess: true,
    })

    const second = await callClose(source.id)
    expect(second.status).toBe(200)
    expect(second.body.carriedForward).toBe(2)
    expect((await getOpeningBalances(target.id)).length).toBe(2)

    const carried = await amountByAccount(target.id)
    expect(carried.get(Number(acctAsset.id))).toBe(750)
    expect(carried.get(Number(acctLiab.id))).toBe(-750)
  })

  maybe('aborts with 400 when the target year already has posted opening balances', async () => {
    const { source, target } = await makeYearPair()

    await seedPostedOpeningBatch(source.id, `${AD_YEAR_BASE + 4}-01-01`, 300, -300)

    // A ledger-backed opening balance already exists in the successor year.
    // Trusted workflow context persists the posted status (direct CRUD would be
    // demoted to draft by the Phase 3 guard).
    await payload.create({
      collection: 'opening-balances',
      data: {
        account: acctAsset.id,
        fiscalYear: target.id,
        amount: 100,
        tenant: parent.id,
        status: 'posted',
        postedToJournal: true,
      },
      overrideAccess: true,
      context: { openingWorkflow: true },
    })

    const close = await callClose(source.id)
    expect(close.status).toBe(400)
    expect(String(close.body.error)).toContain('posted opening balances')
    expect(String(close.body.error)).toContain(String(target.label))
    expect(close.body.postedOpeningBalances).toBe(1)

    // Nothing was deleted and the source year stays open.
    const remaining = await getOpeningBalances(target.id)
    expect(remaining.length).toBe(1)
    const sourceFy = await payload.findByID({
      collection: 'fiscal-years',
      id: source.id,
      depth: 0,
      overrideAccess: true,
    })
    expect(sourceFy.status).toBe('open')
  })

  maybe('rejects an unbalanced current-year opening position before carrying', async () => {
    const { source, target } = await makeYearPair()

    // Only one approved (unposted) row — the opening position nets to +500.
    await makeOpeningRow(source.id, acctAsset.id, 500)
    expect((await approveOpeningBalances(source.id)).status).toBe(200)

    const close = await callClose(source.id)
    expect(close.status).toBe(400)
    expect(String(close.body.error)).toContain(String(source.label))
    expect(String(close.body.error)).toContain('500.00')
    expect(String(close.body.error)).toContain('net to zero')
    expect(close.body.openingNet).toBe(500)

    // No carry rows were written and the year remains open.
    expect((await getOpeningBalances(target.id)).length).toBe(0)
    const sourceFy = await payload.findByID({
      collection: 'fiscal-years',
      id: source.id,
      depth: 0,
      overrideAccess: true,
    })
    expect(sourceFy.status).toBe('open')
  })

  maybe('a reversed opening-balance batch carries zero (no resurrection)', async () => {
    const { source, target } = await makeYearPair()

    await seedPostedOpeningBatch(source.id, `${AD_YEAR_BASE + 8}-01-01`, 400, -400)

    const reversed = await callOpeningBalances('/reverse', {
      fiscalYear: source.id,
      tenant: parent.id,
      reason: 'integration-test reversal',
    })
    expect(reversed.status).toBe(200)
    expect(reversed.body.status).toBe('reversed')

    const close = await callClose(source.id)
    expect(close.status).toBe(200)
    expect(close.body.carriedForward).toBe(0)
    expect((await getOpeningBalances(target.id)).length).toBe(0)
  })
})
