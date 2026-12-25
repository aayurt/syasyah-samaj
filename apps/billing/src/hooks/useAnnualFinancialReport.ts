import { useCallback, useEffect, useRef, useState } from 'react'
import { ANNUAL_REPORT_MAX_COMPARISONS, type AnnualFinancialReport } from '@shared/annualReport'
import { api } from '../lib/api'

export interface AnnualFinancialReportFilters {
  fiscalYear?: number | null
  /**
   * Comparison fiscal years, in display order. Omit (or pass an empty list)
   * for a current-year-only report.
   */
  compareFiscalYears?: number[] | null
  /** Legacy single-comparison caller. Prefer `compareFiscalYears`. */
  compareFiscalYear?: number | null
  /** Skip fetching until access, the fiscal year, and the filters are ready. */
  enabled?: boolean
}

/**
 * Fetch the server-computed annual statement. Network-first with the shared
 * report snapshot fallback; stale responses can never overwrite a newer
 * filter selection.
 */
export function useAnnualFinancialReport(filters: AnnualFinancialReportFilters) {
  const { fiscalYear, compareFiscalYear, compareFiscalYears, enabled = true } = filters
  // Normalise both the list and legacy scalar forms to one ordered, unique
  // list. The comma-joined key is also the cache/fetch identity.
  const requestedComparisons = (
    compareFiscalYears ?? (compareFiscalYear != null ? [compareFiscalYear] : [])
  )
    .filter((id) => Number.isFinite(id))
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, ANNUAL_REPORT_MAX_COMPARISONS)
  const compareKey = requestedComparisons.join(',')
  const [data, setData] = useState<AnnualFinancialReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const requestRef = useRef(0)
  const lastKeyRef = useRef('')

  const filterKey = [fiscalYear ?? '', compareKey].join('|')

  const load = useCallback(async () => {
    if (!enabled || !fiscalYear) {
      // Keep the skeleton up while the page resolves its inputs. This avoids a
      // flash of "no data" before the fiscal year or access state is known.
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
        fiscalYear,
      }
      if (compareKey) query.compareFiscalYear = compareKey
      const res = await api<AnnualFinancialReport>('/journal-entries/annual-financial-statement', {
        query,
      })
      if (id !== requestRef.current) return
      setData(res)
    } catch (err: unknown) {
      if (id !== requestRef.current) return
      setData(null)
      setError(err instanceof Error ? err.message : 'Failed to load the annual financial statement')
    } finally {
      if (id === requestRef.current) setLoading(false)
    }
  }, [enabled, fiscalYear, compareKey, filterKey])

  useEffect(() => {
    void load()
  }, [load])

  return { data, loading, error, reload: load }
}
