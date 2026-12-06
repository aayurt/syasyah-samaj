/**
 * Aging — party search + bucketed column sort.
 *
 * Pins that sorting works on the computed bucket/total columns (not the raw
 * row order), that the search narrows parties, and that the footer stays a
 * whole-set control total even while the list below it is filtered.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Aging from './Aging'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', () => ({
  api: apiMock,
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  fmt: (n: number | undefined | null) => String(n ?? 0),
}))
vi.mock('../lib/csv', () => ({ downloadCsv: vi.fn() }))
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

const RESPONSE = {
  side: 'ar',
  asOf: '2026-12-01',
  rows: [],
  parties: [
    { party: { id: 1, name: 'Ram Shrestha' }, total: 500, buckets: { '0-30': 500, '31-60': 0, '61-90': 0, '90+': 0 } },
    { party: { id: 2, name: 'Bikash Tamang' }, total: 2500, buckets: { '0-30': 0, '31-60': 2500, '61-90': 0, '90+': 0 } },
    { party: { id: 3, name: 'Chandra Gurung' }, total: 900, buckets: { '0-30': 900, '31-60': 0, '61-90': 0, '90+': 0 } },
  ],
  totals: {
    total: 3900,
    buckets: { '0-30': 1400, '31-60': 2500, '61-90': 0, '90+': 0 },
  },
}

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation((path: string) =>
    path === '/documents/aging' ? Promise.resolve(RESPONSE) : Promise.resolve({}),
  )
})

const renderPage = () =>
  render(
    <MemoryRouter>
      <Aging />
    </MemoryRouter>,
  )

/** Party-name cell of every body row (the totals footer excluded). */
const parties = () =>
  screen
    .getAllByRole('row')
    .filter((r) => !r.closest('tfoot') && r.querySelectorAll('td').length > 1)
    .map((r) => within(r).getAllByRole('cell')[0]?.textContent ?? '')

describe('Aging', () => {
  it('sorts by Total descending by default and by party name on demand', async () => {
    renderPage()
    await screen.findByText(/Bikash Tamang/)

    expect(parties().map((p) => p.trim())).toEqual([
      'Bikash Tamang',
      'Chandra Gurung',
      'Ram Shrestha',
    ])

    fireEvent.click(screen.getByRole('button', { name: /Party/ }))
    expect(parties().map((p) => p.trim())).toEqual([
      'Bikash Tamang',
      'Chandra Gurung',
      'Ram Shrestha',
    ])

    fireEvent.click(screen.getByRole('button', { name: /31-60 days/ }))
    expect(parties()[2]).toContain('Bikash Tamang')

    fireEvent.click(screen.getByRole('button', { name: /31-60 days/ }))
    expect(parties()[0]).toContain('Bikash Tamang')
  })

  it('searches parties and keeps the whole-set totals in the footer', async () => {
    renderPage()
    await screen.findByText(/Bikash Tamang/)

    fireEvent.change(screen.getByPlaceholderText('Search party…'), { target: { value: 'gurung' } })
    expect(parties()).toHaveLength(1)
    expect(parties()[0]).toContain('Chandra Gurung')

    // Footer total is still the whole-set 3,900 — not the filtered 900.
    const footer = screen.getAllByRole('row').find((r) => r.closest('tfoot'))!
    expect(footer.textContent).toContain('3,900.00')

    fireEvent.change(screen.getByPlaceholderText('Search party…'), { target: { value: 'nobody' } })
    expect(screen.getByText('No parties match this search.')).toBeDefined()
  })
})
