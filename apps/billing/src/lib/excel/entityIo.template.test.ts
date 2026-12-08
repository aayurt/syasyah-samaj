import { beforeEach, describe, expect, it, vi } from 'vitest'
import ExcelJS from 'exceljs'

const mockFetchAllDocs = vi.fn()

vi.mock('../importExport', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchAllDocs: mockFetchAllDocs,
}))

const { buildTemplate, makeTemplateRefLoader } = await import('./entityIo')

async function open(blob: Blob): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

beforeEach(() => {
  mockFetchAllDocs.mockReset()
})

describe('makeTemplateRefLoader', () => {
  it('reads values through the requested field and dedupes them', async () => {
    mockFetchAllDocs.mockResolvedValue([
      { id: 1, name: 'Cash' },
      { id: 2, name: 'Bank' },
      { id: 3, name: 'Cash' },
    ])

    const loader = makeTemplateRefLoader({ tenant: 't1' })
    const values = await loader('account-groups', 'name')

    // `name` is carried alongside so the _Refs sheet can show a readable label.
    expect(values).toEqual([
      { code: 'Cash', name: 'Cash' },
      { code: 'Bank', name: 'Bank' },
    ])
    expect(mockFetchAllDocs).toHaveBeenCalledWith('account-groups', { tenant: 't1' })
  })

  it('returns an empty list when the fetch fails, so the template still builds', async () => {
    mockFetchAllDocs.mockRejectedValue(new Error('offline'))
    const loader = makeTemplateRefLoader()
    await expect(loader('parties', 'name')).resolves.toEqual([])
  })
})

describe('buildTemplate reference dropdowns', () => {
  it('adds a hidden _Refs sheet and a dropdown on the FK column', async () => {
    const loader = vi.fn(async () => [{ code: 'Cash' }, { code: 'Bank' }])
    const wb = await open(await buildTemplate('gl-accounts', loader))

    const refs = wb.getWorksheet('_Refs')
    expect(refs).toBeTruthy()
    expect(refs!.state).toBe('hidden')

    // The first column carries the codes as text.
    expect(refs!.getRow(1).getCell(1).value).toBe('account-groups.name')
    expect(refs!.getRow(2).getCell(1).value).toBe('Cash')
    expect(refs!.getRow(2).getCell(1).numFmt).toBe('@')
    expect(refs!.getRow(3).getCell(1).value).toBe('Bank')

    // Data sheet is still first so parseEntityExcel finds it.
    expect(wb.worksheets[0].name).not.toBe('_Refs')

    // The FK column has list validation pointing at _Refs.
    const data = wb.worksheets[0]
    const headers = (data.getRow(1).values as unknown[]).map(String)
    const groupCol = headers.indexOf('Group')
    expect(groupCol).toBeGreaterThan(0)

    const cell = data.getRow(2).getCell(groupCol)
    expect(cell.dataValidation?.type).toBe('list')
    expect(cell.dataValidation?.formulae?.[0]).toContain("'_Refs'!")
    expect(cell.dataValidation?.allowBlank).toBe(true)
  })

  it('still builds a usable template when no ref loader is supplied', async () => {
    const wb = await open(await buildTemplate('gl-accounts'))
    expect(wb.worksheets[0]).toBeTruthy()
    expect(wb.getWorksheet('_Refs')).toBeUndefined()
  })

  it('keeps the data sheet first and _Meta present so import routing still works', async () => {
    const loader = vi.fn(async () => [{ code: 'Cash' }])
    const wb = await open(await buildTemplate('gl-accounts', loader))
    const names = wb.worksheets.map((w) => w.name)

    // parseEntityExcel takes the first sheet, and only skips `_Meta` — so the
    // data sheet must lead and `_Refs` must never come first.
    expect(names[0]).toBe('Chart of Accounts')
    expect(names).toContain('_Meta')
  })
})
