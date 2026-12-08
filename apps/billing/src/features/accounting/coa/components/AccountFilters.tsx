import { useT } from '../../../../lib/i18n'
import type { CoaGroup, CoaTaxonomy } from '../lib/types'

export interface AccountFilterState {
  type: string
  class: string
  status: string
  classified: string
  group: string
}

export const EMPTY_FILTERS: AccountFilterState = {
  type: '',
  class: '',
  status: '',
  classified: '',
  group: '',
}

interface Props {
  value: AccountFilterState
  onChange: (next: AccountFilterState) => void
  taxonomy?: CoaTaxonomy | null
  groups?: CoaGroup[]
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

const CLASS_KEYS: Record<string, string> = {
  cash: 'coa.classCash',
  bank: 'coa.classBank',
  other: 'coa.classOther',
}

const selectClass =
  'rounded border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-500'

/** Filter bar for the unified Accounts tab. State is owned by the page. */
export default function AccountFilters({ value, onChange, taxonomy, groups = [] }: Props) {
  const t = useT()
  const set = (patch: Partial<AccountFilterState>) => onChange({ ...value, ...patch })
  const active = Object.values(value).some(Boolean)

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('coa.filtersGroup', 'Account filters')}>
      <select
        aria-label={t('coa.filterByType', 'Filter by type')}
        value={value.type}
        onChange={(e) => set({ type: e.target.value })}
        className={selectClass}
      >
        <option value="">{t('coa.allTypes', 'All types')}</option>
        {(taxonomy?.types ?? ['asset', 'liability', 'equity', 'income', 'expense']).map((type) => (
          <option key={type} value={type}>
            {t(TYPE_KEYS[type] ?? 'coa.typeOther', TYPE_LABELS[type] ?? type)}
          </option>
        ))}
      </select>

      <select
        aria-label={t('coa.filterByClass', 'Filter by class')}
        value={value.class}
        onChange={(e) => set({ class: e.target.value })}
        className={selectClass}
      >
        <option value="">{t('coa.allClasses', 'All classes')}</option>
        {(taxonomy?.classes ?? ['cash', 'bank', 'other']).map((klass) => (
          <option key={klass} value={klass}>
            {t(CLASS_KEYS[klass] ?? 'coa.classOther', klass.charAt(0).toUpperCase() + klass.slice(1))}
          </option>
        ))}
      </select>

      <select
        aria-label={t('coa.filterByStatus', 'Filter by status')}
        value={value.status}
        onChange={(e) => set({ status: e.target.value })}
        className={selectClass}
      >
        <option value="">{t('coa.allStatuses', 'All statuses')}</option>
        <option value="active">{t('coa.statusActive', 'Active')}</option>
        <option value="inactive">{t('coa.statusInactive', 'Inactive')}</option>
        <option value="blocked">{t('coa.statusBlocked', 'Blocked')}</option>
        <option value="archived">{t('coa.statusArchived', 'Archived')}</option>
      </select>

      <select
        aria-label={t('coa.filterByClassification', 'Filter by classification')}
        value={value.classified}
        onChange={(e) => set({ classified: e.target.value })}
        className={selectClass}
      >
        <option value="">{t('coa.anyClassification', 'Any classification')}</option>
        <option value="complete">{t('coa.classified', 'Classified')}</option>
        <option value="missing">{t('coa.missingSection', 'Missing section')}</option>
      </select>

      <select
        aria-label={t('coa.filterByHeading', 'Filter by heading')}
        value={value.group}
        onChange={(e) => set({ group: e.target.value })}
        className={selectClass}
      >
        <option value="">{t('coa.allHeadings', 'All headings')}</option>
        {groups.map((group) => (
          <option key={group.id} value={String(group.id)}>
            {group.name}
          </option>
        ))}
      </select>

      {active && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_FILTERS)}
          className="rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
        >
          {t('coa.clearFilters', 'Clear filters')}
        </button>
      )}
    </div>
  )
}
