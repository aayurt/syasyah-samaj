/**
 * CompanySelector Component
 * 
 * Main company selection component with three presentation modes:
 * - 'full-page': Dedicated page for post-login selection (replaces TenantSelectionModal)
 * - 'embedded': Embedded in Setup Wizard (replaces CompanyDirectory + modals)
 * - 'compact': Dropdown/header switcher (replaces IllakaSwitcher + TenantSelector)
 */

import { useState, useRef, useEffect } from 'react'
import { X, ChevronDown, Search, Building2, MapPin, Plus } from 'lucide-react'
import { CompanyList, FlatCompanyList } from './CompanyList'
import { CompanyHierarchy, CompanyBreadcrumb } from './CompanyHierarchy'
import { CreateCompanyModal } from './CreateCompanyModal'
import { useCompany } from '../context/CompanyProvider'
import { useT } from '../../../lib/i18n'
import type { Company, CompanySelectorProps, CompanyType } from '../types/company.types'

export function CompanySelector({
  mode = 'full-page',
  selectedCompanyId,
  selectedParentId,
  onSelect,
  onSelectParent,
  onClose,
  showCreateButton = true,
  allowCreateParent = false,
  className = '',
  title,
  subtitle,
}: CompanySelectorProps) {
  const t = useT()
  const { companies, parentCompanies, childCompanies, createCompany } = useCompany()
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createType, setCreateType] = useState<CompanyType>('illaka')
  const [createParentId, setCreateParentId] = useState<string | null>(selectedParentId ?? null)
  const [editCompany, setEditCompany] = useState<Company | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Handle successful creation
  const handleCreateSuccess = (company: Company) => {
    setShowCreateModal(false)
    if (onSelect) {
      onSelect(company)
    }
  }

  // Handle editing
  const handleEdit = (company: Company) => {
    setEditCompany(company)
    setCreateType(company.type)
    setCreateParentId(company.parentId)
  }

  // Get company object
  const selectedCompany = companies.find(c => c.id === selectedCompanyId)
  const selectedParent = selectedParentId ? companies.find(c => c.id === selectedParentId) : null

  // Listen for company creation events from the CompanySwitcher
  useEffect(() => {
    const onOpenParent = () => {
      setCreateType('central')
      setCreateParentId(null)
      setShowCreateModal(true)
    }
    const onOpenChild = (e: CustomEvent) => {
      setCreateType('illaka')
      setCreateParentId(e.detail?.parentId ?? selectedParentId ?? null)
      setShowCreateModal(true)
    }
    window.addEventListener('company-provider:open-create-parent', onOpenParent)
    window.addEventListener('company-provider:open-create-child', onOpenChild as EventListener)
    return () => {
      window.removeEventListener('company-provider:open-create-parent', onOpenParent)
      window.removeEventListener('company-provider:open-create-child', onOpenChild as EventListener)
    }
  }, [selectedParentId])

  // Close dropdown on outside click
  useEffect(() => {
    if (mode !== 'compact') return
    
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        if (!triggerRef.current || !triggerRef.current.contains(e.target as Node)) {
          onClose?.()
        }
      }
    }
    
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [mode, onClose])

  // Full-page mode (post-login)
  if (mode === 'full-page') {
    return (
      <div className={`w-full max-w-4xl mx-auto ${className}`}>
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white mb-2">
            {title || t('company.selectTitle', 'Select Organization')}
          </h1>
          <p className="text-slate-600 dark:text-slate-400">
            {subtitle || t('company.selectSubtitle', 'Choose your organization to continue')}
          </p>
        </div>

        <CompanyList
          companies={companies}
          selectedId={selectedCompanyId ?? undefined}
          selectedParentId={selectedParentId ?? undefined}
          mode="hierarchy"
          onSelect={(company) => onSelect?.(company)}
          onSelectParent={onSelectParent}
          searchPlaceholder={t('company.searchPlaceholder', 'Search organizations…')}
          showSearch={true}
          showFilter={true}
        />

        {/* Create button for central users */}
        {showCreateButton && allowCreateParent && (
          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => {
                setCreateType('central')
                setCreateParentId(null)
                setShowCreateModal(true)
              }}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-crimson-600 text-white font-medium hover:bg-crimson-700 transition-colors"
            >
              <Plus size={20} />
              <span>{t('company.createParent', 'Create New Parent Organization')}</span>
            </button>
          </div>
        )}

        <CreateCompanyModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSuccess={handleCreateSuccess}
          companyType={createType}
          parentId={createParentId}
          parentName={createParentId ? selectedParent?.name : undefined}
          title={createType === 'central' 
            ? t('company.createParentTitle', 'Create Parent Organization')
            : t('company.createChildTitle', 'Create Sub-Company')}
        />

        {editCompany && (
          <CreateCompanyModal
            isOpen={!!editCompany}
            onClose={() => setEditCompany(null)}
            onSuccess={handleCreateSuccess}
            mode="edit"
            initialData={editCompany}
            title={t('company.editTitle', 'Edit Company')}
          />
        )}
      </div>
    )
  }

  // Embedded mode (Setup Wizard)
  if (mode === 'embedded') {
    return (
      <div className={`${className}`}>
        <CompanyBreadcrumb 
          companies={companies} 
          selectedId={selectedCompanyId || selectedParentId} 
          onNavigate={onSelectParent || (() => {})} 
        />
        
        <CompanyHierarchy
          companies={companies}
          selectedId={selectedCompanyId || selectedParentId}
          onSelect={(company) => {
            if (company.type === 'central' || !company.parentId) {
              onSelectParent?.(company.id)
            } else {
              onSelect?.(company)
            }
          }}
          onNavigateToParent={onSelectParent}
        />

        {/* Create buttons */}
        <div className="mt-4 flex flex-wrap gap-3">
          {showCreateButton && allowCreateParent && (
            <button
              type="button"
              onClick={() => {
                setCreateType('central')
                setCreateParentId(null)
                setShowCreateModal(true)
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-crimson-600 text-white text-sm font-medium hover:bg-crimson-700 transition-colors"
            >
              <Plus size={16} />
              <span>{t('company.addParent', 'Add Parent Company')}</span>
            </button>
          )}
          
          {showCreateButton && selectedParentId && (
            <button
              type="button"
              onClick={() => {
                setCreateType('illaka')
                setCreateParentId(selectedParentId)
                setShowCreateModal(true)
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
            >
              <Plus size={16} />
              <span>{t('company.addChild', 'Add Sub-Company')}</span>
            </button>
          )}
        </div>

        <CreateCompanyModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSuccess={handleCreateSuccess}
          companyType={createType}
          parentId={createParentId}
          parentName={createParentId ? selectedParent?.name : undefined}
          title={createType === 'central' 
            ? t('company.createParentTitle', 'Create Parent Company')
            : t('company.createChildTitle', 'Create Sub-Company')}
        />

        {editCompany && (
          <CreateCompanyModal
            isOpen={!!editCompany}
            onClose={() => setEditCompany(null)}
            onSuccess={handleCreateSuccess}
            mode="edit"
            initialData={editCompany}
            title={t('company.editTitle', 'Edit Company')}
          />
        )}
      </div>
    )
  }

  // Compact mode (Header switcher)
  return (
    <div className="relative" ref={dropdownRef}>
      {/* Trigger button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onClose?.()}
        className={`
          flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors
          bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600
          hover:bg-slate-50 dark:hover:bg-slate-700/50
          text-slate-700 dark:text-slate-300
        `}
        aria-haspopup="listbox"
        aria-expanded="true"
      >
        <div className="flex items-center gap-2">
          {selectedCompany && (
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
              <span className="font-medium truncate max-w-[200px]">
                {selectedCompany.name}
              </span>
              {selectedCompany.code && (
                <span className="text-xs text-slate-400 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono">
                  {selectedCompany.code}
                </span>
              )}
            </>
          )}
          {!selectedCompany && (
            <span className="text-slate-500">{t('company.select', 'Select Company')}</span>
          )}
        </div>
        <ChevronDown size={16} className="text-slate-400" />
      </button>

      {/* Dropdown */}
      <div className="absolute right-0 mt-2 w-[360px] max-h-[60vh] bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden z-50">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <h3 className="font-semibold text-slate-900 dark:text-white">
            {t('company.switcher', 'Switch Company')}
          </h3>
          {showCreateButton && allowCreateParent && (
            <button
              type="button"
              onClick={() => {
                setCreateType('central')
                setCreateParentId(null)
                setShowCreateModal(true)
              }}
              className="text-sm text-crimson-600 hover:text-crimson-700"
            >
              {t('company.createParent', 'Create Parent')}
            </button>
          )}
        </div>

        {/* Search & List */}
        <FlatCompanyList
          companies={companies}
          selectedId={selectedCompanyId}
          onSelect={(company) => {
            onSelect?.(company)
            onClose?.()
          }}
          searchPlaceholder={t('company.searchPlaceholder', 'Search…')}
          showSearch={true}
        />

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-700">
          <div className="text-xs text-slate-500 dark:text-slate-400 mb-2">
            {t('company.current', 'Current:')} {selectedCompany?.name || t('common.none', 'None')}
          </div>
          <button
            type="button"
            onClick={() => onClose?.()}
            className="w-full py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            {t('common.done', 'Done')}
          </button>
        </div>
      </div>

      <CreateCompanyModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={handleCreateSuccess}
        companyType={createType}
        parentId={createParentId}
        parentName={createParentId ? selectedParent?.name : undefined}
        title={createType === 'central' 
          ? t('company.createParentTitle', 'Create Parent Company')
          : t('company.createChildTitle', 'Create Sub-Company')}
      />
    </div>
  )
}

/** CompanySwitcher - simplified wrapper for header use */
export function CompanySwitcher({
  selectedCompanyId,
  onSelect,
  onClose,
  className = '',
}: {
  selectedCompanyId?: string
  onSelect: (company: Company) => void
  onClose: () => void
  className?: string
}) {
  const { companies } = useCompany()

  return (
    <CompanySelector
      mode="compact"
      selectedCompanyId={selectedCompanyId}
      onSelect={onSelect}
      onClose={onClose}
      showCreateButton={false}
      className={className}
    />
  )
}