/**
 * Number series — Series Number, Incremental and Status.
 *
 * Settings → Number series now owns three controls per series:
 *   • Series Number (startNumber) — the floor automatic numbering may not go
 *     below, so a company can continue a physical book at 501.
 *   • Incremental — on: each document takes the next number automatically,
 *     off: the number is typed on the voucher.
 *   • Status — Enabled/Disabled; a disabled series stops issuing automatic
 *     numbers (the posting endpoint refuses to auto-number for it).
 *
 * These tests pin the table columns, the inline enable/disable toggle and the
 * add/edit modal payloads.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LangContext } from '../lib/i18n'
import Settings from './Settings'
import { api } from '../lib/api'

vi.mock('react-router-dom', () => ({
  Link: ({ to, children, className, ...rest }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({ section: 'sequences' }),
  useNavigate: () => vi.fn(),
}))

vi.mock('../lib/api', () => ({
  api: vi.fn(() => Promise.resolve({ docs: [] })),
  fmt: (n: number) => String(n),
  protectGlobalsFields: (body: unknown) => body,
  useSyncState: () => ({ cacheVersion: 0 }),
}))

vi.mock('../lib/auth', () => ({
  authClient: {
    useSession: () => ({
      data: { user: { id: '1', email: 'demo@syasyahsamaj.com', role: 'super-admin' } },
    }),
  },
  clearCachedSession: vi.fn(),
  isAdminUser: () => true,
  isSuperAdminUser: () => true,
}))

vi.mock('../lib/nepaliDate', () => ({
  adToBsString: () => '',
  formatDate: (value: string) => value,
}))

vi.mock('../lib/calendar', () => ({
  useCalendar: () => ({ update: vi.fn() }),
}))

vi.mock('../lib/fiscalYear', () => ({
  useFiscalYear: () => ({
    years: [],
    selectedYear: {
      id: 1,
      label: '2084-85',
      startDate: '2027-07-17',
      endDate: '2028-07-15',
      status: 'open',
    },
    activeYear: null,
    selectYear: vi.fn(),
    setActiveYearOptimistic: vi.fn(),
    loading: false,
    refresh: vi.fn(),
    fyTenantId: 10,
  }),
  findOverlappingFiscalYear: () => null,
}))

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({
    tenantId: 10,
    tenants: [
      {
        id: 10,
        name: 'Illaka 8',
        code: 'SYAS-08',
        slug: 'illaka-8',
        type: 'illaka',
        parentId: 1,
        isNonProfit: false,
      },
    ],
    setTenantId: vi.fn(),
  }),
  useTenantQuery: () => ({}),
  getActiveTenantId: () => '10',
}))

vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../hooks/useTooltips', () => ({
  useTooltips: () => ({ enabled: true, setEnabled: vi.fn() }),
}))
vi.mock('../lib/importExport', () => ({ parseImportFile: vi.fn() }))
vi.mock('../components/ExportModal', () => ({ default: () => null }))
vi.mock('../components/ImportPreviewModal', () => ({ default: () => null }))
vi.mock('../components/NepaliDateInput', () => ({ default: () => null }))
vi.mock('../components/AccountSelect', () => ({ default: () => null }))
vi.mock('../components/SearchSelect', () => ({
  default: ({
    value,
    onChange,
    options,
    placeholder,
  }: {
    value: string
    onChange: (v: string) => void
    options: { value: string; label: string }[]
    placeholder?: string
  }) => (
    <select
      aria-label={placeholder ?? 'select'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">—</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}))

const SERIES = [
  {
    id: 5,
    key: 'sales-invoice:1:10',
    name: 'Sales Invoice',
    docType: 'sales-invoice',
    prefix: 'SI-',
    fiscalYear: { id: 1, label: '2084-85' },
    lastNumber: 12,
    startNumber: 501,
    incremental: true,
    status: 'enabled',
  },
  {
    id: 6,
    key: 'receipt-voucher:1:10',
    name: 'Receipt Voucher',
    docType: 'receipt-voucher',
    prefix: 'RV-',
    fiscalYear: { id: 1, label: '2084-85' },
    lastNumber: 3,
    startNumber: 1,
    incremental: false,
    status: 'disabled',
  },
]

/** Table cell by column order: 0 Name, 1 Doc Type, 2 Prefix, 3 Series #, 4 Status. */
function cellAt(row: HTMLElement, index: number): HTMLElement {
  const cells = row.querySelectorAll('td')
  expect(cells.length).toBeGreaterThan(index)
  return cells[index] as HTMLElement
}

