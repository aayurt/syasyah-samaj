import { useEffect } from 'react'
import { api, clearGlobalsCache, getEngine } from './api'

/**
 * Data Management helpers — cleanup + demo seeding.
 *
 * The DataOps endpoints on the server are atomic and destructive by nature,
 * so every call here uses `immediate: true` (bypasses the offline outbox —
 * queueing a partial replay of a wipe would be wrong) and, on success,
 * invalidates the cached transaction collections so the cache-first UI shows
 * the post-operation state on the next render.
 */

/** Transaction-level collections the cleanup wipes (masters are kept). */
export const DATA_COLLECTIONS = [
  'documents',
  'journal-entries',
  'stock-movements',
  'bank-statements',
  'expense-claims',
  'recurring-schedules',
  'opening-balances',
  'fixed-assets',
] as const

/** Collections the demo seeder may create (chart + masters + vouchers). */
export const SEED_COLLECTIONS = [
  'account-groups',
  'gl-accounts',
  'parties',
  'items',
  'tax-types',
  'documents',
] as const

/** Selective-seed keys the server accepts for POST /data-ops/seed-demo. */
export type SeedKey =
  | 'accountGroups'
  | 'accounts'
  | 'taxTypes'
  | 'parties'
  | 'items'
  | 'members'
  | 'fiscalYears'
  | 'vouchers'

export const SEED_KEYS: { key: SeedKey; label: string; blurb: string }[] = [
  { key: 'accountGroups', label: 'Account types & groups', blurb: 'Asset, liability, equity, income, expense — the parent structure accounts belong to.' },
  { key: 'accounts', label: 'Chart of accounts & groups', blurb: 'Starter chart — 6 groups, 18 accounts, and the default-account mappings.' },
  { key: 'taxTypes', label: 'Tax types', blurb: 'VAT @ 13% plus its sales/purchase ledger wiring.' },
  { key: 'parties', label: 'Parties', blurb: 'A few sample customers and vendors (still editable).' },
  { key: 'items', label: 'Items', blurb: 'Sample stock items with rates (still editable).' },
  { key: 'members', label: 'Members & membership types', blurb: 'General / Permanent / Lifetime types plus sample members.' },
  { key: 'fiscalYears', label: 'Fiscal years', blurb: 'A default working year (2083-84) when none exists yet.' },
]

/** Every business collection a full reset deletes — transaction rows first,
 * then masters — so foreign-key constraints never leave orphans. Kept:
 * users, tenants/ilakas, members, tax types, settings, audit log. */
export const RESET_COLLECTIONS = [
  'journal-entries',
  'documents',
  'stock-movements',
  'bank-statements',
  'expense-claims',
  'recurring-schedules',
  'opening-balances',
  'fixed-assets',
  'gl-accounts',
  'account-groups',
  'parties',
  'items',
  'fiscal-years',
] as const

const EPOCH_KEY = 'billing.dataEpoch'

/** Drop the local cache for the given collections (engine bumps cacheVersion too).
 *  Clears both the unscoped and the tenant-scoped read keys. */
export async function invalidateCollections(slugs: readonly string[], tenant?: string): Promise<void> {
  const engine = getEngine()
  for (const slug of slugs) {
    try {
      await engine.invalidate(slug)
      if (tenant) await engine.invalidate(slug, tenant)
    } catch {
      /* non-fatal */
    }
  }
}

export interface CleanupResult {
  ok: boolean
  tenant?: string
  counts?: Record<string, number>
  failures?: Record<string, number>
  sequencesReset?: number
  epoch?: number
  error?: string
}

/** Full tenant reset mirrors the cleanup shape: counts per collection,
 * failures, sequence resets, epoch bump. */
export type ResetResult = CleanupResult

/** Wipe one tenant's transaction-level data. Returns the deleted counts. */
export async function runCleanup(tenant: string): Promise<CleanupResult> {
  const res = await api<CleanupResult>('/data-ops/cleanup', {
    method: 'POST',
    immediate: true,
    body: { tenant },
  })
  if (res?.ok) {
    await invalidateCollections(DATA_COLLECTIONS, tenant)
    localStorage.setItem(EPOCH_KEY, String(res.epoch ?? 0))
  }
  return res
}

/** Full tenant reset: deletes transaction rows then masters. Users, tenants,
 * settings and the audit log are preserved. */
