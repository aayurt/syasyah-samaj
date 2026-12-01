/**
 * Phase 1 — strict tenant isolation.
 *
 * These tests drive the collection hook directly (no database): the hook is the
 * authoritative gate every tenant-scoped write passes through.
 */

import { assignTenant, TENANT_REQUIRED_MESSAGE } from './tenantScope'

const run = (args: Record<string, unknown>) => (assignTenant as any)(args)

describe('assignTenant — missing tenant context fails safely', () => {
  it('rejects a create without a tenant from an authenticated central user', async () => {
    await expect(
      run({
        data: { name: 'Cash' },
        req: { user: { role: 'super-admin' } },
        operation: 'create',
        originalDoc: null,
      }),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
  })

  it('rejects a create without a tenant from a system job (no req.user)', async () => {
    await expect(
      run({ data: { name: 'Cash' }, req: { user: null }, operation: 'create' }),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
  })

  it('rejects a create whose tenant is an empty string', async () => {
    await expect(
      run({ data: { tenant: '' }, req: { user: { role: 'admin' } }, operation: 'create' }),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
  })

  it('never falls back to C00 / the first central tenant', async () => {
    const data: Record<string, unknown> = {}
    await expect(
      run({ data, req: { user: { role: 'super-admin' } }, operation: 'create' }),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
    expect(data.tenant).toBeUndefined()
  })
})

describe('assignTenant — explicit tenant is preserved', () => {
  it('keeps an id supplied by a central user', async () => {
    const data: Record<string, unknown> = { tenant: 7 }
    await run({ data, req: { user: { role: 'super-admin' } }, operation: 'create' })
    expect(data.tenant).toBe(7)
  })

  it('accepts a populated relationship object', async () => {
    const data: Record<string, unknown> = { tenant: { id: 9, name: 'Illaka' } }
    await run({ data, req: { user: null }, operation: 'create' })
    expect(data.tenant).toEqual({ id: 9, name: 'Illaka' })
  })
})

describe('assignTenant — illaka users are hard-scoped', () => {
  it('forces the user’s own illaka over a supplied tenant', async () => {
    const data: Record<string, unknown> = { tenant: 99 }
    await run({
      data,
      req: { user: { role: 'illaka-accountant', tenants: [{ tenant: 4 }] } },
      operation: 'create',
    })
    expect(data.tenant).toBe(4)
  })

  it('removes any tenant when the illaka user has no assignment', async () => {
    const data: Record<string, unknown> = { tenant: 99 }
    await run({
      data,
      req: { user: { role: 'illaka-accountant', tenants: [] } },
      operation: 'create',
    })
    expect(data.tenant).toBeUndefined()
  })
})

describe('assignTenant — updates', () => {
  it('keeps the record’s existing company when no tenant is sent', async () => {
    const data: Record<string, unknown> = { narration: 'edit' }
    await run({
      data,
      req: { user: { role: 'admin' } },
      operation: 'update',
      originalDoc: { id: 3, tenant: 2 },
    })
    // Normalised onto the payload so downstream hooks can trust it.
    expect(data.tenant).toBe('2')
    expect(data.narration).toBe('edit')
  })

  it('allows an unchanged tenant on update', async () => {
    const data: Record<string, unknown> = { tenant: 2 }
    await run({
      data,
      req: { user: { role: 'admin' } },
      operation: 'update',
      originalDoc: { id: 3, tenant: 2 },
    })
    expect(data.tenant).toBe(2)
  })

  it('rejects moving a record to another company', async () => {
    await expect(
      run({
        data: { tenant: 5 },
        req: { user: { role: 'super-admin' } },
        operation: 'update',
        originalDoc: { id: 3, tenant: 2 },
      }),
    ).rejects.toThrow(/cannot be moved to another company/i)
  })

  it('rejects an update on a row that has no company', async () => {
    await expect(
      run({
        data: { narration: 'edit' },
        req: { user: { role: 'admin' } },
        operation: 'update',
        originalDoc: { id: 3, tenant: null },
      }),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
  })
})
