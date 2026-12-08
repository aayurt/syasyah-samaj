import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import {
  buildExportCsv,
  buildExportExcel,
  collectReferenceWarnings,
  parseCsvText,
  parseExcelFile,
} from './importExport'

/** Build a workbook by hand so we control exactly which cells are numeric. */
async function workbookBlob(rows: (string | number)[][]): Promise<File> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Chart of Accounts')
  rows.forEach((r) => ws.addRow(r))
  const buf = await wb.xlsx.writeBuffer()
  return new File([buf], 'codes.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

const accounts = [
  { code: '0012', name: 'Cash', openingBalance: 1200.5 },
  { code: '0007', name: 'Bank', openingBalance: 3400 },
]

describe('reference codes survive the CSV round-trip', () => {
  it('keeps a leading zero in an identifier column', async () => {
    const blob = buildExportCsv(accounts)
    const text = await blob.text()
    const back = parseCsvText(text)

    expect(back[0].code).toBe('0012')
    expect(typeof back[0].code).toBe('string')
  })
})

describe('reference codes survive the Excel round-trip', () => {
  it('writes identifiers as text so Excel cannot eat the leading zero', async () => {
    const blob = await buildExportExcel('gl-accounts', accounts)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    const ws = wb.worksheets[0]

    expect(ws.getColumn(1).numFmt).toBe('@')

    const values = ws
      .getColumn(1)
      .values.filter((v) => typeof v === 'string' && v !== 'code')
    expect(values).toEqual(['0012', '0007'])
  })

  it('parses back to the original strings', async () => {
    const blob = await buildExportExcel('gl-accounts', accounts)
    const file = new File([await blob.arrayBuffer()], 'gl-accounts.xlsx')
    const { docs } = await parseExcelFile<Record<string, unknown>>(file)

    expect(docs.map((d) => d.code)).toEqual(['0012', '0007'])
  })

  it('does not text-lock numeric amount columns', async () => {
    const blob = await buildExportExcel('gl-accounts', accounts)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    const ws = wb.worksheets[0]

    // openingBalance is the third column and is numeric.
    expect(ws.getColumn(3).numFmt).not.toBe('@')
    expect(ws.getRow(2).getCell(3).value).toBe(1200.5)
  })
})

describe('collectReferenceWarnings', () => {
  it('flags a reference column that arrived as a number', () => {
    const warnings = collectReferenceWarnings(['code', 'name'], [
      { code: 12, name: 'Cash' },
      { code: 7, name: 'Bank' },
    ])

    expect(warnings).toHaveLength(1)
    expect(warnings[0].column).toBe('code')
    expect(warnings[0].value).toBe(12)
    expect(warnings[0].code).toBe('numeric-code')
    expect(warnings[0].message).toContain('leading zeros')
  })

  it('explains precision loss for a value Excel has already rounded', () => {
    const warnings = collectReferenceWarnings(['pan'], [{ pan: 301234567890 }])
    expect(warnings[0].message).toContain('rounded')
  })

  it('leaves non-reference columns and real numbers alone', () => {
    const warnings = collectReferenceWarnings(['openingBalance', 'name'], [
      { openingBalance: 1200.5, name: 'Cash' },
    ])
    expect(warnings).toEqual([])
  })

  it('reports each column once, not once per row', () => {
    const warnings = collectReferenceWarnings(['code'], [{ code: 1 }, { code: 2 }, { code: 3 }])
    expect(warnings).toHaveLength(1)
  })

  it('is a no-op when the codes are already strings', () => {
    expect(collectReferenceWarnings(['code'], [{ code: '0012' }])).toEqual([])
  })
})

describe('parseExcelFile surfaces numeric-reference warnings', () => {
  it('warns when a code column was typed as a number', async () => {
    const file = await workbookBlob([
      ['Code', 'Name', 'Opening Balance'],
      [12, 'Cash', 1200],
      [7, 'Bank', 3400],
    ])

    const parsed = await parseExcelFile<Record<string, unknown>>(file)

    expect(parsed.warnings).toBeTruthy()
    expect(parsed.warnings![0].column).toBe('code')
    expect(parsed.warnings![0].code).toBe('numeric-code')
  })

  it('stays silent for a clean file', async () => {
    const file = await workbookBlob([
      ['Code', 'Name', 'Opening Balance'],
      ['0012', 'Cash', 1200],
    ])

    const parsed = await parseExcelFile<Record<string, unknown>>(file)
    expect(parsed.warnings).toBeUndefined()
  })
})
