/**
 * Payroll Batch — 6-stage wizard:
 *
 *   Period & Setup → Review & Exclusion → Validate → Calculate → Review & Variance → Release & Post
 *
 * Route: /payroll/batch
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Banknote, Calendar, CheckCircle2, Clock, RefreshCw, Trash2 } from 'lucide-react'
import { api, fmt, list } from '../lib/api'
import { useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import { useT } from '../lib/i18n'
import { useSortSearch } from '../lib/useSortSearch'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'

/** One per-employee payroll line on the selected run. */
type PayrollLine = {
  empCode?: string
  name?: string
  basic?: number
  gross?: number
  net?: number
}

type Stage =
  | 'setup'
  | 'review'
  | 'validate'
  | 'calculate'
  | 'variance'
  | 'release'

const STAGES: { key: Stage; label: string; labelKey: string }[] = [
  { key: 'setup', label: 'Period & Setup', labelKey: 'payroll.stageSetup' },
  { key: 'review', label: 'Review & Exclusion', labelKey: 'payroll.stageReview' },
  { key: 'validate', label: 'Validate', labelKey: 'payroll.stageValidate' },
  { key: 'calculate', label: 'Calculate', labelKey: 'payroll.stageCalculate' },
  { key: 'variance', label: 'Review & Variance', labelKey: 'payroll.stageVariance' },
  { key: 'release', label: 'Release & Post', labelKey: 'payroll.stageRelease' },
]

const STAGE_ICONS: Record<Stage, any> = {
  setup: Calendar,
  review: Banknote,
  validate: Clock,
  calculate: RefreshCw,
  variance: CheckCircle2,
  release: ArrowRight,
}

