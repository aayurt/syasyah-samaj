/**
 * Annual Financial Statement → export options.
 *
 * The exporters take one `ReportPdfOptions` object for PDF and Excel. This
 * adapter translates the frozen server contract into that vocabulary:
 *
 *   - PDF/print: amounts use the statement's Indian grouping; wide area
 *     matrices are split into column groups so a portrait A4 stays readable.
 *   - Excel: amounts remain raw numbers and Schedules 6/7 are exported in
 *     full, one table with every centre/area/total column.
 *
 * The web page itself prefers the browser's print stylesheet for maximum
 * fidelity; the PDF path is the portable, paginated version.
 */
import type {
  AnnualFinancialReport,
  AnnualReportAreaColumn,
  AnnualReportAreaMatrix,
  AnnualReportAreaRow,
  AnnualReportCellValue,
  AnnualReportTable,
} from '@shared/annualReport'
import type { PdfReportTable, ReportPdfOptions } from './pdf'
import {
  annualColumnValue,
  formatAnnualCell,
  formatAnnualNumber,
  hasAnnualComparative,
  isAnnualHeading,
} from './annualReportFormat'

export type AnnualReportExportTarget = 'pdf' | 'excel'

export interface AnnualReportExportInput {
  target: AnnualReportExportTarget
  /** Override the cover title (e.g. the localized page title). */
  title?: string
  /** Preformatted "generated at" label. */
  generatedLabel?: string
}

const PAGE_INNER_WIDTH = 499
const LEFT = 'left' as const
const RIGHT = 'right' as const

type ExportCell = string | number | null | undefined
type NumericCell = string | number

