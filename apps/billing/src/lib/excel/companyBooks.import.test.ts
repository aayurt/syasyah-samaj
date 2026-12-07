/**
 * Company books import tests.
 *
 * Export a group workbook → parse it back → plan (match company, classify
 * duplicates) → import with a mocked API, asserting that every row lands in
 * its own company and that masters are written before transactions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildCompanyBooksWorkbook, buildGroupWorkbook, type BooksCompany, type CompanyDocs } from './companyBooks'
import {
  importCompanyBooks,
  parseCompanyBooks,
  planCompanyImports,
  type ParsedCompanyBooks,
} from './companyBooks.import'

const mockApi = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({
  api: mockApi,
  getEngine: () => ({ invalidate: vi.fn().mockResolvedValue(undefined) }),
}))

const PARENT: BooksCompany = { id: '686', code: 'SYAS', name: 'Syasyah Samaj', type: 'parent' }
const CHILD: BooksCompany = { id: '694', code: 'SYAS-08', name: 'Illaka 8', type: 'child' }

/** In-memory "database": tenant → slug → rows. */
let db: Record<string, Record<string, Record<string, unknown>[]>> = {}
let nextId = 1
let postOrder: string[] = []

function docsFor(label: string): CompanyDocs {
  return {
    'fiscal-years': [
      { label: '2083-84', startDate: '2026-07-16', endDate: '2027-07-15', status: 'active', isActive: true },
    ],
    'account-groups': [
      { code: 'CA', name: 'Current Assets', type: 'asset', parent: '', description: '', sortOrder: 1 },
    ],
    'gl-accounts': [
      { code: '1000', name: `Cash ${label}`, type: 'asset', class: 'cash', group: 'Current Assets', openingBalance: 0, active: true },
    ],
    parties: [
      { type: 'customer', name: `Party ${label}`, email: '', phone: '', taxId: '', address: '', openingBalance: 0, donor: false },
    ],
    documents: [
      { number: 'SI-2083-84-0001', docType: 'sales-invoice', date: '2026-04-01', party: `Party ${label}`, narration: 'April fee', status: 'draft' },
    ],
    'journal-entries': [
      { date: '2026-04-01', voucherNo: 'SI-2083-84-0001', narration: 'April fee', status: 'posted', accountCode: '1000', accountName: `Cash ${label}`, debit: 565, credit: 0, memo: '' },
    ],
  }
}

const DOCS: Record<string, CompanyDocs> = { '686': docsFor('SYAS'), '694': docsFor('SYAS-08') }

const FILE_NAME = 'books.xlsx'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function booksFile(companies: BooksCompany[] = [PARENT, CHILD], docs = DOCS): Promise<File> {
  // The page builds through buildCompanyBooksWorkbook (master layout for one).
  const blob = companies.length === 1
    ? await buildCompanyBooksWorkbook(companies, docs)
    : await buildGroupWorkbook(companies, docs, { groupName: 'Group' })
  return new File([blob], FILE_NAME, { type: XLSX })
}

function seedTenant(tenant: string, slug: string, rows: Record<string, unknown>[]) {
  db[tenant] = db[tenant] || {}
  db[tenant][slug] = rows
}

