import { Accounts } from './index'

type Handler = (req: any) => Promise<Response>
const endpoint = (path: string): Handler => {
  const found = (Accounts.endpoints as any[]).find((e) => e.path === path)
  if (!found) throw new Error(`Endpoint ${path} not found`)
  return found.handler
}

const illaka = { id: 1, role: 'illaka-accountant', tenants: [{ tenant: 3 }] } as any
const viewer = { id: 2, role: 'viewer', tenants: [{ tenant: 3 }] } as any
const centralAdmin = { id: 3, role: 'admin' } as any

const jsonReq = (user: any, body: any = {}, params: any = {}, search = '') => ({
  user,
  routeParams: params,
  url: `https://sysyah.local/api/gl-accounts?${search}`,
  json: async () => body,
})

describe('GET /gl-accounts/meta', () => {
  it('returns the taxonomy without tenant data', async () => {
    const res = await endpoint('/meta')(jsonReq(illaka))
    expect(res.status).toBe(200)
    const body: any = await res.json()
    expect(body.sections.length).toBeGreaterThan(10)
    expect(body.sectionMeta.current_asset.normalBalance).toBe('debit')
    expect(body.types).toContain('equity')
    expect(body.protectedFields).toContain('code' as never)
    expect(JSON.stringify(body)).not.toContain('"tenant"')
  })

  it('rejects unauthenticated callers', async () => {
    const res = await endpoint('/meta')(jsonReq(null))
    expect(res.status).toBe(401)
  })
})

describe('GET /gl-accounts/:id/integrity', () => {
  const makePayload = (account: any) => ({
    async findByID() {
      return account
    },
    async find({ collection }: any) {
      if (collection === 'journal-entries') return { docs: [{}], totalDocs: 1 }
      if (collection === 'account-mappings') {
        return {
          docs: [
            {
              id: 7,
              status: 'active',
              scope: 'branch',
              parentTemplateAccount: { code: 'S100', name: 'Cash' },
            },
          ],
          totalDocs: 1,
        }
      }
      return { docs: [], totalDocs: 0 }
    },
    async count() {
      return { totalDocs: 0 }
    },
  })

  it('reports activity, mappings, protection and delete blockers', async () => {
    const req = {
      ...jsonReq(centralAdmin, {}, { id: '53' }),
      payload: makePayload({ id: 53, tenant: 8, active: true }),
    }
    const res = await endpoint('/:id/integrity')(req)
    expect(res.status).toBe(200)
    const body: any = await res.json()
    expect(body.hasActivity).toBe(true)
    expect(body.canDelete).toBe(false)
    expect(body.deleteReasons.join(' ')).toMatch(/activity/)
    expect(body.mappings).toHaveLength(1)
    expect(body.mappings[0].templateCode).toBe('S100')
    expect(body.protectedFields).toContain('code')
    expect(body.editableFields).toContain('statementSection')
  })

  it('forbids an illaka user from reading another tenant account', async () => {
    const req = {
      ...jsonReq(illaka, {}, { id: '53' }),
      payload: makePayload({ id: 53, tenant: 8, active: true }),
    }
    const res = await endpoint('/:id/integrity')(req)
    expect(res.status).toBe(403)
  })

  it('rejects an invalid id with a client error', async () => {
    const res = await endpoint('/:id/integrity')(jsonReq(centralAdmin, {}, {}))
    expect(res.status).toBe(400)
  })
})

