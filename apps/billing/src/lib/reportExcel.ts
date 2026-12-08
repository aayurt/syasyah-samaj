/**
 * Report → Excel export.
 *
 * Reports already assemble a `ReportPdfOptions` object for the PDF path
 * (`lib/pdf.ts`). That object *is* a workbook: a title, a subtitle, meta
 * pairs, an ordered list of titled tables with totals, and closing foot
 * lines. This module renders the same object to `.xlsx`, so a report page
 * needs one extra call — not a second data pipeline.
 *
 * Reference integrity is the point of exporting a report to a spreadsheet
 * rather than CSV:
 *
 *   - Every string cell is written with `numFmt '@'` (text). Excel otherwise
 *     silently coerces on open: `0012` → `12`, a 12-digit PAN → `3.01E+11`,
 *     and `2081/082` → a date. Reports are full of exactly those values.
 *   - Numbers stay numbers with a `#,##0.00` format so totals remain usable
 *     in formulas.
 *   - Dates arrive as strings (BS dates have no Date representation) and are
 *     kept verbatim — never converted.
 *   - Callers may pass `refs` to emit a `_Reference` sheet mapping codes to
 *     names, so an exported file can be audited or re-imported without
 *     switching screens.
 */
import ExcelJS from 'exceljs'
import type { ReportPdfOptions, ReportRef, ReportPdfTable } from './pdf'

const BLOB_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Money/number format used for every numeric cell. */
export const NUM_FMT = '#,##0.00'
/** Text format — locks a cell so Excel cannot re-interpret it on open. */
export const TEXT_FMT = '@'

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFBE1A1A' }, // crimson-700, matches entity workbooks
}
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' } }
const THIN: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD0D0D0' } },
  bottom: { style: 'thin', color: { argb: 'FFD0D0D0' } },
}

/**
 * Excel sheet names: ≤31 chars, and none of `: \ / ? * [ ]`. Report titles are
 * localized, so a Nepali title can exceed the limit or carry a separator.
 */
