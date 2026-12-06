import { AccountGroups } from './index'

/**
 * Phase 1.x — COA group integrity tests.
 *
 * These exercise the beforeValidate hook and the tenant-scoped seed endpoint
 * with an in-memory Payload stub, so they run without a database. They pin the
 * rules that stop duplicate/incorrectly owned headings from being created:
 * company required, ownership immutable, same-company parent, no cycles,
 * unique code per company and unique name per sibling set.
 */

type Row = {
  id: number
  name?: string
  code?: string
  type?: string
  tenant?: number | string | null
  parent?: number | null
  level?: number
}

const norm = (value: unknown): string | null =>
  value == null ? null : String(value).trim().toLowerCase()

function matches(doc: Row, clause: any): boolean {
  if (!clause) return true
  if (clause.and) return clause.and.every((c: any) => matches(doc, c))
  if (clause.or) return clause.or.some((c: any) => matches(doc, c))
  const [field, condition] = Object.entries(clause)[0] as [string, any]
  const value = (doc as any)[field]
  if ('not_equals' in condition) return String(value ?? '') !== String(condition.not_equals)
  const expected = condition.equals
  if (expected === null) return value == null
  return norm(value) === norm(expected)
}

function makePayload(rows: Row[] = []) {
  const db: Row[] = [...rows]
  let nextId = 1000
  return {
    db,
    async findByID({ collection, id }: any) {
      if (collection === 'tenants') {
        const tenant = db.find((row: any) => row.__tenant === true && String(row.id) === String(id))
        return tenant ?? { id: Number(id) }
      }
      const doc = db.find((row) => String(row.id) === String(id))
      if (!doc) throw new Error('not found')
      return doc
    },
    async find({ where, limit = 1000 }: any) {
      const docs = db.filter((doc) => matches(doc, where)).slice(0, limit)
      return { docs, totalDocs: docs.length }
    },
    async create({ data }: any) {
      const doc = { id: nextId++, ...data }
      db.push(doc as Row)
      return doc
    },
  }
}

const superAdmin = { id: 5, role: 'super-admin' } as any
const beforeValidate = (AccountGroups.hooks!.beforeValidate as any[])[0]

const runCreate = (data: any, payload: any, user: any = superAdmin) =>
  beforeValidate({ data, req: { payload, user }, operation: 'create' })

const runUpdate = (data: any, originalDoc: any, payload: any, user: any = superAdmin) =>
  beforeValidate({ data, req: { payload, user }, operation: 'update', originalDoc })

describe('AccountGroups integrity — ownership', () => {
  it('rejects creating a heading without a company', async () => {
    const payload = makePayload()
    await expect(
      runCreate({ name: 'Current Assets', code: '1', type: 'asset' }, payload),
    ).rejects.toThrow(/must belong to a company/)
  })

  it('creates a heading owned by the active company', async () => {
    const payload = makePayload()
    const data: any = { name: 'Current Assets', code: '1', type: 'asset', tenant: 5 }
    await runCreate(data, payload)
    expect(data.tenant).toBe(5)
    expect(data.code).toBe('1')
  })

  it('rejects changing ownership through an update', async () => {
    const payload = makePayload([{ id: 1, name: 'Current Assets', tenant: 5 }])
    await expect(
      runUpdate({ name: 'Current Assets', tenant: 8 }, { id: 1, tenant: 5 }, payload),
    ).rejects.toThrow(/ownership of an account heading cannot be changed/)
  })

  it('allows an update that keeps the same company', async () => {
    const payload = makePayload([{ id: 1, name: 'Current Assets', tenant: 5 }])
    const data: any = { name: 'Current Assets (renamed)', tenant: 5 }
    await runUpdate(data, { id: 1, tenant: 5 }, payload)
    expect(data.name).toBe('Current Assets (renamed)')
  })

  it('still only lets a super-admin touch a shared legacy heading', async () => {
    const payload = makePayload([{ id: 1, name: 'Legacy', tenant: null }])
    await expect(
      runUpdate({ name: 'Legacy' }, { id: 1, tenant: null }, payload, { id: 9, role: 'admin' }),
    ).rejects.toThrow(/super-admin/)
  })
})

