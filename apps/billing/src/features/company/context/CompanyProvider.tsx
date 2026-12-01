/**
 * CompanyProvider
 * 
 * Extends TenantProvider with company hierarchy, selection, and accounting context.
 * Single source of truth for company data across the application.
 */

import { createContext, useContext, useMemo, useCallback, useEffect, ReactNode } from 'react'
import { TenantProvider, useTenant } from '../../../lib/tenant'
import { useCompanies } from '../hooks/useCompanies'
import { useCompanySelection } from '../hooks/useCompanySelection'
import { useCompanyContext } from '../hooks/useCompanyContext'
import type { Company, CompanyContextValue, UseCompaniesReturn } from '../types/company.types'

const CompanyContext = createContext<CompanyContextValue | null>(null)

interface CompanyProviderProps {
  children: ReactNode
}

/**
 * CompanyProvider - wraps TenantProvider and adds company hierarchy & selection
 * 
 * Usage:
 * ```tsx
 * <CompanyProvider>
 *   <App />
 * </CompanyProvider>
 * ```
 */
export function CompanyProvider({ children }: CompanyProviderProps) {
  const tenant = useTenant()
  const companiesHook = useCompanies()
  const selection = useCompanySelection()
  const context = useCompanyContext()

  // Hierarchy helpers (defined outside useMemo for recursion support)
  const getAncestors = useCallback((companyId: string): Company[] => {
    const chain: Company[] = []
    let current = companiesHook.getCompany(companyId)
    while (current?.parentId) {
      const parent = companiesHook.getParent(current.id)
      if (parent) chain.unshift(parent)
      current = parent
    }
    return chain
  }, [companiesHook])

  const getDescendants = useCallback((companyId: string): Company[] => {
    const descendants: Company[] = []
    const children = companiesHook.getChildren(companyId)
    for (const child of children) {
      descendants.push(child)
      descendants.push(...getDescendants(child.id))
    }
    return descendants
  }, [companiesHook])

  const isParent = useCallback((companyId: string): boolean => {
    const company = companiesHook.getCompany(companyId)
    return company ? (company.type === 'central' || (!company.parentId && company.type !== 'illaka')) : false
  }, [companiesHook])

  const value = useMemo<CompanyContextValue>(() => ({
    // Company data
    companies: companiesHook.companies,
    companiesByParent: companiesHook.companiesByParent,
    parentCompanies: companiesHook.parentCompanies,
    childCompanies: companiesHook.childCompanies,
    
    // Active selection
    activeCompany: context.activeCompany,
    selectedParent: selection.selectedParentId 
      ? companiesHook.companies.find(c => c.id === selection.selectedParentId) || null 
      : null,
    
    // State
    loading: companiesHook.loading || context.loading,
    error: companiesHook.error || context.error,
    
    // Actions
    refreshCompanies: companiesHook.refresh,
    selectCompany: selection.handleSelect,
    selectParentCompany: selection.handleSelectParent,
    createCompany: companiesHook.createCompany,
    updateCompany: companiesHook.updateCompany,
    deleteCompany: companiesHook.deleteCompany,
    
    // Hierarchy helpers
    getChildCompanies: companiesHook.getChildren,
    getParentCompany: companiesHook.getParent,
    getAncestors,
    getDescendants,
    isParent,
  }), [
    companiesHook.companies,
    companiesHook.companiesByParent,
    companiesHook.parentCompanies,
    companiesHook.childCompanies,
    companiesHook.loading,
    companiesHook.error,
    companiesHook.refresh,
    companiesHook.createCompany,
    companiesHook.updateCompany,
    companiesHook.deleteCompany,
    companiesHook.getChildren,
    companiesHook.getParent,
    context.activeCompany,
    context.loading,
    context.error,
    selection.selectedParentId,
    selection.handleSelect,
    selection.handleSelectParent,
    getAncestors,
    getDescendants,
    isParent,
  ])

  // Handle company creation events from the CompanySwitcher
  useEffect(() => {
    const onOpenParent = () => {
      // Trigger the CompanySelector in embedded mode to show create-parent modal
      window.dispatchEvent(new CustomEvent('company-provider:open-create-parent'))
    }
    const onOpenChild = (e: CustomEvent) => {
      const parentId = e.detail?.parentId
      window.dispatchEvent(new CustomEvent('company-provider:open-create-child', { detail: { parentId } }))
    }
    window.addEventListener('open-create-parent-company', onOpenParent)
    window.addEventListener('open-create-child-company', onOpenChild as EventListener)
    return () => {
      window.removeEventListener('open-create-parent-company', onOpenParent)
      window.removeEventListener('open-create-child-company', onOpenChild as EventListener)
    }
  }, [])

  return (
    <TenantProvider>
      <CompanyContext.Provider value={value}>
        {children}
      </CompanyContext.Provider>
    </TenantProvider>
  )
}

/** Hook to access company context */
export function useCompany(): CompanyContextValue {
  const context = useContext(CompanyContext)
  if (!context) {
    throw new Error('useCompany must be used within a CompanyProvider')
  }
  return context
}

/** Re-export tenant hook for convenience */
export { useTenant } from '../../../lib/tenant'