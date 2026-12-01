'use client'

import React, { Suspense, lazy, useEffect, useState } from 'react'
import { cn } from '@/utilities/ui'
import { Loader2, Building2 } from 'lucide-react'
import { useCompanyStore, useActiveCompany, useActiveCompanyId, useParentCompanyId, useActiveCompanyType } from '@/features/company/store/companyStore'

// Lazy load the billing SPA - this will be a separate chunk
const BillingApp = lazy(() => import('@/components/accounting/BillingAppWrapper').then(module => ({ default: module.BillingAppWrapper })))

interface AccountingLayoutProps {
  children: React.ReactNode
}

export function AccountingLayout({ children }: AccountingLayoutProps) {
  const activeCompany = useActiveCompany()
  const activeCompanyId = useActiveCompanyId()
  const parentCompanyId = useParentCompanyId()
  const activeCompanyType = useActiveCompanyType()
  const [isReady, setIsReady] = useState(false)
  const [showCompanyRequired, setShowCompanyRequired] = useState(false)

  // Check if company context is established
  useEffect(() => {
    if (activeCompanyId && activeCompany) {
      setIsReady(true)
      setShowCompanyRequired(false)
    } else {
      setIsReady(false)
      setShowCompanyRequired(true)
    }
  }, [activeCompanyId, activeCompany])

  if (showCompanyRequired) {
    return (
      <div className="min-h-screen bg-stone-50 dark:bg-stone-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="text-center p-8 sm:p-12 bg-white dark:bg-stone-950 rounded-2xl border border-stone-200 dark:border-stone-800 shadow-sm">
            <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-amber-100 dark:bg-amber-950/30 flex items-center justify-center">
              <Building2 className="w-8 h-8 text-amber-600 dark:text-amber-400" />
            </div>
            <h1 className="text-2xl font-bold text-stone-900 dark:text-white mb-2">Company Required</h1>
            <p className="text-stone-600 dark:text-stone-400 mb-8">
              No active company selected. Please select a company to access the accounting system.
            </p>
            <a
              href="/select-company"
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-xl transition-colors min-h-[48px]"
            >
              Select Company
            </a>
          </div>
        </div>
      </div>
    )
  }

  if (!isReady) {
    return (
      <div className="min-h-screen bg-stone-50 dark:bg-stone-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 p-6 bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800 shadow-lg">
          <Loader2 className="w-8 h-8 animate-spin text-stone-900 dark:text-stone-100" />
          <p className="text-stone-700 dark:text-stone-300">Initializing company context...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center">
          <div className="flex flex-col items-center gap-3 p-6 bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800 shadow-lg">
            <Loader2 className="w-8 h-8 animate-spin text-stone-900 dark:text-stone-100" />
            <p className="text-stone-700 dark:text-stone-300">Loading accounting application...</p>
          </div>
        </div>
      }>
        <BillingApp />
      </Suspense>
    </div>
  )
}