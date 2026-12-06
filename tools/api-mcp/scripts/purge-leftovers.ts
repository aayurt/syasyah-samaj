/**
 * Bulk-purge leftover test companies through the application's own endpoint.
 *
 *   API_MCP_ALLOW_DESTRUCTIVE=1 npx tsx scripts/purge-leftovers.ts
 *
 * One `POST /data-ops/purge-tenant` per organisation, deepest sub-companies
 * first (the endpoint refuses to delete a parent that still has children).
 * A `partial` result is retried once, then reported — never silently treated
 * as clean, because a partial purge keeps the tenant row for a later re-run.
 *
 * Afterwards it prunes registry entries whose tenant no longer exists.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { config } from '../src/config.js'
import { api } from '../src/http/client.js'

type Tenant = { id: number | string; code?: string | null; parent?: unknown }
type PurgeBody = {
  ok?: boolean
  status?: string
  remaining?: Record<string, number>
  errors?: Record<string, string>
  usersDetached?: number
  usersDeleted?: number
}

const PREFIX = config.safety.testOrgPrefix
const REGISTRY = resolve(process.cwd(), '.state/registry.json')

const idOf = (value: unknown): string | null => {
  if (value == null) return null
  if (typeof value === 'object') return String((value as { id: unknown }).id)
  return String(value)
}

async function purge(id: string): Promise<PurgeBody> {
  const { data } = await api.post<PurgeBody>(
    '/data-ops/purge-tenant',
    { tenant: id, confirm: id, includeChildren: false },
    { tenantId: null, omitTenantQuery: true, timeoutMs: 180_000 },
  )
  return data
}

function pruneRegistry(existingTenantIds: Set<string>): number {
  const raw = JSON.parse(readFileSync(REGISTRY, 'utf8')) as {
    entries?: Array<{ tenantId?: string; kind?: string }>
  }
  const entries = raw.entries ?? []
  // A registry only tracks organisations; an entry with no (or a vanished)
  // tenant id can never be cleaned again, so drop it.
  const kept = entries.filter((entry) => Boolean(entry.tenantId) && existingTenantIds.has(String(entry.tenantId)))
  raw.entries = kept
  writeFileSync(REGISTRY, `${JSON.stringify(raw, null, 2)}\n`)
  return entries.length - kept.length
}

async function main(): Promise<void> {
  if (config.safety.environment !== 'test') throw new Error('Refusing: API_MCP_ENV is not "test"')
  if (!config.safety.allowDestructive) throw new Error('Refusing: set API_MCP_ALLOW_DESTRUCTIVE=1')

  await api.ensureSystemSession()
  const tenants = await api.listAll<Tenant>('tenants', { limit: 200, maxDocs: 5000 })
  const byId = new Map(tenants.map((t) => [String(t.id), t]))
  const targets = tenants.filter((t) => String(t.code ?? '').startsWith(PREFIX))

  const depthOf = (tenant: Tenant): number => {
    let depth = 0
    let current: Tenant | undefined = tenant
    const seen = new Set<string>()
    while (current) {
      const parentId = idOf(current.parent)
      if (!parentId || seen.has(parentId)) break
      seen.add(parentId)
      depth += 1
      current = byId.get(parentId)
    }
    return depth
  }

  const order = [...targets].sort((a, b) => depthOf(b) - depthOf(a))
  const results: Array<{ id: string; status: string; attempts: number; remaining?: unknown; errors?: unknown }> = []
  const failed: string[] = []

  for (const tenant of order) {
    const id = String(tenant.id)
    let last: PurgeBody | null = null
    let attempts = 0
    for (attempts = 1; attempts <= 2; attempts += 1) {
      try {
        last = await purge(id)
      } catch (error) {
        last = { ok: false, status: 'error', errors: { request: (error as Error).message } }
      }
      if (last?.ok !== false) break
    }
    const status = last?.ok === false ? 'partial' : 'complete'
    results.push({ id, status, attempts, remaining: last?.remaining, errors: last?.errors })
    if (status !== 'complete') failed.push(id)
    process.stderr.write(`${status === 'complete' ? 'ok  ' : 'FAIL'} ${id} (attempt ${attempts})\n`)
  }

  const after = await api.listAll<Tenant>('tenants', { limit: 200, maxDocs: 5000 })
  const remainingTest = after.filter((t) => String(t.code ?? '').startsWith(PREFIX))
  const pruned = pruneRegistry(new Set(after.map((t) => String(t.id))))

  process.stdout.write(
    `${JSON.stringify(
      {
        targets: targets.length,
        purged: results.filter((r) => r.status === 'complete').length,
        failed,
        remainingTest: remainingTest.map((t) => ({ id: String(t.id), code: t.code })),
        registryEntriesPruned: pruned,
        incomplete: results.filter((r) => r.status !== 'complete'),
      },
      null,
      2,
    )}\n`,
  )
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 1
})
