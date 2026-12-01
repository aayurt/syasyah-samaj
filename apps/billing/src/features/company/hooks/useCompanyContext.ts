/**
 * useCompanyContext Hook
 * 
 * Provides accounting-scoped company context for fiscal years, CoA, vouchers, etc.
 * This is the central hook that all accounting pages should use for company-scoped data.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFiscalYear } from '../../../lib/fiscalYear'
import type { FiscalYear } from '../../../lib/types'
import { api, list } from '../../../lib/api'
import { useTenant, useTenantQuery } from '../../../lib/tenant'
import { useCompanySelection } from './useCompanySelection'
import type { Company, UseCompanyContextReturn } from '../types/company.types'
import type { Account } from '../../../lib/types'

export function useCompanyContext(): UseCompanyContextReturn {
  const { tenantId, tenants } = useTenant()
  const { selectedCompanyId, selectedParentId } = useCompanySelection()
  const tenantQuery = useTenantQuery()
  
  const { years, loading: yearsLoading, refresh: refreshYears, setActiveYearOptimistic } = useFiscalYear()
  
  const [activeCompany, setActiveCompany] = useState<Company | null>(null)
  const [fiscalYearId, setFiscalYearId] = useState<string | null>(null)
  const [chartOfAccounts, setChartOfAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refreshingRef = useRef(false)

  // Resolve active company from selection or current tenant
  const resolvedCompanyId = useMemo(() => {
    // Priority: explicit selection > current tenant > first available
    return selectedCompanyId || tenantId
  }, [selectedCompanyId, tenantId])

  const resolvedParentId = useMemo(() => {
    return selectedParentId || (activeCompany?.parentId ?? null) || null
  }, [selectedParentId, activeCompany])

  // Find company object
  const company = useMemo(() => {
    if (!resolvedCompanyId) return null
    return tenants.find(t => t.id === resolvedCompanyId) || null
  }, [tenants, resolvedCompanyId])

  const parentCompany = useMemo(() => {
    if (!resolvedParentId) return null
    return tenants.find(t => t.id === resolvedParentId) || null
  }, [tenants, resolvedParentId])

  const isChildCompany = useMemo(() => 
    Boolean(activeCompany?.parentId && activeCompany.parentId !== activeCompany.id),
    [activeCompany]
  )

  // Update active company when selection changes
  useEffect(() => {
    if (company) {
      setActiveCompany({
        id: company.id,
        code: company.code || '',
        name: company.name || company.slug || '',
        type: (company.type || 'illaka') as 'central' | 'illaka',
        parentId: company.parentId ?? null,
        active: company.active ?? true,
        pan: company.pan || '',
        slug: company.slug,
        contactInfo: company.contactInfo || undefined,
        location: company.location || undefined,
      })
    }
  }, [company])

  // Load company-scoped data (fiscal years, CoA)
  const loadCompanyData = useCallback(async (companyId: string) => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setLoading(true)
    setError(null)

    try {
      // Load fiscal years for this company
      const fyRes = await api<{ docs: FiscalYear[] }>('/fiscal-years', {
        query: { ...tenantQuery, limit: 50, depth: 0 },
      })
      
      if (fyRes.docs.length > 0) {
        const activeFy = fyRes.docs.find((f: FiscalYear) => f.isActive || f.status === 'active') || fyRes.docs[0]
        setFiscalYearId(String(activeFy.id))
        setActiveYearOptimistic(String(activeFy.id))
      }

      // Load chart of accounts for this company
      const coaRes = await list<Account>('gl-accounts', {
        ...tenantQuery,
        limit: 500,
        depth: 0,
      })
      setChartOfAccounts(coaRes.docs || [])
      
    } catch (err: any) {
      setError(err?.message || 'Failed to load company data')
    } finally {
      setLoading(false)
      refreshingRef.current = false
    }
  }, [tenantQuery, setActiveYearOptimistic])

  // Load data when company changes
  useEffect(() => {
    if (resolvedCompanyId) {
      loadCompanyData(resolvedCompanyId)
    }
  }, [resolvedCompanyId, loadCompanyData])

  // Switch active company
  const switchCompany = useCallback(async (companyId: string) => {
    // This will trigger the effect above via selection change
    // The actual selection is handled by useCompanySelection
    await loadCompanyData(companyId)
  }, [loadCompanyData])

  // Refresh company-scoped data
  const refreshCompanyData = useCallback(async () => {
    if (resolvedCompanyId) {
      await loadCompanyData(resolvedCompanyId)
      await refreshYears()
    }
  }, [resolvedCompanyId, loadCompanyData, refreshYears])

  return {
    activeCompany,
    activeCompanyId: resolvedCompanyId,
    parentCompanyId: resolvedParentId,
    isChildCompany,
    fiscalYearId,
    chartOfAccounts,
    loading,
    error,
    switchCompany,
    refreshCompanyData,
  }
}