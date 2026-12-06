/**
 * Audit Log — search, column sort and the expandable diff panels.
 *
 * The diff panel is keyed by entry id, so it has to survive the rows being
 * filtered/filtered again or re-ordered by a header click. Pinned here because
 * the page previously rendered diffs straight off the unsorted `logs` array.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import AuditLog from './AuditLog'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', () => ({
  api: apiMock,
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  fmt: (n: number | undefined | null) => String(n ?? 0),
}))
vi.mock('../lib/csv', () => ({ downloadCsv: vi.fn() }))
vi.mock('../lib/tenant', () => ({
  useTenant: () => ({ tenantId: '', tenants: [], isCentral: false, isIllaka: false }),
  useTenantQuery: () => ({}),
}))
vi.mock('../lib/calendar', () => ({
  useCalendar: () => ({
    calendarType: 'AD',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
    formatDate: (d: string | null | undefined) => (d ? d.slice(0, 19).replace('T', ' ') : ''),
    formatDateTime: (d: string | null | undefined) => (d ? d.slice(0, 19).replace('T', ' ') : ''),
    formatTime: () => '',
    update: vi.fn(),
  }),
}))
vi.mock('../lib/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/i18n')>()
  return { ...actual, useT: () => (key: string, fallback?: string) => fallback ?? key }
})

const LOGS = [
  {
    id: 1, action: 'create', entityType: 'party', entityId: '7', entityLabel: 'Ram Shrestha',
    userName: 'Sita', userRole: 'admin', createdAt: '2026-12-01T10:00:00.000Z',
    before: null, after: { name: 'Ram Shrestha' },
  },
  {
    id: 2, action: 'update', entityType: 'item', entityId: '9', entityLabel: 'Chair',
    userName: 'Bikash', userRole: 'accountant', createdAt: '2026-12-03T10:00:00.000Z',
    before: { name: 'Chair' }, after: { name: 'Chair (old)' },
  },
  {
    id: 3, action: 'post', entityType: 'sales-invoice', entityId: '12', entityLabel: 'INV-012',
    userName: 'Sita', userRole: 'admin', createdAt: '2026-12-02T10:00:00.000Z',
    before: null, after: { status: 'posted' },
  },
]

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation((path: string) =>
    path === '/audit-logs'
      ? Promise.resolve({ docs: LOGS, totalDocs: LOGS.length })
      : Promise.resolve({}),
  )
})

const renderPage = () =>
  render(
    <MemoryRouter>
      <AuditLog />
    </MemoryRouter>,
  )

/** First cell (timestamp) + user cell of every body row, in on-screen order. */
const bodyRows = () =>
  screen.getAllByRole('row').filter((r) => r.querySelectorAll('td').length > 2)

const rowsText = () => bodyRows().map((r) => r.textContent ?? '')

describe('AuditLog', () => {
  it('sorts newest first and toggles when the Timestamp header is clicked', async () => {
    renderPage()
    await screen.findByText('Ram Shrestha', { exact: false })

    expect(rowsText()[0]).toContain('Bikash')
    expect(rowsText()[2]).toContain('Ram Shrestha')

    fireEvent.click(screen.getByRole('button', { name: /Timestamp/ }))
    expect(rowsText()[0]).toContain('Ram Shrestha')

    fireEvent.click(screen.getByRole('button', { name: /User/ }))
    expect(rowsText()[0]).toContain('Bikash')
  })

  it('searches user, role, entity label, id and action', async () => {
    renderPage()
    await screen.findByText('Ram Shrestha', { exact: false })

    const box = screen.getByPlaceholderText('Search user, entity or action…')

    fireEvent.change(box, { target: { value: 'accountant' } })
    expect(rowsText()).toHaveLength(1)
    expect(rowsText()[0]).toContain('Bikash')

    fireEvent.change(box, { target: { value: 'inv-012' } })
    expect(rowsText()).toHaveLength(1)
    expect(rowsText()[0]).toContain('sales-invoice')

    fireEvent.change(box, { target: { value: '7' } })
    expect(rowsText()).toHaveLength(1)
    expect(rowsText()[0]).toContain('Ram Shrestha')

    fireEvent.change(box, { target: { value: 'nothing' } })
    expect(screen.getByText('No audit logs match this search.')).toBeDefined()
  })

  it('keeps the expanded diff open across re-sorting', async () => {
    renderPage()
    await screen.findByText('Ram Shrestha', { exact: false })

    // Expand the Ram Shrestha entry (row 3 by default), then sort ascending.
    const ramRow = bodyRows()[2]
    fireEvent.click(within(ramRow).getByRole('button', { name: 'Show field changes' }))

    expect(screen.getByText(/create · party · Ram Shrestha/)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: /Timestamp/ }))
    // Ram Shrestha's entry is now first, and its diff panel is still open.
    expect(bodyRows()[0].textContent).toContain('Ram Shrestha')
    expect(screen.getByText(/create · party · Ram Shrestha/)).toBeDefined()
  })
})
