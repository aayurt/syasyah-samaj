/**
 * Setup Wizard Step Components
 *
 * Individual step components for the Setup Wizard flow.
 * Uses the common CompanySelector components for company selection/creation.
 */

'use client'

import React, { useState, useCallback } from 'react'
import { Building2, Building, CheckCircle, Loader2, ArrowRight, ArrowLeft, AlertCircle } from 'lucide-react'
import { cn } from '@/utilities/ui'
import { CompanyHierarchy } from './CompanyHierarchy'
import { CreateCompanyForm } from './CreateCompanyForm'
import type { ParentCompany, ChildCompany, CompanySelectorConfig } from '../types/company.types'

// Step 1: Company Selection
interface CompanySelectionStepProps {
  parentCompanies: ParentCompany[]
  childCompanies: ChildCompany[]
  selectedParentId: string | null
  selectedChildId: string | null
  onSelectParent: (company: ParentCompany) => void
  onSelectChild: (company: ChildCompany) => void
  onCreateParent: () => void
  onCreateChild: (parentId: string) => void
  onNext: () => void
  isLoading?: boolean
  error?: string | null
}

export function CompanySelectionStep({
  parentCompanies,
  childCompanies,
  selectedParentId,
  selectedChildId,
  onSelectParent,
  onSelectChild,
  onCreateParent,
  onCreateChild,
  onNext,
  isLoading,
  error,
}: CompanySelectionStepProps) {
  const [showCreateParent, setShowCreateParent] = useState(false)
  const [showCreateChild, setShowCreateChild] = useState<string | null>(null)

  const handleBack = () => {
    // No back from first step
  }

  const handleNext = () => {
    if (selectedParentId) {
      onNext()
    }
  }

  const canProceed = selectedParentId !== null

  return (
    <div className="space-y-6">
      {/* Progress Indicator */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-stone-900 text-white'
          )}>
            1
          </div>
          <span className="text-sm font-medium text-stone-900 dark:text-white">Company Selection</span>
        </div>
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'border-2 border-stone-300 dark:border-stone-700 text-stone-400 dark:text-stone-500'
          )}>
            2
          </div>
          <span className="text-sm text-stone-500 dark:text-stone-400">Configuration</span>
        </div>
      </div>

      {/* Header */}
      <div className="text-center">
        <h2 className="text-2xl font-bold text-stone-900 dark:text-white mb-2">
          Select Your Company
        </h2>
        <p className="text-stone-600 dark:text-stone-400">
          Choose an existing parent company or create a new one to begin setup.
        </p>
      </div>

      {/* Error Display */}
      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-xl" role="alert">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0" />
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          </div>
        </div>
      )}

      {/* Company Hierarchy */}
      <CompanyHierarchy
        parentCompanies={parentCompanies}
        childCompanies={childCompanies}
        selectedId={selectedParentId}
        selectedType={selectedParentId ? 'parent' : null}
        onSelectParent={onSelectParent}
        onSelectChild={onSelectChild}
        onCreateParent={() => setShowCreateParent(true)}
        onCreateChild={onCreateChild}
        config={{
          mode: 'embedded',
          showSearch: true,
          showCreateButton: true,
          showHierarchy: true,
          allowParentSelection: true,
          allowChildSelection: false,
        }}
        isLoading={isLoading}
        error={error}
      />

      {/* Create Parent Modal */}
      {showCreateParent && (
        <CreateCompanyForm
          type="central"
          isModal={true}
          onSuccess={() => setShowCreateParent(false)}
          onCancel={() => setShowCreateParent(false)}
        />
      )}

      {/* Create Child Modals */}
      {showCreateChild && (
        <CreateCompanyForm
          type="illaka"
          parentId={showCreateChild}
          isModal={true}
          onSuccess={() => setShowCreateChild(null)}
          onCancel={() => setShowCreateChild(null)}
        />
      )}

      {/* Navigation */}
      <div className="flex justify-end gap-3 pt-4 border-t border-stone-200 dark:border-stone-800">
        <button
          type="button"
          onClick={handleNext}
          disabled={!canProceed || isLoading}
          className={cn(
            'inline-flex items-center gap-2 px-6 py-3',
            'rounded-xl',
            'text-sm font-medium',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[48px]',
            canProceed
              ? 'bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900'
              : 'bg-stone-200 text-stone-400 dark:bg-stone-800 dark:text-stone-500 cursor-not-allowed'
          )}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading...</span>
            </>
          ) : (
            <>
              <span>Next</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </div>
  )
}

