const DB_URL =
  process.env.DATABASE_URI ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@localhost:5432/syasyah'
import { purgeTestFixtures } from './testFixturesCleanup'

/**
 * Phase 3+5 — opening-balance invariants (integration).
 *
 * Covers the invariants enforced by src/collections/OpeningBalances:
 *   A. direct CRUD cannot forge workflow state (forced back to draft);
 *   B. closed fiscal years reject direct create / update / delete, while
 *      trusted system writes (`systemOpeningWrite` / `openingWorkflow`) pass;
 *   C. the partial unique index rejects duplicate live (tenant, FY, account)
 *      rows while allowing reversal-mirror rows (sourceBatch set);
 *   D. /save-wizard rejects income/expense accounts and conflicting duplicate
 *      account ids, and treats an all-zero submit as "clear drafts" (not an
 *      error), while returning `{ saved, skipped, cleared, ids }`;
 *   E. /validate returns the frozen JSON contract including statusCounts,
 *      unpostedAdded/draftIgnored and party reconciliation, and the
 *      approve → post → reverse round-trip flips statusCounts correctly.
 */

let payload: any = null
let dbAvailable = false
let parent: any
let user: any
let acctAsset: any
let acctLiab: any
let acctIncome: any
let acctExpense: any

const BS_YEAR_BASE = 2081
const AD_YEAR_BASE = 2081
let yearCounter = 0

async function makeYear(label: string, ad: number, status = 'open') {
  return payload.create({
    collection: 'fiscal-years',
    data: {
      tenant: parent.id,
      label,
      startDate: `${ad}-01-01`,
      endDate: `${ad}-12-31`,
      status,
      isActive: status === 'open',
    },
    overrideAccess: true,
  })
}

/** Assert a rejected write carries `pattern` in its message or ValidationError errors. */
async function expectOpeningError(promise: Promise<any>, pattern: RegExp) {
  try {
    await promise
  } catch (err: any) {
    const messages = [err?.message, ...((err?.errors as any[]) ?? []).map((e: any) => e?.message)]
      .filter(Boolean)
      .join(' ')
    expect(messages).toMatch(pattern)
    return
  }
  throw new Error(`Expected the write to be rejected with ${pattern}`)
}

/** Assert a write is rejected without depending on Payload's wrapper message. */
async function expectOpeningRejected(promise: Promise<any>) {
  try {
    await promise
  } catch {
    return
  }
  throw new Error('Expected the write to be rejected')
}

function endpointOf(collection: any, path: string) {
  return (collection as any).endpoints.find((e: any) => e.path === path)
}

async function callOpeningBalances(path: string, body: any, authUser: any = user) {
  const { OpeningBalances } = await import('../collections/OpeningBalances')
  const ep = endpointOf(OpeningBalances, path)
  const req = {
    user: authUser,
    payload,
    url: `http://localhost/api/opening-balances${path}`,
    json: async () => body,
  } as any
  const res = await ep.handler(req)
  return { status: res.status, body: await res.json() }
}

async function getValidate(fiscalYearId: number | string, authUser: any = user) {
  const { OpeningBalances } = await import('../collections/OpeningBalances')
  const ep = endpointOf(OpeningBalances, '/validate')
  const req = {
    user: authUser,
    payload,
    url: `http://localhost/api/opening-balances/validate?fiscalYear=${fiscalYearId}&tenant=${parent.id}`,
  } as any
  const res = await ep.handler(req)
  return { status: res.status, body: await res.json() }
}

async function getForYear(fiscalYearId: number | string, authUser: any = user) {
  const { OpeningBalances } = await import('../collections/OpeningBalances')
  const ep = endpointOf(OpeningBalances, '/for-year')
  const req = {
    user: authUser,
    payload,
    url: `http://localhost/api/opening-balances/for-year?fiscalYear=${fiscalYearId}&tenant=${parent.id}`,
  } as any
  const res = await ep.handler(req)
  return { status: res.status, body: await res.json() }
}