export default function PayrollBatch() {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const [stage, setStage] = useState<Stage>('setup')
  const [runs, setRuns] = useState<any[]>([])
  const [selectedRun, setSelectedRun] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState<Stage | null>(null)

  // Employee lines of the selected run — searchable by name/code, sorted by
  // employee name ascending by default.
  const lines = useMemo<PayrollLine[]>(
    () => (selectedRun?.lines ?? []) as PayrollLine[],
    [selectedRun],
  )
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<PayrollLine>(lines, {
    searchable: (r) => `${r.name ?? ''} ${r.empCode ?? ''}`,
    valueOf: (r, key) => {
      switch (key) {
        case 'code': return r.empCode ?? ''
        case 'name': return r.name ?? ''
        case 'basic': return r.basic ?? 0
        case 'gross': return r.gross ?? 0
        case 'net': return r.net ?? 0
        default: return ''
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
  })

  const period = new Date().toISOString().slice(0, 7)
  const payDate = new Date().toISOString().slice(0, 10)

  const loadRuns = useCallback(async () => {
    setLoading(true)
    try {
      const res = await list<any>('/payroll-runs', {
        ...tenantQuery,
        sort: '-period',
      })
      setRuns(res.docs || [])
    } catch {
      /* api() toasted */
    } finally {
      setLoading(false)
    }
  }, [JSON.stringify(tenantQuery)])

  useEffect(() => { loadRuns() }, [loadRuns])

  const next = () => {
    const idx = STAGES.findIndex((s) => s.key === stage)
    if (idx < STAGES.length - 1) setStage(STAGES[idx + 1].key)
  }
  const prev = () => {
    const idx = STAGES.findIndex((s) => s.key === stage)
    if (idx > 0) setStage(STAGES[idx - 1].key)
  }

  const handleGenerate = async () => {
    setRunning('setup')
    try {
      const res = await api<any>('/payroll-runs/generate', {
        method: 'POST',
        immediate: true,
        body: { period, payDate, ...(tenantQuery.tenant ? { tenant: tenantQuery.tenant } : {}) },
      })
      const doc = res.doc
      setSelectedRun(doc)
      setRuns((prev) => [doc, ...prev.filter((r) => r.id !== doc.id)])
      next()
      pushToast('success', t('payroll.draftRunGenerated', 'Draft run generated'), doc.period)
    } catch (err) {
      pushToast('error', t('payroll.generateFailed', 'Generate failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const handleValidate = async () => {
    if (!selectedRun) return
    setRunning('validate')
    try {
      await api(`/payroll-runs/${selectedRun.id}/validate`, {
        method: 'POST',
        immediate: true,
      })
      pushToast('success', t('payroll.validationPassed', 'Validation passed'))
      next()
    } catch (err) {
      pushToast('error', t('payroll.validationFailed', 'Validation failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const handleCalculate = async () => {
    if (!selectedRun) return
    setRunning('calculate')
    try {
      const res = await api<any>(`/payroll-runs/${selectedRun.id}/calculate`, {
        method: 'POST',
        immediate: true,
      })
      setSelectedRun(res.doc)
      pushToast('success', t('payroll.calculationComplete', 'Calculation complete'))
      next()
    } catch (err) {
      pushToast('error', t('payroll.calculationFailed', 'Calculation failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const handleRelease = async () => {
    if (!selectedRun) return
    setRunning('release')
    try {
      await api(`/payroll-runs/${selectedRun.id}/release`, {
        method: 'POST',
        immediate: true,
      })
      pushToast('success', t('payroll.releasedForApproval', 'Released for approval'))
      next()
    } catch (err) {
      pushToast('error', t('payroll.releaseFailed', 'Release failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const handlePost = async () => {
    if (!selectedRun) return
    setRunning('release')
    try {
      await api(`/payroll-runs/${selectedRun.id}/post`, {
        method: 'POST',
        immediate: true,
      })
      pushToast('success', t('payroll.payrollPosted', 'Payroll posted'))
      setSelectedRun(null)
      await loadRuns()
    } catch (err) {
      pushToast('error', t('payroll.postFailed', 'Post failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const stageIdx = STAGES.findIndex((s) => s.key === stage)
  const progress = ((stageIdx + 1) / STAGES.length) * 100

  return (
    <div className="p-4 sm:p-6 w-full">
      <h1 className="text-lg sm:text-xl font-semibold text-slate-900 mb-2">
        {t('payroll.batchTitle', 'Payroll Batch')}
      </h1>
      <p className="text-sm text-slate-500 mb-4">
        {t('payroll.batchSubtitle', 'Six-stage payroll batch: generate draft → validate → calculate → release → post.')}
      </p>

      {/* Progress */}
      <div className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
        <div className="flex items-center gap-2 mb-3">
          <div className="w-2/3 bg-slate-200 rounded-full h-2">
            <div className="bg-crimson-600 h-2 rounded-full" style={{ width: `${progress}%` }} />
          </div>
          <span className="text-xs font-medium text-slate-600">
            {t('payroll.stageOf', 'Stage {stage} of {total} — {label}')
              .replace('{stage}', String(stageIdx + 1))
              .replace('{total}', String(STAGES.length))
              .replace('{label}', STAGES[stageIdx] ? t(STAGES[stageIdx].labelKey, STAGES[stageIdx].label) : '')}
          </span>
        </div>
        <div className="flex gap-1 overflow-x-auto text-xs px-1">
          {STAGES.map((s, i) => (
            <div
              key={s.key}
              className={`shrink-0 px-2.5 sm:px-2 py-1 rounded text-center whitespace-nowrap ${
                i < stageIdx
                  ? 'bg-emerald-100 text-emerald-700'
                  : i === stageIdx
                    ? 'bg-crimson-100 text-crimson-700'
                    : 'bg-slate-100 text-slate-500'
              }`}
            >
              {t(s.labelKey, s.label)}
            </div>
          ))}
        </div>
      </div>

      {/* Stage content */}
      {stage === 'setup' && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage1Heading', '1. Period & Setup')}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                {t('payroll.periodYyyyMm', 'Period (YYYY-MM)')}
              </label>
              <input
                type="month"
                value={period}
                readOnly
                className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                {t('payroll.payDate', 'Pay Date')}
              </label>
              <input
                type="date"
                value={payDate}
                readOnly
                className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="col-span-2 sm:col-span-2">
              <p className="text-sm text-slate-500">
                {t('payroll.generateHint', 'Generates a draft payroll run from the active employee roster for')}{' '}
                {period}.
              </p>
            </div>
            <div>
              <button
                onClick={handleGenerate}
                disabled={running === 'setup' || selectedRun}
                className="rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
              >
                {running === 'setup'
                  ? t('payroll.generating', 'Generating…')
                  : t('payroll.generateDraftRun', 'Generate Draft Run')}
              </button>
              {selectedRun && (
                <p className="mt-2 text-xs text-emerald-700">
                  {t('payroll.draftRunReady', 'Draft run')} {selectedRun.runNumber}{' '}
                  {t('payroll.draftRunReadySuffix', 'ready → proceed to Review.')}
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {stage === 'review' && selectedRun && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage2Heading', '2. Review & Exclusion')}
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            {t('payroll.reviewHint', 'Review the per-employee lines. Exclude employees who should not be paid this period.')}
          </p>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {(lines.length === 1
                ? t('payroll.linesShownOne', '{shown} of {total} line')
                : t('payroll.linesShown', '{shown} of {total} lines')
              )
                .replace('{shown}', String(visible.length))
                .replace('{total}', String(lines.length))}
            </span>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('payroll.searchEmployee', 'Search employee or code…')}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <SortableTh label={t('payroll.colCode', 'Code')} sortKey="code" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('payroll.colEmployee', 'Employee')} sortKey="name" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('payroll.colBasic', 'Basic')} sortKey="basic" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('payroll.colGross', 'Gross')} sortKey="gross" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('payroll.colNet', 'Net')} sortKey="net" sort={sort} onSort={toggleSort} align="right" />
                  <th className="px-2 sm:px-3 py-1.5 sm:py-2 text-right">{t('payroll.include', 'Include')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-xs text-slate-400">
                      {query.trim()
                        ? t('payroll.noLinesMatch', 'No employee lines match your search.')
                        : t('payroll.noLines', 'No employee lines in this run.')}
                    </td>
                  </tr>
                ) : (
                  visible.map((line, i) => (
                    <tr key={line.empCode || i} className="border-b border-slate-100 last:border-0">
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2 font-mono text-xs">{line.empCode}</td>
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2">{line.name}</td>
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-right">{fmt(line.basic)}</td>
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-right">{fmt(line.gross)}</td>
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-right">{fmt(line.net)}</td>
                      <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-right">
                        <input
                          type="checkbox"
                          defaultChecked
                          className="rounded border-slate-300"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-3 sm:mt-4 flex justify-end gap-2 sm:gap-2">
            <button onClick={prev} className="rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50">
              {t('common.back', 'Back')}
            </button>
            <button onClick={next} className="rounded bg-crimson-600 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-crimson-700">
              {t('payroll.validate', 'Validate')}
            </button>
          </div>
        </section>
      )}

      {stage === 'validate' && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage3Heading', '3. Validate')}
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            {t('payroll.validateHint', 'Pre-flight checks: roster active, period open, accounts configured.')}
          </p>
          <div className="mb-3 sm:mb-4 p-2 sm:p-3 rounded bg-slate-50 border border-slate-200">
            <p className="text-xs sm:text-sm text-slate-700">
              <strong className="text-slate-900">{t('payroll.summaryRun', 'Run:')}</strong>{' '}
              {selectedRun?.runNumber || '—'}
              <br />
              <strong className="text-slate-900">{t('payroll.summaryPeriod', 'Period:')}</strong>{' '}
              {selectedRun?.period || '—'}
              <br />
              <strong className="text-slate-900">{t('payroll.summaryEmployees', 'Employees:')}</strong>{' '}
              {(selectedRun?.lines || []).length}
            </p>
          </div>
          <div className="flex justify-end gap-2 sm:gap-2">
            <button onClick={prev} className="rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50">
              Back
            </button>
            <button
              onClick={handleValidate}
              disabled={running === 'validate' || !selectedRun}
              className="rounded bg-crimson-600 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
            >
              {running === 'validate'
                ? t('payroll.validating', 'Validating…')
                : t('payroll.runValidation', 'Run Validation')}
            </button>
          </div>
        </section>
      )}

      {stage === 'calculate' && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage4Heading', '4. Calculate')}
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            {t('payroll.calculateHint', 'Recompute totals from lines and apply employer statutory contributions.')}
          </p>
          <div className="flex justify-end gap-2 sm:gap-2">
            <button onClick={prev} className="rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50">
              Back
            </button>
            <button
              onClick={handleCalculate}
              disabled={running === 'calculate' || !selectedRun}
              className="rounded bg-crimson-600 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
            >
              {running === 'calculate'
                ? t('payroll.calculating', 'Calculating…')
                : t('payroll.calculateTotals', 'Calculate Totals')}
            </button>
          </div>
          {selectedRun && (
            <div className="mt-3 sm:mt-4 p-2 sm:p-3 rounded bg-emerald-50 border border-emerald-200">
              <p className="text-xs sm:text-sm text-emerald-800">
                {t('payroll.colGross', 'Gross')}: {fmt(selectedRun.grossPay)} &nbsp;|&nbsp;
                {t('payroll.deductionsLabel', 'Deductions')}: {fmt(selectedRun.totalDeductions)} &nbsp;|&nbsp;
                {t('payroll.colNet', 'Net')}: {fmt(selectedRun.netPay)}
              </p>
            </div>
          )}
        </section>
      )}

      {stage === 'variance' && selectedRun && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage5Heading', '5. Review & Variance')}
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            {t('payroll.varianceHint', 'Compare against prior period. Flag large variances before release.')}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-3 sm:mb-4">
            <div className="p-2 sm:p-3 rounded bg-white border border-slate-200">
              <div className="text-xs text-slate-500">{t('payroll.grossPay', 'Gross Pay')}</div>
              <div className="text-lg font-mono text-slate-900">{fmt(selectedRun.grossPay)}</div>
            </div>
            <div className="p-2 sm:p-3 rounded bg-white border border-slate-200">
              <div className="text-xs text-slate-500">{t('payroll.netPay', 'Net Pay')}</div>
              <div className="text-lg font-mono text-slate-900">{fmt(selectedRun.netPay)}</div>
            </div>
            <div className="p-2 sm:p-3 rounded bg-white border border-slate-200">
              <div className="text-xs text-slate-500">{t('payroll.linesLabel', 'Lines')}</div>
              <div className="text-lg font-mono text-slate-900">{selectedRun.lines?.length}</div>
            </div>
          </div>
          <div className="flex justify-end gap-2 sm:gap-2">
            <button onClick={prev} className="rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50">
              Back
            </button>
            <button
              onClick={handleRelease}
              disabled={running === 'release' || !selectedRun}
              className="rounded bg-crimson-600 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
            >
              {running === 'release'
                ? t('payroll.releasing', 'Releasing…')
                : t('payroll.releaseForApproval', 'Release for Approval')}
            </button>
          </div>
        </section>
      )}

      {stage === 'release' && selectedRun && (
        <section className="mb-4 sm:mb-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-800 mb-2 sm:mb-4">
            {t('payroll.stage6Heading', '6. Release & Post')}
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            {t('payroll.releaseHint', 'Release the run for approval, then post the journal entry.')}
          </p>
          <div className="mb-3 sm:mb-4 p-2 sm:p-3 rounded bg-slate-50 border border-slate-200">
            <p className="text-xs sm:text-sm text-slate-700">
              <strong className="text-slate-900">{t('payroll.summaryStatus', 'Status:')}</strong>{' '}
              {selectedRun.approvalStatus || t('status.draft', 'Draft')}
              <br />
              <strong className="text-slate-900">{t('payroll.netPay', 'Net Pay')}:</strong>{' '}
              {fmt(selectedRun.netPay)}
            </p>
          </div>
          <div className="flex justify-end gap-2 sm:gap-2">
            <button onClick={prev} className="rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50">
              {t('common.back', 'Back')}
            </button>
            <button
              onClick={handlePost}
              disabled={running === 'release' || !selectedRun}
              className="rounded bg-crimson-600 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
            >
              {running === 'release'
                ? t('payroll.posting', 'Posting…')
                : t('payroll.postJournalEntry', 'Post Journal Entry')}
            </button>
          </div>
        </section>
      )}

      {!selectedRun && stage !== 'setup' && (
        <div className="mb-4 sm:mb-6 rounded-lg border border-dashed border-slate-300 bg-white p-3 sm:p-8 text-center text-sm text-slate-500">
          {t('payroll.noDraftSelected', 'No draft run selected. Go back to Stage 1 and generate one.')}
        </div>
      )}
    </div>
  )
}
