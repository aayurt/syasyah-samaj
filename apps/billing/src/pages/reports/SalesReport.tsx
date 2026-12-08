import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, fmt, list } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { exportReportPdf, type ReportPdfOptions } from '../../lib/pdf'
import { exportReportExcel } from '../../lib/reportExcel'
import ExportFormatBar from '../../components/ExportFormatBar'
import { useCalendar } from '../../lib/calendar'
import { useTenant, useTenantQuery } from '../../lib/tenant'
import { ReportSkeleton } from '../../components/Skeleton'
import DataStatus from '../../components/DataStatus'
import { useT } from '../../lib/i18n'
import SearchBox from '../../components/SearchBox'
import { StatusPill } from '../Dashboard'
import type { BillingSettings, Currency, Document, Party } from '../../lib/types'
import { baseCurrencyOf, effectiveAmount, toBaseCurrency } from '../../lib/types'
import NepaliDateInput from '../../components/NepaliDateInput'
import ReportFilterBar from '../../components/ReportFilterBar'
import { ReportBreakdownBar, ReportMetricGauge } from '../../components/ReportCharts'

type StatusFilter = 'all' | 'draft' | 'posted' | 'void'

/** Compute payment map: for each invoice, sum matching receipt amounts. */
function computePayments(
  invoices: Document[],
  receipts: Document[],
): Map<number | string, number> {
  // Group receipts by party
  const receiptsByParty = new Map<number | null, Document[]>()
  for (const r of receipts) {
    const pid = r.party && typeof r.party === 'object' ? (r.party as Party).id : (r.party as number || null)
    const arr = receiptsByParty.get(pid) || []
    arr.push(r)
    receiptsByParty.set(pid, arr)
  }

  const payments = new Map<number | string, number>()
  for (const inv of invoices) {
    const invParty = inv.party && typeof inv.party === 'object' ? (inv.party as Party).id : (inv.party as number || null)
    const invDate = inv.date || ''
    const invAmount = effectiveAmount(inv)
    const partyReceipts = receiptsByParty.get(invParty) || []
    // Match receipts dated on or after the invoice, up to invoice amount
    let remaining = invAmount
    let received = 0
    const sorted = [...partyReceipts].sort((a, b) => (a.date || '').localeCompare(b.date || ''))
    for (const r of sorted) {
      if (remaining <= 0) break
      if ((r.date || '') < invDate) continue // receipt before invoice — skip
      const amt = Math.min(Number(r.grossTotal) || 0, remaining)
      received += amt
      remaining -= amt
    }
    payments.set(String(inv.id), received)
  }
  return payments
}

interface Row {
  doc: Document
  partyName: string
  amount: number
  received: number
  balance: number
  type: 'sale' | 'return'
}

