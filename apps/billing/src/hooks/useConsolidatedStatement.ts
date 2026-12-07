import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

export interface ConsolidatedStatementFilters {
  fiscalYear?: number | string | null
  from?: string
  to?: string
  branch?: number | string | null
  allowMixedModel?: boolean
  tenant?: number | string | null
  /**
   * Skip fetching until the caller has the inputs the endpoint needs. A balance
   * sheet without a fiscal year (or as-of date) is rejected server-side with
   * MISSING_AS_OF_DATE, so firing on mount just produces a spurious 400.
   */
  enabled?: boolean
}

/**
 * Phase 5.3.2 — fetch a consolidated statement from the central-only
 * endpoints. Mirrors the monotonic-request pattern used by the consolidated
 * trial balance hook so late responses can never overwrite newer filters.
 */
export function useConsolidatedStatement<T>(endpoint: string, filters: ConsolidatedStatementFilters) {
  const { fiscalYear, from, to, branch, allowMixedModel, tenant, enabled = true } = filters
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const requestRef = useRef(0)
  const lastKeyRef = useRef('')

  const filterKey = [
    fiscalYear ?? '',
    from ?? '',
    to ?? '',
    branch ?? '',
    allowMixedModel ? '1' : '',
    tenant ?? '',
  ].join('|')

  const load = useCallback(async () => {
    if (!enabled) {
      // Keep the skeleton up; a later effect run (once enabled) does the fetch.
      setData(null)
      setLoading(true)
      setError('')
      return
    }
    const id = ++requestRef.current
    if (filterKey !== lastKeyRef.current) {
      lastKeyRef.current = filterKey
      setData(null)
    }
    setLoading(true)
    setError('')
    try {
      const query: Record<string, string | number | undefined> = {
        fiscalYear: fiscalYear ?? undefined,
        from: from || undefined,
        to: to || undefined,
        branch: branch ?? undefined,
        tenant: tenant ?? undefined,
      }
      if (allowMixedModel) query.allowMixedModel = 'true'
      const res = await api<T>(endpoint, { query })
      if (id !== requestRef.current) return
      setData(res)
    } catch (err: unknown) {
      if (id !== requestRef.current) return
      setData(null)
      setError(err instanceof Error ? err.message : 'Failed to load consolidated statement')
    } finally {
      if (id === requestRef.current) setLoading(false)
    }
  }, [filterKey, endpoint, fiscalYear, from, to, branch, allowMixedModel, tenant, enabled])

  useEffect(() => {
    load()
  }, [load])

  return { data, loading, error, reload: load }
}
