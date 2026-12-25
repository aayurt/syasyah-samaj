/**
 * Annual Financial Statement — central-office report page.
 *
 * The report's accounting content is entirely server-computed. This page is
 * responsible for three things only:
 *   1. Access gating (central user, reports:view, group context) before fetch.
 *   2. Fiscal-year / comparative selection.
 *   3. A print-ready presentation plus PDF and Excel exports of the same data.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, ShieldAlert, X } from 'lucide-react'
import {
  ANNUAL_REPORT_MAX_COMPARISONS,
  type AnnualFinancialReport,
  type AnnualReportSignatory,
} from '@shared/annualReport'
import ReportLayout from '../../components/ReportLayout'
import {
  AnnualAreaMatrixTable,
  AnnualSimpleTable,
  AnnualStatementTable,
} from '../../components/annual-report/AnnualReportTables'
import { useAnnualFinancialReport } from '../../hooks/useAnnualFinancialReport'
import { useCompanyConfiguration } from '../../lib/companyConfiguration'
import { useFiscalYear } from '../../lib/fiscalYear'
import { useT } from '../../lib/i18n'
import { exportReportExcel } from '../../lib/reportExcel'
import { exportReportPdf } from '../../lib/pdf'
import { useTenant } from '../../lib/tenant'
import {
  nextComparisonYear,
  previousFiscalYear,
  resolveAnnualReportAccess,
} from '../../lib/annualReportFormat'
import { buildAnnualReportExportOptions } from '../../lib/annualReportExport'
import type { FiscalYear } from '../../lib/types'

const REPORT_PATH = '/reports/annual-financial-statement'

function fiscalYearOptionLabel(year: Pick<FiscalYear, 'id' | 'label' | 'startDate' | 'endDate'>) {
  if (year.label) return year.label
  if (year.startDate && year.endDate) return `${year.startDate} – ${year.endDate}`
  return `FY #${year.id}`
}

function SectionCard({
  id,
  eyebrow,
  title,
  hint,
  children,
}: {
  id?: string
  eyebrow?: string
  title: string
  hint?: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      className="scroll-mt-24 rounded-xl border border-slate-200 bg-white shadow-sm print:break-inside-auto print:rounded-none print:border-slate-300 print:shadow-none"
    >
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-100 px-4 pb-3 pt-4 sm:px-5 print:px-0">
        <div>
          {eyebrow && (
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-crimson-700">
              {eyebrow}
            </p>
          )}
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        </div>
        {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
      </div>
      <div className="p-4 sm:p-5 print:p-0 print:pt-3">{children}</div>
    </section>
  )
}

function AccessNotice({
  title,
  body,
  actions,
}: {
  title: string
  body: string
  actions: ReactNode
}) {
  return (
    <div
      className="mx-auto mt-10 max-w-lg rounded-2xl border border-amber-200 bg-white p-6 shadow-sm"
      data-testid="annual-report-gate"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700">
        <ShieldAlert size={20} />
      </div>
      <h1 className="mt-4 text-lg font-semibold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
      <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
    </div>
  )
}

const buttonPrimary =
  'rounded-md bg-crimson-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-800'
const buttonSecondary =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50'

function statusLabel(
  status: 'ok' | 'warning' | 'error',
  t: ReturnType<typeof useT>,
): string {
  if (status === 'ok') return t('reports.annualStatementCheckOk', 'OK')
  if (status === 'warning') return t('reports.annualStatementCheckWarning', 'Warning')
  return t('reports.annualStatementCheckError', 'Error')
}

function statusClass(status: 'ok' | 'warning' | 'error'): string {
  if (status === 'ok') return 'bg-emerald-50 text-emerald-700 ring-emerald-200'
  if (status === 'warning') return 'bg-amber-50 text-amber-700 ring-amber-200'
  return 'bg-red-50 text-red-700 ring-red-200'
}

function Signatories({
  signatories,
  t,
}: {
  signatories: AnnualReportSignatory[]
  t: ReturnType<typeof useT>
}) {
  const cards =
    signatories.length > 0
      ? signatories
      : [
          {
            role: t('reports.annualStatementPreparedBy', 'Prepared by'),
            name: '',
            designation: '',
          },
          {
            role: t('reports.annualStatementCheckedBy', 'Checked by'),
            name: '',
            designation: '',
          },
          {
            role: t('reports.annualStatementApprovedBy', 'Approved by'),
            name: '',
            designation: '',
          },
        ]
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {cards.map((s, index) => (
        <div
          key={s.role || index}
          className="flex min-h-[110px] flex-col justify-end rounded-lg border border-dashed border-slate-300 bg-slate-50/40 px-4 pb-3 pt-6 print:break-inside-avoid"
        >
          <div className="mb-2 h-px bg-slate-300" />
          <p className="text-sm font-semibold text-slate-800">{s.name || '\u00A0'}</p>
          <p className="text-[11px] text-slate-500">{s.designation || '\u00A0'}</p>
          <p className="mt-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
            {s.role}
          </p>
        </div>
      ))}
    </div>
  )
}

function reportComparisonLabels(report: AnnualFinancialReport): string[] {
  const listed = report.fiscalYears.comparatives ?? []
  if (listed.length) return listed.map((year) => year.label)
  return report.fiscalYears.comparative ? [report.fiscalYears.comparative.label] : []
}

function Cover({
  report,
  t,
}: {
  report: AnnualFinancialReport
  t: ReturnType<typeof useT>
}) {
  const comparisonLabels = reportComparisonLabels(report)
  return (
    <section
      id="cover"
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm print:break-after-page print:rounded-none print:border-0 print:shadow-none"
      data-testid="annual-report-cover"
    >
      <div className="h-1.5 bg-gradient-to-r from-crimson-800 via-crimson-500 to-amber-400" />
      <div className="px-6 py-10 text-center sm:px-12 sm:py-14">
        <p className="text-[11px] font-semibold uppercase tracking-[0.32em] text-crimson-700">
          {t('reports.annualStatementCoverEyebrow', 'Annual Financial Statement')}
        </p>
        <h2 className="mt-3 font-serif text-2xl font-bold leading-tight text-slate-900 sm:text-4xl">
          {report.organisation.name}
        </h2>
        {report.organisation.address && (
          <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-slate-500">
            {report.organisation.address}
          </p>
        )}
        {report.organisation.pan && (
          <p className="mt-1 text-xs text-slate-500">PAN: {report.organisation.pan}</p>
        )}
        <div className="mx-auto mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-slate-50/60 px-5 py-3 text-sm">
          <span className="text-slate-500">
            {t('reports.annualStatementFiscalYear', 'Fiscal year')}
            <span className="ml-2 font-semibold text-slate-900">
              {report.fiscalYears.current.label}
            </span>
          </span>
          <span className="hidden h-4 w-px bg-slate-300 sm:block" />
          <span className="text-slate-500">
            {comparisonLabels.length > 0
              ? `${t('reports.annualStatementComparatives', 'Comparatives')}: ${comparisonLabels.join(', ')}`
              : t('reports.annualStatementNoComparative', 'Comparative not available')}
          </span>
        </div>
        <p className="mt-5 text-[11px] text-slate-400">
          {t('reports.annualStatementGenerated', 'Generated')}:{' '}
          {formatGenerated(report.generatedAt)}
        </p>
      </div>
    </section>
  )
}

function formatGenerated(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

export default function AnnualFinancialStatement() {
  const navigate = useNavigate()
  const t = useT()
  const { tenantId, isCentral, tenants, setTenantId } = useTenant()
  const { can } = useCompanyConfiguration()
  const { years, selectedYear, selectYear } = useFiscalYear()

  const viewStatus = resolveAnnualReportAccess({
    isCentral,
    canViewReports: can('reports', 'view'),
    tenantId,
    tenants: tenants.map((tenant) => ({ id: String(tenant.id), type: tenant.type })),
  })
  const canExport = can('reports', 'export')

  // Ordered comparison years, as selected by the user. The default is the
  // single previous fiscal year; further years are added explicitly.
  const [compareIds, setCompareIds] = useState<number[]>([])
  const lastCurrentRef = useRef<number | null>(null)

  useEffect(() => {
    const currentId = selectedYear?.id ?? null
    if (lastCurrentRef.current === currentId) return
    lastCurrentRef.current = currentId
    const previous = previousFiscalYear(years, currentId)
    setCompareIds(previous ? [previous.id] : [])
  }, [selectedYear?.id, years])

  const { data, loading, error, reload } = useAnnualFinancialReport({
    fiscalYear: selectedYear?.id ?? null,
    compareFiscalYears: compareIds,
    enabled: viewStatus === 'ok' && !!selectedYear,
  })

  const generatedLabel = useMemo(
    () => (data ? formatGenerated(data.generatedAt) : ''),
    [data],
  )

  const title = t('nav.annualFinancialStatement', 'Annual Financial Statement')
  const description = t(
    'reports.annualStatementDescription',
    'Balance sheet, income & expenditure and schedules with reconciliation checks.',
  )

  if (viewStatus === 'not-central' || viewStatus === 'no-permission') {
    const isPermission = viewStatus === 'no-permission'
    return (
      <AccessNotice
        title={
          isPermission
            ? t('reports.annualStatementPermissionTitle', 'Permission required')
            : t('reports.annualStatementCentralOnlyTitle', 'Central-only report')
        }
        body={
          isPermission
            ? t(
                'reports.annualStatementPermissionBody',
                'Your role does not include the reports permission. Ask a central administrator to grant it.',
              )
            : t(
                'reports.annualStatementCentralOnlyBody',
                'The Annual Financial Statement is available to central office users only.',
              )
        }
        actions={
          <button className={buttonSecondary} onClick={() => navigate('/reports')}>
            {t('reports.annualStatementBackToReports', 'Back to reports')}
          </button>
        }
      />
    )
  }

  if (viewStatus === 'illaka-context') {
    return (
      <AccessNotice
        title={t(
          'reports.annualStatementIllakaTitle',
          'This report is prepared for the central office',
        )}
        body={t(
          'reports.annualStatementIllakaBody',
          'You are viewing an illaka company right now. Switch to all companies to see the group Annual Financial Statement.',
        )}
        actions={
          <>
            <button className={buttonPrimary} onClick={() => setTenantId('')}>
              {t('reports.annualStatementSwitchToGroup', 'View group report')}
            </button>
            <button className={buttonSecondary} onClick={() => navigate('/reports')}>
              {t('reports.annualStatementBackToReports', 'Back to reports')}
            </button>
          </>
        }
      />
    )
  }

  if (!selectedYear) {
    return (
      <ReportLayout
        title={title}
        description={description}
        backTo="/reports"
        hasData={false}
        hideChromeOnPrint
      >
        <></>
      </ReportLayout>
    )
  }

  const compareOptions = years.filter((year) => year.id !== selectedYear.id)
  const unusedCompareOptions = compareOptions.filter((year) => !compareIds.includes(year.id))
  const comparisonsAtLimit = compareIds.length >= ANNUAL_REPORT_MAX_COMPARISONS
  const canAddComparison = !comparisonsAtLimit && unusedCompareOptions.length > 0
  const addDisabledReason = comparisonsAtLimit
    ? t(
        'reports.annualStatementComparisonLimit',
        'You can compare up to 5 fiscal years.',
      )
    : unusedCompareOptions.length === 0
      ? t(
          'reports.annualStatementNoComparisonsLeft',
          'No other fiscal years available.',
        )
      : ''
  // The server omits a requested year without posted journals, so the returned
  // comparison columns are the source of truth for the "unavailable" notice.
  const returnedComparisons = data
    ? (data.fiscalYears.comparatives?.length
        ? data.fiscalYears.comparatives
        : data.fiscalYears.comparative
          ? [data.fiscalYears.comparative]
          : [])
    : []
  const returnedComparisonIds = new Set(returnedComparisons.map((year) => year.id))
  const comparativeUnavailable =
    !!data && compareIds.some((id) => !returnedComparisonIds.has(id))
  const scheduleWord = t('reports.annualStatementScheduleWord', 'Schedule')

  const reportSectionLinks = [
    { id: 'cover', label: t('reports.annualStatementCover', 'Cover') },
    { id: 'balance-sheet', label: t('reports.annualStatementBalanceSheet', 'Balance Sheet') },
    {
      id: 'income-expenditure',
      label: t('reports.annualStatementIncomeExpenditure', 'Income & Expenditure'),
    },
    ...[1, 3, 5, 6, 7].map((n) => ({ id: `schedule-${n}`, label: `${scheduleWord} ${n}` })),
    { id: 'checks', label: t('reports.annualStatementChecks', 'Checks') },
    { id: 'signatories', label: t('reports.annualStatementSignatures', 'Signatories') },
  ]

  const exportOptions = (target: 'pdf' | 'excel') => {
    if (!data) return null
    return buildAnnualReportExportOptions(data, {
      target,
      title,
      generatedLabel,
    })
  }

  const handleExcel = async () => {
    const opts = exportOptions('excel')
    if (opts) await exportReportExcel(opts)
  }

  const handlePdf = () => {
    const opts = exportOptions('pdf')
    if (opts) exportReportPdf(opts)
  }

  const handleCurrentYear = (value: string) => {
    const id = Number(value)
    if (!id) return
    lastCurrentRef.current = id
    // Reset to the single previous year when the user picks another current
    // year, rather than keeping stale comparisons.
    selectYear(id)
    const nextCompare = previousFiscalYear(years, id)
    setCompareIds(nextCompare ? [nextCompare.id] : [])
  }

  const handleComparisonChange = (index: number, value: string) => {
    const id = Number(value)
    if (!id) return
    setCompareIds((previous) => previous.map((yearId, i) => (i === index ? id : yearId)))
  }

  const handleAddComparison = () => {
    if (!canAddComparison) return
    const next = nextComparisonYear(years, selectedYear.id, compareIds)
    if (next) setCompareIds((previous) => [...previous, next.id])
  }

  const handleRemoveComparison = (index: number) => {
    setCompareIds((previous) => previous.filter((_, i) => i !== index))
  }

  return (
    <ReportLayout
      title={title}
      description={description}
      backTo="/reports"
      loading={loading}
      error={error}
      hasData={!!data}
      hideChromeOnPrint
      onExportExcel={canExport ? handleExcel : undefined}
      onExportPdf={canExport ? handlePdf : undefined}
    >
      <div className="space-y-4" data-testid="annual-financial-statement">
        {/* ── Filters ── */}
        <div className="print:hidden flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <label className="flex min-w-[190px] flex-col gap-1 text-xs font-medium text-slate-500">
            {t('reports.annualStatementFiscalYearFilter', 'Fiscal year')}
            <select
              value={selectedYear.id}
              onChange={(event) => handleCurrentYear(event.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:border-crimson-400 focus:ring-2 focus:ring-crimson-100"
              data-testid="annual-report-current-year"
            >
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  {fiscalYearOptionLabel(year)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex min-w-[260px] flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">
              {t('reports.annualStatementCompareWith', 'Compare with')}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {compareIds.map((id, index) => {
                const optionsForRow = compareOptions.filter(
                  (year) => year.id === id || !compareIds.includes(year.id),
                )
                return (
                  <div key={id} className="flex items-center gap-1">
                    <select
                      value={id}
                      onChange={(event) => handleComparisonChange(index, event.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:border-crimson-400 focus:ring-2 focus:ring-crimson-100 disabled:bg-slate-50 disabled:text-slate-400"
                      aria-label={`${t('reports.annualStatementCompareWith', 'Compare with')} ${index + 1}`}
                      data-testid={index === 0 ? 'annual-report-compare-year' : `annual-report-compare-year-${index}`}
                    >
                      {optionsForRow.map((year) => (
                        <option key={year.id} value={year.id}>
                          {fiscalYearOptionLabel(year)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemoveComparison(index)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                      aria-label={`${t('reports.annualStatementRemoveComparison', 'Remove comparison year')} ${index + 1}`}
                      title={t('reports.annualStatementRemoveComparison', 'Remove comparison year')}
                      data-testid={`annual-report-remove-comparison-${index}`}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </div>
                )
              })}
              <button
                type="button"
                onClick={handleAddComparison}
                disabled={!canAddComparison}
                title={addDisabledReason || undefined}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:border-crimson-200 hover:bg-crimson-50 hover:text-crimson-800 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400"
                data-testid="annual-report-add-comparison"
              >
                <Plus size={14} aria-hidden />
                {t('reports.annualStatementAddComparison', 'Add comparison year')}
              </button>
            </div>
            {comparisonsAtLimit && (
              <p className="text-[11px] text-slate-500">
                {t(
                  'reports.annualStatementComparisonLimit',
                  'You can compare up to 5 fiscal years.',
                )}
              </p>
            )}
          </div>
          {comparativeUnavailable && (
            <p
              className="basis-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
              data-testid="annual-report-comparative-unavailable"
            >
              {t(
                'reports.annualStatementComparisonsUnavailable',
                'Some requested comparison years have no posted journals and were omitted; showing the available years.',
              )}
            </p>
          )}
          {!data && !loading && (
            <button
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
              onClick={() => void reload()}
            >
              {t('reports.annualStatementRetry', 'Retry')}
            </button>
          )}
        </div>

        {data && (
          <>
            <Cover report={data} t={t} />

            <nav
              aria-label={t('reports.annualStatementSections', 'Report sections')}
              className="print:hidden flex flex-wrap gap-1.5"
            >
              {reportSectionLinks.map((link) => (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-crimson-200 hover:bg-crimson-50 hover:text-crimson-800"
                >
                  {link.label}
                </a>
              ))}
            </nav>

            <SectionCard
              id="balance-sheet"
              title={t('reports.annualStatementBalanceSheet', 'Balance Sheet')}
            >
              <AnnualStatementTable
                statement={data.balanceSheet}
                columns={data.columns}
              />
            </SectionCard>

            <SectionCard
              id="income-expenditure"
              title={t('reports.annualStatementIncomeExpenditure', 'Income & Expenditure')}
            >
              <AnnualStatementTable
                statement={data.incomeExpenditure}
                columns={data.columns}
              />
            </SectionCard>

            <SectionCard
              id="schedule-1"
              eyebrow={`${scheduleWord} 1`}
              title={t('reports.annualStatementSchedule1', 'Memorial Fund and Other Funds')}
            >
              <AnnualSimpleTable
                columns={data.schedules.schedule1.columns}
                rows={data.schedules.schedule1.rows}
              />
            </SectionCard>

            <SectionCard
              id="schedule-3"
              eyebrow={`${scheduleWord} 3`}
              title={t('reports.annualStatementSchedule3', 'Fixed Assets')}
            >
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                {t('reports.annualStatementSummary', 'Summary')}
              </h3>
              <AnnualSimpleTable
                columns={data.schedules.schedule3.summary.columns}
                rows={data.schedules.schedule3.summary.rows}
              />
              <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-800">
                {t('reports.annualStatementOtherAssets', 'Details of Other Assets')}
              </h3>
              <AnnualSimpleTable
                columns={data.schedules.schedule3.otherAssets.columns}
                rows={data.schedules.schedule3.otherAssets.rows}
                totals={data.schedules.schedule3.otherAssets.total}
              />
            </SectionCard>

            <SectionCard
              id="schedule-5"
              eyebrow={`${scheduleWord} 5`}
              title={t(
                'reports.annualStatementSchedule5',
                'Income and Expenditure Details',
              )}
            >
              <AnnualSimpleTable
                columns={data.schedules.schedule5.columns}
                rows={data.schedules.schedule5.rows}
              />
            </SectionCard>

            <SectionCard
              id="schedule-6"
              eyebrow={`${scheduleWord} 6`}
              title={t('reports.annualStatementSchedule6', 'Statement of Income (Area-wise)')}
              hint={t('reports.annualStatementCurrentYearOnly', 'Current fiscal year only')}
            >
              {data.schedules.schedule6.rows.length > 0 ? (
                <AnnualAreaMatrixTable
                  matrix={data.schedules.schedule6}
                  sectionId="schedule-6"
                />
              ) : (
                <p className="text-sm text-slate-500">
                  {t('reports.noData', 'No data to display.')}
                </p>
              )}
            </SectionCard>

            <SectionCard
              id="schedule-7"
              eyebrow={`${scheduleWord} 7`}
              title={t(
                'reports.annualStatementSchedule7',
                'Statement of Expenditure (Area-wise)',
              )}
              hint={t('reports.annualStatementCurrentYearOnly', 'Current fiscal year only')}
            >
              {data.schedules.schedule7.rows.length > 0 ? (
                <AnnualAreaMatrixTable
                  matrix={data.schedules.schedule7}
                  sectionId="schedule-7"
                />
              ) : (
                <p className="text-sm text-slate-500">
                  {t('reports.noData', 'No data to display.')}
                </p>
              )}
            </SectionCard>

            <SectionCard
              id="checks"
              title={t('reports.annualStatementChecksTitle', 'Basis of preparation and checks')}
              hint={
                data.reconciliation.balanced
                  ? t('reports.annualStatementBalanced', 'Balanced')
                  : t('reports.annualStatementOutOfBalance', 'Out of balance')
              }
            >
              <p className="mb-3 text-xs leading-relaxed text-slate-500">
                {t(
                  'reports.annualStatementChecksIntro',
                  'Computed from the posted ledger for the selected fiscal year. Review the checks and warnings before signing.',
                )}
              </p>
              <div
                className={`mb-4 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${
                  data.reconciliation.balanced
                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                    : 'bg-red-50 text-red-700 ring-red-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    data.reconciliation.balanced ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                />
                {data.reconciliation.balanced
                  ? t('reports.annualStatementBalanced', 'Balanced')
                  : t('reports.annualStatementOutOfBalance', 'Out of balance')}
              </div>

              {data.reconciliation.checks.length === 0 ? (
                <p className="text-sm text-slate-500">
                  {t(
                    'reports.annualStatementChecksEmpty',
                    'No reconciliation checks were returned.',
                  )}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-300 text-left text-[11px] uppercase tracking-wide text-slate-500">
                        <th scope="col" className="px-3 py-2">
                          {t('reports.annualStatementCheck', 'Check')}
                        </th>
                        <th scope="col" className="px-3 py-2">
                          {t('reports.annualStatementStatus', 'Status')}
                        </th>
                        <th scope="col" className="px-3 py-2">
                          {t('reports.annualStatementDetail', 'Detail')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reconciliation.checks.map((check) => (
                        <tr key={check.id} className="border-b border-slate-100 align-top">
                          <td className="px-3 py-2 text-slate-700">{check.label}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${statusClass(
                                check.status,
                              )}`}
                            >
                              {statusLabel(check.status, t)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-slate-500">
                            {check.detail || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-800">
                {t('reports.annualStatementWarningsTitle', 'Warnings')}
              </h3>
              {data.warnings.length === 0 ? (
                <p className="text-sm text-slate-500">
                  {t('reports.annualStatementNoWarnings', 'No warnings.')}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {data.warnings.map((warning, index) => (
                    <li
                      key={`${warning.code}-${index}`}
                      className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs text-slate-700"
                    >
                      <span
                        className={`mt-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                          warning.severity === 'error'
                            ? 'bg-red-500'
                            : warning.severity === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {warning.code}
                        </span>{' '}
                        {warning.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard
              id="signatories"
              title={t('reports.annualStatementSignatories', 'Signatories')}
            >
              <Signatories signatories={data.signatories} t={t} />
            </SectionCard>
          </>
        )}
      </div>
    </ReportLayout>
  )
}
