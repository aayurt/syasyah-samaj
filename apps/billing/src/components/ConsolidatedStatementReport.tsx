import { useMemo, useState } from 'react'
import { ArrowLeft, Download, FileText, Printer } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { exportReportPdf } from '../lib/pdf'
import { useTenant } from '../lib/tenant'
import { useFiscalYear } from '../lib/fiscalYear'
import { useT } from '../lib/i18n'
import { useConsolidatedStatement } from '../hooks/useConsolidatedStatement'
import type {
  ConsolidatedBalanceSheetResponse,
  ConsolidatedProfitLossResponse,
  ConsolidatedStatementRow,
  ConsolidatedStatementSectionBlock,
} from '../lib/types'
import DataStatus from './DataStatus'
import IntegrityWarningsPanel from './IntegrityWarningsPanel'
import ReportFilterBar from './ReportFilterBar'
import { ReportSkeleton } from './Skeleton'

type StatementKind = 'balance-sheet' | 'profit-loss'

interface Props {
  kind: StatementKind
}

const SECTION_LABEL_FALLBACK: Record<string, string> = {
  current_asset: 'Current Assets',
  non_current_asset: 'Non-current Assets',
  contra_asset: 'Less: Contra Assets',
  current_liability: 'Current Liabilities',
  non_current_liability: 'Non-current Liabilities',
  equity_capital: 'Capital',
  equity_retained_earnings: 'Retained Earnings',
  equity_accumulated_fund: 'Accumulated Fund',
  equity_other: 'Other Equity',
  income: 'Income',
  contra_income: 'Less: Contra Income',
  cost_of_sales: 'Cost of Sales',
  contra_cost_of_sales: 'Less: Contra Cost of Sales',
  operating_expense: 'Operating Expenses',
  other_income: 'Other Income',
  other_expense: 'Other Expenses',
}

function accountLabel(row: ConsolidatedStatementRow): string {
  const a = row.account
  if (!a) return 'Unclassified'
  const raw =
    typeof a.name === 'string' ? a.name : a.name ? JSON.stringify(a.name) : 'Unnamed account'
  return [a.code, raw].filter(Boolean).join(' · ')
}

function tenantLabel(t: { name: string | Record<string, unknown>; code?: string | null }) {
  const raw = typeof t.name === 'string' ? t.name : JSON.stringify(t.name)
  return [t.code, raw].filter(Boolean).join(' · ')
}

