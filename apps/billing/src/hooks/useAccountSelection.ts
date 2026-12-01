import { useCallback, useEffect, useState } from 'react'
import { useOfflineSession } from '../lib/auth'
import { useCompanySelection } from '../features/company/hooks/useCompanySelection'
import { useCompanies } from '../features/company/hooks/useCompanies'

const STORAGE_KEY = 'billing.selectedCompany'

interface SelectedCompanyData {
  companyId: string
  parentCompanyId: string | null
  userEmail: string
  timestamp: number
}

export function useAccountSelection() {
  const { session } = useOfflineSession()
  const {
    selectedCompanyId,
    selectedParentId,
    isLoading: selectionLoading,
    selectCompany,
    selectParentCompany,
    clearSelection,
  } = useCompanySelection()
  const { companies } = useCompanies()

  const userEmail = session?.user?.email as string | undefined

  const [isSelectionRequired, setIsSelectionRequired] = useState(true)
  const [isLoading, setIsLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)

  // For illaka users, selection is implicit (they only have one company)
  const isImplicit = !userEmail || !companies.some((c) => c.type === 'central')

  // Check if we have a valid stored selection on mount
  useEffect(() => {
    const checkStoredSelection = () => {
      if (!userEmail) {
        setIsLoading(false)
        return
      }

      // For illaka users, use their locked company
      if (isImplicit && selectedCompanyId) {
        setIsSelectionRequired(false)
        setIsLoading(false)
        return
      }

      try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored) {
          const data: SelectedCompanyData = JSON.parse(stored)
          // Validate the stored selection matches current user
          if (
            data.userEmail === userEmail &&
            Date.now() - data.timestamp < 30 * 24 * 60 * 60 * 1000 // 30 days
          ) {
            // Restore selection
            if (data.parentCompanyId) {
              selectParentCompany(data.parentCompanyId)
            }
            selectCompany(data.companyId)
            setIsSelectionRequired(false)
          } else {
            // Clear invalid selection
            localStorage.removeItem(STORAGE_KEY)
          }
        }
      } catch {
        localStorage.removeItem(STORAGE_KEY)
      }
      setIsLoading(false)
    }

    checkStoredSelection()
  }, [userEmail, selectedCompanyId, selectedParentId, isImplicit, selectCompany, selectParentCompany])

  // Open modal when selection is required (for central users)
  useEffect(() => {
    if (!selectionLoading && isSelectionRequired && session && !isImplicit) {
      setModalOpen(true)
    }
    // For illaka users, never open modal - use implicit selection
    if (isImplicit) {
      setModalOpen(false)
    }
  }, [selectionLoading, isSelectionRequired, session, isImplicit])

  const handleSelect = useCallback((companyId: string, parentId?: string) => {
    if (!userEmail) return

    const data: SelectedCompanyData = {
      companyId,
      parentCompanyId: parentId || null,
      userEmail,
      timestamp: Date.now(),
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    if (parentId) {
      selectParentCompany(parentId)
    }
    selectCompany(companyId)
    setIsSelectionRequired(false)
    setModalOpen(false)
  }, [userEmail, selectCompany, selectParentCompany])

  const handleClearSelection = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    clearSelection()
    setIsSelectionRequired(true)
    if (!isImplicit) {
      setModalOpen(true)
    }
  }, [clearSelection, isImplicit])

  const closeModal = useCallback(() => {
    // Only allow closing if we have a selection or no session or implicit
    if (selectedCompanyId || !session || isImplicit) {
      setModalOpen(false)
    }
  }, [selectedCompanyId, session, isImplicit])

  return {
    modalOpen,
    closeModal,
    selectedCompanyId,
    selectedParentId,
    isSelectionRequired,
    isLoading,
    handleSelect,
    clearSelection: handleClearSelection,
    isImplicit,
    companies,
  }
}

export type UseAccountSelectionReturn = ReturnType<typeof useAccountSelection>