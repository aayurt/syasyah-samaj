/**
 * Setup Wizard Page
 *
 * Main wizard page that orchestrates the multi-step setup flow.
 * Uses the common CompanySelector components for company selection/creation.
 */

'use client'

import React, { useState, useCallback, useEffect } from 'react'
import { Building2, Loader2 } from 'lucide-react'
import { cn } from '@/utilities/ui'
import { useCompanyStore, useRefreshCompanies, useSetParentCompany, useSetActiveCompany, useSwitchCompany, useParentCompanyId, useActiveCompanyId, useActiveCompanyType, useActiveCompany, useAvailableCompanies, useAvailableChildCompanies, useCompanyLoading, useCompanyError } from '../store/companyStore'
import type { ParentCompany, ChildCompany, Company } from '../types/company.types'
import { CompanySelectionStep } from '../components/SetupWizardSteps'
import { ConfigurationStep } from '../components/SetupWizardSteps'
import { CompleteStep } from '../components/SetupWizardSteps'
import { CreateCompanyForm } from '../components/CreateCompanyForm'

export type SetupWizardStep = 'company-selection' | 'configuration' | 'complete'

export function SetupWizardPage() {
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

  const [step, setStep] = useState<SetupWizardStep>('company-selection')
  const [selectedParentId, setSelectedParentId] = useState<string | null>(parentCompanyId)
  const [selectedChildId, setSelectedChildId] = useState<string | null>(
    activeCompanyType === 'child' ? activeCompanyId : null
  )
  const [isNavigating, setIsNavigating] = useState(false)
  const [createParentModalOpen, setCreateParentModalOpen] = useState(false)
  const [createChildModalOpen, setCreateChildModalOpen] = useState<string | null>(null)

  // Initialize on mount
  useEffect(() => {
    refreshCompanies()
  }, [refreshCompanies])

  // Sync with store when parent company changes externally
  useEffect(() => {
    if (parentCompanyId && parentCompanyId !== selectedParentId) {
      setSelectedParentId(parentCompanyId)
    }
  }, [parentCompanyId, selectedParentId])

  // Sync with store when active company changes externally
  useEffect(() => {
    if (activeCompanyType === 'child' && activeCompanyId && activeCompanyId !== selectedChildId) {
      setSelectedChildId(activeCompanyId)
    } else if (activeCompanyType === 'parent' && selectedChildId) {
      setSelectedChildId(null)
    }
  }, [activeCompanyId, activeCompanyType, selectedChildId])

  // Get current parent company
  const currentParent = availableCompanies.find(p => p.id === selectedParentId)

  // Get current child company
  const currentChild = availableChildCompanies.find(c => c.id === selectedChildId)

  // Check if parent has children
  const hasChildren = availableChildCompanies.some(c =>
    c.parent === selectedParentId || (typeof c.parent === 'object' && c.parent.id === selectedParentId)
  )

  // Filter child companies for current parent
  const currentParentChildren = availableChildCompanies.filter(c =>
    c.parent === selectedParentId || (typeof c.parent === 'object' && c.parent.id === selectedParentId)
  )

  // Handle parent company selection
  const handleSelectParent = useCallback(async (parent: ParentCompany) => {
    setIsNavigating(true)
    try {
      await setParentCompany(parent.id)
      await setActiveCompany(parent.id, 'parent')
      setSelectedParentId(parent.id)
      setSelectedChildId(null)
    } catch (error) {
      console.error('Failed to select parent company:', error)
    } finally {
      setIsNavigating(false)
    }
  }, [setParentCompany, setActiveCompany])

  // Handle child company selection
  const handleSelectChild = useCallback(async (child: ChildCompany) => {
    setIsNavigating(true)
    try {
      await switchCompany(child.id, 'child')
      setSelectedChildId(child.id)
    } catch (error) {
      console.error('Failed to select child company:', error)
    } finally {
      setIsNavigating(false)
    }
  }, [switchCompany])

  // Handle child company creation
  const handleCreateChild = useCallback((parentId: string) => {
    setCreateChildModalOpen(parentId)
  }, [])

  // Handle parent company creation
  const handleCreateParent = useCallback(() => {
    setCreateParentModalOpen(true)
  }, [])

  // Handle successful company creation
  const handleCreateSuccess = useCallback(async (company: Company) => {
    await refreshCompanies()
    if (company.type === 'central') {
      await setParentCompany(company.id)
      await setActiveCompany(company.id, 'parent')
      setSelectedParentId(company.id)
      setSelectedChildId(null)
    } else {
      await switchCompany(company.id, 'child')
      setSelectedChildId(company.id)
    }
  }, [refreshCompanies, setParentCompany, setActiveCompany, switchCompany])

  // Navigation handlers
  const handleNext = useCallback(() => {
    if (step === 'company-selection' && selectedParentId) {
      setStep('configuration')
    } else if (step === 'configuration') {
      setStep('complete')
    }
  }, [step, selectedParentId])

  const handleBack = useCallback(() => {
    if (step === 'configuration') {
      setStep('company-selection')
    } else if (step === 'complete') {
      setStep('configuration')
    }
  }, [step])

  const handleRestart = useCallback(() => {
    setStep('company-selection')
    setSelectedParentId(null)
    setSelectedChildId(null)
  }, [])

  const handleProceedToApp = useCallback(() => {
    window.location.href = '/app'
  }, [])

  // Determine if we can proceed from company selection step
  const canProceedFromCompanySelection = selectedParentId !== null

  // Determine if we can proceed from configuration step
  const canProceedFromConfiguration = !hasChildren || selectedChildId !== null

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      {/* Header */}
      <header className="bg-white dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800 sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-18">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center">
                <Building2 className="w-5 h-5 text-stone-900 dark:text-stone-100" />
              </div>
              <div>
                <h1 className="text-lg sm:text-xl font-semibold text-stone-900 dark:text-white">Setup Wizard</h1>
                <p className="text-sm text-stone-500 dark:text-stone-400">Configure your company</p>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Error Display */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-xl" role="alert">
            <div className="flex items-center gap-3">
              <svg className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            </div>
          </div>
        )}

        {/* Step Content */}
        {step === 'company-selection' && (
          <CompanySelectionStep
            parentCompanies={availableCompanies}
            childCompanies={availableChildCompanies}
            selectedParentId={selectedParentId}
            selectedChildId={selectedChildId}
            onSelectParent={handleSelectParent}
            onSelectChild={handleSelectChild}
            onCreateParent={handleCreateParent}
            onCreateChild={handleCreateChild}
            onNext={handleNext}
            isLoading={isLoading}
            error={error}
          />
        )}

        {step === 'configuration' && (
          <ConfigurationStep
            parentCompany={currentParent || null}
            childCompanies={currentParentChildren}
            selectedChildId={selectedChildId}
            onSelectChild={handleSelectChild}
            onCreateChild={handleCreateChild}
            onBack={handleBack}
            onNext={handleNext}
            onComplete={handleNext}
            isLoading={isLoading}
            hasChildren={hasChildren}
          />
        )}

        {step === 'complete' && (
          <CompleteStep
            parentCompany={currentParent || null}
            childCompany={currentChild || null}
            onRestart={handleRestart}
            onProceedToApp={handleProceedToApp}
          />
        )}

        {/* Create Parent Modal */}
        {createParentModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-in fade-in-0 duration-200" role="dialog" aria-modal="true" aria-labelledby="create-parent-title">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-stone-950 rounded-xl shadow-xl animate-in zoom-in-95 slide-in-from-bottom-2 duration-200">
              <CreateCompanyForm
                type="central"
                isModal={true}
                onSuccess={handleCreateSuccess}
                onCancel={() => setCreateParentModalOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Create Child Modals */}
        {createChildModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-in fade-in-0 duration-200" role="dialog" aria-modal="true" aria-labelledby="create-child-title">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-stone-950 rounded-xl shadow-xl animate-in zoom-in-95 slide-in-from-bottom-2 duration-200">
              <CreateCompanyForm
                type="illaka"
                parentId={createChildModalOpen}
                isModal={true}
                onSuccess={handleCreateSuccess}
                onCancel={() => setCreateChildModalOpen(null)}
              />
            </div>
          </div>
        )}

        {/* Loading Overlay */}
        {isNavigating && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/80 dark:bg-stone-950/80">
            <div className="flex flex-col items-center gap-3 p-6 bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800 shadow-lg">
              <Loader2 className="w-8 h-8 animate-spin text-stone-900 dark:text-stone-100" />
              <p className="text-stone-700 dark:text-stone-300">Processing...</p>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}