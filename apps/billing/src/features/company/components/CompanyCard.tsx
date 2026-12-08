/**
 * CompanyCard Component
 * 
 * Reusable card for displaying company information with selection state.
 * Used in CompanySelector, CompanyList, and CompanySwitcher.
 */

import { Building2, MapPin, Check, ChevronRight } from 'lucide-react'
import type { Company } from '../types/company.types'
import { useT } from '../../../lib/i18n'

interface CompanyCardProps {
  company: Company
  /** Whether this company is currently selected */
  selected?: boolean
  /** Whether this is a parent company */
  isParent?: boolean
  /** Number of child companies (for parent companies) */
  childrenCount?: number
  /** Click handler */
  onClick?: () => void
  /** Show as compact (for dropdowns) */
  compact?: boolean
  /** Show children count badge */
  showChildrenCount?: boolean
  /** Custom className */
  className?: string
  /** Disabled state */
  disabled?: boolean
}

export function CompanyCard({
  company,
  selected = false,
  isParent = false,
  childrenCount = 0,
  onClick,
  compact = false,
  showChildrenCount = true,
  className = '',
  disabled = false,
}: CompanyCardProps) {
  const t = useT()
  const Icon = isParent ? Building2 : MapPin
  const iconColor = isParent ? 'text-blue-600 dark:text-blue-400' : 'text-green-600 dark:text-green-400'
  const bgColor = isParent ? 'bg-blue-100 dark:bg-blue-900/30' : 'bg-green-100 dark:bg-green-900/30'

  const baseClasses = `
    flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-colors border
    ${selected
      ? 'bg-crimson-50 dark:bg-crimson-900/30 border-crimson-200 dark:border-crimson-800'
      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/50'
    }
    ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
    ${compact ? 'py-2' : ''}
  `

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${baseClasses} ${className}`}
      role="option"
      aria-selected={selected}
    >
      <div className={`flex-shrink-0 w-10 h-10 rounded-lg flex items-center justify-center ${bgColor}`}>
        <Icon size={20} className={iconColor} />
      </div>
      
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className={`font-medium truncate ${selected ? 'text-crimson-700 dark:text-crimson-300' : 'text-slate-900 dark:text-white'}`}>
            {company.name}
          </span>
          {company.code && (
            <span className="px-2 py-0.5 text-xs font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 rounded shrink-0">
              {company.code}
            </span>
          )}
        </div>
        
        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="capitalize">{company.type}</span>
          {isParent && showChildrenCount && childrenCount > 0 && (
            <>
              <span>•</span>
              <span>{childrenCount} {childrenCount === 1 ? 'branch' : 'branches'}</span>
            </>
          )}
          {!isParent && company.parentId && (
            <>
              <span>•</span>
              <span>{t('company.subCompany', 'Sub-company')}</span>
            </>
          )}
        </div>
      </div>
      
      {selected && (
        <Check size={22} className="text-crimson-600 dark:text-crimson-400 shrink-0" />
      )}
      
      {!selected && !compact && isParent && childrenCount > 0 && (
        <ChevronRight size={18} className="text-slate-400 shrink-0" />
      )}
    </button>
  )
}

/** Compact variant for dropdown menus */
export function CompactCompanyCard({
  company,
  selected = false,
  isParent = false,
  onClick,
  disabled = false,
}: {
  company: Company
  selected?: boolean
  isParent?: boolean
  onClick?: () => void
  disabled?: boolean
}) {
  const Icon = isParent ? Building2 : MapPin
  const iconColor = isParent ? 'text-blue-600 dark:text-blue-400' : 'text-green-600 dark:text-green-400'

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`
        w-full flex items-center gap-2 px-3 py-2 text-left text-sm transition-colors
        ${selected 
          ? 'bg-crimson-50 dark:bg-crimson-900/30 text-crimson-700 dark:text-crimson-300' 
          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
        }
        ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
      `}
      role="option"
      aria-selected={selected}
    >
      <Icon size={14} className={`${iconColor} shrink-0`} />
      <span className="truncate font-medium">{company.name}</span>
      {company.code && (
        <span className="text-xs text-slate-400 shrink-0">({company.code})</span>
      )}
      {selected && <Check size={16} className="text-crimson-600 dark:text-crimson-400 shrink-0 ml-auto" />}
    </button>
  )
}