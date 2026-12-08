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

function computePayments(invoices: Document[], payments: Document[]): Map<number | string, number> {
  const payByParty = new Map<number | null, Document[]>()
  for (const p of payments) {
    const pid = p.party && typeof p.party === 'object' ? (p.party as Party).id : (p.party as number || null)
    const arr = payByParty.get(pid) || []
    arr.push(p)
    payByParty.set(pid, arr)
  }
  const result = new Map<number | string, number>()
  for (const inv of invoices) {
    const invParty = inv.party && typeof inv.party === 'object' ? (inv.party as Party).id : (inv.party as number || null)
    const invDate = inv.date || ''
    const invAmount = effectiveAmount(inv)
    const partyPayments = payByParty.get(invParty) || []
    let remaining = invAmount
    let paid = 0
    const sorted = [...partyPayments].sort((a, b) => (a.date || '').localeCompare(b.date || ''))
    for (const p of sorted) {
      if (remaining <= 0) break
      if ((p.date || '') < invDate) continue
      const amt = Math.min(Number(p.grossTotal) || 0, remaining)
      paid += amt
      remaining -= amt
    }
    result.set(String(inv.id), paid)
  }
  return result
}

interface Row {
  doc: Document
  partyName: string
  amount: number
  paid: number
  balance: number
  type: 'purchase' | 'return'
}