// Step 2: Configuration
interface ConfigurationStepProps {
  parentCompany: ParentCompany | null
  childCompanies: ChildCompany[]
  selectedChildId: string | null
  onSelectChild: (company: ChildCompany) => void
  onCreateChild: (parentId: string) => void
  onBack: () => void
  onNext: () => void
  onComplete: () => void
  isLoading?: boolean
  hasChildren: boolean
}

export function ConfigurationStep({
  parentCompany,
  childCompanies,
  selectedChildId,
  onSelectChild,
  onCreateChild,
  onBack,
  onNext,
  onComplete,
  isLoading,
  hasChildren,
}: ConfigurationStepProps) {
  const [showCreateChild, setShowCreateChild] = useState<string | null>(null)

  const handleBack = () => onBack()
  const handleNext = () => {
    if (hasChildren) {
      if (selectedChildId) {
        onComplete()
      } else {
        onNext()
      }
    } else {
      onComplete()
    }
  }

  const canProceed = !hasChildren || selectedChildId !== null

  if (!parentCompany) {
    return (
      <div className="text-center py-12">
        <Building2 className="w-12 h-12 mx-auto text-stone-300 dark:text-stone-600 mb-4" />
        <h3 className="text-lg font-medium text-stone-900 dark:text-white mb-2">No Company Selected</h3>
        <p className="text-stone-500 dark:text-stone-400">Please select a parent company first.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Progress Indicator */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-stone-900 text-white'
          )}>
            <CheckCircle className="w-4 h-4" />
          </div>
          <span className="text-sm font-medium text-stone-900 dark:text-white">Company Selection</span>
        </div>
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-stone-900 text-white'
          )}>
            2
          </div>
          <span className="text-sm font-medium text-stone-900 dark:text-white">Configuration</span>
        </div>
      </div>

      {/* Parent Company Summary */}
      <div className="p-4 bg-stone-50 dark:bg-stone-900/50 border border-stone-200 dark:border-stone-800 rounded-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center">
            <Building2 className="w-5 h-5 text-stone-900 dark:text-stone-100" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm text-stone-500 dark:text-stone-400">Selected Parent Company</p>
            <p className="font-medium text-stone-900 dark:text-white truncate">
              {typeof parentCompany.name === 'string' ? parentCompany.name : parentCompany.name?.en || parentCompany.name?.ne || 'Unnamed'}
            </p>
            {parentCompany.code && (
              <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{parentCompany.code}</p>
            )}
          </div>
        </div>
      </div>

      {hasChildren && childCompanies.length > 0 && (
        <>
          <div>
            <h3 className="text-lg font-medium text-stone-900 dark:text-white mb-4">
              Select Branch (Illaka) <span className="text-sm font-normal text-stone-500 dark:text-stone-400">(Optional)</span>
            </h3>
            <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
              Choose a child company to operate under, or continue with the parent company directly.
            </p>

            <CompanyHierarchy
              parentCompanies={[parentCompany]}
              childCompanies={childCompanies}
              selectedId={selectedChildId}
              selectedType={selectedChildId ? 'child' : null}
              onSelectParent={() => {}}
              onSelectChild={onSelectChild}
              onCreateParent={() => {}}
              onCreateChild={onCreateChild}
              config={{
                mode: 'embedded',
                showSearch: true,
                showCreateButton: true,
                showHierarchy: false,
                allowParentSelection: false,
                allowChildSelection: true,
              }}
              isLoading={isLoading}
            />
          </div>

          {/* Create Child Modal */}
          {showCreateChild && (
            <CreateCompanyForm
              type="illaka"
              parentId={showCreateChild}
              isModal={true}
              onSuccess={() => setShowCreateChild(null)}
              onCancel={() => setShowCreateChild(null)}
            />
          )}
        </>
      )}

      {!hasChildren && (
        <div className="p-6 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 rounded-xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/50 flex items-center justify-center">
              <CheckCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h4 className="font-medium text-emerald-900 dark:text-emerald-100">No Branches Configured</h4>
              <p className="text-sm text-emerald-700 dark:text-emerald-300">
                This parent company has no child companies. You can proceed directly to complete setup.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation */}
      <div className="flex justify-between pt-4 border-t border-stone-200 dark:border-stone-800">
        <button
          type="button"
          onClick={handleBack}
          className={cn(
            'inline-flex items-center gap-2 px-4 py-2.5',
            'border border-stone-200 dark:border-stone-700',
            'rounded-lg',
            'text-sm font-medium text-stone-700 dark:text-stone-300',
            'hover:bg-stone-50 dark:hover:bg-stone-900/50',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[44px]'
          )}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <button
          type="button"
          onClick={handleNext}
          disabled={!canProceed || isLoading}
          className={cn(
            'inline-flex items-center gap-2 px-6 py-3',
            'rounded-xl',
            'text-sm font-medium',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[48px]',
            canProceed
              ? hasChildren
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900'
              : 'bg-stone-200 text-stone-400 dark:bg-stone-800 dark:text-stone-500 cursor-not-allowed'
          )}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading...</span>
            </>
          ) : hasChildren ? (
            <>
              <span>Complete Setup</span>
              <CheckCircle className="w-4 h-4" />
            </>
          ) : (
            <>
              <span>Complete Setup</span>
              <CheckCircle className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </div>
  )
}

