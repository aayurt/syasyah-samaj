/**
 * Company books export tests.
 *
 * One workbook for a parent company and its children: `_Group Summary` (live
 * COUNTA/SUM formulas per company + a book × company matrix), `_Manifest`
 * (Format=group, one row per company-sheet) and `"<CODE> · <Book>"` sheets.
 */
import { describe, it, expect } from 'vitest'
import { Workbook } from 'exceljs'
import {
  bookSheetName,
  buildCompanyBooksWorkbook,
  buildGroupWorkbook,
  parseCompanyList,
  resolveBooks,
  type BooksCompany,
  type CompanyDocs,
} from './companyBooks'
import { ENTITY_REGISTRY } from './entities'
import { readMasterManifest } from './masterWorkbook'

const PARENT: BooksCompany = { id: '686', code: 'SYAS', name: 'Syasyah Samaj', type: 'parent' }
const CHILD: BooksCompany = { id: '694', code: 'SYAS-08', name: 'Illaka 8', type: 'child' }

function companyDocs(code: string): CompanyDocs {
  return {
    'fiscal-years': [
      { label: '2083-84', startDate: '2026-07-16', endDate: '2027-07-15', status: 'active', isActive: true },
    ],
    'account-groups': [
      { code: 'CA', name: 'Current Assets', type: 'asset', parent: '', description: '', sortOrder: 1 },
    ],
    'gl-accounts': [
      { code: '1000', name: 'Cash in Hand', type: 'asset', class: 'cash', group: 'Current Assets', openingBalance: 5000, active: true },
    ],
    parties: [
      { type: 'customer', name: `Party ${code}`, email: '', phone: '', taxId: '', address: '', openingBalance: 0, donor: false },
    ],
    documents: [
      // Deliberately the same voucher number in both companies: the sheet is
      // per company, so both must keep their own copy of the row.
      { number: 'SI-2083-84-0001', docType: 'sales-invoice', date: '2026-04-01', party: `Party ${code}`, narration: 'April fee', status: 'posted' },
    ],
    'journal-entries': [
      { date: '2026-04-01', voucherNo: 'SI-2083-84-0001', narration: 'April fee', status: 'posted', accountCode: '1000', accountName: 'Cash in Hand', debit: 565, credit: 0, memo: '' },
      { date: '2026-04-01', voucherNo: 'SI-2083-84-0001', narration: 'April fee', status: 'posted', accountCode: '4000', accountName: 'Sales', debit: 0, credit: 565, memo: '' },
    ],
  }
}

const DOCS: Record<string, CompanyDocs> = { '686': companyDocs('SYAS'), '694': companyDocs('SYAS-08') }

