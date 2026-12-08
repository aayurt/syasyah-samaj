import { useEffect, useMemo, useState } from 'react'
import { Download, FileText, Printer } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { exportReportPdf } from '../lib/pdf'
import { ReportSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { useCalendar } from '../lib/calendar'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { useFiscalYear } from '../lib/fiscalYear'
import { useSortSearch } from '../lib/useSortSearch'
import { DOC_TYPE_LABELS } from '../lib/types'
import type { DaybookResponse, DaybookRow, DaybookType, Document } from '../lib/types'
import NepaliDateInput from '../components/NepaliDateInput'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import VoucherViewModal from '../components/VoucherViewModal'

const TYPES: { value: DaybookType; label: string }[] = [
  { value: 'all', label: 'All Transactions' },
  { value: 'cash', label: 'Cash & Bank' },
  { value: 'petty-cash', label: 'Petty Cash' },
  { value: 'sales', label: 'Sales Daybook' },
  { value: 'purchase', label: 'Purchase Daybook' },
  { value: 'journal', label: 'Journal Proper' },
]

const HEADERS = ['Date', 'Transaction', 'Narration', 'Account', 'Debit', 'Credit', 'Running']

export default function Daybooks() {
  const [type, setType] = useState<DaybookType>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [data, setData] = useState<DaybookResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [voucher, setVoucher] = useState<Document | null>(null)
  const { formatDate } = useCalendar()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { selectedYear } = useFiscalYear()

  const openVoucher = async (docId: number | string | null | undefined) => {
    if (!docId) return
    try {
      const d = await api<Document>(`/documents/${docId}`, {
        query: { ...tenantQuery },
      })
      setVoucher(d)
    } catch {
      setError('Could not load the source transaction.')
    }
  }

  // Fiscal year range defaults when no manual from/to are set.
  const fyFrom = !from && selectedYear?.startDate ? String(selectedYear.startDate).slice(0, 10) : from
  const fyTo = !to && selectedYear?.endDate ? String(selectedYear.endDate).slice(0, 10) : to

  useEffect(() => {
    let alive = true
    setLoading(true)
    setData(null)
    setError('')
    api<DaybookResponse>('/journal-entries/daybook', {
      query: {
        type,
        from: fyFrom || undefined,
        to: fyTo || undefined,
        ...tenantQuery,
      },
    })
      .then((res) => {
        if (alive) setData(res)
      })
      .catch((err: unknown) => {
        if (alive)
          setError(err instanceof Error ? err.message : 'Failed to load daybook')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [type, from, to, tenantId])

  const isCash = type === 'cash' || type === 'petty-cash'

  const rows = useMemo<DaybookRow[]>(() => data?.rows ?? [], [data])

  // Client-side filter + column sort over the voucher lines the server returned.
  // Exports reuse `visible`, so a CSV/PDF always matches what's on screen.
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<DaybookRow>(rows, {
    searchable: (r) =>
      `${r.docNumber ?? ''} ${r.narration} ${r.accountName} ${r.docType ?? ''} ${
        r.docType ? DOC_TYPE_LABELS[r.docType] ?? '' : ''
      }`,
    valueOf: (r, key) => {
      switch (key) {
        case 'date': return r.date?.slice(0, 10) ?? ''
        case 'docNumber': return r.docNumber ?? ''
        case 'narration': return r.narration ?? ''
        case 'account': return r.accountName ?? ''
        case 'debit': return r.debit
        case 'credit': return r.credit
        case 'running': return r.runningBalance ?? 0
        default: return ''
      }
    },
    defaultSort: { key: 'date', dir: 'desc' },
  })

  const csv = () => {
    if (!data) return
    downloadCsv(
      `daybook-${type}.csv`,
      HEADERS,
      visible.map((r) => [
        r.date?.slice(0, 10),
        r.docNumber || '',
        r.narration,
        r.accountName,
        r.debit,
        r.credit,
        r.runningBalance ?? '',
      ]),
    )
  }

  const labelKey: Record<string, string> = {
      all: 'daybooks.allTransactions',
      cash: 'daybooks.cashAndBank',
      'petty-cash': 'daybooks.pettyCash',
      sales: 'daybooks.salesDaybook',
      purchase: 'daybooks.purchaseDaybook',
      journal: 'daybooks.journalProper',
    }
  const label = t(labelKey[type] || '', TYPES.find((ty) => ty.value === type)?.label ?? type)

  const pdf = () => {
    if (!data) return
    exportReportPdf({
      filename: `daybook-${type}.pdf`,
      title: label,
      meta: [
        ['From', from || 'Earliest'],
        ['To', to || 'Latest'],
        ['Generated', new Date().toLocaleString()],
      ],
      tables: [
        {
          columns: HEADERS,
          rows: visible.map((r) => [
            r.date?.slice(0, 10),
            r.docNumber || '',
            r.narration,
            r.accountName,
            r.debit,
            r.credit,
            r.runningBalance ?? '',
          ]),
          totals: [
            'Totals',
            '',
            '',
            '',
            data.totals.debit,
            data.totals.credit,
            isCash ? data.closingBalance : '',
          ],
        },
      ],
      foot: isCash ? [{ label: 'Closing balance', value: data.closingBalance }] : undefined,
    })
  }

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">{t('daybooks.title', 'Daybooks')}</h1>
        <div className="print:hidden flex items-center gap-2">
          <button
            onClick={csv}
            disabled={!data}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} />
            {t('common.csv', 'CSV')}
          </button>
          <button
            onClick={pdf}
            disabled={!data}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <FileText size={14} />
            {t('common.pdf', 'PDF')}
          </button>
          <button
            onClick={() => window.print()}
            disabled={!data}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer size={14} />
            {t('common.print', 'Print')}
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {TYPES.map((tb) => (
          <button
            key={tb.value}
            onClick={() => setType(tb.value)}
            className={`rounded px-3 py-1.5 text-sm font-medium ${
              type === tb.value
                ? 'bg-crimson-600 text-white'
                : 'border border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t(labelKey[tb.value] || '', tb.label)}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-3">
          <span className="print:hidden">
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('daybooks.searchPlaceholder', 'Search voucher no., narration or account…')}
            />
          </span>
          <label className="text-sm text-slate-700">
            {t('vouchers.from', 'From')}
            <NepaliDateInput compact value={from} onChange={(v) => setFrom(v)} />
          </label>
          <label className="text-sm text-slate-700">
            {t('vouchers.to', 'To')}
            <NepaliDateInput compact value={to} onChange={(v) => setTo(v)} />
          </label>
        </span>
      </div>

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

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
              <SortableTh label={t('common.date', 'Date')} sortKey="date" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('daybooks.columnTypeShort', 'Transaction')} sortKey="docNumber" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('journal.columnNarration', 'Narration')} sortKey="narration" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('common.account', 'Account')} sortKey="account" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('journal.columnDebit', 'Debit')} sortKey="debit" sort={sort} onSort={toggleSort} align="right" />
              <SortableTh label={t('journal.columnCredit', 'Credit')} sortKey="credit" sort={sort} onSort={toggleSort} align="right" />
              {isCash && (
                <SortableTh label={t('daybooks.running', 'Running')} sortKey="running" sort={sort} onSort={toggleSort} align="right" />
              )}
            </tr>
          </thead>
          <tbody>
            {data && visible.length === 0 && (
              <tr>
                <td
                  colSpan={isCash ? 7 : 6}
                  className="px-4 py-6 text-center text-slate-400"
                >
                  {query
                    ? t('daybooks.noRowsMatch', 'No entries match this search.')
                    : t('daybooks.noEntries', 'No entries yet.')}
                </td>
              </tr>
            )}
            {visible.map((r, i) => (
              <tr
                key={`${r.id}-${i}`}
                className={`border-b border-slate-50 ${r.docId ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                onClick={() => r.docId && openVoucher(r.docId)}
              >
                <td className="px-4 py-2 text-slate-600">
                  {formatDate(r.date)}
                </td>
                <td className="px-4 py-2">
                  {r.docNumber ? (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-700">
                      <FileText size={12} className="text-slate-400" />
                      {r.docNumber}
                      {r.docType && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                          {DOC_TYPE_LABELS[r.docType] || r.docType}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
                <td className="px-4 py-2 text-slate-800">
                  {r.narration || '—'}
                </td>
                <td className="px-4 py-2 text-slate-600">{r.accountName}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-700">
                  {r.debit ? fmt(r.debit) : ''}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-700">
                  {r.credit ? fmt(r.credit) : ''}
                </td>
                {isCash && (
                  <td className="px-4 py-2 text-right font-mono text-slate-800">
                    {fmt(r.runningBalance ?? 0)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          {data && data.rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50">
                <td
                  colSpan={4}
                  className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  {t('vouchers.totals', 'Totals')}
                </td>
                <td className="px-4 py-2 text-right font-mono font-semibold text-slate-800">
                  {fmt(data.totals.debit)}
                </td>
                <td className="px-4 py-2 text-right font-mono font-semibold text-slate-800">
                  {fmt(data.totals.credit)}
                </td>
                {isCash && (
                  <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">
                    {fmt(data.closingBalance)}
                  </td>
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      )}

      <p className="mt-3 text-xs text-slate-400">
        {type === 'all' &&
          t('daybooks.tallyDesc', 'Every posted transaction line, in date order (Tally Day Book). Click a transaction number to open the source entry.')}
        {type === 'cash' &&
          t('daybooks.cashDesc', 'All postings touching cash or bank accounts, with a running balance. Click a transaction number to open the source entry.')}
        {type === 'petty-cash' &&
          t('daybooks.pettyCashDesc', 'Postings to the petty cash account configured in Settings.')}
        {type === 'sales' && t('daybooks.salesDesc', 'Postings to income accounts (sales revenue).')}
        {type === 'purchase' && t('daybooks.purchaseDesc', 'Postings to expense accounts (purchases).')}
        {type === 'journal' &&
          t('daybooks.journalProperDesc', 'The Journal Proper register: free-form journal and journal-voucher entries.')}
      </p>

      <VoucherViewModal voucher={voucher} onClose={() => setVoucher(null)} />
    </div>
  )
}
