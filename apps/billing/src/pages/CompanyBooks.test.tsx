/**
 * Company Books page — scope selection, export download and the import flow.
 *
 * Pins:
 * - single mode exports exactly the chosen company; group mode exports the
 *   parent plus every selected child;
 * - the download filename carries the company code and today's date;
 * - the import shows a preview (rows to create vs duplicates) before writing
 *   and reports unmatched companies instead of silently dropping them;
 * - the import button is disabled when every row would be skipped.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import CompanyBooks from './CompanyBooks'

const mocks = vi.hoisted(() => ({
  collectCompanyDocs: vi.fn(),
  buildCompanyBooksWorkbook: vi.fn(),
  downloadBlob: vi.fn(),
  parseCompanyBooks: vi.fn(),
  planCompanyImports: vi.fn(),
  importCompanyBooks: vi.fn(),
  pushToast: vi.fn(),
}))

const tenantState = vi.hoisted(() => ({ tenantId: '694' as string, isCentral: true }))

const TENANTS = [
  { id: '686', code: 'SYAS', name: 'Syasyah Samaj', type: 'central', parentId: null },
  { id: '694', code: 'SYAS-08', name: 'Illaka 8', type: 'illaka', parentId: 686 },
  { id: '695', code: 'SYAS-09', name: 'Illaka 9', type: 'illaka', parentId: 686 },
]

const BOOKS = [
  { slug: 'parties', sheetName: 'Parties', importOrder: 40, kind: 'master', columns: [], dedupKeys: [] },
  { slug: 'documents', sheetName: 'Vouchers', importOrder: 100, kind: 'transaction', columns: [], dedupKeys: [] },
]

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({
    tenantId: tenantState.tenantId,
    tenants: TENANTS,
    isCentral: tenantState.isCentral,
    setTenantId: vi.fn(),
  }),
  isParentCompany: (tn: { type?: string; parentId?: string | null }) =>
    tn.type === 'central' || (!tn.parentId && tn.type !== 'illaka'),
}))

vi.mock('../lib/i18n', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}))

vi.mock('../lib/toast', () => ({ pushToast: mocks.pushToast }))

vi.mock('../lib/importExport', () => ({ downloadBlob: mocks.downloadBlob }))

vi.mock('../lib/excel/companyBooks', () => ({
  collectCompanyDocs: mocks.collectCompanyDocs,
  buildCompanyBooksWorkbook: mocks.buildCompanyBooksWorkbook,
  resolveBooks: () => BOOKS,
}))

vi.mock('../lib/excel/companyBooks.import', () => ({
  parseCompanyBooks: mocks.parseCompanyBooks,
  planCompanyImports: mocks.planCompanyImports,
  importCompanyBooks: mocks.importCompanyBooks,
}))

/** Minimal parse result: one company group with two books. */
const PARSED = {
  format: 'group',
  manifest: { version: 2, tenant: 'Group', exportedAt: '', entities: [] },
  groups: [{ fileCompanyCode: 'SYAS-08', fileCompanyId: '694', fileCompanyName: 'Illaka 8', bySlug: {} }],
  orphans: [],
  missingSheets: [],
}

const PLAN = {
  groups: [
    {
      fileCompanyCode: 'SYAS-08',
      fileCompanyName: 'Illaka 8',
      targetId: '694',
      targetLabel: 'Illaka 8 (SYAS-08)',
      matched: true,
      create: 5,
      skip: 2,
      books: [
        { slug: 'parties', label: 'Parties', rows: 3, create: 3, skip: 0, records: [] },
        { slug: 'documents', label: 'Vouchers', rows: 4, create: 2, skip: 2, records: [] },
      ],
    },
  ],
  create: 5,
  skip: 2,
  skippedGroups: 0,
}

beforeEach(() => {
  tenantState.tenantId = '694'
  tenantState.isCentral = true
  mocks.collectCompanyDocs.mockReset().mockResolvedValue({ '694': {} })
  mocks.buildCompanyBooksWorkbook.mockReset().mockResolvedValue(new Blob(['x']))
  mocks.downloadBlob.mockReset()
  mocks.parseCompanyBooks.mockReset().mockResolvedValue(PARSED)
  mocks.planCompanyImports.mockReset().mockResolvedValue(PLAN)
  mocks.importCompanyBooks.mockReset().mockResolvedValue({
    groups: [{ targetId: '694', targetLabel: 'Illaka 8 (SYAS-08)', created: 5, skipped: 2, errors: [], books: [] }],
    created: 5,
    skipped: 2,
    errors: [],
  })
  mocks.pushToast.mockReset()
})

