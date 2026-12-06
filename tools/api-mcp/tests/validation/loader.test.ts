import { describe, expect, it } from 'vitest'
import type { ApiResult, AppClient, RequestOptions } from '../../src/http/client.js'
import { loadAccountingDataset } from '../../src/validation/load.js'

type Handler = (options: RequestOptions) => ApiResult<unknown>

const ok = (data: unknown): ApiResult<unknown> => ({ status: 200, data, headers: new Headers() })

class FakeClient {
  calls: Array<{ path: string; options: RequestOptions }> = []
  sessionCalls = 0
  private handlers = new Map<string, Handler>()

  constructor(handlers: Record<string, Handler>) {
    for (const [path, handler] of Object.entries(handlers)) this.handlers.set(path, handler)
  }

  async ensureSystemSession(): Promise<void> {
    this.sessionCalls += 1
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    this.calls.push({ path, options })
    const handler = this.handlers.get(path)
    if (!handler) return ok({ docs: [] }) as ApiResult<T>
    return handler(options) as ApiResult<T>
  }
}

function client(handlers: Record<string, Handler>): AppClient {
  return new FakeClient(handlers) as unknown as AppClient
}

function page(docs: unknown[], hasNextPage = false, totalDocs = docs.length): ApiResult<unknown> {
  return ok({ docs, hasNextPage, totalDocs, limit: 100, page: 1 })
}

const ACCOUNTS_RAW = [
  { id: 10, code: '1000', name: 'Cash', type: 'asset', class: 'cash', tenant: 1, active: true, allowManualPosting: true },
  { id: 11, code: '4000', name: 'Sales', type: 'income', tenant: 1, active: true, allowManualPosting: true },
  { id: 12, code: '1000', name: 'Other company cash', type: 'asset', class: 'cash', tenant: 2, active: true },
  { id: 13, code: '1010', name: 'Bank', type: 'asset', class: 'bank', tenant: 1, active: false, postingAllowed: false },
]

const ENTRIES_RAW = [
  {
    id: 1,
    date: '2025-05-01T00:00:00.000Z',
    status: 'posted',
    tenant: 1,
    fiscalYear: 100,
    isOpenBalanceEntry: false,
    narration: 'Cash sale',
    referenceDoc: 'INV-9',
    lines: [
      { account: 10, debit: 1130, credit: 0 },
      { account: 11, debit: 0, credit: 1000 },
    ],
  },
  {
    id: 2,
    date: '2025-05-02',
    status: 'draft',
    tenant: 1,
    fiscalYear: 100,
    lines: [
      { account: 10, debit: 10, credit: 0 },
      { account: 11, debit: 0, credit: 10 },
    ],
  },
  {
    id: 3,
    date: '2025-05-03',
    status: 'posted',
    tenant: 2,
    fiscalYear: 100,
    lines: [
      { account: 10, debit: 5, credit: 0 },
      { account: 11, debit: 0, credit: 5 },
    ],
  },
  {
    id: 4,
    date: '2025-05-04',
    status: 'posted',
    tenant: 1,
    fiscalYear: 999,
    lines: [
      { account: 10, debit: 7, credit: 0 },
      { account: 11, debit: 0, credit: 7 },
    ],
  },
]

const FY_RAW = [
  { id: 100, bs_year: 2082, label: '2082-83', startDate: '2025-04-01', endDate: '2026-03-31', status: 'active', tenant: 1 },
  { id: 999, bs_year: 2081, label: '2081-82', startDate: '2024-04-01', endDate: '2025-03-31', status: 'closed', tenant: 2 },
]

const DOCUMENTS_RAW = [
  {
    id: 50,
    docType: 'Sales-Invoice',
    date: '2025-05-10',
    status: 'posted',
    tenant: 1,
    netTotal: 1000,
    taxTotal: 130,
    grossTotal: 1130,
    party: { id: 7 },
    lines: [{ account: { id: 11 }, qty: 2, rate: 500, amount: 1000, taxRate: 13 }],
  },
  {
    id: 51,
    docType: 'purchase-invoice',
    date: '2025-06-10',
    status: 'posted',
    tenant: 1,
    netTotal: 500,
    taxTotal: 65,
    grossTotal: 565,
    taxLines: [{ nature: 'inclusive' }],
    lines: [{ account: 10, qty: 1, rate: 500, amount: 500, taxRate: 13 }],
  },
  {
    id: 52,
    docType: 'purchase-invoice',
    date: '2024-05-10',
    status: 'posted',
    tenant: 1,
    netTotal: 100,
    taxTotal: 0,
    grossTotal: 100,
    lines: [],
  },
  {
    id: 53,
    docType: 'purchase-invoice',
    date: '2025-06-11',
    status: 'posted',
    tenant: 1,
    netTotal: 100,
    taxTotal: 0,
    grossTotal: 100,
    lines: [],
  },
]

