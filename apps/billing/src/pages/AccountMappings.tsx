/**
 * Account Mappings — consolidation mappings between a company's GL accounts and
 * the parent company's chart-of-accounts template accounts.
 *
 * A mapping is always scoped to the active company:
 * - branch (illaka) active → branch mapping: sourceTenant = branch,
 *   parentTenant = its parent accounting entity;
 * - parent/central active → parent mapping: sourceTenant = parentTenant = entity.
 *
 * Writes pass `immediate: true`: `account-mappings` is not on the offline sync
 * allow-list, so a queued write would be rejected as an unknown collection on
 * flush and disappear after the success toast.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link2, RefreshCw, TriangleAlert } from 'lucide-react'
import { api, type ListResponse } from '../lib/api'
import { useCachedList } from '../lib/useCachedList'
import { pushToast } from '../lib/toast'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { LiquidButton } from '../components/ui/LiquidButton'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import SearchBox from '../components/SearchBox'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

interface Mapping {
  id: number
  parentTenant: { id: number } | number
  sourceTenant: { id: number } | number
  sourceAccount: { id: number; code?: string; name?: string } | number
  parentTemplateAccount: { id: number; name?: string; code?: string } | number
  scope: 'parent' | 'branch'
  status: 'active' | 'unmapped' | 'pending-review' | 'rejected' | 'inactive'
  validation?: {
    typeCompatible?: boolean
    financialStatementCompatible?: boolean
    normalBalanceCompatible?: boolean
    currencyCompatible?: boolean
    postingEligible?: boolean
    templateActive?: boolean
    sectionCompatible?: boolean
    contraCompatible?: boolean
    classificationUnresolved?: boolean
  }
}

interface Account {
  id: number
  code?: string
  name: string
  type?: string
  level?: number
  active?: boolean
  postingAllowed?: boolean
}

interface Template {
  id: number
  name: string
  code?: string
  type?: string
  class?: string
  active?: boolean
  tenant?: { id: number } | number | null
}

const STATUS_CLASS: Record<Mapping['status'], string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  inactive: 'border-slate-200 bg-slate-100 text-slate-600',
  'pending-review': 'border-amber-200 bg-amber-50 text-amber-700',
  rejected: 'border-red-200 bg-red-50 text-red-700',
  unmapped: 'border-slate-200 bg-slate-100 text-slate-500',
}

const STATUS_I18N_KEYS: Record<Mapping['status'], string> = {
  active: 'accountMappings.statusActive',
  inactive: 'accountMappings.statusInactive',
  'pending-review': 'accountMappings.statusPendingReview',
  rejected: 'accountMappings.statusRejected',
  unmapped: 'accountMappings.statusUnmapped',
}

const STATUS_FALLBACKS: Record<Mapping['status'], string> = {
  active: 'Active',
  inactive: 'Inactive',
  'pending-review': 'Pending review',
  rejected: 'Rejected',
  unmapped: 'Unmapped',
}

const idOf = (v: unknown): number | undefined => {
  if (typeof v === 'object' && v !== null && 'id' in v) return Number((v as { id: number }).id)
  return v == null ? undefined : Number(v)
}

export default function AccountMappings() {
  const t = useT()
  const rowSync = useRowSyncStates('account-mappings')
  const { tenantId, tenants } = useTenant()
  const tenantQuery = useTenantQuery()

  const [query, setQuery] = useState('')
  const [sourceAccount, setSourceAccount] = useState('')
  const [templateAccount, setTemplateAccount] = useState('')
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState('')

  const [unmapped, setUnmapped] = useState<Account[]>([])
  const [unmappedLoading, setUnmappedLoading] = useState(false)
  const [unmappedError, setUnmappedError] = useState('')

  const hasCompany = !!tenantId

  const company = useMemo(
    () => tenants.find((c) => String(c.id) === String(tenantId)) ?? null,
    [tenants, tenantId],
  )
  const parentCompanyId = company?.parentId ? String(company.parentId) : null
  const entityId = parentCompanyId || tenantId
  const entity = useMemo(
    () => tenants.find((c) => String(c.id) === String(entityId)) ?? null,
    [tenants, entityId],
  )
  const scope: 'parent' | 'branch' = parentCompanyId ? 'branch' : 'parent'

  const {
    docs: mappings,
    setDocs: setMappings,
    loading: mappingsLoading,
    error: mappingsError,
  } = useCachedList<Mapping>(
    'account-mappings',
    { ...tenantQuery, depth: 1 },
    { enabled: hasCompany },
  )
  const { docs: accounts } = useCachedList<Account>(
    'gl-accounts',
    { ...tenantQuery, depth: 0, sort: 'code' },
    { enabled: hasCompany },
  )
  // Template accounts are owned by the accounting entity (the parent company);
  // branches use their parent's templates. Filtering by the entity keeps the
  // request small (the shared/legacy rows are duplicated by re-seeding).
  const { docs: templates } = useCachedList<Template>(
    'coa-template-accounts',
    { ...(entityId ? { tenant: entityId } : {}), depth: 0, sort: 'code' },
    { enabled: hasCompany && !!entityId },
  )

  const loadUnmapped = useCallback(async () => {
    if (!tenantId) {
      setUnmapped([])
      return
    }
    setUnmappedLoading(true)
    try {
      const res = await api<{ docs: Account[] }>('/account-mappings/unmapped', {
        query: { ...tenantQuery },
      })
      setUnmapped(res.docs || [])
      setUnmappedError('')
    } catch (e: unknown) {
      setUnmappedError(
        e instanceof Error ? e.message : t('accountMappings.loadError', 'Failed to load mappings'),
      )
    } finally {
      setUnmappedLoading(false)
    }
  }, [tenantId, tenantQuery, t])

  useEffect(() => {
    loadUnmapped()
  }, [loadUnmapped])

  const accountLabel = useCallback(
    (v: unknown) => {
      const id = idOf(v)
      const a = accounts.find((x) => x.id === id)
      return a ? `${a.code ? `${a.code} · ` : ''}${a.name}` : `#${id ?? '—'}`
    },
    [accounts],
  )

  const templateLabel = useCallback(
    (v: unknown) => {
      // depth: 1 mappings carry the template object, including rows owned by a
      // different entity (legacy) that the entity-scoped list does not contain.
      if (typeof v === 'object' && v !== null) {
        const obj = v as { code?: string; name?: string }
        if (obj.code || obj.name) return `${obj.code ? `${obj.code} · ` : ''}${obj.name ?? ''}`
      }
      const id = idOf(v)
      const tmp = templates.find((x) => x.id === id)
      return tmp ? `${tmp.code ? `${tmp.code} · ` : ''}${tmp.name}` : `#${id ?? '—'}`
    },
    [templates],
  )

  const warnings = useCallback(
    (m: Mapping): string[] => {
      const v = m.validation || {}
      const w: string[] = []
      if (v.typeCompatible === false) w.push(t('accountMappings.warnType', 'Type mismatch'))
      if (v.financialStatementCompatible === false)
        w.push(t('accountMappings.warnStatement', 'Statement mismatch'))
      if (v.currencyCompatible === false) w.push(t('accountMappings.warnCurrency', 'Currency mismatch'))
      if (v.templateActive === false) w.push(t('accountMappings.warnTemplate', 'Template inactive'))
      if (v.sectionCompatible === false) w.push(t('accountMappings.warnSection', 'Section mismatch'))
      if (v.contraCompatible === false) w.push(t('accountMappings.warnContra', 'Contra differs'))
      if (v.normalBalanceCompatible === false)
        w.push(t('accountMappings.warnBalance', 'Normal balance differs'))
      if (v.postingEligible === false) w.push(t('accountMappings.warnPosting', 'Non-posting account'))
      if (v.classificationUnresolved === true)
        w.push(t('accountMappings.warnClassification', 'Classification unresolved'))
      return w
    },
    [t],
  )

  const visibleMappings = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return mappings
    return mappings.filter((m) =>
      [accountLabel(m.sourceAccount), templateLabel(m.parentTemplateAccount), m.status, m.scope]
        .join(' ')
        .toLowerCase()
        .includes(q),
    )
  }, [mappings, query, accountLabel, templateLabel])

  const sourceOptions = useMemo(
    () =>
      unmapped
        .filter((a) => a.postingAllowed !== false && a.active !== false)
        .slice()
        .sort((a, b) => (a.code || '').localeCompare(b.code || '')),
    [unmapped],
  )
  // The list is already scoped to the entity, but re-seeding can leave several
  // rows with the same code; collapse to one option per code (lowest id) so the
  // picker stays readable.
  const templateOptions = useMemo(() => {
    const byCode = new Map<string, Template>()
    for (const tmp of templates) {
      if (tmp.active === false) continue
      const key = tmp.code || `id:${tmp.id}`
      const prev = byCode.get(key)
      if (!prev || tmp.id < prev.id) byCode.set(key, tmp)
    }
    return [...byCode.values()].sort((a, b) => (a.code || '').localeCompare(b.code || ''))
  }, [templates])

  const create = async () => {
    if (!tenantId || !sourceAccount || !templateAccount) return
    setSaving(true)
    setActionError('')
    try {
      const res = await api<{ doc: Mapping }>('/account-mappings', {
        method: 'POST',
        immediate: true,
        body: {
          sourceAccount: Number(sourceAccount),
          parentTemplateAccount: Number(templateAccount),
          scope,
          status: 'active',
          tenant: Number(tenantId),
          parentTenant: Number(entityId),
          sourceTenant: Number(tenantId),
        },
      })
      if (res?.doc) setMappings((prev) => [...prev, res.doc])
      setSourceAccount('')
      setTemplateAccount('')
      pushToast('success', t('accountMappings.created', 'Mapping created'))
      loadUnmapped()
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : t('accountMappings.createFailed', 'Create failed'))
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (m: Mapping) => {
    const next: Mapping['status'] = m.status === 'active' ? 'inactive' : 'active'
    setActionError('')
    try {
      await api(`/account-mappings/${m.id}`, {
        method: 'PATCH',
        immediate: true,
        body: { status: next },
      })
      setMappings((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: next } : x)))
      pushToast('success', t('accountMappings.updated', 'Mapping updated'))
      loadUnmapped()
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : t('accountMappings.updateFailed', 'Update failed'))
    }
  }

  const remove = async (m: Mapping) => {
    if (!window.confirm(t('accountMappings.deleteConfirm', 'Delete this mapping?'))) return
    setActionError('')
    try {
      await api(`/account-mappings/${m.id}`, { method: 'DELETE', immediate: true })
      setMappings((prev) => prev.filter((x) => x.id !== m.id))
      pushToast('success', t('accountMappings.deleted', 'Mapping deleted'))
      loadUnmapped()
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : t('accountMappings.deleteFailed', 'Delete failed'))
    }
  }

  const startMapping = (account: Account) => {
    setSourceAccount(String(account.id))
    document.getElementById('mapping-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const error = actionError || mappingsError || unmappedError

  const subtitle =
    scope === 'branch'
      ? t(
          'accountMappings.subtitleBranch',
          'Branch mappings — {company} accounts consolidate into {entity}.',
        )
          .replace('{company}', company?.name || String(tenantId))
          .replace('{entity}', entity?.name || String(entityId))
      : t(
          'accountMappings.subtitleParent',
          'Parent mappings — template accounts for {company}. Branch accounts map to these.',
        ).replace('{company}', company?.name || String(tenantId))

  if (!hasCompany) {
    return (
      <div className="w-full">
        <h1 className="text-lg font-semibold text-slate-900">
          {t('accountMappings.title', 'Account Mappings')}
        </h1>
        <div className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
          <Link2 className="mx-auto text-slate-300" size={26} />
          <p className="mt-3 text-sm font-medium text-slate-700">
            {t('accountMappings.noCompanyTitle', 'Select a company first')}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {t(
              'accountMappings.noCompanyBody',
              t('accountMappings.noCompany', 'Mappings belong to a company. Pick one from the company switcher in the header to see and manage its mappings.'),
            )}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full">
    <PageGuide
      storageKey="accountMappings-page"
      title={t('accountMappings.guideTitle', 'Account Mappings Guide')}
      description="Map branch accounts to parent template accounts for consolidation."
      tips={[
        "Select a company to view its mappings.",
        "Map each branch account to a parent account.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            {t('accountMappings.title', 'Account Mappings')}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          <DataStatus />
          <LiquidButton
            onClick={() => {
              loadUnmapped()
              setActionError('')
            }}
            variant="outline"
            size="sm"
            disabled={unmappedLoading || mappingsLoading}
          >
            <RefreshCw size={14} className={unmappedLoading || mappingsLoading ? 'animate-spin' : ''} />
            {t('accountMappings.refresh', 'Refresh')}
          </LiquidButton>
        </div>
      </div>

      {error && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <TriangleAlert size={15} />
          <span className="flex-1">{error}</span>
          <LiquidButton
            onClick={() => {
              setActionError('')
              loadUnmapped()
            }}
            variant="outline"
            size="xs"
          >
            {t('accountMappings.retry', 'Retry')}
          </LiquidButton>
        </div>
      )}

      <div id="mapping-form" className="mt-5 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            {t('accountMappings.createTitle', 'Create mapping')}
          </h2>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium tracking-wide text-slate-500 uppercase">
            {scope === 'branch'
              ? t('accountMappings.scopeBranchLabel', 'Branch scope')
              : t('accountMappings.scopeParentLabel', 'Parent scope')}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {scope === 'branch'
            ? t(
                'accountMappings.createHintBranch',
                t('accountMappings.branchDesc', 'Map a posting account of this branch to a template account owned by its parent company.'),
              )
            : t(
                'accountMappings.createHintParent',
                t('accountMappings.companyDesc', 'Map a posting account of this company to one of its template accounts.'),
              )}
        </p>

        <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="text-sm text-slate-700">
            {t('accountMappings.sourceAccount', 'Source GL account')}
            <select
              value={sourceAccount}
              onChange={(e) => setSourceAccount(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
            >
              <option value="">
                {sourceOptions.length
                  ? t('accountMappings.selectAccount', 'Select an account…')
                  : t('accountMappings.allMapped', 'Every posting account is already mapped')}
              </option>
              {sourceOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code ? `${a.code} · ` : ''}
                  {a.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm text-slate-700">
            {t('accountMappings.templateAccount', 'Template account')}
            <select
              value={templateAccount}
              onChange={(e) => setTemplateAccount(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
            >
              <option value="">{t('accountMappings.selectTemplate', 'Select a template account…')}</option>
              {templateOptions.map((tmp) => (
                <option key={tmp.id} value={tmp.id}>
                  {tmp.code ? `${tmp.code} · ` : ''}
                  {tmp.name}
                </option>
              ))}
            </select>
          </label>

          <LiquidButton
            onClick={create}
            variant="accent"
            size="sm"
            disabled={saving || !sourceAccount || !templateAccount}
          >
            <Link2 size={14} />
            {saving
              ? t('accountMappings.creating', 'Saving…')
              : t('accountMappings.create', 'Create & activate')}
          </LiquidButton>
        </div>
        {sourceOptions.length === 0 && !unmappedLoading && (
          <p className="mt-2 text-xs text-slate-500">
            {t(
              'accountMappings.allMappedHint',
              t('accountMappings.allMapped', 'No unmapped posting accounts left for this company. Deactivate a mapping below to re-map its account.'),
            )}
          </p>
        )}
      </div>

      {mappingsLoading && mappings.length === 0 ? (
        <TableSkeleton rows={6} />
      ) : (
        <div className="mt-5 rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2">
            <h2 className="text-sm font-semibold text-slate-800">
              {t('accountMappings.mappingsTitle', 'Mappings')}{' '}
              <span className="font-normal text-slate-400">
                ({visibleMappings.length}{' '}
                {visibleMappings.length === 1
                  ? t('accountMappings.rowSingular', 'row')
                  : t('accountMappings.rowPlural', 'rows')})
              </span>
            </h2>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('accountMappings.search', 'Search mappings…')}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs tracking-wide text-slate-500 uppercase">
                  <th className="px-4 py-2">{t('accountMappings.sourceAccount', 'Source account')}</th>
                  <th className="px-4 py-2">{t('accountMappings.templateAccount', 'Template account')}</th>
                  <th className="px-4 py-2">{t('accountMappings.scope', 'Scope')}</th>
                  <th className="px-4 py-2">{t('accountMappings.status', 'Status')}</th>
                  <th className="px-4 py-2">{t('accountMappings.warnings', 'Warnings')}</th>
                  <th className="px-4 py-2 text-right">{t('accountMappings.actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {visibleMappings.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      {mappings.length === 0
                        ? t('accountMappings.noMappings', 'No mappings yet for this company.')
                        : t('accountMappings.noMatch', 'No mappings match this search.')}
                    </td>
                  </tr>
                )}
                {visibleMappings.map((m) => {
                  const w = warnings(m)
                  return (
                    <tr key={m.id} className="border-b border-slate-50 align-top">
                      <td className="px-4 py-2 font-medium text-slate-800">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span>{accountLabel(m.sourceAccount)}</span>
                          <RowSyncPill state={rowSync(m.id)} collection="account-mappings" rowId={m.id} />
                        </span>
                      </td>
                      <td className="px-4 py-2 text-slate-700">
                        {templateLabel(m.parentTemplateAccount)}
                      </td>
                      <td className="px-4 py-2 text-slate-500">
                        {m.scope === 'branch'
                          ? t('accountMappings.scopeBranch', 'Branch')
                          : t('accountMappings.scopeParent', 'Parent')}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                            STATUS_CLASS[m.status] || STATUS_CLASS.unmapped
                          }`}
                        >
                          {t(
                            STATUS_I18N_KEYS[m.status] ?? 'accountMappings.statusUnmapped',
                            STATUS_FALLBACKS[m.status] ?? m.status,
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        {w.length === 0 ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {w.map((label) => (
                              <span
                                key={label}
                                className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700"
                              >
                                {label}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <LiquidButton onClick={() => toggleStatus(m)} variant="ghost" size="xs">
                          {m.status === 'active'
                            ? t('accountMappings.deactivate', 'Deactivate')
                            : t('accountMappings.activate', 'Activate')}
                        </LiquidButton>
                        <LiquidButton
                          onClick={() => remove(m)}
                          variant="ghost"
                          size="xs"
                          className="text-red-600"
                        >
                          {t('accountMappings.delete', 'Delete')}
                        </LiquidButton>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-5 rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
          <h2 className="text-sm font-semibold text-slate-800">
            {t('accountMappings.unmappedTitle', 'Unmapped accounts')}{' '}
            <span className="font-normal text-slate-400">({unmapped.length})</span>
          </h2>
        </div>
        {unmappedLoading && unmapped.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-400">
            {t('common.loading', 'Loading…')}
          </p>
        ) : unmapped.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-400">
            {t('accountMappings.noneUnmapped', 'Every account in this company has an active mapping.')}
          </p>
        ) : (
          <ul className="max-h-72 divide-y divide-slate-50 overflow-y-auto">
            {unmapped.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium text-slate-800">
                    {a.code ? `${a.code} · ` : ''}
                    {a.name}
                  </span>
                  <span className="ml-2 text-xs text-slate-400">{a.type || ''}</span>
                </span>
                <LiquidButton
                  onClick={() => startMapping(a)}
                  variant="ghost"
                  size="xs"
                  disabled={a.postingAllowed === false}
                  title={
                    a.postingAllowed === false
                      ? t('accountMappings.notPostable', 'Group account — not postable')
                      : undefined
                  }
                >
                  {t('accountMappings.map', 'Map')}
                </LiquidButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