beforeAll(async () => {
  try {
    // parties.tenant_id is NOT NULL with ON DELETE SET NULL, so a leftover
    // parties row would make purgeTestFixtures' tenant delete fail. Remove this
    // suite's parties first (scoped to its own tenant slug only).
    const pgMod: any = await import('pg')
    const cleanupClient = new pgMod.default.Client({ connectionString: DB_URL })
    await cleanupClient.connect()
    try {
      await cleanupClient.query(
        `DELETE FROM parties WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
        [['obinv']],
      )
      // Clear this suite's live rows before re-creating the index, otherwise a
      // leftover duplicate from an interrupted earlier run blocks creation.
      await cleanupClient.query(
        `DELETE FROM opening_balances WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
        [['obinv']],
      )
      // Ensure the partial unique index from the migration exists. Dev DBs in
      // push mode can drop unmanaged indexes on schema sync, and this suite
      // asserts the invariant rather than the migration runner itself.
      await cleanupClient.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "opening_balances_tenant_fy_account_unique"
           ON "opening_balances" ("tenant_id", "fiscal_year_id", "account_id")
         WHERE "status" <> 'reversed' AND "source_batch_id" IS NULL`,
      )
    } finally {
      await cleanupClient.end()
    }
    await purgeTestFixtures(['obinv'], ['OBI-A', 'OBI-L', 'OBI-I', 'OBI-X'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload

    parent = await payload.create({
      collection: 'tenants',
      data: { name: 'OBINV', slug: 'obinv', code: 'OBINV', type: 'central' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'account-groups',
      data: { name: 'OBINV-G', code: 'OBINV-G', type: 'asset', tenant: parent.id },
      overrideAccess: true,
    })
    // Trusted local fixture: without SEED_LOCAL the users beforeChange hook
    // demotes every role to 'user' when no authenticated req.user is present.
    process.env.SEED_LOCAL = 'true'
    user = await payload.create({
      collection: 'users',
      data: {
        email: 'obinv@test.local',
        password: 'password1234',
        role: 'admin',
        tenants: [{ tenant: parent.id }],
        tenant: parent.id,
      },
      overrideAccess: true,
    })
    delete process.env.SEED_LOCAL

    const mkTemplate = (code: string, type: string, normalBalance: string) =>
      payload.create({
        collection: 'coa-template-accounts',
        data: {
          name: code,
          code,
          type,
          active: true,
          financialStatement: 'balance-sheet',
          currencyCode: 'NPR',
          normalBalance,
        },
        overrideAccess: true,
      })
    const tAsset = await mkTemplate('OBI-A', 'asset', 'debit')
    const tLiab = await mkTemplate('OBI-L', 'liability', 'credit')
    const tIncome = await mkTemplate('OBI-I', 'income', 'credit')
    const tExpense = await mkTemplate('OBI-X', 'expense', 'debit')

    const mkAccount = (code: string, type: string, normalBalance: string, template: any) =>
      payload.create({
        collection: 'gl-accounts',
        data: {
          code,
          name: code,
          type,
          tenant: parent.id,
          sourceTemplateAccount: template.id,
          financialStatement: 'balance-sheet',
          currencyCode: 'NPR',
          normalBalance,
        },
        overrideAccess: true,
      })
    acctAsset = await mkAccount('OBI-A1', 'asset', 'debit', tAsset)
    acctLiab = await mkAccount('OBI-L1', 'liability', 'credit', tLiab)
    acctIncome = await mkAccount('OBI-I1', 'income', 'credit', tIncome)
    acctExpense = await mkAccount('OBI-X1', 'expense', 'debit', tExpense)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('DB setup failed', e)
    dbAvailable = false
  }
}, 120000)

afterAll(async () => {
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

describe('Opening-balance invariants', () => {
  maybe('A) direct CRUD create cannot forge workflow state (forced draft)', async () => {
    const fy = await makeYear('OBI-A-FY', AD_YEAR_BASE + ++yearCounter)
    const doc = await payload.create({
      collection: 'opening-balances',
      data: {
        account: acctAsset.id,
        fiscalYear: fy.id,
        amount: 1000,
        tenant: parent.id,
        status: 'posted',
        postedToJournal: true,
      },
      overrideAccess: true,
    })
    expect(doc.status).toBe('draft')
    expect(doc.postedToJournal).toBe(false)
  })

  maybe('B) closed fiscal year rejects direct write/delete, trusted writes pass', async () => {
    const closedFy = await makeYear('OBI-B-CLOSED', AD_YEAR_BASE + ++yearCounter, 'closed')

    await expectOpeningRejected(
      payload.create({
        collection: 'opening-balances',
        data: { account: acctAsset.id, fiscalYear: closedFy.id, amount: 100, tenant: parent.id },
        overrideAccess: true,
      }),
    )

    const trusted = await payload.create({
      collection: 'opening-balances',
      data: { account: acctAsset.id, fiscalYear: closedFy.id, amount: 100, tenant: parent.id },
      overrideAccess: true,
      context: { systemOpeningWrite: true },
    })
    expect(trusted.id).toBeTruthy()

    await expectOpeningRejected(
      payload.update({
        collection: 'opening-balances',
        id: trusted.id,
        data: { amount: 200 },
        overrideAccess: true,
      }),
    )
    const untouched = await payload.findByID({
      collection: 'opening-balances',
      id: trusted.id,
      overrideAccess: true,
    })
    expect(Number(untouched.amount)).toBe(100)

    await expectOpeningRejected(
      payload.delete({
        collection: 'opening-balances',
        id: trusted.id,
        overrideAccess: true,
      }),
    )

    // Trusted (close rollback / reversal) paths may still clean up.
    await payload.delete({
      collection: 'opening-balances',
      id: trusted.id,
      overrideAccess: true,
      context: { openingWorkflow: true },
    })
    const gone = await payload.find({
      collection: 'opening-balances',
      where: { id: { equals: trusted.id } },
      overrideAccess: true,
    })
    expect(gone.totalDocs).toBe(0)
  })

  maybe('C) partial unique index blocks duplicate live rows but allows reversal mirrors', async () => {
    const pgMod: any = await import('pg')
    const idxClient = new pgMod.default.Client({ connectionString: DB_URL })
    await idxClient.connect()
    try {
      const idx = await idxClient.query(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'opening_balances_tenant_fy_account_unique'`,
      )
      expect(idx.rows).toHaveLength(1)
      expect(String(idx.rows[0].indexdef)).toMatch(/UNIQUE/i)
      expect(String(idx.rows[0].indexdef)).toMatch(/source_batch_id IS NULL/i)
    } finally {
      await idxClient.end()
    }

    const fy = await makeYear('OBI-C-FY', AD_YEAR_BASE + ++yearCounter)
    const original = await payload.create({
      collection: 'opening-balances',
      data: { account: acctAsset.id, fiscalYear: fy.id, amount: 500, tenant: parent.id },
      overrideAccess: true,
    })

    await expectOpeningError(
      payload.create({
        collection: 'opening-balances',
        data: { account: acctAsset.id, fiscalYear: fy.id, amount: 500, tenant: parent.id },
        overrideAccess: true,
      }),
      /duplicate key|unique|fiscal_year_id/i,
    )

    // A reversal mirror carries sourceBatch and a non-live status, so the
    // partial predicate must not constrain it.
    const mirror = await payload.create({
      collection: 'opening-balances',
      data: {
        account: acctAsset.id,
        fiscalYear: fy.id,
        amount: -500,
        tenant: parent.id,
        status: 'posted',
        sourceBatch: original.id,
      },
      overrideAccess: true,
      context: { openingWorkflow: true },
    })
    expect(mirror.id).toBeTruthy()
    expect(mirror.status).toBe('posted')

    const rows = await payload.find({
      collection: 'opening-balances',
      where: {
        and: [
          { fiscalYear: { equals: fy.id } },
          { tenant: { equals: parent.id } },
          { account: { equals: acctAsset.id } },
        ],
      },
      overrideAccess: true,
    })
    expect(rows.totalDocs).toBe(2)
  })

  maybe('D1) save-wizard rejects income/expense accounts as opening balances', async () => {
    const fy = await makeYear('OBI-D1-FY', AD_YEAR_BASE + ++yearCounter)
    for (const acct of [acctIncome, acctExpense]) {
      const res = await callOpeningBalances('/save-wizard', {
        fiscalYear: fy.id,
        tenant: parent.id,
        balances: [
          { account: acct.id, amount: 100 },
          { account: acctAsset.id, amount: -100 },
        ],
        confirmReplace: true,
      })
      expect(res.status).toBe(400)
      expect(String(res.body.error)).toMatch(/balance-sheet|income|expense/i)
    }
  })

  maybe('D2) save-wizard rejects conflicting duplicate account ids', async () => {
    const fy = await makeYear('OBI-D2-FY', AD_YEAR_BASE + ++yearCounter)
    const res = await callOpeningBalances('/save-wizard', {
      fiscalYear: fy.id,
      tenant: parent.id,
      balances: [
        { account: acctAsset.id, amount: 10 },
        { account: acctAsset.id, amount: -10 },
        { account: acctLiab.id, amount: 0 },
      ],
      confirmReplace: true,
    })
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.body)).toMatch(/OPEN-009|conflicting/i)
  })

  maybe('D3) all-zero submit clears drafts and is not an error', async () => {
    const fy = await makeYear('OBI-D3-FY', AD_YEAR_BASE + ++yearCounter)
    const first = await callOpeningBalances('/save-wizard', {
      fiscalYear: fy.id,
      tenant: parent.id,
      balances: [
        { account: acctAsset.id, amount: 1000 },
        { account: acctLiab.id, amount: -1000 },
      ],
      confirmReplace: true,
    })
    expect(first.status).toBe(200)
    expect(first.body.ids[String(acctAsset.id)]).toBeTruthy()

    const zero = await callOpeningBalances('/save-wizard', {
      fiscalYear: fy.id,
      tenant: parent.id,
      balances: [{ account: acctAsset.id, amount: 0 }],
      confirmReplace: true,
    })
    expect(zero.status).toBe(200)
    expect(zero.body.saved).toBe(0)
    expect(zero.body.cleared).toBe(true)
    expect(zero.body.ids).toEqual({})

    const rows = await payload.find({
      collection: 'opening-balances',
      where: { and: [{ fiscalYear: { equals: fy.id } }, { tenant: { equals: parent.id } }] },
      overrideAccess: true,
    })
    expect(rows.totalDocs).toBe(0)
  })

  maybe('E) /validate contract, party reconciliation, approve→post→reverse round-trip', async () => {
    const fy = await makeYear('OBI-E-FY', AD_YEAR_BASE + ++yearCounter)

    // Parties: customer owes 1500 (AR control = asset), vendor is owed 1500
    // (AP control = liability), and the GL opening rows match on both sides.
    await payload.create({
      collection: 'parties',
      data: {
        name: 'OBI-Customer',
        type: 'customer',
        openingBalance: 1500,
        receivableAccount: acctAsset.id,
        tenant: parent.id,
      },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'parties',
      data: {
        name: 'OBI-Vendor',
        type: 'vendor',
        openingBalance: -1500,
        payableAccount: acctLiab.id,
        tenant: parent.id,
      },
      overrideAccess: true,
    })

    const saved = await callOpeningBalances('/save-wizard', {
      fiscalYear: fy.id,
      tenant: parent.id,
      balances: [
        { account: acctAsset.id, amount: 1500 },
        { account: acctLiab.id, amount: -1500 },
      ],
      confirmReplace: true,
    })
    expect(saved.status).toBe(200)
    expect(saved.body.saved).toBe(2)
    expect(saved.body.skipped).toBe(0)
    expect(saved.body.cleared).toBe(false)
    expect(saved.body.status).toBe('draft')
    expect(saved.body.ids[String(acctAsset.id)]).toBeTruthy()
    expect(saved.body.ids[String(acctLiab.id)]).toBeTruthy()

    // Frozen contract consumed by the frontend.
    const validate = await getValidate(fy.id)
    expect(validate.status).toBe(200)
    const v = validate.body
    expect(v.balanced).toBe(true)
    expect(v.totalDebit).toBe(1500)
    expect(v.totalCredit).toBe(1500)
    expect(v.difference).toBe(0)
    expect(v.accountCount).toBe(2)
    expect(v.statusCounts).toEqual({ draft: 2, approved: 0, posted: 0, reversed: 0, rejected: 0 })
    expect(v.unpostedAdded).toBe(0)
    expect(v.draftIgnored).toBe(2)
    expect(Array.isArray(v.warnings)).toBe(true)
    expect(v.partyReconciliation).toBeTruthy()
    expect(v.partyReconciliation.receivable.gl).toBe(1500)
    expect(v.partyReconciliation.receivable.parties).toBe(1500)
    expect(v.partyReconciliation.receivable.difference).toBe(0)
    expect(v.partyReconciliation.payable.gl).toBe(-1500)
    expect(v.partyReconciliation.payable.parties).toBe(-1500)
    expect(v.partyReconciliation.payable.difference).toBe(0)

    const forYear = await getForYear(fy.id)
    expect(forYear.status).toBe(200)
    expect(forYear.body.total).toBe(2)
    expect(
      forYear.body.docs.every((row: any) => row.status === 'draft' && row.postedToJournal === false),
    ).toBe(true)

    const approved = await callOpeningBalances('/approve', { fiscalYear: fy.id, tenant: parent.id })
    expect(approved.status).toBe(200)
    expect(approved.body.status).toBe('approved')

    const posted = await callOpeningBalances('/post', { fiscalYear: fy.id, tenant: parent.id })
    expect(posted.status).toBe(200)
    expect(posted.body.status).toBe('posted')
    expect(posted.body.journalId).toBeTruthy()

    const afterPost = await getValidate(fy.id)
    expect(afterPost.body.balanced).toBe(true)
    expect(afterPost.body.statusCounts).toEqual({
      draft: 0,
      approved: 0,
      posted: 2,
      reversed: 0,
      rejected: 0,
    })

    const reversed = await callOpeningBalances('/reverse', {
      fiscalYear: fy.id,
      tenant: parent.id,
      reason: 'integration round-trip',
    })
    expect(reversed.status).toBe(200)
    expect(reversed.body.status).toBe('reversed')
    expect(reversed.body.journalId).toBeTruthy()

    const afterReverse = await getValidate(fy.id)
    expect(afterReverse.body.balanced).toBe(true)
    expect(afterReverse.body.statusCounts).toEqual({
      draft: 0,
      approved: 0,
      posted: 2,
      reversed: 2,
      rejected: 0,
    })
  })

  maybe('E2) validate requires a fiscalYear parameter', async () => {
    const { OpeningBalances } = await import('../collections/OpeningBalances')
    const ep = endpointOf(OpeningBalances, '/validate')
    const res = await ep.handler({ user, payload, url: 'http://localhost/api/opening-balances/validate' } as any)
    expect(res.status).toBe(400)
  })
})
