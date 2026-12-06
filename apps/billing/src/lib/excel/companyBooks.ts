/**
 * Company books — one Excel workbook holding a parent company and/or its
 * child companies, one sheet per book, all linked with live formulas.
 *
 * Layout (group):
 *   _Group Summary — per-company counts, debit/credit totals, a trial-balance
 *                    check and hyperlinks; below it a book × company count
 *                    matrix. Every number is a COUNTA/SUM formula pointing at
 *                    the company's sheets, so it recalculates in Excel.
 *   _Manifest      — Format=group + sheet → slug → importOrder → company, the
 *                    contract the import side reads (companyBooks.import.ts).
 *   "<CODE> · <Book>" — the canonical entity sheet for that company, written by
 *                    the same writer the single-company master workbook uses
 *                    (INDEX/MATCH display columns, SUMIF voucher totals).
 *
 * A single company keeps the master-workbook layout untouched so the existing
 * Data Management import still reads it.
 */
import ExcelJS from 'exceljs'
import { api } from '../api'
import { ENTITY_REGISTRY, type EntityExcelConfig } from './entities'
import {
  buildMasterWorkbook,
  colLetter,
  keyIndex,
  writeEntitySheet,
} from './masterWorkbook'

export const GROUP_FORMAT_VERSION = 2
export const GROUP_FORMAT = 'group'
const BLOB_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** Excel refuses sheet names longer than this. */
const SHEET_NAME_LIMIT = 31

export interface BooksCompany {
  id: string
  code: string
  name: string
  /** 'parent' companies are listed first, then their children. */
  type?: 'parent' | 'child'
  /** Id of the parent company, for child companies. */
  parentId?: string
}

export type CompanyDocs = Record<string, Record<string, unknown>[]>

export interface CompanyBooksOptions {
  /** Registry slugs to include; default every book. Referenced books are
   *  added automatically so FK formulas never point at a missing sheet. */
  books?: string[]
  groupName?: string
  exportedAt?: Date
}

/* ── Selection ─────────────────────────────────────────────────────────── */

/**
 * Expand the requested books with everything they reference (`fkLinks`) and
 * return them in import order — a Vouchers sheet needs Parties, Journal
 * Entries needs Vouchers, and so on.
 */
export function resolveBooks(slugs?: string[]): EntityExcelConfig[] {
  const wanted = new Set(slugs && slugs.length > 0 ? slugs : [...ENTITY_REGISTRY].map((e) => e.slug))
  let grew = true
  while (grew) {
    grew = false
    for (const slug of [...wanted]) {
      const cfg = ENTITY_REGISTRY.get(slug)
      for (const link of cfg?.fkLinks ?? []) {
        if (!wanted.has(link.refSlug)) {
          wanted.add(link.refSlug)
          grew = true
        }
      }
    }
  }
  return [...ENTITY_REGISTRY]
    .filter((e) => wanted.has(e.slug))
    .sort((a, b) => a.importOrder - b.importOrder)
}

/** Excel-safe sheet name: `<CODE> · <Book>`, sanitised, ≤31 chars, unique. */
export function bookSheetName(code: string, bookName: string, used: Set<string>): string {
  const safeCode = String(code || 'COMPANY').replace(/[[\]:*?/\\]/g, '-').trim()
  const safeBook = String(bookName || 'Sheet').replace(/[[\]:*?/\\]/g, '-').trim()
  const base = `${safeCode} · ${safeBook}`.slice(0, SHEET_NAME_LIMIT)
  if (!used.has(base)) {
    used.add(base)
    return base
  }
  // Truncation collisions (long codes) get a numeric suffix that still fits.
  for (let n = 2; n < 100; n++) {
    const suffix = ` ~${n}`
    const candidate = base.slice(0, SHEET_NAME_LIMIT - suffix.length) + suffix
    if (!used.has(candidate)) {
      used.add(candidate)
      return candidate
    }
  }
  throw new Error(`Cannot build a unique sheet name for ${code} · ${bookName}`)
}

/* ── Fresh reads (a backup must never contain cached rows) ─────────────── */

export async function fetchCompanyDocs(
  slug: string,
  companyId: string,
  limit = 500,
  depth = 1,
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = []
  let page = 0
  for (;;) {
    const res = await api<{ docs: Record<string, unknown>[] }>(`/${slug}`, {
      query: { limit, page, depth, tenant: companyId },
      immediate: true,
    })
    const docs = res.docs || []
    all.push(...docs)
    if (docs.length < limit) break
    page++
  }
  return all
}