export default function SalesReport() {
  const navigate = useNavigate()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()
  const [invoices, setInvoices] = useState<Document[]>([])
  const [creditNotes, setCreditNotes] = useState<Document[]>([])
  const [receipts, setReceipts] = useState<Document[]>([])
  const [parties, setParties] = useState<Party[]>([])
  const [base, setBase] = useState<Currency>('NPR')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    try {
      const q: Record<string, string | number> = { sort: '-date', depth: 1, ...tenantQuery }
      if (from && to) {
        q.where = JSON.stringify({ and: [
          { date: { greater_than_equal: from } },
          { date: { less_than_equal: to + 'T23:59:59' } },
        ]})
      } else if (from) {
        q.where = JSON.stringify({ date: { greater_than_equal: from } })
      } else if (to) {
        q.where = JSON.stringify({ date: { less_than_equal: to + 'T23:59:59' } })
      }
      const [docs, p, s] = await Promise.all([
        list<Document>('documents', q),
        list<Party>('parties', { depth: 0, sort: 'name', ...tenantQuery }),
        api<BillingSettings>('/globals/billing-settings', { query: { depth: 1 } }).catch(() => ({} as BillingSettings)),
      ])
      // Also fetch receipts in the same date range for payment matching
      const rQuery: Record<string, string | number> = { sort: 'date', depth: 0, ...tenantQuery }
      if (from && to) {
        rQuery.where = JSON.stringify({ and: [
          { docType: { equals: 'receipt-voucher' } },
          { date: { greater_than_equal: from } },
          { date: { less_than_equal: to + 'T23:59:59' } },
        ]})
      } else {
        rQuery.where = JSON.stringify({ docType: { equals: 'receipt-voucher' } })
      }
      const rDocs = await list<Document>('documents', rQuery)

      setInvoices(docs.docs.filter((d) => d.docType === 'sales-invoice'))
      setCreditNotes(docs.docs.filter((d) => d.docType === 'credit-note'))
      setReceipts(rDocs.docs)
      setParties(p.docs)
      setBase(baseCurrencyOf(s))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('reports.failedSalesReport', 'Failed to load sales report'))
    } finally { setLoading(false) }
  }, [from, to, tenantId, t])

  useEffect(() => { load() }, [load])

  const partyName = (d: Document) =>
    d.party && typeof d.party === 'object' ? (d.party as Party).name : parties.find((p) => p.id === d.party)?.name || '—'

  const paymentMap = useMemo(() => computePayments(invoices, receipts), [invoices, receipts])

  const rows: Row[] = useMemo(() => {
    const all = [
      ...invoices.map((d) => ({ doc: d, partyName: partyName(d), amount: effectiveAmount(d), received: paymentMap.get(d.id) || 0, balance: effectiveAmount(d) - (paymentMap.get(d.id) || 0), type: 'sale' as const })),
      ...creditNotes.map((d) => ({ doc: d, partyName: partyName(d), amount: effectiveAmount(d), received: 0, balance: 0, type: 'return' as const })),
    ]
    return all.filter((r) => {
      if (statusFilter !== 'all' && r.doc.status !== statusFilter) return false
      if (query) {
        const s = `${r.doc.number || ''} ${r.doc.narration || ''} ${r.partyName}`.toLowerCase()
        if (!s.includes(query.toLowerCase())) return false
      }
      return true
    })
  }, [invoices, creditNotes, paymentMap, statusFilter, query, parties])

  const totalSales = invoices.reduce((s, d) => s + effectiveAmount(d), 0)
  const totalReturns = creditNotes.reduce((s, d) => s + effectiveAmount(d), 0)
  const totalReceived = invoices.reduce((s, d) => s + (paymentMap.get(d.id) || 0), 0)
  const totalUnpaid = totalSales - totalReceived
  const totalSalesBase = invoices.reduce((s, d) => s + toBaseCurrency(effectiveAmount(d), d, base), 0)
  const totalReceivedBase = invoices.reduce((s, d) => s + toBaseCurrency(paymentMap.get(d.id) || 0, d, base), 0)
  const totalUnpaidBase = totalSalesBase - totalReceivedBase

  const drillTo = (type: string) => `/vouchers?type=${type}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`
  const kpis = [
    { label: t('reports.totalEntries', 'Total Entries'), value: String(invoices.length), sub: creditNotes.length !== 1
      ? t('reports.returnsCountPlural', '{n} returns').replace('{n}', String(creditNotes.length))
      : t('reports.returnsCountSingular', '{n} return').replace('{n}', String(creditNotes.length)), href: drillTo('sales-invoice') },
    { label: t('reports.totalSales', 'Total Sales'), value: fmt(totalSales), href: drillTo('sales-invoice') },
    { label: t('reports.received', 'Received'), value: fmt(totalReceived), href: `/vouchers?type=receipt-voucher${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}` },
    { label: t('reports.unpaid', 'Unpaid'), value: fmt(totalUnpaid), alert: totalUnpaid > 0 },
  ]

  const csv = () => downloadCsv('sales-report.csv',
    [t('common.date', 'Date'), t('reports.invoiceNo', 'Invoice No'), t('common.party', 'Party'), t('common.status', 'Status'), t('reports.typeLabel', 'Type'), t('common.amount', 'Amount'), t('reports.received', 'Received'), t('reports.balance', 'Balance')],
    rows.map((r) => [formatDate(r.doc.date), r.doc.number || '', r.partyName, r.doc.status, r.type === 'return' ? t('reports.return', 'Return') : t('reports.sale', 'Sale'), r.amount, r.received, r.balance]))

  /** One options object feeds both exporters, so PDF and Excel can never drift. */
  const reportOpts = (): ReportPdfOptions | null => {
    if (!rows.length) return null
    return {
      filename: 'sales-report.pdf', title: t('reports.salesReport', 'Sales Report'),
      meta: [[t('reports.from', 'From'), from || t('reports.earliest', 'Earliest')], [t('reports.to', 'To'), to || t('reports.latest', 'Latest')], [t('reports.generated', 'Generated'), formatDate(new Date().toISOString())]],
      tables: [{ columns: [t('common.date', 'Date'), t('reports.invoice', 'Invoice'), t('common.party', 'Party'), t('common.status', 'Status'), t('common.amount', 'Amount'), t('reports.received', 'Received'), t('reports.balance', 'Balance')],
        rows: rows.map((r) => [formatDate(r.doc.date), r.doc.number || '—', r.partyName, r.doc.status, r.amount, r.received, r.balance]),
        totals: [t('common.total', 'Total'), '', '', '', totalSales, totalReceived, totalUnpaid] }],
      // Code ↔ name listing (party PAN) so the workbook carries its own references.
      refs: rows.flatMap((r) => {
        const party = r.doc.party && typeof r.doc.party === 'object' ? r.doc.party : null
        return party && party.taxId
          ? [{ code: party.taxId, name: r.partyName || party.name, kind: 'party' }]
          : []
      }),
    }
  }

  const pdf = () => {
    const opts = reportOpts()
    if (opts) exportReportPdf(opts)
  }

  const excel = async () => {
    const opts = reportOpts()
    if (opts) await exportReportExcel(opts)
  }


  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.salesReport', 'Sales Report')}</h1>
        </div>
        <ExportFormatBar
          onCsv={csv}
          onExcel={excel}
          onPdf={pdf}
          onPrint={() => window.print()}
          disabled={loading || !rows.length}
        />
      </div>
      <div className="mt-2"><DataStatus /></div>

      <ReportFilterBar
        from={from}
        to={to}
        onFromChange={setFrom}
        onToChange={setTo}
        className="mt-4"
        extraControls={
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={query} onChange={setQuery} placeholder={t('reports.searchInvoices', 'Search invoices…')} />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 hover:border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-hidden"
            >
              <option value="all">{t('reports.allStatus', 'All Status')}</option>
              <option value="posted">{t('status.posted', 'Posted')}</option>
              <option value="draft">{t('status.draft', 'Draft')}</option>
              <option value="void">{t('status.void', 'Void')}</option>
            </select>
          </div>
        }
      />

      {error && <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading && invoices.length === 0 ? <ReportSkeleton sections={1} /> : (
        <>
          {/* Visual Sales & Collections Chart */}
          {(totalSales > 0 || totalReturns > 0) && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <ReportBreakdownBar
                  title={t('reports.settlementStatus', 'Settlement & Payment Status')}
                  totalLabel={t('reports.grossInvoiced', 'Total Gross Sales')}
                  segments={[
                    { label: t('reports.collected', 'Paid / Collected'), value: totalReceived, color: 'bg-emerald-500' },
                    { label: t('reports.receivable', 'Outstanding Balance'), value: totalUnpaid, color: 'bg-amber-500' },
                    { label: t('reports.returns', 'Credit Returns'), value: totalReturns, color: 'bg-rose-400' },
                  ]}
                />
              </div>
              <div>
                <ReportMetricGauge
                  label={t('reports.collectionEfficiency', 'Collection Rate')}
                  value={totalReceived}
                  percentage={totalSales > 0 ? (totalReceived / totalSales) * 100 : 0}
                  statusColor="text-emerald-700"
                  barColor="bg-emerald-500"
                  description={`${t('reports.receivedOfSales', 'Realized cash/bank receipts of gross billed sales')}`}
                />
              </div>
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {kpis.map((k) => k.href ? (
              <button key={k.label} onClick={() => navigate(k.href!)} className="rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-crimson-200 hover:bg-crimson-50/30">
                <div className="text-xs uppercase tracking-wide text-slate-500">{k.label}</div>
                <div className={`mt-1 font-mono text-lg font-semibold ${k.alert ? 'text-red-600' : 'text-amber-700'}`}>{k.value}</div>
                <div className="mt-0.5 text-[10px] text-crimson-500">{t('reports.clickToView', 'Click to view →')}</div>
              </button>
            ) : (
              <div key={k.label} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="text-xs uppercase tracking-wide text-slate-500">{k.label}</div>
                <div className={`mt-1 font-mono text-lg font-semibold ${k.alert ? 'text-red-600' : 'text-amber-700'}`}>{k.value}</div>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2">{t('common.date', 'Date')}</th>
                  <th className="px-4 py-2">{t('reports.invoiceNo', 'Invoice No')}</th>
                  <th className="px-4 py-2">{t('common.party', 'Party')}</th>
                  <th className="px-4 py-2">{t('common.status', 'Status')}</th>
                  <th className="px-4 py-2 text-right">{t('common.amount', 'Amount')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.received', 'Received')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.balance', 'Balance')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{t('reports.noSalesEntries', 'No sales entries found.')}</td></tr>
                )}
                {rows.map((r) => (
                  <tr key={r.doc.id} className="border-b border-slate-50">
                    <td className="px-4 py-2 text-slate-600">{formatDate(r.doc.date)}</td>
                    <td className="px-4 py-2 font-mono text-slate-700">{r.doc.number || '—'}</td>
                    <td className="px-4 py-2 text-slate-800">{r.partyName}</td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <StatusPill status={r.doc.status} />
                        {r.type === 'return' && <span className="text-xs font-medium text-amber-600">{t('reports.return', 'Return')}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-800">{fmt(r.amount)}</td>
                    <td className="px-4 py-2 text-right font-mono text-emerald-700">{r.type === 'sale' ? fmt(r.received) : '—'}</td>
                    <td className={`px-4 py-2 text-right font-mono ${r.balance > 0 ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
                      {r.type === 'sale' ? fmt(r.balance) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={4} className="px-4 py-2 text-xs font-semibold uppercase text-slate-600">{t('reports.totals', 'Totals')}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmt(totalSales)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{fmt(totalReceived)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-red-600">{fmt(totalUnpaid)}</td>
                  </tr>
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={4} className="px-4 py-2 text-xs font-semibold uppercase text-slate-600">{t('reports.totalBase', 'Total (base currency)')}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmt(totalSalesBase)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{fmt(totalReceivedBase)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-red-600">{fmt(totalUnpaidBase)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </div>
  )
}