// Step 3: Complete
interface CompleteStepProps {
  parentCompany: ParentCompany | null
  childCompany: ChildCompany | null
  onRestart: () => void
  onProceedToApp: () => void
}

export function CompleteStep({
  parentCompany,
  childCompany,
  onRestart,
  onProceedToApp,
}: CompleteStepProps) {
  const activeCompany = childCompany || parentCompany

  return (
    <div className="space-y-6 text-center">
      {/* Progress Indicator - All Complete */}
      <div className="flex items-center justify-center gap-2">
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-stone-900 text-white'
          )}>
            <CheckCircle className="w-4 h-4" />
          </div>
          <span className="text-sm font-medium text-stone-900 dark:text-white">Company Selection</span>
        </div>
        <div className="w-16 h-0.5 bg-stone-900 dark:bg-stone-100" />
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-stone-900 text-white'
          )}>
            <CheckCircle className="w-4 h-4" />
          </div>
          <span className="text-sm font-medium text-stone-900 dark:text-white">Configuration</span>
        </div>
        <div className="w-16 h-0.5 bg-stone-900 dark:bg-stone-100" />
        <div className="flex items-center gap-2">
          <div className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium',
            'bg-emerald-600 text-white'
          )}>
            <CheckCircle className="w-4 h-4" />
          </div>
          <span className="text-sm font-medium text-emerald-900 dark:text-emerald-100">Complete</span>
        </div>
      </div>

      {/* Success State */}
      <div className="p-8 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 rounded-2xl">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-emerald-100 dark:bg-emerald-950/50 flex items-center justify-center">
          <CheckCircle className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
        </div>
        <h2 className="text-2xl font-bold text-emerald-900 dark:text-emerald-100 mb-2">Setup Complete!</h2>
        <p className="text-emerald-700 dark:text-emerald-300 mb-6">
          Your company has been configured and is ready to use.
        </p>

        {/* Selected Company Summary */}
        {activeCompany && (
          <div className="inline-flex items-center gap-3 p-4 bg-white dark:bg-stone-950 border border-emerald-200 dark:border-emerald-900 rounded-xl text-left max-w-md">
            <div className={cn(
              'w-12 h-12 rounded-xl flex items-center justify-center text-xl flex-shrink-0',
              childCompany ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
            )}>
              {childCompany ? <Building className="w-6 h-6" /> : <Building2 className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <p className="font-medium text-stone-900 dark:text-white truncate">
                {typeof activeCompany.name === 'string' ? activeCompany.name : activeCompany.name?.en || activeCompany.name?.ne || 'Unnamed'}
              </p>
              <p className="text-sm text-stone-500 dark:text-stone-400">
                {childCompany ? 'Child Company (Illaka)' : 'Parent Company'}
              </p>
              {activeCompany.code && (
                <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{activeCompany.code}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex justify-center gap-3">
        <button
          type="button"
          onClick={onRestart}
          className={cn(
            'inline-flex items-center gap-2 px-6 py-3',
            'border border-stone-200 dark:border-stone-700',
            'rounded-xl',
            'text-sm font-medium text-stone-700 dark:text-stone-300',
            'hover:bg-stone-50 dark:hover:bg-stone-900/50',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[48px]'
          )}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Start Over</span>
        </button>

        <button
          type="button"
          onClick={onProceedToApp}
          className={cn(
            'inline-flex items-center gap-2 px-6 py-3',
            'bg-emerald-600 hover:bg-emerald-700 text-white',
            'rounded-xl',
            'text-sm font-medium',
            'focus:outline-none focus:ring-2 focus:ring-emerald-500',
            'transition-colors min-h-[48px]'
          )}
        >
          <span>Proceed to App</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}