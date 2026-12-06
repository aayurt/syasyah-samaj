/**
 * Daybooks — voucher-line table search + column sort.
 *
 * Pins the behaviour added to the register:
 *  - the SearchBox narrows the voucher lines (no / narration / account / type)
 *  - clicking a header sorts, and "Date" starts descending
 *  - CSV export uses the same filtered + sorted rows the table shows
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import Daybooks from './Daybooks'

const apiMock = vi.hoisted(() => vi.fn())
const csvMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', () => ({
  api: apiMock,
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  fmt: (n: number | undefined | null) =>
    (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}))
vi.mock('../lib/csv', () => ({ downloadCsv: csvMock }))
vi.mock('../lib/pdf', () => ({ exportReportPdf: vi.fn() }))
vi.mock('../lib/tenant', () => ({
  useTenant: () => ({ tenantId: '', tenants: [], isCentral: false, isIllaka: false }),
  useTenantQuery: () => ({}),
}))
vi.mock('../lib/calendar', () => ({
  useCalendar: () => ({
    calendarType: 'AD',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
    formatDate: (d: string | null | undefined) => (d ? d.slice(0, 10) : ''),
    formatDateTime: (d: string | null | undefined) => (d ? d.slice(0, 10) : ''),
    formatTime: () => '',
    update: vi.fn(),
  }),
}))
vi.mock('../lib/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/i18n')>()
  return { ...actual, useT: () => (key: string, fallback?: string) => fallback ?? key }
})

const ROWS = [
  {
    id: 1, date: '2026-04-01', narration: 'Membership dues', accountName: 'Cash',
    debit: 500, credit: 0, docId: 10, docNumber: 'RCP-001', docType: 'receipt-voucher',
  },
  {
    id: 2, date: '2026-04-03', narration: 'Rent paid', accountName: 'Rent Expense',
    debit: 0, credit: 1200, docId: 11, docNumber: 'PV-002', docType: 'payment-voucher',
  },
  {
    id: 3, date: '2026-04-02', narration: 'Hall booking', accountName: 'Hall Income',
    debit: 300, credit: 0, docId: 12, docNumber: 'INV-003', docType: 'sales-invoice',
  },
]

beforeEach(() => {
  apiMock.mockReset()
  csvMock.mockReset()
  apiMock.mockImplementation((path: string) =>
    path === '/journal-entries/daybook'
      ? Promise.resolve({
          type: 'all',
          rows: ROWS,
          totals: { debit: 800, credit: 1200 },
          closingBalance: 0,
        })
      : Promise.resolve({}),
  )
})

/** Narration cell of every body row (tfoot totals excluded), in on-screen order. */
const narrations = () =>
  screen
    .getAllByRole('row')
    .filter((r) => !r.closest('tfoot') && r.querySelectorAll('td').length > 1)
    .map((r) => within(r).getAllByRole('cell')[2]?.textContent)

describe('Daybooks', () => {
  it('sorts by date descending by default and toggles on the header', async () => {
    render(<Daybooks />)
    await screen.findByText('Rent paid')

    expect(narrations()).toEqual(['Rent paid', 'Hall booking', 'Membership dues'])

    fireEvent.click(screen.getByRole('button', { name: /Date/ }))
    expect(narrations()).toEqual(['Membership dues', 'Hall booking', 'Rent paid'])

    fireEvent.click(screen.getByRole('button', { name: /Date/ }))
    expect(narrations()).toEqual(['Rent paid', 'Hall booking', 'Membership dues'])
  })

  it('searches voucher no, narration, account and type', async () => {
    render(<Daybooks />)
    await screen.findByText('Rent paid')

    const box = screen.getByPlaceholderText('Search voucher no., narration or account…')

    fireEvent.change(box, { target: { value: 'pV-002' } })
    expect(narrations()).toEqual(['Rent paid'])

    fireEvent.change(box, { target: { value: 'rent expense' } })
    expect(narrations()).toEqual(['Rent paid'])

    fireEvent.change(box, { target: { value: 'sales invoice' } })
    expect(narrations()).toEqual(['Hall booking'])

    fireEvent.change(box, { target: { value: 'nothing here' } })
    expect(screen.getByText('No entries match this search.')).toBeDefined()
  })

  it('exports the filtered rows to CSV', async () => {
    render(<Daybooks />)
    await screen.findByText('Rent paid')

    fireEvent.change(screen.getByPlaceholderText('Search voucher no., narration or account…'), {
      target: { value: 'hall' },
    })
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))

    expect(csvMock).toHaveBeenCalledTimes(1)
    const [filename, headers, rows] = csvMock.mock.calls[0]
    expect(filename).toBe('daybook-all.csv')
    expect(headers).toEqual(['Date', 'Transaction', 'Narration', 'Account', 'Debit', 'Credit', 'Running'])
    expect(rows).toEqual([['2026-04-02', 'INV-003', 'Hall booking', 'Hall Income', 300, 0, '']])
  })
})