async function load(blob: Blob): Promise<Workbook> {
  const wb = new Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

describe('resolveBooks', () => {
  it('defaults to every book in import order', () => {
    const books = resolveBooks()
    expect(books).toHaveLength(ENTITY_REGISTRY.length)
    const orders = books.map((b) => b.importOrder)
    expect([...orders].sort((a, b) => a - b)).toEqual(orders)
  })

  it('pulls in referenced books so FK formulas never dangle', () => {
    const vouchers = resolveBooks(['documents']).map((b) => b.slug)
    expect(vouchers).toContain('parties') // party column links to Parties
    const journals = resolveBooks(['journal-entries']).map((b) => b.slug)
    expect(journals).toContain('gl-accounts') // accountCode links to the chart
    // Import order still wins: masters before transactions.
    expect(journals.indexOf('gl-accounts')).toBeLessThan(journals.indexOf('journal-entries'))
  })
})

describe('bookSheetName', () => {
  it('prefixes the company code and stays within 31 characters', () => {
    const used = new Set<string>()
    expect(bookSheetName('SYAS-08', 'Vouchers', used)).toBe('SYAS-08 · Vouchers')
    expect(bookSheetName('SYAS-08', 'Recurring Schedules', used)).toBe('SYAS-08 · Recurring Schedules')
  })

  it('truncates a long code and keeps names unique', () => {
    const used = new Set<string>()
    const long = 'SYASYAH-ILLAKA-NUMBER-EIGHT'
    const a = bookSheetName(long, 'Recurring Schedules', used)
    const b = bookSheetName(long, 'Recurring Schedules', used)
    expect(a.length).toBeLessThanOrEqual(31)
    expect(b.length).toBeLessThanOrEqual(31)
    expect(a).not.toBe(b)
    expect(b).toMatch(/~\d$/)
  })

  it('replaces characters Excel rejects', () => {
    const used = new Set<string>()
    expect(bookSheetName('A/B', 'Chart [2019]', used)).toBe('A-B · Chart -2019-')
  })
})

describe('buildGroupWorkbook — structure', () => {
  it('writes _Group Summary, _Manifest, then every company’s books', async () => {
    const wb = await load(await buildGroupWorkbook([PARENT, CHILD], DOCS, { groupName: 'Group' }))
    const names = wb.worksheets.map((w) => w.name)
    expect(names[0]).toBe('_Group Summary')
    expect(names[1]).toBe('_Manifest')
    expect(names[2]).toBe('SYAS · Fiscal Years')
    expect(names).toContain('SYAS-08 · Vouchers')
    expect(names).toHaveLength(2 + 2 * ENTITY_REGISTRY.length)
    for (const name of names) expect(name.length).toBeLessThanOrEqual(31)
  })

  it('keeps the same voucher number in each company’s own sheet', async () => {
    const wb = await load(await buildGroupWorkbook([PARENT, CHILD], DOCS))
    const parent = wb.getWorksheet('SYAS · Vouchers')!
    const child = wb.getWorksheet('SYAS-08 · Vouchers')!
    expect(String(parent.getCell('A2').value)).toBe('SI-2083-84-0001')
    expect(String(child.getCell('A2').value)).toBe('SI-2083-84-0001')
    // Party column resolves per company.
    expect(String(parent.getCell('D2').value)).toBe('Party SYAS')
    expect(String(child.getCell('D2').value)).toBe('Party SYAS-08')
  })

  it('links the summary to the company sheets with formulas', async () => {
    const wb = await load(await buildGroupWorkbook([PARENT, CHILD], DOCS))
    const summary = wb.getWorksheet('_Group Summary')!
    const formulas: string[] = []
    summary.eachRow((row) =>
      row.eachCell((cell) => {
        const v = cell.value as { formula?: string } | null
        if (v && typeof v === 'object' && v.formula) formulas.push(v.formula)
      }),
    )
    expect(formulas.some((f) => f.includes("COUNTA('SYAS · Vouchers'!A:A)-1"))).toBe(true)
    expect(formulas.some((f) => f.includes("COUNTA('SYAS-08 · Vouchers'!A:A)-1"))).toBe(true)
    // Every referenced sheet actually exists in the workbook.
    const referenced = [...new Set(formulas.flatMap((f) => f.match(/'([^']+)'!/g) ?? []))]
      .map((m) => m.slice(1, -2))
    for (const name of referenced) expect(wb.getWorksheet(name)).toBeDefined()
    // Per-company TB check + a group total row.
    expect(formulas.some((f) => f.includes('ROUND('))).toBe(true)
  })

  it('lists every company-sheet pair in the manifest with its company code', async () => {
    const wb = await load(await buildGroupWorkbook([PARENT, CHILD], DOCS))
    const manifest = readMasterManifest(wb)
    expect(manifest.format).toBe('group')
    expect(manifest.entities).toHaveLength(2 * ENTITY_REGISTRY.length)
    expect(new Set(manifest.entities.map((e) => e.company))).toEqual(new Set(['SYAS', 'SYAS-08']))
    const sheet = wb.getWorksheet('_Manifest')!
    const kv: Record<string, string> = {}
    sheet.eachRow((row) => {
      const k = String(row.getCell(1).value ?? '')
      if (k && k !== 'Sheet') kv[k] = String(row.getCell(2).value ?? '')
    })
    expect(kv.Format).toBe('group')
    expect(parseCompanyList(kv.Companies)).toEqual([
      { code: 'SYAS', id: '686' },
      { code: 'SYAS-08', id: '694' },
    ])
    expect(kv.CompanyNames).toContain('Illaka 8')
  })

  it('only writes the selected books (plus their dependencies)', async () => {
    const wb = await load(
      await buildGroupWorkbook([PARENT, CHILD], DOCS, { books: ['documents'] }),
    )
    const names = wb.worksheets.map((w) => w.name)
    expect(names).toContain('SYAS · Vouchers')
    expect(names).not.toContain('SYAS · Bank Statements')
    expect(names).toContain('SYAS · Parties') // dependency of Vouchers
  })
})

describe('buildCompanyBooksWorkbook — single company', () => {
  it('keeps the master layout and records the company in the manifest', async () => {
    const wb = await load(await buildCompanyBooksWorkbook([CHILD], DOCS))
    const names = wb.worksheets.map((w) => w.name)
    expect(names[0]).toBe('_Index')
    expect(names[1]).toBe('_Manifest')
    expect(names).toContain('Vouchers') // unprefixed, master layout
    const manifest = readMasterManifest(wb)
    expect(manifest.version).toBe(1)
    expect(manifest.companyId).toBe('694')
    expect(manifest.companyCode).toBe('SYAS-08')
  })

  it('refuses an empty selection', async () => {
    await expect(buildCompanyBooksWorkbook([], {})).rejects.toThrow(/Select at least one company/)
  })
})
