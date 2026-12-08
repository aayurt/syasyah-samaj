import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { buildReportExcel, excelFilename, sanitizeSheetName } from './reportExcel'
import type { ReportPdfOptions } from './pdf'

/** Read a workbook blob back so assertions run against real cell values. */
async function open(blob: Blob): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

const codes = ['0012', '0007', '0042']

function opts(over: Partial<ReportPdfOptions> = {}): ReportPdfOptions {
  return {
    filename: 'trial-balance.pdf',
    title: 'Trial Balance',
    subtitle: 'As at 2081-05-15',
    meta: [['Fiscal Year', '2081/082']],
    tables: [
      {
        title: 'Assets',
        columns: ['Code', 'Account', 'Debit'],
        rows: [
          ['0012', 'Cash', 1234.5],
          ['0007', 'Bank', 987654.25],
        ],
        totals: ['', 'Total', 988888.75],
      },
    ],
    ...over,
  }
}

describe('sanitizeSheetName', () => {
  it('replaces the characters Excel forbids instead of gluing words together', () => {
    // Words separated by a forbidden char stay separated.
    expect(sanitizeSheetName('a:b\\c/d?e*f[g]h')).toBe('a b c d e f g h')
    expect(sanitizeSheetName('Party: Ledger')).toBe('Party Ledger')
  })

  it('truncates to the 31-character limit', () => {
    expect(sanitizeSheetName('x'.repeat(50))).toHaveLength(31)
  })

  it('keeps Devanagari titles intact', () => {
    expect(sanitizeSheetName('परीक्षण सन्तुलन')).toBe('परीक्षण सन्तुलन')
  })

  it('falls back when the name is empty after stripping', () => {
    expect(sanitizeSheetName('', 'Report')).toBe('Report')
  })
})

describe('excelFilename', () => {
  it('swaps a .pdf suffix for .xlsx', () => {
    expect(excelFilename('trial-balance.pdf')).toBe('trial-balance.xlsx')
  })

  it('appends .xlsx when there is no extension', () => {
    expect(excelFilename('trial-balance')).toBe('trial-balance.xlsx')
  })
})

describe('buildReportExcel', () => {
  it('writes the title, meta and table into one sheet', async () => {
    const { blob, rowCount } = await buildReportExcel(opts())
    const wb = await open(blob)
    const ws = wb.worksheets[0]

    expect(ws.name).toBe('Trial Balance')
    expect(rowCount).toBe(2)

    const text = ws
      .getColumn(1)
      .values!.filter((v) => typeof v === 'string')
      .join('|')
    expect(text).toContain('Trial Balance')
    expect(text).toContain('Fiscal Year')
    expect(text).toContain('Assets')
  })

  it('keeps identifier columns as text so leading zeros and PANs survive', async () => {
    const { blob } = await buildReportExcel(opts())
    const ws = (await open(blob)).worksheets[0]

    let codeCells = 0
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === 'string' && codes.includes(cell.value)) {
          codeCells += 1
          expect(cell.numFmt).toBe('@')
          expect(cell.type).toBe(ExcelJS.ValueType.String)
        }
      })
    })
    expect(codeCells).toBe(2)
  })

  it('keeps a 12-digit PAN as text instead of scientific notation', async () => {
    const { blob } = await buildReportExcel(
      opts({
        tables: [
          {
            columns: ['PAN', 'Party'],
            rows: [['301234567890', 'Ram Shrestha']],
          },
        ],
      }),
    )
    const ws = (await open(blob)).worksheets[0]

    let found = false
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return
      row.eachCell((cell) => {
        if (cell.value === '301234567890') {
          found = true
          expect(cell.numFmt).toBe('@')
        }
        // Excel must not have reinterpreted it as a number.
        expect(cell.value).not.toBe(301234567890)
      })
    })
    expect(found).toBe(true)
  })

  it('formats amounts as numbers with a thousands separator', async () => {
    const { blob } = await buildReportExcel(opts())
    const ws = (await open(blob)).worksheets[0]

    let amountCells = 0
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === 'number') {
          amountCells += 1
          expect(cell.numFmt).toBe('#,##0.00')
        }
      })
    })
    expect(amountCells).toBeGreaterThanOrEqual(3) // two rows + totals
  })

  it('writes BS dates as strings, never as Date objects', async () => {
    const { blob } = await buildReportExcel(
      opts({
        tables: [{ columns: ['Date', 'Narration'], rows: [['2081-05-15', 'Opening entry']] }],
      }),
    )
    const ws = (await open(blob)).worksheets[0]

    ws.eachRow((row) => {
      row.eachCell((cell) => {
        expect(cell.value).not.toBeInstanceOf(Date)
      })
    })
  })

  it('renders each table section in order with its own header row', async () => {
    const { blob, rowCount } = await buildReportExcel(
      opts({
        tables: [
          { title: 'Income', columns: ['Account', 'Amount'], rows: [['Sales', 100]] },
          { title: 'Expenses', columns: ['Account', 'Amount'], rows: [['Rent', 40], ['Salary', 60]] },
        ],
      }),
    )
    const ws = (await open(blob)).worksheets[0]

    expect(rowCount).toBe(3)

    const labels: string[] = []
    ws.eachRow((row) => {
      const v = row.getCell(1).value
      if (typeof v === 'string') labels.push(v)
    })
    expect(labels.indexOf('Income')).toBeLessThan(labels.indexOf('Expenses'))
    expect(labels).toContain('Sales')
    expect(labels).toContain('Rent')
  })

  it('writes the foot lines', async () => {
    const { blob } = await buildReportExcel(
      opts({ foot: [{ label: 'Net Profit', value: 4242.42 }] }),
    )
    const ws = (await open(blob)).worksheets[0]

    const labels: string[] = []
    ws.eachRow((row) => {
      const v = row.getCell(1).value
      if (typeof v === 'string') labels.push(v)
    })
    expect(labels).toContain('Net Profit')
  })

  it('writes a _Reference sheet of unique codes and names', async () => {
    const { blob } = await buildReportExcel(
      opts({
        refs: [
          { code: '0012', name: 'Cash', kind: 'account' },
          { code: '0007', name: 'Bank', kind: 'account' },
          { code: '0012', name: 'Cash', kind: 'account' }, // duplicate
          { code: '301234567890', name: 'Ram Shrestha', kind: 'party' },
        ],
      }),
    )
    const wb = await open(blob)
    const ref = wb.getWorksheet('_Reference')
    expect(ref).toBeTruthy()

    const rows: string[] = []
    ref!.eachRow((row) => {
      const v = row.getCell(1).value
      if (typeof v === 'string') rows.push(v)
    })
    // header + 3 unique refs (the duplicate is collapsed)
    expect(rows).toEqual(['Code', '0012', '0007', '301234567890'])

    // Codes stay text in the reference sheet too.
    ref!.eachRow((row, n) => {
      if (n > 1) expect(row.getCell(1).numFmt).toBe('@')
    })
  })

  it('produces a valid workbook with headers only when the report is empty', async () => {
    const { blob, rowCount } = await buildReportExcel(
      opts({ tables: [{ title: 'Assets', columns: ['Code', 'Account', 'Debit'], rows: [] }] }),
    )
    expect(rowCount).toBe(0)

    const ws = (await open(blob)).worksheets[0]
    const labels: string[] = []
    ws.eachRow((row) => {
      const v = row.getCell(1).value
      if (typeof v === 'string') labels.push(v)
    })
    expect(labels).toContain('Assets')
    expect(labels).toContain('Code')
  })
})
