/**
 * Shared contract for the Annual Financial Statement report.
 *
 * The report is server-computed: this module is types only, imported by the
 * Payload endpoint (`src/utilities/annualFinancialReport.ts`) and by the SPA
 * through the `@shared/annualReport` alias. The browser never re-derives
 * accounting amounts from the ledger; it only renders what the server returns.
 *
 * Keep this file free of runtime dependencies so it can be loaded in both the
 * Node (Payload) and browser (Vite) builds.
 */

export const ANNUAL_REPORT_VERSION = 1 as const

/** Maximum number of comparison fiscal years the server will accept. */
export const ANNUAL_REPORT_MAX_COMPARISONS = 5

export type AnnualReportScheduleKey =
  | 'schedule1'
  | 'schedule3'
  | 'schedule5'
  | 'schedule6'
  | 'schedule7'

export type AnnualReportColumnKey = 'current' | 'comparative' | `comparative-${number}`
export type AnnualReportCellValue = string | number | null

export interface AnnualReportFiscalYear {
  id: number
  /** Report-ready label, e.g. "FY 2081/082". */
  label: string
  startDate: string
  endDate: string
}

export interface AnnualReportColumn {
  key: AnnualReportColumnKey
  /** e.g. "FY 2081/082 (NPR)". */
  label: string
  fiscalYearId: number | null
}

/**
 * Amounts for the current year plus every comparison year. The first
 * comparison is always available under the legacy `comparative` key; each
 * comparison's own column key (e.g. `comparative-1181`) is also populated.
 */
export interface AnnualReportAmounts {
  current: number | null
  comparative: number | null
  [key: string]: number | null
}

export type AnnualReportLineKind = 'section' | 'item' | 'subtotal' | 'total' | 'note'

/** Balance Sheet and Income & Expenditure line model. */
export interface AnnualReportLine {
  id: string
  kind: AnnualReportLineKind
  label: string
  /** 1-based serial. Numbering restarts per section. */
  serial?: number | null
  /** Printed in the Schedule column, e.g. "1", "3", "5". */
  scheduleRef?: string | null
  /** Turns the schedule reference into a jump link. */
  scheduleKey?: AnnualReportScheduleKey | null
  amounts?: AnnualReportAmounts
  /** Parenthetical note, e.g. "190 : 6000". */
  note?: string | null
  indent?: 0 | 1 | 2
}

export interface AnnualReportSection {
  id: string
  label: string
  lines: AnnualReportLine[]
}

export interface AnnualReportStatement {
  sections: AnnualReportSection[]
}

/** Simple numeric tables: Schedule 1 (funds, two-year columns), Schedule 5. */
export interface AnnualReportTableColumn {
  key: string
  label: string
  align?: 'left' | 'right'
}
export interface AnnualReportTableRow {
  id: string
  kind: 'section' | 'item' | 'total' | 'note'
  label: string
  serial?: number | null
  values: Record<string, AnnualReportCellValue>
  note?: string | null
}
export interface AnnualReportTable {
  columns: AnnualReportTableColumn[]
  rows: AnnualReportTableRow[]
}

/** Schedule 3 summary (category columns) and the "Details of Other Assets" rows. */
export interface AnnualReportFixedAssetSummaryRow {
  id: string
  kind: 'item' | 'total'
  label: string
  values: Record<string, number | null>
  note?: string | null
}
export interface AnnualReportFixedAssetSummary {
  columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>
  rows: AnnualReportFixedAssetSummaryRow[]
}
export interface AnnualReportFixedAssetDetail {
  columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>
  rows: Array<{
    id: string
    label: string
    values: Record<string, number | null>
  }>
  total: Record<string, number | null>
}

/** Schedules 6 and 7: 14 columns in the source (Centre + ten areas + total), current-year only. */
export interface AnnualReportAreaColumn {
  key: string
  label: string
  kind: 'center' | 'area' | 'total'
  tenantId?: number | null
}
export interface AnnualReportAreaRow {
  id: string
  kind: 'item' | 'subtotal' | 'total' | 'grandTotal' | 'section'
  label: string
  serial?: number | null
  /** Keyed by area column key. */
  values: Record<string, number | null>
  /** Server-computed row total. */
  total: number | null
}
export interface AnnualReportAreaMatrix {
  columns: AnnualReportAreaColumn[]
  rows: AnnualReportAreaRow[]
}

export interface AnnualReportSignatory {
  role: string
  name: string
  designation?: string | null
}

export interface AnnualReportReconciliationCheck {
  id: string
  label: string
  status: 'ok' | 'warning' | 'error'
  detail?: string | null
}

export interface AnnualReportWarning {
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
}

export interface AnnualFinancialReport {
  version: typeof ANNUAL_REPORT_VERSION
  organisation: {
    name: string
    address?: string | null
    pan?: string | null
  }
  currency: 'NPR'
  generatedAt: string
  fiscalYears: {
    current: AnnualReportFiscalYear
    /** First comparison year, retained for backward compatibility. */
    comparative: AnnualReportFiscalYear | null
    /** Every comparison year, in the same order as the comparative columns. */
    comparatives: AnnualReportFiscalYear[]
  }
  columns: AnnualReportColumn[]
  balanceSheet: AnnualReportStatement
  incomeExpenditure: AnnualReportStatement
  schedules: {
    schedule1: AnnualReportTable
    schedule3: {
      summary: AnnualReportFixedAssetSummary
      otherAssets: AnnualReportFixedAssetDetail
    }
    schedule5: AnnualReportTable
    schedule6: AnnualReportAreaMatrix
    schedule7: AnnualReportAreaMatrix
  }
  signatories: AnnualReportSignatory[]
  reconciliation: {
    balanced: boolean
    checks: AnnualReportReconciliationCheck[]
  }
  warnings: AnnualReportWarning[]
}
