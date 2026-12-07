/**
 * Transfers page — cross-illaka ledger + create/reverse flow.
 *
 * The page used to fetch `/accounts` (the better-auth account table), so both
 * pickers were permanently empty; these tests pin the correct collection, the
 * clearing-account preflight, the amount column and de-duplicated voided legs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Transfers from './Transfers'

const apiMock = vi.hoisted(() => vi.fn())
const tenantState = vi.hoisted(() => ({ isCentral: true }))

vi.mock('../lib/api', () => ({
  api: apiMock,
  fmt: (n: number | undefined | null) =>
    (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}))

const TENANTS = [
  { id: '1', name: 'Syasyah Samaj', code: 'SYASYAJ', type: 'central' },
  { id: '9', name: 'Illaka 7', code: 'SYAS-07', type: 'illaka' },
  { id: '10', name: 'Illaka 8', code: 'SYAS-08', type: 'illaka' },
]

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({
    isCentral: tenantState.isCentral,
    tenantId: '9',
    setTenantId: vi.fn(),
    tenants: TENANTS,
  }),
}))

vi.mock('../lib/i18n', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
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

vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../lib/csv', () => ({ downloadCsv: vi.fn() }))
vi.mock('../lib/nepaliDate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/nepaliDate')>()),
  todayAD: () => '2026-12-01',
}))

const IL_7_ACCOUNTS = {
  docs: [
    { id: 101, code: '1101', name: 'Bank Account', active: true },
    { id: 102, code: '1102', name: 'Cash on Hand', active: true },
    { id: 103, code: '1999', name: 'Inter-Illaka Clearing', active: true },
  ],
}

const IL_8_ACCOUNTS = {
  docs: [
    { id: 201, code: '1101', name: 'Bank Account', active: true },
    { id: 203, code: '1999', name: 'Inter-Illaka Clearing', active: true },
  ],
}

function leg(id: number, tenant: number, narration: string, debit: number) {
  return {
    id,
    date: '2026-11-30',
    narration,
    transferRef: 'TXF-1',
    tenant,
    lines: [
      { account: 100, credit: debit },
      { account: 103, debit },
    ],
  }
}

function mockApi(overrides: Record<string, unknown> = {}) {
  apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
    if (overrides[path] !== undefined) return overrides[path]
    if (path === '/gl-accounts') {
      return String(options?.query?.tenant) === '10' ? IL_8_ACCOUNTS : IL_7_ACCOUNTS
    }
    if (path === '/globals/billing-settings') return {}
    if (path === '/journal-entries') return { docs: [], totalDocs: 0 }
    return { docs: [] }
  })
}

function renderPage() {
  return render(
    <MemoryRouter>
      <Transfers />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  tenantState.isCentral = true
  mockApi()
})

describe('Transfers — access', () => {
  it('shows only the title to non-central users', () => {
    tenantState.isCentral = false
    renderPage()
    expect(screen.getByText('Cross-Illaka Transfers')).toBeInTheDocument()
    expect(screen.queryByLabelText('From illaka')).not.toBeInTheDocument()
  })
})

describe('Transfers — create form', () => {
  it('loads account options from gl-accounts, not the auth accounts table', async () => {
    renderPage()
    fireEvent.change(screen.getByLabelText('From illaka'), { target: { value: '9' } })

    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/gl-accounts', expect.anything()))
    expect(apiMock).not.toHaveBeenCalledWith('/accounts', expect.anything())
    const fromSelect = screen.getByLabelText(/From account/)
    expect(await within(fromSelect).findByText('1101 · Bank Account')).toBeInTheDocument()
    // The clearing account itself is never offered as a source/target.
    expect(within(fromSelect).queryByText(/Inter-Illaka Clearing/)).not.toBeInTheDocument()
  })

  it('blocks submission until an illaka has a clearing account', async () => {
    apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
      if (path === '/gl-accounts') {
        return {
          docs: [{ id: String(options?.query?.tenant) === '10' ? 201 : 101, code: '1101', name: 'Bank Account', active: true }],
        }
      }
      if (path === '/globals/billing-settings') return {}
      return { docs: [] }
    })
    renderPage()
    fireEvent.change(screen.getByLabelText('From illaka'), { target: { value: '9' } })

    expect(
      await screen.findByText(/needs an inter-illaka clearing account/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Transfer/ })).toBeDisabled()
  })

  it('validates the amount before posting', async () => {
    renderPage()
    fireEvent.change(screen.getByLabelText('From illaka'), { target: { value: '9' } })
    fireEvent.change(screen.getByLabelText('To illaka'), { target: { value: '10' } })
    await within(screen.getByLabelText(/From account/)).findByText('1101 · Bank Account')
    fireEvent.click(screen.getByRole('button', { name: /Transfer/ }))
    expect(await screen.findByText('Enter a positive amount.')).toBeInTheDocument()
    expect(apiMock).not.toHaveBeenCalledWith('/journal-entries/transfers', expect.anything())
  })

  it('posts numeric ids to the transfer endpoint', async () => {
    apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
      if (path === '/journal-entries/transfers') {
        return { message: 'ok', transferRef: 'TXF-1', amount: 1000 }
      }
      if (path === '/gl-accounts') {
        return String(options?.query?.tenant) === '10' ? IL_8_ACCOUNTS : IL_7_ACCOUNTS
      }
      if (path === '/globals/billing-settings') return {}
      if (path === '/journal-entries') return { docs: [], totalDocs: 0 }
      return { docs: [] }
    })

    renderPage()
    fireEvent.change(screen.getByLabelText('From illaka'), { target: { value: '9' } })
    fireEvent.change(screen.getByLabelText('To illaka'), { target: { value: '10' } })
    await within(screen.getByLabelText(/From account/)).findByText('1101 · Bank Account')
    fireEvent.change(screen.getByLabelText(/From account/), { target: { value: '101' } })
    fireEvent.change(screen.getByLabelText(/To account/), { target: { value: '201' } })
    fireEvent.change(screen.getByLabelText('Amount (Rs)'), { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: /Transfer/ }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/journal-entries/transfers',
        expect.objectContaining({
          method: 'POST',
          immediate: true,
          body: expect.objectContaining({
            fromTenant: 9,
            toTenant: 10,
            fromAccount: 101,
            toAccount: 201,
            amount: 1000,
          }),
        }),
      ),
    )
  })
})

describe('Transfers — ledger', () => {
  const LEGS = {
    docs: [
      leg(1, 9, '[VOID] Monthly support — outgoing', 1000),
      leg(2, 10, '[VOID] Monthly support — incoming', 1000),
      leg(3, 9, 'VOID TXF-1', 1000),
      leg(4, 10, 'VOID TXF-1', 1000),
    ],
    totalDocs: 4,
  }

  it('shows the amount and one route for a reversed transfer', async () => {
    mockApi({ '/journal-entries': LEGS })
    renderPage()

    const table = await screen.findByRole('table')
    expect(await within(table).findByText('1,000.00')).toBeInTheDocument()
    expect(within(table).getByText('Reversed')).toBeInTheDocument()
    // Two originals + two reversal legs share the ref — route must not repeat.
    expect(within(table).getAllByText(/Illaka 7/)).toHaveLength(1)
    expect(within(table).getAllByText(/Illaka 8/)).toHaveLength(1)
    // Already reversed → no reverse action offered.
    expect(within(table).queryByRole('button', { name: 'Reverse both legs' })).not.toBeInTheDocument()
  })

  it('filters rows with the search box and keeps the typed text visible', async () => {
    mockApi({ '/journal-entries': { docs: [leg(1, 9, 'Support — outgoing', 500), leg(2, 10, 'Support — incoming', 500)] } })
    renderPage()
    await screen.findByRole('table')

    const search = screen.getByPlaceholderText('Search ref, route…')
    fireEvent.change(search, { target: { value: 'nope' } })
    expect(search).toHaveValue('nope')
    expect(screen.getByText('No transfers yet.')).toBeInTheDocument()
  })

  it('reverses a posted transfer', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
      if (path === '/journal-entries/transfers/TXF-1/void') return { message: 'voided' }
      if (path === '/journal-entries') {
        return { docs: [leg(1, 9, 'Support — outgoing', 500), leg(2, 10, 'Support — incoming', 500)] }
      }
      if (path === '/globals/billing-settings') return {}
      if (path === '/gl-accounts') {
        return String(options?.query?.tenant) === '10' ? IL_8_ACCOUNTS : IL_7_ACCOUNTS
      }
      return { docs: [] }
    })

    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Reverse both legs' }))
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/journal-entries/transfers/TXF-1/void', {
        method: 'POST',
        immediate: true,
      }),
    )
    confirmSpy.mockRestore()
  })
})

describe('Transfers — import entry points', () => {
  it('labels the date field so it is reachable by name', async () => {
    renderPage()
    // The compact date input used to drop its label entirely.
    expect(await screen.findByLabelText(/^Date/)).toBeInTheDocument()
  })

  it('offers Import and AI Import next to the CSV export', async () => {
    renderPage()
    expect(await screen.findByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'AI Import' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    expect(await screen.findByRole('dialog', { name: 'Import transfers' })).toBeInTheDocument()
  })

  it('opens the AI wizard from the header', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /AI Import/ }))
    expect(
      await screen.findByRole('dialog', { name: 'Import transfers' }),
    ).toBeInTheDocument()
    expect(await screen.findByLabelText('2. Paste the JSON reply')).toBeInTheDocument()
  })
})
