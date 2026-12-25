import { jsPDF } from 'jspdf'
import type { Document, DocumentLine, Party } from './types'
import { fmt } from './api'

const ORG = 'स्यस्यः धुकू'

/** True while a doc still carries an outbox `local-*` id (not yet flushed) —
 *  such a receipt is provisional and must be badged as temporary. */
export function isTemporaryReceipt(doc: Document): boolean {
  return String(doc.id ?? '').startsWith('local-')
}

/** Save a jsPDF document in a cross-platform way.
 *  iOS Safari blocks programmatic <a download> clicks (pdf.save()), so we
 *  use navigator.share() with the PDF blob — the native share sheet lets the
 *  user save to Files, AirPrint, etc. Falls back to opening in a new tab,
 *  then to the standard pdf.save() on desktop. */
function savePdf(pdf: jsPDF, filename: string) {
  const ua = navigator.userAgent
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  if (isIOS && typeof navigator.share === 'function') {
    try {
      const blob = pdf.output('blob')
      const file = new File([blob], filename, { type: 'application/pdf' })
      navigator.share({ files: [file] }).catch(() => {
        // share cancelled or not supported with files — open in new tab
        pdf.output('dataurlnewwindow')
      })
      return
    } catch {
      // output('blob') failed — fall through
    }
  }

  if (isIOS) {
    // iOS without share API — open PDF in a new tab so the user can save it
    pdf.output('dataurlnewwindow')
    return
  }

  // Desktop: standard download
  pdf.save(filename)
}
const M = 48 // left/right margin (pt)
const PAGE_H = 842 // A4 height (pt)
const PAGE_W = 595 // A4 width (pt)

/**
 * Renders a posted sales invoice to an A4 PDF (Billable-style invoice layout).
 */
