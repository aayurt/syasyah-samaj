/**
 * Phase 5.1.3 — Payload + PostgreSQL integration tests for account mappings.
 * Skips cleanly when no DB/Payload is available.
 */
const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'
// Fixtures create parent-tenant mappings; unique codes keep sibling suites from
// colliding on the same (tenant, code) rows.
process.env.SEED_LOCAL = 'true'
const RUN = Date.now().toString(36)

let payload: any = null
let dbAvailable = false

beforeAll(async () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getPayload } = await import('payload')
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const cfgMod = await import('../../payload.config')
    const cfg = cfgMod.default
    process.env.DATABASE_URI = DB_URL
    payload = await getPayload({ config: cfg })
    dbAvailable = !!payload
  } catch (e: any) {
    dbAvailable = false
  }
}, 60000)

afterAll(async () => {
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

describe('Phase 5.1.3 Payload integration', () => {
  maybe('payload initialized', async () => {
    expect(payload).toBeTruthy()
  })

  maybe('account-mappings collection is registered', async () => {
    const res = await payload.find({ collection: 'account-mappings', limit: 1, overrideAccess: true })
    expect(res).toBeTruthy()
    expect(Array.isArray(res.docs)).toBe(true)
  })

  maybe('sourceTemplateAccount field exists on gl-accounts', async () => {
    // create a template account
    const tmpl = await payload.create({ collection: 'coa-template-accounts', data: { name: `T-${RUN}`, code: `T-${RUN}`, type: 'asset', active: true }, overrideAccess: true })
    // create a gl account with sourceTemplateAccount
    const tenant = (await payload.find({ collection: 'tenants', where: { parent: { exists: false } }, limit: 1, overrideAccess: true })).docs[0]
    expect(tenant).toBeTruthy()
    const acct = await payload.create({ collection: 'gl-accounts', data: { code: `X-${RUN}`, name: `X-${RUN}`, type: 'asset', tenant: tenant.id, sourceTemplateAccount: tmpl.id }, overrideAccess: true })
    const read = await payload.findByID({ collection: 'gl-accounts', id: acct.id, depth: 0, overrideAccess: true })
    expect((read as any).sourceTemplateAccount).toBeTruthy()
    // cleanup
    await payload.delete({ collection: 'gl-accounts', id: acct.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'coa-template-accounts', id: tmpl.id, overrideAccess: true }).catch(() => {})
  })

  maybe('duplicate active mapping rejected by DB', async () => {
    // rely on pg constraint; just ensure collection create path works
    const tenant = (await payload.find({ collection: 'tenants', where: { parent: { exists: false } }, limit: 1, overrideAccess: true })).docs[0]
    expect(tenant).toBeTruthy()
    const tmpl = await payload.create({ collection: 'coa-template-accounts', data: { name: `T2-${RUN}`, code: `T2-${RUN}`, type: 'asset', active: true }, overrideAccess: true })
    const acct = await payload.create({ collection: 'gl-accounts', data: { code: `Y-${RUN}`, name: `Y-${RUN}`, type: 'asset', tenant: tenant.id, sourceTemplateAccount: tmpl.id }, overrideAccess: true })
    const m1 = await payload.create({ collection: 'account-mappings', data: { parentTenant: tenant.id, sourceTenant: tenant.id, sourceAccount: acct.id, parentTemplateAccount: tmpl.id, scope: 'parent', status: 'active', tenant: tenant.id }, overrideAccess: true })
    let dupFailed = false
    try {
      await payload.create({ collection: 'account-mappings', data: { parentTenant: tenant.id, sourceTenant: tenant.id, sourceAccount: acct.id, parentTemplateAccount: tmpl.id, scope: 'parent', status: 'active', tenant: tenant.id }, overrideAccess: true })
    } catch (e) {
      dupFailed = true
    }
    expect(dupFailed).toBe(true)
    // cleanup
    await payload.delete({ collection: 'account-mappings', id: m1.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'gl-accounts', id: acct.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'coa-template-accounts', id: tmpl.id, overrideAccess: true }).catch(() => {})
  })

  maybe('inactive template cannot activate mapping', async () => {
    const tenant = (await payload.find({ collection: 'tenants', where: { parent: { exists: false } }, limit: 1, overrideAccess: true })).docs[0]
    expect(tenant).toBeTruthy()
    const tmpl = await payload.create({ collection: 'coa-template-accounts', data: { name: `T3-${RUN}`, code: `T3-${RUN}`, type: 'asset', active: false, status: 'inactive' }, overrideAccess: true })
    const acct = await payload.create({ collection: 'gl-accounts', data: { code: `Z-${RUN}`, name: `Z-${RUN}`, type: 'asset', tenant: tenant.id, sourceTemplateAccount: tmpl.id }, overrideAccess: true })
    let failed = false
    try {
      await payload.create({ collection: 'account-mappings', data: { parentTenant: tenant.id, sourceTenant: tenant.id, sourceAccount: acct.id, parentTemplateAccount: tmpl.id, scope: 'parent', status: 'active', tenant: tenant.id }, overrideAccess: true })
    } catch (e) {
      failed = true
    }
    expect(failed).toBe(true)
    await payload.delete({ collection: 'gl-accounts', id: acct.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'coa-template-accounts', id: tmpl.id, overrideAccess: true }).catch(() => {})
  })
})
export {}
