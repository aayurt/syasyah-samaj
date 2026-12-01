/**
 * Company Provider
 * 
 * React Context wrapper for the Zustand company store.
 * Provides initialization and easy access to company state throughout the app.
 */

'use client'

import { createContext, useContext, useEffect, useCallback, ReactNode } from 'react'
import { useCompanyStore, useRefreshCompanies } from '../store/companyStore'
import type { CompanySelectorConfig } from '../types/company.types'

interface CompanyProviderProps {
  children: ReactNode
  /** Auto-initialize companies on mount */
  autoInit?: boolean
  /** Default configuration for company selectors */
  defaultConfig?: Partial<CompanySelectorConfig>
  /** Callback when active company changes */
  onCompanyChange?: (companyId: string | null, type: 'parent' | 'child' | null) => void
}

interface CompanyContextType {
  /** Initialize/reload companies */
  initialize: () => Promise<void>
  /** Current store state (for advanced usage) */
  store: ReturnType<typeof useCompanyStore>
}

const CompanyContext = createContext<CompanyContextType | null>(null)

export function CompanyProvider({ 
  children, 
  autoInit = true, 
  defaultConfig,
  onCompanyChange 
}: CompanyProviderProps) {
  const refreshCompanies = useRefreshCompanies()
  const store = useCompanyStore()

  // Initialize on mount
  useEffect(() => {
    if (autoInit) {
      refreshCompanies()
    }
  }, [autoInit, refreshCompanies])

  // Watch for active company changes
  useEffect(() => {
    if (onCompanyChange) {
      onCompanyChange(store.activeCompanyId, store.activeCompanyType)
    }
  }, [store.activeCompanyId, store.activeCompanyType, onCompanyChange])

  const initialize = useCallback(async () => {
    await refreshCompanies()
  }, [refreshCompanies])

  return (
    <CompanyContext.Provider value={{ initialize, store }}>
      {children}
    </CompanyContext.Provider>
  )
}

export function useCompanyContext() {
  const context = useContext(CompanyContext)
  if (!context) {
    throw new Error('useCompanyContext must be used within a CompanyProvider')
  }
  return context
}

/**
 * Higher-order component to wrap pages that need company context
 */
export function withCompanyContext<P extends object>(
  Component: React.ComponentType<P>,
  options: { autoInit?: boolean } = {}
) {
  return function WithCompanyContext(props: P) {
    return (
      <CompanyProvider autoInit={options.autoInit ?? true}>
        <Component {...props} />
      </CompanyProvider>
    )
  }
}