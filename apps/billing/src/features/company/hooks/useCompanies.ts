/**
 * useCompanies Hook
 * 
 * Fetches, caches, and provides company data with offline support.
 * Uses the SyncEngine for offline-first caching via IndexedDB.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getEngine } from '../../../lib/offline'
import { 
  fetchCompanies, 
  fetchParentCompanies, 
  fetchChildCompanies,
  fetchCompany,
  createCompany,
  updateCompany,
  deleteCompany,
  searchCompanies,
  sortCompanies,
  isParentCompany,
  buildCompanyTree,
  type Company,
  type CompanyList,
} from '../services/companyService'
import type { UseCompaniesReturn } from '../types/company.types'

const CACHE_KEY = 'billing.companies'
const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

interface CachedData {
  companies: CompanyList
  timestamp: number
}

/** Read companies from IndexedDB cache */
async function readCache(): Promise<CompanyList | null> {
  try {
    const engine = getEngine()
    const raw = await engine.getKey(CACHE_KEY)
    if (!raw) return null
    
    const cached: CachedData = JSON.parse(raw)
    if (Date.now() - cached.timestamp > CACHE_TTL) return null
    
    return cached.companies
  } catch {
    return null
  }
}

/** Write companies to IndexedDB cache */
async function writeCache(companies: CompanyList): Promise<void> {
  try {
    const engine = getEngine()
    const data: CachedData = {
      companies,
      timestamp: Date.now(),
    }
    await engine.setKey(CACHE_KEY, JSON.stringify(data))
  } catch {
    // Cache write failure is non-blocking
  }
}

/** Clear cache */
async function clearCache(): Promise<void> {
  try {
    const engine = getEngine()
    await engine.deleteKey(CACHE_KEY)
  } catch {
    // Ignore
  }
}

export function useCompanies(): UseCompaniesReturn {
  const [companies, setCompanies] = useState<CompanyList>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const refreshingRef = useRef(false)
  const mountedRef = useRef(true)

  // Derived data
  const parentCompanies = useMemo(
    () => sortCompanies(companies.filter((c: Company) => isParentCompany(c))),
    [companies]
  )

  const childCompanies = useMemo(
    () => sortCompanies(companies.filter((c: Company) => !isParentCompany(c))),
    [companies]
  )

  // Companies grouped by parent for hierarchy navigation
  const companiesByParent = useMemo(() => {
    const map = new Map<string, Company[]>()
    companies.forEach(c => {
      if (c.parentId) {
        const existing = map.get(c.parentId) || []
        existing.push(c)
        map.set(c.parentId, sortCompanies(existing))
      }
    })
    return map
  }, [companies])

  const tree = useMemo(
    () => buildCompanyTree(companies),
    [companies]
  )

  /** Core fetch function */
  const loadCompanies = useCallback(async (useCache = true): Promise<CompanyList> => {
    // Try cache first
    if (useCache) {
      const cached = await readCache()
      if (cached && mountedRef.current) {
        setCompanies(cached)
        setLoading(false)
        return cached
      }
    }

    // Fetch from server
    try {
      const data = await fetchCompanies()
      if (!mountedRef.current) return data
      
      setCompanies(data)
      setError(null)
      await writeCache(data)
      return data
    } catch (err: any) {
      if (!mountedRef.current) throw err
      const msg = err?.message || 'Failed to load companies'
      setError(msg)
      throw err
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  /** Public refresh function */
  const refresh = useCallback(async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setLoading(true)
    try {
      await loadCompanies(false)
    } finally {
      refreshingRef.current = false
    }
  }, [loadCompanies])

  // Initial load
  useEffect(() => {
    mountedRef.current = true
    loadCompanies()
    
    return () => {
      mountedRef.current = false
    }
  }, [loadCompanies])

  // Listen for settings changes that might affect companies
  useEffect(() => {
    const handleChange = () => refresh()
    window.addEventListener('billing-settings-changed', handleChange)
    return () => window.removeEventListener('billing-settings-changed', handleChange)
  }, [refresh])

  // Helpers
  const getCompany = useCallback((id: string) => 
    companies.find((c: Company) => c.id === id), [companies])

  const getChildren = useCallback((parentId: string) => 
    companies.filter((c: Company) => String(c.parentId) === String(parentId)), [companies])

  const getParent = useCallback((companyId: string) => {
    const company = companies.find((c: Company) => c.id === companyId)
    if (!company?.parentId) return undefined
    return companies.find((c: Company) => c.id === company.parentId)
  }, [companies])

  const search = useCallback((query: string) => 
    searchCompanies(companies, query), [companies])

  // Mutations with cache invalidation
  const handleCreateCompany = useCallback(async (data: any) => {
    const newCompany = await createCompany(data)
    setCompanies((prev: CompanyList) => {
      const next = [...prev, newCompany]
      writeCache(next)
      return next
    })
    return newCompany
  }, [])

  const handleUpdateCompany = useCallback(async (id: string, data: any) => {
    const updated = await updateCompany(id, data)
    setCompanies((prev: CompanyList) => {
      const next = prev.map((c: Company) => c.id === id ? updated : c)
      writeCache(next)
      return next
    })
    return updated
  }, [])

  const handleDeleteCompany = useCallback(async (id: string) => {
    await deleteCompany(id)
    setCompanies((prev: CompanyList) => {
      const next = prev.filter((c: Company) => c.id !== id)
      writeCache(next)
      return next
    })
  }, [])

  const result: UseCompaniesReturn = {
    companies,
    parentCompanies,
    childCompanies,
    companiesByParent,
    loading,
    error,
    refresh,
    getCompany,
    getChildren,
    getParent,
    createCompany: handleCreateCompany,
    updateCompany: handleUpdateCompany,
    deleteCompany: handleDeleteCompany,
    search,
    tree,
  }
  return result
}