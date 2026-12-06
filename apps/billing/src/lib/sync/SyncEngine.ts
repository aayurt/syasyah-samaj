import type { StorageAdapter, SyncOperation } from './StorageAdapter'
import { partitionStrandedDataOps } from '../offline/syncEngine'

/**
 * SyncResult: the response from POST /api/sync
 */
export interface SyncResult {
  serverTime: string
  applied: Array<{
    index: number
    localId?: string
    serverId?: number
    status: string
  }>
  conflicts: Array<{
    index: number
    reason: string
  }>
  changes: Array<{
    op: string
    collection: string
    data: Record<string, unknown>
  }>
}

/**
 * SyncState: current state of the sync engine for UI display
 */
export interface SyncState {
  online: boolean
  pending: number
  conflicts: number
  lastSyncAt: string | null
  syncing: boolean
  /** Epoch ms of the next scheduled automatic sync (debounced flush or
   *  periodic sync), or null when none is scheduled (e.g. offline). */
  nextSyncAt: number | null
}

/**
 * SyncEngine: shared sync logic for both Web (IndexedDB) and Tauri (SQLite).
 * Only the StorageAdapter differs between platforms.
 */
export class SyncEngine {
  private online = true
  private syncing = false
  private lastSyncAt: string | null = null
  private nextSyncAt: number | null = null
  private listeners = new Set<(state: SyncState) => void>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private syncTimer: ReturnType<typeof setInterval> | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private backoffTimer: ReturnType<typeof setTimeout> | null = null
  private backoffIndex = 0
  private consecutiveFailures = 0

  private static readonly PERIODIC_SYNC_MS = 60_000

  /**
   * Exponential backoff schedule for flaky mobile data (15s → 30s → 60s).
   * After a failed flush, the next attempt is scheduled at this interval
   * instead of waiting for the 60s periodic sync, so recovery is quick on
   * brief drops but never hammers the network. A success resets the counter.
   */
  private static readonly BACKOFF_MS = [15_000, 30_000, 60_000]

  /** Maps a plain collection name (from server) to the local cache key.
   *  Defaults to identity (plain name). The wrapper overrides this to
   *  add tenant-scoping, e.g. `documents` → `C00:documents`. */
  private _cacheKey: (collection: string) => string = (c) => c

  constructor(
    private storage: StorageAdapter,
    private apiBase: string = '',
    cacheKey?: (collection: string) => string,
    /** Fired after a flush changed cached rows (ids mapped / server changes
     *  applied / custom actions succeeded) — lets the wrapper bump its cache
     *  version so cache-first pages re-read instead of holding stale ids. */
    private onCacheChanged?: () => void,
    /** Company context headers (`x-active-company-id`, …). The server rejects
     *  sync requests without an active company, so flushing is skipped until
     *  one is selected. */
    private getCompanyHeaders: () => Record<string, string> = () => ({}),
  ) {
    if (cacheKey) this._cacheKey = cacheKey
  }

  // ── Lifecycle ─────────────────────────────────────────────────

