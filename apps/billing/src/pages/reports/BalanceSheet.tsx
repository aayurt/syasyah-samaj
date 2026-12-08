import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import LedgerModal from '../../components/LedgerModal'
import { api, fmt } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { exportReportPdf, type ReportPdfOptions } from '../../lib/pdf'
import { exportReportExcel } from '../../lib/reportExcel'
import ExportFormatBar from '../../components/ExportFormatBar'
import { useCalendar } from '../../lib/calendar'
import { todayAD } from '../../lib/nepaliDate'
import { useTenant, useTenantQuery } from '../../lib/tenant'
import { ReportSkeleton } from '../../components/Skeleton'
import DataStatus from '../../components/DataStatus'
import { useT } from '../../lib/i18n'
import NepaliDateInput from '../../components/NepaliDateInput'
import ReportFilterBar from '../../components/ReportFilterBar'
import { ReportBreakdownBar, ReportMetricGauge } from '../../components/ReportCharts'

interface BsRow {
  account: { id: number | null; code?: string; name: string }
  balance: number
}

interface BsResponse {
  assets: BsRow[]
  liabilities: BsRow[]
  equity: BsRow[]
  totals: { assets: number; liabilities: number; equity: number; liabilitiesEquity: number }
  balanced: boolean
}

export default function BalanceSheet() {
  const navigate = useNavigate()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const { formatDate } = useCalendar()
  const [data, setData] = useState<BsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [ledgerAccount, setLedgerAccount] = useState<{ id: string; name: string } | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['assets', 'liabilities', 'equity']))

  const load = useCallback(async () => {
    try {
      const q: any = { ...tenantQuery }
      if (from) q.from = from
      if (to) q.to = to
      const res = await api<BsResponse>('/journal-entries/balance-sheet', { query: q })
      setData(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('reports.failedBalanceSheet', 'Failed to load balance sheet'))
    } finally { setLoading(false) }
  }, [from, to, tenantId, t])

  useEffect(() => { load() }, [load])

  const toggle = (section: string) => setExpanded((prev) => {
    const next = new Set(prev)
    if (next.has(section)) next.delete(section)
    else next.add(section)
    return next
  })

  const csv = () => {
    if (!data) return
    downloadCsv('balance-sheet.csv', [t('reports.section', 'Section'), t('common.account', 'Account'), t('reports.balance', 'Balance')], [
      ...data.assets.map((r) => [t('reports.assets', 'Assets'), r.account.name, r.balance]),
      ...data.liabilities.map((r) => [t('reports.liabilities', 'Liabilities'), r.account.name, r.balance]),
      ...data.equity.map((r) => [t('reports.equity', 'Equity'), r.account.name, r.balance]),
      ['', t('reports.totalAssets', 'Total Assets'), data.totals.assets],
      ['', t('reports.totalLiabilities', 'Total Liabilities'), data.totals.liabilities],
      ['', t('reports.totalEquity', 'Total Equity'), data.totals.equity],
      ['', t('reports.liabilitiesEquity', 'Liabilities + Equity'), data.totals.liabilitiesEquity],
    ])
  }

  /** One options object feeds both exporters, so PDF and Excel can never drift. */
  const reportOpts = (): ReportPdfOptions | null => {
    if (!data) return null
    return {
      filename: 'balance-sheet.pdf',
      title: t('reports.balanceSheet', 'Balance Sheet'),
      subtitle: data.balanced ? t('reports.balanced', 'Balanced') : t('reports.outOfBalanceVerify', 'Out of balance — verify your postings'),
      meta: [[t('reports.asOfShort', 'As of'), to || t('reports.latest', 'Latest')], [t('reports.generated', 'Generated'), new Date().toLocaleString()]],
      tables: [
        {
          title: `${t('reports.assets', 'Assets')} (${fmt(data.totals.assets)})`,
          columns: [t('common.account', 'Account'), t('reports.balance', 'Balance')],
          rows: data.assets.map((r) => [r.account.name, r.balance]),
        },
        {
          title: `${t('reports.liabilities', 'Liabilities')} (${fmt(data.totals.liabilities)})`,
          columns: [t('common.account', 'Account'), t('reports.balance', 'Balance')],
          rows: data.liabilities.map((r) => [r.account.name, r.balance]),
        },
        {
          title: `${t('reports.equity', 'Equity')} (${fmt(data.totals.equity)})`,
          columns: [t('common.account', 'Account'), t('reports.balance', 'Balance')],
          rows: data.equity.map((r) => [r.account.name, r.balance]),
        },
      ],
      foot: [
        { label: t('reports.totalAssets', 'Total Assets'), value: data.totals.assets },
        { label: t('reports.totalLiabilitiesEquity', 'Total Liabilities + Equity'), value: data.totals.liabilitiesEquity },
      ],
      // Code ↔ name listing so the workbook carries its own references.
      refs: [...data.assets, ...data.liabilities, ...data.equity]
        .filter((r) => r.account.code)
        .map((r) => ({
          code: r.account.code as string,
          name: r.account.name,
          kind: 'account',
        })),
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

  const Section = ({ title, rows, total, sectionKey, onAccountClick }: { title: string; rows: BsRow[]; total: number; sectionKey: string; onAccountClick?: (id: string, name: string) => void }) => (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button onClick={() => toggle(sectionKey)} className="flex w-full items-center justify-between px-4 py-3 text-left">
        <div className="flex items-center gap-2">
          <svg className={`h-4 w-4 text-slate-400 transition-transform ${expanded.has(sectionKey) ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
          <span className="text-sm font-semibold text-slate-800">{title}</span>
        </div>
        <span className="font-mono text-sm font-semibold text-slate-800">{fmt(total)}</span>
      </button>
      {expanded.has(sectionKey) && rows.length > 0 && (
        <table className="w-full border-t border-slate-100 text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2">{t('common.account', 'Account')}</th>
              <th className="px-4 py-2 text-right">{t('reports.balance', 'Balance')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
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
                <td className="px-4 py-2 text-right font-mono text-slate-800">{fmt(r.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.balanceSheet', 'Balance Sheet')}</h1>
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

      <ReportFilterBar
        from={from}
        to={to}
        onFromChange={setFrom}
        onToChange={setTo}
        className="mt-4"
      />

      {error && <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && !data ? <ReportSkeleton sections={3} /> : data && (
        <>
          {/* Balance check banner */}
          <div className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${data.balanced ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700'}`}>
            {data.balanced ? t('reports.balancedBanner', '✓ Assets = Liabilities + Equity — balance sheet is balanced.') : `${t('reports.outOfBalanceAssets', '✗ Out of balance — Assets')} ${fmt(data.totals.assets)} ${t('reports.vsLiabilitiesEquity', 'vs Liabilities+Equity')} ${fmt(data.totals.liabilitiesEquity)}.`}
          </div>

          {/* Visual Balance Sheet Capital Structure Chart */}
          {(Math.abs(data.totals.assets) > 0 || Math.abs(data.totals.liabilities) > 0 || Math.abs(data.totals.equity) > 0) && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <ReportBreakdownBar
                  title={t('reports.capitalStructure', 'Balance Sheet Structure & Solvency')}
                  totalLabel={t('reports.totalClaims', 'Total Liabilities & Equity')}
                  segments={[
                    // Assets are the mirror of the claims side, so including them here would
                    // double the total: liabilities + equity alone are the capital structure.
                    { label: t('reports.liabilities', 'Liabilities'), value: data.totals.liabilities, color: 'bg-rose-400' },
                    { label: t('reports.equity', 'Equity'), value: data.totals.equity, color: 'bg-purple-500' },
                  ]}
                />
              </div>
              <div>
                <ReportMetricGauge
                  label={t('reports.equityRatio', 'Equity Ratio')}
                  value={data.totals.equity}
                  percentage={data.totals.assets > 0 ? (data.totals.equity / data.totals.assets) * 100 : undefined}
                  statusColor="text-purple-700"
                  barColor="bg-purple-500"
                  description={`${t('reports.equityOfAssets', 'Equity capitalization proportion of total assets')}`}
                />
              </div>
            </div>
          )}

          {/* KPI summary */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.totalAssets', 'Total Assets')}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-emerald-700">{fmt(data.totals.assets)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.totalLiabilities', 'Total Liabilities')}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-red-600">{fmt(data.totals.liabilities)}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t('reports.totalEquity', 'Total Equity')}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-700">{fmt(data.totals.equity)}</div>
            </div>
          </div>

          {/* Sections */}
          <div className="mt-4 space-y-3">
            <Section title={t('reports.assets', 'Assets')} rows={data.assets} total={data.totals.assets} sectionKey="assets" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
            <Section title={t('reports.liabilities', 'Liabilities')} rows={data.liabilities} total={data.totals.liabilities} sectionKey="liabilities" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
            <Section title={t('reports.equity', 'Equity')} rows={data.equity} total={data.totals.equity} sectionKey="equity" onAccountClick={(id, name) => setLedgerAccount({ id, name })} />
          </div>

          {/* Grand totals */}
          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex justify-between text-sm">
              <span className="font-semibold text-slate-700">{t('reports.totalAssets', 'Total Assets')}</span>
              <span className="font-mono font-semibold text-emerald-700">{fmt(data.totals.assets)}</span>
            </div>
            <div className="mt-1 flex justify-between text-sm">
              <span className="font-semibold text-slate-700">{t('reports.totalLiabilitiesEquity', 'Total Liabilities + Equity')}</span>
              <span className="font-mono font-semibold text-amber-700">{fmt(data.totals.liabilitiesEquity)}</span>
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
