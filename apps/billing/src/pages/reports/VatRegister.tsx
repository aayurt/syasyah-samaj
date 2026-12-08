import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Download, FileText, Printer } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { fmt, list } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { exportReportPdf } from '../../lib/pdf'
import { useCalendar } from '../../lib/calendar'
import { useFiscalYear } from '../../lib/fiscalYear'
import { useTenant, useTenantQuery } from '../../lib/tenant'
import { ReportSkeleton } from '../../components/Skeleton'
import DataStatus from '../../components/DataStatus'
import { useT } from '../../lib/i18n'
import NepaliDateInput from '../../components/NepaliDateInput'
import type { Document, Party } from '../../lib/types'
import {
  buildRegisterRows,
  docMatchesMode,
  hasVatTax,
  modeLabel,
  signed,
  VAT_MODES,
  type VatRegisterMode,
  type VatRow,
} from './vatShared'
import ReportFilterBar from '../../components/ReportFilterBar'
import { ReportBreakdownBar, ReportMetricGauge } from '../../components/ReportCharts'

const fmtSigned = (n: number) => (n < 0 ? `(${fmt(-n)})` : fmt(n))

const VAT_MODE_KEYS: Record<VatRegisterMode, string> = {
  sales: 'reports.vatModeSales',
  purchase: 'reports.vatModePurchase',
  'sales-return': 'reports.vatModeSalesReturn',
  'purchase-return': 'reports.vatModePurchaseReturn',
}