export default function ConsolidatedStatementReport({ kind }: Props) {
  const navigate = useNavigate()
  const t = useT()
  const { tenantId, isCentral, tenants } = useTenant()
  const { selectedYear } = useFiscalYear()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [branch, setBranch] = useState('')
  const [allowMixedModel, setAllowMixedModel] = useState(false)

  const isBS = kind === 'balance-sheet'
  const endpoint = isBS
    ? '/journal-entries/consolidated-balance-sheet'
    : '/journal-entries/consolidated-profit-loss'

  const { data, loading, error, reload } = useConsolidatedStatement<
    ConsolidatedBalanceSheetResponse | ConsolidatedProfitLossResponse
  >(endpoint, {
    fiscalYear: selectedYear?.id ?? null,
    from,
    to,
    branch: branch ? Number(branch) : null,
    allowMixedModel,
    tenant: tenantId,
    // A balance sheet needs a period; wait for the fiscal-year context instead
    // of firing a request that the API rejects with MISSING_AS_OF_DATE.
    enabled: !isBS || Boolean(selectedYear?.id) || Boolean(to),
  })

  const branches = useMemo(
    () =>
      (tenants ?? []).filter(
        (x: any) =>
          x.type === 'illaka' && (!tenantId || String(x.parentId) === String(tenantId)),
      ),
    [tenants, tenantId],
  )

  const sectionBlocks: ConsolidatedStatementSectionBlock[] = data
    ? Object.values(data.sections)
    : []

  const title = isBS
    ? t('reports.consolidatedBalanceSheet', 'Consolidated Balance Sheet')
    : t('reports.consolidatedProfitLoss', 'Consolidated Profit & Loss')

  const csv = () => {
    if (!data) return
    const rows: Array<Array<string | number>> = []
    rows.push(['Scope', '', data.scope.tenants.map((x) => tenantLabel(x)).join('; '), ''])
    rows.push(['Model', '', data.scope.model, ''])
    rows.push([
      'Period',
      '',
      isBS
        ? `As of ${data.period.asOf ?? data.period.to ?? ''}`
        : `${data.period.from ?? ''} → ${data.period.to ?? ''}`,
      '',
    ])
    rows.push(['', '', '', ''])
    for (const block of sectionBlocks) {
      const sectionLabel = t(
        `reports.section.${block.section}`,
        SECTION_LABEL_FALLBACK[block.section] ?? block.section,
      )
      for (const row of block.rows) {
        rows.push([sectionLabel, row.account?.code ?? '', accountLabel(row), row.amount])
      }
      rows.push([sectionLabel, '', 'Section total', block.total])
    }
    rows.push(['', '', '', ''])
    for (const [label, value] of totalsForCsv()) rows.push(['', '', label, value])
    downloadCsv(isBS ? 'consolidated-balance-sheet.csv' : 'consolidated-profit-loss.csv', ['Section', 'Code', 'Account', 'Amount'], rows)
  }

  const totalsForCsv = (): Array<[string, number]> => {
    if (!data) return []
    if (isBS) {
      const totals = (data as ConsolidatedBalanceSheetResponse).totals
      return [
        ['Net assets', totals.assets],
        ['Liabilities', totals.liabilities],
        ['Equity (book)', totals.equity],
        ['Current-year result', totals.currentYearResult],
        ['Total equity', totals.totalEquity],
        ['Liabilities + equity', totals.liabilitiesAndEquity],
      ]
    }
    const totals = (data as ConsolidatedProfitLossResponse).totals
    return [
      ['Net income', totals.netIncome],
      ['Net cost of sales', totals.netCostOfSales],
      ['Gross profit', totals.grossProfit],
      ['Operating result', totals.operatingResult],
      ['Net profit', totals.netProfit],
    ]
  }

  const pdf = () => {
    if (!data) return
    const tables = sectionBlocks
      .filter((b) => b.rows.length > 0)
      .map((block) => ({
        title: `${t(`reports.section.${block.section}`, SECTION_LABEL_FALLBACK[block.section] ?? block.section)} (${fmt(block.total)})`,
        columns: ['Account', 'Amount'],
        rows: block.rows.map((r) => [accountLabel(r), r.amount] as Array<string | number>),
      }))
    exportReportPdf({
      filename: isBS ? 'consolidated-balance-sheet.pdf' : 'consolidated-profit-loss.pdf',
      title,
      subtitle: `Scope: ${data.scope.tenants.map((x) => tenantLabel(x)).join(', ')}`,
      meta: [
        ['Model', data.scope.model],
        [
          'Period',
          isBS
            ? `As of ${data.period.asOf ?? data.period.to ?? ''}`
            : `${data.period.from ?? ''} → ${data.period.to ?? ''}`,
        ],
        ['Generated', new Date().toLocaleString()],
      ],
      tables,
      foot: totalsForCsv().map(([label, value]) => ({ label, value })),
    })
  }

  if (!isCentral) {
    return (
      <div className="w-full">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="font-semibold">{t('reports.centralOnlyTitle', 'Central-only report')}</p>
          <p className="mt-1">
            {t(
              'reports.centralOnlyBody',
              t('reports.centralOnlyNote', 'Consolidated statements are available to central users only. Switch to the parent company to view them.'),
            )}
          </p>
          <button
            onClick={() => navigate('/reports')}
            className="mt-3 rounded border border-amber-300 bg-white px-3 py-1.5 text-sm text-amber-800 hover:bg-amber-100"
          >
            {t('reports.backToReports', 'Back to reports')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/reports')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
            {data && (
              <p className="mt-0.5 text-xs text-slate-500">
                {data.scope.tenants.map((x) => tenantLabel(x)).join(', ')}
                <span className="mx-1.5">·</span>
                {isBS
                  ? `As of ${data.period.asOf ?? data.period.to ?? ''}`
                  : `${data.period.from ?? ''} → ${data.period.to ?? ''}`}
              </p>
            )}
          </div>
        </div>
        <div className="print:hidden flex items-center gap-2">
          <button
            onClick={csv}
            disabled={loading || !data}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> {t('common.csv', 'CSV')}
          </button>
          <button
            onClick={pdf}
            disabled={loading || !data}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <FileText size={14} /> {t('common.pdf', 'PDF')}
          </button>
          <button
            onClick={() => window.print()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer size={14} /> {t('common.print', 'Print')}
          </button>
        </div>
      </div>

      <div className="mt-2">
        <DataStatus />
      </div>

      <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
        <ReportFilterBar
          from={from}
          to={to}
          onFromChange={setFrom}
          onToChange={setTo}
          asOfOnly={isBS}
          extraControls={
            <>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>{t('reports.branch', 'Branch')}</span>
                <select
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                >
                  <option value="">{t('reports.allBranches', 'All branches')}</option>
                  {branches.map((b: any) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={allowMixedModel}
                  onChange={(e) => setAllowMixedModel(e.target.checked)}
                />
                <span>{t('reports.allowMixedModel', 'Allow mixed commercial / non-profit')}</span>
              </label>
            </>
          }
        />
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">{t('reports.consolidatedBuildFailed', 'Could not build the consolidated statement')}</p>
          <p className="mt-1">{error}</p>
          <button
            onClick={() => reload()}
            className="mt-2 rounded border border-amber-300 bg-white px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-100"
          >
            {t('common.retry', 'Retry')}
          </button>
        </div>
      )}

      {loading && !data && <div className="mt-3"><ReportSkeleton /></div>}

      {data && (
        <div className="mt-3 space-y-4">
          {isBS ? <BalanceSheetTotals data={data as ConsolidatedBalanceSheetResponse} /> : <ProfitLossTotals data={data as ConsolidatedProfitLossResponse} />}

          {sectionBlocks.map((block) => (
            <SectionTable key={block.section} block={block} />
          ))}

          {data.unclassified.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50">
              <div className="border-b border-amber-200 px-4 py-2.5 text-sm font-semibold text-amber-900">
                Unclassified accounts ({data.unclassified.length})
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {data.unclassified.map((row) => (
                    <tr key={row.key} className="border-b border-amber-100 last:border-0">
                      <td className="px-4 py-2 text-amber-900">{accountLabel(row)}</td>
                      <td className="px-4 py-2 text-right font-mono text-amber-900">
                        {fmt(row.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-4 py-2 text-xs text-amber-800">
                {t(
                  'reports.unclassifiedHint',
                  'These accounts have no statement section or active mapping; exclude or classify them before relying on the statement.',
                )}
              </p>
            </div>
          )}

          {data.exceptions.length > 0 && (
            <details className="rounded-lg border border-slate-200 bg-white">
              <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">
                Consolidation exceptions ({data.exceptions.length})
              </summary>
              <div className="border-t border-slate-100">
                {data.exceptions.map((ex, i) => (
                  <div key={i} className="border-b border-slate-50 px-4 py-2 text-xs last:border-0">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                      {ex.type}
                    </span>
                    <span className="text-slate-700">{ex.message}</span>
                    {ex.account && (
                      <span className="ml-2 text-slate-500">
                        {ex.account.code ? `${ex.account.code} · ` : ''}
                        {typeof ex.account.name === 'string' ? ex.account.name : ''}
                      </span>
                    )}
                    {typeof ex.amount === 'number' && ex.amount !== 0 && (
                      <span className="ml-2 font-mono text-slate-500">{fmt(ex.amount)}</span>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          <IntegrityWarningsPanel warnings={data.integrityWarnings} reconciled={data.reconciled} />

          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">{t('reports.disclosures', 'Disclosures')}</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li>{data.disclosures.modelBasisNote}</li>
              <li>{data.disclosures.interBranchElimination.note}</li>
              {data.disclosures.mixedModel.note && <li>{data.disclosures.mixedModel.note}</li>}
              {isBS && (
                <li>
                  Current-year result covers {(data as ConsolidatedBalanceSheetResponse).resultBasis.basis === 'fiscal-year-to-date' ? 'the fiscal year start' : 'all posted entries'} through{' '}
                  {(data as ConsolidatedBalanceSheetResponse).resultBasis.asOf ?? ''} (not just the selected P&L window).
                </li>
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

function Metric({ label, value, tone = 'default' }: { label: string; value: number; tone?: 'default' | 'strong' | 'positive' | 'negative' }) {
  const toneClass =
    tone === 'strong'
      ? 'border-slate-300 bg-slate-50 text-slate-900'
      : tone === 'positive'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : tone === 'negative'
          ? 'border-rose-200 bg-rose-50 text-rose-800'
          : 'border-slate-200 bg-white text-slate-800'
  return (
    <div className={`rounded-lg border px-3 py-2 ${toneClass}`}>
      <div className="text-[11px] uppercase tracking-wide opacity-70">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold">{fmt(value)}</div>
    </div>
  )
}

function BalanceSheetTotals({ data }: { data: ConsolidatedBalanceSheetResponse }) {
  const t = useT()
  const totals = data.totals
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Metric label={t('reports.assetsNet', 'Assets (net)')} value={totals.assets} />
      <Metric label={t('reports.liabilities', 'Liabilities')} value={totals.liabilities} />
      <Metric label={t('reports.equityBook', 'Equity (book)')} value={totals.equity} />
      <Metric label={t('reports.currentYearResult', 'Current-year result')} value={totals.currentYearResult} />
      <Metric label={t('reports.consolidatedTotalEquity', 'Total equity')} value={totals.totalEquity} tone="strong" />
      <Metric
        label={
          data.balanced
            ? t('reports.liabEquityBalanced', 'Liabilities + equity ✓')
            : t('reports.liabEquityUnbalanced', 'Liabilities + equity (unbalanced)')
        }
        value={totals.liabilitiesAndEquity}
        tone={data.balanced ? 'positive' : 'negative'}
      />
    </div>
  )
}

function ProfitLossTotals({ data }: { data: ConsolidatedProfitLossResponse }) {
  const t = useT()
  const totals = data.totals
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      <Metric label={t('reports.netIncome', 'Net income')} value={totals.netIncome} />
      <Metric label={t('reports.netCostOfSales', 'Net cost of sales')} value={totals.netCostOfSales} />
      <Metric label={t('reports.consolidatedGrossProfit', 'Gross profit')} value={totals.grossProfit} />
      <Metric label={t('reports.operatingResult', 'Operating result')} value={totals.operatingResult} />
      <Metric label={t('reports.consolidatedNetProfit', 'Net profit')} value={totals.netProfit} tone="strong" />
    </div>
  )
}

function SectionTable({ block }: { block: ConsolidatedStatementSectionBlock }) {
  const t = useT()
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-slate-800">
            {t(`reports.section.${block.section}`, SECTION_LABEL_FALLBACK[block.section] ?? block.section)}
          </span>
          {block.isContra && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700">
              {t('reports.contra', 'contra')}
            </span>
          )}
        </div>
        <span className="font-mono text-sm font-semibold text-slate-800">{fmt(block.total)}</span>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {block.rows.map((row) => (
            <tr key={row.key} className="border-b border-slate-50 last:border-0">
              <td className="px-4 py-2 text-slate-700">
                {accountLabel(row)}
                {row.mapped && (
                  <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                    {t('reports.mapped', 'mapped')}
                  </span>
                )}
                {row.requiresReview && (
                  <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                    {t('reports.review', 'review')}
                  </span>
                )}
              </td>
              <td className="px-4 py-2 text-right font-mono text-slate-800">{fmt(row.amount)}</td>
            </tr>
          ))}
          {block.rows.length === 0 && (
            <tr>
              <td className="px-4 py-2 text-xs italic text-slate-400">{t('reports.noAccounts', 'No accounts')}</td>
              <td className="px-4 py-2 text-right font-mono text-slate-400">{fmt(0)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