describe('POST /gl-accounts/clone-from-parent', () => {
  const template = {
    id: 41,
    code: '1001',
    name: 'Cash on Hand',
    type: 'asset',
    class: 'cash',
    active: true,
    tenant: 3,
    financialStatement: 'balance-sheet',
    statementSection: 'current_asset',
    normalBalance: 'debit',
    closingRole: 'none',
    currencyCode: 'NPR',
    postingAllowed: true,
    parentTemplateGroup: 9,
  }

  const makePayload = (created: any[] = []) => ({
    async findByID({ collection }: any) {
      if (collection === 'coa-template-accounts') return template
      if (collection === 'tenants') return { id: 3, parent: null }
      if (collection === 'coa-template-groups') return { id: 9, name: 'Cash & Cash Equivalents' }
      if (collection === 'gl-accounts') return { id: 55, tenant: 3, level: 0 }
      return null
    },
    async find({ collection }: any) {
      if (collection === 'account-groups')
        return { docs: [{ id: 77, name: 'Cash & Cash Equivalents' }] }
      return { docs: [] }
    },
    async create({ data }: any) {
      created.push(data)
      return { id: 900, ...data }
    },
  })

  it('copies classification, resolves a real account-group, and creates as the user', async () => {
    const created: any[] = []
    const req = { ...jsonReq(illaka, { templateId: 41 }), payload: makePayload(created) }
    const res = await endpoint('/clone-from-parent')(req)
    expect(res.status).toBe(200)
    expect(created).toHaveLength(1)
    const data = created[0]
    expect(String(data.tenant)).toBe('3')
    expect(data.group).toBe(77)
    expect(data.statementSection).toBe('current_asset')
    expect(data.financialStatement).toBe('balance-sheet')
    expect(data.normalBalance).toBe('debit')
    expect(data.isSystem).toBe(false)
    expect(data.sourceTemplateAccount).toBe(41)
  })

  it('refuses a template owned by another parent entity', async () => {
    const req = {
      ...jsonReq(illaka, { templateId: 41 }),
      payload: {
        async findByID({ collection }: any) {
          if (collection === 'coa-template-accounts') return { ...template, tenant: 1 }
          if (collection === 'tenants') return { id: 3, parent: null }
          return null
        },
      },
    }
    const res = await endpoint('/clone-from-parent')(req)
    expect(res.status).toBe(400)
    const body: any = await res.json()
    expect(body.error).toMatch(/different parent entity/)
  })
})

describe('GET /gl-accounts/export', () => {
  it('exports stable columns with resolved parent and group path', async () => {
    const payload = {
      async find({ collection }: any) {
        if (collection === 'gl-accounts') {
          return {
            docs: [
              {
                code: '1502',
                name: 'Accumulated Depreciation',
                type: 'asset',
                class: 'other',
                group: { id: 2 },
                parent: { code: '1501', id: 10 },
                normalBalance: 'credit',
                statementSection: 'fixed_asset',
                closingRole: 'none',
                postingAllowed: true,
                active: true,
                status: 'active',
              },
            ],
          }
        }
        if (collection === 'account-groups') {
          return { docs: [{ id: 2, name: 'Fixed Assets', parent: null }] }
        }
        return { docs: [] }
      },
    }
    const req = { ...jsonReq(illaka, {}, {}, 'tenant=3'), payload }
    const res = await endpoint('/export')(req)
    expect(res.status).toBe(200)
    const text = await res.text()
    const [header, row] = text.split('\n')
    expect(header).toBe(
      'code,name,type,class,groupPath,parentCode,normalBalance,financialStatement,statementSection,closingRole,postingAllowed,controlAccount,reconciliationRequired,allowManualPosting,currencyCode,active,status,effectiveFrom,effectiveTo,description',
    )
    expect(row).toContain('1502,Accumulated Depreciation')
    expect(row).toContain('Fixed Assets')
    expect(row).toContain('1501')
  })
})

describe('POST /gl-accounts/initialize-chart', () => {
  it('denies viewers', async () => {
    const res = await endpoint('/initialize-chart')({ ...jsonReq(viewer), payload: {} })
    expect(res.status).toBe(401)
  })

  it('forces the illaka tenant and initializes idempotently', async () => {
    const calls: any[] = []
    const payload = {
      async find({ collection }: any) {
        return { docs: [], totalDocs: 0, collection }
      },
      async create({ collection, data }: any) {
        calls.push({ collection, data })
        return { id: calls.length, ...data }
      },
    }
    const req = { ...jsonReq(illaka, { tenant: 999 }), payload }
    const res = await endpoint('/initialize-chart')(req)
    expect(res.status).toBe(200)
    const body: any = await res.json()
    expect(body.tenant).toBe('3')
    expect(body.createdAccounts).toBeGreaterThan(20)
    expect(calls.every((c) => c.data.tenant === '3')).toBe(true)
  })
})