function safeFilenamePart(label: string): string {
  const cleaned = String(label || '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'report'
}

/** Text appended to a label when the contract carries a parenthetical note. */
function withNote(label: string, note?: string | null): string {
  return note ? `${label} (${note})` : label
}

/** Spreadsheet cells keep numbers numeric; PDF cells use the printed format. */
function cellFor(target: AnnualReportExportTarget, value: ExportCell): NumericCell {
  if (target === 'excel') return value ?? ''
  return formatAnnualCell(value as AnnualReportCellValue | undefined)
}

/** Widths for a particulars table: [S.N.] + Particulars + value columns. */
function simpleWidths(hasSerial: boolean, valueCount: number): number[] {
  const serial = hasSerial ? 22 : 0
  const valueWidth = valueCount >= 4 ? 84 : valueCount >= 2 ? 96 : 130
  return [
    ...(hasSerial ? [serial] : []),
    PAGE_INNER_WIDTH - serial - valueCount * valueWidth,
    ...Array.from({ length: valueCount }, () => valueWidth),
  ]
}

function areaValue(row: AnnualReportAreaRow, col: AnnualReportAreaColumn): number | null {
  const value = row.values[col.key]
  if (value != null) return value
  return col.kind === 'total' ? row.total : null
}

/**
 * Split a wide area matrix into groups of at most five data columns, repeating
 * the Total column. `Center + 10 areas + Total` becomes three readable tables
 * in the PDF; Excel receives the whole matrix.
 */
function areaColumnGroups(matrix: AnnualReportAreaMatrix): AnnualReportAreaColumn[][] {
  const totalCols = matrix.columns.filter((c) => c.kind === 'total')
  const dataCols = matrix.columns.filter((c) => c.kind !== 'total')
  if (dataCols.length <= 5) return [matrix.columns]
  const groups: AnnualReportAreaColumn[][] = []
  for (let i = 0; i < dataCols.length; i += 5) {
    groups.push([...dataCols.slice(i, i + 5), ...totalCols])
  }
  return groups
}

function areaRowCells(
  row: AnnualReportAreaRow,
  columns: AnnualReportAreaColumn[],
  target: AnnualReportExportTarget,
): ExportCell[] {
  return [
    row.serial ?? '',
    row.label,
    ...columns.map((col) => cellFor(target, areaValue(row, col))),
  ]
}

function statementTable(
  report: AnnualFinancialReport,
  statement: AnnualFinancialReport['balanceSheet'],
  title: string,
  target: AnnualReportExportTarget,
): PdfReportTable {
  const showSchedule = statement.sections.some((section) =>
    section.lines.some((line) => line.scheduleRef),
  )
  const valueColumns = report.columns
  const columns = [
    'S.N.',
    'Particulars',
    ...(showSchedule ? ['Schedule'] : []),
    ...valueColumns.map((c) => c.label),
  ]
  const rows: ExportCell[][] = []
  for (const section of statement.sections) {
    if (section.label) {
      rows.push([
        '',
        section.label,
        ...(showSchedule ? [''] : []),
        ...valueColumns.map(() => ''),
      ])
    }
    for (const line of section.lines) {
      if (isAnnualHeading(line.kind) && !line.amounts) {
        rows.push([
          '',
          line.label,
          ...(showSchedule ? [''] : []),
          ...valueColumns.map(() => ''),
        ])
        continue
      }
      rows.push([
        line.serial ?? '',
        withNote(line.label, line.note),
        ...(showSchedule ? [line.scheduleRef ?? ''] : []),
        ...valueColumns.map((column) =>
          cellFor(target, annualColumnValue(line.amounts, column)),
        ),
      ])
    }
  }

  const baseWidths = simpleWidths(true, valueColumns.length)
  const colWidths = showSchedule
    ? [baseWidths[0], baseWidths[1] - 36, 36, ...baseWidths.slice(2)]
    : baseWidths
  return {
    title,
    columns,
    rows,
    colWidths,
    aligns: [LEFT, LEFT, ...(showSchedule ? [LEFT] : []), ...valueColumns.map(() => RIGHT)],
    wrap: true,
    fontSize: 8.5,
  }
}

function schedule1Table(
  table: AnnualReportTable,
  target: AnnualReportExportTarget,
  title: string,
): PdfReportTable {
  const showSerial = table.rows.some((row) => row.serial != null)
  const columns = [...(showSerial ? ['S.N.'] : []), 'Particulars', ...table.columns.map((c) => c.label)]
  const rows = table.rows.map((row) => [
    ...(showSerial ? [row.serial ?? ''] : []),
    withNote(row.label, row.note),
    ...table.columns.map((col) => cellFor(target, row.values[col.key])),
  ])
  return {
    title,
    columns,
    rows,
    colWidths: simpleWidths(showSerial, table.columns.length),
    aligns: [...(showSerial ? [LEFT] : []), LEFT, ...table.columns.map(() => RIGHT)],
    wrap: true,
    fontSize: 8.5,
  }
}

function matrixTables(
  matrix: AnnualReportAreaMatrix,
  target: AnnualReportExportTarget,
  title: string,
): PdfReportTable[] {
  if (target === 'excel' || matrix.columns.length <= 6) {
    const columns = ['S.N.', 'Particulars', ...matrix.columns.map((c) => c.label)]
    const valueWidth = (PAGE_INNER_WIDTH - 22 - 140) / Math.max(1, matrix.columns.length)
    return [
      {
        title,
        columns,
        rows: matrix.rows.map((row) => areaRowCells(row, matrix.columns, target)),
        colWidths: [22, 140, ...matrix.columns.map(() => valueWidth)],
        aligns: [LEFT, LEFT, ...matrix.columns.map(() => RIGHT)],
        wrap: true,
        fontSize: 7.5,
      },
    ]
  }

  const groups = areaColumnGroups(matrix)
  return groups.map((group, index) => {
    const columns = ['S.N.', 'Particulars', ...group.map((c) => c.label)]
    const labelWidth = 140
    const serialWidth = 22
    const valueWidth = (PAGE_INNER_WIDTH - serialWidth - labelWidth) / group.length
    return {
      title: groups.length > 1 ? `${title} (${index + 1}/${groups.length})` : title,
      columns,
      rows: matrix.rows.map((row) => areaRowCells(row, group, target)),
      colWidths: [serialWidth, labelWidth, ...group.map(() => valueWidth)],
      aligns: [LEFT, LEFT, ...group.map(() => RIGHT)],
      wrap: true,
      fontSize: 7.5,
    }
  })
}

/** Renders the checks and warnings as a small, exportable basis panel. */
function basisTable(report: AnnualFinancialReport): PdfReportTable | null {
  const rows: ExportCell[][] = []
  if (report.reconciliation) {
    rows.push([
      'Balance sheet',
      report.reconciliation.balanced ? 'ok' : 'error',
      report.reconciliation.balanced
        ? 'Assets equal liabilities and funds.'
        : 'The statement does not balance; review the checks below.',
    ])
    for (const check of report.reconciliation.checks) {
      rows.push([check.label || check.id, check.status, check.detail ?? ''])
    }
  }
  for (const warning of report.warnings) {
    rows.push([warning.code, warning.severity, warning.message])
  }
  if (rows.length === 0) return null
  return {
    title: 'Basis of preparation and checks',
    columns: ['Check', 'Status', 'Detail'],
    rows,
    colWidths: [140, 52, 307],
    aligns: [LEFT, LEFT, LEFT],
    wrap: true,
    fontSize: 8,
  }
}

function signatoryTable(report: AnnualFinancialReport): PdfReportTable {
  const signatories = report.signatories.length
    ? report.signatories
    : [
        { role: 'Prepared by', name: '', designation: '' },
        { role: 'Checked by', name: '', designation: '' },
        { role: 'Approved by', name: '', designation: '' },
      ]
  return {
    title: 'Signatories',
    columns: ['Role', 'Name', 'Designation'],
    rows: signatories.map((s) => [s.role, s.name, s.designation ?? '']),
    colWidths: [140, 180, 179],
    aligns: [LEFT, LEFT, LEFT],
    wrap: true,
    fontSize: 9,
  }
}

/**
 * Build the one export object used by both `exportReportPdf` and
 * `exportReportExcel`. `buildAnnualReportExportOptions(report, { target: 'pdf' })`
 * is used by the PDF button, `target: 'excel'` by the Excel button.
 */
export function buildAnnualReportExportOptions(
  report: AnnualFinancialReport,
  input: AnnualReportExportInput,
): ReportPdfOptions {
  const target = input.target
  const tables: PdfReportTable[] = []

  tables.push(statementTable(report, report.balanceSheet, 'Balance Sheet', target))
  tables.push(statementTable(report, report.incomeExpenditure, 'Income & Expenditure', target))

  tables.push(
    schedule1Table(report.schedules.schedule1, target, 'Schedule 1 — Memorial Fund and Other Funds'),
  )

  // Schedule 3: summary (category columns) + the "Details of Other Assets" register.
  const summary = report.schedules.schedule3.summary
  tables.push({
    title: 'Schedule 3 — Fixed Assets',
    columns: ['Particulars', ...summary.columns.map((c) => c.label)],
    rows: summary.rows.map((row) => [
      withNote(row.label, row.note),
      ...summary.columns.map((col) => cellFor(target, row.values[col.key])),
    ]),
    colWidths: simpleWidths(false, summary.columns.length),
    aligns: [LEFT, ...summary.columns.map(() => RIGHT)],
    wrap: true,
    fontSize: 8.5,
  })
  const otherAssets = report.schedules.schedule3.otherAssets
  tables.push({
    title: 'Details of Other Assets',
    columns: ['Particulars', ...otherAssets.columns.map((c) => c.label)],
    rows: [
      ...otherAssets.rows.map((row) => [
        row.label,
        ...otherAssets.columns.map((col) => cellFor(target, row.values[col.key])),
      ]),
      ['Total', ...otherAssets.columns.map((col) => cellFor(target, otherAssets.total[col.key]))],
    ],
    colWidths: simpleWidths(false, otherAssets.columns.length),
    aligns: [LEFT, ...otherAssets.columns.map(() => RIGHT)],
    wrap: true,
    fontSize: 8.5,
  })

  tables.push(
    schedule1Table(report.schedules.schedule5, target, 'Schedule 5 — Income and Expenditure Details'),
  )

  tables.push(
    ...matrixTables(report.schedules.schedule6, target, 'Schedule 6 — Statement of Income (Area-wise)'),
  )
  tables.push(
    ...matrixTables(
      report.schedules.schedule7,
      target,
      'Schedule 7 — Statement of Expenditure (Area-wise)',
    ),
  )

  const basis = basisTable(report)
  if (basis) tables.push(basis)
  tables.push(signatoryTable(report))

  const currentLabel = report.fiscalYears.current.label
  const comparatives = report.fiscalYears.comparatives ?? []
  const comparativeLabels = comparatives.length
    ? comparatives.map((year) => year.label)
    : (report.fiscalYears.comparative ? [report.fiscalYears.comparative.label] : [])
  const comparativeAvailable = hasAnnualComparative(report) && comparativeLabels.length > 0

  return {
    filename: `annual-financial-statement-${safeFilenamePart(currentLabel)}.pdf`,
    org: report.organisation.name,
    title: input.title ?? 'Annual Financial Statement',
    subtitle: comparativeLabels.length
      ? `${currentLabel} compared with ${comparativeLabels.join(', ')}`
      : `${currentLabel}${comparativeAvailable ? '' : ' · comparative not available'}`,
    meta: [
      ['Organisation', report.organisation.name],
      ...(report.organisation.pan ? [['PAN', report.organisation.pan] as [string, string]] : []),
      ['Fiscal year', currentLabel],
      [
        comparativeLabels.length > 1 ? 'Comparatives' : 'Comparative',
        comparativeLabels.length ? comparativeLabels.join(', ') : 'Not available',
      ],
      ['Currency', report.currency],
      ['Generated', input.generatedLabel ?? new Date(report.generatedAt).toLocaleString()],
    ],
    tables,
  }
}

/** Exposed for tests and for callers that want a single table's width sanity check. */
export const annualReportExportInternals = {
  areaColumnGroups,
  simpleWidths,
  safeFilenamePart,
  formatAnnualNumber,
}
