import { useMemo } from 'react'
import { NavLink, Navigate } from 'react-router-dom'
import { FolderTree } from 'lucide-react'
import DataStatus from '../../components/DataStatus'
import PageGuide from '../../components/PageGuide'
import AccountScopeBadge from '../../features/accounting/coa/components/AccountScopeBadge'
import { useCapabilities } from '../../features/accounting/coa/lib/useCapabilities'
import { useTenant } from '../../lib/tenant'
import { useT } from '../../lib/i18n'
import AccountsTab from './tabs/AccountsTab'
import PlaceholderTab from './tabs/PlaceholderTab'

export type CoaTab = 'accounts' | 'groups' | 'templates' | 'mappings'

const TABS: { key: CoaTab; label: string; to: string }[] = [
  { key: 'accounts', label: 'Accounts', to: '/accounts' },
  { key: 'groups', label: 'Headings', to: '/accounts/groups' },
  { key: 'templates', label: 'Templates', to: '/accounts/templates' },
  { key: 'mappings', label: 'Mappings', to: '/accounts/mappings' },
]

const PLACEHOLDER_COPY: Record<
  Exclude<CoaTab, 'accounts' | 'groups'>,
  { title: string; body: string }
> = {
  templates: {
    title: 'Account templates',
    body: 'Template management for parent companies ships with the unified UI rollout (templates phase). Until then, templates are read through the existing Account Mappings page.',
  },
  mappings: {
    title: 'Consolidation mappings',
    body: 'Branch-to-parent mappings move here with the unified UI rollout (mappings phase). Until then, use the existing Account Mappings page.',
  },
}

/**
 * Unified Chart of Accounts module shell.
 *
 * Phase 3 wires the Accounts tab; the remaining routes exist so deep links and
 * role gating are correct from the start. The module is only rendered when the
 * `coa.unifiedUi` runtime flag is on (default off).
 */
export default function CoaModulePage({ tab }: { tab: CoaTab }) {
  const t = useT()
  const { tenantId, tenants } = useTenant()
  const caps = useCapabilities()
  const tenant = useMemo(
    () => tenants.find((item) => String(item.id) === String(tenantId)) ?? null,
    [tenants, tenantId],
  )

  if (!caps.canView) return <Navigate to="/" replace />

  const visibleTabs = TABS.filter(({ key }) => {
    if (key === 'templates') return caps.canSeeTemplates
    if (key === 'mappings') return caps.canSeeMappings
    return true
  })

  if (!visibleTabs.some(({ key }) => key === tab)) {
    return <Navigate to="/accounts" replace />
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-crimson-50 text-crimson-700">
            <FolderTree size={18} />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-slate-800">{t('coa.moduleTitle', 'Chart of Accounts')}</h1>
            <p className="text-xs text-slate-500">
              Accounts, headings, templates and consolidation mappings in one place.
            </p>
          </div>
          <AccountScopeBadge tenant={tenant} tenants={tenants} />
        </div>
        <DataStatus />
      </div>

      <PageGuide
        storageKey="coa-unified-page"
        title={t('coa.guideTitle', 'Chart of Accounts Guide')}
        description={t('coa.moduleGuideDesc', 'One module manages the chart: accounts for the active company, headings that group them, templates owned by parent companies, and the mappings that consolidate branches into the parent.')}
        tips={[
          t('coa.moduleGuideTip1', 'Scope is fixed by the company switcher — branch users only ever see and edit their own company.'),
          t('coa.moduleGuideTip2', 'Locked fields mean the account already has postings; create a new account instead of reclassifying it.'),
          t('coa.moduleGuideTip3', 'Headings and templates are shared structure. Ask an administrator if you need a new shared heading.'),
        ]}
      />

      <nav className="flex gap-1 border-b border-slate-200" aria-label={t('coa.sectionsAria', 'Chart of Accounts sections')}>
        {visibleTabs.map(({ key, label, to }) => (
          <NavLink
            key={key}
            to={to}
            end={key === 'accounts'}
            className={({ isActive }) =>
              `-mb-px rounded-t border-b-2 px-3 py-2 text-sm font-medium ${
                isActive
                  ? 'border-crimson-600 text-crimson-700'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>

      {tab === 'accounts' && <AccountsTab />}
      {tab === 'groups' && (
        <PlaceholderTab
          title={t('coa.headingsPaneTitle', 'Account headings')}
          body={t('coa.headingsPaneBody', 'A single heading manager ships in the next rollout phase. Until then, headings are created from the Accounts page.')}
        />
      )}
      {tab === 'templates' && <PlaceholderTab {...PLACEHOLDER_COPY.templates} />}
      {tab === 'mappings' && <PlaceholderTab {...PLACEHOLDER_COPY.mappings} />}
    </div>
  )
}
