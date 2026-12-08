import React, { useMemo, useState } from 'react'
import { Account, AccountGroup, AccountType } from '../lib/types'
import ActionMenu from './ActionMenu'
import { Pencil, Trash2, ChevronRight, ChevronDown, Folder, FileText, Plus, Sparkles } from 'lucide-react'
import { useT } from '../lib/i18n'
import { usePagination } from '../lib/usePagination'
import { useSortSearch } from '../lib/useSortSearch'
import SortableTh from './SortableTh'
import { Pagination } from './ui/Pagination'

type AccountsTableProps = {
  accounts: Account[]
  groups: AccountGroup[]
  openings: Record<number, number>
  onEdit: (account: Account) => void
  onEditGroup: (group: AccountGroup) => void
  onDelete: (id: number, isGroup?: boolean) => void
  onConfigureCoa?: () => void
  onSeedCoa?: () => void
  onSeedHeadings?: () => void
  seeding?: boolean
  seedingHeadings?: boolean
  className?: string
  view?: 'tree' | 'table'
  /** When true, the caller already narrowed `accounts`/`groups` to rows with data. */
  inUseOnly?: boolean
  /** Shown in the in-use empty state so the user can return to the full chart. */
  onClearInUseFilter?: () => void
}

const TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
}

const TYPE_I18N_KEYS: Record<AccountType, string> = {
  asset: 'trialBalance.typeAssets',
  liability: 'trialBalance.typeLiabilities',
  equity: 'trialBalance.typeEquity',
  income: 'trialBalance.typeIncome',
  expense: 'trialBalance.typeExpenses',
}

