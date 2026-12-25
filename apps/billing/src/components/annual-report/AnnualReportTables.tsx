/**
 * Presentational tables for the Annual Financial Statement.
 *
 * All accounting decisions (line mapping, totals, eliminations) live in the
 * server response. These components render exactly what the contract carries:
 * value columns come from `columns`, row labels/serials are rendered as a
 * particulars column, and nothing is re-totalled in the browser.
 */
import type { ReactNode } from 'react'
import type {
  AnnualReportAreaColumn,
  AnnualReportAreaMatrix,
  AnnualReportCellValue,
  AnnualReportColumn,
  AnnualReportLine,
  AnnualReportStatement,
} from '@shared/annualReport'
import { useT } from '../../lib/i18n'
import {
  annualColumnValue,
  formatAnnualCell,
  formatAnnualNumber,
  isAnnualHeading,
} from '../../lib/annualReportFormat'

const AMOUNT_CELL = 'whitespace-nowrap px-3 py-2 text-right font-mono text-[12px] tabular-nums'
const HEAD_CELL = 'whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500'
const ROW_KIND_CLASS: Record<string, string> = {
  subtotal: 'border-t border-slate-200 bg-slate-50/60 font-semibold',
  total: 'border-t-2 border-slate-300 bg-slate-50 font-bold',
  grandTotal: 'border-t-2 border-double border-slate-400 bg-slate-100 font-bold',
  note: 'text-slate-500',
}

function scheduleHref(key: string | null | undefined): string | null {
  if (!key) return null
  const num = key.replace('schedule', '')
  return `#schedule-${num}`
}

function ScheduleRef({
  scheduleRef,
  scheduleKey,
}: {
  scheduleRef?: string | null
  scheduleKey?: string | null
}) {
  if (!scheduleRef) return null
  const href = scheduleHref(scheduleKey)
  if (!href) return <span>{scheduleRef}</span>
  return (
    <a
      href={href}
      className="text-crimson-700 underline decoration-dotted underline-offset-2 hover:text-crimson-800"
      aria-label={`Schedule ${scheduleRef}`}
    >
      {scheduleRef}
    </a>
  )
}

function LineLabel({ line }: { line: AnnualReportLine }) {
  const indent = line.indent ?? 0
  return (
    <span className={indent === 2 ? 'pl-8' : indent === 1 ? 'pl-4' : undefined}>
      {line.label}
      {line.note && <span className="ml-1.5 text-[11px] text-slate-500">({line.note})</span>}
    </span>
  )
}

