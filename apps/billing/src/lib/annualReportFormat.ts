/**
 * Presentation helpers for the Annual Financial Statement.
 *
 * These are deliberately pure: the server computes and owns every accounting
 * figure; the SPA only formats it and decides what access notice to show.
 */
import type {
  AnnualFinancialReport,
  AnnualReportAmounts,
  AnnualReportCellValue,
  AnnualReportColumn,
} from '@shared/annualReport'
import type { FiscalYear } from './types'

/**
 * Format an amount the way the printed statement does: Indian/Nepali digit
 * grouping (`1,47,20,818`), no paise for whole amounts, `/-` suffix on whole
 * amounts, and `-` for zero. A missing value is an em dash so an absent
 * comparative is never mistaken for zero.
 */
export function formatAnnualNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value === 0) return '-'

  const negative = value < 0
  const rounded = Math.round(Math.abs(value) * 100) / 100
  const isWhole = Number.isInteger(rounded)
  const [intPart, decPart] = (isWhole ? String(rounded) : rounded.toFixed(2)).split('.')
  let grouped = intPart
  if (intPart.length > 3) {
    const head = intPart.slice(0, -3)
    const tail = intPart.slice(-3)
    grouped = head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail
  }
  return `${negative ? '-' : ''}${grouped}${decPart ? `.${decPart}` : '/-'}`
}

/** Cell formatter shared by the on-screen tables and the export adapter. */
export function formatAnnualCell(value: AnnualReportCellValue | undefined): string {
  if (value == null) return '—'
  if (typeof value === 'number') return formatAnnualNumber(value)
  return value
}

/**
 * The contract types section headings as `section`; the server may use
 * `heading` for sub-headers inside a statement. Accept both.
 */
export function isAnnualHeading(kind: string | null | undefined): boolean {
  return kind === 'section' || kind === 'heading'
}

/** `columns` describe only the value columns, so a single-column report has no comparative. */
export function hasAnnualComparative(report: Pick<AnnualFinancialReport, 'columns'>): boolean {
  return report.columns.some((c) => c.key !== 'current')
}

export function annualColumnValue(
  amounts: AnnualReportAmounts | undefined,
  column: Pick<AnnualReportColumn, 'key'>,
): number | null {
  return amounts?.[column.key] ?? null
}

/**
 * The previous fiscal year to offer as the default comparison. Uses dates
 * when available and falls back to the sorted list (the server sorts newest
 * first); a year that starts after the current one is never chosen.
 */
export function previousFiscalYear(
  years: Array<Pick<FiscalYear, 'id' | 'startDate' | 'endDate'>>,
  currentId: number | null | undefined,
): Pick<FiscalYear, 'id' | 'startDate' | 'endDate'> | null {
  if (currentId == null) return null
  const current = years.find((y) => y.id === currentId)
  if (!current) return null
  const others = years.filter((y) => y.id !== currentId)

  if (current.startDate) {
    const earlier = others
      .filter((y) => y.endDate && y.endDate < (current.startDate as string))
      .sort((a, b) => String(b.startDate ?? '').localeCompare(String(a.startDate ?? '')))
    if (earlier[0]) return earlier[0]
  }

  const sorted = [...years].sort((a, b) =>
    String(b.startDate ?? '').localeCompare(String(a.startDate ?? '')),
  )
  const index = sorted.findIndex((y) => y.id === currentId)
  return index >= 0 ? (sorted[index + 1] ?? null) : null
}

/**
 * Pick the next comparison year to add. Prior years are preferred, closest to
 * the current year first; when there is no earlier unused year, the nearest
 * later year is used so the control can still be exercised. Returns null when
 * every other year is already selected.
 */
export function nextComparisonYear<T extends Pick<FiscalYear, 'id' | 'startDate' | 'endDate'>>(
  years: T[],
  currentId: number | null | undefined,
  selectedIds: number[],
): T | null {
  if (currentId == null) return null
  const selected = new Set(selectedIds)
  const unused = years.filter((y) => y.id !== currentId && !selected.has(y.id))
  if (unused.length === 0) return null

  const current = years.find((y) => y.id === currentId)
  const latestFirst = (a: T, b: T) =>
    String(b.startDate ?? '').localeCompare(String(a.startDate ?? ''))

  if (current?.startDate) {
    const earlier = unused
      .filter((y) => y.endDate && y.endDate < (current.startDate as string))
      .sort(latestFirst)
    if (earlier[0]) return earlier[0]
  }

  if (current?.endDate) {
    const later = unused
      .filter((y) => y.startDate && y.startDate > (current.endDate as string))
      .sort((a, b) => String(a.startDate ?? '').localeCompare(String(b.startDate ?? '')))
    if (later[0]) return later[0]
  }

  return [...unused].sort(latestFirst)[0] ?? null
}

export type AnnualReportAccessStatus =
  | 'ok'
  | 'not-central'
  | 'no-permission'
  | 'illaka-context'

export interface AnnualReportAccessInput {
  isCentral: boolean
  canViewReports: boolean
  tenantId: string
  tenants: Array<{ id: string; type: string }>
}

/**
 * Client-side gate applied before any request is sent. The endpoint is still
 * authoritative (401/403), but this keeps illaka users and users without
 * report permission from ever mounting a fetch.
 *
 * A central user who has switched the company picker to an illaka is in an
 * illaka context: they get a notice and a one-click switch back to the group
 * report instead of silently receiving group figures.
 */
export function resolveAnnualReportAccess(
  input: AnnualReportAccessInput,
): AnnualReportAccessStatus {
  if (!input.isCentral) return 'not-central'
  if (!input.canViewReports) return 'no-permission'
  const selected = input.tenants.find((t) => String(t.id) === input.tenantId)
  if (selected && selected.type !== 'central') return 'illaka-context'
  return 'ok'
}
