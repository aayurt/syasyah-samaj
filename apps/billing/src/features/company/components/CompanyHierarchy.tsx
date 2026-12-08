/**
 * CompanyHierarchy Component
 * 
 * Tree visualization of company hierarchy (parent → children).
 * Supports expand/collapse, selection, and navigation.
 */

import { useState, useMemo, useCallback, Fragment } from 'react'
import { Building2, MapPin, ChevronRight, ChevronDown, Check } from 'lucide-react'
import type { Company } from '../types/company.types'
import { useT } from '../../../lib/i18n'

interface CompanyHierarchyProps {
  companies: Company[]
  selectedId?: string | null
  onSelect: (company: Company) => void
  onNavigateToParent?: (parentId: string) => void
  className?: string
}

/** Recursive tree node component */
function CompanyTreeNode({
  company,
  children,
  selectedId,
  onSelect,
  depth = 0,
  isLast = false,
  allCompanies,
}: {
  company: Company
  children: Company[]
  selectedId?: string | null
  onSelect: (company: Company) => void
  depth: number
  isLast: boolean
  allCompanies: Company[]
}) {
  const [expanded, setExpanded] = useState(true)
  const isParent = company.type === 'central' || (!company.parentId && company.type !== 'illaka')
  const selected = selectedId === company.id
  const hasChildren = children.length > 0

  const Icon = isParent ? Building2 : MapPin
  const iconColor = isParent ? 'text-blue-600 dark:text-blue-400' : 'text-green-600 dark:text-green-400'
  const bgColor = isParent ? 'bg-blue-100 dark:bg-blue-900/30' : 'bg-green-100 dark:bg-green-900/30'

  const handleSelect = useCallback(() => {
    onSelect(company)
  }, [company, onSelect])

  const handleToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setExpanded(!expanded)
  }, [expanded])

  return (
    <div className="flex flex-col">
      {/* Company row - using div with role="treeitem" to avoid nested buttons */}
      <div
        onClick={handleSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleSelect()
          }
        }}
        className={`
          flex items-center gap-2 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer
          ${selected 
            ? 'bg-crimson-50 dark:bg-crimson-900/30 text-crimson-700 dark:text-crimson-300 border border-crimson-200 dark:border-crimson-800' 
            : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
          }
          ${depth > 0 ? 'ml-4 border-l border-slate-200 dark:border-slate-700' : ''}
        `}
        style={{ paddingLeft: `${12 + depth * 16}px` }}
        role="treeitem"
        aria-selected={selected}
        aria-expanded={hasChildren ? expanded : undefined}
        aria-level={depth + 1}
        tabIndex={0}
      >
        {hasChildren && (
          <button
            type="button"
            onClick={handleToggle}
            className="flex shrink-0 w-6 h-6 items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
            aria-label={expanded ? 'Collapse' : 'Expand'}
            tabIndex={-1}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        )}
        
        {!hasChildren && depth > 0 && <div className="w-6" />}
        
        <div className={`flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${bgColor}`}>
          <Icon size={16} className={iconColor} />
        </div>
        
        <div className="flex-1 min-w-0 flex items-center gap-2">
          <span className={`truncate font-medium ${selected ? 'text-crimson-700 dark:text-crimson-300' : ''}`}>
            {company.name}
          </span>
          {company.code && (
            <span className="px-1.5 py-0.5 text-xs font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 rounded shrink-0">
              {company.code}
            </span>
          )}
        </div>
        
        {selected && <Check size={18} className="text-crimson-600 dark:text-crimson-400 shrink-0" />}
      </div>
      
      {/* Children */}
      {hasChildren && expanded && (
        <div className="mt-1 space-y-1" role="group">
          {children.map((child, index) => (
            <CompanyTreeNode
              key={child.id}
              company={child}
              children={allCompanies.filter(c => String(c.parentId) === String(child.id))}
              selectedId={selectedId}
              onSelect={onSelect}
              depth={depth + 1}
              isLast={index === children.length - 1}
              allCompanies={allCompanies}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function CompanyHierarchy({
  companies,
  selectedId,
  onSelect,
  onNavigateToParent,
  className = '',
}: CompanyHierarchyProps) {
  const t = useT()
  // Build tree structure
  const roots = useMemo(() => 
    companies.filter(c => 
      c.type === 'central' || (!c.parentId && c.type !== 'illaka')
    ),
    [companies]
  )

  return (
    <div className={`${className}`} role="tree" aria-label={t('company.hierarchyAria', 'Company hierarchy')}>
      <div className="space-y-1">
        {roots.map((root, index) => {
          const children = companies.filter(c => String(c.parentId) === String(root.id))
          return (
            <CompanyTreeNode
              key={root.id}
              company={root}
              children={children}
              selectedId={selectedId}
              onSelect={onSelect}
              depth={0}
              isLast={index === roots.length - 1}
              allCompanies={companies}
            />
          )
        })}
      </div>
      
      {roots.length === 0 && (
        <div className="text-center py-12 text-slate-500 dark:text-slate-400">
          No companies found
        </div>
      )}
    </div>
  )
}

/** Breadcrumb navigation for hierarchy */
export function CompanyBreadcrumb({
  companies,
  selectedId,
  onNavigate,
}: {
  companies: Company[]
  selectedId?: string | null
  onNavigate: (companyId: string) => void
}) {
  const t = useT()
  const selected = companies.find(c => c.id === selectedId)
  if (!selected) return null

  // Build path from root to selected
  const path: Company[] = []
  let current: Company | undefined = selected
  
  while (current) {
    path.unshift(current)
    const parentId: string | null = current.parentId
    current = parentId ? companies.find(c => c.id === parentId) : undefined
  }

  return (
    <nav className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 mb-4" aria-label={t('company.hierarchyAria', 'Company hierarchy')}>
      <span className="flex items-center gap-1.5">
        {path.map((company, index) => (
          <Fragment key={company.id}>
            <button
              type="button"
              onClick={() => onNavigate(company.id)}
              className={`
                flex items-center gap-1.5 px-2 py-1 rounded transition-colors
                ${index === path.length - 1 
                  ? 'text-crimson-700 dark:text-crimson-300 font-medium bg-crimson-50 dark:bg-crimson-900/30' 
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }
              `}
            >
              <Building2 size={14} className="text-crimson-600 dark:text-crimson-400" />
              <span className="truncate max-w-[150px]">{company.name}</span>
            </button>
            {index < path.length - 1 && (
              <ChevronRight size={14} className="text-slate-400" />
            )}
          </Fragment>
        ))}
      </span>
    </nav>
  )
}