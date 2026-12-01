import { useCallback, useEffect, useState } from 'react'
import { useOfflineSession } from '../lib/auth'
import { useTenant } from '../lib/tenant'

const STORAGE_KEY = 'billing.selectedTenant'

interface SelectedTenantData {
  tenantId: string
  userEmail: string
  timestamp: number
}

export function useTenantSelection() {
  const { session } = useOfflineSession()
  const { tenantId: currentTenantId, isIllaka } = useTenant()
  const userEmail = session?.user?.email as string | undefined
  const role = (session?.user as any)?.role as string | undefined

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null)
  const [isSelectionRequired, setIsSelectionRequired] = useState(true)
  const [isLoading, setIsLoading] = useState(true)

  // For illaka users, selection is implicit (they only have one tenant)
  const isImplicit = isIllaka

  // Check if we have a valid stored selection on mount
  useEffect(() => {
    const checkStoredSelection = () => {
      if (!userEmail) {
        setIsLoading(false)
        return
      }

      // For illaka users, use their locked tenant
      if (isIllaka && currentTenantId) {
        setSelectedTenantId(currentTenantId)
        setIsSelectionRequired(false)
        setIsLoading(false)
        return
      }

      try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored) {
          const data: SelectedTenantData = JSON.parse(stored)
          // Validate the stored selection matches current user
          if (
            data.userEmail === userEmail &&
            Date.now() - data.timestamp < 30 * 24 * 60 * 60 * 1000 // 30 days
          ) {
            setSelectedTenantId(data.tenantId)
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

  const handleSelect = useCallback((tenantId: string) => {
    if (!userEmail) return

    const data: SelectedTenantData = {
      tenantId,
      userEmail,
      timestamp: Date.now(),
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    setSelectedTenantId(tenantId)
    setIsSelectionRequired(false)
    setIsModalOpen(false)
  }, [userEmail])

  const clearSelection = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    setSelectedTenantId(null)
    setIsSelectionRequired(true)
    if (!isIllaka) {
      setIsModalOpen(true)
    }
  }, [isIllaka])

  const closeModal = useCallback(() => {
    // Only allow closing if we have a selection or no session or implicit
    if (selectedTenantId || !session || isIllaka) {
      setIsModalOpen(false)
    }
  }, [selectedTenantId, session, isIllaka])

  return {
    isModalOpen,
    closeModal,
    selectedTenantId,
    isSelectionRequired,
    isLoading,
    handleSelect,
    clearSelection,
    isImplicit,
  }
}