export default function AccountsTable({
  accounts,
  groups,
  openings,
  onEdit,
  onEditGroup,
  onDelete,
  onConfigureCoa,
  onSeedCoa,
  onSeedHeadings,
  seeding = false,
  seedingHeadings = false,
  className,
  view = 'tree',
  inUseOnly = false,
  onClearInUseFilter,
}: AccountsTableProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<number>>(new Set())
  const [expandedAccounts, setExpandedAccounts] = useState<Set<number>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const t = useT()

  const toggleGroupCollapse = (groupId: number) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  const toggleAccountCollapse = (accountId: number) => {
    setExpandedAccounts((prev) => {
      const next = new Set(prev)
      if (next.has(accountId)) next.delete(accountId)
      else next.add(accountId)
      return next
    })
  }

  const isGroupCollapsed = (groupId: number) => collapsedGroups.has(groupId)
  const isAccountExpanded = (accountId: number) => expandedAccounts.has(accountId)

  // Resolve parent id from an account (Payload may return object at depth:1 or raw id)
  const parentIdOf = (a: Account): number | null => {
    const p = a.parent
    if (p === null || p === undefined) return null
    return typeof p === 'object' ? p.id : p
  }

  // Resolve parent id from an account group (groups can nest within groups)
  const groupParentId = (g: AccountGroup): number | null => {
    const p = g.parent
    if (p === null || p === undefined) return null
    return typeof p === 'object' ? p.id : p
  }

  // Filter accounts
  const filteredAccounts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return accounts
    return accounts.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        (a.code || '').toLowerCase().includes(q) ||
        (a.class || '').toLowerCase().includes(q),
    )
  }, [accounts, searchQuery])

  // Build parent → children map from filtered accounts
  const childrenByParent = useMemo(() => {
    const map = new Map<number | null, Account[]>()
    for (const a of filteredAccounts) {
      const pid = parentIdOf(a)
      if (!map.has(pid)) map.set(pid, [])
      map.get(pid)!.push(a)
    }
    return map
  }, [filteredAccounts])

  // Root accounts = accounts without a parent, i.e. the visible top of the
  // hierarchy for companies whose structure is account-based (no headings).
  const rootAccountCount = useMemo(
    () => filteredAccounts.filter((a) => !parentIdOf(a)).length,
    [filteredAccounts],
  )

  // Column sort for the flat table view. The tree view keeps its hierarchy
  // order (group/subgroup nesting *and* sibling order), so sorting is applied
  // to the table's own row list only — always before pagination, so page 1
  // shows the head of the sorted list.
  const groupLabelOf = (a: Account) => {
    const g = typeof a.group === 'object' && a.group !== null ? a.group : groups.find((x) => x.id === a.group)
    return g?.name ?? ''
  }

  const { sort, toggleSort, visible: sortedAccounts } = useSortSearch<Account>(filteredAccounts, {
    // Search is handled by the table's own filter above; this hook drives sorting.
    searchable: (a) => a.name,
    valueOf: (a, key) => {
      switch (key) {
        case 'code': return a.code ?? ''
        case 'name': return a.name
        case 'type': return a.type
        case 'group': return groupLabelOf(a)
        case 'opening': return openings[a.id] ?? a.openingBalance ?? 0
        default: return ''
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
  })

  const paginatedAccounts = view === 'table' ? sortedAccounts : filteredAccounts

  const { pageRows, state: pagState, actions: pagActions } = usePagination<Account>(paginatedAccounts, {
    pageSize: 15,
  })

  // Group accounts and groups by Type
  const types: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense']

  if (inUseOnly && accounts.length === 0) {
    return (
      <div className={`mx-auto  rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center ${className || ''}`}>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sky-50 text-sky-600">
          <Folder size={28} />
        </div>
        <h3 className="mt-4 text-base font-semibold text-slate-800">
          {t('coa.inUseEmptyTitle', 'No accounts with balances or activity')}
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 leading-relaxed">
          {t(
            'coa.inUseEmptyBody',
            'Accounts appear here once they carry a non-zero opening balance or a posted journal entry. The chart structure and every account are still there — they just have no figures yet.',
          )}
        </p>
        {onClearInUseFilter && (
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onClearInUseFilter}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
            >
              {t('coa.showAllAccounts', 'Show all accounts')}
            </button>
          </div>
        )}
      </div>
    )
  }

  if (accounts.length === 0) {
    return (
      <div className={`mx-auto  rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center ${className || ''}`}>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-crimson-50 text-crimson-600">
          <Folder size={28} />
        </div>
        <h3 className="mt-4 text-base font-semibold text-slate-800">
          {t('coa.noCoaTitle', 'No Chart of Accounts Configured')}
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 leading-relaxed">
          {t(
            'coa.noCoaBody',
            t('accounts.coaRequiredFirst', 'Chart of Accounts must be configured before recording transactions or setting up Opening Balances. You can initialize the standard accounts structure or create your own custom headings and subheadings.'),
          )}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {onSeedCoa && (
            <button
              type="button"
              onClick={onSeedCoa}
              disabled={seeding}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              <Sparkles size={16} />{' '}
              {seeding
                ? t('coa.initializing', 'Initializing…')
                : t('coa.seedRecommendedChart', 'Seed Recommended Chart')}
            </button>
          )}
          {onConfigureCoa && (
            <button
              type="button"
              onClick={onConfigureCoa}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
            >
              <Plus size={16} /> {t('coa.configureManually', 'Configure Manually')}
            </button>
          )}
        </div>
      {pagState.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {t('coa.pageOf', 'Page {page} of {pages} ({total} accounts)')
              .replace('{page}', String(pagState.page))
              .replace('{pages}', String(pagState.totalPages))
              .replace('{total}', String(pagState.total))}
          </span>
          <Pagination state={pagState} actions={pagActions} />
        </div>
      )}
    </div>
  )
}

  return (
    <div className={`mx-auto  space-y-5 ${className || ''}`}>
      {/* Search */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-slate-500">
          {t('coa.countOfTotal', '{shown} of {total}')
            .replace('{shown}', String(pageRows.length))
            .replace('{total}', String(filteredAccounts.length))}{' '}
          {t('coa.accountPlural', 'accounts')}
          {inUseOnly ? ` ${t('coa.inUseSuffix', 'in use')}` : ''}
          {groups.length > 0
            ? ` · ${groups.length} ${
                groups.length === 1 ? t('coa.headingSingular', 'heading') : t('coa.headingPlural', 'headings')
              }`
            : ` · ${rootAccountCount} ${
                rootAccountCount === 1
                  ? t('coa.rootAccountSingular', 'root account')
                  : t('coa.rootAccountPlural', 'root accounts')
              }`}
        </span>
        <input
          type="text"
          placeholder={t('coa.searchPlaceholder', 'Search name, code, class…')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-slate-500 shadow-sm"
        />
      </div>

      {!inUseOnly && groups.length === 0 && accounts.length > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
          <p className="text-sm font-medium text-sky-900">
            {t('coa.accountBasedTitle', 'Account-based chart of accounts')}
          </p>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-sky-800">
            {t('coa.accountBasedPrefix', "This company's {n} accounts form their own hierarchy")
              .replace('{n}', String(accounts.length))}
            {rootAccountCount > 0
              ? ` (${rootAccountCount} ${
                  rootAccountCount === 1
                    ? t('coa.rootAccountSingular', 'root account')
                    : t('coa.rootAccountPlural', 'root accounts')
                })`
              : ''}
            .{' '}
            {t(
              'coa.accountBasedSuffix',
              'Headings are optional for this structure — balances, postings and opening balances are not affected. Headings are never shared between companies.',
            )}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {onSeedHeadings && (
              <button
                type="button"
                onClick={onSeedHeadings}
                disabled={seedingHeadings}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-medium text-sky-900 shadow-sm transition-colors hover:bg-sky-100 disabled:opacity-50"
              >
                <Sparkles size={13} />
                {seedingHeadings
                  ? t('coa.creatingHeadings', 'Creating headings…')
                  : t('coa.createStandardHeadings', 'Create standard headings (no accounts)')}
              </button>
            )}
            {onConfigureCoa && (
              <button
                type="button"
                onClick={onConfigureCoa}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
              >
                <Plus size={13} /> {t('coa.structureAndHeadings', 'Structure & Headings')}
              </button>
            )}
          </div>
        </div>
      )}

      {pageRows.length === 0 && filteredAccounts.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
          {t('coa.noAccountsOnPage', 'No accounts on this page.')}
        </div>
      )}
      {filteredAccounts.length === 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
          {t('coa.noAccountsMatchQuery', 'No accounts match “{q}”.').replace(
            '{q}',
            searchQuery,
          )}
        </div>
      )}

      {view === 'table' ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 text-sm font-semibold text-slate-800 flex justify-between items-center">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-crimson-600" />
              {t('accounts.allAccounts', 'All Accounts')}
            </span>
            <span className="text-xs font-normal text-slate-400">
              {pageRows.length}{' '}
              {pageRows.length === 1
                ? t('coa.accountSingular', 'account')
                : t('coa.accountPlural', 'accounts')}
            </span>
          </div>
          <div className="overflow-x-auto overscroll-x-contain">
            <table className="w-full text-left text-sm min-w-[760px]">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/40 text-xs uppercase tracking-wide text-slate-500 font-medium">
                  <SortableTh label={t('accounts.columnCode', 'Code')} sortKey="code" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('accounts.columnName', 'Account Name')} sortKey="name" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('common.type', 'Type')} sortKey="type" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('accounts.columnGroup', 'Group')} sortKey="group" sort={sort} onSort={toggleSort} />
                  <th className="w-20 px-4 py-2">{t('accounts.currency', 'Currency')}</th>
                  <th className="min-w-[160px] px-4 py-2">{t('common.description', 'Description')}</th>
                  <SortableTh label={t('accounts.columnOpening', 'Opening (FY)')} sortKey="opening" sort={sort} onSort={toggleSort} align="right" />
                  <th className="w-20 px-4 py-2 text-right">{t('settings.actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((a) => {
                  const opening = openings[a.id] ?? a.openingBalance ?? 0
                  const g = typeof a.group === 'object' && a.group !== null ? a.group : groups.find((x) => x.id === a.group)
                  return (
                    <tr key={a.id} className="border-b border-slate-50 hover:bg-slate-50/60 transition-colors">
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{a.code || '—'}</td>
                      <td className="px-4 py-2 text-slate-700">
                        <div className="flex items-center gap-2">
                          <FileText size={13} className="text-slate-300 shrink-0" />
                          <span className="font-medium text-slate-800">{a.name}</span>
                        </div>
                      </td>
                    <td className="px-4 py-2 text-xs text-slate-500 capitalize">{a.type}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{g?.name || '—'}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{a.currency || 'NPR'}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{a.description || '—'}</td>
                    <td className="px-4 py-2 text-right font-mono text-xs text-slate-700 font-medium">{opening.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                    <td className="px-4 py-2 text-right">
                      <ActionMenu
                        items={[
                          {
                            label: t('common.edit', 'Edit'),
                            icon: <Pencil size={13} />,
                            onClick: () => onEdit(a),
                          },
                          {
                            label: t('common.delete', 'Delete'),
                            icon: <Trash2 size={13} />,
                            danger: true,
                            onClick: () => onDelete(a.id),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </div>
      ) : (
        types.map((type) => {
          const typeAccts = filteredAccounts.filter((a) => a.type === type)
          const typeGroups = Array.from(
            new Map(groups.filter((g) => g.type === type).map((g) => [g.id, g])).values()
          )
          if (typeAccts.length === 0 && typeGroups.length === 0) return null

          // Build parent → children map for account groups (groups-within-groups)
          const childrenByParentGroup = new Map<number | null, AccountGroup[]>()
          for (const g of typeGroups) {
            const pid = groupParentId(g)
            if (!childrenByParentGroup.has(pid)) childrenByParentGroup.set(pid, [])
            childrenByParentGroup.get(pid)!.push(g)
          }

          // Root groups only (parent = null) — child groups render recursively under their parent
          const rootGroups = typeGroups.filter((g) => groupParentId(g) === null)

          // Recursive render for account groups (groups-within-groups tree)
          const renderGroupTree = (group: AccountGroup, depth: number) => {
            const groupAccts = typeAccts.filter((a) => {
              const gid = typeof a.group === 'object' && a.group !== null ? a.group.id : a.group ? Number(a.group) : null
              return gid === group.id
            })
            const groupRoots = groupAccts.filter((a) => !parentIdOf(a))
            const isCollapsed = isGroupCollapsed(group.id)
            const groupTotalOpening = groupAccts.reduce(
              (sum: number, a: Account) => sum + (openings[a.id] ?? a.openingBalance ?? 0),
              0,
            )
            const childGroups = childrenByParentGroup.get(group.id) || []

            return (
              <React.Fragment key={`group-${group.id}`}>
                {/* Heading Row */}
                <tr className="border-b border-slate-100 bg-slate-50/30 hover:bg-slate-50 transition-colors">
                  <td className="px-4 py-2 font-mono text-xs font-semibold text-slate-600">
                    {group.code || '—'}
                  </td>
                  <td className="px-4 py-2 font-medium text-slate-800">
                    <div className="flex items-center gap-2" style={{ paddingLeft: depth * 18 }}>
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapse(group.id)}
                        aria-label={`${
                          isCollapsed
                            ? t('coa.expandGroup', 'Expand')
                            : t('coa.collapseGroup', 'Collapse')
                        } ${group.name}`}
                        aria-expanded={!isCollapsed}
                        className="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-900"
                      >
                        {isCollapsed ? (
                          <ChevronRight size={12} className="text-slate-600" />
                        ) : (
                          <ChevronDown size={12} className="text-slate-600" />
                        )}
                      </button>
                      <Folder size={12} className="text-amber-500 shrink-0" />
                      <span>{group.name}</span>
                      <span className="ml-1 text-[11px] font-normal text-slate-400">
                        ({groupRoots.length})
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500 italic">
                    {t('coa.headingTagCapitalized', 'Heading')}
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">—</td>
                  <td className="px-4 py-2 text-xs text-slate-500">—</td>
                  <td className="px-4 py-2 text-xs text-slate-500">—</td>
                  <td className="px-4 py-2 text-right font-mono text-xs font-medium text-slate-500">
                    {groupRoots.length > 0 ? groupTotalOpening.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <ActionMenu
                      items={[
                        {
                          label: t('common.edit', 'Edit'),
                          icon: <Pencil size={13} />,
                          onClick: () => onEditGroup(group),
                        },
                        {
                          label: t('common.delete', 'Delete'),
                          icon: <Trash2 size={13} />,
                          danger: true,
                          onClick: () => onDelete(group.id, true),
                        },
                      ]}
                    />
                  </td>
                </tr>

                {!isCollapsed && (
                  <>
                    {/* Child groups (nested groups-within-groups) */}
                    {childGroups.map((childGroup) => renderGroupTree(childGroup, depth + 1))}

                    {/* Subheading accounts (roots within group, rendered as collapsible trees) */}
                    {groupRoots.map((a) =>
                      renderTreeRow(a, depth + 1, childrenByParent, openings, onEdit, onDelete, isAccountExpanded, toggleAccountCollapse, t),
                    )}
                  </>
                )}
              </React.Fragment>
            )
          }

          return (
            <div key={type} className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              {/* Type Header */}
              <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 text-sm font-semibold text-slate-800 flex justify-between items-center">
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-crimson-600" />
                  {t(TYPE_I18N_KEYS[type], TYPE_LABELS[type])}
                </span>
                <span className="text-xs font-normal text-slate-400">
                  {rootGroups.length > 0
                    ? `${rootGroups.length} ${
                        rootGroups.length === 1
                          ? t('coa.headingSingular', 'heading')
                          : t('coa.headingPlural', 'headings')
                      } · ${typeAccts.length} ${
                        typeAccts.length === 1
                          ? t('coa.accountSingular', 'account')
                          : t('coa.accountPlural', 'accounts')
                      }`
                    : `${typeAccts.length} ${
                        typeAccts.length === 1
                          ? t('coa.accountSingular', 'account')
                          : t('coa.accountPlural', 'accounts')
                      } · ${t('coa.accountHierarchy', 'account hierarchy')}`}
                </span>
              </div>

              <div className="overflow-x-auto overscroll-x-contain">
                <table className="w-full text-left text-sm min-w-[850px]">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/40 text-xs uppercase tracking-wide text-slate-500 font-medium">
                      <th className="w-24 px-4 py-2">{t('coa.columnCode', 'Code')}</th>
                      <th className="min-w-[260px] px-4 py-2">
                        {t('coa.columnHeadingSubheading', 'Account Heading / Subheading')}
                      </th>
                      <th className="w-28 px-4 py-2">{t('coa.columnClass', 'Class')}</th>
                      <th className="w-20 px-4 py-2">{t('accounts.currency', 'Currency')}</th>
                      <th className="min-w-[160px] px-4 py-2">
                        {t('coa.columnDescription', 'Description')}
                      </th>
                      <th className="w-36 px-4 py-2 text-right">
                        {t('accounts.columnOpening', 'Opening (FY)')}
                      </th>
                      <th className="w-14 px-4 py-2 text-right">
                        {t('settings.actions', 'Actions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* 1. Group Headings (rendered recursively as tree) */}
                    {rootGroups.map((group) => renderGroupTree(group, 0))}

                    {/* 2. Unassigned Root Accounts (no group, no parent) */}
                    {typeAccts
                      .filter((a) => {
                        const gid = typeof a.group === 'object' && a.group !== null ? a.group.id : a.group ? Number(a.group) : null
                        return gid === null && !parentIdOf(a)
                      })
                      .map((a) =>
                        renderTreeRow(a, 0, childrenByParent, openings, onEdit, onDelete, isAccountExpanded, toggleAccountCollapse, t),
                      )}
                  </tbody>
                </table>
              </div>
            </div>
          )
        })
      )
      }
      {pagState.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {t('coa.pageOf', 'Page {page} of {pages} ({total} accounts)')
              .replace('{page}', String(pagState.page))
              .replace('{pages}', String(pagState.totalPages))
              .replace('{total}', String(pagState.total))}
          </span>
          <Pagination state={pagState} actions={pagActions} />
        </div>
      )}
    </div>
  )
}

/** Render an account row and its descendants recursively (tree view). */
function renderTreeRow(
  account: Account,
  depth: number,
  childrenByParent: Map<number | null, Account[]>,
  openings: Record<number, number>,
  onEdit: (account: Account) => void,
  onDelete: (id: number) => void,
  isExpanded: (id: number) => boolean,
  toggleCollapse: (id: number) => void,
  t: (key: string, fallback?: string) => string,
): React.ReactElement | null {
  const children = childrenByParent.get(account.id) || []
  const expanded = isExpanded(account.id)
  const hasChildren = children.length > 0

  const opening = openings[account.id] ?? account.openingBalance ?? 0
  const indent = depth * 18

  return (
    <React.Fragment key={`tree-acct-${account.id}`}>
      <tr className="border-b border-slate-50 hover:bg-slate-50/60 transition-colors">
        <td className="px-4 py-2 font-mono text-xs text-slate-500">
          {account.code || '—'}
        </td>
        <td className="px-4 py-2 text-slate-700">
          <div className="flex items-center gap-2" style={{ paddingLeft: indent }}>
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleCollapse(account.id)}
                aria-label={`${
                  expanded ? t('coa.collapseGroup', 'Collapse') : t('coa.expandGroup', 'Expand')
                } ${account.name}`}
                aria-expanded={expanded}
                className="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-900"
              >
                {expanded ? (
                  <ChevronDown size={12} className="text-slate-600" />
                ) : (
                  <ChevronRight size={12} className="text-slate-600" />
                )}
              </button>
            ) : (
              <div className="w-5 h-5 shrink-0" />
            )}
            <FileText size={12} className="text-slate-300 shrink-0" />
            <span className="font-medium text-slate-800">{account.name}</span>
            {hasChildren && (
              <span className="ml-1 text-[11px] font-normal text-slate-400">
                ({children.length})
              </span>
            )}
          </div>
        </td>
        <td className="px-4 py-2 text-xs text-slate-500 capitalize">
          {account.class || 'other'}
        </td>
        <td className="px-4 py-2 text-xs text-slate-500">
          {account.currency || 'NPR'}
        </td>
        <td className="px-4 py-2 text-xs text-slate-500">
          {account.description || '—'}
        </td>
        <td className="px-4 py-2 text-right font-mono text-xs text-slate-700 font-medium">
          {opening.toLocaleString('en-US', { minimumFractionDigits: 2 })}
        </td>
        <td className="px-4 py-2 text-right">
          <ActionMenu
            items={[
              {
                label: t('common.edit', 'Edit'),
                icon: <Pencil size={13} />,
                onClick: () => onEdit(account),
              },
              {
                label: t('common.delete', 'Delete'),
                icon: <Trash2 size={13} />,
                danger: true,
                onClick: () => onDelete(account.id),
              },
            ]}
          />
        </td>
      </tr>
      {expanded &&
        hasChildren &&
        children.map((child) =>
          renderTreeRow(
            child,
            depth + 1,
            childrenByParent,
            openings,
            onEdit,
            onDelete,
            isExpanded,
            toggleCollapse,
            t,
          ),
        )}
    </React.Fragment>
  )
}
