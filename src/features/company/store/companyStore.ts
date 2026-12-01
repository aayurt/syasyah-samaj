/**
 * Company Store (Zustand)
 * 
 * Centralized state management for company selection across the application.
 * This is the single source of truth for active company context.
 */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { Company, ParentCompany, ChildCompany, CompanySelectionState, CompanySelectionActions } from '../types/company.types'
import { 
  fetchUserAccessibleCompanies, 
  fetchChildCompanies, 
  fetchCompanyById,
  saveLastUsedCompany,
  getLastUsedCompany,
  clearLastUsedCompany,
} from '../services/companyService'

// Cache invalidation callbacks - registered by features that need to clear data on company switch
const cacheInvalidationCallbacks: Array<() => void> = []

/**
 * Register a callback to be called when company context changes
 * Used by features to invalidate their caches (e.g., offline queue, React Query, SWR)
 */
export function registerCacheInvalidationCallback(callback: () => void): () => void {
  cacheInvalidationCallbacks.push(callback)
  return () => {
    const index = cacheInvalidationCallbacks.indexOf(callback)
    if (index > -1) {
      cacheInvalidationCallbacks.splice(index, 1)
    }
  }
}

/**
 * Trigger all registered cache invalidation callbacks
 */
function triggerCacheInvalidation(): void {
  cacheInvalidationCallbacks.forEach(cb => {
    try {
      cb()
    } catch (error) {
      console.error('Cache invalidation callback failed:', error)
    }
  })
}

type CompanyStore = CompanySelectionState & CompanySelectionActions

const initialState: CompanySelectionState = {
  parentCompanyId: null,
  activeCompanyId: null,
  activeCompany: null,
  activeCompanyType: null,
  availableCompanies: [],
  availableChildCompanies: [],
  isLoading: false,
  error: null,
}