export function sanitizeSheetName(raw: string, fallback = 'Report'): string {
  const cleaned = String(raw || '')
    .replace(/[:\\/?*[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return cleaned.slice(0, 31).trim() || fallback
}

/**
 * A value that a spreadsheet would otherwise treat as a number or a date.
 * Used only to decide the cell *format*; the value is always written as-is.
 */
function looksLikeCode(v: unknown): boolean {
  if (typeof v !== 'string') return false
  return v.length > 0
}

/** Write one cell with reference-safe formatting. */
function writeCell(
  cell: ExcelJS.Cell,
  value: string | number | null | undefined,
  opts: { bold?: boolean; italic?: boolean } = {},
) {
  if (value === null || value === undefined || value === '') {
    cell.value = ''
    cell.numFmt = TEXT_FMT
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    cell.value = value
    cell.numFmt = NUM_FMT
  } else if (looksLikeCode(value)) {
    // Keep the exact characters. `@` stops Excel from re-parsing on open.
    cell.value = String(value)
    cell.numFmt = TEXT_FMT
  } else {
    cell.value = value as number
    cell.numFmt = NUM_FMT
  }
  if (opts.bold) cell.font = { ...(cell.font || {}), bold: true }
  if (opts.italic) cell.font = { ...(cell.font || {}), italic: true }
}

function styleHeaderRow(row: ExcelJS.Row, width: number) {
  row.height = 20
  for (let c = 1; c <= width; c++) {
    const cell = row.getCell(c)
    cell.fill = HEADER_FILL
    cell.font = { ...HEADER_FONT }
    cell.border = THIN
    cell.alignment = { vertical: 'middle', wrapText: false }
  }
}

function widthsFor(table: ReportPdfTable): number[] {
  return table.columns.map((h, i) => {
    const fromHeader = String(h || '').length + 4
    const sampled = table.rows
      .slice(0, 60)
      .map((r) => String(r[i] ?? '').length + 2)
    const total = table.totals?.[i]
    const fromTotal = total === undefined ? 0 : String(total).length + 2
    return Math.min(48, Math.max(10, fromHeader, fromTotal, ...sampled))
  })
}

/**
 * Build the workbook without touching the DOM — exposed for tests and for
 * callers that want to upload the blob instead of downloading it.
 */
export async function buildReportExcel(
  opts: ReportPdfOptions,
): Promise<{ blob: Blob; rowCount: number }> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Syasyah Samaj'
  wb.created = new Date()
  wb.modified = new Date()

  const sheetName = sanitizeSheetName(opts.title)
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 0 }],
  })

  // Widest table decides the sheet's column count (Excel needs contiguous columns).
  const tableWidth = Math.max(
    2,
    ...opts.tables.map((t) => t.columns.length),
    ...(opts.meta || []).map(() => 2),
  )
  ws.columns = Array.from({ length: tableWidth }, (_, i) => ({
    width: i === 0 ? 34 : 18,
  }))

  let r = 1
  let rowCount = 0

  const titleCell = ws.getCell(r, 1)
  titleCell.value = opts.title
  titleCell.font = { bold: true, size: 14 }
  titleCell.numFmt = TEXT_FMT
  r += 1

  if (opts.subtitle) {
    const sub = ws.getCell(r, 1)
    sub.value = opts.subtitle
    sub.font = { italic: true, size: 10, color: { argb: 'FF555555' } }
    sub.numFmt = TEXT_FMT
    r += 1
  }
  r += 1

  // Meta block: label in A, value in B, both text-locked (dates, fiscal years).
  for (const [label, value] of opts.meta || []) {
    writeCell(ws.getCell(r, 1), label, { bold: true })
    writeCell(ws.getCell(r, 2), value)
    r += 1
  }
  if ((opts.meta || []).length) r += 1

  for (const table of opts.tables) {
    const width = Math.max(1, table.columns.length)

    if (table.title) {
      const sectionCell = ws.getCell(r, 1)
      sectionCell.value = table.title
      sectionCell.font = { bold: true, size: 11 }
      sectionCell.numFmt = TEXT_FMT
      if (width > 1) ws.mergeCells(r, 1, r, width)
      r += 1
    }

    const headerRow = ws.getRow(r)
    table.columns.forEach((h, i) => {
      writeCell(headerRow.getCell(i + 1), h, { bold: true })
    })
    styleHeaderRow(headerRow, width)
    r += 1

    for (const row of table.rows) {
      const dataRow = ws.getRow(r)
      for (let i = 0; i < width; i++) {
        writeCell(dataRow.getCell(i + 1), row[i] ?? '')
      }
      rowCount += 1
      r += 1
    }

    if (table.totals && table.totals.length) {
      const totalRow = ws.getRow(r)
      table.totals.forEach((v, i) => {
        writeCell(totalRow.getCell(i + 1), v ?? '', { bold: true })
        totalRow.getCell(i + 1).border = { top: { style: 'thin' } }
      })
      r += 1
    }

    r += 1 // spacer between tables
  }

  // Closing lines (net profit, grand total, …).
  for (const line of opts.foot || []) {
    writeCell(ws.getCell(r, 1), line.label, { bold: true })
    writeCell(ws.getCell(r, 2), line.value, { bold: true })
    r += 1
  }

  // Freeze below the title + meta block so long reports stay readable.
  const headerOffset = 1 + (opts.subtitle ? 1 : 0) + 2 + (opts.meta || []).length
  ws.views = [{ state: 'frozen', ySplit: headerOffset }]

  // ── _Reference sheet: code ↔ name, for audit and round-trip ──
  const refs: ReportRef[] = opts.refs || []
  if (refs.length) {
    const refSheet = wb.addWorksheet('_Reference', {
      views: [{ state: 'frozen', ySplit: 1 }],
    })
    refSheet.columns = [
      { header: 'Code', key: 'code', width: 22 },
      { header: 'Name', key: 'name', width: 48 },
      { header: 'Kind', key: 'kind', width: 16 },
    ]
    styleHeaderRow(refSheet.getRow(1), 3)
    const seen = new Set<string>()
    for (const ref of refs) {
      const key = `${ref.kind || ''}|${ref.code}|${ref.name}`
      if (seen.has(key)) continue
      seen.add(key)
      const row = refSheet.addRow({})
      writeCell(row.getCell(1), ref.code)
      writeCell(row.getCell(2), ref.name)
      writeCell(row.getCell(3), ref.kind || '')
    }
  }

  const buffer = await wb.xlsx.writeBuffer()
  return { blob: new Blob([buffer], { type: BLOB_TYPE }), rowCount }
}

/** `balance-sheet.pdf` → `balance-sheet.xlsx` */
export function excelFilename(filename: string): string {
  const base = String(filename || 'report')
  return /\.pdf$/i.test(base) ? base.replace(/\.pdf$/i, '.xlsx') : `${base}.xlsx`
}

/** Download the report as `.xlsx`. Same options object as `exportReportPdf`. */
export async function exportReportExcel(opts: ReportPdfOptions): Promise<void> {
  const { blob } = await buildReportExcel(opts)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = excelFilename(opts.filename)
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Row counts above this make a synchronous workbook build visibly slow. */
export const LARGE_REPORT_ROWS = 20000
