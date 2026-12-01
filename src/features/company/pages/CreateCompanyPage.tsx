/**
 * Create Company Page
 *
 * Standalone page for creating a parent or child company.
 * Can be used in Setup Wizard or as a dedicated route.
 */

'use client'

import React, { useState, useEffect } from 'react'
import { ArrowLeft, Loader2, CheckCircle } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { cn } from '@/utilities/ui'
import { CreateCompanyForm, type CreateCompanyFormProps } from '../components/CreateCompanyForm'
import { useCompanyStore, useRefreshCompanies } from '../store/companyStore'
import type { CompanyType } from '../types/company.types'

interface CreateCompanyPageProps {
  /** Type of company to create */
  type?: CompanyType
  /** Parent company ID (required for child companies) */
  parentId?: string
  /** Callback when company is created successfully */
  onSuccess?: (company: any) => void
  /** Callback when form is cancelled */
  onCancel?: () => void
  /** Whether to show as embedded (no full page layout) */
  embedded?: boolean
}

export function CreateCompanyPage({
  type: initialType,
  parentId: initialParentId,
  onSuccess,
  onCancel,
  embedded = false,
}: CreateCompanyPageProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const refreshCompanies = useRefreshCompanies()

  // Get type and parentId from URL params if not provided
  const type = (initialType || (searchParams.get('type') as CompanyType) || 'central') as CompanyType
  const parentId = initialParentId || searchParams.get('parentId') || undefined

  const isParent = type === 'central'
  const [formCompleted, setFormCompleted] = useState(false)

  // Handle successful creation
  const handleCreateSuccess = async (company: any) => {
    setFormCompleted(true)
    await refreshCompanies()
    onSuccess?.(company)

    // Navigate based on context
    if (!embedded) {
      if (isParent) {
        // For parent company, go to select company page to choose children or continue
        router.push('/select-company')
      } else {
        // For child company, go directly to app
        router.push('/app')
      }
    }
  }

  // Handle cancel
  const handleCancel = () => {
    if (embedded) {
      onCancel?.()
    } else {
      router.back()
    }
  }

  // Page content
  const pageContent = (
    <CreateCompanyForm
      type={type}
      parentId={parentId}
      onSuccess={handleCreateSuccess}
      onCancel={handleCancel}
      isModal={false}
    />
  )

  if (embedded) {
    return <>{pageContent}</>
  }

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      {/* Header */}
      <header className="bg-white dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-18">
            <div className="flex items-center gap-3">
              <button
                onClick={handleCancel}
                className="p-2 rounded-lg text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                aria-label="Go back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h1 className="text-lg sm:text-xl font-semibold text-stone-900 dark:text-white">
                  {isParent ? 'Create Parent Company' : 'Create Child Company'}
                </h1>
                <p className="text-sm text-stone-500 dark:text-stone-400">
                  {isParent
                    ? 'Set up a new parent organization with its own accounting records.'
                    : 'Add a new branch/illaka under the selected parent company.'}
                </p>
              </div>
            </div>

            {/* Progress indicator */}
            <div className="flex items-center gap-2">
              <div className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors',
                'bg-stone-900 text-white'
              )}>
                1
              </div>
              <div className="hidden sm:block w-12 h-0.5 bg-stone-200 dark:bg-stone-800" />
              <div className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors',
                formCompleted ? 'bg-emerald-600 text-white' : 'bg-stone-200 dark:bg-stone-800 text-stone-500 dark:text-stone-400'
              )}>
                {formCompleted ? <CheckCircle className="w-5 h-5" /> : 2}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {pageContent}
      </main>
    </div>
  )
}

/**
 * CreateCompanyPage with URL-based configuration
 * Reads type and parentId from search params
 */
export function CreateCompanyPageFromParams() {
  const searchParams = useSearchParams()
  const type = (searchParams.get('type') as CompanyType) || 'central'
  const parentId = searchParams.get('parentId') || undefined

  return <CreateCompanyPage type={type} parentId={parentId} />
}