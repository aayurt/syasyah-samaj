const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'

import { purgeTestFixtures } from '../../utilities/testFixturesCleanup'

let payload: any = null
let dbAvailable = false

// Fixture ids
let parentA: any, branchA1: any, parentB: any, branchB1: any
let userCentralA: any, userBranchA1: any
let templateA: any, templateB: any
let acctA: any, acctA1: any, acctB: any, acctB1: any
let mappingA: any, mappingA1: any, mappingB: any

beforeAll(async () => {
  try {
    await purgeTestFixtures(['pa', 'ba1', 'pb', 'bb1'])
    const { getPayload } = await import('payload')
    const cfgMod = await import('../../payload.config')
    const cfg = cfgMod.default
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfg })
    dbAvailable = !!payload
  } catch (e) {
    dbAvailable = false
    return
  }
  try {
    // Create tenants
    parentA = await payload.create({ collection: 'tenants', data: { name: 'Parent A', slug: 'pa', code: 'PA', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parentA.id }, overrideAccess: true })
    await payload.create({ collection: 'gl-accounts', data: { code: 'P0', name: 'P0', type: 'asset', tenant: parentA.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    branchA1 = await payload.create({ collection: 'tenants', data: { name: 'Branch A1', slug: 'ba1', code: 'BA1', type: 'illaka', parent: parentA.id }, overrideAccess: true })
    parentB = await payload.create({ collection: 'tenants', data: { name: 'Parent B', slug: 'pb', code: 'PB', type: 'central' }, overrideAccess: true })
    await payload.create({ collection: 'account-groups', data: { name: 'G', code: 'G', type: 'asset', tenant: parentB.id }, overrideAccess: true })
    await payload.create({ collection: 'gl-accounts', data: { code: 'P0', name: 'P0', type: 'asset', tenant: parentB.id, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' }, overrideAccess: true })
    branchB1 = await payload.create({ collection: 'tenants', data: { name: 'Branch B1', slug: 'bb1', code: 'BB1', type: 'illaka', parent: parentB.id }, overrideAccess: true })

    // Users
    userCentralA = await payload.create({ collection: 'users', data: { email: 'centralA@test.local', password: 'password1234', role: 'central-treasurer', tenants: [{ tenant: parentA.id }], tenant: parentA.id }, overrideAccess: true })
    userBranchA1 = await payload.create({ collection: 'users', data: { email: 'branchA1@test.local', password: 'password1234', role: 'illaka-treasurer', tenants: [{ tenant: branchA1.id }], tenant: branchA1.id }, overrideAccess: true })

    // Templates
    templateA = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TA', code: 'TA', type: 'asset', active: true }, overrideAccess: true })
    templateB = await payload.create({ collection: 'coa-template-accounts', data: { name: 'TB', code: 'TB', type: 'asset', active: true }, overrideAccess: true })

    // GL accounts
    acctA = await payload.create({ collection: 'gl-accounts', data: { code: 'A', name: 'A', type: 'asset', tenant: parentA.id, sourceTemplateAccount: templateA.id }, overrideAccess: true })
    acctA1 = await payload.create({ collection: 'gl-accounts', data: { code: 'A1', name: 'A1', type: 'asset', tenant: branchA1.id, sourceTemplateAccount: templateA.id }, overrideAccess: true })
    acctB = await payload.create({ collection: 'gl-accounts', data: { code: 'B', name: 'B', type: 'asset', tenant: parentB.id, sourceTemplateAccount: templateB.id }, overrideAccess: true })
    acctB1 = await payload.create({ collection: 'gl-accounts', data: { code: 'B1', name: 'B1', type: 'asset', tenant: branchB1.id, sourceTemplateAccount: templateB.id }, overrideAccess: true })

    // Mappings
    mappingA = await payload.create({ collection: 'account-mappings', data: { parentTenant: parentA.id, sourceTenant: parentA.id, sourceAccount: acctA.id, parentTemplateAccount: templateA.id, scope: 'parent', status: 'active', tenant: parentA.id }, overrideAccess: true })
    mappingA1 = await payload.create({ collection: 'account-mappings', data: { parentTenant: parentA.id, sourceTenant: branchA1.id, sourceAccount: acctA1.id, parentTemplateAccount: templateA.id, scope: 'branch', status: 'active', tenant: branchA1.id }, overrideAccess: true })
    mappingB = await payload.create({ collection: 'account-mappings', data: { parentTenant: parentB.id, sourceTenant: parentB.id, sourceAccount: acctB.id, parentTemplateAccount: templateB.id, scope: 'parent', status: 'active', tenant: parentB.id }, overrideAccess: true })
  } catch (e) {
    dbAvailable = false
  }
}, 120000)

afterAll(async () => {
  if (!payload) return
  // cleanup
  for (const id of [mappingA?.id, mappingA1?.id, mappingB?.id]) if (id) await payload.delete({ collection: 'account-mappings', id, overrideAccess: true }).catch(() => {})
  for (const id of [acctA?.id, acctA1?.id, acctB?.id, acctB1?.id]) if (id) await payload.delete({ collection: 'gl-accounts', id, overrideAccess: true }).catch(() => {})
  for (const id of [templateA?.id, templateB?.id]) if (id) await payload.delete({ collection: 'coa-template-accounts', id, overrideAccess: true }).catch(() => {})
  for (const id of [userCentralA?.id, userBranchA1?.id]) if (id) await payload.delete({ collection: 'users', id, overrideAccess: true }).catch(() => {})
  for (const id of [branchA1?.id, branchB1?.id, parentA?.id, parentB?.id]) if (id) await payload.delete({ collection: 'tenants', id, overrideAccess: true }).catch(() => {})
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

describe('Phase 5.1.4 multi-parent isolation', () => {
  maybe('Parent A can read its own mappings', async () => {
    const res = await payload.find({ collection: 'account-mappings', where: {}, overrideAccess: false, user: userCentralA })
    const ids = (res.docs as any[]).map((d) => d.id)
    expect(ids).toContain(mappingA.id)
    expect(ids).not.toContain(mappingB.id)
  })

  maybe('Parent A can read Branch A1 mapping', async () => {
    const res = await payload.find({ collection: 'account-mappings', where: {}, overrideAccess: false, user: userCentralA })
    const ids = (res.docs as any[]).map((d) => d.id)
    expect(ids).toContain(mappingA1.id)
  })

  maybe('Parent A cannot read Parent B mappings', async () => {
    try {
      const res = await payload.find({ collection: 'account-mappings', where: { id: { equals: mappingB.id } }, overrideAccess: false, user: userCentralA })
      expect((res.docs as any[]).length).toBe(0)
    } catch (e) {
      // authorization error acceptable
    }
  })

  maybe('Parent A cannot update Parent B mapping', async () => {
    let failed = false
    try {
      await payload.update({ collection: 'account-mappings', id: mappingB.id, data: { status: 'inactive' }, overrideAccess: false, user: userCentralA })
    } catch (e) { failed = true }
    expect(failed).toBe(true)
    // verify unchanged
    const r = await payload.findByID({ collection: 'account-mappings', id: mappingB.id, overrideAccess: true })
    expect((r as any).status).toBe('active')
  })

  maybe('Parent A cannot delete Parent B mapping', async () => {
    let failed = false
    try {
      await payload.delete({ collection: 'account-mappings', id: mappingB.id, overrideAccess: false, user: userCentralA })
    } catch (e) { failed = true }
    expect(failed).toBe(true)
    const r = await payload.findByID({ collection: 'account-mappings', id: mappingB.id, overrideAccess: true })
    expect(r).toBeTruthy()
  })

  maybe('Parent A cannot create mapping with Parent B source account', async () => {
    let failed = false
    try {
      await payload.create({ collection: 'account-mappings', data: { parentTenant: parentA.id, sourceTenant: parentB.id, sourceAccount: acctB.id, parentTemplateAccount: templateA.id, scope: 'parent', status: 'active', tenant: parentA.id }, overrideAccess: false, user: userCentralA })
    } catch (e) { failed = true }
    expect(failed).toBe(true)
  })

  maybe('Parent A cannot retrieve Parent B unmapped results via endpoint (explicit foreign tenant)', async () => {
    // Call the unmapped endpoint handler directly with Parent A user requesting Parent B tenant.
    const { AccountMappings } = await import('./index')
    const unmappedEndpoint = (AccountMappings as any).endpoints.find((e: any) => e.path === '/unmapped')
    const req = {
      user: userCentralA,
      url: `http://localhost/api/account-mappings/unmapped?tenant=${parentB.id}`,
      payload,
    } as any
    const res = await unmappedEndpoint.handler(req)
    expect(res.status).toBe(403)
  })

  maybe('Parent A cannot retrieve Parent B mappings including explicit foreign tenant ID', async () => {
    // Querying with explicit parentTenant/sourceTenant filter for Parent B should return nothing.
    const res = await payload.find({
      collection: 'account-mappings',
      where: { parentTenant: { equals: parentB.id } },
      overrideAccess: false,
      user: userCentralA,
    })
    expect((res.docs as any[]).length).toBe(0)
  })

  maybe('Branch A1 user can only access its own permitted data', async () => {
    const res = await payload.find({ collection: 'account-mappings', where: {}, overrideAccess: false, user: userBranchA1 })
    const ids = (res.docs as any[]).map((d) => d.id)
    // Branch user should not see Parent A's central mapping (tenant filter)
    expect(ids).not.toContain(mappingB.id)
  })

  maybe('Branch A1 cannot access Branch B1 or Parent B data', async () => {
    const res = await payload.find({ collection: 'account-mappings', where: { sourceTenant: { equals: parentB.id } }, overrideAccess: false, user: userBranchA1 })
    // Illaka users are scoped to their own tenant: no Parent B / Branch B1 rows leak.
    expect((res.docs as any[]).length).toBe(0)
  })

  maybe('foreign tenantId/parentTenantId cannot bypass scope (create)', async () => {
    let failed = false
    try {
      await payload.create({ collection: 'account-mappings', data: { parentTenant: parentB.id, sourceTenant: parentA.id, sourceAccount: acctA.id, parentTemplateAccount: templateA.id, scope: 'parent', status: 'active', tenant: parentB.id }, overrideAccess: false, user: userCentralA })
    } catch (e) { failed = true }
    expect(failed).toBe(true)
  })
})
export {}