beforeEach(() => {
  db = {}
  nextId = 1
  postOrder = []
  mockApi.mockReset()
  mockApi.mockImplementation(async (path: string, options: Record<string, unknown> = {}) => {
    const method = String(options.method ?? 'GET').toUpperCase()
    const slug = path.replace(/^\//, '').split('/')[0]
    const query = (options.query ?? {}) as { tenant?: string }
    if (method === 'GET') {
      if (query.tenant) {
        return { docs: db[String(query.tenant)]?.[slug] ?? [], totalPages: 1, page: 1 }
      }
      const all = Object.values(db).flatMap((perTenant) => perTenant[slug] ?? [])
      return { docs: all, totalPages: 1, page: 1 }
    }
    // POST create — hydrate relationships the way the server's depth-1 read does.
    const body = (options.body ?? {}) as Record<string, unknown>
    const tenant = String(body.tenant ?? '')
    postOrder.push(`${tenant}:${slug}`)
    const doc: Record<string, unknown> = { ...body, id: nextId++ }
    if (slug === 'journal-entries') {
      const refId = body.referenceDoc
      const ref = (db[tenant]?.documents ?? []).find((d) => d.id === refId)
      doc.referenceDoc = ref ? { id: ref.id, number: ref.number } : null
      doc.lines = ((body.lines ?? []) as Record<string, unknown>[]).map((line) => {
        const account = (db[tenant]?.['gl-accounts'] ?? []).find((a) => a.id === line.account)
        return { ...line, account: account ? { id: account.id, code: account.code, name: account.name } : null }
      })
    }
    seedTenant(tenant, slug, [...(db[tenant]?.[slug] ?? []), doc])
    return { doc }
  })
})

describe('parseCompanyBooks', () => {
  it('reads a group workbook back into one document set per company', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    expect(parsed.format).toBe('group')
    expect(parsed.groups).toHaveLength(2)
    const parent = parsed.groups.find((g) => g.fileCompanyCode === 'SYAS')!
    const child = parsed.groups.find((g) => g.fileCompanyCode === 'SYAS-08')!
    expect(parent.fileCompanyId).toBe('686')
    expect(child.fileCompanyId).toBe('694')
    expect(child.fileCompanyName).toBe('Illaka 8')
    expect(parent.bySlug['documents']).toHaveLength(1)
    expect(String(parent.bySlug['documents'][0].number)).toBe('SI-2083-84-0001')
    expect(String(child.bySlug['parties'][0].name)).toBe('Party SYAS-08')
    expect(parent.bySlug['journal-entries']).toHaveLength(1)
    expect(parsed.orphans).toEqual([])
  })

  it('reports an FK value that exists nowhere in the file', async () => {
    const docs = structuredClone(DOCS) as Record<string, CompanyDocs>
    docs['686'].documents[0].party = 'Ghost Party'
    const parsed = await parseCompanyBooks(await booksFile([PARENT, CHILD], docs))
    expect(parsed.orphans).toHaveLength(1)
    expect(parsed.orphans[0]).toMatchObject({
      companyCode: 'SYAS',
      sheet: 'Vouchers',
      field: 'party',
      value: 'Ghost Party',
      refSheet: 'Parties',
    })
  })

  it('recognises a single-company master workbook', async () => {
    const parsed = await parseCompanyBooks(await booksFile([CHILD]))
    expect(parsed.format).toBe('single')
    expect(parsed.groups).toHaveLength(1)
    expect(parsed.groups[0].fileCompanyId).toBe('694')
    expect(String(parsed.groups[0].bySlug.documents[0].number)).toBe('SI-2083-84-0001')
  })
})

