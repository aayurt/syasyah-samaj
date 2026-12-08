import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, RefreshCw, Trash2, TreePine, Table2, Power } from 'lucide-react'
import AccountDetailsDrawer from '../../../features/accounting/coa/components/AccountDetailsDrawer'
import AccountFilters, {
  EMPTY_FILTERS,
  type AccountFilterState,
} from '../../../features/accounting/coa/components/AccountFilters'
import AccountForm from '../../../features/accounting/coa/components/AccountForm'
import AccountSearch from '../../../features/accounting/coa/components/AccountSearch'
import AccountTable from '../../../features/accounting/coa/components/AccountTable'
import AccountTree from '../../../features/accounting/coa/components/AccountTree'
import {
  filterTree,
  flattenTree,
  type AccountNode,
} from '../../../features/accounting/coa/lib/directory'
import { effectiveStatus } from '../../../features/accounting/coa/components/AccountStatusBadge'
import type { AccountIntegrity, CoaAccount } from '../../../features/accounting/coa/lib/types'
import { useAccountDirectory } from '../../../features/accounting/coa/lib/useAccountDirectory'
import { useAccountTaxonomy } from '../../../features/accounting/coa/lib/useAccountTaxonomy'
import { useCapabilities } from '../../../features/accounting/coa/lib/useCapabilities'
import { api } from '../../../lib/api'
import { pushToast } from '../../../lib/toast'
import { useSyncState } from '../../../lib/offline'
import { usePagination } from '../../../lib/usePagination'
import { useSortSearch, type SortState } from '../../../lib/useSortSearch'
import { useTenant } from '../../../lib/tenant'
import { useT } from '../../../lib/i18n'
import { Pagination } from '../../../components/ui/Pagination'

type ViewMode = 'tree' | 'table'

const matchesFilters = (account: CoaAccount, filters: AccountFilterState): boolean => {
  if (filters.type && account.type !== filters.type) return false
  if (filters.class && String(account.class ?? '') !== filters.class) return false
  if (filters.status && effectiveStatus(account.status, account.active) !== filters.status)
    return false
  if (filters.classified === 'complete' && !account.statementSection) return false
  if (filters.classified === 'missing' && account.statementSection) return false
  if (
    filters.group &&
    String((account.group as { id?: unknown })?.id ?? account.group ?? '') !== filters.group
  )
    return false
  return true
}

const valueOf = (node: AccountNode, key: string): string | number | null => {
  const account = node.account
  switch (key) {
    case 'code':
      return account.code ?? ''
    case 'name':
      return account.name
    case 'type':
      return account.type
    case 'section':
      return account.statementSection ?? ''
    case 'status':
      return effectiveStatus(account.status, account.active)
    default:
      return null
  }
}

/**
 * Phase 3 Accounts tab — the only surface switched on with the unified UI.
 * Uses the shared COA primitives; legacy `/accounts` stays untouched when the
 * kill-switch flag is off.
 */
