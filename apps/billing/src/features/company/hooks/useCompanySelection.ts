/**
 * useCompanySelection Hook
 * 
 * Unified company selection state with localStorage persistence (30-day).
 * Handles both explicit (central users) and implicit (illaka users) selection.
 * Replaces useTenantSelection with enhanced hierarchy support.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOfflineSession } from '../../../lib/auth'
import { useTenant, isParentCompany as isParentTenant } from '../../../lib/tenant'
import type { 
  Company, 
  CompanySelectionState, 
  CompanySelectionActions,
  UseCompanySelectionReturn,
  CompanyType 
} from '../types/company.types'

const STORAGE_KEY = 'billing.selectedCompany'
const STORAGE_TTL = 30 * 24 * 60 * 60 * 1000 // 30 days

interface StoredSelection {
  companyId: string
  parentId: string | null
  userEmail: string
  timestamp: number
}

export function useCompanySelection(): UseCompanySelectionReturn {
  const { session } = useOfflineSession()
  const { 
    tenantId: currentTenantId, 
    setTenantId, 
    tenants, 
    isIllaka, 
    isCentral,
    isSuperAdmin,
    illakaCode 
  } = useTenant()
  
  const userEmail = session?.user?.email as string | undefined
  const role = (session?.user as any)?.role as string | undefined

  // State
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null)
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null)
  const [lastSelectedCompanyId, setLastSelectedCompanyId] = useState<string | null>(null)
  const [isSelectionRequired, setIsSelectionRequired] = useState(true)
  const [isLoading, setIsLoading] = useState(true)

  // For illaka users, selection is implicit (they only have one tenant)
  const isImplicit = isIllaka

  // Convert tenants to companies format
  const companies = useMemo((): Company[] => {
    return tenants.map(t => ({
      id: t.id,
      code: t.code || '',
      name: t.name || t.slug || '',
      type: t.type,
      parentId: t.parentId ?? null,
      parent: t.parent && typeof t.parent === 'object' ? ({
        id: String(t.parent.id),
        code: (t.parent as any).code || '',
        name: (t.parent as any).name || (t.parent as any).slug || '',
        type: ((t.parent as any).type || 'illaka') as 'central' | 'illaka',
        parentId: (t.parent as any).parentId ?? null,
        active: (t.parent as any).active ?? true,
      } as Company) : null,
      children: undefined,
      active: t.active ?? true,
      pan: t.pan || '',
      slug: t.slug,
      contactInfo: t.contactInfo || undefined,
      location: t.location || undefined,
    }))
  }, [tenants])

  // Get parent companies
  const parentCompanies = useMemo(() => 
    companies.filter(c => c.type === 'central' || (!c.parentId && c.type !== 'illaka')),
    [companies]
  )

  // Get child companies for selected parent
  const childCompanies = useMemo(() => {
    if (!selectedParentId) return []
    return companies.filter(c => String(c.parentId) === String(selectedParentId))
  }, [companies, selectedParentId])

  // Check if we have a valid stored selection on mount
  useEffect(() => {
    const checkStoredSelection = () => {
      if (!userEmail) {
        setIsLoading(false)
        return
      }

      // For illaka users, use their locked tenant
      if (isIllaka && currentTenantId) {
        setSelectedCompanyId(currentTenantId)
        setSelectedParentId(currentTenantId)
        setLastSelectedCompanyId(currentTenantId)
        setIsSelectionRequired(false)
        setIsLoading(false)
        return
      }

      try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored) {
          const data: StoredSelection = JSON.parse(stored)
          // Validate the stored selection matches current user and isn't expired
          if (
            data.userEmail === userEmail &&
            Date.now() - data.timestamp < STORAGE_TTL
          ) {
            setSelectedCompanyId(data.companyId)
            setSelectedParentId(data.parentId)
            setLastSelectedCompanyId(data.companyId)
            setIsSelectionRequired(false)
          } else {
            // Clear invalid/expired selection
            localStorage.removeItem(STORAGE_KEY)
          }
        }
      } catch {
        localStorage.removeItem(STORAGE_KEY)
      }
      setIsLoading(false)
    }

    checkStoredSelection()
  }, [userEmail, currentTenantId, isIllaka])

  // Open modal when selection is required (for central users)
  useEffect(() => {
    if (!isLoading && isSelectionRequired && session && !isIllaka) {
      setIsModalOpen(true)
    }
    // For illaka users, never open modal - use implicit selection
    if (isIllaka) {
      setIsModalOpen(false)
    }
  }, [isLoading, isSelectionRequired, session, isIllaka])

  // Sync selectedCompanyId with tenant context
  useEffect(() => {
    if (selectedCompanyId && selectedCompanyId !== currentTenantId) {
      setTenantId(selectedCompanyId)
    }
  }, [selectedCompanyId, currentTenantId, setTenantId])

  // Persist selection to localStorage
  const persistSelection = useCallback((companyId: string, parentId: string | null) => {
    if (!userEmail) return

    const data: StoredSelection = {
      companyId,
      parentId,
      userEmail,
      timestamp: Date.now(),
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    setLastSelectedCompanyId(companyId)
  }, [userEmail])

  const handleSelect = useCallback((companyId: string) => {
    const company = companies.find(c => c.id === companyId)
    if (!company) return

    const parentId = company.parentId || (isParentCompany(company) ? companyId : null)
    
    persistSelection(companyId, parentId)
    setSelectedCompanyId(companyId)
    setSelectedParentId(parentId)
    setIsSelectionRequired(false)
    setIsModalOpen(false)
  }, [companies, persistSelection])

  const handleSelectParent = useCallback((parentId: string | null) => {
    setSelectedParentId(parentId)
    // Don't close modal - let user pick child company
  }, [])

  const clearSelection = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    setSelectedCompanyId(null)
    setSelectedParentId(null)
    setLastSelectedCompanyId(null)
    setIsSelectionRequired(true)
    if (!isIllaka) {
      setIsModalOpen(true)
    }
  }, [isIllaka])

  const closeModal = useCallback(() => {
    // Only allow closing if we have a selection or no session or implicit
    if (selectedCompanyId || !session || isIllaka) {
      setIsModalOpen(false)
    }
  }, [selectedCompanyId, session, isIllaka])

  const setModalOpen = useCallback((open: boolean) => {
    if (!open && !selectedCompanyId && !isIllaka && session) {
      // Don't allow closing without selection for central users
      return
    }
    setIsModalOpen(open)
  }, [selectedCompanyId, isIllaka, session])

  // Helper to check if company is parent
  const isParentCompany = useCallback((company: Company): boolean => {
    return isParentTenant(company)
  }, [])

  // Aliases for UseCompanySelectionReturn
  const selectCompany = handleSelect
  const selectParentCompany = handleSelectParent

  return {
    // State
    isModalOpen,
    selectedCompanyId,
    selectedParentId,
    lastSelectedCompanyId,
    isSelectionRequired,
    isLoading,
    isImplicit,
    
    // Actions (matching UseCompanySelectionReturn)
    selectCompany,
    selectParentCompany,
    clearSelection,
    closeModal,
    setModalOpen,
    
    // Aliases
    handleSelect,
    handleSelectParent,
  }
}

// Alias for backward compatibility
export const useTenantSelection = useCompanySelection
export type { UseCompanySelectionReturn } from '../types/company.types'