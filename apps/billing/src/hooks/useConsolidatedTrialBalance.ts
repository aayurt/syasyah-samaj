import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { ConsolidatedTrialBalanceResponse } from '../lib/types'

export interface ConsolidatedFilters {
  fiscalYear?: number | string | null
  from?: string
  to?: string
  branch?: number | string | null
  includeUnmapped?: boolean
  compare?: 'branches' | null
  tenant?: number | string | null
}

export interface ConsolidatedState {
  data: ConsolidatedTrialBalanceResponse | null
  loading: boolean
  error: string
  reload: () => void
}

/**
 * Data hook for the consolidated trial balance endpoint.
 * Pure data fetching — no accounting calculations.
 */
export function useConsolidatedTrialBalance(filters: ConsolidatedFilters): ConsolidatedState {
  const [data, setData] = useState<ConsolidatedTrialBalanceResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  // Monotonic request id: a slow response for an older filter set must never
  // overwrite the result of a newer one.
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = ++requestRef.current
    setLoading(true)
    setError('')
    try {
      const f = filtersRef.current
      const q: Record<string, string | number | undefined> = {}
      if (f.fiscalYear != null && f.fiscalYear !== '') q.fiscalYear = f.fiscalYear
      if (f.from) q.from = f.from
      if (f.to) q.to = f.to
      if (f.branch != null && f.branch !== '') q.branch = f.branch
      if (f.tenant != null && f.tenant !== '') q.tenant = f.tenant
      q.includeUnmapped = f.includeUnmapped === false ? 'false' : 'true'
      if (f.compare === 'branches') q.compare = 'branches'

      const res = await api<ConsolidatedTrialBalanceResponse>(
        '/journal-entries/consolidated-trial-balance',
        { query: q },
      )
      if (requestId === requestRef.current) setData(res ?? null)
    } catch (err: unknown) {
      if (requestId !== requestRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to load consolidated trial balance')
      setData(null)
    } finally {
      if (requestId === requestRef.current) setLoading(false)
    }
  }, [])

  // Re-run when filter values change. Clear the previous result immediately so
  // a filter change can never leave stale figures on screen looking current.
  const key = JSON.stringify(filters)
  useEffect(() => {
    setData(null)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const reload = useCallback(() => {
    load()
  }, [load])

  return { data, loading, error, reload }
}

export default useConsolidatedTrialBalance