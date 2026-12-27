import { useEffect, useState } from 'react'
import { getCompanyContextHeaders } from '../companyHeaders'
import { SyncEngine as NewSyncEngine } from '../sync/SyncEngine'
import type { StorageAdapter, SyncOperation } from '../sync/StorageAdapter'
import { IndexedDbAdapter } from '../sync/adapters/IndexedDbAdapter'
import { SqliteAdapter } from '../sync/adapters/SqliteAdapter'
import type { SyncState } from '../sync/SyncEngine'
import type { OutboxEntry, SyncState as OldSyncState } from './types'
import { isServerSynchronousPath } from './syncEngine'

/**
 * Compatibility wrapper: uses the new SyncEngine + StorageAdapter under the
 * hood but exposes the old getEngine()/useSyncState() API so existing call
 * sites continue to work unchanged.
 */

// Server-computed data older than this is considered stale — the periodic
// 60s sync keeps lastSyncAt well under this while the engine is healthy.
const REPORT_STALE_MS = 2 * 60_000
// Collection cache (pulled: keys) revalidates from the server after this age.
// Without it, cache-first reads serve pre-cleanup data indefinitely (stale
// IndexedDB after a server-side dedupe).
const PULL_STALE_MS = 5 * 60_000

const isTauri = () =>
  typeof window !== 'undefined' && '__TAURI__' in window

/**
 * Pick the local storage backend. The desktop shell (Tauri) persists its
 * offline store in SQLite via @tauri-apps/plugin-sql; the plain web app uses
 * IndexedDB. window.__SYNC_STORAGE__ ('sqlite' | 'indexeddb') overrides the
 * choice for tests / debugging.
 */
function pickAdapter(): StorageAdapter {
  if (typeof window !== 'undefined') {
    const w = window as Window & {
      __SYNC_STORAGE__?: string
      __SYNC_SQLITE_JS__?: string // e2e: absolute URL of the sql.js UMD loader
    }
    if (w.__SYNC_STORAGE__ === 'sqlite') {
      if (isTauri()) return new SqliteAdapter()
      // Plain-browser test override: back SqliteAdapter with the wasm sql.js
      // driver served by the dev server (the Tauri plugin can't run here).
      const sqlJsUrl = w.__SYNC_SQLITE_JS__
      if (!sqlJsUrl) {
        throw new Error(
          "__SYNC_STORAGE__='sqlite' outside Tauri needs __SYNC_SQLITE_JS__ (sql.js UMD URL)",
        )
      }
      return new SqliteAdapter(undefined, undefined, () =>
        import('../sync/adapters/browserSqlite').then((m) =>
          m.createSqlJsDriver(sqlJsUrl),
        ),
      )
    }
    if (w.__SYNC_STORAGE__ === 'indexeddb') return new IndexedDbAdapter()
  }
  return isTauri() ? new SqliteAdapter() : new IndexedDbAdapter()
}

let engine: CompatibilityEngine | null = null

/** Get or create the singleton engine. */
export function getEngine(): CompatibilityEngine {
  if (!engine) {
    engine = new CompatibilityEngine()
  }
  return engine
}

/**
 * Wraps the new SyncEngine and provides the old SyncEngine's public API
 * so existing code (SyncBanner, Vouchers, api.ts, auth.ts) keeps working.
 */
class CompatibilityEngine {
  private inner: NewSyncEngine | null = null
  private adapter: StorageAdapter | null = null
  private initPromise: Promise<void> | null = null
  /** Current tenant ID — set by the React provider via setTenant().
   *  The SyncEngine uses this to scope cache keys (e.g. C00:documents). */
  private _tenant: string = ''

  /** Called by TenantProvider when the tenant changes. */
  setTenant(tenant: string) {
    this._tenant = tenant
  }

  /** Company-scoped request headers for /api/sync. */
  private companyHeaders(): Record<string, string> {
    return getCompanyContextHeaders(this._tenant || undefined)
  }

