/**
 * Company Selection Page
 *
 * Full-page company selection experience for post-login flow.
 * Supports parent company selection, child company selection, and company creation.
 */

'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { Building2, Building, ArrowRight, Loader2, AlertCircle, CheckCircle, Plus, ChevronLeft } from 'lucide-react'
import { cn } from '@/utilities/ui'
import { useCompanyStore, useRefreshCompanies, useSetParentCompany, useSetActiveCompany, useSwitchCompany, useParentCompanyId, useActiveCompanyId, useActiveCompanyType, useActiveCompany, useAvailableCompanies, useAvailableChildCompanies, useCompanyLoading, useCompanyError } from '../store/companyStore'
import type { Company, ParentCompany, ChildCompany, CompanySelectorConfig } from '../types/company.types'
import { CompanyHierarchy } from '../components/CompanyHierarchy'
import { CreateCompanyForm, CreateCompanyModal } from '../components/CreateCompanyForm'

/** Safely extract display name from company (supports string or { en, ne } object) */
function getDisplayName(company: { name: string | { en: string; ne: string } } | undefined): string {
  if (!company) return 'Unknown'
  if (typeof company.name === 'string') return company.name
  return company.name?.en || company.name?.ne || 'Unknown'
}

export function CompanySelectionPage() {
  const refreshCompanies = useRefreshCompanies()
  const setParentCompany = useSetParentCompany()
  const setActiveCompany = useSetActiveCompany()
  const switchCompany = useSwitchCompany()
  const parentCompanyId = useParentCompanyId()
  const activeCompanyId = useActiveCompanyId()
  const activeCompanyType = useActiveCompanyType()
  const activeCompany = useActiveCompany()
  const availableCompanies = useAvailableCompanies()
  const availableChildCompanies = useAvailableChildCompanies()
  const isLoading = useCompanyLoading()
  const error = useCompanyError()

  const [view, setView] = useState<'parents' | 'children' | 'create-parent' | 'create-child'>('parents')
  const [createParentModalOpen, setCreateParentModalOpen] = useState(false)
  const [createChildModalOpen, setCreateChildModalOpen] = useState(false)
  const [selectedParentForChild, setSelectedParentForChild] = useState<string | null>(null)
  const [isNavigating, setIsNavigating] = useState(false)

  // Initialize on mount
  useEffect(() => {
    refreshCompanies()
  }, [refreshCompanies])

  // Auto-redirect to /app if a company was auto-selected (single company, no children)
  useEffect(() => {
    if (!isLoading && activeCompanyId && activeCompanyType === 'parent' && view === 'parents') {
      const hasChildren = availableChildCompanies.some(c =>
        c.parent === activeCompanyId || (typeof c.parent === 'object' && c.parent.id === activeCompanyId)
      )
      // If parent company has no children and we're on the parents view, redirect to app
      if (!hasChildren && availableCompanies.length === 1) {
        navigateToApp()
      }
    }
  }, [isLoading, activeCompanyId, activeCompanyType, view, availableCompanies, availableChildCompanies])

  // Handle parent company selection
  const handleSelectParent = useCallback(async (parent: ParentCompany) => {
    setIsNavigating(true)
    try {
      await setParentCompany(parent.id)
      await setActiveCompany(parent.id, 'parent')

      // Check if parent has children
      const hasChildren = availableChildCompanies.some(c =>
        c.parent === parent.id || (typeof c.parent === 'object' && c.parent.id === parent.id)
      )

      if (hasChildren) {
        setView('children')
      } else {
        // No children, proceed to app
        navigateToApp()
      }
    } catch (error) {
      console.error('Failed to select parent company:', error)
    } finally {
      setIsNavigating(false)
    }
  }, [setParentCompany, setActiveCompany, availableChildCompanies])

  // Handle child company selection
  const handleSelectChild = useCallback(async (child: ChildCompany) => {
    setIsNavigating(true)
    try {
      await switchCompany(child.id, 'child')
      navigateToApp()
    } catch (error) {
      console.error('Failed to select child company:', error)
    } finally {
      setIsNavigating(false)
    }
  }, [switchCompany])

  // Continue with parent company (skip child selection)
  const handleContinueWithParent = useCallback(async () => {
    if (parentCompanyId && activeCompanyType === 'parent') {
      navigateToApp()
    }
  }, [parentCompanyId, activeCompanyType])

  // Navigate to accounting app
  const navigateToApp = () => {
    window.location.href = '/app'
  }

  // Go back to parent selection
  const handleBackToParents = () => {
    setView('parents')
  }

  // Open create parent modal
  const handleCreateParent = () => {
    setCreateParentModalOpen(true)
  }

  // Open create child modal
  const handleCreateChild = (parentId: string) => {
    setSelectedParentForChild(parentId)
    setCreateChildModalOpen(true)
  }

  // Handle successful company creation
  const handleCreateSuccess = async (company: Company) => {
    await refreshCompanies()
    if (company.type === 'central') {
      await setParentCompany(company.id)
      await setActiveCompany(company.id, 'parent')
      const hasChildren = availableChildCompanies.some(c =>
        c.parent === company.id || (typeof c.parent === 'object' && c.parent.id === company.id)
      )
      if (hasChildren) {
        setView('children')
      } else {
        navigateToApp()
      }
    } else {
      // Child company created - select it
      await switchCompany(company.id, 'child')
      navigateToApp()
    }
  }

  // Determine page title and description based on view
  const getPageContent = () => {
    switch (view) {
      case 'parents':
        return {
          title: 'Select Your Company',
          description: 'Choose a parent company to continue. You can also create a new one.',
          showBackButton: false,
        }
      case 'children':
        const parent = availableCompanies.find(p => p.id === parentCompanyId)
        return {
          title: parent ? `Select Branch for ${getDisplayName(parent)}` : 'Select Branch',
          description: 'Choose a child company (illaka) or continue with the parent company.',
          showBackButton: true,
        }
      case 'create-parent':
        return {
          title: 'Create Parent Company',
          description: 'Set up a new parent organization with its own accounting records.',
          showBackButton: true,
        }
      case 'create-child':
        const parentForChild = availableCompanies.find(p => p.id === selectedParentForChild)
        return {
          title: parentForChild ? `Create Branch for ${getDisplayName(parentForChild)}` : 'Create Branch',
          description: 'Add a new child company (illaka) under the selected parent.',
          showBackButton: true,
        }
    }
  }

  const { title, description, showBackButton } = getPageContent()

  // Empty state handling
  const hasNoCompanies = availableCompanies.length === 0

  if (hasNoCompanies && view === 'parents') {
    return (
      <div className="min-h-screen bg-stone-50 dark:bg-stone-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="text-center p-8 sm:p-12 bg-white dark:bg-stone-950 rounded-2xl border border-stone-200 dark:border-stone-800 shadow-sm">
            <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center">
              <Building2 className="w-8 h-8 text-stone-900 dark:text-stone-100" />
            </div>
            <h1 className="text-2xl font-bold text-stone-900 dark:text-white mb-2">No Companies Found</h1>
            <p className="text-stone-600 dark:text-stone-400 mb-8">
              You don't have access to any companies yet. Create your first parent company to get started.
            </p>
            <button
              onClick={handleCreateParent}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-xl transition-colors min-h-[48px]"
            >
              <Plus className="w-5 h-5" />
              Create Your First Company
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      {/* Header */}
      <header className="bg-white dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800 sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-18">
            <div className="flex items-center gap-3">
              {showBackButton && (
                <button
                  onClick={view === 'children' ? handleBackToParents : () => setView('parents')}
                  className="p-2 rounded-lg text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                  aria-label="Go back"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <div>
                <h1 className="text-lg sm:text-xl font-semibold text-stone-900 dark:text-white">{title}</h1>
                <p className="text-sm text-stone-500 dark:text-stone-400">{description}</p>
              </div>
            </div>

            {/* Create button in header for parents view */}
            {view === 'parents' && (
              <button
                onClick={handleCreateParent}
                className="inline-flex items-center gap-2 px-4 py-2 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-lg transition-colors min-h-[40px] text-sm"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Create Company</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Error Display */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-xl" role="alert">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0" />
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            </div>
          </div>
        )}

        {/* View: Parent Companies */}
        {view === 'parents' && (
          <CompanyHierarchy
            parentCompanies={availableCompanies}
            childCompanies={availableChildCompanies}
            selectedId={activeCompanyId}
            selectedType={activeCompanyType}
            onSelectParent={handleSelectParent}
            onSelectChild={() => {}}
            onCreateParent={handleCreateParent}
            onCreateChild={handleCreateChild}
            config={{
              mode: 'full-page',
              showSearch: true,
              showCreateButton: true,
              showHierarchy: true,
              allowParentSelection: true,
              allowChildSelection: false,
            }}
            isLoading={isLoading}
            error={error}
          />
        )}

        {/* View: Child Companies */}
        {view === 'children' && (
          <>
            {/* Parent Company Summary */}
            <div className="mb-6 p-4 bg-stone-50 dark:bg-stone-900/50 border border-stone-200 dark:border-stone-800 rounded-xl">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center">
                  <Building2 className="w-5 h-5 text-stone-900 dark:text-stone-100" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-stone-500 dark:text-stone-400">Selected Parent Company</p>
                  <p className="font-medium text-stone-900 dark:text-white truncate">
                    {getDisplayName(availableCompanies.find(p => p.id === parentCompanyId))}
                  </p>
                </div>
                <button
                  onClick={handleContinueWithParent}
                  disabled={isNavigating}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg transition-colors min-h-[40px] text-sm"
                >
                  <CheckCircle className="w-4 h-4" />
                  Continue with Parent
                </button>
              </div>
            </div>

            {/* Child Companies List */}
            <CompanyHierarchy
              parentCompanies={availableCompanies.filter(p => p.id === parentCompanyId)}
              childCompanies={availableChildCompanies.filter(c =>
                c.parent === parentCompanyId || (typeof c.parent === 'object' && c.parent.id === parentCompanyId)
              )}
              selectedId={activeCompanyId}
              selectedType={activeCompanyType}
              onSelectParent={() => {}}
              onSelectChild={handleSelectChild}
              onCreateParent={() => {}}
              onCreateChild={handleCreateChild}
              config={{
                mode: 'full-page',
                showSearch: true,
                showCreateButton: true,
                showHierarchy: false,
                allowParentSelection: false,
                allowChildSelection: true,
              }}
              isLoading={isLoading}
              error={error}
            />
          </>
        )}

        {/* View: Create Parent Company */}
        {view === 'create-parent' && (
          <CreateCompanyForm
            type="central"
            onSuccess={handleCreateSuccess}
            onCancel={() => setView('parents')}
          />
        )}

        {/* View: Create Child Company */}
        {view === 'create-child' && selectedParentForChild && (
          <CreateCompanyForm
            type="illaka"
            parentId={selectedParentForChild}
            onSuccess={handleCreateSuccess}
            onCancel={() => {
              setView('children')
              setSelectedParentForChild(null)
            }}
          />
        )}

        {/* Loading Overlay */}
        {isNavigating && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/80 dark:bg-stone-950/80">
            <div className="flex flex-col items-center gap-3 p-6 bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800 shadow-lg">
              <Loader2 className="w-8 h-8 animate-spin text-stone-900 dark:text-stone-100" />
              <p className="text-stone-700 dark:text-stone-300">Switching company...</p>
            </div>
          </div>
        )}
      </main>

      {/* Create Parent Modal */}
      <CreateCompanyModal
        isOpen={createParentModalOpen}
        onClose={() => setCreateParentModalOpen(false)}
        type="central"
        onSuccess={handleCreateSuccess}
      />

      {/* Create Child Modal */}
      <CreateCompanyModal
        isOpen={createChildModalOpen}
        onClose={() => {
          setCreateChildModalOpen(false)
          setSelectedParentForChild(null)
        }}
        type="illaka"
        parentId={selectedParentForChild || undefined}
        onSuccess={handleCreateSuccess}
      />
    </div>
  )
}