export const useCompanyStore = create<CompanyStore>()(
  persist(
    (set, get) => ({
      ...initialState,

      /**
       * Initialize the store by fetching user's accessible companies
       */
      refreshCompanies: async () => {
        set({ isLoading: true, error: null })
        try {
          const { parentCompanies, childCompanies, lastUsedCompanyId } = await fetchUserAccessibleCompanies()
          
          set({ 
            availableCompanies: parentCompanies,
            availableChildCompanies: childCompanies,
            isLoading: false,
          })

          // Auto-select last used company if it's still accessible
          if (lastUsedCompanyId) {
            const isParent = parentCompanies.some(p => p.id === lastUsedCompanyId)
            const isChild = childCompanies.some(c => c.id === lastUsedCompanyId)
            
            if (isParent) {
              get().setParentCompany(lastUsedCompanyId)
              get().setActiveCompany(lastUsedCompanyId, 'parent')
            } else if (isChild) {
              const child = childCompanies.find(c => c.id === lastUsedCompanyId)
              if (child) {
                get().setParentCompany(child.parent as string)
                get().setActiveCompany(lastUsedCompanyId, 'child')
              }
            }
          }
          
          // Auto-select if only one accessible parent company and no last-used company
          // This provides a smoother experience for users with single-company access
          else if (parentCompanies.length === 1) {
            const singleParent = parentCompanies[0]
            if (singleParent && singleParent.active !== false) {
              const hasChildren = childCompanies.some(c => 
                c.parent === singleParent.id || (typeof c.parent === 'object' && c.parent.id === singleParent.id)
              )
              
              if (!hasChildren) {
                // No children - auto-select parent and mark as ready for app
                get().setParentCompany(singleParent.id)
                get().setActiveCompany(singleParent.id, 'parent')
                // Note: Navigation to /app is handled by the consuming component (CompanySelectionPage)
              }
              // If has children, we let the user choose - don't auto-select
            }
          }
        } catch (error) {
          set({ 
            error: error instanceof Error ? error.message : 'Failed to load companies',
            isLoading: false,
          })
        }
      },

      /**
       * Set the parent company context
       * This loads the child companies for the selected parent
       */
      setParentCompany: async (companyId: string) => {
        const { availableCompanies } = get()
        const parentCompany = availableCompanies.find(c => c.id === companyId)
        
        if (!parentCompany) {
          set({ error: 'Parent company not found' })
          return
        }

        set({ 
          parentCompanyId: companyId,
          activeCompanyId: companyId,
          activeCompany: parentCompany,
          activeCompanyType: 'parent',
          error: null,
        })

        // Fetch child companies for this parent
        try {
          const childCompanies = await fetchChildCompanies(companyId)
          set({ availableChildCompanies: childCompanies })
        } catch (error) {
          console.error('Failed to fetch child companies:', error)
          set({ availableChildCompanies: [] })
        }
      },

      /**
       * Set the active company (parent or child)
       */
      setActiveCompany: (companyId: string, type: 'parent' | 'child') => {
        const { availableCompanies, availableChildCompanies } = get()
        
        let company: Company | null = null
        if (type === 'parent') {
          company = availableCompanies.find(c => c.id === companyId) || null
        } else {
          company = availableChildCompanies.find(c => c.id === companyId) || null
        }

        if (!company) {
          set({ error: 'Company not found' })
          return
        }

        set({ 
          activeCompanyId: companyId,
          activeCompany: company,
          activeCompanyType: type,
          error: null,
        })

        // Save as last used
        saveLastUsedCompany(companyId)
      },

      /**
       * Switch to a different company (with server-side validation)
       */
      switchCompany: async (companyId: string, type: 'parent' | 'child') => {
        const previousCompanyId = get().activeCompanyId
        const previousCompanyType = get().activeCompanyType
        
        set({ isLoading: true, error: null })
        
        try {
          // Validate company exists and user has access
          const company = await fetchCompanyById(companyId)
          
          if (!company) {
            throw new Error('Company not found or access denied')
          }

          // If switching to a child company, ensure parent is set
          if (type === 'child' && company.parent) {
            const parentId = typeof company.parent === 'object' ? company.parent.id : company.parent
            await get().setParentCompany(parentId)
          }

          get().setActiveCompany(companyId, type)
          
          // Trigger cache invalidation if company actually changed
          if (previousCompanyId !== companyId || previousCompanyType !== type) {
            triggerCacheInvalidation()
          }
          
          set({ isLoading: false })
        } catch (error) {
          set({ 
            error: error instanceof Error ? error.message : 'Failed to switch company',
            isLoading: false,
          })
          throw error
        }
      },

      /**
       * Select a company (alias for switchCompany with navigation)
       */
      selectCompany: async (companyId: string, type: 'parent' | 'child') => {
        await get().switchCompany(companyId, type)
      },

      /**
       * Clear all company selection
       */
      clearSelection: () => {
        clearLastUsedCompany()
        triggerCacheInvalidation()
        set(initialState)
      },

      /**
       * Set last used company (for persistence)
       */
      setLastUsedCompany: (companyId: string) => {
        saveLastUsedCompany(companyId)
      },

      /**
       * Get last used company ID
       */
      getLastUsedCompany: () => {
        return getLastUsedCompany()
      },
    }),
    {
      name: 'company-selection-storage',
      storage: createJSONStorage(() => localStorage),
      // Only persist these fields
      partialize: (state) => ({
        parentCompanyId: state.parentCompanyId,
        activeCompanyId: state.activeCompanyId,
        activeCompanyType: state.activeCompanyType,
        lastUsedCompanyId: state.activeCompanyId, // Reuse activeCompanyId as last used
      }),
      // Rehydrate: restore activeCompany from availableCompanies/availableChildCompanies
      onRehydrateStorage: () => (state) => {
        if (state) {
          // The activeCompany object won't be persisted, so we need to restore it
          // This will be done when refreshCompanies is called
        }
      },
    }
  )
)

/**
 * Selector hooks for common use cases
 */
export const useParentCompanyId = () => useCompanyStore(state => state.parentCompanyId)
export const useActiveCompanyId = () => useCompanyStore(state => state.activeCompanyId)
export const useActiveCompany = () => useCompanyStore(state => state.activeCompany)
export const useActiveCompanyType = () => useCompanyStore(state => state.activeCompanyType)
export const useAvailableCompanies = () => useCompanyStore(state => state.availableCompanies)
export const useAvailableChildCompanies = () => useCompanyStore(state => state.availableChildCompanies)
export const useCompanyLoading = () => useCompanyStore(state => state.isLoading)
export const useCompanyError = () => useCompanyStore(state => state.error)

export const useSetParentCompany = () => useCompanyStore(state => state.setParentCompany)
export const useSetActiveCompany = () => useCompanyStore(state => state.setActiveCompany)
export const useSwitchCompany = () => useCompanyStore(state => state.switchCompany)
export const useSelectCompany = () => useCompanyStore(state => state.selectCompany)
export const useRefreshCompanies = () => useCompanyStore(state => state.refreshCompanies)
export const useClearSelection = () => useCompanyStore(state => state.clearSelection)