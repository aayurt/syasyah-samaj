import { AccountGroups } from './index'
import { scopedCreate, scopedDelete, scopedRead, scopedUpdate } from '@/access/tenantScoped'

const illakaUser = {
  id: 1,
  role: 'illaka-accountant',
  tenants: [{ tenant: 5 }],
} as any
const otherIllakaUser = { id: 2, role: 'illaka-treasurer', tenants: [{ tenant: 8 }] } as any
const centralUser = { id: 3, role: 'central-exec', tenants: [] } as any
const adminUser = { id: 4, role: 'admin' } as any
const superAdmin = { id: 5, role: 'super-admin' } as any
const viewerUser = { id: 6, role: 'viewer', tenants: [{ tenant: 5 }] } as any

const runAccess = (access: any, user: any) => access({ req: { user } } as any)

const beforeValidate = (AccountGroups.hooks!.beforeValidate as any[])[0]

describe('AccountGroups access control (COA-005)', () => {
  it('row-scopes illaka update/delete to their own tenant', () => {
    for (const access of [scopedUpdate, scopedDelete]) {
      expect(runAccess(access, illakaUser)).toEqual({ tenant: { equals: 5 } })
      expect(runAccess(access, otherIllakaUser)).toEqual({ tenant: { equals: 8 } })
    }
  })

  it('allows central roles to update/delete any group', () => {
    expect(runAccess(scopedUpdate, centralUser)).toBe(true)
    expect(runAccess(scopedDelete, adminUser)).toBe(true)
  })

  it('denies viewer writes', () => {
    expect(runAccess(scopedUpdate, viewerUser)).toBe(false)
    expect(runAccess(scopedDelete, viewerUser)).toBe(false)
  })

  it('keeps reads scoped to own + shared groups for illaka users', () => {
    expect(runAccess(scopedRead, illakaUser)).toEqual({
      or: [{ tenant: { equals: 5 } }, { tenant: { equals: null } }],
    })
    expect(runAccess(scopedRead, centralUser)).toBe(true)
  })

  it('forces the illaka tenant on create, ignoring a client-supplied tenant', async () => {
    const data: any = { name: 'Current Assets', type: 'asset', tenant: 9 }
    await beforeValidate({ data, req: { user: illakaUser }, operation: 'create' })
    expect(data.tenant).toBe(5)
  })

  it('rejects a non-super-admin editing a shared (tenant = null) group', async () => {
    await expect(
      beforeValidate({
        data: { name: 'Shared heading' },
        req: { user: adminUser },
        operation: 'update',
        originalDoc: { tenant: null },
      }),
    ).rejects.toThrow(/super-admin/)
  })

  it('allows a super-admin to edit a shared group', async () => {
    const data: any = { name: 'Shared heading' }
    await beforeValidate({
      data,
      req: { user: superAdmin },
      operation: 'update',
      originalDoc: { tenant: null },
    })
    expect(data.name).toBe('Shared heading')
  })
})
