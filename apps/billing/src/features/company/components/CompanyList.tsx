/**
 * CompanyList Component
 * 
 * Searchable, filterable list of companies with support for parent/child hierarchy.
 * Used by CompanySelector in full-page and embedded modes.
 */

import { useMemo, useState } from 'react'
import { Search, Filter, X } from 'lucide-react'
import { CompanyCard } from './CompanyCard'
import type { Company } from '../types/company.types'
import { useT } from '../../../lib/i18n'

interface CompanyListInternalProps {
  companies: Company[]
  selectedId?: string | null
  selectedParentId?: string | null
  mode: 'flat' | 'hierarchy'
  onSelect: (company: Company) => void
  onSelectParent?: (parentId: string | null) => void
  searchPlaceholder?: string
  showSearch?: boolean
  showFilter?: boolean
  emptyMessage?: string
  className?: string
}

export function CompanyList({
  companies,
  selectedId,
  selectedParentId,
  mode = 'flat',
  onSelect,
  onSelectParent,
  searchPlaceholder = 'Search companies…',
  showSearch = true,
  showFilter = false,
  emptyMessage = 'No companies found',
  className = '',
}: CompanyListInternalProps) {
  const t = useT()
  const [searchQuery, setSearchQuery] = useState('')
  const [filterType, setFilterType] = useState<'all' | 'parent' | 'child'>('all')

  // Get parent companies
  const parentCompanies = useMemo(() => 
    companies.filter(c => c.type === 'central' || (!c.parentId && c.type !== 'illaka')),
    [companies]
  )

  // Get child companies for selected parent
  const childCompanies = useMemo(() => {
    if (!selectedParentId) return []
    return companies.filter(c => String(c.parentId) === String(selectedParentId))
  }, [companies, selectedParentId])

  // Filter companies based on search and filter
  const filteredCompanies = useMemo(() => {
    let result = mode === 'hierarchy' && selectedParentId ? childCompanies : parentCompanies
    
    if (filterType === 'parent') {
      result = result.filter(c => c.type === 'central' || (!c.parentId && c.type !== 'illaka'))
    } else if (filterType === 'child') {
      result = result.filter(c => c.parentId)
    }
    
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      result = result.filter(c => 
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q)
      )
    }
    
    return result
  }, [mode, selectedParentId, parentCompanies, childCompanies, filterType, searchQuery])

  const hasSearch = searchQuery.trim().length > 0

  return (
    <div className={`${className}`}>
      {/* Search & Filter Bar */}
      {(showSearch || showFilter) && (
        <div className="flex flex-col sm:flex-row gap-3 mb-4 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-700">
          {showSearch && (
            <label className="relative flex-1">
              <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
              />
            </label>
          )}
          
          {showFilter && mode === 'hierarchy' && (
            <div className="flex items-center gap-2">
              <Filter size={18} className="text-slate-400" />
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value as any)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white text-sm focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
              >
                <option value="all">{t('company.filterAll', 'All')}</option>
                <option value="parent">{t('company.filterParents', 'Parent Companies')}</option>
                <option value="child">{t('company.filterChildren', 'Sub-Companies')}</option>
              </select>
            </div>
          )}
          
          {hasSearch && (
            <button
              onClick={() => setSearchQuery('')}
              className="flex items-center gap-1.5 px-3 py-2.5 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            >
              <X size={16} />
              <span>{t('company.clear', 'Clear')}</span>
            </button>
          )}
        </div>
      )}

      {/* Company List */}
      <div className="space-y-2 max-h-[60vh] overflow-y-auto">
        {filteredCompanies.length === 0 ? (
          <div className="text-center py-12 text-slate-500 dark:text-slate-400">
            {hasSearch 
              ? `No companies match "${searchQuery}"` 
              : emptyMessage
            }
          </div>
        ) : (
          <>
            {/* Parent companies section */}
            {(mode === 'flat' || mode === 'hierarchy') && (
              <>
                {filteredCompanies.some(c => c.type === 'central' || (!c.parentId && c.type !== 'illaka')) && (
                  <div className="space-y-1">
                    {filteredCompanies
                      .filter(c => c.type === 'central' || (!c.parentId && c.type !== 'illaka'))
                      .map(company => {
                        const childrenCount = companies.filter(c => String(c.parentId) === String(company.id)).length
                        return (
                          <CompanyCard
                            key={company.id}
                            company={company}
                            selected={selectedId === company.id}
                            isParent={true}
                            childrenCount={childrenCount}
                            onClick={() => onSelect(company)}
                          />
                        )
                      })}
                  </div>
                )}
                
                {/* Child companies section (only in hierarchy mode with parent selected) */}
                {mode === 'hierarchy' && selectedParentId && (
                  <div className="space-y-1 mt-4 border-t border-slate-200 dark:border-slate-700 pt-4">
                    <div className="px-2 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2">
                      Sub-Companies / Branches
                    </div>
                    {filteredCompanies
                      .filter(c => c.parentId)
                      .map(company => (
                        <CompanyCard
                          key={company.id}
                          company={company}
                          selected={selectedId === company.id}
                          isParent={false}
                          onClick={() => onSelect(company)}
                        />
                      ))}
                    {filteredCompanies.filter(c => c.parentId).length === 0 && (
                      <div className="px-4 py-3 text-center text-sm text-slate-500 dark:text-slate-400">
                        No sub-companies for this parent company
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** Flat list variant (for compact mode) */
export function FlatCompanyList({
  companies,
  selectedId,
  onSelect,
  searchPlaceholder = 'Search…',
  showSearch = true,
  className = '',
}: {
  companies: Company[]
  selectedId?: string | null
  onSelect: (company: Company) => void
  searchPlaceholder?: string
  showSearch?: boolean
  className?: string
}) {
  const [searchQuery, setSearchQuery] = useState('')

  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return companies
    const q = searchQuery.toLowerCase()
    return companies.filter(c => 
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q)
    )
  }, [companies, searchQuery])

  return (
    <div className={className}>
      {showSearch && (
        <div className="relative mb-3">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
          />
        </div>
      )}
      <div className="space-y-1 max-h-[40vh] overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-slate-500 text-sm">
            {searchQuery ? 'No matches' : 'No companies'}
          </div>
        ) : (
          filtered.map(company => (
            <CompanyCard
              key={company.id}
              company={company}
              selected={selectedId === company.id}
              isParent={company.type === 'central' || (!company.parentId && company.type !== 'illaka')}
              compact={true}
              onClick={() => onSelect(company)}
            />
          ))
        )}
      </div>
    </div>
  )
}