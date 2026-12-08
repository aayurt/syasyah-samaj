import { useCallback, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { fmt } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { exportReportPdf, type ReportPdfOptions } from '../../lib/pdf'
import { exportReportExcel } from '../../lib/reportExcel'
import ExportFormatBar from '../../components/ExportFormatBar'
import { useCalendar } from '../../lib/calendar'
import { useTenant } from '../../lib/tenant'
import { useFiscalYear } from '../../lib/fiscalYear'
import { useT } from '../../lib/i18n'
import { ReportSkeleton } from '../../components/Skeleton'
import DataStatus from '../../components/DataStatus'
import ReportFilterBar from '../../components/ReportFilterBar'
import IntegrityWarningsPanel from '../../components/IntegrityWarningsPanel'
import ConsolidatedTrialBalanceTable from '../../components/ConsolidatedTrialBalanceTable'
import ConsolidatedBranchComparison from '../../components/ConsolidatedBranchComparison'
import LedgerModal from '../../components/LedgerModal'
import { useConsolidatedTrialBalance } from '../../hooks/useConsolidatedTrialBalance'

export default function ConsolidatedTrialBalance() {
  const navigate = useNavigate()
  const t = useT()
  const { tenantId, isCentral, tenants } = useTenant()
  const { selectedYear } = useFiscalYear()
  const { formatDate } = useCalendar()

  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [branch, setBranch] = useState<string>('')
  const [includeUnmapped, setIncludeUnmapped] = useState(true)
  const [viewMode, setViewMode] = useState<'consolidated' | 'comparison'>('consolidated')
  const [ledgerAccount, setLedgerAccount] = useState<{ id: string; name: string; tenant?: string } | null>(null)

  const { data, loading, error, reload } = useConsolidatedTrialBalance({
    fiscalYear: selectedYear?.id ?? null,
    from,
    to,
    tenant: tenantId,
    branch: branch || null,
    includeUnmapped,
    compare: viewMode === 'comparison' ? 'branches' : null,
  })

  const handleFilterChange = useCallback((f: string, t2: string) => {
    setFrom(f)
    setTo(t2)
  }, [])

  const exportCsv = () => {
    if (!data) return
    // downloadCsv prepends the header row itself.
    const rows: (string | number)[][] = []
    data.consolidated.mapped.forEach((r) => {
      rows.push([t('reports.mapped', 'Mapped'), r.templateAccount.name ?? String(r.templateAccount.id), r.templateAccount.code ?? '', r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit])
      r.sourceAccounts.forEach((s) => {
        rows.push(['  ' + t('reports.source', 'Source'), s.name ?? String(s.id), s.code ?? '', s.openingDebit ?? 0, s.openingCredit ?? 0, s.periodDebit ?? 0, s.periodCredit ?? 0, s.closingDebit ?? 0, s.closingCredit ?? 0])
      })
    })
    if (includeUnmapped) {
      data.consolidated.unmapped.forEach((r) => {
        rows.push([t('reports.unmapped', 'Unmapped'), r.account.name ?? String(r.account.id), r.account.code ?? '', r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit])
      })
    }
    data.consolidated.exceptions.forEach((r) => {
      rows.push([`${t('reports.exception', 'Exception')} (${r.type})`, r.account.name ?? String(r.account.id), r.account.code ?? '', r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit])
    })
    rows.push([t('reports.totalAll', 'Total (all)'), t('reports.grandTotal', 'Grand total'), '', data.consolidated.totals.all.openingDebit, data.consolidated.totals.all.openingCredit, data.consolidated.totals.all.periodDebit, data.consolidated.totals.all.periodCredit, data.consolidated.totals.all.closingDebit, data.consolidated.totals.all.closingCredit])
    if (data.integrityWarnings.length) {
      rows.push([])
      rows.push([t('reports.integrityWarnings', 'Integrity warnings')])
      data.integrityWarnings.forEach((w) => rows.push([w]))
    }
    rows.push([])
    rows.push([t('reports.metadata', 'Metadata')])
    rows.push([t('reports.parentTenant', 'Parent tenant'), String(data.metadata.parentTenant)])
    rows.push([t('reports.selectedTenants', 'Selected tenants'), data.metadata.selectedTenants.join(', ')])
    rows.push([t('reports.branchScope', 'Branch scope'), branch || t('reports.allBranches', 'All branches')])
    rows.push([t('reports.fiscalYear', 'Fiscal year'), String(data.metadata.fiscalYear ?? '')])
    rows.push([t('reports.from', 'From'), data.metadata.from ?? ''])
    rows.push([t('reports.to', 'To'), data.metadata.to ?? ''])
    rows.push([t('reports.balanced', 'Balanced'), data.consolidated.balanced ? t('reports.yes', 'yes') : t('reports.no', 'no')])
    rows.push([t('reports.reconciled', 'Reconciled'), data.reconciled ? t('reports.yes', 'yes') : t('reports.no', 'no')])
    rows.push([t('reports.generatedAt', 'Generated at'), data.metadata.generatedAt])
    downloadCsv('consolidated-trial-balance.csv', [t('reports.section', 'Section'), t('common.account', 'Account'), t('reports.code', 'Code'), t('reports.openingDr', 'Opening Dr'), t('reports.openingCr', 'Opening Cr'), t('reports.periodDr', 'Period Dr'), t('reports.periodCr', 'Period Cr'), t('reports.closingDr', 'Closing Dr'), t('reports.closingCr', 'Closing Cr')], rows)
  }

  /** One options object feeds both exporters, so PDF and Excel cannot drift. */
  const reportOpts = (): ReportPdfOptions | null => {
    if (!data) return null
    const tables: { title?: string; columns: string[]; rows: (string | number)[][]; totals?: (string | number)[] }[] = []
    tables.push({
      title: t('reports.mappedAccounts', 'Mapped accounts'),
      columns: [t('common.account', 'Account'), t('reports.openingDr', 'Opening Dr'), t('reports.openingCr', 'Opening Cr'), t('reports.periodDr', 'Period Dr'), t('reports.periodCr', 'Period Cr'), t('reports.closingDr', 'Closing Dr'), t('reports.closingCr', 'Closing Cr')],
      rows: data.consolidated.mapped.flatMap((r) => [
        [r.templateAccount.name ?? r.templateAccount.id, r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit],
        ...r.sourceAccounts.map((s) => [
          `  ↳ ${s.code ? `${s.code} · ` : ''}${s.name ?? s.id}${s.tenant != null ? ` (tenant ${typeof s.tenant === 'object' ? s.tenant.id : s.tenant})` : ''}`,
          s.openingDebit ?? 0, s.openingCredit ?? 0, s.periodDebit ?? 0, s.periodCredit ?? 0, s.closingDebit ?? 0, s.closingCredit ?? 0,
        ]),
      ]),
      totals: [t('reports.mappedSubtotal', 'Mapped subtotal'), data.consolidated.totals.mapped.openingDebit, data.consolidated.totals.mapped.openingCredit, data.consolidated.totals.mapped.periodDebit, data.consolidated.totals.mapped.periodCredit, data.consolidated.totals.mapped.closingDebit, data.consolidated.totals.mapped.closingCredit],
    })
    if (includeUnmapped && data.consolidated.unmapped.length) {
      tables.push({
        title: t('reports.unmappedAccounts', 'Unmapped accounts'),
        columns: [t('common.account', 'Account'), t('reports.openingDr', 'Opening Dr'), t('reports.openingCr', 'Opening Cr'), t('reports.periodDr', 'Period Dr'), t('reports.periodCr', 'Period Cr'), t('reports.closingDr', 'Closing Dr'), t('reports.closingCr', 'Closing Cr')],
        rows: data.consolidated.unmapped.map((r) => [r.account.name ?? r.account.id, r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit]),
        totals: [t('reports.unmappedSubtotal', 'Unmapped subtotal'), data.consolidated.totals.unmapped.openingDebit, data.consolidated.totals.unmapped.openingCredit, data.consolidated.totals.unmapped.periodDebit, data.consolidated.totals.unmapped.periodCredit, data.consolidated.totals.unmapped.closingDebit, data.consolidated.totals.unmapped.closingCredit],
      })
    }
    if (data.consolidated.exceptions.length) {
      tables.push({
        title: t('reports.mappingExceptions', 'Mapping exceptions'),
        columns: [t('common.account', 'Account'), t('reports.openingDr', 'Opening Dr'), t('reports.openingCr', 'Opening Cr'), t('reports.periodDr', 'Period Dr'), t('reports.periodCr', 'Period Cr'), t('reports.closingDr', 'Closing Dr'), t('reports.closingCr', 'Closing Cr')],
        rows: data.consolidated.exceptions.map((r) => [r.account.name ?? r.account.id, r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit]),
        totals: [t('reports.exceptionsSubtotal', 'Exceptions subtotal'), data.consolidated.totals.exceptions.openingDebit, data.consolidated.totals.exceptions.openingCredit, data.consolidated.totals.exceptions.periodDebit, data.consolidated.totals.exceptions.periodCredit, data.consolidated.totals.exceptions.closingDebit, data.consolidated.totals.exceptions.closingCredit],
      })
    }
    if (data.integrityWarnings.length) {
      tables.push({
        title: t('reports.integrityWarnings', 'Integrity warnings'),
        columns: [t('reports.warning', 'Warning')],
        rows: data.integrityWarnings.map((w) => [w]),
      })
    }
    return {
      filename: 'consolidated-trial-balance.pdf',
      title: t('reports.consolidatedTrialBalance', 'Consolidated Trial Balance'),
      subtitle: data.consolidated.balanced ? t('reports.debitsCreditsInBalance', 'Debits and credits are in balance') : t('reports.outOfBalanceVerify', 'Out of balance — verify your postings'),
      meta: [
        [t('reports.parentTenant', 'Parent tenant'), String(data.metadata.parentTenant)],
        [t('reports.selectedTenants', 'Selected tenants'), data.metadata.selectedTenants.join(', ')],
        [t('reports.branchScope', 'Branch scope'), branch || t('reports.allBranches', 'All branches')],
        [t('reports.fiscalYear', 'Fiscal year'), String(data.metadata.fiscalYear ?? '')],
        [t('reports.from', 'From'), data.metadata.from ?? ''],
        [t('reports.to', 'To'), data.metadata.to ?? ''],
        [t('reports.balanced', 'Balanced'), data.consolidated.balanced ? t('reports.yes', 'yes') : t('reports.no', 'no')],
        [t('reports.reconciled', 'Reconciled'), data.reconciled ? t('reports.yes', 'yes') : t('reports.no', 'no')],
        [t('reports.generated', 'Generated'), new Date().toLocaleString()],
      ],
      tables,
      foot: [
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.openingDr', 'Opening Dr')}`, value: data.consolidated.totals.all.openingDebit },
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.openingCr', 'Opening Cr')}`, value: data.consolidated.totals.all.openingCredit },
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.periodDr', 'Period Dr')}`, value: data.consolidated.totals.all.periodDebit },
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.periodCr', 'Period Cr')}`, value: data.consolidated.totals.all.periodCredit },
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.closingDr', 'Closing Dr')}`, value: data.consolidated.totals.all.closingDebit },
        { label: `${t('reports.grandTotal', 'Grand total')} — ${t('reports.closingCr', 'Closing Cr')}`, value: data.consolidated.totals.all.closingCredit },
      ],
      refs: [
        // Mapped rows carry the template account plus the source accounts that
        // fed it; unmapped/exceptions carry a single account ref.
        ...data.consolidated.mapped.flatMap((r) => [
          r.templateAccount,
          ...r.sourceAccounts,
        ]),
        ...data.consolidated.unmapped.map((r) => r.account),
        ...data.consolidated.exceptions.map((r) => r.account),
      ]
        .filter((a) => a.code)
        .map((a) => ({
          code: a.code as string,
          name: a.name ?? String(a.id),
          kind: 'account',
        })),
    }
  }

  const exportPdf = () => {
    const o = reportOpts()
    if (o) exportReportPdf(o)
  }
  const exportExcel = async () => {
    const o = reportOpts()
    if (o) await exportReportExcel(o)
  }

  if (!isCentral) {
    return (
      <div className="grid h-full place-items-center text-sm text-slate-500">
        {t('reports.consolidatedCentralOnly', 'Consolidated trial balance is available to central users only.')}
      </div>
    )
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-semibold text-slate-900">{t('reports.consolidatedTrialBalance', 'Consolidated Trial Balance')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <ExportFormatBar
            onCsv={exportCsv}
            onExcel={exportExcel}
            onPdf={exportPdf}
            onPrint={() => window.print()}
            disabled={!data}
          />
          <button onClick={reload} className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
            {t('reports.reload', 'Reload')}
          </button>
        </div>
      </div>

      <div className="mt-2">
        <DataStatus />
      </div>

      <ReportFilterBar
        from={from}
        to={to}
        onFromChange={setFrom}
        onToChange={setTo}
        onFilterChange={handleFilterChange}
        className="mt-4"
        extraControls={
          <>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-slate-500">{t('reports.branchLabel', 'Branch:')}</span>
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700"
              >
                <option value="">{t('reports.allBranches', 'All branches')}</option>
                {tenants
                  .filter((t) => t.type === 'illaka')
                  .filter((t) => (tenantId ? String(t.parentId) === String(tenantId) : true))
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code ? `${t.code} · ` : ''}
                      {t.name}
                    </option>
                  ))}
              </select>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeUnmapped}
                onChange={(e) => setIncludeUnmapped(e.target.checked)}
              />
              {t('reports.includeUnmapped', 'Include unmapped')}
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-slate-500">{t('reports.viewLabel', 'View:')}</span>
              <select
                value={viewMode}
                onChange={(e) => setViewMode(e.target.value as 'consolidated' | 'comparison')}
                className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700"
              >
                <option value="consolidated">{t('reports.consolidatedView', 'Consolidated')}</option>
                <option value="comparison">{t('reports.branchComparison', 'Branch comparison')}</option>
              </select>
            </div>
          </>
        }
      />

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {loading && !data ? (
        <ReportSkeleton sections={4} />
      ) : data ? (
        <>
          <div
            className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${
              data.consolidated.balanced
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {data.consolidated.balanced
              ? t('reports.balancedInBalanceBanner', '✓ Debits and credits are in balance.')
              : `${t('reports.outOfBalanceDebits', '✗ Out of balance — debits')} ${fmt(data.consolidated.totals.all.periodDebit + data.consolidated.totals.all.openingDebit)} ${t('reports.vsCredits', 'vs credits')} ${fmt(data.consolidated.totals.all.periodCredit + data.consolidated.totals.all.openingCredit)}.`}
          </div>

          <IntegrityWarningsPanel warnings={data.integrityWarnings} reconciled={data.reconciled} />

          {viewMode === 'comparison' ? (
            <ConsolidatedBranchComparison
              rows={data.branchComparison ?? data.perTenant}
            />
          ) : (
            <ConsolidatedTrialBalanceTable
              mapped={data.consolidated.mapped}
              unmapped={data.consolidated.unmapped}
              exceptions={data.consolidated.exceptions}
              totals={data.consolidated.totals}
              includeUnmapped={includeUnmapped}
              onSourceAccountClick={(id, name, tenantId) => setLedgerAccount({ id, name, tenant: tenantId })}
            />
          )}

          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500">
            <div>{t('reports.parentTenant', 'Parent tenant')}: {data.metadata.parentTenant}</div>
            <div>{t('reports.selectedTenants', 'Selected tenants')}: {data.metadata.selectedTenants.join(', ')}</div>
            <div>{t('reports.fiscalYear', 'Fiscal year')}: {data.metadata.fiscalYear ?? '—'}</div>
            <div>
              {t('reports.period', 'Period')}: {data.metadata.from ?? '—'} → {data.metadata.to ?? '—'}
            </div>
            <div>{t('reports.generated', 'Generated')}: {formatDate(data.metadata.generatedAt)}</div>
          </div>

          {ledgerAccount && (
            <LedgerModal
              accountId={ledgerAccount.id}
              accountName={ledgerAccount.name}
              tenantId={ledgerAccount.tenant}
              fiscalYear={data.metadata.fiscalYear}
              from={data.metadata.from ?? undefined}
              to={data.metadata.to ?? undefined}
              onClose={() => setLedgerAccount(null)}
            />
          )}
        </>
      ) : null}
    </div>
  )
}