export function exportInvoicePdf(doc: Document, party?: Party) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' })
  let y = 52

  const temp = isTemporaryReceipt(doc)
  const tempLabel = `TEMPORARY RECEIPT #${String(doc.id).slice(0, 14)}`
  const tempNote =
    'Provisional slip issued offline. The final voucher number will be assigned automatically once the device syncs — reprint the official copy then.'

  // Header: org name left, INVOICE right
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(18)
  pdf.setTextColor(20)
  pdf.text(ORG, M, y)
  pdf.setFontSize(11)
  pdf.setFont('helvetica', 'normal')
  pdf.text('INVOICE', PAGE_W - M, y, { align: 'right' })
  y += 14
  pdf.setFontSize(9)
  pdf.setTextColor(110)
  pdf.text(
    temp ? `Receipt #: ${tempLabel}` : `Invoice #: ${doc.number || '—'}`,
    PAGE_W - M,
    y,
    { align: 'right' },
  )
  y += 12
  pdf.text(
    `Date: ${(doc.date || '').slice(0, 10) || '—'}`,
    PAGE_W - M,
    y,
    { align: 'right' },
  )

  // Offline badge: dashed amber box marking the receipt as provisional.
  // English-only — jsPDF's standard fonts cannot render Devanagari.
  if (temp) {
    y += 16
    pdf.setDrawColor(251, 191, 36) // amber-400
    pdf.setLineWidth(1.2)
    pdf.setLineDashPattern([4, 3], 0)
    const boxH = 34
    pdf.rect(M, y, PAGE_W - M * 2, boxH)
    pdf.setLineDashPattern([], 0)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.setTextColor(180, 83, 9) // amber-700
    pdf.text(`[ ${tempLabel} ]`, M + 10, y + 14)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7.5)
    pdf.setTextColor(146, 64, 14) // amber-800
    const note = pdf.splitTextToSize(tempNote, PAGE_W - M * 2 - 20)
    pdf.text(note, M + 10, y + 25)
    y += boxH
  }

  // Bill to
  y += 30
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(9)
  pdf.setTextColor(120)
  pdf.text('BILL TO', M, y)
  y += 15
  pdf.setFontSize(11)
  pdf.setTextColor(25)
  pdf.text(party?.name || '—', M, y)
  if (party?.address) {
    y += 14
    pdf.setFontSize(9)
    pdf.setTextColor(90)
    const lines = pdf.splitTextToSize(party.address, 240)
    for (const line of lines) {
      pdf.text(line, M, y)
      y += 12
    }
  }
  if (party?.taxId) {
    y += 12
    pdf.setFontSize(9)
    pdf.setTextColor(90)
    pdf.text(`Tax ID: ${party.taxId}`, M, y)
  }

  // Line-items table
  const colX = { no: M, desc: M + 34, qty: 330, rate: 400, amount: 500 }
  y += 30
  pdf.setFillColor(241, 245, 249)
  pdf.rect(M, y - 11, PAGE_W - M * 2, 18, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8)
  pdf.setTextColor(90)
  pdf.text('#', colX.no, y)
  pdf.text('Description', colX.desc, y)
  pdf.text('Qty', colX.qty, y, { align: 'right' })
  pdf.text('Rate', colX.rate, y, { align: 'right' })
  pdf.text('Amount', colX.amount, y, { align: 'right' })
  y += 18

  const lines: DocumentLine[] = doc.lines || []
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(10)
  pdf.setTextColor(35)
  lines.forEach((line, i) => {
    if (y > PAGE_H - 120) {
      pdf.addPage()
      y = 52
    }
    pdf.text(String(i + 1), colX.no, y)
    const desc = pdf.splitTextToSize(
      line.description || '—',
      colX.qty - colX.desc - 16,
    )
    pdf.text(desc, colX.desc, y)
    y += 12 * Math.max(1, desc.length)
    if (line.qty !== undefined && line.qty !== null && line.qty !== 0) {
      pdf.text(String(line.qty), colX.qty, y - 12 * (desc.length - 1), {
        align: 'right',
      })
    }
    if (line.rate !== undefined && line.rate !== null && line.rate !== 0) {
      pdf.text(fmt(Number(line.rate)), colX.rate, y - 12 * (desc.length - 1), {
        align: 'right',
      })
    }
    pdf.text(fmt(Number(line.amount) || 0), colX.amount, y - 12 * (desc.length - 1), {
      align: 'right',
    })
    y += 8
  })

  // Totals
  y += 14
  const row = (label: string, value: number, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal')
    pdf.setFontSize(bold ? 11 : 9)
    pdf.setTextColor(bold ? 20 : 80)
    pdf.text(label, colX.rate - 60, y, { align: 'right' })
    pdf.text(fmt(value), colX.amount, y, { align: 'right' })
    y += bold ? 18 : 14
  }
  row('Net total', Number(doc.netTotal) || 0)
  if (Number(doc.taxTotal) > 0) {
    row(
      `Tax (${Number(doc.taxRate) || 0}%)`,
      Number(doc.taxTotal) || 0,
    )
  }
  row('Total', Number(doc.grossTotal) || 0, true)

  // Footer note
  if (doc.narration) {
    y += 8
    pdf.setFont('helvetica', 'italic')
    pdf.setFontSize(8)
    pdf.setTextColor(120)
    pdf.text(`Note: ${doc.narration}`, M, y)
  }

  savePdf(pdf, `${doc.number || `invoice-${doc.id}`}.pdf`)
}

// --- Generic report export (trial balance, P&L, balance sheet, daybooks) --

/** One tabular section of a report. Amount cells should be numbers; text
 * cells strings. The last column and any numeric cell are right-aligned. */
export interface PdfReportTable {
  title?: string
  columns: string[]
  rows: (string | number | null | undefined)[][]
  /** Bold summary row shown under the table with a rule above it. */
  totals?: (string | number | null | undefined)[]
  /**
   * Optional column widths in points. When provided with `wrap`, labels are
   * wrapped inside their column instead of running into the next one. The
   * widths should add up to `PAGE_W - M * 2` (499pt).
   */
  colWidths?: number[]
  /** Explicit per-column alignment; defaults to right for numbers + last col. */
  aligns?: ('left' | 'right')[]
  /** Wrap long cell text and grow rows; used by the annual statement. */
  wrap?: boolean
  /** Base font size for wrapped tables (default 8.5). */
  fontSize?: number
}

