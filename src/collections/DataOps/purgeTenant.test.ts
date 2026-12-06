/**
 * A tenant purge is a sequence of scoped deletes, so it can fail partway
 * through. These tests pin the two properties that make that acceptable:
 *
 *   - a failure leaves the tenant row in place and reports exactly what is
 *     left, instead of returning success for a half-empty company;
 *   - re-running the same purge finishes the job, and re-running it after a
 *     successful purge is a no-op.
 */

import { DataOps } from './index'
import { purgeSteps, purgeTenant, type TenantPurgeAdapter } from './purgeTenant'

const TENANT = '7'

class FakeAdapter implements TenantPurgeAdapter {
  rows: Record<string, string[]> = {}
  tenants = new Set<string>([TENANT])
  failDeletes = new Set<string>()
  errorDeletes = new Set<string>()
  failCounts = new Set<string>()
  detached: string[] = []
  deletedTenants: string[] = []
  usersDeleted = 0

  async tenantExists(tenant: string) {
    return this.tenants.has(tenant)
  }

  async deleteByField(slug: string, _field: string, tenant: string) {
    if (this.failDeletes.has(slug)) throw new Error(`${slug} exploded`)
    const before = this.rows[slug] ?? []
    const after = before.filter((row) => row !== tenant)
    this.rows[slug] = after
    return {
      deleted: before.length - after.length,
      // Simulate a delete that reports an error without throwing.
      errors: this.errorDeletes.has(slug) ? 1 : 0,
    }
  }

  async countByField(slug: string, _field: string, _tenant: string) {
    if (this.failCounts.has(slug)) throw new Error(`${slug} count failed`)
    return (this.rows[slug] ?? []).length
  }

  async purgeAccountGroups(tenant: string) {
    const before = this.rows['account-groups'] ?? []
    this.rows['account-groups'] = before.filter((row) => row !== tenant)
    return { deleted: before.length - this.rows['account-groups'].length, errors: 0 }
  }

  async detachUsers(tenant: string) {
    this.detached.push(tenant)
    return { detached: 1, deleted: this.usersDeleted }
  }

  async deleteTenant(tenant: string) {
    if (!this.tenants.has(tenant)) throw new Error('not found')
    this.tenants.delete(tenant)
    this.deletedTenants.push(tenant)
  }
}

function seeded() {
  const adapter = new FakeAdapter()
  adapter.rows = {
    documents: [TENANT, TENANT],
    'gl-accounts': [TENANT, TENANT, TENANT],
    'account-groups': [TENANT],
    parties: [TENANT],
    'payroll-slips': [TENANT],
  }
  return adapter
}

describe('purgeTenant', () => {
  it('deletes every collection in dependency order, then the tenant', async () => {
    const adapter = seeded()
    const result = await purgeTenant(adapter, TENANT)

    expect(result.status).toBe('complete')
    expect(result.ok).toBe(true)
    expect(result.failedSteps).toEqual([])
    expect(result.remaining).toEqual({})
    expect(result.counts.documents).toBe(2)
    expect(result.counts['gl-accounts']).toBe(3)
    expect(result.usersDetached).toBe(1)
    expect(adapter.deletedTenants).toEqual([TENANT])
  })

  it('stops short of deleting the tenant when a step throws midway', async () => {
    const adapter = seeded()
    adapter.failDeletes.add('gl-accounts')

    const result = await purgeTenant(adapter, TENANT)

    expect(result.status).toBe('partial')
    expect(result.ok).toBe(false)
    expect(result.tenantDeleted).toBe(false)
    // The tenant row and its user links survive, so the leftovers stay reachable.
    expect(adapter.tenants.has(TENANT)).toBe(true)
    expect(adapter.detached).toEqual([])
    // Steps before the failure committed; the failure is reported, not hidden.
    expect(result.counts.documents).toBe(2)
    expect(result.failures['gl-accounts']).toBe(1)
    expect(result.messages['gl-accounts']).toMatch(/exploded/)
    expect(result.failedSteps).toContain('gl-accounts')
    expect(result.remaining['gl-accounts']).toBe(3)
    // Steps after the failure still ran: one broken table does not strand the rest.
    expect(result.counts.parties).toBe(1)
    expect(result.remaining.parties).toBeUndefined()
  })

  it('treats delete errors and unverifiable counts as unfinished', async () => {
    const adapter = seeded()
    adapter.errorDeletes.add('documents')
    adapter.failCounts.add('parties')

    const result = await purgeTenant(adapter, TENANT)

    expect(result.status).toBe('partial')
    expect(result.failedSteps).toEqual(['documents', 'parties'])
    expect(adapter.tenants.has(TENANT)).toBe(true)
    expect(adapter.deletedTenants).toEqual([])
  })

  it('finishes a partial purge when re-run with the failure cleared', async () => {
    const adapter = seeded()
    adapter.failDeletes.add('gl-accounts')
    const first = await purgeTenant(adapter, TENANT)
    expect(first.status).toBe('partial')

    adapter.failDeletes.clear()
    const second = await purgeTenant(adapter, TENANT)

    expect(second.status).toBe('complete')
    expect(second.failedSteps).toEqual([])
    expect(second.remaining).toEqual({})
    // Only the leftover rows were deleted on the second pass.
    expect(second.counts['gl-accounts']).toBe(3)
    expect(second.counts.documents ?? 0).toBe(0)
    expect(adapter.deletedTenants).toEqual([TENANT])
  })

  it('reports accounts deleted because the tenant was their only scope', async () => {
    const adapter = seeded()
    adapter.usersDeleted = 2

    const result = await purgeTenant(adapter, TENANT)

    expect(result.status).toBe('complete')
    expect(result.usersDeleted).toBe(2)
    expect(result.usersDetached).toBe(1)
  })

  it('is a no-op when the tenant is already gone', async () => {
    const adapter = seeded()
    await purgeTenant(adapter, TENANT)

    const again = await purgeTenant(adapter, TENANT)

    expect(again.status).toBe('complete')
    expect(again.alreadyAbsent).toBe(true)
    expect(again.counts).toEqual({})
    expect(again.usersDetached).toBe(0)
    // Users are not detached twice.
    expect(adapter.detached).toEqual([TENANT])
  })

  it('covers every tenant-owned collection and the alt tenant field', () => {
    const steps = purgeSteps()
    expect(steps[0]).toEqual({ slug: 'payroll-slips', field: 'tenant' })
    expect(steps).toContainEqual({ slug: 'closing-batches', field: 'parent' })
    expect(steps.find((s) => s.slug === 'gl-accounts')).toEqual({
      slug: 'gl-accounts',
      field: 'tenant',
    })
  })
})