/** Fetch every selected book for every company, sequentially (progress-friendly). */
export async function collectCompanyDocs(
  companies: BooksCompany[],
  books: EntityExcelConfig[],
  onProgress?: (done: number, total: number, label: string) => void,
): Promise<Record<string, CompanyDocs>> {
  const byCompany: Record<string, CompanyDocs> = {}
  const total = companies.length * books.length
  let done = 0
  for (const company of companies) {
    const docs: CompanyDocs = {}
    for (const book of books) {
      onProgress?.(done, total, `${company.code} · ${book.sheetName}`)
      docs[book.slug] = await fetchCompanyDocs(book.slug, company.id)
      done++
    }
    byCompany[company.id] = docs
  }
  onProgress?.(total, total, '')
  return byCompany
}

/* ── Workbook ──────────────────────────────────────────────────────────── */

/** Single company → master layout; a group → the linked multi-company book. */
export async function buildCompanyBooksWorkbook(
  companies: BooksCompany[],
  docsByCompany: Record<string, CompanyDocs>,
  options: CompanyBooksOptions = {},
): Promise<Blob> {
  if (companies.length === 0) throw new Error('Select at least one company to export.')
  if (companies.length === 1) {
    const company = companies[0]
    return buildMasterWorkbook(docsByCompany[company.id] ?? {}, {
      tenantName: company.name,
      companyId: company.id,
      companyCode: company.code,
    })
  }
  return buildGroupWorkbook(companies, docsByCompany, options)
}

