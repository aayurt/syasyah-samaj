import {
  DEFAULT_ACCOUNT_GROUPS,
  DEFAULT_CHART_ACCOUNTS,
  initializeChart,
} from './defaultChartOfAccounts'

const dbRows = (db: Record<string, any[]>, collection: string): any[] =>
  (db as any)[collection] as any[]

function makePayload() {
  const db: Record<string, any[]> = { 'account-groups': [], 'gl-accounts': [] }
  let nextId = 1
  const matches = (doc: any, clause: any): boolean => {
    if (!clause) return true
    if (clause.and) return clause.and.every((c: any) => matches(doc, c))
    if (clause.or) return clause.or.some((c: any) => matches(doc, c))
    const [field, condition] = Object.entries(clause)[0] as [string, any]
    return doc[field] === condition.equals
  }
  return {
    db,
    async find({ collection, where }: any) {
      const docs = (db[collection] ?? []).filter((doc) => matches(doc, where))
      return { docs, totalDocs: docs.length }
    },
    async create({ collection, data }: any) {
      const doc = { id: nextId++, ...data }
      ;(db[collection] ??= []).push(doc)
      return doc
    },
  }
}

describe('initializeChart', () => {
  it('creates the full standard chart for one tenant', async () => {
    const payload = makePayload()
    const result = await initializeChart(payload, 5)
    expect(result.createdGroups).toBe(DEFAULT_ACCOUNT_GROUPS.length)
    expect(result.createdAccounts).toBe(DEFAULT_CHART_ACCOUNTS.length)
    expect(result.createdAccounts + result.skippedAccounts).toBe(DEFAULT_CHART_ACCOUNTS.length)
    // Two-level parent chain: 1502 -> 1501.
    const acc1502 = dbRows(payload.db, 'gl-accounts').find((a) => a.code === '1502')!
    const acc1501 = dbRows(payload.db, 'gl-accounts').find((a) => a.code === '1501')!
    expect(acc1502.parent).toBe(acc1501.id)
  })

  it('is idempotent — a second run creates nothing', async () => {
    const payload = makePayload()
    await initializeChart(payload, 5)
    const before = dbRows(payload.db, 'gl-accounts').length
    const groupsBefore = dbRows(payload.db, 'account-groups').length
    const second = await initializeChart(payload, 5)
    expect(second.createdAccounts).toBe(0)
    expect(second.createdGroups).toBe(0)
    expect(dbRows(payload.db, 'gl-accounts').length).toBe(before)
    expect(dbRows(payload.db, 'account-groups').length).toBe(groupsBefore)
  })

  it('creates company-owned headings instead of adopting legacy shared (tenant = null) rows', async () => {
    const payload = makePayload()
    dbRows(payload.db, 'account-groups').push({
      id: 999,
      name: 'Cash & Cash Equivalents',
      type: 'asset',
      tenant: null,
    })
    const result = await initializeChart(payload, 5)
    // A shared row is compatibility data, not this company's heading: the full
    // chart is created for tenant 5 and the shared row is left untouched.
    expect(result.createdGroups).toBe(DEFAULT_ACCOUNT_GROUPS.length)
    const cash = dbRows(payload.db, 'gl-accounts').find((a) => a.code === '1001')!
    expect(cash.group).not.toBe(999)
    const tenantCash = dbRows(payload.db, 'account-groups').find((g) => g.id === cash.group)!
    expect(tenantCash.tenant).toBe(5)
    expect(tenantCash.name).toBe('Cash & Cash Equivalents')
    const shared = dbRows(payload.db, 'account-groups').find((g) => g.id === 999)!
    expect(shared.tenant).toBeNull()
  })

  it('never leaks a tenant into another tenant and keeps codes unique per tenant', async () => {
    const payload = makePayload()
    await initializeChart(payload, 5)
    await initializeChart(payload, 8)
    for (const tenant of [5, 8]) {
      const codes = dbRows(payload.db, 'gl-accounts')
        .filter((a) => a.tenant === tenant)
        .map((a) => a.code)
      expect(new Set(codes).size).toBe(codes.length)
    }
    expect(new Set(dbRows(payload.db, 'gl-accounts').map((a) => a.code)).size).toBe(
      DEFAULT_CHART_ACCOUNTS.length,
    )
  })

  it('has a consistent canonical definition', () => {
    const groupNames = new Set(DEFAULT_ACCOUNT_GROUPS.map((g) => g.name))
    const codes = new Set<string>()
    for (const account of DEFAULT_CHART_ACCOUNTS) {
      expect(groupNames.has(account.group)).toBe(true)
      expect(codes.has(account.code)).toBe(false)
      codes.add(account.code)
    }
    for (const account of DEFAULT_CHART_ACCOUNTS) {
      if (account.parentCode) expect(codes.has(account.parentCode)).toBe(true)
    }
  })
})
