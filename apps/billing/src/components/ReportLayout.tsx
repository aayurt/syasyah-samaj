/* ================================================================
 * Shared report layout.
 *
 * Reusable wrapper for all report pages. Provides:
 *   - Report header (title, description, back button)
 *   - Common filter row (date range + quick ranges)
 *   - Loading / error / empty states
 *   - Export actions (CSV + Excel + PDF + Print)
 *   - Responsive container with consistent spacing
 *
 * Parents own their data loading and render their own table/statement
 * as children. The layout only handles chrome.
 * ================================================================ */

import { useCallback, type ReactNode } from 'react'
import { ArrowLeft, Info } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { useCalendar } from '../lib/calendar'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { ReportSkeleton } from './Skeleton'
import DataStatus from './DataStatus'
import { useT } from '../lib/i18n'
import NepaliDateInput from './NepaliDateInput'
import ExportFormatBar from './ExportFormatBar'

interface ReportLayoutProps {
  title: string
  titleKey?: string
  description?: string
  descriptionKey?: string
  /** Optional clarification shown under the description (e.g. what the
   *  date range filters on). */
  note?: string
  backTo?: string
  loading?: boolean
  error?: string
  hasData?: boolean
  onExportCsv?: () => void
  /** Excel is async (it builds a workbook), so it may return a promise. */
  onExportExcel?: () => void | Promise<void>
  onExportPdf?: () => void
  pdfTitle?: string
  pdfSubtitle?: string
  pdfMeta?: [string, string][]
  /** Hide the page title/back button when printing (the report has its own cover). */
  hideChromeOnPrint?: boolean
  children: ReactNode
}

export default function ReportLayout({
  title,
  titleKey,
  description,
  descriptionKey,
  note,
  backTo,
  loading = false,
  error = '',
  hasData = true,
  onExportCsv,
  onExportExcel,
  onExportPdf,
  pdfTitle,
  pdfSubtitle,
  pdfMeta,
  hideChromeOnPrint = false,
  children,
}: ReportLayoutProps) {
  const navigate = useNavigate()
  const t = useT()
  const { formatDate } = useCalendar()

  const handleExportExcel = useCallback(async () => {
    if (onExportExcel) await onExportExcel()
  }, [onExportExcel])

  const handlePrint = useCallback(() => {
    window.print()
  }, [])

  if (loading) {
    return (
      <div className="w-full pb-28">
        <div className="flex items-center justify-between py-4">
          <button onClick={() => navigate(backTo || '/reports')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        </div>
        <ReportSkeleton sections={6} />
      </div>
    )
  }

  return (
    <div className="w-full pb-28">
      {/* ── Header ── */}
      <div className={`flex items-center justify-between py-4 ${hideChromeOnPrint ? 'print:hidden' : ''}`}>
        <div className="flex items-center gap-3">
          {backTo && (
            <button onClick={() => navigate(backTo)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <ArrowLeft size={18} />
            </button>
          )}
          <div>
            <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
            {description && (
              <p className="text-sm text-slate-500">{description}</p>
            )}
            {note && (
              <p className="mt-1 flex items-start gap-1.5 text-xs text-slate-500">
                <Info size={13} className="mt-0.5 shrink-0 text-slate-400" />
                <span>{note}</span>
              </p>
            )}
          </div>
        </div>
        <ExportFormatBar
          onCsv={onExportCsv}
          onExcel={onExportExcel ? handleExportExcel : undefined}
          onPdf={onExportPdf}
          onPrint={handlePrint}
        />
      </div>

      {error && (
        <div className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700 mb-4">
          {error}
        </div>
      )}

      {!hasData && !error && !loading && (
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-slate-500">{t('reports.noData', 'No data available for the selected period.')}</p>
        </div>
      )}

      {children}

      <div className="mt-2">
        <DataStatus />
      </div>
    </div>
  )
}

import ReportFilterBar, { type ReportFilterBarProps } from './ReportFilterBar'

/* ================================================================
 * Shared date-range filter row.
 * ================================================================ */

export interface DateFilterProps {
  from: string
  to: string
  onFromChange: (v: string) => void
  onToChange: (v: string) => void
  quickRanges?: { label: string; from: () => string; to: () => string }[]
  asOfOnly?: boolean
  extraControls?: React.ReactNode
}

export function DateFilter({
  from,
  to,
  onFromChange,
  onToChange,
  asOfOnly = false,
  extraControls,
}: DateFilterProps) {
  return (
    <ReportFilterBar
      from={from}
      to={to}
      onFromChange={onFromChange}
      onToChange={onToChange}
      asOfOnly={asOfOnly}
      extraControls={extraControls}
      className="mt-4"
    />
  )
}

export { ReportFilterBar }

/* ================================================================
 * Shared report table header + row.
 * ================================================================ */

export function ReportTableHeader(cols: { label: string; key: string; align?: 'left' | 'right' }[]) {
  return (
    <thead>
      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
        {cols.map((c) => (
          <th
            key={c.key}
            className={`px-3 py-3 ${c.align === 'right' ? 'text-right' : 'text-left'} w-auto`}
          >
            {c.label}
          </th>
        ))}
      </tr>
    </thead>
  )
}

export function ReportTableRow(
  cols: { key: string; align?: 'left' | 'right' }[],
  values: Record<string, string | number>,
  rowClass?: string,
) {
  return (
    <tr className={`border-b border-slate-50 ${rowClass || ''}`}>
      {cols.map((c) => {
        const v = values[c.key]
        return (
          <td
            key={c.key}
            className={`px-3 py-2 text-sm ${c.align === 'right' ? 'text-right font-mono text-xs' : 'text-left'}`}
          >
            {typeof v === 'number' ? v.toFixed(2) : v}
          </td>
        )
      })}
    </tr>
  )
}

export { fmt }