export function AnnualStatementTable({
  statement,
  columns,
  sectionId,
}: {
  statement: AnnualReportStatement
  columns: AnnualReportColumn[]
  sectionId?: string
}) {
  const t = useT()
  const showSchedule = statement.sections.some((section) =>
    section.lines.some((line) => line.scheduleRef),
  )
  const cellCount = 2 + (showSchedule ? 1 : 0) + columns.length

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300">
            <th scope="col" className={`${HEAD_CELL} w-10`}>
              {t('reports.annualStatementSerial', 'S.N.')}
            </th>
            <th scope="col" className={`${HEAD_CELL} min-w-[220px]`}>
              {t('reports.annualStatementParticulars', 'Particulars')}
            </th>
            {showSchedule && (
              <th scope="col" className={HEAD_CELL}>
                {t('reports.annualStatementScheduleRef', 'Schedule')}
              </th>
            )}
            {columns.map((column) => (
              <th key={column.key} scope="col" className={`${HEAD_CELL} text-right`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {statement.sections.map((section) => (
            <SectionRows
              key={section.id}
              section={section}
              columns={columns}
              showSchedule={showSchedule}
              cellCount={cellCount}
              sectionId={sectionId ?? section.id}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SectionRows({
  section,
  columns,
  showSchedule,
  cellCount,
  sectionId,
}: {
  section: AnnualReportStatement['sections'][number]
  columns: AnnualReportColumn[]
  showSchedule: boolean
  cellCount: number
  sectionId: string
}) {
  const heading = section.lines.every(
    (line) => !isAnnualHeading(line.kind) || line.amounts != null,
  )
  const rows: ReactNode[] = []

  if (section.label) {
    rows.push(
      <tr key={`${section.id}-heading`} className="border-t border-slate-200 bg-slate-50">
        <td colSpan={cellCount} className="px-3 py-2.5 text-sm font-semibold text-slate-900">
          {section.label}
        </td>
      </tr>,
    )
  }

  section.lines.forEach((line, index) => {
    const isHeading = isAnnualHeading(line.kind) && line.amounts == null
    if (isHeading) {
      rows.push(
        <tr key={line.id || `${section.id}-${index}`}>
          <td colSpan={cellCount} className="px-3 pb-1 pt-3 text-sm font-semibold text-slate-800">
            <LineLabel line={line} />
          </td>
        </tr>,
      )
      return
    }
    const kindClass = ROW_KIND_CLASS[line.kind] ?? ''
    rows.push(
      <tr key={line.id || `${section.id}-${index}`} className={`border-b border-slate-100 ${kindClass}`} data-testid={sectionId}>
        <td className="px-3 py-2 align-top text-[12px] tabular-nums text-slate-500">{line.serial ?? ''}</td>
        <td className="px-3 py-2 align-top">
          <LineLabel line={line} />
        </td>
        {showSchedule && (
          <td className="px-3 py-2 align-top text-[12px]">
            <ScheduleRef scheduleRef={line.scheduleRef} scheduleKey={line.scheduleKey} />
          </td>
        )}
        {columns.map((column) => {
          const raw = annualColumnValue(line.amounts, column)
          return (
            <td key={column.key} className={AMOUNT_CELL}>
              {raw == null ? (
                <span className="text-slate-400">—</span>
              ) : (
                <>
                  {raw < 0 ? '(' : ''}
                  {formatAnnualNumber(Math.abs(raw))}
                  {raw < 0 ? ')' : ''}
                </>
              )}
            </td>
          )
        })}
      </tr>,
    )
  })

  return <>{rows}</>
}

type SimpleRow = {
  id: string
  kind?: string
  label: string
  serial?: number | null
  values: Record<string, AnnualReportCellValue | number | null | undefined>
  note?: string | null
}

/** Generic numeric table used by Schedules 1, 3 and 5. */
export function AnnualSimpleTable({
  columns,
  rows,
  totals,
  showSerial,
}: {
  columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>
  rows: SimpleRow[]
  totals?: Record<string, number | null | undefined>
  showSerial?: boolean
}) {
  const t = useT()
  const serial = showSerial ?? rows.some((row) => row.serial != null)
  const cellCount = (serial ? 1 : 0) + 1 + columns.length
  const isEmpty = (row: SimpleRow) =>
    columns.every((col) => row.values[col.key] == null || row.values[col.key] === '')

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300">
            {serial && (
              <th scope="col" className={`${HEAD_CELL} w-10`}>
                {t('reports.annualStatementSerial', 'S.N.')}
              </th>
            )}
            <th scope="col" className={`${HEAD_CELL} min-w-[200px]`}>
              {t('reports.annualStatementParticulars', 'Particulars')}
            </th>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`${HEAD_CELL} ${column.align === 'right' ? 'text-right' : ''}`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            if (row.kind === 'section' && isEmpty(row)) {
              return (
                <tr key={row.id || index} className="border-t border-slate-200 bg-slate-50">
                  <td colSpan={cellCount} className="px-3 py-2.5 text-sm font-semibold text-slate-900">
                    {row.label}
                  </td>
                </tr>
              )
            }
            const kindClass = ROW_KIND_CLASS[row.kind ?? ''] ?? ''
            return (
              <tr key={row.id || index} className={`border-b border-slate-100 ${kindClass}`}>
                {serial && (
                  <td className="px-3 py-2 align-top text-[12px] tabular-nums text-slate-500">
                    {row.serial ?? ''}
                  </td>
                )}
                <td className="px-3 py-2 align-top">
                  {row.label}
                  {row.note && <span className="ml-1.5 text-[11px] text-slate-500">({row.note})</span>}
                </td>
                {columns.map((column) => {
                  const value = row.values[column.key]
                  return (
                    <td
                      key={column.key}
                      className={`${AMOUNT_CELL} ${column.align === 'left' ? 'text-left' : ''}`}
                    >
                      {value == null || value === '' ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        formatAnnualCell(value)
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
          {totals && (
            <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
              {serial && <td className="px-3 py-2" />}
              <td className="px-3 py-2">Total</td>
              {columns.map((column) => (
                <td key={column.key} className={AMOUNT_CELL}>
                  {totals[column.key] == null ? (
                    <span className="text-slate-400">—</span>
                  ) : (
                    formatAnnualCell(totals[column.key] ?? null)
                  )}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Schedules 6 and 7: centre + ten areas + total. The matrix is wider than any
 * normal report, so it scrolls horizontally with a sticky header and prints at
 * a reduced size.
 */
export function AnnualAreaMatrixTable({
  matrix,
  sectionId,
}: {
  matrix: AnnualReportAreaMatrix
  sectionId?: string
}) {
  const t = useT()
  const cellCount = 2 + matrix.columns.length
  const columns: AnnualReportAreaColumn[] = matrix.columns

  return (
    <div
      className="annual-matrix max-h-[70vh] overflow-auto rounded-lg border border-slate-200"
      data-testid={sectionId}
    >
      <table className="w-full min-w-max border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300">
            <th
              scope="col"
              className={`${HEAD_CELL} sticky top-0 left-0 z-20 w-10 bg-white`}
            >
              {t('reports.annualStatementSerial', 'S.N.')}
            </th>
            <th
              scope="col"
              className={`${HEAD_CELL} sticky top-0 left-10 z-20 min-w-[180px] bg-white`}
            >
              {t('reports.annualStatementParticulars', 'Particulars')}
            </th>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`${HEAD_CELL} sticky top-0 z-10 whitespace-normal bg-white text-right align-bottom`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.rows.map((row, index) => {
            if (row.kind === 'section') {
              return (
                <tr key={row.id || index} className="border-t border-slate-200 bg-slate-50">
                  <td colSpan={cellCount} className="sticky left-0 px-3 py-2.5 text-sm font-semibold text-slate-900">
                    {row.label}
                  </td>
                </tr>
              )
            }
            const kindClass = ROW_KIND_CLASS[row.kind] ?? ''
            return (
              <tr key={row.id || index} className={`border-b border-slate-100 ${kindClass}`}>
                <td className="sticky left-0 z-10 bg-white px-3 py-2 text-[12px] tabular-nums text-slate-500">
                  {row.serial ?? ''}
                </td>
                <td className="sticky left-10 z-10 min-w-[180px] bg-white px-3 py-2 align-top">
                  {row.label}
                </td>
                {columns.map((column) => {
                  const value =
                    row.values[column.key] ??
                    (column.kind === 'total' ? row.total : null)
                  return (
                    <td key={column.key} className={AMOUNT_CELL}>
                      {value == null ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        formatAnnualNumber(value)
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
