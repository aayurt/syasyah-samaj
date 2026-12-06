import { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, Check, MapPin, Plus, Search, X } from 'lucide-react'
import { useT } from '../lib/i18n'

export interface OrganisationOption {
  id: string
  name: string
  code?: string
  type?: 'central' | 'illaka'
  parentId?: string | null
}

interface SwitchOrganisationModalProps {
  open: boolean
  onClose: () => void
  companies: OrganisationOption[]
  currentId: string
  onSwitch: (id: string) => void
  canAddParent?: boolean
  onAddParent?: () => void
}

interface OrganisationGroup {
  parent: OrganisationOption
  children: OrganisationOption[]
}

/**
 * Grouped company picker used by Settings → Company Profile.
 *
 * Lists every parent company with its sub-companies nested underneath and lets
 * the user switch the active company for the whole app. Pure presentation: the
 * tenant switch itself is delegated to `onSwitch`.
 */
export default function SwitchOrganisationModal({
  open,
  onClose,
  companies,
  currentId,
  onSwitch,
  canAddParent = false,
  onAddParent,
}: SwitchOrganisationModalProps) {
  const t = useT()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  const { groups, orphans } = useMemo(() => {
    const sorted = [...companies].sort((a, b) => a.name.localeCompare(b.name))
    const childrenByParent = new Map<string, OrganisationOption[]>()
    const parentIds = new Set(sorted.filter((c) => !c.parentId).map((c) => c.id))
    const orphanList: OrganisationOption[] = []
    for (const company of sorted) {
      if (!company.parentId) continue
      const key = String(company.parentId)
      if (!parentIds.has(key)) {
        orphanList.push(company)
        continue
      }
      const list = childrenByParent.get(key) || []
      list.push(company)
      childrenByParent.set(key, list)
    }
    const q = query.trim().toLowerCase()
    const matches = (company: OrganisationOption) =>
      !q || `${company.name} ${company.code || ''}`.toLowerCase().includes(q)

    const grouped: OrganisationGroup[] = []
    for (const parent of sorted.filter((c) => !c.parentId)) {
      const children = (childrenByParent.get(parent.id) || []).sort((a, b) => a.name.localeCompare(b.name))
      const parentMatches = matches(parent)
      const visibleChildren = parentMatches ? children : children.filter(matches)
      if (parentMatches || visibleChildren.length > 0) {
        grouped.push({ parent, children: visibleChildren })
      }
    }
    return {
      groups: grouped,
      orphans: orphanList.filter(matches),
    }
  }, [companies, query])

  if (!open) return null

  const currentIsListed =
    companies.some((c) => c.id === currentId) ||
    groups.some((g) => g.parent.id === currentId || g.children.some((c) => c.id === currentId))

  const rowClasses = (isCurrent: boolean) =>
    isCurrent
      ? 'bg-crimson-50 text-crimson-700'
      : 'text-slate-700 hover:bg-slate-50'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="switch-organisation-title"
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 id="switch-organisation-title" className="text-sm font-semibold text-slate-900">
              {t('settings.switchOrganisation', 'Switch Organisation')}
            </h2>
            <p className="text-xs text-slate-500">
              {t('settings.switchOrganisationHint', 'Choose a parent company or one of its sub-companies.')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        </div>

        {/* Search */}
        <div className="border-b border-slate-100 px-4 py-2">
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <Search size={13} className="shrink-0 text-slate-400" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('settings.searchCompany', 'Search companies…')}
              className="w-full bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
            />
          </div>
        </div>

        {/* Company list */}
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {groups.length === 0 && orphans.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-400">
              {t('settings.noCompaniesFound', 'No companies match your search.')}
            </div>
          ) : (
            <>
              {groups.map(({ parent, children }) => {
                const parentCurrent = parent.id === currentId
                return (
                  <div key={parent.id} className="border-b border-slate-100 last:border-0">
                    <button
                      type="button"
                      onClick={() => onSwitch(parent.id)}
                      aria-current={parentCurrent ? 'true' : undefined}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm ${rowClasses(parentCurrent)}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Building2 size={14} className={parentCurrent ? 'text-crimson-600' : 'text-slate-400'} />
                        <span className="truncate font-medium">{parent.name}</span>
                        {parent.code && <span className="text-xs font-mono text-slate-400">({parent.code})</span>}
                      </span>
                      {parentCurrent ? (
                        <span className="flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-crimson-700">
                          <Check size={11} /> {t('settings.current', 'Current')}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {children.length} {t('settings.childrenShort', 'sub')}
                        </span>
                      )}
                    </button>
                    {children.length > 0 && (
                      <div className="pb-1 pl-8 pr-2">
                        {children.map((child) => {
                          const childCurrent = child.id === currentId
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => onSwitch(child.id)}
                              aria-current={childCurrent ? 'true' : undefined}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs ${rowClasses(childCurrent)}`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <MapPin size={11} className={childCurrent ? 'text-crimson-500' : 'text-slate-300'} />
                                <span className="truncate">{child.name}</span>
                                {child.code && <span className="text-[10px] font-mono text-slate-400">({child.code})</span>}
                              </span>
                              {childCurrent && (
                                <span className="flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-crimson-700">
                                  <Check size={10} /> {t('settings.current', 'Current')}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}

              {orphans.length > 0 && (
                <div className="border-t border-slate-100">
                  <div className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {t('settings.otherCompanies', 'Other companies')}
                  </div>
                  {orphans.map((company) => {
                    const isCurrent = company.id === currentId
                    return (
                      <button
                        key={company.id}
                        type="button"
                        onClick={() => onSwitch(company.id)}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm ${rowClasses(isCurrent)}`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <MapPin size={13} className={isCurrent ? 'text-crimson-600' : 'text-slate-400'} />
                          <span className={`truncate ${isCurrent ? 'font-medium' : ''}`}>{company.name}</span>
                          {company.code && <span className="text-xs font-mono text-slate-400">({company.code})</span>}
                        </span>
                        {isCurrent && (
                          <span className="flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-crimson-700">
                            <Check size={11} /> {t('settings.current', 'Current')}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}

          {!currentIsListed && companies.length > 0 && !query && (
            <div className="px-4 py-2 text-[11px] text-slate-400">
              {t('settings.currentCompanyUnlisted', 'Current company is not in this list.')}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-100 px-4 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-slate-400">
              {t('settings.switchOrganisationNote', 'Switching changes the active company across the app.')}
            </p>
            {canAddParent && onAddParent && (
              <button
                type="button"
                onClick={onAddParent}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-crimson-700 transition-colors"
              >
                <Plus size={12} />
                <span>{t('settings.addParentCompany', 'Add Parent Company')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