  async init(): Promise<void> {
    await this.storage.ready()
    this.lastSyncAt = await this.storage.getKey('lastSyncAt')
    this.startHeartbeat()
    this.startPeriodicSync()
    // Returning to the tab is a strong signal the user wants fresh data:
    // flush queued writes and pull server changes (guarded by `syncing`).
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.online) {
          void this.syncAll().catch(() => {
            // offline — entries stay queued, heartbeat will retry
          })
        }
      })
    }
    // A page reload kills the debounced flush timer of the previous session,
    // so any writes queued before the navigation would strand in the outbox
    // until the 60s periodic sync. Re-queue them on startup (storage is
    // shared across reloads via IndexedDB/SQLite).
    try {
      const queued = await this.storage.pendingCount()
      if (queued > 0) this.scheduleFlush(250)
    } catch {
      // storage unavailable — periodic sync will retry
    }
    this.emit()
  }

  destroy(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.syncTimer) clearInterval(this.syncTimer)
    if (this.backoffTimer) clearTimeout(this.backoffTimer)
  }

  // ── State ─────────────────────────────────────────────────────

  getState(): SyncState {
    return {
      online: this.online,
      pending: this.pendingHint,
      conflicts: this.conflictsHint,
      lastSyncAt: this.lastSyncAt,
      syncing: this.syncing,
      nextSyncAt: this.nextSyncAt,
    }
  }

  private pendingHint = 0
  private conflictsHint = 0

  private async refreshCounts(): Promise<void> {
    try {
      const all = await this.storage.getAll()
      this.pendingHint = all.filter((e) => !e.conflict).length
      this.conflictsHint = all.filter((e) => e.conflict).length
      this.emit()
    } catch {
      // storage unavailable — keep previous hints
    }
  }

  subscribe(fn: (state: SyncState) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    const state = this.getState()
    for (const fn of this.listeners) {
      try {
        fn(state)
      } catch {
        // throwing listener must not break others
      }
    }
  }

  setOnline(online: boolean) {
    if (this.online === online) return
    this.online = online
    if (!online) this.nextSyncAt = null
    this.emit()
    // Coming back online — push anything that queued while we were away.
    if (online) this.scheduleFlush(500)
  }

  /**
   * Debounced auto-flush: shortly after any write, push the outbox to the
   * server when we're online. Keeps the offline-first UX (writes resolve
   * instantly from the local cache) while making the server sync nearly
   * immediate in the normal online case — instead of waiting for the
   * periodic sync. Offline callers are ignored: entries stay queued and
   * the online transition (or manual resync) flushes them later.
   */
  scheduleFlush(delayMs = 1500) {
    if (!this.online) return
    // A user- or write-triggered flush supersedes any pending backoff retry.
    if (this.backoffTimer) {
      clearTimeout(this.backoffTimer)
      this.backoffTimer = null
    }
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.nextSyncAt = Date.now() + delayMs
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      if (!this.syncing) void this.syncAll().catch(() => { /* stay queued */ })
    }, delayMs)
  }

  // ── Heartbeat (online detection) ──────────────────────────────

  private startHeartbeat() {
    if (this.heartbeatTimer) return
    this.heartbeatTimer = setInterval(() => {
      void this.heartbeat()
    }, 30_000)

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.setOnline(true))
      window.addEventListener('offline', () => {
        this.consecutiveFailures++
        if (this.consecutiveFailures >= 2) this.setOnline(false)
      })
    }
  }

  private async heartbeat() {
    try {
      const res = await fetch(`${this.apiBase}/api/globals/billing-settings?depth=0&limit=1`, {
        credentials: 'include',
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        this.consecutiveFailures = 0
        if (!this.online) this.setOnline(true)
      } else {
        this.consecutiveFailures++
        if (this.consecutiveFailures >= 2) this.setOnline(false)
      }
    } catch {
      this.consecutiveFailures++
      if (this.consecutiveFailures >= 2) this.setOnline(false)
    }
  }

  // ── Periodic sync ─────────────────────────────────────────────

  private startPeriodicSync() {
    if (this.syncTimer) return
    this.nextSyncAt = Date.now() + SyncEngine.PERIODIC_SYNC_MS
    this.syncTimer = setInterval(() => {
      if (this.online && !this.syncing) {
        void this.syncAll()
      }
    }, SyncEngine.PERIODIC_SYNC_MS)
  }

  // ── Queue operations ──────────────────────────────────────────

  newLocalId(): string {
    const rnd =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10)
    return `local-${rnd}`
  }

  /**
   * Queue a write for later sync. Returns a local ID for creates.
   */
  async queue(
    op: Omit<SyncOperation, 'queuedAt'>,
  ): Promise<{ localId?: string }> {
    const entry: SyncOperation = {
      ...op,
      queuedAt: new Date().toISOString(),
    }

    // Assign local ID for creates
    if (op.op === 'create' && !op.localId) {
      entry.localId = this.newLocalId()
    }

    await this.storage.enqueue(entry)
    await this.refreshCounts()

    // Online: sync to the server within seconds, not at the next periodic
    // sync. Debounced so a burst of writes results in one round-trip.
    this.scheduleFlush()
    return { localId: entry.localId }
  }

  /**
   * Queue an offline write with optimistic cache update.
   * The UI sees the change immediately while offline.
   */
  async offlineWrite(
    method: string,
    collection: string,
    id: number | string | undefined,
    body: Record<string, unknown>,
  ): Promise<{ id?: string | number; queued: boolean }> {
    const op = method === 'DELETE' ? 'delete' : id ? 'update' : 'create'

    const entry: SyncOperation = {
      op: op as 'create' | 'update' | 'delete',
      collection,
      id,
      data: body,
      queuedAt: new Date().toISOString(),
    }

    if (op === 'create') {
      entry.localId = this.newLocalId()
    }

    await this.storage.enqueue(entry)

    // Optimistic cache update
    if (op === 'create' && entry.localId) {
      await this.storage.upsert(collection, {
        ...body,
        id: entry.localId,
        _pendingSync: true,
      })
    } else if (op === 'update' && id) {
      const existing = await this.storage.get(collection, id)
      if (existing) {
        await this.storage.upsert(collection, {
          ...existing,
          ...body,
          _pendingSync: true,
        })
      }
    } else if (op === 'delete' && id) {
      await this.storage.remove(collection, id)
    }

    await this.refreshCounts()
    // Online: sync to the server within seconds (see scheduleFlush).
    this.scheduleFlush()
    return { id: entry.localId, queued: true }
  }

  // ── Sync (push + pull) ────────────────────────────────────────

  /**
   * Flush all pending operations to the server and pull changes.
   * Single HTTP round-trip for batch operations.
   */
  async syncAll(): Promise<SyncResult | null> {
    if (this.syncing) return null
    this.syncing = true
    this.nextSyncAt = null
    this.emit()

    let backoffScheduled = false
    try {
      const result = await this.flush()
      // Success: reset backoff so the next failure retries fast again.
      this.backoffIndex = 0
      return result
    } catch {
      // A failed flush (HTTP error, aborted request) schedules a backoff
      // retry so flaky connections recover quickly without hammering the
      // server. Queued entries stay in the outbox.
      this.scheduleBackoffRetry()
      backoffScheduled = this.nextSyncAt != null
      return null
    } finally {
      this.syncing = false
      // Healthy cadence: the next automatic sync runs at the periodic
      // interval — unless a backoff retry was just scheduled (it owns the
      // next attempt and its countdown).
      if (!backoffScheduled) {
        this.nextSyncAt = this.online ? Date.now() + SyncEngine.PERIODIC_SYNC_MS : null
      }
      this.emit()
    }
  }

  /**
   * Schedule the next retry with exponential backoff (15s → 30s → 60s).
   * Skipped while offline — reconnect / the heartbeat handles recovery and
   * the backoff index keeps growing only for online-but-failing flushes.
   */
  private scheduleBackoffRetry(): void {
    if (!this.online) return
    if (this.backoffTimer) clearTimeout(this.backoffTimer)
    const delay = SyncEngine.BACKOFF_MS[
      Math.min(this.backoffIndex, SyncEngine.BACKOFF_MS.length - 1)
    ]
    this.backoffIndex++
    this.nextSyncAt = Date.now() + delay
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = null
      if (!this.syncing && this.online && (this.pendingHint > 0 || this.conflictsHint > 0)) {
        void this.syncAll().catch(() => { /* stay queued */ })
      }
    }, delay)
  }

  /**
   * Push all pending operations to the server. Standard CRUD ops are
   * batched via POST /api/sync. Custom endpoints (/:id/post, /:id/void, etc.)
   * are sent as individual fetches since they have server-side business logic.
   *
   * Multi-tab safe: the Web Locks API ensures only one tab replays the
   * shared IndexedDB outbox at a time — without this, two tabs could push
   * the same entry twice (double-posted vouchers).
   */
  private async flush(): Promise<SyncResult> {
    // Sync is company-scoped: the server rejects requests without an active
    // company. Stay queued (without backoff) until a company is selected.
    if (!this.getCompanyHeaders()['x-active-company-id']) {
      return { serverTime: new Date().toISOString(), applied: [], conflicts: [], changes: [] }
    }
    // Web Locks only exist in browsers (tab-level dedupe); outside a browser
    // (Node/Tauri headless, tests) flush directly — same behavior as before.
    const locks =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & {
            locks?: {
              request: (name: string, cb: () => Promise<SyncResult>) => Promise<SyncResult>
            }
          }).locks
        : undefined
    if (!locks) return this.doFlush()
    return locks.request('syasya-outbox-flush', () => this.doFlush())
  }

  private async doFlush(): Promise<SyncResult> {
    const queued = await this.storage.getPending()

    // Data-ops actions are server-synchronous and never valid outbox rows.
    // Older builds queued them as bogus CRUD creates for a 'data-ops'
    // collection that batch sync silently ignores, leaving them stranded
    // forever. Purge any such entry before processing so it cannot block the
    // queue or replay an unexpected seed later.
    const { stale: staleDataOps, pending } = partitionStrandedDataOps(queued)
    for (const entry of staleDataOps) {
      if (entry.seq !== undefined) await this.storage.removePending(entry.seq)
    }

    // Split: standard CRUD vs custom endpoints
    // Standard CRUD: creates (op=create, no id), updates (op=update, has id), deletes (op=delete, has id)
    // Custom endpoints: create ops WITH an id AND _action in data (e.g. /documents/:id/post)
    const crudOps: typeof pending = []
    const customOps: typeof pending = []
    for (const p of pending) {
      const isCustomCreate = p.op === 'create' && p.id && p.data?._action
      if (isCustomCreate) {
        customOps.push(p)
      } else {
        crudOps.push(p)
      }
    }

    // A delete queued for a row that is itself still queued as an unflushed
    // create (offline fast-create-then-delete) can never resolve — drop the
    // create+delete pair and clear the optimistic cache row so the row just
    // never existed. (Custom ops that reference the local id, e.g. a queued
    // post, are left alone: they conflict with a resolvable reason the user
    // can discard.)
    const skipped = new Set<number>()
    const localCreates = new Map<string, number>()
    for (const p of crudOps) {
      if (p.op === 'create' && p.localId?.startsWith('local-')) {
        localCreates.set(p.localId, p.seq!)
      }
    }
    for (const p of crudOps) {
      if (p.op === 'delete' && typeof p.id === 'string' && p.id.startsWith('local-')) {
        const createSeq = localCreates.get(p.id)
        if (createSeq != null) {
          await this.storage.removePending(createSeq)
          skipped.add(createSeq)
          if (p.seq !== undefined) {
            await this.storage.removePending(p.seq)
            skipped.add(p.seq)
          }
          for (const key of new Set([p.collection, this._cacheKey(p.collection)])) {
            await this.storage.remove(key, p.id as string)
          }
          this.onCacheChanged?.()
        }
      }
    }

    // Deletes/updates still carrying a `local-*` id: the row may already be
    // on the server (a flush mapped it after the page captured the id), so
    // resolve via the id map before batching. If it was never flushed, the
    // op has nothing to act on — drop it (pair-cancel above removed the
    // create sibling; the row never existed).
    const resolved: typeof pending = []
    for (const p of crudOps) {
      if (skipped.has(p.seq!)) continue
      if (
        (p.op === 'delete' || p.op === 'update') &&
        typeof p.id === 'string' &&
        p.id.startsWith('local-')
      ) {
        const mapped = await this.storage.getServerId(p.id)
        if (mapped != null) resolved.push({ ...p, id: mapped })
        if (p.seq !== undefined) await this.storage.removePending(p.seq)
        continue
      }
      resolved.push(p)
    }
    crudOps.length = 0
    crudOps.push(...resolved)

    // 1. Batch standard CRUD via sync endpoint
    const body = {
      lastSyncAt: this.lastSyncAt,
      operations: crudOps.map((p) => ({
        op: p.op,
        collection: p.collection,
        id: p.id,
        localId: p.localId,
        data: p.data,
      })),
    }

    let res: Response
    try {
      res = await fetch(`${this.apiBase}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.getCompanyHeaders() },
        credentials: 'include',
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (err) {
      if (err instanceof TypeError) {
        this.setOnline(false)
        return {
          serverTime: new Date().toISOString(),
          applied: [],
          conflicts: [],
          changes: [],
        }
      }
      throw err
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data?.error || `Sync failed: HTTP ${res.status}`)
    }

    const result: SyncResult = await res.json()

    // ── Process applied CRUD operations ─────────────────────────

    for (const applied of result.applied) {
      const entry = crudOps[applied.index]
      if (!entry) continue

      // Map local ID → server ID for creates
      if (applied.localId && applied.serverId) {
        await this.storage.mapLocalToServer(applied.localId, applied.serverId)

        // Replace the `local-*` row with the server-id row in every cache
        // key that holds it. The optimistic create is stored under the plain
        // collection AND (when a tenant is set) the tenant-scoped read key
        // that api() serves cache-first lists from — both must be updated or
        // re-reads keep showing the stale local id.
        for (const key of new Set([entry.collection, this._cacheKey(entry.collection)])) {
          const localDoc = await this.storage.get(key, applied.localId)
          if (!localDoc) continue
          await this.storage.remove(key, applied.localId)
          await this.storage.upsert(key, {
            ...localDoc,
            id: applied.serverId,
            _pendingSync: false,
          })
        }
      }

      // Remove from outbox
      if (entry.seq !== undefined) {
        await this.storage.removePending(entry.seq)
      }
    }

    // ── Process conflicts ────────────────────────────────────────

    for (const conflict of result.conflicts) {
      const entry = crudOps[conflict.index]
      if (!entry || entry.seq === undefined) continue

      await this.storage.markConflict(entry.seq, conflict.reason)
    }

    // ── Flush custom endpoints (/:id/post, /:id/void, etc.) ────
    // These have server-side business logic and can't be batched.
    let customApplied = false
    for (const entry of customOps) {
      try {
        // The collection field stores the full path for custom endpoints,
        // e.g., 'documents/local-0170b4e3/post'. Parse it and replace
        // the local ID with the mapped server ID.
        // Custom ops now store collection as the collection name,
        // id as the raw local/server ID, and action in data._action.
        // Legacy format: collection = 'documents/local-xxx/post' (fallback).
        let collName: string
        let rawId: string | undefined
        let action: string | undefined
        if (entry.id != null && entry.data?._action) {
          // New format: collection, id, _action are separate
          collName = entry.collection
          rawId = String(entry.id)
          action = String(entry.data._action)
        } else {
          // Legacy format: collection = 'collection/id/action'
          const collParts = entry.collection.split('/')
          collName = collParts[0]
          rawId = collParts[1]
          action = collParts[2]
        }

        if (!rawId || rawId === 'undefined') {
          if (entry.seq != null) {
            await this.storage.markConflict(entry.seq, 'Cannot resolve document ID')
          }
          continue
        }

        // Resolve local ID → server ID
        let resolvedId: string | number = rawId
        if (rawId.startsWith('local-')) {
          const mapped = await this.storage.getServerId(rawId)
          if (mapped != null) resolvedId = mapped
        }

        const path = `/${collName}/${resolvedId}${action ? `/${action}` : ''}`
        // Strip _action from the body sent to the server
        const { _action: _, ...bodyData } = (entry.data || {}) as Record<string, unknown>
        const fetchRes = await fetch(`${this.apiBase}/api${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(bodyData),
          signal: AbortSignal.timeout(15_000),
        })
        if (fetchRes.ok) {
          customApplied = true
          // Optimistic-post promotion: the server's response doc carries the
          // official voucher number + status — write it into every cache key
          // holding the row so the UI flips from the blue "Queued for
          // Posting" badge / #LOCAL-xxx placeholder to "✓ Posted" with the
          // real number as soon as the flush lands.
          const resDoc = (await fetchRes.json().catch(() => null)) as
            | { doc?: Record<string, unknown> }
            | Record<string, unknown>
            | null
          const posted = (resDoc && 'doc' in resDoc ? resDoc.doc : resDoc) as
            | Record<string, unknown>
            | null
          if (posted && posted.id != null) {
            for (const key of new Set([collName, this._cacheKey(collName)])) {
              const existing = await this.storage.get(key, String(resolvedId))
              if (existing) {
                await this.storage.upsert(key, {
                  ...existing,
                  ...posted,
                  id: posted.id,
                })
              }
            }
          }
          // Remove from outbox on success
          if (entry.seq != null) {
            await this.storage.removePending(entry.seq)
          }
        } else {
          const errData = await fetchRes.json().catch(() => ({}))
          if (entry.seq != null) {
            await this.storage.markConflict(entry.seq, errData?.error || `HTTP ${fetchRes.status}`)
          }
        }
      } catch {
        // Network error — keep in outbox for retry
      }
    }

    // ── Apply server changes to local cache ─────────────────────

    for (const change of result.changes) {
      if (change.data?.id) {
        // Mirror the create-remap above: write the authoritative server doc
        // under the plain collection AND the tenant-scoped read key so both
        // cache-first readers converge on the server version.
        for (const key of new Set([change.collection, this._cacheKey(change.collection)])) {
          await this.storage.upsert(key, change.data)
        }
      }
    }

    // ── Update sync cursor ──────────────────────────────────────

    this.lastSyncAt = result.serverTime
    await this.storage.setKey('lastSyncAt', result.serverTime)

    await this.refreshCounts()

    // Tell the wrapper that cached rows changed (local ids mapped to server
    // ids, server changes applied, or a custom action succeeded) so pages
    // keyed on cacheVersion re-read and drop stale `local-*` ids.
    if (
      result.applied.length > 0 ||
      result.changes.length > 0 ||
      customApplied
    ) {
      this.onCacheChanged?.()
    }

    return result
  }

  // ── Conflict management ───────────────────────────────────────

  /** Remove a conflicted entry from the outbox */
  async discard(seq: number): Promise<void> {
    await this.storage.removePending(seq)
    await this.refreshCounts()
  }

  /** Clear conflict flag so the entry retries on next flush */
  async retry(seq: number): Promise<void> {
    await this.storage.unmarkConflict(seq)
    await this.refreshCounts()
  }

  /** Get all conflicted entries */
  async getConflicts(): Promise<SyncOperation[]> {
    const all = await this.storage.getAll()
    return all.filter((e) => e.conflict)
  }

  /** Get a single entry by seq */
  async getEntry(seq: number): Promise<SyncOperation | null> {
    return this.storage.getEntry(seq)
  }

  /** Replace an entry's body (for merge edits) and clear conflict */
  async updateEntry(seq: number, newBody: Record<string, unknown>): Promise<void> {
    const entry = await this.storage.getEntry(seq)
    if (!entry) return
    await this.storage.removePending(seq)
    const { conflict: _, ...rest } = entry
    await this.storage.enqueue({ ...rest, data: newBody })
    await this.refreshCounts()
  }

  // ── Cache reads ───────────────────────────────────────────────

  /** Read a full collection from local cache */
  async readCollection(slug: string): Promise<Record<string, unknown>[] | null> {
    const pulled = await this.storage.getKey(`pulled:${slug}`)
    if (!pulled) return null
    return this.storage.list(slug)
  }

  /**
   * Resolve a local placeholder id to its server id once the background flush
   * has mapped it (returns null when the write is still queued or failed).
   * Immediate writes (admin deletes, custom endpoints) must call this first —
   * the React state may still hold the `local-*` id the outbox returned.
   */
  async resolveLocalId(localId: string): Promise<number | null> {
    if (!localId.startsWith('local-')) return null
    return this.storage.getServerId(localId)
  }

  /** Read a single document from local cache */
  async readDoc(slug: string, id: number | string): Promise<Record<string, unknown> | null> {
    return this.storage.get(slug, id)
  }

  /** Mark a collection as pulled (cache is populated) */
  async markPulled(slug: string): Promise<void> {
    await this.storage.setKey(`pulled:${slug}`, '1')
  }

  /**
   * Drop every cached read, the `pulled:` freshness markers, the pull cursor
   * and the local→server id map.
   *
   * Used when the server announces (via `billing-settings.dataEpoch`) that its
   * data changed out-of-band — a reset or seed from another device. Cached
   * lists would otherwise keep serving rows the server has already deleted,
   * and a `lastSyncAt` cursor from before the wipe would hide the deletions
   * from the next pull. The outbox is intentionally kept: queued writes are
   * user data, and they surface as conflicts if their rows are gone.
   */
  async clearLocalData(): Promise<void> {
    await this.storage.clearCache()
    await this.storage.deleteKeysWithPrefix('pulled:')
    await this.storage.deleteKey('lastSyncAt')
    await this.storage.setIdMap({})
    this.lastSyncAt = null
    this.onCacheChanged?.()
  }

  /** Invalidate a collection's cache so next read hits the server */
  async invalidate(slug: string): Promise<void> {
    await this.storage.clearCollection(slug)
    await this.storage.deleteKey(`pulled:${slug}`)
    await this.storage.deleteKey(`cursor:${slug}`)
  }
}