const STOCK_RAW = [
  {
    id: 60,
    item: { id: 3 },
    date: '2025-05-10',
    tenant: 1,
    qtyIn: 10,
    qtyOut: 0,
    unitCost: 40,
  },
  {
    id: 61,
    item: 3,
    date: '2025-05-11',
    tenant: 1,
    qtyIn: 0,
    qtyOut: 2,
    rate: 40,
  },
]

const FIXED_RAW = [
  {
    id: 70,
    name: 'Delivery van',
    purchaseDate: '2025-04-01',
    purchaseCost: 12000,
    salvageValue: 500,
    usefulLifeYears: 5,
    tenant: 1,
    depreciationRows: [
      { date: '2025-04-30', amount: 200, journalEntry: 1 },
      { date: '2025-05-31', amount: 200 },
    ],
  },
]

const OPENING_RAW = [
  {
    id: 80,
    account: { id: 10 },
    fiscalYear: { id: 100 },
    amount: 10000,
    status: 'Posted',
    postedJournalEntry: { id: 900 },
    tenant: 1,
  },
  { id: 81, account: 11, fiscalYear: 100, amount: -10000, status: 'draft', tenant: 1 },
]

const TAXES_RAW = [
  { id: 90, code: 'VAT13', name: 'VAT 13%', rate: 13, nature: 'additive', tenant: 1 },
  { id: 91, code: 'TDS', name: 'Withholding', rate: 1.5, nature: 'withholding', tenant: 1 },
]

const ALL_HANDLERS: Record<string, Handler> = {
  '/gl-accounts': () => page(ACCOUNTS_RAW),
  '/fiscal-years': () => page(FY_RAW),
  '/journal-entries': () => page(ENTRIES_RAW),
  '/tax-types': () => page(TAXES_RAW),
  '/documents': () => page(DOCUMENTS_RAW),
  '/stock-movements': () => page(STOCK_RAW),
  '/fixed-assets': () => page(FIXED_RAW),
  '/opening-balances': () => page(OPENING_RAW),
}

const BASE_OPTIONS = { tenantId: '1', fiscalYearId: 100 }

