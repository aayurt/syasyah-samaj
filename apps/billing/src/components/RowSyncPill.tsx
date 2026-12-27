import { useEffect, useState } from 'react'
import { CloudOff, Info, TriangleAlert } from 'lucide-react'
import { getEngine, useSyncState } from '../lib/api'
import { useT } from '../lib/i18n'
import type { SyncOperation } from '../lib/sync/StorageAdapter'

/**
 * Per-row sync status derived from the outbox (write queue).
 *
 * - `pending`  — the change is saved on this device and waits to sync.
 * - `conflict` — the server rejected the change; it needs review.
 */
export type RowSyncState = 'pending' | 'conflict'

type EngineWithOutbox = {
  getOutboxEntries?: () => Promise<SyncOperation[]>
}

/**
 * Returns a lookup `(rowId) => state | null` for one collection. Re-reads the
 * outbox whenever the pending/conflict counts or the last sync change, so the
 * badges clear as soon as the row reaches the server.
 */
export function useRowSyncStates(
  collection: string,
): (id: unknown) => RowSyncState | null {
  const syncState = useSyncState() as
    | Partial<ReturnType<typeof useSyncState>>
    | undefined
  const pending = syncState?.pending ?? 0
  const conflicts = syncState?.conflicts ?? 0
  const lastSyncAt = syncState?.lastSyncAt ?? null
  const [entries, setEntries] = useState<SyncOperation[]>([])

  useEffect(() => {
    let alive = true
    const engine =
      typeof getEngine === 'function'
        ? (getEngine() as unknown as EngineWithOutbox)
        : null
    if (!engine || typeof engine.getOutboxEntries !== 'function') return
    engine
      .getOutboxEntries()
      .then((all) => {
        if (alive) setEntries(all)
      })
      .catch(() => {
        // Outbox unavailable — show no badges.
      })
    return () => {
      alive = false
    }
  }, [collection, pending, conflicts, lastSyncAt])

  return (id: unknown): RowSyncState | null => {
    if (id == null || id === '') return null
    const key = String(id)
    let found: RowSyncState | null = null
    for (const entry of entries) {
      if (entry.collection !== collection) continue
      const matchesLocal = entry.localId != null && String(entry.localId) === key
      const matchesId = entry.id != null && String(entry.id) === key
      if (!matchesLocal && !matchesId) continue
      if (entry.conflict) return 'conflict'
      found = 'pending'
    }
    return found
  }
}

/**
 * Small inline pill shown next to a record name:
 * amber cloud-off "Not synced" while queued, orange "Needs review" when the
 * server rejected the change. Renders nothing when the row is in sync.
 */
export function RowSyncPill({
  state,
  className = '',
  collection,
  rowId,
}: {
  state: RowSyncState | null
  className?: string
  collection?: string
  rowId?: unknown
}) {
  const t = useT()
  if (!state) return null

  if (state === 'conflict') {
    return (
      <span
        title={t(
          'sync.rowConflictHint',
          'The server could not accept this change. Open the sync menu to review it.',
        )}
        className={`inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[10px] font-medium text-orange-700 ${className}`}
      >
        <TriangleAlert size={10} />
        {t('sync.rowConflict', 'Needs review')}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            if (collection != null && rowId != null) {
              window.dispatchEvent(
                new CustomEvent('afno:open-conflict-help', {
                  detail: { collection, rowId },
                }),
              )
            } else {
              window.dispatchEvent(new CustomEvent('afno:open-conflicts'))
            }
          }}
          title={t(
            'sync.rowConflictInfo',
            'Open Needs review to see how to fix this change.',
          )}
          className="ml-0.5 inline-flex items-center rounded-full text-orange-700 hover:bg-orange-100"
          aria-label={t('sync.rowConflictInfo', 'Open Needs review to see how to fix this change.')}
        >
          <Info size={9} />
        </button>
      </span>
    )
  }

  return (
    <span
      title={t(
        'sync.rowPendingHint',
        'Saved on this device. It will sync to the server automatically.',
      )}
      className={`inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 ${className}`}
    >
      <CloudOff size={10} />
      {t('sync.rowPending', 'Not synced')}
    </span>
  )
}

export default RowSyncPill