export default function AccountsTab() {
  const t = useT()
  const { tenantId } = useTenant()
  const caps = useCapabilities()
  const { taxonomy } = useAccountTaxonomy()
  const directory = useAccountDirectory()
  const { online } = useSyncState()
  const [searchParams, setSearchParams] = useSearchParams()

  const [view, setView] = useState<ViewMode>(() =>
    searchParams.get('view') === 'table' ? 'table' : 'tree',
  )
  const [filters, setFilters] = useState<AccountFilterState>(EMPTY_FILTERS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [formAccount, setFormAccount] = useState<CoaAccount | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [integrity, setIntegrity] = useState<AccountIntegrity | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const initialQuery = searchParams.get('q') ?? ''
  const initialSort: SortState = {
    key: searchParams.get('sort') ?? 'code',
    dir: searchParams.get('dir') === 'desc' ? 'desc' : 'asc',
  }

  const syncToUrl = useCallback(
    (query: string, sort: SortState) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (query) params.set('q', query)
          else params.delete('q')
          if (sort.key && sort.key !== 'code') params.set('sort', sort.key)
          else params.delete('sort')
          if (sort.dir !== 'asc') params.set('dir', sort.dir)
          else params.delete('dir')
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const filterActive = Object.values(filters).some(Boolean)

  const filteredTree = useMemo(() => {
    const tree = filterActive
      ? filterTree(directory.tree, (account) => matchesFilters(account, filters))
      : directory.tree
    return tree
  }, [directory.tree, filters, filterActive])

  const flatVisible = useMemo(
    () => flattenTree(filteredTree).map((node) => ({ node, account: node.account })),
    [filteredTree],
  )

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(flatVisible, {
    searchable: ({ account }) =>
      `${account.code ?? ''} ${account.name} ${account.statementSection ?? ''}`,
    valueOf: ({ node }, key) => valueOf(node, key),
    defaultSort: initialSort,
    initialQuery,
    initialSort,
    onChange: syncToUrl,
  })

  const { pageRows, state, actions } = usePagination(visible, { pageSize: 50 })

  const selectedAccount = useMemo(
    () => directory.accounts.find((account) => String(account.id) === selectedId) ?? null,
    [directory.accounts, selectedId],
  )

  const canWrite = online && caps.canCreate
  const canEdit = online && caps.canEdit

  const reload = useCallback(() => directory.reload(), [directory])

  const openCreate = (prefill?: CoaAccount | null) => {
    setFormAccount(prefill ?? null)
    setIntegrity(null)
    setFormOpen(true)
  }

  const openEdit = async (account: CoaAccount) => {
    setBusyId(String(account.id))
    try {
      const details = await api<AccountIntegrity>(`/gl-accounts/${account.id}/integrity`, {
        immediate: true,
      })
      setIntegrity(details)
      setFormAccount(account)
      setFormOpen(true)
    } catch (err: unknown) {
      pushToast('error', 'Could not open account', err instanceof Error ? err.message : undefined)
    } finally {
      setBusyId(null)
    }
  }

  const save = async (payload: Record<string, unknown>) => {
    if (!online) {
      pushToast('warning', 'Offline', 'Structural chart changes need a connection.')
      throw new Error('Offline — reconnect to save account changes.')
    }
    if (formAccount) {
      await api(`/gl-accounts/${formAccount.id}`, { method: 'PATCH', body: payload })
      pushToast('success', `Account ${payload.code ?? formAccount.code} updated`)
    } else {
      const created = await api<{ id: number | string }>('/gl-accounts', {
        method: 'POST',
        body: { ...payload, ...(tenantId ? { tenant: tenantId } : {}) },
      })
      setSelectedId(String(created?.id ?? ''))
      pushToast('success', `Account ${payload.code ?? ''} created`.trim())
    }
    reload()
  }

  const deactivate = async (account: CoaAccount) => {
    setBusyId(String(account.id))
    try {
      await api(`/gl-accounts/${account.id}`, {
        method: 'PATCH',
        body: { status: 'inactive', active: false },
      })
      pushToast('success', `Account ${account.code ?? account.name} deactivated`)
      reload()
    } catch (err: unknown) {
      pushToast('error', 'Could not deactivate', err instanceof Error ? err.message : undefined)
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (account: CoaAccount) => {
    setBusyId(String(account.id))
    try {
      const details = await api<AccountIntegrity>(`/gl-accounts/${account.id}/integrity`, {
        immediate: true,
      })
      if (!details.canDelete) {
        pushToast(
          'warning',
          t('coa.cannotDeleteTitle', 'Account cannot be deleted'),
          details.deleteReasons[0] ?? 'The account is still referenced.',
        )
        return
      }
      if (!window.confirm(`Delete account ${account.code ?? ''} · ${account.name}?`)) return
      await api(`/gl-accounts/${account.id}`, { method: 'DELETE' })
      pushToast('success', 'Account deleted')
      if (String(account.id) === selectedId) setSelectedId(null)
      reload()
    } catch (err: unknown) {
      pushToast('error', 'Could not delete', err instanceof Error ? err.message : undefined)
    } finally {
      setBusyId(null)
    }
  }

  const initialize = async () => {
    setBusyId('initialize')
    try {
      const result = await api<{
        createdGroups: number
        createdAccounts: number
        skippedGroups: number
        skippedAccounts: number
      }>('/gl-accounts/initialize-chart', {
        method: 'POST',
        body: tenantId ? { tenant: tenantId } : {},
        immediate: true,
      })
      pushToast(
        'success',
        t('coa.standardChartReady', 'Standard chart ready'),
        `${result.createdGroups} headings and ${result.createdAccounts} accounts created, ${result.skippedGroups + result.skippedAccounts} already existed.`,
      )
      reload()
    } catch (err: unknown) {
      pushToast('error', 'Could not initialize', err instanceof Error ? err.message : undefined)
    } finally {
      setBusyId(null)
    }
  }

  const empty = directory.accounts.length === 0 && !directory.loading
  const selectedFormAccount = formAccount

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <AccountSearch value={query} onChange={setQuery} resultCount={visible.length} />
          <AccountFilters
            value={filters}
            onChange={setFilters}
            taxonomy={taxonomy}
            groups={directory.groups}
          />
        </div>
        <div className="flex items-center gap-2">
          <div
            className="inline-flex rounded border border-slate-300 bg-white"
            role="group"
            aria-label={t('coa.viewModeAria', 'View mode')}
          >
            <button
              type="button"
              onClick={() => setView('tree')}
              aria-pressed={view === 'tree'}
              className={`flex items-center gap-1 rounded-l px-2.5 py-1.5 text-xs font-medium ${
                view === 'tree' ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <TreePine size={14} /> Tree
            </button>
            <button
              type="button"
              onClick={() => setView('table')}
              aria-pressed={view === 'table'}
              className={`flex items-center gap-1 rounded-r border-l border-slate-200 px-2.5 py-1.5 text-xs font-medium ${
                view === 'table'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Table2 size={14} /> Table
            </button>
          </div>
          <button
            type="button"
            onClick={reload}
            disabled={directory.loading}
            className="rounded border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            aria-label={t('coa.refreshAccountsAria', 'Refresh accounts')}
          >
            <RefreshCw size={14} />
          </button>
          {caps.canCreate && (
            <button
              type="button"
              onClick={() => openCreate(null)}
              disabled={!canWrite}
              title={!online ? 'Reconnect to create accounts' : undefined}
              className="flex items-center gap-1 rounded bg-crimson-600 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              <Plus size={14} /> New account
            </button>
          )}
        </div>
      </div>

      {!online && (
        <p className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700">
          Offline — chart changes are disabled until the connection returns.
        </p>
      )}
      {directory.error && (
        <p className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
          {directory.error}
        </p>
      )}

      {directory.loading && directory.accounts.length === 0 ? (
        <p className="px-4 py-8 text-sm text-slate-500">Loading accounts…</p>
      ) : empty ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-sm font-semibold text-slate-700">{t('coa.noAccountsYet', 'This company has no accounts yet')}</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Start from the standard chart: headings and baseline accounts are created once and are
            safe to run again (existing records are skipped).
          </p>
          {caps.canInitializeChart ? (
            <button
              type="button"
              onClick={initialize}
              disabled={!canWrite || busyId === 'initialize'}
              className="mt-4 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {busyId === 'initialize' ? 'Creating…' : 'Create standard chart'}
            </button>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Ask a company administrator to initialize the chart.
            </p>
          )}
        </div>
      ) : view === 'tree' ? (
        <div className="rounded-lg border border-slate-200 bg-white p-2">
          <AccountTree nodes={filteredTree} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white">
          <AccountTable
            rows={pageRows.map((row) => row.node)}
            taxonomy={taxonomy}
            sort={sort}
            onSort={toggleSort}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
          <Pagination state={state} actions={actions} className="border-t border-slate-200 px-3" />
        </div>
      )}

      {selectedAccount && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
          <span className="font-mono text-xs text-slate-500">{selectedAccount.code}</span>
          <span className="font-medium text-slate-800">{selectedAccount.name}</span>
          <span className="flex-1" />
          {canEdit && (
            <button
              type="button"
              onClick={() => void openEdit(selectedAccount)}
              disabled={busyId === String(selectedAccount.id)}
              className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Edit
            </button>
          )}
          {canEdit &&
            effectiveStatus(selectedAccount.status, selectedAccount.active) === 'active' && (
              <button
                type="button"
                onClick={() => void deactivate(selectedAccount)}
                disabled={busyId === String(selectedAccount.id)}
                className="flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Power size={12} /> Deactivate
              </button>
            )}
          {caps.canDelete && (
            <button
              type="button"
              onClick={() => void remove(selectedAccount)}
              disabled={busyId === String(selectedAccount.id)}
              className="flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              <Trash2 size={12} /> Delete
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      )}

      <AccountDetailsDrawer
        isOpen={Boolean(selectedAccount)}
        onClose={() => setSelectedId(null)}
        account={selectedAccount}
        taxonomy={taxonomy}
        tenantId={tenantId}
      />

      <AccountForm
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        account={selectedFormAccount}
        accounts={directory.accounts}
        groups={directory.groups}
        taxonomy={taxonomy}
        integrity={integrity}
        canManageSystem={caps.canCreateSharedHeadings}
        onSave={save}
      />
    </div>
  )
}
