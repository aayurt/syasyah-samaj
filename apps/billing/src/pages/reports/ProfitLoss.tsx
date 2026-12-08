import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, fmt } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { exportReportPdf, type ReportPdfOptions } from '../../lib/pdf'
import { exportReportExcel } from '../../lib/reportExcel'
import ExportFormatBar from '../../components/ExportFormatBar'
import { useCalendar } from '../../lib/calendar'
import { useTenant, useTenantQuery } from '../../lib/tenant'
import { ReportSkeleton } from '../../components/Skeleton'
import DataStatus from '../../components/DataStatus'
import { useT } from '../../lib/i18n'
import LedgerModal from '../../components/LedgerModal'
import type { PnlResponse, PnlRow } from '../../lib/types'
import NepaliDateInput from '../../components/NepaliDateInput'
import ReportFilterBar from '../../components/ReportFilterBar'
import { ReportBreakdownBar, ReportMetricGauge } from '../../components/ReportCharts'

export default function ProfitLoss() {
  const navigate = useNavigate()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()
  const [data, setData] = useState<PnlResponse | null>(null)
  const [ledgerAccount, setLedgerAccount] = useState<{ id: string; name: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const load = useCallback(async () => {
    try {
      const q: any = { ...tenantQuery }
      if (from) q.from = from
      if (to) q.to = to
      const res = await api<PnlResponse>('/journal-entries/profit-loss', { query: q })
      setData(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('reports.failedPnl', 'Failed to load P&L'))
    } finally { setLoading(false) }
  }, [from, to, tenantId, t])

  useEffect(() => { load() }, [load])

  const csv = () => {
    if (!data) return
    downloadCsv('profit-loss.csv', [t('reports.section', 'Section'), t('common.account', 'Account'), t('common.amount', 'Amount')], [
      ...data.income.map((r) => [t('dashboard.income', 'Income'), r.account.name, r.amount]),
      ['', t('reports.totalIncome', 'Total Income'), data.totals.income],
      ...data.cogs.map((r) => [t('reports.costOfGoodsSold', 'Cost of Goods Sold'), r.account.name, r.amount]),
      ['', t('reports.totalCogs', 'Total COGS'), data.totals.cogs],
      ['', t('reports.grossProfit', 'Gross Profit'), data.totals.grossProfit],
      ...data.otherExpense.map((r) => [t('reports.operatingExpenses', 'Operating Expenses'), r.account.name, r.amount]),
      ['', t('reports.totalOperatingExpenses', 'Total Operating Expenses'), data.totals.otherExpense],
      ['', t('reports.netProfitLossSlash', 'Net Profit/Loss'), data.totals.netProfit],
    ])
  }
  /** One options object feeds both exporters, so PDF and Excel can never drift. */
  const reportOpts = (): ReportPdfOptions | null => {
    if (!data) return null
    return {
        filename: 'profit-loss.pdf',
        title: t('reports.pnlStatement', 'Profit & Loss Statement'),
        subtitle: data.totals.netProfit >= 0 ? `${t('reports.netProfit', 'Net Profit')}: ${fmt(data.totals.netProfit)}` : `${t('reports.netLoss', 'Net Loss')}: ${fmt(Math.abs(data.totals.netProfit))}`,
        meta: [[t('reports.period', 'Period'), `${from || t('reports.earliest', 'Earliest')} ${t('reports.toShort', 'to')} ${to || t('reports.latest', 'Latest')}`], [t('reports.generated', 'Generated'), new Date().toLocaleString()]],
        tables: [
          {
            title: `${t('dashboard.income', 'Income')} (${fmt(data.totals.income)})`,
            columns: [t('common.account', 'Account'), t('common.amount', 'Amount')],
            rows: data.income.map((r) => [r.account.name, r.amount]),
            totals: [t('reports.totalIncome', 'Total Income'), data.totals.income],
          },
          {
            title: `${t('reports.costOfGoodsSold', 'Cost of Goods Sold')} (${fmt(data.totals.cogs)})`,
            columns: [t('common.account', 'Account'), t('common.amount', 'Amount')],
            rows: data.cogs.map((r) => [r.account.name, r.amount]),
            totals: [t('reports.totalCogs', 'Total COGS'), data.totals.cogs],
          },
          {
            title: `${t('reports.operatingExpenses', 'Operating Expenses')} (${fmt(data.totals.otherExpense)})`,
            columns: [t('common.account', 'Account'), t('common.amount', 'Amount')],
            rows: data.otherExpense.map((r) => [r.account.name, r.amount]),
            totals: [t('reports.totalOperatingExpenses', 'Total Operating Expenses'), data.totals.otherExpense],
          },
        ],
        foot: [
          { label: t('reports.grossProfit', 'Gross Profit'), value: data.totals.grossProfit },
          { label: data.totals.netProfit >= 0 ? t('reports.netProfit', 'Net Profit') : t('reports.netLoss', 'Net Loss'), value: data.totals.netProfit },
        ],
        // Code ↔ name listing so the workbook carries its own references.
        refs: [...data.income, ...data.cogs, ...data.otherExpense]
          .filter((r) => r.account.code)
          .map((r) => ({ code: r.account.code as string, name: r.account.name, kind: 'account' })),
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

  const RowList = ({ title, rows, total, color, onAccountClick }: { title: string; rows: PnlRow[]; total: number; color: string; onAccountClick?: (id: string, name: string) => void }) => (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-sm font-semibold text-slate-800">{title}</span>
        <span className={`font-mono text-sm font-semibold ${color}`}>{fmt(total)}</span>
      </div>
      {rows.length > 0 ? (
        <table className="w-full border-t border-slate-100 text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2">{t('common.account', 'Account')}</th>
              <th className="px-4 py-2 text-right">{t('common.amount', 'Amount')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.sort((a, b) => b.amount - a.amount).map((r) => (
              <tr key={r.account.id ?? r.account.name} className="border-b border-slate-50 last:border-0">
                <td className="px-4 py-2">
                  {r.account.id && onAccountClick ? (
                    <button onClick={() => onAccountClick(String(r.account.id), `${r.account.code ? `${r.account.code} · ` : ''}${r.account.name}`)} className="text-left text-slate-700 hover:text-blue-700 hover:underline">
                      {r.account.code ? `${r.account.code} · ` : ''}{r.account.name}
                    </button>
                  ) : (
                    <span className="text-slate-700">{r.account.code ? `${r.account.code} · ` : ''}{r.account.name}</span>
                  )}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-800">{fmt(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="px-4 py-4 text-center text-sm text-slate-400">{t('reports.rowListEmpty', 'No {list} found.').replace('{list}', title.toLowerCase())}</p>
      )}
    </div>
  )

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.profitLoss', 'Profit & Loss')}</h1>
        </div>
        <ExportFormatBar
          onCsv={csv}
          onExcel={excel}
          onPdf={pdf}
          onPrint={() => window.print()}
          disabled={loading || !data}
        />
      </div>
      <div className="mt-2"><DataStatus /></div>
      <ReportFilterBar from={from} to={to} onFromChange={setFrom} onToChange={setTo} className="mt-4" />
      {error && <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && !data ? <ReportSkeleton sections={2} /> : data && (
        <>
          {/* Net Profit/Loss banner */}
          <div className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${data.totals.netProfit >= 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700'}`}>
            {data.totals.netProfit >= 0
              ? `✓ ${t('reports.netProfit', 'Net Profit')}: ${fmt(data.totals.netProfit)}`
              : `✗ ${t('reports.netLoss', 'Net Loss')}: ${fmt(Math.abs(data.totals.netProfit))}`}
          </div>

          {/* Visual Breakdown Chart */}
          {(data.totals.income > 0 || data.totals.cogs > 0 || data.totals.otherExpense > 0) && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <ReportBreakdownBar
                  title={t('reports.pnlBreakdown', 'Revenue & Expense Distribution')}
                  totalLabel={t('reports.totalActivity', 'Total Operating Volume')}
                  segments={[
                    { label: t('dashboard.income', 'Income'), value: data.totals.income, color: 'bg-emerald-500' },
                    { label: t('reports.costOfGoodsSold', 'Cost of Goods Sold'), value: data.totals.cogs, color: 'bg-rose-500' },
                    { label: t('reports.operatingExpenses', 'Operating Expenses'), value: data.totals.otherExpense, color: 'bg-amber-500' },
                  ]}
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                <ReportMetricGauge
                  label={t('reports.grossMargin', 'Gross Margin')}
                  value={data.totals.grossProfit}
                  percentage={data.totals.income > 0 ? (data.totals.grossProfit / data.totals.income) * 100 : undefined}
                  statusColor={data.totals.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}
                  barColor={data.totals.grossProfit >= 0 ? 'bg-emerald-500' : 'bg-red-500'}
                  description={`${t('reports.grossOfIncome', 'Gross profit as % of total revenue')}`}
                />
                <ReportMetricGauge
                  label={t('reports.netMargin', 'Net Profit Margin')}
                  value={data.totals.netProfit}
                  percentage={data.totals.income > 0 ? (data.totals.netProfit / data.totals.income) * 100 : undefined}
                  statusColor={data.totals.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}
                  barColor={data.totals.netProfit >= 0 ? 'bg-emerald-500' : 'bg-red-500'}
                  description={`${t('reports.netOfIncome', 'Net earnings as % of revenue')}`}
                />
              </div>
            </div>
          )}

          {/* KPI summary */}
          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.totalIncome', 'Total Income')}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-emerald-700">{fmt(data.totals.income)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.costOfGoodsSold', 'Cost of Goods Sold')}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-red-600">{fmt(data.totals.cogs)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.grossProfit', 'Gross Profit')}</div>
              <div className={`mt-1 font-mono text-xl font-semibold ${data.totals.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {data.totals.grossProfit >= 0 ? '+' : ''}{fmt(data.totals.grossProfit)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.netProfitOrLoss', 'Net Profit / Loss')}</div>
              <div className={`mt-1 font-mono text-xl font-semibold ${data.totals.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {data.totals.netProfit >= 0 ? '+' : ''}{fmt(data.totals.netProfit)}
              </div>
            </div>
          </div>

          {/* Income */}
          <div className="mt-4">
            <RowList title={t('dashboard.income', 'Income')} rows={data.income} total={data.totals.income} color="text-emerald-700" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
          </div>

          {/* Cost of Goods Sold */}
          <div className="mt-4">
            <RowList title={t('reports.costOfGoodsSold', 'Cost of Goods Sold')} rows={data.cogs} total={data.totals.cogs} color="text-red-600" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
          </div>

          {/* Gross Profit banner */}
          <div className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${data.totals.grossProfit >= 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700'}`}>
            {t('reports.grossProfit', 'Gross Profit')}: {data.totals.grossProfit >= 0 ? '+' : ''}{fmt(data.totals.grossProfit)}
          </div>

          {/* Operating Expenses */}
          <div className="mt-4">
            <RowList title={t('reports.operatingExpenses', 'Operating Expenses')} rows={data.otherExpense} total={data.totals.otherExpense} color="text-red-600" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
          </div>

          {/* Final summary */}
          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex justify-between text-sm">
              <span className="font-semibold text-slate-700">{t('reports.totalIncome', 'Total Income')}</span>
              <span className="font-mono font-semibold text-emerald-700">{fmt(data.totals.income)}</span>
            </div>
            <div className="mt-1 flex justify-between text-sm">
              <span className="font-semibold text-slate-700">{t('reports.costOfGoodsSold', 'Cost of Goods Sold')}</span>
              <span className="font-mono font-semibold text-red-600">({fmt(data.totals.cogs)})</span>
            </div>
            <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm">
              <span className="font-bold text-slate-700">{t('reports.grossProfit', 'Gross Profit')}</span>
              <span className={`font-mono font-bold ${data.totals.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {data.totals.grossProfit >= 0 ? '+' : ''}{fmt(data.totals.grossProfit)}
              </span>
            </div>
            <div className="mt-2 flex justify-between text-sm">
              <span className="font-semibold text-slate-700">{t('reports.operatingExpenses', 'Operating Expenses')}</span>
              <span className="font-mono font-semibold text-red-600">({fmt(data.totals.otherExpense)})</span>
            </div>
            <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm">
              <span className="font-bold text-slate-900">{data.totals.netProfit >= 0 ? t('reports.netProfit', 'Net Profit') : t('reports.netLoss', 'Net Loss')}</span>
              <span className={`font-mono font-bold ${data.totals.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {data.totals.netProfit >= 0 ? '+' : ''}{fmt(data.totals.netProfit)}
              </span>
            </div>
          </div>
        </>
      )}

      {ledgerAccount && (
        <LedgerModal
          accountId={ledgerAccount.id}
          accountName={ledgerAccount.name}
          onClose={() => setLedgerAccount(null)}
        />
      )}
    </div>
  )
}