export async function buildGroupWorkbook(
  companies: BooksCompany[],
  docsByCompany: Record<string, CompanyDocs>,
  options: CompanyBooksOptions = {},
): Promise<Blob> {
  const books = resolveBooks(options.books)
  const exportedAt = options.exportedAt ?? new Date()
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Syasyah Samaj'
  workbook.created = exportedAt
  workbook.modified = exportedAt

  // One sheet-name map per company so every formula of that company points at
  // its own prefixed sheets.
  const used = new Set<string>(['_Group Summary', '_Manifest'])
  const namesByCompany = new Map<string, Map<string, string>>()
  for (const company of companies) {
    const map = new Map<string, string>()
    for (const book of books) {
      map.set(book.slug, bookSheetName(company.code, book.sheetName, used))
    }
    namesByCompany.set(company.id, map)
  }

  buildGroupSummary(workbook, companies, books, namesByCompany, {
    groupName: options.groupName,
    exportedAt,
  })
  buildGroupManifest(workbook, companies, books, namesByCompany, {
    groupName: options.groupName,
    exportedAt,
  })

  const journalCfg = ENTITY_REGISTRY.get('journal-entries')
  for (const company of companies) {
    const names = namesByCompany.get(company.id)!
    const docs = docsByCompany[company.id] ?? {}
    const journalForCompany = journalCfg && names.get('journal-entries')
      ? { ...journalCfg, sheetName: names.get('journal-entries')! }
      : undefined
    for (const book of books) {
      writeEntitySheet(
        workbook,
        book,
        docs[book.slug] ?? [],
        names,
        journalForCompany,
        names.get(book.slug),
      )
    }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Blob([buffer], { type: BLOB_TYPE })
}

/* ── _Group Summary ────────────────────────────────────────────────────── */

function buildGroupSummary(
  workbook: ExcelJS.Workbook,
  companies: BooksCompany[],
  books: EntityExcelConfig[],
  namesByCompany: Map<string, Map<string, string>>,
  meta: { groupName?: string; exportedAt: Date },
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet('_Group Summary')
  sheet.columns = [
    { width: 34 }, // A company
    { width: 16 }, // B code
    { width: 12 }, // C type
    { width: 10 }, // D books
    { width: 14 }, // E vouchers
    { width: 16 }, // F journal lines
    { width: 18 }, // G debit
    { width: 18 }, // H credit
    { width: 14 }, // I TB check
    { width: 8 }, // J open
  ]

  const title = sheet.addRow([`${meta.groupName || 'Syasyah Samaj'} — company books (group)`])
  title.getCell(1).font = { bold: true, size: 14 }
  const metaRow = sheet.addRow([
    `${companies.length} companies · ${books.length} books each · exported ${meta.exportedAt
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')}`,
  ])
  metaRow.getCell(1).font = { color: { argb: 'FF666666' } }
  sheet.addRow([])

  const header = sheet.addRow([
    'Company',
    'Code',
    'Type',
    'Books',
    'Vouchers',
    'Journal lines',
    'Debit',
    'Credit',
    'TB check',
    'Open',
  ])
  header.font = { bold: true }

  const journalCfg = ENTITY_REGISTRY.get('journal-entries')
  const debitCol = journalCfg ? colLetter(keyIndex(journalCfg, 'debit')) : 'F'
  const creditCol = journalCfg ? colLetter(keyIndex(journalCfg, 'credit')) : 'G'
  const firstDataRow = sheet.rowCount + 1

  for (const company of companies) {
    const names = namesByCompany.get(company.id)!
    const vouchersSheet = names.get('documents')
    const journalSheet = names.get('journal-entries')
    const q = (name: string) => `'${name.replace(/'/g, "''")}'`
    const row = sheet.addRow([
      company.name,
      company.code,
      company.type === 'parent' ? 'Parent' : 'Child',
      books.length,
      vouchersSheet ? { formula: `=COUNTA(${q(vouchersSheet)}!A:A)-1` } : 0,
      journalSheet ? { formula: `=COUNTA(${q(journalSheet)}!A:A)-1` } : 0,
      journalSheet
        ? { formula: `=SUM(${q(journalSheet)}!${debitCol}:${debitCol})` }
        : 0,
      journalSheet
        ? { formula: `=SUM(${q(journalSheet)}!${creditCol}:${creditCol})` }
        : 0,
      journalSheet
        ? {
            formula: `=ROUND(SUM(${q(journalSheet)}!${debitCol}:${debitCol})-SUM(${q(journalSheet)}!${creditCol}:${creditCol}),2)`,
          }
        : 0,
      vouchersSheet ? { text: '↗', hyperlink: `#${q(vouchersSheet)}!A1` } : '',
    ])
    row.getCell(1).font = { bold: company.type === 'parent' }
  }
  const lastDataRow = sheet.rowCount

  const total = sheet.addRow([
    'Group total',
    '',
    '',
    books.length,
    { formula: `=SUM(E${firstDataRow}:E${lastDataRow})` },
    { formula: `=SUM(F${firstDataRow}:F${lastDataRow})` },
    { formula: `=SUM(G${firstDataRow}:G${lastDataRow})` },
    { formula: `=SUM(H${firstDataRow}:H${lastDataRow})` },
    { formula: `=ROUND(G${sheet.rowCount + 1}-H${sheet.rowCount + 1},2)` },
    '',
  ])
  total.font = { bold: true }

  const check = sheet.addRow(['Group trial-balance check (must be 0)', ''])
  check.getCell(1).font = { bold: true }
  sheet.getCell(check.number, 2).value = { formula: `=ROUND(I${total.number},2)` }

  /* Book × company count matrix — every cell is a cross-sheet COUNTA. */
  sheet.addRow([])
  const matrixTitle = sheet.addRow(['Records per book'])
  matrixTitle.font = { bold: true }
  const matrixHeader = sheet.addRow(['Book', ...companies.map((c) => c.code), 'Total'])
  matrixHeader.font = { bold: true }
  for (const book of books) {
    const cells: (ExcelJS.CellValue)[] = [book.sheetName]
    for (const company of companies) {
      const name = namesByCompany.get(company.id)!.get(book.slug)!
      cells.push({ formula: `=COUNTA('${name.replace(/'/g, "''")}'!A:A)-1` })
    }
    const row = sheet.addRow(cells)
    const firstCol = colLetter(2)
    const lastCol = colLetter(companies.length + 1)
    row.getCell(companies.length + 2).value = {
      formula: `=SUM(${firstCol}${row.number}:${lastCol}${row.number})`,
    }
  }

  return sheet
}

/* ── _Manifest ─────────────────────────────────────────────────────────── */

function buildGroupManifest(
  workbook: ExcelJS.Workbook,
  companies: BooksCompany[],
  books: EntityExcelConfig[],
  namesByCompany: Map<string, Map<string, string>>,
  meta: { groupName?: string; exportedAt: Date },
): void {
  const sheet = workbook.addWorksheet('_Manifest')
  sheet.columns = [
    { key: 'a', width: 24 },
    { key: 'b', width: 64 },
    { key: 'c', width: 16 },
    { key: 'd', width: 90 },
    { key: 'e', width: 18 },
  ]
  const companyList = companies.map((c) => `${c.code}=${c.id}`).join(';')
  sheet.addRow(['FormatVersion', GROUP_FORMAT_VERSION])
  sheet.addRow(['Tenant', meta.groupName || 'group'])
  sheet.addRow(['ExportedAt', meta.exportedAt.toISOString()])
  sheet.addRow(['EntityCount', companies.length * books.length])
  sheet.addRow(['Format', GROUP_FORMAT])
  sheet.addRow(['Companies', companyList])
  sheet.addRow(['CompanyNames', companies.map((c) => `${c.code}=${c.name}`).join(';')])
  sheet.addRow([])
  const header = sheet.addRow(['Sheet', 'Slug', 'ImportOrder', 'Columns', 'Company'])
  header.font = { bold: true }
  for (const company of companies) {
    const names = namesByCompany.get(company.id)!
    for (const book of books) {
      sheet.addRow([
        names.get(book.slug)!,
        book.slug,
        book.importOrder,
        book.columns.map((c) => c.key).join(','),
        company.code,
      ])
    }
  }
}

/** Parse the `CODE=ID;CODE2=ID2` manifest key. */
export function parseCompanyList(raw: unknown): { code: string; id: string; name?: string }[] {
  if (raw == null) return []
  return String(raw)
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [code, id] = pair.split('=')
      return { code: String(code ?? '').trim(), id: String(id ?? '').trim() }
    })
    .filter((c) => c.code)
}