/** Wait for a series row (table body only — the reset <select> also lists names). */
async function waitForRow(name: string): Promise<HTMLElement> {
  let row: HTMLElement | undefined
  await waitFor(() => {
    row = screen
      .getAllByRole('row')
      .find((r) => r.querySelector('td')?.textContent?.includes(name))
    expect(row).toBeTruthy()
  })
  return row as HTMLElement
}

function seriesModal(): HTMLElement {
  const heading = screen.getByRole('heading', { name: /(Add|Edit) Series/i })
  const modal = heading.closest('div.fixed')
  expect(modal).not.toBeNull()
  return modal as HTMLElement
}

function renderSection() {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: vi.fn() }}>
      <Settings />
    </LangContext.Provider>,
  )
}

/**
 * The page also lists series names inside the reset-series <select>, so rows are
 * located through the table body rather than by raw text.
 */
function seriesRow(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((r) => r.querySelector('td')?.textContent?.includes(name))
  expect(row).toBeTruthy()
  return row as HTMLElement
}

describe('Settings → Number series: series number, incremental and status', () => {
  beforeEach(() => {
    localStorage.clear()
    const apiMock = vi.mocked(api)
    apiMock.mockReset()
    apiMock.mockImplementation(async (path: string) =>
      path === '/doc-sequences' ? { docs: SERIES } : { docs: [] },
    )
  })

  it('shows the series number and enabled/disabled status for each series', async () => {
    renderSection()

    const invoiceRow = await waitForRow('Sales Invoice')
    // Series # is the floor the next number may not go below (501 beats 12+1).
    expect(cellAt(invoiceRow, 3)).toHaveTextContent('501')
    expect(within(invoiceRow).getByRole('button', { name: 'Enabled' })).toBeInTheDocument()

    const receiptRow = await waitForRow('Receipt Voucher')
    // Manual series are flagged next to their series number.
    expect(cellAt(receiptRow, 3)).toHaveTextContent('1')
    expect(cellAt(receiptRow, 3)).toHaveTextContent('manual')
    expect(within(receiptRow).getByRole('button', { name: 'Disabled' })).toBeInTheDocument()
  })

  it('disables a series through the inline status toggle', async () => {
    renderSection()

    const row = await waitForRow('Sales Invoice')
    const toggle = within(row).getByRole('button', { name: 'Enabled' })

    const apiMock = vi.mocked(api)
    apiMock.mockClear()
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/doc-sequences/5', {
        method: 'PATCH',
        body: { status: 'disabled' },
      }),
    )
  })

  it('re-enables a disabled series', async () => {
    renderSection()

    const row = await waitForRow('Receipt Voucher')
    const toggle = within(row).getByRole('button', { name: 'Disabled' })

    const apiMock = vi.mocked(api)
    apiMock.mockClear()
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/doc-sequences/6', {
        method: 'PATCH',
        body: { status: 'enabled' },
      }),
    )
  })

  it('creates a series with a start number, incremental flag and status', async () => {
    renderSection()

    await waitForRow('Sales Invoice')
    fireEvent.click(screen.getByRole('button', { name: /Add Series/i }))

    const dialog = seriesModal()
    // Series Number defaults to 1, status to Enabled, incremental to on.
    const startInput = within(dialog).getByLabelText(/Series Number/i)
    expect(startInput).toHaveValue(1)

    fireEvent.change(startInput, { target: { value: '501' } })
    fireEvent.change(within(dialog).getByLabelText(/select document type/i), {
      target: { value: 'sales-invoice' },
    })
    fireEvent.change(within(dialog).getByLabelText(/^Status$/i), { target: { value: 'disabled' } })
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: /Create Series/i }))

    const apiMock = vi.mocked(api)
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/doc-sequences',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            docType: 'sales-invoice',
            startNumber: 501,
            incremental: false,
            status: 'disabled',
          }),
        }),
      ),
    )
  })

  it('loads an existing series into the edit form', async () => {
    renderSection()

    const row = await waitForRow('Sales Invoice')
    fireEvent.click(within(row).getByRole('button', { name: /Edit/i }))

    const dialog = seriesModal()
    expect(within(dialog).getByLabelText(/Series Number/i)).toHaveValue(501)
    expect(within(dialog).getByLabelText(/^Status$/i)).toHaveValue('enabled')
    expect(within(dialog).getByRole('checkbox')).toBeChecked()
  })
})
