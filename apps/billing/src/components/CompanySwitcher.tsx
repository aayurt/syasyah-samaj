import { useEffect, useMemo, useState } from 'react'
import { Building2, MapPin, Lock, Plus, ChevronDown } from 'lucide-react'
import { useTenant } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { CreateCompanyModal } from '../features/company/components/CreateCompanyModal'
import type { Company, CompanyType } from '../features/company/types/company.types'
import { LiquidButton } from './ui/LiquidButton'

export default function CompanySwitcher() {
  const { tenantId, setTenantId, tenants, isCentral, isIllaka, isSuperAdmin, isAdmin, illakaCode } = useTenant()
  const t = useT()
  const [open, setOpen] = useState(false)
  /** Which create dialog is open, and the parent it belongs under. */
  const [createModal, setCreateModal] = useState<{ type: CompanyType; parentId: string | null } | null>(null)
  /** Company just created — selected once the refreshed tenant list contains it. */
  const [pendingSelect, setPendingSelect] = useState<string | null>(null)

  const currentTenant = useMemo(() => {
    if (!tenantId) return null
    return tenants.find(t => t.id === tenantId) || null
  }, [tenantId, tenants])

  // Build the accessible list based on role
  const accessibleCompanies = useMemo(() => {
    if (isIllaka) {
      // Illaka users: only their assigned company
      return tenants.filter(t => t.id === tenantId)
    }
    if (isCentral) {
      // Super-admin/admin central users: all parent companies + their children
      const parents = tenants.filter(t => t.type === 'central' || (!t.parentId && t.type !== 'illaka'))
      const children = tenants.filter(t => t.parentId)
      return [...parents, ...children]
    }
    // Fallback: show all
    return tenants
  }, [tenants, isIllaka, isCentral, tenantId])

  // Sub-companies always hang off a parent company: when the active company is
  // itself a child, "Add sub-company" adds a sibling under the same parent.
  const parentTenant = useMemo(() => {
    if (!currentTenant) return null
    if (currentTenant.parentId) {
      return tenants.find(t => String(t.id) === String(currentTenant.parentId)) || null
    }
    return currentTenant
  }, [currentTenant, tenants])

  // Can the user create sub-companies under the current parent?
  const canAddChild = isAdmin && parentTenant !== null && parentTenant.allowSubCompanies !== false

  // Can the user create a parent company?
  const canAddParent = isSuperAdmin

  // After a create, TenantProvider refetches /tenants in response to
  // 'billing-settings-changed'; select the new company once it is in the list.
  useEffect(() => {
    if (!pendingSelect) return
    if (tenants.some(t => t.id === pendingSelect)) {
      setTenantId(pendingSelect)
      setPendingSelect(null)
    }
  }, [pendingSelect, tenants, setTenantId])

  const handleCreateSuccess = (company: Company) => {
    setCreateModal(null)
    // TenantProvider listens for this and re-reads /tenants.
    window.dispatchEvent(new Event('billing-settings-changed'))
    setPendingSelect(company.id)
  }

  // Whether to show the switcher at all
  const showSwitcher = accessibleCompanies.length > 1 || (canAddChild || canAddParent)

  if (!showSwitcher && isIllaka) {
    // Illaka user with single company: show a locked indicator
    return (
      <div className="flex items-center gap-2" data-testid="company-chip">
        <Lock size={14} className="text-slate-400" />
        <span className="px-3 py-1.5 text-sm font-medium bg-slate-100 text-slate-700 rounded-lg border border-slate-200">
          {t('tenant.current', 'Current:')} {illakaCode || currentTenant?.name || '—'}
        </span>
      </div>
    )
  }

  if (!showSwitcher) {
    // User with single accessible company: show a simple chip
    return (
      <div className="flex items-center gap-2" data-testid="company-chip">
        <span className="px-3 py-1.5 text-sm font-medium bg-slate-100 text-slate-700 rounded-lg border border-slate-200">
          {currentTenant?.name || '—'}
        </span>
      </div>
    )
  }

  const parentCompanies = accessibleCompanies.filter(c =>
    c.type === 'central' || (!c.parentId && c.type !== 'illaka')
  )

  return (
    <div className="relative" data-testid="company-switcher">
      <LiquidButton
        variant="outline"
        size="sm"
        onClick={() => setOpen(!open)}
        className="w-48 md:w-64 justify-between"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Building2 size={14} className="text-slate-500" />
        <span className="truncate">
          {currentTenant?.name || t('tenant.select', 'Select company')}
        </span>
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </LiquidButton>

      {open && (
        <>
          <div
            className="fixed inset-0 z-10"
            onClick={() => setOpen(false)}
            aria-hidden="true"
            data-testid="dropdown-backdrop"
          />
          <div className="absolute right-0 mt-1 z-20 w-56 md:w-72 rounded-lg border border-slate-200 bg-white shadow-lg py-1 max-h-[70vh] overflow-y-auto">
            {/* Header */}
            <div className="px-3 py-2 border-b border-slate-100 bg-slate-50/50">
              <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                {isCentral
                  ? t('tenant.organizations', 'Organizations')
                  : isIllaka
                    ? t('tenant.companySingular', 'Company')
                    : t('tenant.companies', 'Companies')}
              </div>
            </div>

            {/* Parent companies */}
            {parentCompanies.map(tenant => {
              const isSelected = tenantId === tenant.id
              const children = tenants.filter(t => String(t.parentId) === String(tenant.id))
              return (
                <div key={tenant.id} className="border-b border-slate-100">
                  <button
                    type="button"
                    onClick={() => { setTenantId(tenant.id); setOpen(false) }}
                    className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between ${
                      isSelected
                        ? 'bg-crimson-50 text-crimson-700'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Building2 size={14} className={isSelected ? 'text-crimson-600' : 'text-slate-400'} />
                      <span className="truncate font-medium">{tenant.name}</span>
                      {tenant.code && (
                        <span className="text-xs text-slate-400 font-mono">({tenant.code})</span>
                      )}
                    </span>
                    {children.length > 0 && (
                      <span className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full">
                        {children.length}
                      </span>
                    )}
                  </button>

                  {/* Children of this parent */}
                  {children.length > 0 && (
                    <div className="ml-7 mr-2 mt-0.5 mb-0.5 border-l-2 border-slate-100 pl-1 space-y-0.5">
                      {children.map(child => {
                        const childSelected = tenantId === child.id
                        return (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => { setTenantId(child.id); setOpen(false) }}
                            className={`w-full px-2 py-1 text-left text-xs flex items-center gap-1.5 ${
                              childSelected
                                ? 'bg-crimson-50/50 text-crimson-600'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <MapPin size={10} className={childSelected ? 'text-crimson-500' : 'text-slate-300'} />
                            <span className="truncate">{child.name}</span>
                            {child.code && (
                              <span className="text-[10px] text-slate-400 font-mono">({child.code})</span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}

            {/* Empty state */}
            {accessibleCompanies.length === 0 && (
              <div className="px-3 py-4 text-center text-sm text-slate-400">
                {t('tenant.noCompanies', 'No companies available')}
              </div>
            )}

            {/* Footer: role-gated actions */}
            {canAddParent && (
              <div className="mt-1 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    setCreateModal({ type: 'central', parentId: null })
                  }}
                  className="w-full px-3 py-2 text-left text-xs flex items-center gap-1.5 text-crimson-600 hover:bg-crimson-50 transition-colors"
                >
                  <Plus size={12} />
                  <span>{t('company.addParent', 'Add parent company')}</span>
                </button>
              </div>
            )}

            {canAddChild && (
              <div className="mt-1 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    setCreateModal({ type: 'illaka', parentId: parentTenant?.id ?? null })
                  }}
                  className="w-full px-3 py-2 text-left text-xs flex items-center gap-1.5 text-emerald-600 hover:bg-emerald-50 transition-colors"
                >
                  <Plus size={12} />
                  <span>{t('company.addChild', 'Add sub-company')}</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create parent / sub-company, launched from the dropdown actions. */}
      <CreateCompanyModal
        isOpen={createModal !== null}
        onClose={() => setCreateModal(null)}
        onSuccess={handleCreateSuccess}
        companyType={createModal?.type ?? 'illaka'}
        parentId={createModal?.parentId ?? null}
        parentName={
          createModal?.parentId
            ? tenants.find(t => t.id === createModal.parentId)?.name
            : undefined
        }
        title={
          createModal?.type === 'central'
            ? t('company.createParentTitle', 'Create Parent Company')
            : t('company.createChildTitle', 'Create Sub-Company')
        }
      />
    </div>
  )
}