  private async ensure(): Promise<NewSyncEngine> {
    if (this.inner) return this.inner
    if (this.initPromise) {
      await this.initPromise
      return this.inner!
    }
    this.initPromise = (async () => {
      this.adapter = pickAdapter()
      await this.adapter.ready()
      this.inner = new NewSyncEngine(
        this.adapter,
        '',
        (collection) => (this._tenant ? `${this._tenant}:${collection}` : collection),
        // Background flushes (debounced auto-flush, periodic sync, tab
        // visibility, init replay) run inside the engine without passing
        // through this wrapper — bump the version so cache-first pages
        // re-read rows whose `local-*` id was just mapped to the server id.
        () => {
          this._cacheVersion++
        },
        () => this.companyHeaders(),
      )
      await this.inner.init()
    })()
    await this.initPromise
    return this.inner!
  }

  // ── SyncState ─────────────────────────────────────────────────

  /** All outbox entries (pending + conflicted) for per-row sync badges. */
  async getOutboxEntries(): Promise<SyncOperation[]> {
    await this.ensure()
    return this.adapter!.getAll()
  }

  getState(): OldSyncState {
    if (!this.inner) {
      return {
        online: true,
        pending: 0,
        conflicts: 0,
        lastSyncAt: null,
        banners: [],
        cacheVersion: 0,
        reportsStale: false,
        lastReportSyncAt: null,
        syncingCount: 0,
        nextSyncAt: null,
      }
    }
    const s = this.inner.getState()
    const lastSyncMs = s.lastSyncAt ? new Date(s.lastSyncAt).getTime() : null
    return {
      online: s.online,
      pending: s.pending,
      conflicts: s.conflicts,
      lastSyncAt: s.lastSyncAt,
      banners: [],
      cacheVersion: this._cacheVersion,
      // Server-computed data (reports, dashboards) is only as fresh as the
      // last successful sync. While offline — or when the periodic 60s sync
      // has been silent for a while (throttled tab, stalled engine) — the
      // snapshot is stale and a manual resync is worth offering.
      reportsStale:
        !s.online || lastSyncMs == null || Date.now() - lastSyncMs > REPORT_STALE_MS,
      lastReportSyncAt: lastSyncMs,
      syncingCount: s.syncing ? 1 : 0,
      nextSyncAt: s.nextSyncAt,
    }
  }

  private _cacheVersion = 0

  setOnline(online: boolean): void {
    if (this.inner) this.inner.setOnline(online)
  }

  subscribe(fn: (s: OldSyncState) => void): () => void {
    // If the inner engine is already available, subscribe to its events directly
    // to avoid unnecessary interval polling.
    let lastState = this.getState()
    const checkState = () => {
      const next = this.getState()
      if (
        next.online !== lastState.online ||
        next.pending !== lastState.pending ||
        next.conflicts !== lastState.conflicts ||
        next.cacheVersion !== lastState.cacheVersion ||
        next.syncingCount !== lastState.syncingCount ||
        next.reportsStale !== lastState.reportsStale ||
        next.lastReportSyncAt !== lastState.lastReportSyncAt
      ) {
        lastState = next
        fn(next)
      }
    }

    if (this.inner) {
      return this.inner.subscribe(() => checkState())
    }

    // Fallback polling until engine is initialized
    const timer = setInterval(() => {
      checkState()
    }, 2000)
    return () => clearInterval(timer)
  }

  // ── Lifecycle ─────────────────────────────────────────────────

  async init(): Promise<void> {
    await this.ensure()
  }

  // ── Queue operations ──────────────────────────────────────────

