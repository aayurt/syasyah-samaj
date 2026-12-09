import { API_BASE } from './base'
import { getCompanyContextHeaders } from './companyHeaders'
import { getEngine, useSyncState } from './offline'
import {
  isNetworkError,
  isReportPath,
  parsePath,
  reportCacheKey,
} from './offline/syncEngine'
import { pushToast } from './toast'
import { toNepaliDigits } from './nepaliNumbers'

/** Human noun per collection, used in CRUD toasts. */
const NOUNS: Record<string, string> = {
  documents: 'voucher',
  'gl-accounts': 'account',
  'account-groups': 'account group',
  'journal-entries': 'journal entry',
  parties: 'party',
  items: 'item',
  'stock-movements': 'stock movement',
  users: 'user',
  tenants: 'tenant',
  settings: 'setting',
  globals: 'settings',
  'doc-sequences': 'series',
}

function crudToast(method: string, path: string, error?: string): void {
  const { slug } = parsePath(path)
  const noun = NOUNS[slug] ?? slug.replace(/-/g, ' ')
  // Globals (Settings) use POST to update an existing singleton — "Saved",
  // not "Created".
  const action = path === '/globals/billing-settings'
    ? 'Saved'
    : path.endsWith('/post')
      ? 'Posted'
      : path.endsWith('/void')
        ? 'Voided'
        : method === 'POST'
          ? 'Created'
          : method === 'PATCH'
            ? 'Updated'
            : method === 'DELETE'
              ? 'Deleted'
              : 'Saved'
  const nounCap = noun.charAt(0).toUpperCase() + noun.slice(1)
  if (error) {
    pushToast('error', `${action} ${noun} failed`, error)
  } else if (method === 'DELETE' && !getEngine().getState().online) {
    // Offline deletes queue in the outbox and flush on reconnect — say so,
    // otherwise "Deleted" reads as if the server already dropped the row.
    pushToast('info', `${nounCap} delete queued`, 'Will sync to the server when you reconnect.')
  } else {
    pushToast('success', `${nounCap} ${action.toLowerCase()}`)
  }
}

interface ApiOptions extends Omit<RequestInit, 'body'> {
  query?: Record<string, string | number | undefined>
  body?: unknown
  /** Skip the offline outbox and hit the server immediately. Use for
   * atomic server-side transactions (e.g. cross-illaka transfers) where
   * queuing a partial replay would be wrong. */
  immediate?: boolean
  /** Suppress the per-write crudToast (used by bulk import to avoid
   * one toast per record). */
  skipToast?: boolean
}

/** Collections that possess a `tenant` field and can be tenant-scoped.
 * Only these collections get `where[tenant][equals]` when a `tenant` query
 * param is passed. All other collections are excluded to avoid Payload's
 * "path cannot be queried: tenant" error on collections without a tenant field. */
const TENANT_SCOPED_COLLECTIONS = new Set([
  'account-groups',
  'account-mappings',
  'coa-template-accounts',
  'gl-accounts',
  'additional-salaries',
  'audit-logs',
  'bank-statements',
  // Vouchers and members were missing from this list, so their lists ignored
  // the selected company and showed every tenant's rows (an illaka saw the
  // parent's vouchers, and a company export mixed companies together).
  'documents',
  'employees',
  'expense-claims',
  'fiscal-years',
  'fixed-assets',
  'flexible-benefit-returns',
  'items',
  'journal-entries',
  'loan-types',
  'loans',
  'members',
  'pay-groups',
  'payroll-component-accounts',
  'payroll-periods',
  'payroll-run-employees',
  'payroll-runs',
  'payroll-slips',
  'parties',
  'recurring-schedules',
  'salary-components',
  'salary-structure-assignments',
  'salary-structure-flexible-benefits',
  'salary-structures',
  'stock-movements',
  'tax-exemption-declarations',
  'tax-types',
  'opening_balance_batches',
  'opening-balances',
])