describe('accounting dataset loader', () => {
  it('loads every collection and filters rows of other companies', async () => {
    const fake = new FakeClient(ALL_HANDLERS)
    const dataset = await loadAccountingDataset(fake as unknown as AppClient, BASE_OPTIONS)

    expect(fake.sessionCalls).toBe(1)
    expect(dataset.tenantId).toBe('1')
    expect(dataset.accounts.map((account) => account.id)).toEqual(['10', '11', '13'])
    // Fiscal year 999 belongs to tenant 2 but entry 4 of tenant 1 posts into it,
    // so it is kept (see "keeps a fiscal year owned by the parent company").
    expect(dataset.fiscalYears.map((fy) => fy.id)).toEqual(['100', '999'])
    expect(dataset.fiscalYears[0]).toMatchObject({ id: '100', label: '2082-83', bsYear: 2082, status: 'active' })
    expect(dataset.warnings.some((warning) => warning.includes('gl-accounts: ignored 1 record'))).toBe(true)
    expect(dataset.warnings.some((warning) => warning.includes('fiscal-years: kept 1 shared record'))).toBe(true)
    expect(dataset.warnings.some((warning) => warning.includes('journal-entries: ignored 1 record'))).toBe(true)
  })

  it('keeps a fiscal year owned by the parent company when the tenant posts into it', async () => {
    // Syasyah Samaj shape: the parent owns fiscal year 1136 and the illakas post
    // into it. The app returns the parent row to a child scope; dropping it
    // leaves the child with no period to resolve and breaks live validation.
    const childEntries = [
      {
        id: 7,
        date: '2025-06-30',
        status: 'posted',
        tenant: 5,
        fiscalYear: { id: 1136 },
        lines: [
          { account: 10, debit: 25, credit: 0 },
          { account: 11, debit: 0, credit: 25 },
        ],
      },
    ]
    const handlers: Record<string, Handler> = {
      ...ALL_HANDLERS,
      '/fiscal-years': () =>
        page([
          { id: 1136, bs_year: 2081, label: '2081-82', startDate: '2024-07-16', endDate: '2025-07-15', status: 'active', tenant: 1 },
          { id: 2000, bs_year: 2080, label: '2080-81', startDate: '2023-07-16', endDate: '2024-07-15', status: 'closed', tenant: 2 },
        ]),
      '/journal-entries': () => page(childEntries),
      '/opening-balances': () => page([]),
      '/documents': () => page([]),
      '/stock-movements': () => page([]),
      '/fixed-assets': () => page([]),
    }

    const dataset = await loadAccountingDataset(client(handlers), { tenantId: '5', fiscalYearId: 1136 })

    expect(dataset.fiscalYears.map((fy) => fy.id)).toEqual(['1136'])
    expect(dataset.fiscalYears[0]).toMatchObject({ label: '2081-82', bsYear: 2081 })
    expect(dataset.warnings).toContain(
      'fiscal-years: kept 1 shared record(s) owned by the parent company because this tenant\u0027s journal entries reference them.',
    )
    expect(dataset.warnings.some((warning) => warning.includes('fiscal-years: ignored 1 record(s) belonging to unrelated companies'))).toBe(true)
    expect(dataset.entries.map((entry) => entry.id)).toEqual(['7'])
  })

  it('normalises accounts, entries and their lines', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)

    const cash = dataset.accounts.find((account) => account.id === '10')!
    expect(cash).toMatchObject({ code: '1000', name: 'Cash', type: 'asset', class: 'cash', active: true, postingAllowed: true })
    const bank = dataset.accounts.find((account) => account.id === '13')!
    expect(bank).toMatchObject({ active: false, postingAllowed: false, class: 'bank' })

    expect(dataset.entries).toHaveLength(1)
    expect(dataset.entries[0]).toMatchObject({
      id: '1',
      date: '2025-05-01T00:00:00.000Z',
      status: 'posted',
      fiscalYearId: '100',
      sourceDocument: 'INV-9',
      linesCount: 2,
      totalDebit: 1130,
      totalCredit: 1000,
    })
    // One draft (id 2), one other tenant (id 3) and one other fiscal year (id 4) are excluded.
    expect(dataset.lines.map((line) => `${line.entryId}:${line.accountId}:${line.debit}`)).toEqual(['1:10:1130', '1:11:0'])
  })

  it('includes drafts only when asked to', async () => {
    const withDrafts = await loadAccountingDataset(client(ALL_HANDLERS), { ...BASE_OPTIONS, includeDraft: true })
    expect(withDrafts.entries.map((entry) => entry.id)).toEqual(['1', '2'])
  })

  it('paginates until hasNextPage is false', async () => {
    const accountsHandler: Handler = (options) => {
      const requested = Number(options.query?.page ?? 1)
      if (requested === 1) return page([ACCOUNTS_RAW[0]], true, 3)
      return page([ACCOUNTS_RAW[1], ACCOUNTS_RAW[2]], false, 3)
    }
    const fake = new FakeClient({ ...ALL_HANDLERS, '/gl-accounts': accountsHandler })
    const dataset = await loadAccountingDataset(fake as unknown as AppClient, BASE_OPTIONS)
    expect(dataset.accounts.map((account) => account.id)).toEqual(['10', '11'])
    const accountCalls = fake.calls.filter((call) => call.path === '/gl-accounts')
    expect(accountCalls).toHaveLength(2)
    expect(accountCalls[1].options.query?.page).toBe(2)
  })

  it('normalises document totals, tax lines and flags', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)
    const [first, inclusive] = dataset.documents
    expect(first).toMatchObject({
      id: '50',
      docType: 'sales-invoice',
      partyId: '7',
      subTotal: 1000,
      taxTotal: 130,
      total: 1130,
    })
    expect(first.lines[0]).toMatchObject({
      accountId: '11',
      quantity: 2,
      rate: 500,
      taxRate: 13,
      taxAmount: 130,
      amount: 1000,
      isTaxInclusive: false,
    })
    // taxAmount was empty → recomputed from amount × rate.
    expect(inclusive.lines[0].taxAmount).toBe(57.52) // 500 − 500/1.13 (tax extracted)
    expect(inclusive.lines[0].isTaxInclusive).toBe(true)
  })

  it('filters documents and stock movements by date range', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), { ...BASE_OPTIONS, from: '2025-05-01', to: '2025-05-31' })
    expect(dataset.documents.map((doc) => doc.id)).toEqual(['50'])
    expect(dataset.stockMovements.map((row) => row.id)).toEqual(['60', '61'])
  })

  it('derives stock movement values when only a rate is given', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)
    expect(dataset.stockMovements).toHaveLength(2)
    expect(dataset.stockMovements[0]).toMatchObject({ id: '60', itemId: '3', qtyIn: 10, qtyOut: 0, rate: 40, value: 400, direction: 'in' })
    expect(dataset.stockMovements[1]).toMatchObject({ id: '61', itemId: '3', qtyIn: 0, qtyOut: 2, rate: 40, value: -80, direction: 'out' })
  })

  it('normalises fixed assets and derives opening accumulated depreciation', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)
    const asset = dataset.fixedAssets[0] as unknown as Record<string, unknown>
    expect(asset).toMatchObject({
      id: '70',
      name: 'Delivery van',
      acquisitionDate: '2025-04-01T00:00:00.000Z',
      acquisitionCost: 12000,
      residualValue: 500,
      usefulLifeYears: 5,
    })
    // Both depreciation rows are on/after the fiscal-year start (2025-04-01).
    expect(asset.openingAccumulatedDepreciation).toBe(0)
  })

  it('keeps opening-balance amounts debit-positive and their relationships', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)
    expect(dataset.openingBalances).toHaveLength(2)
    expect(dataset.openingBalances[0]).toMatchObject({
      id: '80',
      accountId: '10',
      fiscalYearId: '100',
      amount: 10000,
      status: 'posted',
      postedJournalEntry: '900',
    })
    expect(dataset.openingBalances[1].amount).toBe(-10000)
  })

  it('derives the VAT flag from tax code/name', async () => {
    const dataset = await loadAccountingDataset(client(ALL_HANDLERS), BASE_OPTIONS)
    expect(dataset.taxes.find((tax) => tax.id === '90')).toMatchObject({ name: 'VAT 13%', rate: 13, isVat: true })
    expect(dataset.taxes.find((tax) => tax.id === '91')).toMatchObject({ isVat: false })
  })

  it('records fetch failures as warnings and keeps going', async () => {
    const failing: Record<string, Handler> = {
      ...ALL_HANDLERS,
      '/documents': () => {
        throw new Error('boom')
      },
    }
    const dataset = await loadAccountingDataset(client(failing), BASE_OPTIONS)
    expect(dataset.documents).toEqual([])
    expect(dataset.warnings.some((warning) => warning.includes('Failed to load documents'))).toBe(true)
    expect(dataset.accounts.length).toBeGreaterThan(0)
  })

  it('warns when a collection is empty', async () => {
    const empty: Record<string, Handler> = {
      '/gl-accounts': () => page([]),
      '/journal-entries': () => page([]),
    }
    const dataset = await loadAccountingDataset(client(empty), BASE_OPTIONS)
    expect(dataset.warnings.some((warning) => warning.includes('no accounts were loaded'))).toBe(true)
    expect(dataset.warnings.some((warning) => warning.includes('no journal entries were loaded'))).toBe(true)
  })

  it('uses the fiscal-year boundaries as the fixed-asset opening boundary', async () => {
    const raw = {
      ...FIXED_RAW[0],
      depreciationRows: [
        { date: '2025-03-31', amount: 200 },
        { date: '2025-04-30', amount: 200 },
      ],
    }
    const dataset = await loadAccountingDataset(
      client({ ...ALL_HANDLERS, '/fixed-assets': () => page([raw]) }),
      { ...BASE_OPTIONS, fiscalYearId: 100 },
    )
    const asset = dataset.fixedAssets[0] as unknown as Record<string, unknown>
    // Only the row before 2025-04-01 counts as opening accumulated depreciation.
    expect(asset.openingAccumulatedDepreciation).toBe(200)
  })
})
