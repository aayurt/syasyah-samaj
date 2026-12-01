/**
 * Company List Component
 * 
 * Reusable list component for displaying companies with selection support.
 * Handles parent companies, child companies, and mixed views.
 */

'use client'

import React, { useMemo } from 'react'
import { CompanyCard } from './CompanyCard'
import { CompanySearch } from './CompanySearch'
import { Building2, Building, Plus, Loader2 } from 'lucide-react'
import { cn } from '@/utilities/ui'
import type { Company, ParentCompany, ChildCompany, CompanySelectorConfig } from '../types/company.types'

interface CompanyListProps {
  companies: Company[]
  childCompanies?: ChildCompany[]
  type: 'parent' | 'child' | 'mixed'
  selectedId: string | null
  onSelect: (company: Company, type: 'parent' | 'child') => void
  onCreate?: () => void
  onExpandParent?: (parentId: string) => void
  expandedParentId?: string | null
  config?: CompanySelectorConfig
  isLoading?: boolean
  error?: string | null
  emptyMessage?: string
  className?: string
}

export function CompanyList({
  companies,
  childCompanies = [],
  type,
  selectedId,
  onSelect,
  onCreate,
  onExpandParent,
  expandedParentId,
  config,
  isLoading,
  error,
  emptyMessage,
  className,
}: CompanyListProps) {
  const showSearch = config?.showSearch ?? true
  const showCreateButton = config?.showCreateButton ?? true
  const showHierarchy = config?.showHierarchy ?? true
  const mode = config?.mode ?? 'full-page'

  // Filter companies based on search (handled by parent)
  const displayCompanies = useMemo(() => {
    if (type === 'parent') {
      return companies as ParentCompany[]
    }
    if (type === 'child') {
      return childCompanies
    }
    // Mixed: show parents with their children
    return companies
  }, [companies, childCompanies, type])

  // Group child companies by parent for mixed view
  const groupedChildren = useMemo(() => {
    if (type !== 'mixed') return {}
    const groups: Record<string, ChildCompany[]> = {}
    childCompanies.forEach(child => {
      const parentId = typeof child.parent === 'object' ? child.parent.id : child.parent
      if (parentId) {
        if (!groups[parentId]) groups[parentId] = []
        groups[parentId].push(child)
      }
    })
    return groups
  }, [childCompanies, type])

  if (error) {
    return (
      <div className={cn('p-6 text-center', className)}>
        <div className="text-red-600 dark:text-red-400" role="alert">
          {error}
        </div>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className={cn('p-6 space-y-4', className)}>
        {[1, 2, 3].map(i => (
          <CompanyCard
            key={i}
            company={{ id: `loading-${i}`, name: 'Loading...', slug: '', type: 'central', active: true, enabled: true, createdAt: '', updatedAt: '', parent: null }}
            type="parent"
            isSelected={false}
            isLoading={true}
            onClick={() => {}}
          />
        ))}
      </div>
    )
  }

  if (displayCompanies.length === 0 && !onCreate) {
    return (
      <div className={cn('p-8 text-center', className)}>
        <Building2 className="w-12 h-12 mx-auto text-stone-300 dark:text-stone-600 mb-4" />
        <h3 className="text-lg font-medium text-stone-900 dark:text-white mb-2">
          No Companies Found
        </h3>
        <p className="text-stone-500 dark:text-stone-400">
          {emptyMessage || 'You don\'t have access to any companies yet.'}
        </p>
      </div>
    )
  }

  return (
    <div className={cn('space-y-4', className)}>
      {/* Search */}
      {showSearch && mode !== 'compact' && (
        <CompanySearch
          value="" // Controlled by parent
          onChange={() => {}} // Controlled by parent
          placeholder={type === 'child' ? 'Search child companies...' : 'Search companies...'}
        />
      )}

      {/* Company List */}
      <div className={cn(
        mode === 'compact' ? 'max-h-64 overflow-y-auto' : '',
        mode === 'embedded' ? 'space-y-2' : 'space-y-3'
      )}>
        {type === 'mixed' && showHierarchy ? (
          // Hierarchical view: Parents with expandable children
          (companies as ParentCompany[]).map(parent => {
            const children = groupedChildren[parent.id] || []
            const isExpanded = expandedParentId === parent.id
            const isParentSelected = selectedId === parent.id
            const isChildSelected = children.some(c => c.id === selectedId)

            return (
              <div key={parent.id} className="space-y-2">
                {/* Parent Company Card */}
                <CompanyCard
                  company={parent}
                  type="parent"
                  isSelected={isParentSelected}
                  showChildCount={true}
                  showAccountingStatus={true}
                  hasChildren={children.length > 0}
                  onClick={() => onSelect(parent, 'parent')}
                  onExpand={() => onExpandParent?.(parent.id)}
                />

                {/* Child Companies (expandable) */}
                {isExpanded && children.length > 0 && (
                  <div className="ml-4 sm:ml-6 border-l-2 border-stone-200 dark:border-stone-800 pl-4 space-y-2">
                    {children.map(child => (
                      <CompanyCard
                        key={child.id}
                        company={child}
                        type="child"
                        isSelected={selectedId === child.id}
                        showChildCount={false}
                        showAccountingStatus={true}
                        onClick={() => onSelect(child, 'child')}
                      />
                    ))}
                  </div>
                )}

                {isExpanded && children.length === 0 && (
                  <div className="ml-4 sm:ml-6 border-l-2 border-stone-200 dark:border-stone-800 pl-4 py-3">
                    <p className="text-sm text-stone-500 dark:text-stone-400">
                      No child companies yet. Create one to get started.
                    </p>
                  </div>
                )}
              </div>
            )
          })
        ) : (
          // Flat list view
          displayCompanies.map(company => (
            <CompanyCard
              key={company.id}
              company={company}
              type={type === 'mixed' ? (company.type === 'central' ? 'parent' : 'child') : type}
              isSelected={selectedId === company.id}
              showChildCount={type === 'parent' || (type === 'mixed' && company.type === 'central')}
              showAccountingStatus={true}
              hasChildren={type === 'parent' && Boolean((company as ParentCompany).childCount && (company as ParentCompany).childCount! > 0)}
              onClick={() => onSelect(company, company.type === 'central' ? 'parent' : 'child')}
              onExpand={type === 'parent' && Boolean((company as ParentCompany).childCount && (company as ParentCompany).childCount! > 0) 
                ? () => onExpandParent?.(company.id) 
                : undefined}
            />
          ))
        )}
      </div>

      {/* Create Company Button */}
      {showCreateButton && onCreate && mode !== 'compact' && (
        <button
          type="button"
          onClick={onCreate}
          className={cn(
            'w-full flex items-center justify-center gap-2 px-4 py-3',
            'border-2 border-dashed border-stone-300 dark:border-stone-700',
            'rounded-xl',
            'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white',
            'hover:border-stone-900 dark:hover:border-stone-100',
            'hover:bg-stone-50 dark:hover:bg-stone-900/50',
            'transition-colors',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'min-h-[44px]'
          )}
        >
          <Plus className="w-5 h-5" />
          <span className="font-medium text-sm">Create New Company</span>
        </button>
      )}

      {/* Empty state with create button */}
      {displayCompanies.length === 0 && onCreate && mode !== 'compact' && (
        <div className="p-8 text-center border-2 border-dashed border-stone-300 dark:border-stone-700 rounded-xl">
          <Building className="w-12 h-12 mx-auto text-stone-300 dark:text-stone-600 mb-4" />
          <h3 className="text-lg font-medium text-stone-900 dark:text-white mb-2">
            No Companies Yet
          </h3>
          <p className="text-stone-500 dark:text-stone-400 mb-4">
            Get started by creating your first company.
          </p>
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex items-center gap-2 px-4 py-2 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-lg transition-colors min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            Create Company
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Compact Company List for dropdown/switcher
 */
export function CompactCompanyList({
  companies,
  selectedId,
  onSelect,
  onCreate,
  className,
}: {
  companies: Company[]
  selectedId: string | null
  onSelect: (company: Company) => void
  onCreate?: () => void
  className?: string
}) {
  return (
    <div className={cn('max-h-64 overflow-y-auto', className)}>
      {companies.map(company => (
        <button
          key={company.id}
          type="button"
          onClick={() => onSelect(company)}
          className={cn(
            'w-full px-3 py-2.5 text-left transition-colors rounded-lg',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            selectedId === company.id
              ? 'bg-stone-100 text-stone-950 dark:bg-stone-800 dark:text-white'
              : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800'
          )}
        >
          <div className="flex items-center gap-3">
            <div className={cn(
              'w-8 h-8 rounded-lg flex items-center justify-center text-lg flex-shrink-0',
              company.type === 'central'
                ? 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
                : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
            )}>
              {company.type === 'central' ? <Building2 className="w-5 h-5" /> : <Building className="w-5 h-5" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm truncate">
                {typeof company.name === 'string' ? company.name : company.name?.en || company.name?.ne || 'Unnamed'}
              </p>
              {company.code && (
                <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{company.code}</p>
              )}
            </div>
            {selectedId === company.id && (
              <svg className="w-4 h-4 text-stone-900 dark:text-stone-100 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </div>
        </button>
      ))}

      {onCreate && (
        <button
          type="button"
          onClick={onCreate}
          className="w-full px-3 py-2.5 text-left text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg transition-colors flex items-center gap-3"
        >
          <Plus className="w-5 h-5" />
          <span className="font-medium text-sm">Create New Company</span>
        </button>
      )}
    </div>
  )
}