// ── Endpoint wiring ─────────────────────────────────────────────────────────

function endpointPayload(opts: {
  rows: Record<string, string[]>
  tenants: Set<string>
  failSlugs?: Set<string>
}) {
  const deletedCollections: string[] = []
  const payload = {
    db: { pool: { query: async () => ({ rowCount: 0, rows: [{ count: 0 }] }) } },
    async find({ collection, where }: any) {
      if (collection === 'tenants') {
        const id = where?.id?.equals
        if (id != null) {
          const found = opts.tenants.has(String(id))
          return { docs: found ? [{ id: String(id) }] : [], totalDocs: found ? 1 : 0 }
        }
        return { docs: [], totalDocs: 0 } // no children
      }
      const rows = opts.rows[collection] ?? []
      return { docs: rows.length ? [{ id: 'row' }] : [], totalDocs: rows.length }
    },
    async delete({ collection, id, where }: any) {
      if (id != null) {
        opts.tenants.delete(String(id))
        deletedCollections.push(collection)
        return { doc: { id }, docs: [{ id }] }
      }
      if (opts.failSlugs?.has(collection)) throw new Error(`${collection} failed`)
      const field = Object.keys(where ?? {})[0]
      const value = field ? where[field]?.equals : undefined
      const before = opts.rows[collection] ?? []
      const after = before.filter((row) => String(row) !== String(value))
      opts.rows[collection] = after
      return { docs: after.length === before.length ? [] : [{ id: 'gone' }], errors: [] }
    },
    async create() {
      return { id: 'audit' }
    },
    async findGlobal() {
      return { dataEpoch: 1 }
    },
    async updateGlobal() {
      return {}
    },
  }
  return { payload, deletedCollections }
}

const purgeHandler = (DataOps.endpoints as any[]).find((e) => e.path === '/purge-tenant')
  .handler as (req: any) => Promise<Response>

const purgeRequest = (payload: any) => ({
  user: { id: 1, role: 'admin', email: 'admin@example.test' },
  json: async () => ({ tenant: TENANT, confirm: TENANT }),
  payload,
})

describe('POST /data-ops/purge-tenant', () => {
  it('reports a partial purge as ok:false and leaves the tenant to re-run', async () => {
    const opts = {
      rows: {
        documents: [TENANT, TENANT],
        'gl-accounts': [TENANT],
        parties: [TENANT],
      } as Record<string, string[]>,
      tenants: new Set([TENANT]),
      failSlugs: new Set(['gl-accounts']),
    }
    const { payload, deletedCollections } = endpointPayload(opts)

    const res = await purgeHandler(purgeRequest(payload))
    const body: any = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(false)
    expect(body.status).toBe('partial')
    expect(body.resumable).toBe(true)
    expect(body.purged).toEqual([])
    expect(body.remaining['gl-accounts']).toBe(1)
    expect(body.failedSteps).toContain('gl-accounts')
    expect(body.incomplete).toEqual([{ tenant: TENANT, failedSteps: ['gl-accounts'] }])
    expect(opts.tenants.has(TENANT)).toBe(true)
    expect(deletedCollections).not.toContain('tenants')

    // Same request again, failure cleared: it finishes and only then removes
    // the tenant row.
    opts.failSlugs!.clear()
    const retry: any = await (await purgeHandler(purgeRequest(payload))).json()

    expect(retry.ok).toBe(true)
    expect(retry.status).toBe('complete')
    expect(retry.remaining).toEqual({})
    expect(retry.purged).toEqual([TENANT])
    expect(opts.tenants.has(TENANT)).toBe(false)
    expect(deletedCollections).toContain('tenants')
  })
})
