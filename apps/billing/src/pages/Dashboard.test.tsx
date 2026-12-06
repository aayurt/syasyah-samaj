/**
 * Dashboard — financial cockpit.
 *
 * Pins the behaviour the redesign introduced: period-scoped P&L, cash & bank
 * from ledger balances (not the deprecated openingBalance field), overdue
 * splits from aging, drafts, and a trend computed from cached entries instead
 * of one P&L request per month.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Dashboard from './Dashboard'

const apiMock = vi.hoisted(() => vi.fn())
const listMock = vi.hoisted(() => vi.fn())
const tenantState = vi.hoisted(() => ({
  tenantId: '10',
  // Parent/child shape the dashboard uses for the sub-company metric.
  tenants: [] as { id: string; type: string; parentId: string | null }[],
}))
const cache = vi.hoisted(() => ({
  'gl-accounts': [] as unknown[],
  'journal-entries': [] as unknown[],
  documents: [] as unknown[],
}))

vi.mock('../lib/api', () => ({
  api: apiMock,
  list: listMock,
  useSyncState: () => ({ cacheVersion: 0, online: true }),
  fmt: (n: number | undefined | null) =>
    (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}))

vi.mock('../lib/useCachedList', () => ({
  useCachedList: (slug: string) => ({
    docs: (cache as Record<string, unknown[]>)[slug] || [],
    setDocs: vi.fn(),
    loading: false,
    error: '',
  }),
}))

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({ tenantId: tenantState.tenantId, tenants: tenantState.tenants, isCentral: true }),
  useTenantQuery: () => ({ tenant: tenantState.tenantId }),
  isParentCompany: (tn: { type: string }) => tn.type !== 'illaka',
}))

vi.mock('../lib/fiscalYear', () => ({
  useFiscalYear: () => ({
    selectedYear: { id: 1, label: '2083-84', startDate: '2026-07-16', endDate: '2027-07-15' },
    years: [],
    loading: false,
  }),
}))

vi.mock('../lib/i18n', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
  useLang: () => ({ lang: 'en', setLang: vi.fn() }),
}))

vi.mock('../lib/calendar', () => ({
  useCalendar: () => ({
    calendarType: 'AD',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
    formatDate: (d: string | null | undefined) => d ?? '',
    formatDateTime: (d: string | null | undefined) => d ?? '',
    formatTime: (d: string | null | undefined) => d ?? '',
    update: vi.fn(),
  }),
}))

vi.mock('../lib/nepaliDate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/nepaliDate')>()),
  todayAD: () => '2026-12-01',
}))

vi.mock('../lib/importExport', () => ({ parseImportFile: vi.fn() }))
vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../components/SetupChecklist', () => ({ default: () => null }))
vi.mock('../components/DataStatus', () => ({ default: () => null }))
vi.mock('../components/ExportModal', () => ({ default: () => null }))
vi.mock('../components/ImportPreviewModal', () => ({ default: () => null }))

const ACCOUNTS = [
  { id: 1, code: '1010', name: 'Cash in Hand', type: 'asset', class: 'cash' },
  { id: 2, code: '1101', name: 'Bank Account', type: 'asset', class: 'bank' },
  { id: 3, code: '4001', name: 'Membership Income', type: 'income' },
  { id: 4, code: '5101', name: 'Salary & Wages', type: 'expense' },
]

const ENTRIES = [
  {
    id: 11,
    date: '2026-11-10',
    status: 'posted',
    narration: 'Monthly subscription',
    docNumber: 'RC-001',
    lines: [
      { account: 1, debit: 1000 },
      { account: 3, credit: 1000 },
    ],
  },
  {
    id: 12,
    date: '2026-10-05',
    status: 'posted',
    narration: 'Salary paid',
    docNumber: 'PV-001',
    lines: [
      { account: 4, debit: 400 },
      { account: 2, credit: 400 },
    ],
  },
]

const DOCUMENTS = [
  { id: 21, docType: 'receipt-voucher', status: 'draft', grossTotal: 1200 },
  { id: 22, docType: 'payment-voucher', status: 'draft', grossTotal: 300 },
]

const DEFAULTS: Record<string, unknown> = {
  '/gl-accounts/balances': {
    docs: [
      { account: { id: 1, code: '1010', name: 'Cash in Hand' }, debit: 0, credit: 0, balance: 500 },
      { account: { id: 2, code: '1101', name: 'Bank Account' }, debit: 0, credit: 0, balance: 1500 },
      { account: { id: 3, code: '4001', name: 'Membership Income' }, debit: 0, credit: 0, balance: -9000 },
    ],
  },
  '/journal-entries/profit-loss': {
    income: [],
    expense: [],
    cogs: [],
    otherExpense: [],
    incomeTotal: 0,
    cogsTotal: 1500,
    otherExpenseTotal: 2500,
    totals: {
      income: 10000,
      cogs: 1500,
      grossProfit: 8500,
      otherExpense: 2500,
      expense: 4000,
      netProfit: 6000,
    },
  },
  '/journal-entries/trial-balance': { totals: { debit: 10000, credit: 10000 }, balanced: true },
  '/documents/aging': {
    asOf: '2026-12-01',
    rows: [],
    parties: [],
    totals: { total: 800, buckets: { '0-30': 500, '31-60': 200, '61-90': 100, '90+': 0 } },
  },
}

function mockApi(overrides: Record<string, unknown> = {}) {
  apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
    if (overrides[path] !== undefined) {
      const value = overrides[path]
      return typeof value === 'function' ? (value as (o?: unknown) => unknown)(options) : value
    }
    if (path === '/documents/aging') {
      const side = options?.query?.side
      return {
        ...(DEFAULTS['/documents/aging'] as Record<string, unknown>),
        side,
        totals:
          side === 'ap'
            ? { total: 600, buckets: { '0-30': 400, '31-60': 0, '61-90': 200, '90+': 0 } }
            : { total: 800, buckets: { '0-30': 500, '31-60': 200, '61-90': 100, '90+': 0 } },
      }
    }
    return DEFAULTS[path] ?? { docs: [] }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  tenantState.tenantId = '10'
  tenantState.tenants = []
  cache['gl-accounts'] = ACCOUNTS
  cache['journal-entries'] = ENTRIES
  cache.documents = DOCUMENTS
  listMock.mockResolvedValue({ docs: [], totalDocs: 3 })
  mockApi()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  )
}

const pnlCalls = () =>
  apiMock.mock.calls.filter(([path]) => path === '/journal-entries/profit-loss')

describe('Dashboard — period-scoped KPIs', () => {
  it('requests the P&L once, scoped to the selected fiscal year', async () => {
    renderPage()
    await waitFor(() => expect(pnlCalls()).toHaveLength(1))
    expect(pnlCalls()[0][1]).toMatchObject({
      query: expect.objectContaining({ from: '2026-07-16', to: '2027-07-15', tenant: '10' }),
    })
  })

  it('shows net profit, income and expenses from the P&L totals', async () => {
    renderPage()
    expect(await screen.findByText('Net profit')).toBeInTheDocument()
    expect(await screen.findByText('6,000.00')).toBeInTheDocument() // net profit
    expect(screen.getByText('10,000.00')).toBeInTheDocument() // income
    expect(screen.getAllByText('4,000.00').length).toBeGreaterThan(0) // expenses
    expect(screen.getByText(/Net margin 60\.0%/)).toBeInTheDocument()
  })

  it('does not fall back to the deprecated openingBalance for cash', async () => {
    renderPage()
    // 500 cash + 1,500 bank from /gl-accounts/balances (KPI card + total row).
    await waitFor(() => expect(screen.getAllByText('2,000.00').length).toBeGreaterThan(0))
    expect(apiMock).toHaveBeenCalledWith('/gl-accounts/balances', expect.anything())
    const balancesCall = apiMock.mock.calls.find(([p]) => p === '/gl-accounts/balances')
    expect(JSON.stringify(balancesCall?.[1] ?? {})).not.toContain('openingBalance')
  })
})

describe('Dashboard — working capital', () => {
  it('shows receivable/payable totals with overdue amounts', async () => {
    renderPage()
    expect(await screen.findByText('Receivable')).toBeInTheDocument()
    expect(screen.getAllByText('800.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Overdue 300.00')).toBeInTheDocument() // 200 + 100
    expect(screen.getAllByText('600.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Overdue 200.00')).toBeInTheDocument()
  })

  it('counts drafts and their value', async () => {
    renderPage()
    expect(await screen.findByText('Drafts')).toBeInTheDocument()
    expect(screen.getByText('Value 1,500.00')).toBeInTheDocument()
  })
})

describe('Dashboard — trend', () => {
  it('builds the 12-month trend from cached entries without extra P&L calls', async () => {
    renderPage()
    await waitFor(() => expect(pnlCalls()).toHaveLength(1))
    // Months come from the local entries; no monthly profit-loss requests.
    expect(await screen.findByText('Revenue vs Expenses (12 months)')).toBeInTheDocument()
    expect(pnlCalls()).toHaveLength(1)
  })
})

describe('Dashboard — empty data', () => {
  it('renders empty states instead of zeros or NaN', async () => {
    cache['gl-accounts'] = ACCOUNTS
    cache['journal-entries'] = []
    cache.documents = []
    mockApi({
      '/journal-entries/profit-loss': {
        income: [],
        expense: [],
        cogs: [],
        otherExpense: [],
        incomeTotal: 0,
        cogsTotal: 0,
        otherExpenseTotal: 0,
        totals: { income: 0, cogs: 0, grossProfit: 0, otherExpense: 0, expense: 0, netProfit: 0 },
      },
      '/gl-accounts/balances': { docs: [] },
      '/documents/aging': { asOf: '2026-12-01', rows: [], parties: [], totals: { total: 0, buckets: {} } },
    })

    renderPage()
    expect(await screen.findByText('No cash or bank accounts yet.')).toBeInTheDocument()
    expect(screen.getByText('No posted entries in this window yet.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('NaN')
    expect(document.body.textContent).not.toContain('Infinity')
  })
})

describe('Dashboard — sub-company metric', () => {
  const PARENT = { id: '10', type: 'central', parentId: null as string | null }
  const BRANCHES = [
    { id: '20', type: 'illaka', parentId: '10' },
    { id: '21', type: 'illaka', parentId: '10' },
    { id: '99', type: 'illaka', parentId: '98' },
  ]

  it('shows the direct sub-company count for a parent company only', async () => {
    tenantState.tenants = [PARENT, ...BRANCHES]
    renderPage()
    const label = await screen.findByText(/Sub-companies:/)
    // Two children belong to parent 10 — not the global tenant total (3).
    expect(label.querySelector('strong')?.textContent).toBe('2')
  })

  it('hides the metric when a branch company is active', async () => {
    tenantState.tenantId = '20'
    tenantState.tenants = [PARENT, ...BRANCHES]
    renderPage()
    await screen.findByText('Net profit')
    expect(screen.queryByText(/Sub-companies:/)).not.toBeInTheDocument()
  })

  it('never lists all tenants just to count them', async () => {
    tenantState.tenants = [PARENT, ...BRANCHES]
    renderPage()
    await screen.findByText('Net profit')
    expect(listMock).not.toHaveBeenCalledWith('tenants', expect.anything())
  })
})
