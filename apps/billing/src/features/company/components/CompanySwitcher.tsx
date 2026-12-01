/**
 * CompanySwitcher Component
 * 
 * Compact company switcher for header/navigation bar.
 * Replaces IllakaSwitcher + TenantSelector with unified component.
 */

import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Building2, MapPin, ChevronDown, Search, X, Plus } from 'lucide-react'
import { useCompany } from '../context/CompanyProvider'
import { useT } from '../../../lib/i18n'
import type { Company, CompanyType } from '../types/company.types'
import { CreateCompanyModal } from './CreateCompanyModal'

interface CompanySwitcherProps {
  /** Currently selected company ID */
  selectedCompanyId?: string
  /** Callback when company is selected */
  onSelect: (companyId: string) => void
  /** Show create button for central users */
  showCreateButton?: boolean
  /** Allow creating parent companies (super-admin only) */
  allowCreateParent?: boolean
  /** Custom className */
  className?: string
  /** Show company code */
  showCode?: boolean
  /** Trigger button variant */
  variant?: 'default' | 'ghost' | 'outline'
}

export function CompanySwitcher({
  selectedCompanyId,
  onSelect,
  showCreateButton = true,
  allowCreateParent = false,
  className = '',
  showCode = true,
  variant = 'default',
}: CompanySwitcherProps) {
  const t = useT()
  const { companies, parentCompanies } = useCompany()
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createType, setCreateType] = useState<CompanyType>('illaka')
  const [createParentId, setCreateParentId] = useState<string | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const selectedCompany = companies.find(c => c.id === selectedCompanyId)

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
          setIsOpen(false)
          setSearchQuery('')
        }
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  const handleCreateSuccess = (company: Company) => {
    setShowCreateModal(false)
    setSearchQuery('')
    onSelect(company.id)
  }

  const filteredCompanies = companies.filter(c => {
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    return c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)
  })

  const triggerStyles = {
    default: 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700/50',
    ghost: 'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-700/50 border-transparent',
    outline: 'bg-transparent border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700/50',
  }

  return (
    <>
      {/* Trigger Button */}
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className={`
            flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors
            ${triggerStyles[variant]}
            text-slate-700 dark:text-slate-300
            min-w-[200px] max-w-[300px]
            ${className}
          `}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
        >
          <div className="flex-1 flex items-center gap-2 min-w-0">
            {selectedCompany ? (
              <>
                <span className={selectedCompany.type === 'central' || !selectedCompany.parentId 
                  ? 'text-blue-600 dark:text-blue-400' 
                  : 'text-green-600 dark:text-green-400'
                }>
                  {selectedCompany.type === 'central' || !selectedCompany.parentId ? (
                    <Building2 size={18} />
                  ) : (
                    <MapPin size={18} />
                  )}
                </span>
                <span className="font-medium truncate">{selectedCompany.name}</span>
                {showCode && selectedCompany.code && (
                  <span className="text-xs text-slate-400 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono shrink-0">
                    {selectedCompany.code}
                  </span>
                )}
              </>
            ) : (
              <span className="text-slate-500">{t('company.select', 'Select Company')}</span>
            )}
          </div>
          <ChevronDown size={16} className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>

        {/* Dropdown Portal */}
        {isOpen && createPortal(
          <div
            ref={dropdownRef}
            className="absolute right-0 mt-2 w-[360px] max-h-[70vh] bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden z-50 animate-in fade-in-0 zoom-in-95 duration-150"
            role="listbox"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Building2 size={18} className="text-crimson-600" />
                {t('company.switcher', 'Switch Company')}
              </h3>
            </div>

            {/* Search */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 relative">
              <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('company.searchPlaceholder', 'Search companies…')}
                className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
                autoFocus
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* Company List */}
            <div className="max-h-[40vh] overflow-y-auto">
              {filteredCompanies.length === 0 ? (
                <div className="px-4 py-8 text-center text-slate-500 dark:text-slate-400 text-sm">
                  {searchQuery ? t('company.noMatches', 'No matching companies') : t('company.noCompanies', 'No companies available')}
                </div>
              ) : (
                <div className="py-2">
                  {/* Parent companies */}
                  {parentCompanies.length > 0 && (
                    <>
                      <div className="px-4 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                        {t('company.parents', 'Parent Companies')}
                      </div>
                      {parentCompanies.map(company => {
                        const childrenCount = companies.filter(c => String(c.parentId) === String(company.id)).length
                        const isSelected = selectedCompanyId === company.id
                        return (
                          <button
                            key={company.id}
                            type="button"
                            onClick={() => {
                              onSelect(company.id)
                              setIsOpen(false)
                              setSearchQuery('')
                            }}
                            role="option"
                            aria-selected={isSelected}
                            className={`
                              w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors
                              ${isSelected 
                                ? 'bg-crimson-50 dark:bg-crimson-900/30 text-crimson-700 dark:text-crimson-300' 
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                              }
                            `}
                          >
                            <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                              <Building2 size={16} className="text-blue-600 dark:text-blue-400" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="font-medium truncate block">{company.name}</span>
                              {showCode && company.code && (
                                <span className="text-xs text-slate-400 font-mono">{company.code}</span>
                              )}
                              {childrenCount > 0 && (
                                <span className="text-xs text-slate-400">{childrenCount} {t('company.branches', 'branches')}</span>
                              )}
                            </div>
                            {isSelected && <ChevronDown size={18} className="text-crimson-600 dark:text-crimson-400" />}
                          </button>
                        )
                      })}
                    </>
                  )}

                  {/* Child companies (if parent selected) */}
                  {selectedCompanyId && selectedCompany?.parentId && (
                    <>
                      <div className="px-4 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide border-t border-slate-200 dark:border-slate-700 mt-2">
                        {t('company.children', 'Sub-Companies')}
                      </div>
                      {companies.filter(c => String(c.parentId) === String(selectedCompanyId)).map(company => {
                        const isSelected = selectedCompanyId === company.id
                        return (
                          <button
                            key={company.id}
                            type="button"
                            onClick={() => {
                              onSelect(company.id)
                              setIsOpen(false)
                              setSearchQuery('')
                            }}
                            role="option"
                            aria-selected={isSelected}
                            className={`
                              w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors
                              ${isSelected 
                                ? 'bg-crimson-50 dark:bg-crimson-900/30 text-crimson-700 dark:text-crimson-300' 
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                              }
                            `}
                          >
                            <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                              <MapPin size={16} className="text-green-600 dark:text-green-400" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="font-medium truncate block">{company.name}</span>
                              {showCode && company.code && (
                                <span className="text-xs text-slate-400 font-mono">{company.code}</span>
                              )}
                            </div>
                            {isSelected && <ChevronDown size={18} className="text-crimson-600 dark:text-crimson-400" />}
                          </button>
                        )
                      })}
                    </>
                  )}

                  {/* Flat list (no parent selected) */}
                  {!selectedCompanyId && parentCompanies.length === 0 && filteredCompanies.map(company => {
                    const isSelected = selectedCompanyId === company.id
                    const isParent = company.type === 'central' || (!company.parentId && company.type !== 'illaka')
                    return (
                      <button
                        key={company.id}
                        type="button"
                        onClick={() => {
                          onSelect(company.id)
                          setIsOpen(false)
                          setSearchQuery('')
                        }}
                        role="option"
                        aria-selected={isSelected}
                        className={`
                          w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors
                          ${isSelected 
                            ? 'bg-crimson-50 dark:bg-crimson-900/30 text-crimson-700 dark:text-crimson-300' 
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                          }
                        `}
                      >
                        <div className={`flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${
                          isParent ? 'bg-blue-100 dark:bg-blue-900/30' : 'bg-green-100 dark:bg-green-900/30'
                        }`}>
                          {isParent ? (
                            <Building2 size={16} className="text-blue-600 dark:text-blue-400" />
                          ) : (
                            <MapPin size={16} className="text-green-600 dark:text-green-400" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <span className="font-medium truncate block">{company.name}</span>
                          {showCode && company.code && (
                            <span className="text-xs text-slate-400 font-mono">{company.code}</span>
                          )}
                        </div>
                        {isSelected && <ChevronDown size={18} className="text-crimson-600 dark:text-crimson-400" />}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
              {showCreateButton && (
                <>
                  {allowCreateParent && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreateType('central')
                        setCreateParentId(null)
                        setShowCreateModal(true)
                        setIsOpen(false)
                        setSearchQuery('')
                      }}
                      className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-crimson-600 text-white text-sm font-medium hover:bg-crimson-700 transition-colors"
                    >
                      <Plus size={16} />
                      <span>{t('company.createParent', 'Create Parent Company')}</span>
                    </button>
                  )}
                  {selectedCompanyId && selectedCompany?.type === 'central' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreateType('illaka')
                        setCreateParentId(selectedCompanyId)
                        setShowCreateModal(true)
                        setIsOpen(false)
                        setSearchQuery('')
                      }}
                      className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
                    >
                      <Plus size={16} />
                      <span>{t('company.createChild', 'Create Sub-Company')}</span>
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  setSearchQuery('')
                }}
                className="w-full py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                {t('common.done', 'Done')}
              </button>
            </div>
          </div>,
          document.body
        )}
      </div>

      {/* Create Modal */}
      <CreateCompanyModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={handleCreateSuccess}
        companyType={createType}
        parentId={createParentId}
        parentName={createParentId ? companies.find(c => c.id === createParentId)?.name : undefined}
        title={createType === 'central' 
          ? t('company.createParentTitle', 'Create Parent Company')
          : t('company.createChildTitle', 'Create Sub-Company')}
      />
    </>
  )
}