describe('planCompanyImports', () => {
  it('creates every row into an empty company', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    const plan = await planCompanyImports(parsed, [PARENT, CHILD])
    expect(plan.groups.every((g) => g.matched)).toBe(true)
    expect(plan.skippedGroups).toBe(0)
    const child = plan.groups.find((g) => g.fileCompanyCode === 'SYAS-08')!
    expect(child.targetId).toBe('694')
    expect(child.create).toBeGreaterThan(0)
    expect(child.skip).toBe(0)
    expect(child.books.map((b) => b.slug)).toContain('documents')
  })

  it('skips rows that are already in the target company', async () => {
    seedTenant('694', 'documents', [{ id: 900, number: 'SI-2083-84-0001' }])
    seedTenant('694', 'parties', [{ id: 901, name: 'Party SYAS-08' }])
    const parsed = await parseCompanyBooks(await booksFile())
    const plan = await planCompanyImports(parsed, [PARENT, CHILD])
    const child = plan.groups.find((g) => g.fileCompanyCode === 'SYAS-08')!
    const vouchers = child.books.find((b) => b.slug === 'documents')!
    expect(vouchers.create).toBe(0)
    expect(vouchers.skip).toBe(1)
    expect(vouchers.records.every((r) => r.action === 'skip')).toBe(true)
  })

  it('skips a draft voucher that has no number yet (content match)', async () => {
    // Drafts carry an empty number, so the business key is blank; they must
    // still be recognised instead of being re-created on every restore.
    seedTenant('694', 'documents', [
      { id: 950, number: '', docType: 'journal-voucher', date: '2026-12-06T00:00:00.000Z', party: 12, narration: '', status: 'draft' },
    ])
    const docs = structuredClone(DOCS) as Record<string, CompanyDocs>
    docs['694'].documents = [
      { number: '', docType: 'journal-voucher', date: '2026-12-06T00:00:00.000Z', party: 'Party SYAS-08', narration: '', status: 'draft' },
    ]
    const parsed = await parseCompanyBooks(await booksFile([PARENT, CHILD], docs))
    const plan = await planCompanyImports(parsed, [PARENT, CHILD])
    const child = plan.groups.find((g) => g.fileCompanyCode === 'SYAS-08')!
    expect(child.books.find((b) => b.slug === 'documents')!.create).toBe(0)
    expect(child.books.find((b) => b.slug === 'documents')!.skip).toBe(1)
  })

  it('matches by code when the file comes from another installation', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    const renamed = [
      { id: '77', code: 'SYAS', name: 'Parent (new install)' },
      { id: '88', code: 'SYAS-08', name: 'Illaka (new install)' },
    ]
    const plan = await planCompanyImports(parsed, renamed)
    expect(plan.groups.map((g) => g.targetId)).toEqual(['77', '88'])
  })

  it('skips a group whose company does not exist locally', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    const plan = await planCompanyImports(parsed, [PARENT])
    const orphan = plan.groups.find((g) => g.fileCompanyCode === 'SYAS-08')!
    expect(orphan.matched).toBe(false)
    expect(orphan.note).toMatch(/skipped/)
    expect(plan.skippedGroups).toBe(1)
  })

  it('falls back to the selected company for a single-company file', async () => {
    const parsed = await parseCompanyBooks(await booksFile([CHILD]))
    const plan = await planCompanyImports(parsed, [{ id: '42', code: 'OTHER', name: 'Other' }], {
      fallbackCompanyId: '42',
    })
    expect(plan.groups[0].targetId).toBe('42')
    expect(plan.groups[0].matched).toBe(true)
  })
})

describe('importCompanyBooks', () => {
  it('writes each company into its own tenant, masters before transactions', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    const plan = await planCompanyImports(parsed, [PARENT, CHILD])
    const summary = await importCompanyBooks(plan)

    expect(summary.errors).toEqual([])
    expect(db['686'].documents).toHaveLength(1)
    expect(db['694'].documents).toHaveLength(1)
    expect(String(db['694'].parties[0].name)).toBe('Party SYAS-08')
    expect(db['694'].parties[0].tenant).toBe(694)

    // Fiscal years land before vouchers for every company.
    const fy = postOrder.findIndex((p) => p.endsWith(':fiscal-years'))
    const vouchers = postOrder.findIndex((p) => p.endsWith(':documents'))
    expect(fy).toBeGreaterThanOrEqual(0)
    expect(fy).toBeLessThan(vouchers)
  })

  it('is idempotent: a second import creates nothing', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    await importCompanyBooks(await planCompanyImports(parsed, [PARENT, CHILD]))

    const replan = await planCompanyImports(parsed, [PARENT, CHILD])
    expect(replan.create).toBe(0)
    expect(replan.skip).toBeGreaterThan(0)
    const summary = await importCompanyBooks(replan)
    expect(summary.created).toBe(0)
    expect(db['694'].documents).toHaveLength(1)
  })

  it('never posts: documents keep the status from the sheet', async () => {
    const parsed = await parseCompanyBooks(await booksFile())
    await importCompanyBooks(await planCompanyImports(parsed, [PARENT, CHILD]))
    expect(db['694'].documents[0].status).toBe('draft')
  })
})

describe('parseCompanyBooks — unused helpers', () => {
  it('exposes the parsed manifest for the UI', async () => {
    const parsed: ParsedCompanyBooks = await parseCompanyBooks(await booksFile())
    expect(parsed.manifest.format).toBe('group')
    expect(parsed.missingSheets).toEqual([])
  })
})
