/**
 * Company Hooks
 * 
 * Custom hooks for fetching and managing company data.
 * These hooks wrap the Zustand store and service layer.
 */

import { useEffect, useCallback } from 'react'
import { useCompanyStore, useRefreshCompanies, useSetParentCompany, useSetActiveCompany, useSwitchCompany, useSelectCompany, useClearSelection } from '../store/companyStore'
import type { Company, ParentCompany, ChildCompany } from '../types/company.types'

/**
 * Hook to initialize and refresh company data
 * Call this once at app startup or when user's access might have changed
 */
export function useCompanies() {
  const refreshCompanies = useRefreshCompanies()
  const availableCompanies = useCompanyStore(state => state.availableCompanies)
  const availableChildCompanies = useCompanyStore(state => state.availableChildCompanies)
  const isLoading = useCompanyStore(state => state.isLoading)
  const error = useCompanyStore(state => state.error)

  const loadCompanies = useCallback(async () => {
    await refreshCompanies()
  }, [refreshCompanies])

  return {
    parentCompanies: availableCompanies,
    childCompanies: availableChildCompanies,
    isLoading,
    error,
    refreshCompanies: loadCompanies,
  }
}

/**
 * Hook for company selection logic
 * Provides high-level actions for selecting/switching companies
 */
export function useCompanySelection() {
  const setParentCompany = useSetParentCompany()
  const setActiveCompany = useSetActiveCompany()
  const switchCompany = useSwitchCompany()
  const selectCompany = useSelectCompany()
  const clearSelection = useClearSelection()
  
  const parentCompanyId = useCompanyStore(state => state.parentCompanyId)
  const activeCompanyId = useCompanyStore(state => state.activeCompanyId)
  const activeCompany = useCompanyStore(state => state.activeCompany)
  const activeCompanyType = useCompanyStore(state => state.activeCompanyType)
  const availableChildCompanies = useCompanyStore(state => state.availableChildCompanies)
  const isLoading = useCompanyStore(state => state.isLoading)
  const error = useCompanyStore(state => state.error)

  /**
   * Select a parent company and optionally navigate to child selection
   */
  const selectParentCompany = useCallback(async (companyId: string) => {
    await setParentCompany(companyId)
    await setActiveCompany(companyId, 'parent')
  }, [setParentCompany, setActiveCompany])

  /**
   * Select a child company (requires parent to be set first)
   */
  const selectChildCompany = useCallback(async (companyId: string) => {
    await switchCompany(companyId, 'child')
  }, [switchCompany])

  /**
   * Continue with the current parent company (don't select a child)
   */
  const continueWithParent = useCallback(async () => {
    if (parentCompanyId && activeCompanyType === 'parent') {
      // Already on parent, nothing to do
      return
    }
    if (parentCompanyId) {
      await setActiveCompany(parentCompanyId, 'parent')
    }
  }, [parentCompanyId, activeCompanyType, setActiveCompany])

  /**
   * Check if a parent company has child companies
   */
  const hasChildCompanies = useCallback((parentId: string) => {
    return availableChildCompanies.some(c => c.parent === parentId || (typeof c.parent === 'object' && c.parent.id === parentId))
  }, [availableChildCompanies])

  /**
   * Get child companies for a specific parent
   */
  const getChildCompanies = useCallback((parentId: string): ChildCompany[] => {
    return availableChildCompanies.filter(c => 
      c.parent === parentId || (typeof c.parent === 'object' && c.parent.id === parentId)
    )
  }, [availableChildCompanies])

  /**
   * Get the current parent company
   */
  const getCurrentParentCompany = useCallback((): ParentCompany | null => {
    if (!parentCompanyId) return null
    const { availableCompanies } = useCompanyStore.getState()
    return availableCompanies.find(c => c.id === parentCompanyId) || null
  }, [parentCompanyId])

  return {
    // State
    parentCompanyId,
    activeCompanyId,
    activeCompany,
    activeCompanyType,
    availableChildCompanies,
    isLoading,
    error,
    
    // Actions
    selectParentCompany,
    selectChildCompany,
    continueWithParent,
    clearSelection,
    
    // Helpers
    hasChildCompanies,
    getChildCompanies,
    getCurrentParentCompany,
  }
}

/**
 * Hook to get the active company context for accounting operations
 * This should be used in accounting-related components/pages
 */
export function useActiveCompanyContext() {
  const activeCompany = useCompanyStore(state => state.activeCompany)
  const activeCompanyId = useCompanyStore(state => state.activeCompanyId)
  const activeCompanyType = useCompanyStore(state => state.activeCompanyType)
  const parentCompanyId = useCompanyStore(state => state.parentCompanyId)
  const isLoading = useCompanyStore(state => state.isLoading)

  // Derived values
  const isParentCompany = activeCompanyType === 'parent'
  const isChildCompany = activeCompanyType === 'child'
  const hasActiveCompany = !!activeCompanyId

  // Company ID to use for API requests (always the active company)
  const companyIdForApi = activeCompanyId

  // Parent company ID for hierarchical operations
  const parentIdForApi = parentCompanyId || (activeCompanyType === 'child' && activeCompany 
    ? (typeof activeCompany.parent === 'object' ? (activeCompany.parent as ParentCompany).id : (activeCompany.parent as string))
    : null)

  return {
    activeCompany,
    activeCompanyId,
    activeCompanyType,
    parentCompanyId,
    isLoading,
    isParentCompany,
    isChildCompany,
    hasActiveCompany,
    companyIdForApi,
    parentIdForApi,
  }
}

/**
 * Hook for company selector components
 * Provides data and actions for the CompanySelector UI
 */
export function useCompanySelectorData() {
  const { parentCompanies, childCompanies, isLoading, error, refreshCompanies } = useCompanies()
  const { 
    selectParentCompany, 
    selectChildCompany, 
    continueWithParent,
    hasChildCompanies,
    getChildCompanies,
    activeCompanyId,
    activeCompanyType,
    parentCompanyId,
  } = useCompanySelection()

  // Get companies for current view
  const getDisplayCompanies = useCallback((): ParentCompany[] => {
    if (parentCompanyId) {
      // Show child companies of selected parent
      return getChildCompanies(parentCompanyId) as unknown as ParentCompany[]
    }
    // Show all parent companies
    return parentCompanies
  }, [parentCompanyId, parentCompanies, getChildCompanies])

  const getDisplayChildCompanies = useCallback((): ChildCompany[] => {
    if (parentCompanyId) {
      return getChildCompanies(parentCompanyId)
    }
    return childCompanies
  }, [parentCompanyId, childCompanies, getChildCompanies])

  return {
    // Data
    parentCompanies,
    childCompanies,
    displayCompanies: getDisplayCompanies(),
    displayChildCompanies: getDisplayChildCompanies(),
    isLoading,
    error,
    
    // Selection state
    activeCompanyId,
    activeCompanyType,
    parentCompanyId,
    
    // Actions
    refreshCompanies,
    selectParentCompany,
    selectChildCompany,
    continueWithParent,
    hasChildCompanies,
    getChildCompanies,
  }
}