/** Alias with the same shape — `reportExcel.ts` renders these tables to .xlsx,
 *  so both exporters share one vocabulary. */
export type ReportPdfTable = PdfReportTable

/** One code ↔ name pair for a report's `_Reference` sheet (Excel only). */
export interface ReportRef {
  code: string | number
  name: string
  /** 'account' | 'party' | 'item' | … — free-form, used for grouping. */
  kind?: string
}

export interface ReportPdfOptions {
  filename: string
  title: string
  subtitle?: string
  meta?: [string, string][]
  tables: PdfReportTable[]
  /** Bold closing lines rendered under all tables (e.g. net profit). */
  foot?: { label: string; value: number }[]
  /** Optional code ↔ name listing. Written to a `_Reference` sheet by the
   *  Excel exporter and ignored by the PDF one. */
  refs?: ReportRef[]
  /** Organisation shown in the PDF header; defaults to the app's org name. */
  org?: string
}

/** Renders a report to an A4 PDF: header, meta, tables with page breaks and
 * repeated column headers, and optional closing foot lines. */
export function exportReportPdf(opts: ReportPdfOptions) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' })
  const ROW_H = 14
  const MAX_Y = PAGE_H - 56
  let y = 0

  const nextPage = () => {
    pdf.addPage()
    y = 52
  }

  const cell = (v: unknown, x: number, right: boolean) =>
    pdf.text(
      v == null || v === '' ? '' : typeof v === 'number' ? fmt(v) : String(v),
      x,
      y,
      { align: right ? 'right' : 'left' },
    )

  // Header block
  y = 52
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(16)
  pdf.setTextColor(20)
  pdf.text(opts.org || ORG, M, y)
  y += 24
  pdf.setFontSize(13)
  pdf.text(opts.title, M, y)
  y += 16
  if (opts.subtitle) {
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(10)
    pdf.setTextColor(80)
    pdf.text(opts.subtitle, M, y)
    y += 14
  }
  if (opts.meta && opts.meta.length > 0) {
    pdf.setFontSize(9)
    pdf.setTextColor(110)
    for (const [k, v] of opts.meta) {
      pdf.text(`${k}: ${v}`, M, y)
      y += 11
    }
    y += 4
  }
  pdf.setDrawColor(200)
  pdf.setLineWidth(0.8)
  pdf.line(M, y, PAGE_W - M, y)
  y += 12

  for (const table of opts.tables) {
    const n = table.columns.length
    const w = (PAGE_W - M * 2) / n
    if (table.title) {
      if (y + 18 > MAX_Y) nextPage()
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(11)
      pdf.setTextColor(20)
      pdf.text(table.title, M, y)
      y += 14
    }
    if (table.wrap) {
      // Wrapped layout: explicit widths, soft-wrapped labels, per-row heights.
      // The legacy path below is untouched so existing reports keep their
      // exact pagination.
      const fs = table.fontSize ?? 8.5
      const lineH = fs + 2.5
      const widths =
        table.colWidths && table.colWidths.length === n
          ? table.colWidths
          : Array.from({ length: n }, () => (PAGE_W - M * 2) / n)
      const xAt = (i: number) => M + widths.slice(0, i).reduce((sum, w) => sum + w, 0)
      const textOf = (v: unknown) =>
        v == null || v === '' ? '' : typeof v === 'number' ? fmt(v) : String(v)
      const alignOf = (v: unknown, i: number): 'left' | 'right' =>
        table.aligns?.[i] ?? (typeof v === 'number' || i === n - 1 ? 'right' : 'left')
      const wrapCell = (text: string, i: number) =>
        text ? (pdf.splitTextToSize(text, Math.max(8, widths[i] - 4)) as string[]) : ['']

      const headers = () => {
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(7.5)
        pdf.setTextColor(90)
        const lines = table.columns.map((c, i) => wrapCell(c, i))
        const h = Math.max(1, ...lines.map((l) => l.length)) * 9 + 6
        if (y + h > MAX_Y) nextPage()
        lines.forEach((cellLines, i) => {
          const right = table.aligns?.[i] === 'right'
          const x = right ? xAt(i) + widths[i] - 2 : xAt(i)
          cellLines.forEach((ln, li) => {
            pdf.text(ln, x, y + 7 + li * 9, { align: right ? 'right' : 'left' })
          })
        })
        y += h
        pdf.setDrawColor(220)
        pdf.setLineWidth(0.5)
        pdf.line(M, y, PAGE_W - M, y)
        y += 8
      }

      const drawRow = (
        cells: (string | number | null | undefined)[],
        bold = false,
        rule = false,
      ) => {
        pdf.setFont('helvetica', bold ? 'bold' : 'normal')
        pdf.setFontSize(fs)
        pdf.setTextColor(bold ? 20 : 40)
        const lines = cells.map((v, i) => wrapCell(textOf(v), i))
        const h = Math.max(1, ...lines.map((l) => l.length)) * lineH + 4
        if (y + h > MAX_Y) {
          nextPage()
          headers()
          pdf.setFont('helvetica', bold ? 'bold' : 'normal')
          pdf.setFontSize(fs)
          pdf.setTextColor(bold ? 20 : 40)
        }
        if (rule) {
          pdf.setDrawColor(200)
          pdf.setLineWidth(0.6)
          pdf.line(M, y - 2, PAGE_W - M, y - 2)
        }
        lines.forEach((cellLines, i) => {
          const right = alignOf(cells[i], i) === 'right'
          const x = right ? xAt(i) + widths[i] - 2 : xAt(i)
          cellLines.forEach((ln, li) => {
            pdf.text(ln, x, y + fs + li * lineH, { align: right ? 'right' : 'left' })
          })
        })
        y += h
        if (!rule) {
          pdf.setDrawColor(238)
          pdf.setLineWidth(0.3)
          pdf.line(M, y - 1, PAGE_W - M, y - 1)
        }
      }

      headers()
      table.rows.forEach((row) => drawRow(row))
      if (table.totals) drawRow(table.totals, true, true)
      y += 10
      continue
    }

    const headers = () => {
      if (y + 22 > MAX_Y) nextPage()
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(90)
      table.columns.forEach((c, i) => {
        const right = i === n - 1
        pdf.text(c, M + i * w + (right ? w : 0), y, {
          align: right ? 'right' : 'left',
        })
      })
      y += 6
      pdf.setDrawColor(220)
      pdf.setLineWidth(0.5)
      pdf.line(M, y, PAGE_W - M, y)
      y += 8
    }
    headers()
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(40)
    for (const cells of table.rows) {
      if (y + ROW_H > MAX_Y) {
        nextPage()
        headers()
      }
      cells.forEach((v, i) => {
        const right = typeof v === 'number' || i === n - 1
        cell(v, M + i * w + (right ? w : 0), right)
      })
      y += ROW_H
    }
    if (table.totals) {
      if (y + ROW_H > MAX_Y) {
        nextPage()
        headers()
      }
      pdf.setDrawColor(200)
      pdf.setLineWidth(0.6)
      pdf.line(M, y - 4, PAGE_W - M, y - 4)
      pdf.setFont('helvetica', 'bold')
      pdf.setTextColor(20)
      table.totals.forEach((v, i) => {
        const right = typeof v === 'number' || i === n - 1
        cell(v, M + i * w + (right ? w : 0), right)
      })
      y += ROW_H + 10
    }
  }

  if (opts.foot) {
    for (const line of opts.foot) {
      if (y + 20 > MAX_Y) nextPage()
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(11)
      pdf.setTextColor(20)
      pdf.text(line.label, M, y)
      pdf.text(fmt(line.value), PAGE_W - M, y, { align: 'right' })
      y += 20
    }
  }

  savePdf(pdf, opts.filename)
}

