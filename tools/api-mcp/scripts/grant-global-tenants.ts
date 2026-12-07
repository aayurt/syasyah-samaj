/**
 * One-off repair: give the seeded global users membership of every tenant.
 *
 * The main seed script creates the tenants and users, then grants these memberships
 * (step 4). This script exists so the grant can be re-applied without re-posting books.
 */
import { api } from '../src/http/client.js'

const GLOBAL_EMAILS = [
  'aayurtshrestha@gmail.com',
  'admin@syasyahsamaj.com',
  'demo@syasyahsamaj.com',
  'member@syasyahsamaj.com',
  'moderator@syasyahsamaj.com',
]

const run = async (): Promise<void> => {
  await api.ensureSystemSession()
  const tenants = await api.listAll<{ id: number | string; code?: string; parent?: unknown }>('tenants', {
    limit: 200,
    maxDocs: 5000,
    tenantId: null,
    omitTenantQuery: true,
  })
  const parent = tenants.find((tenant) => String(tenant.code ?? '').toUpperCase() === 'SYASYAJ')
  if (!parent) throw new Error('parent tenant SYASYAJ not found')
  const tenantAccess = tenants.map((tenant) => ({ tenant: Number(tenant.id), roles: ['company-admin'] }))
  const users = await api.listAll<{ id: number | string; email?: string }>('users', {
    limit: 200,
    maxDocs: 1000,
    tenantId: null,
    omitTenantQuery: true,
  })
  console.log(`tenants=${tenants.length} users=${users.length}`)
  let granted = 0
  for (const user of users) {
    if (!user.email || !GLOBAL_EMAILS.includes(user.email)) continue
    await api.patch(
      `/users/${user.id}`,
      { tenants: tenantAccess, tenant: Number(parent.id) },
      { tenantId: String(parent.id), timeoutMs: 60_000 },
    )
    granted += 1
    console.log(`granted ${user.email}`)
  }
  console.log(`granted ${granted} global users access to every company`)
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