export async function runReset(tenant: string): Promise<ResetResult> {
  const res = await api<ResetResult>('/data-ops/reset', {
    method: 'POST',
    immediate: true,
    body: { tenant },
  })
  if (res?.ok) {
    await invalidateCollections([...RESET_COLLECTIONS, 'doc-sequences'], tenant)
    localStorage.setItem(EPOCH_KEY, String(res.epoch ?? 0))
  }
  return res
}

export interface SeedResult {
  ok: boolean
  tenant?: string
  groups?: number
  chart?: { groups: number; accounts: number }
  taxId?: number | null
  defaultsApplied?: string[]
  partyCount?: number
  draftCount?: number
  membershipTypes?: number
  membersCreated?: number
  seededYear?: number | null
  epoch?: number
  error?: string
}

/** Bootstrap demo/chart data for a tenant. chartOnly skips parties/items/vouchers. */
export async function runSeedDemo(tenant: string, chartOnly = false): Promise<SeedResult> {
  const res = await api<SeedResult>('/data-ops/seed-demo', {
    method: 'POST',
    immediate: true,
    body: { tenant, chartOnly },
  })
  if (res?.ok) {
    await invalidateCollections([...DATA_COLLECTIONS, ...SEED_COLLECTIONS], tenant)
    localStorage.setItem(EPOCH_KEY, String(res.epoch ?? 0))
  }
  return res
}

/** Selectively seed the chosen master collections for a tenant. */
export async function runSeedSelective(
  tenant: string,
  seeds: SeedKey[],
): Promise<SeedResult> {
  if (seeds.length === 0) {
    return { ok: false, error: 'Select at least one area to seed.' }
  }
  const res = await api<SeedResult>('/data-ops/seed-demo', {
    method: 'POST',
    immediate: true,
    body: { tenant, seeds },
  })
  if (res?.ok) {
    await invalidateCollections([...DATA_COLLECTIONS, ...SEED_COLLECTIONS, 'members', 'membership-types', 'fiscal-years'], tenant)
    localStorage.setItem(EPOCH_KEY, String(res.epoch ?? 0))
  }
  return res
}

const EPOCH_POLL_MS = 60_000

/** Guard against a second reload while one is already in flight. */
let reloadScheduled = false

/**
 * Cross-device / cross-session invalidation.
 *
 * `billing-settings.dataEpoch` identifies the server's current data
 * generation. In-app data operations (cleanup / reset / seed) and out-of-band
 * resets (`scripts/reset-local.ts`) move it forward.
 *
 * When a browser sees an epoch that differs from the one its caches were
 * built from — *any* difference, including a lower value, which is what a
 * TRUNCATE-based reset looks like — it drops the whole offline read cache,
 * the `lastSyncAt` pull cursor and the cached globals, then reloads. Without
 * this the cache-first lists keep rendering rows the server has already
 * deleted, and a pre-wipe cursor hides the deletions from the next pull.
 *
 * The epoch is read with a bare `fetch` (no-store) so none of the caches in
 * front of it — the globals localStorage cache, IndexedDB reads — can hide
 * the change. The outbox is deliberately left alone: queued writes are user
 * data and surface as conflicts if their rows are gone.
 */
export function useDataEpochWatcher(): void {
  useEffect(() => {
    let cancelled = false

    const check = async () => {
      try {
        const res = await fetch('/api/globals/billing-settings?depth=0', {
          credentials: 'include',
          cache: 'no-store',
        })
        if (!res.ok) return
        const body = (await res.json()) as { dataEpoch?: number | string | null }
        const rawEpoch = body?.dataEpoch
        if (rawEpoch === undefined || rawEpoch === null) return

        const server = String(rawEpoch)
        const local = localStorage.getItem(EPOCH_KEY)

        // First sighting: adopt the server generation — nothing to clear.
        if (local === null) {
          localStorage.setItem(EPOCH_KEY, server)
          return
        }
        if (local === server || cancelled || reloadScheduled) return

        // The data generation changed: this browser's cache belongs to a
        // different data set. Record the new epoch first so a reload can
        // never loop, then wipe local state and re-bootstrap from the server.
        reloadScheduled = true
        localStorage.setItem(EPOCH_KEY, server)
        clearGlobalsCache()
        try {
          await getEngine().clearLocalData()
        } catch {
          /* reload anyway — the server is the source of truth */
        }
        window.location.reload()
      } catch {
        /* offline or transient error — retry on the next tick */
      }
    }

    void check()
    const timer = setInterval(() => { void check() }, EPOCH_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
}