async function doFetch<T>(path: string, options: ApiOptions): Promise<T> {
  const { query, body, headers, ...rest } = options
  const url = new URL(`${API_BASE}/api${path}`)
  const { slug } = parsePath(path)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      // Nested `where` objects become bracket params — Payload ignores the
      // JSON form and returns the first rows unfiltered otherwise.
      let whereVal = v
      if (k === 'where' && typeof v === 'string' && v.trim().startsWith('{')) {
        try {
          whereVal = JSON.parse(v)
        } catch {
          // ignore parse error and keep as string
        }
      }
      if (k === 'where' && whereVal && typeof whereVal === 'object') {
        for (const [field, cond] of Object.entries(whereVal as Record<string, unknown>)) {
          if (cond && typeof cond === 'object') {
            for (const [op, val] of Object.entries(cond as Record<string, unknown>)) {
              if (val !== undefined && val !== '') {
                if (Array.isArray(val)) {
                  val.forEach((item, idx) => {
                    url.searchParams.set(`where[${field}][${op}][${idx}]`, String(item))
                  })
                } else {
                  url.searchParams.set(`where[${field}][${op}]`, String(val))
                }
              }
            }
          } else if (cond !== undefined && cond !== '') {
            url.searchParams.set(`where[${field}][equals]`, String(cond))
          }
        }
        continue
      }
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
    }
    // A bare `tenant` param filters custom report endpoints, but Payload's
    // standard list endpoints only filter through `where[tenant][equals]`.
    // Emit both so selecting an illaka filters plain collection lists too,
    // provided the collection is tenant-scoped.
    const t = query.tenant
    if (t !== undefined && t !== '' && TENANT_SCOPED_COLLECTIONS.has(slug)) {
      url.searchParams.set('where[tenant][equals]', String(t))
    }
  }
  const init: RequestInit = {
    ...rest,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...headers },
  }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }    // A hang (half-open connection, captive portal, killed server mid-
    // handshake) never rejects with a clean TypeError — without a timeout the
    // offline path never engages and the user sees a raw error. Time out and
    // throw a TypeError so the caller queues the write instead.
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), 15_000)
  try {
    const res = await fetch(url, { ...init, signal: timeout.signal })
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`
      try {
        const b = await res.json()
        // Payload wraps hook-thrown ValidationError details one level down
        // (`data.errors[0].message`); prefer that actionable message over the
        // generic "The following field is invalid: <field>" wrapper.
        const first = b?.errors?.[0]
        msg =
          first?.data?.errors?.[0]?.message ||
          first?.message ||
          b?.message ||
          b?.error ||
          msg
      } catch {
        // non-JSON error body
      }
      throw new Error(msg)
    }
    return res.json() as Promise<T>
  } catch (err) {
    // AbortError is a DOMException, not a TypeError — normalize it so
    // isNetworkError() (instanceof TypeError) treats it as offline.
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new TypeError('network timeout')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** True for plain collection reads: `GET /slug` (list) or `GET /slug/:id`. */
function pathSegments(path: string): string[] {
  return path
    .split('?')[0]
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
}

/** Client-side sort matching Payload's `sort=-field` convention. */
function sortCached(
  docs: Record<string, unknown>[],
  sort?: string | number,
): Record<string, unknown>[] {
  if (!sort || docs.length < 2) return docs
  const raw = String(sort)
  const desc = raw.startsWith('-')
  const field = desc ? raw.slice(1) : raw
  const get = (d: Record<string, unknown>) => d?.[field]
  const sorted = [...docs].sort((a, b) => {
    const av = get(a)
    const bv = get(b)
    if (av === bv) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return av - bv
    return String(av).localeCompare(String(bv))
  })
  return desc ? sorted.reverse() : sorted
}

/* ── Global settings localStorage cache ─────────────────────────────── */
const GS_KEY = 'billing.settingsCache'
const GS_TTL = 5 * 60 * 1000 // 5 minutes
// Fields that were written locally and must NOT be overwritten by background
// server refreshes until the POST confirms the server has the new values.
const GS_PROTECT_KEY = 'billing.settingsProtectedFields'
const GS_PROTECT_TTL = 30_000 // 30 seconds protection window

function readGlobalsCache(): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(GS_KEY)
    if (!raw) return null
    const { data, ts } = JSON.parse(raw)
    return Date.now() - ts < GS_TTL ? data : null
  } catch { return null }
}

/**
 * Stale-tolerant read for the OFFLINE fallback path only. The 5-minute TTL
 * exists to keep background-refresh merges fresh while online; when the
 * device is offline the last-known settings are the best (and only) data
 * available — dropping them after 5 minutes would blank the org name,
 * calendar, feature toggles and the setup gate mid-event. Cache-first
 * callers always get a value once any sync has ever succeeded.
 */
function readGlobalsCacheStale(): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(GS_KEY)
    if (!raw) return null
    const { data } = JSON.parse(raw)
    return data ?? null
  } catch { return null }
}

function writeGlobalsCache(data: unknown): void {
  try {
    localStorage.setItem(GS_KEY, JSON.stringify({ data, ts: Date.now() }))
  } catch { /* quota exceeded — ignore */ }
}

/** Drop the cached globals so the next read goes to the server. */
export function clearGlobalsCache(): void {
  try {
    localStorage.removeItem(GS_KEY)
    localStorage.removeItem(GS_PROTECT_KEY)
  } catch { /* ignore */ }
}

/** Mark fields as locally-written so background merges skip them. */
export function protectGlobalsFields(fields: string[]): void {
  try {
    localStorage.setItem(GS_PROTECT_KEY, JSON.stringify({ fields, ts: Date.now() }))
  } catch { /* ignore */ }
}

/** Clear protected fields (called after POST success confirms server has new values). */
function clearProtectedFields(): void {
  try { localStorage.removeItem(GS_PROTECT_KEY) } catch { /* ignore */ }
}

function getProtectedFields(): Set<string> {
  try {
    const raw = localStorage.getItem(GS_PROTECT_KEY)
    if (!raw) return new Set()
    const { fields, ts } = JSON.parse(raw)
    if (Date.now() - ts > GS_PROTECT_TTL) {
      clearProtectedFields()
      return new Set()
    }
    return new Set(fields)
  } catch { return new Set() }
}

/**
 * Cache-first API client for plain collection reads: serve the local copy
 * instantly (no skeleton on warm caches). Fresh data is pulled only when the
 * user hits the resync button (or after a write invalidates the cache, which
 * makes the next read fall through to the network). Writes are network-first
 * and queue to the outbox when offline; computed endpoints stay
 * network-first. See lib/offline.
 */
export async function api<T = unknown>(
  path: string,
  options: ApiOptions = {},
): Promise<T> {
  const engine = getEngine()
  const method = (options.method || 'GET').toUpperCase()
  const { slug, id } = parsePath(path)
  const segments = pathSegments(path)
  const plainList = method === 'GET' && segments.length === 1 && !!slug
  const plainDoc = method === 'GET' && segments.length === 2 && !!id
  // Only known computed endpoints (trial-balance, ledger, daybook, aging)
  // are reports — NOT every /slug/:action (e.g. /documents/number/next).
  const report = method === 'GET' && isReportPath(path)
  const reportKey = report ? reportCacheKey(path, options.query) : null

  const isGlobals = method === 'GET' && path === '/globals/billing-settings'

  // Extract tenant for scope-partitioned cache keys. Reads carry it as an
  // explicit `tenant` query param; writes carry no query, so fall back to the
  // active company — otherwise a queued create is cached only under the plain
  // collection key and every tenant-scoped list (which reads `${tenant}:slug`)
  // never sees the new row until a full server pull.
  const tenant =
    options.query?.tenant
      ? String(options.query.tenant)
      : method !== 'GET'
        ? getCompanyContextHeaders()['x-active-company-id']
        : undefined

  // Cache-first for globals — calendar settings must be instant on page load.
  if (isGlobals) {
    const cached = readGlobalsCache()
    if (cached) {
      // Serve from cache, but refresh in background
      doFetch<T>(path, options).then((fresh) => {
        // Merge: server nulls must NOT overwrite locally-saved values.
        // Also skip fields protected by local writes (prevent race where
        // background refresh fires after a save but before POST syncs).
        const freshObj = fresh as Record<string, unknown>
        const cachedObj = cached as Record<string, unknown>
        const protectedFields = getProtectedFields()
        const merged: Record<string, unknown> = { ...cachedObj }
        for (const [k, v] of Object.entries(freshObj)) {
          if (v != null && !protectedFields.has(k)) merged[k] = v
        }
        writeGlobalsCache(merged)
      }).catch(() => { /* stale cache is fine */ })
      return cached as unknown as T
    }
  }

  // A `where` filter cannot be answered from cache: the cached collection is
  // the unfiltered copy, so serving it silently ignores the filter (e.g. the
  // command palette's name-contains search returned the same rows for any
  // query). tenant/sort/depth/limit stay cache-safe — the cache is
  // tenant-scoped and sort is applied client-side below.
  const cacheSafeQuery = options.query
    ? Object.keys(options.query).every((k) => ['tenant', 'sort', 'depth', 'limit'].includes(k))
    : true
  // Cache-first: a warm collection list renders immediately. Fresh data is
  // pulled on demand via the resync button — reads never trigger a network
  // fetch on their own.
  if (plainList && !options.immediate && cacheSafeQuery) {
    const cached = await engine.readCollection(slug, tenant)
    if (cached) {
      return {
        ...cached,
        docs: sortCached(cached.docs, options.query?.sort),
        totalPages: 1,
        page: 1,
      } as unknown as T
    }
  }

  // ── Standard CRUD writes: queue to outbox, batch via POST /api/sync ──
  // All writes go to the outbox for batch sync. Custom endpoints (/:id/post,
  // /:id/void, etc.) are queued as custom ops — the sync engine sends them
  // to the server directly (not through Payload's collection endpoints).
  const isWrite = method !== 'GET' && !path.startsWith('/globals/') && !options.immediate
  const isStandardCrud = isWrite && slug && segments.length <= 2 && !/\/[a-z-]+$/.test(path)

  // Immediate writes (admin deletes, custom endpoints) must not fire at a
  // `local-*` id still held by React state after an outbox create — resolve
  // it to the mapped server id first. If the row hasn't reached the server
  // yet, fail loudly rather than pretend the write happened.
  if (options.immediate && method !== 'GET' && !path.startsWith('/globals/') && id?.startsWith('local-')) {
    const serverId = await engine.resolveLocalId(id)
    if (serverId == null) {
      throw new Error('This row has not synced to the server yet — wait a moment and retry.')
    }
    // Swap the local id for the server id, keeping any trailing action
    // segments (e.g. /documents/{id}/copy-to-invoice) — rewriting to a bare
    // /collection/{id} would silently hit the wrong endpoint.
    const segs = pathSegments(path)
    const rest = segs.slice(2).join('/')
    path = `/${slug}/${serverId}${rest ? `/${rest}` : ''}`
    // Re-derive path segments so later cache handling targets the server id.
    segments.length = 0
    segments.push(...pathSegments(path))
  }

  if (isWrite) {
    // Queue the write to the outbox for batch sync
    try {
      const result = await engine.offlineRequest(method, path, options.body || {})
      engine.setOnline(true)
      crudToast(method, path)
      // Also warm the tenant-scoped cache so the list page reads it
      // immediately (offlineWrite stores in plain collection, but
      // readCollection reads from tenant-scoped collection).
      if (slug && segments.length <= 2 && tenant) {
        try {
          const queuedId = (result as Record<string, unknown>)?.doc as Record<string, unknown> | undefined
          const docId = queuedId?.id as string | undefined
          if (method === 'POST' && docId) {
            // Store the full body (with local ID) in the tenant-scoped cache
            const body = options.body as Record<string, unknown> | undefined
            await engine.warmCache(slug, [{ ...body, id: docId }], tenant)
          } else if (method === 'PATCH' && id) {
            const existing = await engine.readDoc(slug, String(id))
            const body = options.body as Record<string, unknown> | undefined
            if (existing) await engine.warmCache(slug, [{ ...existing, ...body }], tenant)
          } else if (method === 'DELETE' && id) {
            // Outboxed delete — remove just this row from every cache key
            // that holds it (both the plain and tenant-scoped list). A full
            // invalidate would blank cache-first lists until the next pull.
            await getEngine().removeDoc(slug, String(id), tenant).catch(() => {})
          }
        } catch { /* best-effort */ }
      }
      return result as T
    } catch {
      // Queue failed — fall through to direct fetch
    }
  }

  try {
    const res = await doFetch<T>(path, options)
    engine.setOnline(true)
    // Cache globals on successful read
    if (isGlobals) writeGlobalsCache(res)
    // A successful write changes the collection — optimistically update the
    // cache so the list re-renders immediately (no skeleton / stale data).
    if (method !== 'GET' && slug && segments.length <= 2) {
      try {
        const resData = res as Record<string, unknown>
        const doc = resData?.doc as Record<string, unknown> | undefined
        if (method === 'POST' && doc?.id) {
          // New document — upsert into collection cache
          await engine.warmCache(slug, [doc], tenant)
        } else if (method === 'PATCH' && id && doc) {
          // Updated document — upsert into collection cache
          await engine.warmCache(slug, [doc], tenant)
        } else {
          // Fallback: invalidate so next read is fresh
          await engine.invalidate(slug, tenant)
        }
      } catch {
        // best-effort
      }
    }
    if (method !== 'GET' && !options.skipToast) {
      crudToast(method, path)
      // Update globals cache with fresh data (merge to preserve local-only fields)
      if (path === '/globals/billing-settings') {
        try {
          const prev = readGlobalsCache()
          const resObj = res as Record<string, unknown>
          const merged: Record<string, unknown> = { ...(prev || {}) }
          for (const [k, v] of Object.entries(resObj)) {
            if (v != null) merged[k] = v
          }
          writeGlobalsCache(merged)
          clearProtectedFields() // POST confirmed — server has new values
        } catch { /* ignore */ }
      }
    }
    // Warm the read cache only for plain collection lists — never for
    // computed endpoints (trial-balance, daybook…) whose `docs` array has a
    // different shape than the collection's documents. Only a *complete* list
    // may replace the cached one: a truncated read (e.g. the setup gate's
    // limit=1 existence probe) would overwrite the full cached list and leave
    // cache-first pages rendering a single row.
    if (plainList && Array.isArray((res as { docs?: unknown }).docs)) {
      try {
        const resAny = res as { docs: Record<string, unknown>[]; totalDocs?: number }
        if (resAny.totalDocs == null || resAny.docs.length >= Number(resAny.totalDocs)) {
          await engine.warmCache(slug, resAny.docs, tenant)
        }
      } catch {
        // cache writes are best-effort
      }
    }
    // Reports stay network-first for freshness, but snapshot the payload
    // for offline use and record when it was last truly synced.
    if (report && reportKey) {
      try {
        await engine.writeReport(reportKey, res)
        engine.markReportsSynced()
      } catch {
        // cache writes are best-effort
      }
    }
    return res
  } catch (err) {
    if (isNetworkError(err)) {
      // Don't set offline here — the heartbeat determines connectivity.
      // Fall through to the offline path (cache / outbox) instead.
    } else {
      if (method !== 'GET') {
        crudToast(
          method,
          path,
          err instanceof Error ? err.message : String(err),
        )
      }
      throw err
    }
  }

  // --- offline path ---
  if (method === 'GET') {
    if (isGlobals) {
      // Stale-tolerant: offline the last-synced settings are better than an
      // error (see readGlobalsCacheStale above).
      const cached = readGlobalsCacheStale()
      if (cached) return cached as unknown as T
      throw new Error('Offline — billing settings have not been synced yet.')
    }
    if (report && reportKey) {
      const hit = await engine.readReport(reportKey)
      if (hit) {
        engine.markReportsStale()
        return hit.payload as T
      }
      throw new Error('Offline — this report has not been synced yet.')
    }
    if (plainDoc) {
      const doc = await engine.readDoc(slug, id)
      if (doc) return doc as unknown as T
    } else if (plainList) {
      const cached = await engine.readCollection(slug, tenant, Infinity)
      if (cached) {
        return {
          ...cached,
          docs: sortCached(cached.docs, options.query?.sort),
          totalPages: 1,
          page: 1,
        } as unknown as T
      }
    }
    throw new Error('Offline — this view is not in the local cache yet.')
  }

  // Writes queue to the outbox and resolve immediately.
  return (await engine.offlineRequest(method, path, options.body)) as T
}

export interface ListResponse<T> {
  docs: T[]
  totalDocs: number
  totalPages: number
  page: number
}

export const list = <T>(
  slug: string,
  query?: Record<string, string | number | boolean | undefined | unknown>,
) =>
  api<ListResponse<T>>(`/${slug}`, {
    query: { limit: 1000, depth: 1, ...query },
  })

export const fmt = (n: number | undefined | null): string => {
  const western = (n ?? 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  // Nepali digits setting is read synchronously from the localStorage globals
  // cache (same pattern as readGlobalsCache above) — fmt stays sync and cheap.
  // The cache is kept fresh by every api('/globals/billing-settings') read and
  // the Settings save path, so the toggle applies on the next render. The
  // stale-tolerant read keeps the toggle working offline past the TTL.
  if (readGlobalsCacheStale()?.nepaliDigitsEnabled) {
    return toNepaliDigits(western)
  }
  return western
}

export { getEngine, useSyncState }
