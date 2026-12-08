import type { SortState } from '../../../../lib/useSortSearch'
import SortableTh from '../../../../components/SortableTh'
import { useT } from '../../../../lib/i18n'
import type { AccountNode } from '../lib/directory'
import type { CoaTaxonomy } from '../lib/types'
import AccountStatusBadge from './AccountStatusBadge'

interface Props {
  rows: AccountNode[]
  taxonomy?: CoaTaxonomy | null
  sort?: SortState
  onSort?: (key: string) => void
  selectedId?: string | number | null
  onSelect?: (accountId: string) => void
  emptyLabel?: string
}

const TYPE_LABELS: Record<string, string> = {
  asset: 'Asset',
  liability: 'Liability',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expense',
}

const TYPE_KEYS: Record<string, string> = {
  asset: 'coa.typeAsset',
  liability: 'coa.typeLiability',
  equity: 'coa.typeEquity',
  income: 'coa.typeIncome',
  expense: 'coa.typeExpense',
}

/** Sortable account table. Row selection opens the details drawer. */
export default function AccountTable({
  rows,
  taxonomy,
  sort = { key: 'code', dir: 'asc' },
  onSort = () => {},
  selectedId,
  onSelect,
  emptyLabel,
}: Props) {
  const t = useT()
  const sectionLabel = (section?: string | null): string =>
    section ? (taxonomy?.sectionMeta[section]?.label ?? section) : '—'

  if (rows.length === 0) {
    return (
      <p className="px-4 py-8 text-sm text-slate-500">
        {emptyLabel ?? t('coa.noAccountsMatch', 'No accounts match the current filters.')}
      </p>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs">
            <SortableTh label={t('coa.columnCode', 'Code')} sortKey="code" sort={sort} onSort={onSort} />
            <SortableTh label={t('coa.columnName', 'Name')} sortKey="name" sort={sort} onSort={onSort} />
            <SortableTh label={t('coa.columnType', 'Type')} sortKey="type" sort={sort} onSort={onSort} />
            <SortableTh label={t('coa.columnSection', 'Section')} sortKey="section" sort={sort} onSort={onSort} />
            <SortableTh label={t('coa.columnStatus', 'Status')} sortKey="status" sort={sort} onSort={onSort} />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ account, depth }) => {
            const id = String(account.id)
            const selected = selectedId != null && String(selectedId) === id
            return (
              <tr
                key={id}
                onClick={() => onSelect?.(id)}
                aria-selected={selected}
                className={`cursor-pointer border-b border-slate-100 ${
                  selected ? 'bg-crimson-50' : 'hover:bg-slate-50'
                }`}
              >
                <td className="px-4 py-1.5 font-mono text-xs text-slate-600">
                  {account.code ?? '—'}
                </td>
                <td className="px-4 py-1.5">
                  <span style={{ paddingLeft: depth * 14 }}>{account.name}</span>
                  {account.postingAllowed === false && (
                    <span className="ml-2 text-[10px] uppercase tracking-wide text-slate-400">
                      {t('coa.headingTag', 'heading')}
                    </span>
                  )}
                </td>
                <td className="px-4 py-1.5 text-slate-600">
                  {t(TYPE_KEYS[account.type] ?? 'coa.typeOther', TYPE_LABELS[account.type] ?? account.type)}
                </td>
                <td className="px-4 py-1.5 text-slate-600">
                  {sectionLabel(account.statementSection)}
                </td>
                <td className="px-4 py-1.5">
                  <AccountStatusBadge status={account.status} active={account.active} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