describe('CompanyBooks — export', () => {
  it('exports only the selected company in single mode', async () => {
    render(<CompanyBooks />)
    expect(screen.getByText(/2 companies|2/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Export all books/i }))
    await waitFor(() => expect(mocks.collectCompanyDocs).toHaveBeenCalledTimes(1))

    const [companies, books] = mocks.collectCompanyDocs.mock.calls[0]
    expect(companies.map((c: { id: string }) => c.id)).toEqual(['694'])
    expect(books.map((b: { slug: string }) => b.slug)).toEqual(['parties', 'documents'])
    expect(mocks.buildCompanyBooksWorkbook).toHaveBeenCalledTimes(1)
    expect(mocks.downloadBlob.mock.calls[0][0]).toMatch(/^books_SYAS-08_\d{4}-\d{2}-\d{2}\.xlsx$/)
  })

  it('exports the parent plus its children in group mode', async () => {
    render(<CompanyBooks />)
    fireEvent.click(screen.getByRole('button', { name: 'Parent + children' }))
    await waitFor(() => expect(screen.getByText(/Illaka 9/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /Export all books/i }))
    await waitFor(() => expect(mocks.collectCompanyDocs).toHaveBeenCalledTimes(1))

    const [companies] = mocks.collectCompanyDocs.mock.calls[0]
    expect(companies.map((c: { code: string }) => c.code)).toEqual(['SYAS', 'SYAS-08', 'SYAS-09'])
    expect(mocks.downloadBlob.mock.calls[0][0]).toMatch(/^books_SYAS_/)
  })

  it('reports an export failure instead of crashing', async () => {
    mocks.buildCompanyBooksWorkbook.mockRejectedValue(new Error('boom'))
    render(<CompanyBooks />)
    fireEvent.click(screen.getByRole('button', { name: /Export all books/i }))
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith('error', 'Export failed', 'boom'),
    )
  })
})

describe('CompanyBooks — import', () => {
  it('shows the preview and writes the planned rows', async () => {
    const { container } = render(<CompanyBooks />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['x'], 'books.xlsx')
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => expect(screen.getByText(/Import preview/)).toBeTruthy())
    expect(mocks.parseCompanyBooks).toHaveBeenCalledWith(file)
    expect(screen.getByText(/5 to create · 2 duplicates/)).toBeTruthy()
    expect(screen.getByText(/Parties: 3 new/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Import 5 rows' }))
    await waitFor(() => expect(mocks.importCompanyBooks).toHaveBeenCalledWith(PLAN, expect.anything()))
    await waitFor(() => expect(screen.getByText(/5 rows created · 2 skipped/)).toBeTruthy())
    expect(mocks.pushToast).toHaveBeenCalledWith(
      'success',
      'Import complete',
      expect.stringContaining('5 rows created'),
    )
  })

  it('warns about companies that do not exist here', async () => {
    mocks.planCompanyImports.mockResolvedValue({
      ...PLAN,
      groups: [{ ...PLAN.groups[0], matched: false, targetId: undefined, note: 'No company with this id or code — skipped.' }],
      create: 0,
      skippedGroups: 1,
    })
    const { container } = render(<CompanyBooks />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'books.xlsx')] } })

    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith(
        'warning',
        'Some companies were skipped',
        expect.stringContaining('1 sheet groups'),
      ),
    )
    expect(screen.getByText(/No company with this id or code/)).toBeTruthy()
    // Nothing to write → the confirm button is disabled.
    const button = screen.getByRole('button', { name: /Import 0 rows/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('surfaces a read failure', async () => {
    mocks.parseCompanyBooks.mockRejectedValue(new Error('bad zip'))
    const { container } = render(<CompanyBooks />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'books.xlsx')] } })
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith('error', 'Could not read the file', 'bad zip'),
    )
  })
})
