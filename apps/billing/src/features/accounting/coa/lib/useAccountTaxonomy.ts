import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../../lib/api'
import type { CoaTaxonomy } from './types'

let cached: CoaTaxonomy | null = null
let inflight: Promise<CoaTaxonomy> | null = null

/** Test seam: drop the module cache between test cases. */
export function clearTaxonomyCache(): void {
  cached = null
  inflight = null
}

function loadTaxonomy(): Promise<CoaTaxonomy> {
  if (cached) return Promise.resolve(cached)
  if (!inflight) {
    inflight = api<CoaTaxonomy>('/gl-accounts/meta', { immediate: true })
      .then((value) => {
        cached = value
        return value
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

export interface AccountTaxonomyState {
  taxonomy: CoaTaxonomy | null
  loading: boolean
  error: string | null
  reload: () => void
}

/**
 * Load the stable COA taxonomy from GET /gl-accounts/meta once per session.
 * Section labels, types, closing roles and protected fields are identical for
 * every tenant, so the result is cached in module scope.
 */
export function useAccountTaxonomy(): AccountTaxonomyState {
  const [taxonomy, setTaxonomy] = useState<CoaTaxonomy | null>(cached)
  const [loading, setLoading] = useState(cached === null)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)

  const fetchNow = useCallback(() => {
    setLoading(true)
    setError(null)
    loadTaxonomy()
      .then((value) => {
        if (!mounted.current) return
        setTaxonomy(value)
      })
      .catch((err: unknown) => {
        if (!mounted.current) return
        setError(err instanceof Error ? err.message : 'Could not load the account taxonomy.')
      })
      .finally(() => {
        if (mounted.current) setLoading(false)
      })
  }, [])

  useEffect(() => {
    mounted.current = true
    if (!cached) fetchNow()
    return () => {
      mounted.current = false
    }
  }, [fetchNow])

  return { taxonomy, loading, error, reload: fetchNow }
}