export default function VatRegister() {
  const navigate = useNavigate()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()
  const { selectedYear } = useFiscalYear()
  const [mode, setMode] = useState<VatRegisterMode>('sales')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [vatOnly, setVatOnly] = useState(true)
  const [rows, setRows] = useState<VatRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Quick range presets + fiscal-year default on first load.
  useEffect(() => {
    if (from || to) return
    if (selectedYear?.startDate && selectedYear?.endDate) {
      setFrom(String(selectedYear.startDate).slice(0, 10))
      setTo(String(selectedYear.endDate).slice(0, 10))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedYear?.id])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const q: Record<string, string | number> = { sort: 'date', depth: 1, limit: 1000, ...tenantQuery }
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
      const [d, p] = await Promise.all([
        list<Document>('documents', q),
        list<Party>('parties', { depth: 0, sort: 'name', limit: 1000, ...tenantQuery }),
      ])
      const partyMap = new Map<number | string, Party>(p.docs.map((x) => [x.id, x]))
      let docs = d.docs.filter((doc) => docMatchesMode(doc, mode))
      if (vatOnly) docs = docs.filter(hasVatTax)
      setRows(buildRegisterRows(docs, mode, partyMap))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('reports.failedRegister', 'Failed to load register'))
    } finally {
      setLoading(false)
    }
  }, [from, to, mode, vatOnly, tenantId, t])

  useEffect(() => { load() }, [load])

  const totals = useMemo(() => {
    let taxable = 0, vat = 0, total = 0
    for (const r of rows) {
      const s = signed(r)
      taxable += s.taxable
      vat += s.vat
      total += s.total
    }
    return { taxable, vat, total }
  }, [rows])

  // Net VAT payable on the sales view: output (sales − sales returns) vs
  // input (purchase − purchase returns) computed from this register's data is
  // partial; we show the current view's summary instead.
  const isReturnView = mode === 'sales-return' || mode === 'purchase-return'

  const csv = () => downloadCsv(
    `vat-${mode}.csv`,
    [t('common.date', 'Date'), t('reports.registerNo', 'Register No'), t('common.party', 'Party'), t('reports.pan', 'PAN'), t('common.narration', 'Narration'), t('reports.ratePercent', 'Rate %'), t('reports.taxable', 'Taxable'), t('reports.vat', 'VAT'), t('reports.total', 'Total')],
    rows.map((e) => {
      const s = signed(e)
      return [
        formatDate(e.date), e.number || '', e.partyName, e.partyPan || '',
        e.narration || '', e.rate != null ? `${e.rate}%` : '',
        s.taxable, s.vat, s.total,
      ]
    }),
  )

  const pdf = () => exportReportPdf({
    filename: `vat-${mode}.pdf`,
    title: t(VAT_MODE_KEYS[mode], modeLabel(mode)),
    subtitle: from && to ? `${from} → ${to}` : undefined,
    meta: [[t('reports.from', 'From'), from || t('reports.earliest', 'Earliest')], [t('reports.to', 'To'), to || t('reports.latest', 'Latest')]],
    tables: [{
      columns: [t('common.date', 'Date'), t('reports.no', 'No'), t('common.party', 'Party'), t('reports.pan', 'PAN'), t('reports.taxable', 'Taxable'), t('reports.vat', 'VAT'), t('reports.total', 'Total')],
      rows: rows.map((e) => {
        const s = signed(e)
        return [
          formatDate(e.date), e.number || '—', e.partyName, e.partyPan || '—',
          s.taxable, s.vat, s.total,
        ]
      }),
      totals: [t('reports.totals', 'Totals'), '', '', '', totals.taxable, totals.vat, totals.total],
    }],
  })

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.vatRegister', 'VAT Register') }</h1>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={csv} disabled={loading} className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"><Download size={14} /> {t('common.csv', 'CSV')}</button>
          <button onClick={pdf} disabled={loading} className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"><FileText size={14} /> {t('common.pdf', 'PDF')}</button>
          <button onClick={() => window.print()} disabled={loading} className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"><Printer size={14} /> {t('common.print', 'Print')}</button>
        </div>
      </div>
      <div className="mt-2"><DataStatus /></div>

      {/* Mode tabs */}
      <div className="mt-4 flex flex-wrap gap-2">
        {VAT_MODES.map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              mode === m
                ? 'bg-crimson-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t(VAT_MODE_KEYS[m], modeLabel(m))}
          </button>
        ))}
      </div>

      {/* Filters */}
      <ReportFilterBar
        from={from}
        to={to}
        onFromChange={setFrom}
        onToChange={setTo}
        className="mt-4"
        extraControls={
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={vatOnly}
              onChange={(e) => setVatOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
            />
            <span>{t('reports.vatOnly', 'VAT only')}</span>
          </label>
        }
      />

      {error && <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && rows.length === 0 ? <ReportSkeleton sections={1} /> : (
        <>
          {/* Visual VAT Structure Chart */}
          {(totals.taxable > 0 || totals.vat > 0) && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <ReportBreakdownBar
                  title={t('reports.vatComposition', 'Taxable Base vs Statutory VAT')}
                  totalLabel={t('reports.grossVatTotal', 'Total Transaction Volume')}
                  segments={[
                    { label: t('reports.taxableAmount', 'Taxable Base (87%)'), value: totals.taxable, color: 'bg-blue-500' },
                    { label: t('reports.vatTax', 'VAT Component (13%)'), value: totals.vat, color: 'bg-amber-500' },
                  ]}
                />
              </div>
              <div>
                <ReportMetricGauge
                  label={t('reports.effectiveTaxRate', 'Effective Tax Rate')}
                  value={`${totals.taxable > 0 ? ((totals.vat / totals.taxable) * 100).toFixed(1) : 0}%`}
                  percentage={totals.taxable > 0 ? (totals.vat / totals.taxable) * 100 : 0}
                  statusColor="text-amber-700"
                  barColor="bg-amber-500"
                  description={`${t('reports.standardNepalRate', 'Standard IRD statutory VAT rate is 13.0%')}`}
                />
              </div>
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.entries', 'Entries')}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-800">{rows.length}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.taxable', 'Taxable')}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-800">{fmtSigned(totals.taxable)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{isReturnView ? t('reports.vatReturned', 'VAT (returned)') : t('reports.vat', 'VAT')}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-amber-700">{fmtSigned(totals.vat)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.grandTotal', 'Grand Total')}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">{fmtSigned(totals.total)}</div>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2">{t('common.date', 'Date')}</th>
                  <th className="px-4 py-2">{t('reports.registerNo', 'Register No')}</th>
                  <th className="px-4 py-2">{t('common.party', 'Party')}</th>
                  <th className="px-4 py-2">{t('reports.pan', 'PAN')}</th>
                  <th className="px-4 py-2">{t('common.narration', 'Narration')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.ratePercent', 'Rate %')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.taxable', 'Taxable')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.vat', 'VAT')}</th>
                  <th className="px-4 py-2 text-right">{t('reports.total', 'Total')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">{t('reports.noRegisterEntries', 'No entries found in this register.')}</td></tr>}
                {rows.map((e, i) => {
                  const s = signed(e)
                  return (
                    <tr key={`${e.docId}-${i}`} className={`border-b border-slate-50 ${e.isReturn ? 'bg-red-50/40' : ''}`}>
                      <td className="px-4 py-2 text-slate-600">{formatDate(e.date)}</td>
                      <td className="px-4 py-2 font-mono text-slate-700">{e.number || '—'}</td>
                      <td className="px-4 py-2 text-slate-800">{e.partyName}</td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{e.partyPan || '—'}</td>
                      <td className="max-w-[200px] truncate px-4 py-2 text-xs text-slate-400">{e.narration || '—'}</td>
                      <td className="px-4 py-2 text-right font-mono text-slate-600">{e.rate != null ? `${e.rate}%` : '—'}</td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700">{fmtSigned(s.taxable)}</td>
                      <td className="px-4 py-2 text-right font-mono font-medium text-amber-700">{fmtSigned(s.vat)}</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-slate-800">{fmtSigned(s.total)}</td>
                    </tr>
                  )
                })}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={6} className="px-4 py-2 text-xs font-semibold uppercase text-slate-600">{t('reports.totals', 'Totals')}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmtSigned(totals.taxable)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmtSigned(totals.vat)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{fmtSigned(totals.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            {mode === 'sales' && t('reports.vatHintSales', 'Posted sales invoices. Pair with the Sales Return Register for net sales.')}
            {mode === 'purchase' && t('reports.vatHintPurchase', 'Posted purchase invoices. Pair with the Purchase Return Register for net purchases.')}
            {mode === 'sales-return' && t('reports.vatHintSalesReturn', 'Credit notes against sales — shown as negative so net sales reconcile.')}
            {mode === 'purchase-return' && t('reports.vatHintPurchaseReturn', 'Credit notes against purchases — shown as negative so net purchases reconcile.')}
          </p>
        </>
      )}
    </div>
  )
}
