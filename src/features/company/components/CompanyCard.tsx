/**
 * Company Card Component
 * 
 * Reusable card for displaying company information in selectors.
 * Supports parent and child companies with different visual treatments.
 */

'use client'

import React from 'react'
import { Building2, Building, ChevronRight, CheckCircle, AlertCircle, Loader2 } from 'lucide-react'
import { cn } from '@/utilities/ui'
import type { Company, ParentCompany, ChildCompany } from '../types/company.types'

interface CompanyCardProps {
  company: Company
  type: 'parent' | 'child'
  isSelected: boolean
  isLoading?: boolean
  showChildCount?: boolean
  showAccountingStatus?: boolean
  onClick: () => void
  onExpand?: () => void
  hasChildren?: boolean
  className?: string
}

export function CompanyCard({
  company,
  type,
  isSelected,
  isLoading,
  showChildCount = true,
  showAccountingStatus = true,
  onClick,
  onExpand,
  hasChildren,
  className,
}: CompanyCardProps) {
  const isParent = type === 'parent'
  const parentCompany = company as ParentCompany
  const childCompany = company as ChildCompany

  // Determine accounting readiness
  const accountingReady = isParent 
    ? parentCompany.accountingReady 
    : childCompany.accountingReady ?? parentCompany.accountingReady
  
  const accountGroupsConfigured = isParent
    ? parentCompany.accountGroupsConfigured
    : childCompany.accountGroupsConfigured ?? parentCompany.accountGroupsConfigured
  
  const chartOfAccountsConfigured = isParent
    ? parentCompany.chartOfAccountsConfigured
    : childCompany.chartOfAccountsConfigured ?? parentCompany.chartOfAccountsConfigured
  
  const fiscalYearConfigured = isParent
    ? parentCompany.fiscalYearConfigured
    : childCompany.fiscalYearConfigured ?? parentCompany.fiscalYearConfigured

  const name = typeof company.name === 'string' ? company.name : company.name?.en || company.name?.ne || 'Unnamed'

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isLoading}
      className={cn(
        'relative w-full p-4 sm:p-5 text-left transition-all duration-200',
        'border-2 rounded-xl',
        'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
        isSelected
          ? 'border-stone-900 bg-stone-50 dark:border-stone-100 dark:bg-stone-900/50 shadow-sm ring-1 ring-stone-900 dark:ring-stone-100'
          : 'border-stone-200 bg-white hover:border-stone-400 hover:bg-stone-50 dark:border-stone-800 dark:bg-stone-900/60 dark:hover:border-stone-700 dark:hover:bg-stone-800/80',
        isLoading && 'opacity-50 cursor-wait',
        className
      )}
    >
      {isLoading && (
        <div className="absolute inset-0 bg-white/80 dark:bg-stone-900/80 rounded-xl flex items-center justify-center z-10">
          <Loader2 className="w-6 h-6 animate-spin text-stone-900 dark:text-stone-100" />
        </div>
      )}

      <div className="relative flex items-start gap-4">
        {/* Company Icon / Avatar */}
        <div className={cn(
          'flex-shrink-0 w-12 h-12 rounded-xl flex items-center justify-center text-2xl',
          isParent
            ? 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
            : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
        )}>
          {isParent ? <Building2 className="w-7 h-7" /> : <Building className="w-7 h-7" />}
        </div>

        {/* Company Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className={cn(
                'font-semibold text-sm sm:text-base truncate',
                isSelected ? 'text-stone-950 dark:text-white' : 'text-stone-900 dark:text-stone-100'
              )}>
                {name}
              </h3>
              
              {company.code && (
                <span className={cn(
                  'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-medium',
                  isSelected ? 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300' : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                )}>
                  {company.code}
                </span>
              )}

              {company.slug && (
                <p className={cn(
                  'mt-1 text-[11px] font-mono truncate',
                  isSelected ? 'text-stone-500 dark:text-stone-400' : 'text-stone-400 dark:text-stone-500'
                )}>
                  {company.slug}
                </p>
              )}
            </div>

            {/* Selection indicator / expand button */}
            <div className="flex items-center gap-2">
              {hasChildren && onExpand && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onExpand(); }}
                  className={cn(
                    'p-1.5 rounded-lg transition-colors',
                    isSelected ? 'text-stone-900 dark:text-stone-100 hover:bg-stone-200 dark:hover:bg-stone-800' : 'text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800'
                  )}
                  aria-label="Expand company"
                >
                  <ChevronRight className={cn('w-4 h-4 transition-transform', isSelected && 'rotate-90')} />
                </button>
              )}
              
              {isSelected && (
                <CheckCircle className="w-5 h-5 text-stone-900 dark:text-stone-100 flex-shrink-0" />
              )}
            </div>
          </div>

          {/* Child count / Accounting status */}
          {(showChildCount && isParent && parentCompany.childCount !== undefined) || (showAccountingStatus && (accountGroupsConfigured !== undefined || chartOfAccountsConfigured !== undefined || fiscalYearConfigured !== undefined))} && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
              {showChildCount && isParent && parentCompany.childCount !== undefined && (
                <span className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded',
                  isSelected ? 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300' : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                )}>
                  <Building className="w-3 h-3" />
                  {parentCompany.childCount} {parentCompany.childCount === 1 ? 'Child' : 'Children'}
                </span>
              )}

              {showAccountingStatus && (
                <>
                  {accountGroupsConfigured !== undefined && (
                    <span className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded',
                      accountGroupsConfigured 
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                    )}>
                      <CheckCircle className={cn('w-3 h-3', accountGroupsConfigured ? 'text-emerald-600' : 'text-amber-600')} />
                      Account Groups
                    </span>
                  )}
                  {chartOfAccountsConfigured !== undefined && (
                    <span className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded',
                      chartOfAccountsConfigured 
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                    )}>
                      <CheckCircle className={cn('w-3 h-3', chartOfAccountsConfigured ? 'text-emerald-600' : 'text-amber-600')} />
                      Chart of Accounts
                    </span>
                  )}
                  {fiscalYearConfigured !== undefined && (
                    <span className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded',
                      fiscalYearConfigured 
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                    )}>
                      <CheckCircle className={cn('w-3 h-3', fiscalYearConfigured ? 'text-emerald-600' : 'text-amber-600')} />
                      Fiscal Year
                    </span>
                  )}
                  {accountingReady !== undefined && accountingReady && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <CheckCircle className="w-3 h-3 text-emerald-600" />
                      Ready
                    </span>
                  )}
                </>
              )}
            </div>

          {/* Contact info */}
          {company.contactInfo?.email && (
            <p className={cn('mt-2 text-[11px] truncate', isSelected ? 'text-stone-500 dark:text-stone-400' : 'text-stone-400 dark:text-stone-500')}>
              {company.contactInfo.email}
            </p>
          )}
        </div>
      </div>

      {/* Selected border accent */}
      {isSelected && (
        <div className="absolute inset-0 border-2 border-stone-900 dark:border-stone-100 rounded-xl pointer-events-none" />
      )}
    </button>
  )
}

/**
 * Compact Company Card for dropdown/switcher
 */
export function CompactCompanyCard({
  company,
  type,
  isSelected,
  onClick,
  className,
}: {
  company: Company
  type: 'parent' | 'child'
  isSelected: boolean
  onClick: () => void
  className?: string
}) {
  const isParent = type === 'parent'
  const name = typeof company.name === 'string' ? company.name : company.name?.en || company.name?.ne || 'Unnamed'

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'w-full px-3 py-2.5 text-left transition-colors rounded-lg',
        'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
        isSelected
          ? 'bg-stone-100 text-stone-950 dark:bg-stone-800 dark:text-white'
          : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800',
        className
      )}
    >
      <div className="flex items-center gap-3">
        <div className={cn(
          'w-8 h-8 rounded-lg flex items-center justify-center text-lg flex-shrink-0',
          isParent
            ? 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
            : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
        )}>
          {isParent ? <Building2 className="w-5 h-5" /> : <Building className="w-5 h-5" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-sm truncate">{name}</p>
          {company.code && (
            <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{company.code}</p>
          )}
        </div>
        {isSelected && <CheckCircle className="w-4 h-4 text-stone-900 dark:text-stone-100 flex-shrink-0" />}
      </div>
    </button>
  )
}