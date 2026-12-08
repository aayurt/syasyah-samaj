import { useEffect, useMemo, useState } from 'react'
import { Download, FileText, Printer, FileSearch } from 'lucide-react'
import { api } from '../lib/api'
import { useNavigate } from 'react-router-dom'
import { downloadCsv } from '../lib/csv'
import { exportReportPdf } from '../lib/pdf'
import { ReportSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { useCalendar } from '../lib/calendar'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { useSortSearch } from '../lib/useSortSearch'
import type { AgingResponse, AgingRow, AgingParty } from '../lib/types'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'

const BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const

export default function Aging() {
  const navigate = useNavigate()
  const [side, setSide] = useState<'ar' | 'ap'>('ar')
  const [data, setData] = useState<AgingResponse | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()

  const load = async (s: 'ar' | 'ap') => {
    setLoading(true)
    setError('')
    setSelected(null)
    try {
      const res = await api<AgingResponse>('/documents/aging', {
        query: { side: s, ...tenantQuery },
      })
      setData(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load aging')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load(side)
  }, [side, tenantId])

  const sideLabel = side === 'ar' ? 'Accounts Receivable' : 'Accounts Payable'
  const rows: AgingRow[] = data?.rows.filter(
    (r) => r.party.id === selected,
  ) ?? []

  const parties = useMemo<AgingParty[]>(() => data?.parties ?? [], [data])

  // Party search + per-column sort. The footer totals always come from
  // `data.totals` — the whole set — so they stay a true control total even
  // while the list below them is filtered or re-ordered.
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<AgingParty>(parties, {
    searchable: (p) => `${p.party.name} ${p.party.id}`,
    valueOf: (p, key) => {
      if (key === 'party') return p.party.name
      if (key === 'total') return p.total
      const bucket = BUCKETS.find((b) => b === key)
      return bucket ? p.buckets[bucket] ?? 0 : ''
    },
    defaultSort: { key: 'total', dir: 'desc' },
  })

  const pdf = () => {
    if (!data) return
    exportReportPdf({
      filename: `aging-${side}.pdf`,
      title: `Aging — ${sideLabel}`,
      meta: [
        ['As of', formatDate(data.asOf)],
        ['Generated', new Date().toLocaleString()],
      ],
      tables: [
        {
          columns: ['Party', ...BUCKETS, 'Total'],
          rows: visible.map((p) => [
            p.party.name,
            ...BUCKETS.map((b) => p.buckets[b] ?? ''),
            p.total,
          ]),
          totals: [
            'Totals',
            ...BUCKETS.map((b) => data.totals.buckets[b] ?? ''),
            data.totals.total,
          ],
        },
      ],
    })
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">
          {t('aging.title', 'Aging')} — {sideLabel}
        </h1>
        <div className="flex items-center gap-2">
          <div className="flex gap-2">
            {(['ar', 'ap'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSide(s)}
                className={`rounded px-3 py-1.5 text-sm font-medium ${
                  side === s
                    ? 'bg-crimson-600 text-white'
                    : 'border border-slate-300 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {s === 'ar' ? t('aging.title', 'Receivables') : t('aging.title', 'Payables')}
              </button>
            ))}
          </div>
          <div className="print:hidden flex items-center gap-2">
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('aging.searchPlaceholder', 'Search party…')}
            />
            <button
              onClick={() => {
                if (!data) return
                downloadCsv(`aging-${side}.csv`, ['Party', ...BUCKETS, 'Total'],
                  visible.map((p) => [p.party.name, ...BUCKETS.map((b) => p.buckets[b] || 0), p.total]))
              }}
              disabled={!data}
              className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <Download size={14} />
              CSV
            </button>
            <button
              onClick={pdf}
              disabled={!data}
              className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <FileText size={14} />
              PDF
            </button>
            <button
              onClick={() => window.print()}
              disabled={!data}
              className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <Printer size={14} />
              Print
            </button>
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <p className="mt-2 text-xs text-slate-400">
        Open balances as of {data ? formatDate(data.asOf) : '…'} —
        {side === 'ar'
          ? ' posted sales invoices minus credit notes and receipts'
          : ' posted purchase invoices minus debit notes and payments'}
        . Click a party for its open documents.
      </p>
      <div className="mt-2">
        <DataStatus />
      </div>

      {loading && !data ? (
        <ReportSkeleton sections={2} />
      ) : (
      <div className="mt-3 rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
              <SortableTh label={t('aging.party', 'Party')} sortKey="party" sort={sort} onSort={toggleSort} />
              {BUCKETS.map((b) => (
                <SortableTh
                  key={b}
                  label={t('aging.bucketDays', '{bucket} days').replace('{bucket}', b)}
                  sortKey={b}
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
              ))}
              <SortableTh label={t('aging.total', 'Total')} sortKey="total" sort={sort} onSort={toggleSort} align="right" />
            </tr>
          </thead>
          <tbody>
            {(!data || visible.length === 0) && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                  {query
                    ? t('aging.noRowsMatch', 'No parties match this search.')
                    : t('bankRec.noData', 'No data yet.')}
                </td>
              </tr>
            )}
            {visible.map((p) => (
              <tr
                key={p.party.id}
                className={`border-b border-slate-50 hover:bg-slate-50 ${
                  selected === p.party.id ? 'bg-slate-50' : ''
                }`}
              >
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        setSelected(selected === p.party.id ? null : p.party.id)
                      }
                      className="text-left font-medium text-slate-800 hover:text-blue-700 hover:underline"
                    >
                      {p.party.name}
                    </button>
                    <button
                      onClick={() => navigate(`/reports/party-statement?party=${p.party.id}`)}
                      title={t('aging.viewStatementTitle', 'View full statement')}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-crimson-600"
                    >
                      <FileSearch size={13} />
                    </button>
                  </div>
                </td>
                {BUCKETS.map((b) => (
                  <td
                    key={b}
                    className={`px-4 py-2 text-right font-mono ${
                      p.buckets[b] ? 'text-slate-700' : 'text-slate-300'
                    }`}
                  >
                    {p.buckets[b] ? fmtAmount(p.buckets[b]) : '—'}
                  </td>
                ))}
                <td
                  className={`px-4 py-2 text-right font-mono font-semibold ${
                    p.total < 0 ? 'text-emerald-700' : 'text-slate-800'
                  }`}
                >
                  {fmtAmount(p.total)}
                </td>
              </tr>
            ))}
          </tbody>
          {data && parties.length > 0 && (
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50">
                <td className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t('aging.total', 'Totals')}
                </td>
                {BUCKETS.map((b) => (
                  <td
                    key={b}
                    className="px-4 py-2 text-right font-mono font-semibold text-amber-700"
                  >
                    {data.totals.buckets[b]
                      ? fmtAmount(data.totals.buckets[b])
                      : '—'}
                  </td>
                ))}
                <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">
                  {fmtAmount(data.totals.total)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      )}

      {selected !== null && (
        <div className="mt-6 rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="text-sm font-medium text-slate-700">
              {t('aging.openDocuments', 'Open documents')} — {rows[0]?.party.name ?? ''}
            </div>
            <button
              onClick={() => setSelected(null)}
              className="text-xs text-slate-400 hover:text-slate-700"
            >
              {t('common.close', 'close')}
            </button>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2">{t('journal.columnNumber', 'Number')}</th>
                <th className="px-4 py-2">{t('common.type', 'Type')}</th>
                <th className="px-4 py-2">{t('common.date', 'Date')}</th>
                <th className="px-4 py-2 text-right">{t('aging.days30', 'Days')}</th>
                <th className="px-4 py-2 text-right">{t('common.amount', 'Amount')}</th>
                <th className="px-4 py-2">{t('aging.title', 'Bucket')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.docId} className="border-b border-slate-50">
                  <td className="px-4 py-2 font-mono text-slate-700">
                    {r.number || `#${r.docId}`}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{r.docType}</td>
                  <td className="px-4 py-2 text-slate-600">
                    {formatDate(r.date)}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-600">
                    {r.days}
                  </td>
                  <td
                    className={`px-4 py-2 text-right font-mono ${
                      r.amount < 0 ? 'text-emerald-700' : 'text-slate-800'
                    }`}
                  >
                    {fmtAmount(r.amount)}
                  </td>
                  <td className="px-4 py-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {r.bucket}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const fmtAmount = (n: number) =>
  n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