describe('AccountGroups integrity — hierarchy', () => {
  it('rejects a parent from another company', async () => {
    const payload = makePayload([{ id: 50, name: 'Assets', type: 'asset', tenant: 5 }])
    await expect(
      runCreate({ name: 'Bank', code: 'bank', type: 'asset', tenant: 8, parent: 50 }, payload),
    ).rejects.toThrow(/same company/)
  })

  it('accepts a same-company parent and derives the level from it', async () => {
    const payload = makePayload([{ id: 50, name: 'Assets', type: 'asset', tenant: 5, level: 0 }])
    const data: any = { name: 'Bank', code: 'bank', type: 'asset', tenant: 5, parent: 50 }
    await runCreate(data, payload)
    expect(data.parent).toBe(50)
    expect(data.level).toBe(1)
  })

  it('rejects moving a heading underneath one of its own children', async () => {
    const payload = makePayload([
      { id: 1, name: 'Assets', tenant: 5 },
      { id: 2, name: 'Current Assets', tenant: 5, parent: 1 },
    ])
    await expect(
      runUpdate({ parent: 2 }, { id: 1, tenant: 5, name: 'Assets' }, payload),
    ).rejects.toThrow(/own children/)
  })

  it('rejects a heading being its own parent', async () => {
    const payload = makePayload([{ id: 1, name: 'Assets', tenant: 5 }])
    await expect(
      runUpdate({ parent: 1 }, { id: 1, tenant: 5, name: 'Assets' }, payload),
    ).rejects.toThrow(/own parent/)
  })
})

describe('AccountGroups integrity — uniqueness', () => {
  it('rejects a duplicate code within the same company', async () => {
    const payload = makePayload([{ id: 1, name: 'Assets', code: '1', tenant: 5 }])
    await expect(
      runCreate({ name: 'Another', code: '1', type: 'asset', tenant: 5 }, payload),
    ).rejects.toThrow(/code "1" already exists/)
  })

  it('allows repeated codes across different companies', async () => {
    const payload = makePayload([{ id: 1, name: 'Assets', code: '1', tenant: 5 }])
    const data: any = { name: 'Assets', code: '1', type: 'asset', tenant: 8 }
    await runCreate(data, payload)
    expect(data.code).toBe('1')
    expect(data.tenant).toBe(8)
  })

  it('rejects a duplicate sibling name case/whitespace-insensitively', async () => {
    const payload = makePayload([{ id: 1, name: 'Current Assets', tenant: 5, parent: null }])
    await expect(
      runCreate({ name: '  current   assets ', code: 'ca2', type: 'asset', tenant: 5 }, payload),
    ).rejects.toThrow(/already exists/)
  })

  it('allows the same name under a different parent', async () => {
    const payload = makePayload([
      { id: 1, name: 'Assets', tenant: 5 },
      { id: 2, name: 'Cash', tenant: 5, parent: null },
    ])
    const data: any = { name: 'Cash', code: 'cash', type: 'asset', tenant: 5, parent: 1 }
    await expect(runCreate(data, payload)).resolves.toBeTruthy()
    expect(data.parent).toBe(1)
  })

  it('trims a supplied name and code before storing them', async () => {
    const payload = makePayload()
    const data: any = { name: '  Bank Accounts  ', code: '  bank  ', type: 'asset', tenant: 5 }
    await runCreate(data, payload)
    expect(data.name).toBe('Bank Accounts')
    expect(data.code).toBe('bank')
  })
})

describe('AccountGroups seed-defaults endpoint', () => {
  const handler = (AccountGroups.endpoints as any[]).find(
    (e) => e.path === '/seed-defaults',
  ).handler
  const makeReq = (payload: any, body: any) => ({
    user: superAdmin,
    payload,
    json: async () => body,
  })

  it('requires a company', async () => {
    const res = await handler(makeReq(makePayload(), {}))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/company \(tenant\) is required/)
  })

  it('seeds company-owned headings idempotently', async () => {
    const payload = makePayload()
    const first = await (await handler(makeReq(payload, { tenant: 5 }))).json()
    expect(first.created).toBeGreaterThan(0)
    expect(payload.db.every((row) => row.tenant === 5)).toBe(true)

    const second = await (await handler(makeReq(payload, { tenant: 5 }))).json()
    expect(second.created).toBe(0)
    expect(second.skipped).toBe(first.created)
    expect(payload.db).toHaveLength(first.created)
  })

  it('does not reuse another company’s headings', async () => {
    const payload = makePayload([{ id: 7, code: 'assets', name: 'Assets', tenant: 8 }])
    const res = await (await handler(makeReq(payload, { tenant: 5 }))).json()
    expect(res.created).toBeGreaterThan(0)
    const assetsFor5 = payload.db.filter((row) => row.code === 'assets' && row.tenant === 5)
    const assetsFor8 = payload.db.filter((row) => row.code === 'assets' && row.tenant === 8)
    expect(assetsFor5).toHaveLength(1)
    expect(assetsFor8).toHaveLength(1)
  })
})