export default function PurchaseReport() {
  const navigate = useNavigate()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()
  const [invoices, setInvoices] = useState<Document[]>([])
  const [debitNotes, setDebitNotes] = useState<Document[]>([])
  const [payments, setPayments] = useState<Document[]>([])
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
      // Fetch payment vouchers for matching
      const pQuery: Record<string, string | number> = { sort: 'date', depth: 0, ...tenantQuery }
      if (from && to) {
        pQuery.where = JSON.stringify({ and: [
          { docType: { equals: 'payment-voucher' } },
          { date: { greater_than_equal: from } },
          { date: { less_than_equal: to + 'T23:59:59' } },
        ]})
      } else {
        pQuery.where = JSON.stringify({ docType: { equals: 'payment-voucher' } })
      }
      const pDocs = await list<Document>('documents', pQuery)

      setInvoices(docs.docs.filter((d) => d.docType === 'purchase-invoice'))
      setDebitNotes(docs.docs.filter((d) => d.docType === 'debit-note'))
      setPayments(pDocs.docs)
      setParties(p.docs)
      setBase(baseCurrencyOf(s))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('reports.failedPurchaseReport', 'Failed to load purchase report'))
    } finally { setLoading(false) }
  }, [from, to, tenantId, t])

  useEffect(() => { load() }, [load])

  const partyName = (d: Document) =>
    d.party && typeof d.party === 'object' ? (d.party as Party).name : parties.find((p) => p.id === d.party)?.name || '—'

  const paymentMap = useMemo(() => computePayments(invoices, payments), [invoices, payments])

  const rows: Row[] = useMemo(() => {
    const all = [
      ...invoices.map((d) => ({ doc: d, partyName: partyName(d), amount: effectiveAmount(d), paid: paymentMap.get(d.id) || 0, balance: effectiveAmount(d) - (paymentMap.get(d.id) || 0), type: 'purchase' as const })),
      ...debitNotes.map((d) => ({ doc: d, partyName: partyName(d), amount: effectiveAmount(d), paid: 0, balance: 0, type: 'return' as const })),
    ]
    return all.filter((r) => {
      if (statusFilter !== 'all' && r.doc.status !== statusFilter) return false
      if (query) {
        const s = `${r.doc.number || ''} ${r.doc.narration || ''} ${r.partyName}`.toLowerCase()
        if (!s.includes(query.toLowerCase())) return false
      }
      return true
    })
  }, [invoices, debitNotes, paymentMap, statusFilter, query, parties])

  const totalPurchases = invoices.reduce((s, d) => s + effectiveAmount(d), 0)
  const totalReturns = debitNotes.reduce((s, d) => s + effectiveAmount(d), 0)
  const totalPaid = invoices.reduce((s, d) => s + (paymentMap.get(d.id) || 0), 0)
  const totalUnpaid = totalPurchases - totalPaid
  const totalPurchasesBase = invoices.reduce((s, d) => s + toBaseCurrency(effectiveAmount(d), d, base), 0)
  const totalPaidBase = invoices.reduce((s, d) => s + toBaseCurrency(paymentMap.get(d.id) || 0, d, base), 0)
  const totalUnpaidBase = totalPurchasesBase - totalPaidBase

  const drillTo = (type: string) => `/vouchers?type=${type}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`
  const kpis = [
    { label: t('reports.totalEntries', 'Total Entries'), value: String(invoices.length), sub: debitNotes.length !== 1
      ? t('reports.returnsCountPlural', '{n} returns').replace('{n}', String(debitNotes.length))
      : t('reports.returnsCountSingular', '{n} return').replace('{n}', String(debitNotes.length)), href: drillTo('purchase-invoice') },
    { label: t('reports.totalPurchases', 'Total Purchases'), value: fmt(totalPurchases), href: drillTo('purchase-invoice') },
    { label: t('reports.paidStatus', 'Paid'), value: fmt(totalPaid), href: `/vouchers?type=payment-voucher${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}` },
    { label: t('reports.unpaid', 'Unpaid'), value: fmt(totalUnpaid), alert: totalUnpaid > 0 },
  ]

  const csv = () => downloadCsv('purchase-report.csv',
    [t('common.date', 'Date'), t('reports.invoiceNo', 'Invoice No'), t('common.party', 'Party'), t('common.status', 'Status'), t('reports.typeLabel', 'Type'), t('common.amount', 'Amount'), t('reports.paidStatus', 'Paid'), t('reports.balance', 'Balance')],
    rows.map((r) => [formatDate(r.doc.date), r.doc.number || '', r.partyName, r.doc.status, r.type === 'return' ? t('reports.return', 'Return') : t('reports.purchase', 'Purchase'), r.amount, r.paid, r.balance]))

  /** One options object feeds both exporters, so PDF and Excel can never drift. */
  const reportOpts = (): ReportPdfOptions | null => {
    if (!rows.length) return null
    return {
      filename: 'purchase-report.pdf', title: t('reports.purchaseReport', 'Purchase Report'),
      meta: [[t('reports.from', 'From'), from || t('reports.earliest', 'Earliest')], [t('reports.to', 'To'), to || t('reports.latest', 'Latest')], [t('reports.generated', 'Generated'), formatDate(new Date().toISOString())]],
      tables: [{ columns: [t('common.date', 'Date'), t('reports.invoice', 'Invoice'), t('common.party', 'Party'), t('common.status', 'Status'), t('common.amount', 'Amount'), t('reports.paidStatus', 'Paid'), t('reports.balance', 'Balance')],
        rows: rows.map((r) => [formatDate(r.doc.date), r.doc.number || '—', r.partyName, r.doc.status, r.amount, r.paid, r.balance]),
        totals: [t('common.total', 'Total'), '', '', '', totalPurchases, totalPaid, totalUnpaid] }],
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
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.purchaseReport', 'Purchase Report')}</h1>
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
            <SearchBox value={query} onChange={setQuery} placeholder={t('reports.searchPurchases', 'Search purchases…')} />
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
          {/* Visual Purchases & Payment Settlement Chart */}
          {(totalPurchases > 0 || totalReturns > 0) && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <ReportBreakdownBar
                  title={t('reports.payablesStatus', 'Disbursement & Payables Status')}
                  totalLabel={t('reports.grossPurchased', 'Total Gross Purchases')}
                  segments={[
                    { label: t('reports.paidToVendors', 'Paid to Vendors'), value: totalPaid, color: 'bg-emerald-500' },
                    { label: t('reports.payable', 'Accounts Payable'), value: totalUnpaid, color: 'bg-amber-500' },
                    { label: t('reports.purchaseReturns', 'Debit Returns'), value: totalReturns, color: 'bg-rose-400' },
                  ]}
                />
              </div>
              <div>
                <ReportMetricGauge
                  label={t('reports.settlementRatio', 'Settlement Rate')}
                  value={totalPaid}
                  percentage={totalPurchases > 0 ? (totalPaid / totalPurchases) * 100 : 0}
                  statusColor="text-emerald-700"
                  barColor="bg-emerald-500"
                  description={`${t('reports.paidOfPurchases', 'Proportion of vendor liabilities settled')}`}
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
                  <th className="px-4 py-2 text-right">{t('reports.paidStatus', 'Paid')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.balance', 'Balance')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{t('reports.noPurchaseEntries', 'No purchase entries found.')}</td></tr>}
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
                    <td className="px-4 py-2 text-right font-mono text-emerald-700">{r.type === 'purchase' ? fmt(r.paid) : '—'}</td>
                    <td className={`px-4 py-2 text-right font-mono ${r.balance > 0 ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
                      {r.type === 'purchase' ? fmt(r.balance) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={4} className="px-4 py-2 text-xs font-semibold uppercase text-slate-600">{t('reports.totals', 'Totals')}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmt(totalPurchases)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{fmt(totalPaid)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-red-600">{fmt(totalUnpaid)}</td>
                  </tr>
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={4} className="px-4 py-2 text-xs font-semibold uppercase text-slate-600">{t('reports.totalBase', 'Total (base currency)')}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmt(totalPurchasesBase)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{fmt(totalPaidBase)}</td>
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
