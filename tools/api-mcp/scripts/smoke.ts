/** Manual smoke test: authenticate and read a few endpoints. */

import { api } from '../src/http/client.js'
import { environmentInfo } from '../src/discovery/environment.js'

async function main() {
  console.log('env:', environmentInfo())
  const session = await api.ensureSystemSession()
  console.log('signed in as', session.user?.email, 'role', session.user?.role)

  const tenants = await api.get<{ totalDocs: number; docs: Array<Record<string, unknown>> }>('/tenants', {
    query: { limit: 3, depth: 0 },
    tenantId: null,
    omitTenantQuery: true,
  })
  console.log('tenants:', tenants.data.totalDocs, tenants.data.docs.map((t) => `${t.id}:${t.name}`).join(', '))

  const tenantId = tenants.data.docs[0]?.id as string | number
  const config = await api.get('/company-configuration', { tenantId })
  console.log('company-configuration:', JSON.stringify(config.data).slice(0, 300))

  const fiscalYears = await api.find('fiscal-years', { tenant: { equals: tenantId } }, { tenantId, limit: 5 })
  console.log('fiscal years:', fiscalYears.map((fy) => `${fy.id}:${fy.label}:${fy.status}`).join(', '))

  const accounts = await api.get<{ totalDocs: number }>('/gl-accounts', {
    query: { limit: 1, depth: 0 },
    tenantId,
  })
  console.log('gl accounts total:', accounts.data.totalDocs)
}

main().catch((error) => {
  console.error('SMOKE FAILED:', error)
  process.exit(1)
})
