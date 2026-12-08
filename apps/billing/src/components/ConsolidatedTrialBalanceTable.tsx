import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { fmt } from '../lib/api'
import ConsolidatedSourceAccounts from './ConsolidatedSourceAccounts'
import { useT } from '../lib/i18n'
import type {
  ConsolidatedMappedRow,
  ConsolidatedUnmappedAccount,
  ConsolidatedException,
  ConsolidatedTotalsBucket,
} from '../lib/types'

interface Props {
  mapped: ConsolidatedMappedRow[]
  unmapped: ConsolidatedUnmappedAccount[]
  exceptions: ConsolidatedException[]
  totals: {
    mapped: ConsolidatedTotalsBucket
    unmapped: ConsolidatedTotalsBucket
    exceptions: ConsolidatedTotalsBucket
    all: ConsolidatedTotalsBucket
  }
  includeUnmapped: boolean
  onSourceAccountClick?: (id: string, name: string, tenantId?: string) => void
}

const COLS: { key: string; label: string }[] = [
  { key: 'openingDr', label: 'Opening Dr' },
  { key: 'openingCr', label: 'Opening Cr' },
  { key: 'periodDr', label: 'Period Dr' },
  { key: 'periodCr', label: 'Period Cr' },
  { key: 'closingDr', label: 'Closing Dr' },
  { key: 'closingCr', label: 'Closing Cr' },
]

function numRow(values: number[]) {
  return values.map((v, i) => (
    <td key={i} className="px-3 py-2 text-right font-mono text-slate-700">
      {fmt(v)}
    </td>
  ))
}

function BucketRow({ label, bucket, bold }: { label: string; bucket: ConsolidatedTotalsBucket; bold?: boolean }) {
  const cls = bold ? 'font-semibold text-slate-900' : 'text-slate-700'
  return (
    <tr className={bold ? 'bg-slate-100 border-t border-slate-200' : 'border-t border-slate-100'}>
      <td className={`px-3 py-2 ${cls}`}>{label}</td>
      {numRow([bucket.openingDebit, bucket.openingCredit, bucket.periodDebit, bucket.periodCredit, bucket.closingDebit, bucket.closingCredit]).map((c, i) => (
        <td key={i} className={`px-3 py-2 text-right font-mono ${cls}`}>{fmt([bucket.openingDebit, bucket.openingCredit, bucket.periodDebit, bucket.periodCredit, bucket.closingDebit, bucket.closingCredit][i])}</td>
      ))}
    </tr>
  )
}

export default function ConsolidatedTrialBalanceTable({
  mapped,
  unmapped,
  exceptions,
  totals,
  includeUnmapped,
  onSourceAccountClick,
}: Props) {
  const t = useT()
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  return (
    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">{t('common.account', 'Account')}</th>
            {COLS.map((c) => (
              <th key={c.key} className="px-3 py-2 text-right">{t(`accounts.cols.${c.key}`, c.label)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* Mapped */}
          {mapped.length > 0 && (
            <tr className="bg-slate-50">
              <td colSpan={7} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('accounts.mappedAccounts', 'Mapped accounts (grouped under parent template)')}
              </td>
            </tr>
          )}
          {mapped.map((row) => {
            const id = row.templateAccount.id
            const isOpen = expanded.has(id)
            return (
              <Fragment key={id}>
                <tr className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <button
                      onClick={() => toggle(id)}
                      className="flex items-center gap-1 text-left text-slate-800 hover:text-blue-700"
                    >
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span className="font-medium">
                        {row.templateAccount.code ? `${row.templateAccount.code} · ` : ''}
                        {row.templateAccount.name ?? row.templateAccount.id}
                      </span>
                      <span className="ml-2 text-xs text-slate-400">
                        ({row.sourceAccounts.length} {t('accounts.sourceSuffix', 'source')})
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingCredit)}</td>
                </tr>
                {isOpen && (
                  <tr className="border-b border-slate-100 bg-slate-50/50">
                    <td colSpan={7} className="px-6 py-2">
                      <ConsolidatedSourceAccounts sources={row.sourceAccounts} onAccountClick={onSourceAccountClick} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
          {mapped.length > 0 && (
            <tr className="border-t border-slate-200 bg-slate-50">
              <td className="px-3 py-2 font-semibold text-slate-700">{t('accounts.mappedSubtotal', 'Mapped subtotal')}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.openingDebit)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.openingCredit)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.periodDebit)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.periodCredit)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.closingDebit)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.mapped.closingCredit)}</td>
            </tr>
          )}

          {/* Unmapped */}
          {includeUnmapped && unmapped.length > 0 && (
            <>
              <tr className="bg-amber-50">
                <td colSpan={7} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-amber-700">
                  {t('accounts.unmappedAccounts', 'Unmapped accounts')}
                </td>
              </tr>
              {unmapped.map((row, i) => (
                <tr key={`unmapped-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2 text-slate-800">
                    {row.account.code ? `${row.account.code} · ` : ''}
                    {row.account.name ?? row.account.id}
                    <span className="ml-2 text-xs text-slate-400">
                      ({row.account.type ?? 'account'})
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingCredit)}</td>
                </tr>
              ))}
              <tr className="border-t border-amber-200 bg-amber-50/60">
                <td className="px-3 py-2 font-semibold text-amber-800">{t('accounts.unmappedSubtotal', 'Unmapped subtotal')}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.openingDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.openingCredit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.periodDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.periodCredit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.closingDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.unmapped.closingCredit)}</td>
              </tr>
            </>
          )}

          {/* Exceptions */}
          {exceptions.length > 0 && (
            <>
              <tr className="bg-red-50">
                <td colSpan={7} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-red-700">
                  {t('accounts.mappingExceptions', 'Mapping exceptions')}
                </td>
              </tr>
              {exceptions.map((row, i) => (
                <tr key={`exc-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2 text-slate-800">
                    <span className="mr-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-700">
                      {row.type === 'inactive-mapping'
                        ? t('accounts.exceptionInactive', 'inactive')
                        : t('accounts.invalid', 'invalid')}
                    </span>
                    {row.account.code ? `${row.account.code} · ` : ''}
                    {row.account.name ?? row.account.id}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.openingCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.periodCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(row.closingCredit)}</td>
                </tr>
              ))}
              <tr className="border-t border-red-200 bg-red-50/60">
                <td className="px-3 py-2 font-semibold text-red-800">{t('accounts.exceptionsSubtotal', 'Exceptions subtotal')}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.openingDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.openingCredit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.periodDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.periodCredit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.closingDebit)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(totals.exceptions.closingCredit)}</td>
              </tr>
            </>
          )}

          {/* Empty state: no mapped, unmapped or exception rows in range */}
          {mapped.length === 0 && unmapped.length === 0 && exceptions.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-8 text-center text-sm text-slate-400">
                {t('accounts.noPostedTransactions', 'No posted transactions for the selected period.')}
              </td>
            </tr>
          )}

          {/* Grand total */}
          <tr className="border-t-2 border-slate-300 bg-slate-100">
            <td className="px-3 py-2 font-bold text-slate-900">{t('accounts.grandTotal', 'Grand total')}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.openingDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.openingCredit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.periodDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.periodCredit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.closingDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.all.closingCredit)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}