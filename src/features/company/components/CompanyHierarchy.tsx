/**
 * Company Hierarchy Component
 *
 * Tree view for navigating parent/child company relationships.
 * Supports expand/collapse, selection, and visual hierarchy indicators.
 */

'use client'

import React, { useState, useMemo } from 'react'
import { ChevronRight, ChevronDown, Building2, Building, Plus, Loader2 } from 'lucide-react'
import { cn } from '@/utilities/ui'
import type { Company, ParentCompany, ChildCompany, CompanySelectorConfig } from '../types/company.types'

interface CompanyHierarchyProps {
  parentCompanies: ParentCompany[]
  childCompanies: ChildCompany[]
  selectedId: string | null
  selectedType: 'parent' | 'child' | null
  onSelectParent: (company: ParentCompany) => void
  onSelectChild: (company: ChildCompany) => void
  onCreateParent?: () => void
  onCreateChild?: (parentId: string) => void
  config?: CompanySelectorConfig
  isLoading?: boolean
  error?: string | null
  className?: string
}

export function CompanyHierarchy({
  parentCompanies,
  childCompanies,
  selectedId,
  selectedType,
  onSelectParent,
  onSelectChild,
  onCreateParent,
  onCreateChild,
  config,
  isLoading,
  error,
  className,
}: CompanyHierarchyProps) {
  const showSearch = config?.showSearch ?? true
  const showCreateButton = config?.showCreateButton ?? true
  const mode = config?.mode ?? 'full-page'
  const allowParentSelection = config?.allowParentSelection ?? true
  const allowChildSelection = config?.allowChildSelection ?? true

  const [expandedParents, setExpandedParents] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')

  // Group child companies by parent
  const childrenByParent = useMemo(() => {
    const groups: Record<string, ChildCompany[]> = {}
    childCompanies.forEach(child => {
      const parentId = typeof child.parent === 'object' ? child.parent.id : child.parent
      if (parentId) {
        if (!groups[parentId]) groups[parentId] = []
        groups[parentId].push(child)
      }
    })
    return groups
  }, [childCompanies])

  // Filter companies based on search
  const filteredParents = useMemo(() => {
    if (!searchQuery.trim()) return parentCompanies
    const query = searchQuery.toLowerCase()
    return parentCompanies.filter(parent => {
      const name = typeof parent.name === 'string' ? parent.name : parent.name?.en || parent.name?.ne || ''
      const code = parent.code || ''
      const slug = parent.slug || ''
      return name.toLowerCase().includes(query) ||
             code.toLowerCase().includes(query) ||
             slug.toLowerCase().includes(query)
    })
  }, [parentCompanies, searchQuery])

  const filteredChildrenByParent = useMemo(() => {
    if (!searchQuery.trim()) return childrenByParent
    const query = searchQuery.toLowerCase()
    const filtered: Record<string, ChildCompany[]> = {}
    Object.entries(childrenByParent).forEach(([parentId, children]) => {
      const filteredChildren = children.filter(child => {
        const name = typeof child.name === 'string' ? child.name : child.name?.en || child.name?.ne || ''
        const code = child.code || ''
        const slug = child.slug || ''
        return name.toLowerCase().includes(query) ||
               code.toLowerCase().includes(query) ||
               slug.toLowerCase().includes(query)
      })
      if (filteredChildren.length > 0) {
        filtered[parentId] = filteredChildren
      }
    })
    return filtered
  }, [childrenByParent, searchQuery])

  const toggleParent = (parentId: string) => {
    setExpandedParents(prev => {
      const next = new Set(prev)
      if (next.has(parentId)) {
        next.delete(parentId)
      } else {
        next.add(parentId)
      }
      return next
    })
  }

  const handleSearchChange = (value: string) => {
    setSearchQuery(value)
    // Auto-expand parents that have matching children
    if (value.trim()) {
      setExpandedParents(new Set(Object.keys(filteredChildrenByParent)))
    }
  }

  if (error) {
    return (
      <div className={cn('p-6 text-center', className)} role="alert">
        <div className="text-red-600 dark:text-red-400">{error}</div>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className={cn('p-6 space-y-4', className)}>
        {[1, 2, 3].map(i => (
          <div key={i} className="animate-pulse">
            <div className="h-20 bg-stone-100 dark:bg-stone-800 rounded-xl" />
          </div>
        ))}
      </div>
    )
  }

  const hasAnyCompanies = filteredParents.length > 0 || Object.keys(filteredChildrenByParent).length > 0

  return (
    <div className={cn('space-y-4', className)}>
      {/* Search */}
      {showSearch && mode !== 'compact' && (
        <div className="relative">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 dark:text-stone-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            value={searchQuery}
            onChange={e => handleSearchChange(e.target.value)}
            placeholder="Search companies..."
            className="w-full pl-10 pr-10 py-2.5 sm:py-3 bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 rounded-lg text-sm sm:text-base text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:border-stone-900 dark:focus:border-stone-100 focus:ring-1 focus:ring-stone-900 dark:focus:ring-stone-100 transition-colors min-h-[44px]"
            autoComplete="off"
            aria-label="Search companies"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => { setSearchQuery(''); handleSearchChange(''); }}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-lg text-stone-400 dark:text-stone-500 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              aria-label="Clear search"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      )}

      {/* Hierarchy Tree */}
      <div className={cn(
        mode === 'compact' ? 'max-h-64 overflow-y-auto' : '',
        mode === 'embedded' ? 'space-y-2' : 'space-y-3'
      )}>
        {filteredParents.map(parent => {
          const children = filteredChildrenByParent[parent.id] || []
          const allChildren = childrenByParent[parent.id] || []
          const isExpanded = expandedParents.has(parent.id) || searchQuery.trim() !== ''
          const isParentSelected = selectedId === parent.id && selectedType === 'parent'
          const hasChildren = allChildren.length > 0

          return (
            <div key={parent.id} className="space-y-2">
              {/* Parent Company Row */}
              <div className="flex items-center gap-3">
                {/* Indentation for visual hierarchy */}
                <div className="w-2" />

                {/* Expand/Collapse Button */}
                {hasChildren && (
                  <button
                    type="button"
                    onClick={() => toggleParent(parent.id)}
                    className={cn(
                      'p-1.5 rounded-lg transition-colors flex-shrink-0',
                      'text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800',
                      'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100'
                    )}
                    aria-label={isExpanded ? `Collapse ${typeof parent.name === 'string' ? parent.name : parent.name?.en || ''}` : `Expand ${typeof parent.name === 'string' ? parent.name : parent.name?.en || ''}`}
                    aria-expanded={isExpanded}
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>
                )}

                {/* Parent Company Card - Inline style for hierarchy */}
                <button
                  type="button"
                  onClick={() => allowParentSelection && onSelectParent(parent)}
                  disabled={!allowParentSelection}
                  className={cn(
                    'flex-1 flex items-center gap-3 px-3 py-2.5 text-left transition-colors rounded-lg',
                    'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                    isParentSelected
                      ? 'bg-stone-100 text-stone-950 dark:bg-stone-800 dark:text-white'
                      : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800',
                    !allowParentSelection && 'opacity-50 cursor-not-allowed'
                  )}
                >
                  <div className={cn(
                    'w-8 h-8 rounded-lg flex items-center justify-center text-lg flex-shrink-0',
                    'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
                  )}>
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm truncate">
                      {typeof parent.name === 'string' ? parent.name : parent.name?.en || parent.name?.ne || 'Unnamed'}
                    </p>
                    {parent.code && (
                      <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{parent.code}</p>
                    )}
                  </div>
                  {isParentSelected && (
                    <svg className="w-4 h-4 text-stone-900 dark:text-stone-100 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                  {hasChildren && !isExpanded && (
                    <span className="text-[10px] text-stone-400 dark:text-stone-500 font-mono flex-shrink-0">
                      +{allChildren.length}
                    </span>
                  )}
                </button>

                {/* Create Child Button */}
                {onCreateChild && hasChildren && isExpanded && (
                  <button
                    type="button"
                    onClick={() => onCreateChild(parent.id)}
                    className="p-1.5 rounded-lg text-stone-400 dark:text-stone-500 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors flex-shrink-0"
                    aria-label={`Add child company to ${typeof parent.name === 'string' ? parent.name : parent.name?.en || ''}`}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Child Companies (expandable) */}
              {isExpanded && children.length > 0 && (
                <div className="ml-6 border-l-2 border-stone-200 dark:border-stone-800 pl-4 space-y-1.5">
                  {children.map((child, index) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => allowChildSelection && onSelectChild(child)}
                      disabled={!allowChildSelection}
                      className={cn(
                        'w-full flex items-center gap-3 px-3 py-2 text-left transition-colors rounded-lg',
                        'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                        selectedId === child.id && (selectedType as 'parent' | 'child' | null) === 'child'
                          ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
                          : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800',
                        !allowChildSelection && 'opacity-50 cursor-not-allowed'
                      )}
                    >
                      <div className={cn(
                        'w-7 h-7 rounded-lg flex items-center justify-center text-base flex-shrink-0',
                        'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      )}>
                        <Building className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">
                          {typeof child.name === 'string' ? child.name : child.name?.en || child.name?.ne || 'Unnamed'}
                        </p>
                        {child.code && (
                          <p className="text-[10px] font-mono text-stone-500 dark:text-stone-400">{child.code}</p>
                        )}
                      </div>
                      {selectedId === child.id && (selectedType as 'parent' | 'child' | null) === 'child' && (
                        <svg className="w-4 h-4 text-emerald-600 dark:text-emerald-300 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {/* Empty children state when expanded */}
              {isExpanded && allChildren.length === 0 && (
                <div className="ml-6 border-l-2 border-stone-200 dark:border-stone-800 pl-4 py-2">
                  <p className="text-sm text-stone-500 dark:text-stone-400">
                    No child companies yet.
                    {onCreateChild && (
                      <button
                        type="button"
                        onClick={() => onCreateChild(parent.id)}
                        className="ml-2 text-sm font-medium text-stone-900 dark:text-white hover:underline"
                      >
                        Create one
                      </button>
                    )}
                  </p>
                </div>
              )}
            </div>
          )
        })}

        {/* Create Parent Company Button */}
        {showCreateButton && onCreateParent && mode !== 'compact' && (
          <button
            type="button"
            onClick={onCreateParent}
            className={cn(
              'w-full flex items-center justify-center gap-2 px-4 py-3 mt-2',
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
            <span className="font-medium text-sm">Create Parent Company</span>
          </button>
        )}

        {/* Empty State */}
        {!hasAnyCompanies && onCreateParent && mode !== 'compact' && (
          <div className="p-8 text-center border-2 border-dashed border-stone-300 dark:border-stone-700 rounded-xl">
            <Building2 className="w-12 h-12 mx-auto text-stone-300 dark:text-stone-600 mb-4" />
            <h3 className="text-lg font-medium text-stone-900 dark:text-white mb-2">
              No Companies Yet
            </h3>
            <p className="text-stone-500 dark:text-stone-400 mb-4">
              Get started by creating your first parent company.
            </p>
            <button
              type="button"
              onClick={onCreateParent}
              className="inline-flex items-center gap-2 px-4 py-2 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-lg transition-colors min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Create Parent Company
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Simplified hierarchy view for compact mode (dropdown)
 */
export function CompactCompanyHierarchy({
  parentCompanies,
  childCompanies,
  selectedId,
  selectedType,
  onSelect,
  onCreate,
  className,
}: {
  parentCompanies: ParentCompany[]
  childCompanies: ChildCompany[]
  selectedId: string | null
  selectedType: 'parent' | 'child' | null
  onSelect: (company: Company, type: 'parent' | 'child') => void
  onCreate?: () => void
  className?: string
}) {
  const childrenByParent = useMemo(() => {
    const groups: Record<string, ChildCompany[]> = {}
    childCompanies.forEach(child => {
      const parentId = typeof child.parent === 'object' ? child.parent.id : child.parent
      if (parentId) {
        if (!groups[parentId]) groups[parentId] = []
        groups[parentId].push(child)
      }
    })
    return groups
  }, [childCompanies])

  return (
    <div className={cn('max-h-80 overflow-y-auto', className)}>
      {parentCompanies.map(parent => {
        const children = childrenByParent[parent.id] || []
        const isParentSelected = selectedId === parent.id && selectedType === 'parent'

        return (
          <div key={parent.id} className="space-y-1">
            <button
              type="button"
              onClick={() => onSelect(parent, 'parent')}
              className={cn(
                'w-full px-3 py-2.5 text-left transition-colors rounded-lg',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                isParentSelected
                  ? 'bg-stone-100 text-stone-950 dark:bg-stone-800 dark:text-white'
                  : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800'
              )}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center text-lg flex-shrink-0 bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm truncate">
                    {typeof parent.name === 'string' ? parent.name : parent.name?.en || parent.name?.ne || 'Unnamed'}
                  </p>
                  {parent.code && <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400">{parent.code}</p>}
                </div>
                {isParentSelected && <svg className="w-4 h-4 text-stone-900 dark:text-stone-100 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>}
                {children.length > 0 && !isParentSelected && <span className="text-[10px] text-stone-400 dark:text-stone-500 font-mono flex-shrink-0">+{children.length}</span>}
              </div>
            </button>

            {isParentSelected && children.length > 0 && (
              <div className="ml-4 border-l-2 border-stone-200 dark:border-stone-800 pl-3 space-y-1">
                {children.map(child => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onSelect(child, 'child')}
                    className={cn(
                      'w-full px-3 py-2 text-left transition-colors rounded-lg',
                      'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                      selectedId === child.id && (selectedType as 'parent' | 'child' | null) === 'child'
                        ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
                        : 'text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded flex items-center justify-center text-sm flex-shrink-0 bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                        <Building className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">
                          {typeof child.name === 'string' ? child.name : child.name?.en || child.name?.ne || 'Unnamed'}
                        </p>
                        {child.code && <p className="text-[10px] font-mono text-stone-500 dark:text-stone-400">{child.code}</p>}
                      </div>
                      {selectedId === child.id && (selectedType as 'parent' | 'child' | null) === 'child' && <svg className="w-4 h-4 text-emerald-600 dark:text-emerald-300 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {onCreate && (
        <button
          type="button"
          onClick={onCreate}
          className="w-full px-3 py-2.5 text-left text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg transition-colors flex items-center gap-3 mt-2"
        >
          <Plus className="w-5 h-5" />
          <span className="font-medium text-sm">Create New Company</span>
        </button>
      )}
    </div>
  )
}