  newLocalId(): string {
    const rnd =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10)
    return `local-${rnd}`
  }

  async offlineRequest(
    method: string,
    path: string,
    body: unknown,
  ): Promise<unknown> {
    const engine = await this.ensure()
    const clean = path.split('?')[0].replace(/^\/+|\/+$/g, '')
    const parts = clean.split('/')

    // Data-ops actions (seed/reset/cleanup) are server-synchronous endpoints
    // with no collection behind them. Queuing them as offline writes silently
    // no-ops — the batch sync endpoint has no 'data-ops' collection — so the
    // user clicks "seed" and nothing happens. Fail loudly instead: callers
    // pass `immediate: true`, and this is the offline fallback.
    if (isServerSynchronousPath(path)) {
      throw new Error('This action needs a server connection. Reconnect and try again.')
    }

    // Detect custom endpoints: /collection/id/action (3+ segments)
    // e.g., /documents/123/post, /documents/123/void
    const isCustomEndpoint = parts.length >= 3

    if (isCustomEndpoint) {
      // Queue as a custom op — the sync engine sends it as an individual
      // fetch during flush, not through the batch sync endpoint.
      const collName = parts[0]
      const rawId = parts[1] // may be local-xxx or a numeric server ID
      const action = parts[2] // e.g., 'post', 'void', 'reopen'
      // Store the raw ID so the flush handler can resolve local→server.
      await engine.queue({
        op: 'create' as const, // custom ops are always POST
        collection: collName,
        id: rawId,
        data: { _action: action, ...(body as Record<string, unknown>) },
      })
      this._cacheVersion++
      // Return the resolved path for the caller (for optimistic UI)
      return { doc: { id: rawId }, queued: true }
    }

    // Standard CRUD: /collection or /collection/id
    const collection = parts[0] || ''
    const id = parts[1] && /^\d+$/.test(parts[1]) ? Number(parts[1]) : undefined

    // DELETE of a row that still carries a `local-*` id (created offline and
    // not yet flushed): the server doesn't know it. Resolve via the id map —
    // or, if the create itself is still in the outbox, cancel create+delete
    // and drop the optimistic cache row (the row simply never existed).
    const rawId = parts[1]
    if (method === 'DELETE' && typeof rawId === 'string' && rawId.startsWith('local-')) {
      const serverId = await this.adapter!.getServerId(rawId)
      if (serverId != null) {
        // Row flushed earlier — queue the delete against the real id.
        await engine.offlineWrite('DELETE', collection, serverId, {})
        this._cacheVersion++
        return { doc: { id: serverId }, queued: true }
      }
      // Unflushed create: drop both the queued create and this delete.
      await this.adapter!.discardLocalCreate(rawId, collection)
      await this.adapter!.remove(collection, rawId)
      const scoped = this._tenant ? `${this._tenant}:${collection}` : collection
      await this.adapter!.remove(scoped, rawId).catch(() => {})
      this._cacheVersion++
      return { doc: { id: rawId }, queued: false }
    }

    const result = await engine.offlineWrite(
      method,
      collection,
      id,
      body as Record<string, unknown>,
    )
    this._cacheVersion++
    return { doc: { id: result.id }, queued: result.queued }
  }

  // ── Sync ──────────────────────────────────────────────────────

  async flush(): Promise<{ pushed: number; conflicts: number }> {
    const engine = await this.ensure()
    const result = await engine.syncAll()
    this._cacheVersion++
    return {
      pushed: result?.applied?.length ?? 0,
      conflicts: result?.conflicts?.length ?? 0,
    }
  }

  // ── Outbox management ─────────────────────────────────────────

  async pendingCount(): Promise<number> {
    const engine = await this.ensure()
    return engine.getState().pending
  }

  async getEntry(seq: number): Promise<OutboxEntry | null> {
    const engine = await this.ensure()
    const entry = await engine.getEntry(seq)
    if (!entry) return null
    return {
      seq: entry.seq ?? 0,
      method: entry.op === 'create' ? 'POST' : entry.op === 'update' ? 'PATCH' : 'DELETE',
      path: `/${entry.collection}/${entry.id ?? ''}`,
      body: entry.data,
      queuedAt: entry.queuedAt,
      localId: entry.localId,
      conflict: entry.conflict,
    }
  }

  async listConflicts(): Promise<OutboxEntry[]> {
    const engine = await this.ensure()
    const entries = await engine.getConflicts()
    return entries.map((e) => ({
      seq: e.seq ?? 0,
      method: e.op === 'create' ? 'POST' : e.op === 'update' ? 'PATCH' : 'DELETE',
      path: `/${e.collection}/${e.id ?? ''}`,
      body: e.data,
      queuedAt: e.queuedAt,
      localId: e.localId,
      conflict: e.conflict,
    }))
  }

  async discard(seq: number): Promise<void> {
    const engine = await this.ensure()
    await engine.discard(seq)
    this._cacheVersion++
  }

  async retry(seq: number): Promise<void> {
    const engine = await this.ensure()
    await engine.retry(seq)
    this._cacheVersion++
  }

  async fetchServerVersion(
    path: string,
  ): Promise<Record<string, unknown> | null> {
    // Use the old approach: fetch directly from the API
    try {
      const res = await fetch(path, { credentials: 'include' })
      if (!res.ok) return null
      const data = await res.json()
      return data?.doc ?? data ?? null
    } catch {
      return null
    }
  }

  async forceApply(
    entry: OutboxEntry,
    mergedBody: unknown,
  ): Promise<{ status: string; message?: string }> {
    try {
      const res = await fetch(entry.path, {
        method: entry.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mergedBody),
        credentials: 'include',
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        return { status: 'conflict', message: data?.error || `HTTP ${res.status}` }
      }
      const engine = await this.ensure()
      await engine.discard(entry.seq)
      this._cacheVersion++
      return { status: 'pushed' }
    } catch (err) {
      return { status: 'conflict', message: err instanceof Error ? err.message : String(err) }
    }
  }

  async updateEntry(seq: number, newBody: unknown): Promise<void> {
    const engine = await this.ensure()
    await engine.updateEntry(seq, newBody as Record<string, unknown>)
  }

  // ── KV passthroughs ───────────────────────────────────────────

  async getKey(key: string): Promise<string | null> {
    const engine = await this.ensure()
    // Access the adapter directly for KV operations
    return this.adapter!.getKey(key)
  }

  async setKey(key: string, value: string): Promise<void> {
    await this.ensure()
    await this.adapter!.setKey(key, value)
  }

  async deleteKey(key: string): Promise<void> {
    await this.ensure()
    await this.adapter!.deleteKey(key)
  }

  // ── Report cache ──────────────────────────────────────────────

  async readReport(key: string): Promise<{ payload: unknown; syncedAt: number } | null> {
    const raw = await this.getKey(key)
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }

  async writeReport(key: string, payload: unknown): Promise<void> {
    await this.setKey(key, JSON.stringify({ payload, syncedAt: Date.now() }))
  }

  markReportsSynced(): void {
    // No-op — the new engine handles this differently
  }

  markReportsStale(): void {
    // No-op — the new engine handles this differently
  }

  // ── Pull / cache operations ───────────────────────────────────

  /**
   * Pull changes from the server via POST /api/sync.
   * Single request: sends pending ops + fetches all changes since lastSyncAt.
   * Applies changes to IndexedDB and bumps cacheVersion.
   */
  async syncAll(): Promise<void> {
    const engine = await this.ensure()
    await engine.syncAll()
    this._cacheVersion++
  }

  /** Drop all cached reads + the pull cursor (server data generation changed). */
  async clearLocalData(): Promise<void> {
    const engine = await this.ensure()
    await engine.clearLocalData()
    this._cacheVersion++
  }

  /**
   * Pull only: single POST /api/sync with no outgoing ops.
   * Returns the number of changed documents.
   */
  async pull(tenant?: string): Promise<number> {
    // Company-scoped endpoint: without an active company the server rejects
    // the request, so there is nothing to pull.
    const companyHeaders = this.companyHeaders()
    if (!companyHeaders['x-active-company-id']) return 0
    // BackgroundSync calls pull() on mount and every 5 minutes expecting a
    // push+pull. When the outbox has entries, delegate to the engine so
    // queued writes are not stranded until the 60s periodic sync.
    try {
      const engine = await this.ensure()
      const pending = await this.adapter!.pendingCount().catch(() => 0)
      if (pending > 0) {
        const result = await engine.syncAll()
        return result?.changes?.length ?? 0
      }
    } catch {
      // fall through to the lightweight pull below
    }
    try {
      const lastSyncAt = await this.getKey('lastSyncAt')
      const body: Record<string, unknown> = {
        lastSyncAt: lastSyncAt || undefined,
        operations: [],
      }
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...companyHeaders },
        credentials: 'include',
        body: JSON.stringify(body),
      })
      if (!res.ok) return 0
      const data = await res.json()
      // Apply server changes to local cache
      const changes = data.changes || []
      for (const change of changes) {
        if (change.data?.id) {
          const col = change.collection
          await this.adapter!.upsert(col, change.data)
          // Mark collection as pulled — store a timestamp so cache-first
          // reads can revalidate freshness (stale-while-revalidate).
          await this.setKey(`pulled:${col}`, String(Date.now()))
        }
      }
      // Update sync cursor
      if (data.serverTime) {
        await this.setKey('lastSyncAt', data.serverTime)
      }
      if (changes.length > 0) this._cacheVersion++
      return changes.length
    } catch {
      return 0
    }
  }

  async readCollection(
    slug: string,
    tenant?: string,
    maxAgeMs: number = PULL_STALE_MS,
  ): Promise<{ docs: Record<string, unknown>[]; totalDocs: number } | null> {
    const pulled = await this.getKey(`pulled:${tenant ? `${tenant}:` : ''}${slug}`)
    if (!pulled) return null
    const pulledAt = Number(pulled)
    // Legacy '1' markers and anything older than the TTL are stale — force a
    // server re-fetch so cache-first pages don't show pre-cleanup rows.
    if (Number.isFinite(pulledAt) && Date.now() - pulledAt > maxAgeMs) return null
    const docs = await this.adapter!.list(tenant ? `${tenant}:${slug}` : slug)
    return { docs, totalDocs: docs.length }
  }

  async readDoc(slug: string, id: string): Promise<Record<string, unknown> | null> {
    return this.adapter!.get(slug, id)
  }

  /**
   * Remove a single row from the collection cache under both the plain and
   * the tenant-scoped key. Used after an outboxed DELETE so cache-first list
   * pages reflect the deletion without a full invalidation (which would
   * blank the list until the next server pull).
   */
  async removeDoc(slug: string, id: string, tenant?: string): Promise<void> {
    await this.ensure()
    const keys = new Set([slug, tenant ? `${tenant}:${slug}` : slug])
    for (const key of keys) {
      await this.adapter!.remove(key, id)
    }
    this._cacheVersion++
  }

  /** Resolve a `local-*` placeholder to its server id once the flush mapped it. */
  async resolveLocalId(localId: string): Promise<number | null> {
    await this.ensure()
    return this.adapter!.getServerId(localId)
  }

  async invalidate(collection: string, tenant?: string): Promise<void> {
    await this.adapter!.clearCollection(tenant ? `${tenant}:${collection}` : collection)
    await this.deleteKey(`cursor:${tenant ? `${tenant}:` : ''}${collection}`)
    await this.deleteKey(`pulled:${tenant ? `${tenant}:` : ''}${collection}`)
  }

  async warmCache(
    collection: string,
    docs: Record<string, unknown>[],
    tenant?: string,
  ): Promise<void> {
    const key = tenant ? `${tenant}:${collection}` : collection
    // Store a timestamp so cache-first reads can revalidate freshness.
    await this.setKey(`pulled:${key}`, String(Date.now()))
    for (const doc of docs) {
      await this.adapter!.upsert(key, doc)
    }
    this._cacheVersion++
  }

  async warmReports(): Promise<void> {
    // No-op — reports are fetched on demand
  }
}

/** React hook reflecting the engine's sync state. */
export function useSyncState(): OldSyncState {
  const e = getEngine()
  const [state, setState] = useState<OldSyncState>(() => e.getState())

  useEffect(() => {
    void e.init()
    // Only trigger re-render when user-visible sync state values actually change.
    // cacheVersion is an internal cache-invalidation counter (bumped on every write)
    // and should NOT cause UI re-renders. We preserve the old cacheVersion even when
    // other fields change, to prevent downstream effects (e.g. FiscalYearProvider)
    // from reacting to cacheVersion changes.
    return e.subscribe((next) => {
      setState((prev) => {
        if (
          prev.online !== next.online ||
          prev.pending !== next.pending ||
          prev.conflicts !== next.conflicts ||
          prev.lastSyncAt !== next.lastSyncAt ||
          prev.reportsStale !== next.reportsStale ||
          prev.lastReportSyncAt !== next.lastReportSyncAt ||
          prev.syncingCount !== next.syncingCount ||
          prev.nextSyncAt !== next.nextSyncAt
        ) {
          // Merge next with prev.cacheVersion to keep cacheVersion stable
          return { ...next, cacheVersion: prev.cacheVersion }
        }
        return prev
      })
    })
  }, [e])

  return state
}
