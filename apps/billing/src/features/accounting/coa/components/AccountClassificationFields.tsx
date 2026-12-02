import type { AccountFilterState } from './AccountFilters'
import type { CoaIssue } from '../lib/coaValidation'
import type { CoaTaxonomy } from '../lib/types'

export interface ClassificationValue {
  type: string
  class: string
  financialStatement: string
  statementSection: string
  normalBalance: string
}

interface Props {
  value: ClassificationValue
  onChange: (patch: Partial<ClassificationValue>) => void
  taxonomy?: CoaTaxonomy | null
  locked?: Set<string>
  issues?: CoaIssue[]
}

const fieldClass =
  'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500'

const DEFAULT_NORMAL: Record<string, string> = {
  asset: 'debit',
  expense: 'debit',
  liability: 'credit',
  equity: 'credit',
  income: 'credit',
}

export const defaultNormalFor = (type: string): string => DEFAULT_NORMAL[type] ?? ''

const STATEMENT_BY_TYPE: Record<string, string> = {
  asset: 'balance-sheet',
  liability: 'balance-sheet',
  equity: 'balance-sheet',
  income: 'income-statement',
  expense: 'income-statement',
}

/** Section options for the selected statement (and, when possible, type). */
export function sectionsFor(
  taxonomy: CoaTaxonomy | null | undefined,
  financialStatement: string,
  type: string,
): string[] {
  if (!taxonomy) return []
  const all = taxonomy.sections
  const byStatement = financialStatement
    ? all.filter(
        (section) => taxonomy.sectionMeta[section]?.financialStatement === financialStatement,
      )
    : all
  const byType = type
    ? byStatement.filter((section) => taxonomy.sectionMeta[section]?.defaultType === type)
    : byStatement
  // Keep type-matching sections first but never hide valid classification
  // choices (contra accounts legitimately sit in "wrong" type sections).
  return [...new Set([...byType, ...byStatement])]
}

function FieldIssue({ issues, field }: { issues?: CoaIssue[]; field: string }) {
  const relevant = (issues ?? []).filter(
    (issue) => issue.field === field && issue.severity === 'error',
  )
  if (relevant.length === 0) return null
  return <p className="mt-1 text-xs text-red-600">{relevant[0].message}</p>
}

/**
 * Type / class / statement / section / normal-balance controls shared by the
 * account form. Server taxonomy drives the options so the UI cannot invent
 * sections or closing roles.
 */
export default function AccountClassificationFields({
  value,
  onChange,
  taxonomy,
  locked = new Set(),
  issues = [],
}: Props) {
  const sections = sectionsFor(taxonomy, value.financialStatement, value.type)
  const secMeta = value.statementSection ? taxonomy?.sectionMeta[value.statementSection] : undefined

  const changeType = (type: string) => {
    const patch: Partial<ClassificationValue> = { type }
    const normal = defaultNormalFor(type)
    if (normal && !locked.has('normalBalance')) patch.normalBalance = normal
    const statement = STATEMENT_BY_TYPE[type]
    if (statement && !locked.has('financialStatement')) patch.financialStatement = statement
    // Clear a section that no longer agrees with the type or statement.
    if (value.statementSection) {
      const section = taxonomy?.sectionMeta[value.statementSection]
      if (section && section.defaultType !== type) patch.statementSection = ''
    }
    onChange(patch)
  }

  const changeStatement = (financialStatement: string) => {
    const patch: Partial<ClassificationValue> = { financialStatement }
    if (value.statementSection) {
      const section = taxonomy?.sectionMeta[value.statementSection]
      if (section && section.financialStatement !== financialStatement) patch.statementSection = ''
    }
    onChange(patch)
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">Account type</span>
        <select
          aria-label="Account type"
          value={value.type}
          disabled={locked.has('type')}
          onChange={(e) => changeType(e.target.value)}
          className={fieldClass}
        >
          <option value="">— select —</option>
          {(taxonomy?.types ?? ['asset', 'liability', 'equity', 'income', 'expense']).map(
            (type) => (
              <option key={type} value={type}>
                {type.charAt(0).toUpperCase() + type.slice(1)}
              </option>
            ),
          )}
        </select>
        <FieldIssue issues={issues} field="type" />
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">Class</span>
        <select
          aria-label="Class"
          value={value.class}
          disabled={locked.has('class')}
          onChange={(e) => onChange({ class: e.target.value })}
          className={fieldClass}
        >
          <option value="">— none —</option>
          {(taxonomy?.classes ?? ['cash', 'bank', 'other']).map((klass) => (
            <option key={klass} value={klass}>
              {klass.charAt(0).toUpperCase() + klass.slice(1)}
            </option>
          ))}
        </select>
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">Financial statement</span>
        <select
          aria-label="Financial statement"
          value={value.financialStatement}
          disabled={locked.has('financialStatement')}
          onChange={(e) => changeStatement(e.target.value)}
          className={fieldClass}
        >
          <option value="">— derive from type —</option>
          <option value="balance-sheet">Balance sheet</option>
          <option value="income-statement">Income statement</option>
        </select>
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">Statement section</span>
        <select
          aria-label="Statement section"
          value={value.statementSection}
          onChange={(e) => onChange({ statementSection: e.target.value })}
          className={fieldClass}
        >
          <option value="">— not classified —</option>
          {sections.map((section) => {
            const meta = taxonomy?.sectionMeta[section]
            return (
              <option key={section} value={section}>
                {meta?.label ?? section}
                {meta?.isContra ? ' (contra)' : ''}
              </option>
            )
          })}
        </select>
        <FieldIssue issues={issues} field="statementSection" />
        {secMeta && (
          <span className="mt-1 block text-[11px] text-slate-500">
            {secMeta.financialStatement === 'balance-sheet' ? 'Balance sheet' : 'Income statement'}{' '}
            · {secMeta.defaultType} · normal {secMeta.normalBalance}
          </span>
        )}
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">Normal balance</span>
        <select
          aria-label="Normal balance"
          value={value.normalBalance}
          disabled={locked.has('normalBalance')}
          onChange={(e) => onChange({ normalBalance: e.target.value })}
          className={fieldClass}
        >
          <option value="">— derive from type —</option>
          {(taxonomy?.normalBalances ?? ['debit', 'credit']).map((balance) => (
            <option key={balance} value={balance}>
              {balance.charAt(0).toUpperCase() + balance.slice(1)}
            </option>
          ))}
        </select>
        <FieldIssue issues={issues} field="normalBalance" />
        {issues.some((i) => i.code === 'ACCT-008' && i.severity === 'warning') && (
          <span className="mt-1 block text-[11px] text-amber-700">
            Unusual for this type. Confirm this is a contra account.
          </span>
        )}
      </label>
    </div>
  )
}

export type _FilterState = AccountFilterState
