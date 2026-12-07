/**
 * All Transactions is a list-first page: it must never render the entry form
 * and its filters must come from the URL so report/health drill-downs work.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { LangProvider } from '../lib/i18n'
import { TenantProvider } from '../lib/tenant'
import Vouchers from './Vouchers'

const apiMock = vi.hoisted(() => vi.fn())
const listMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api')
  return {
    ...actual,
    api: apiMock,
    list: listMock,
    useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  }
})
vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))

beforeEach(() => {
  apiMock.mockReset()
  listMock.mockReset()
  apiMock.mockImplementation(async () => ({ docs: [] }))
  listMock.mockImplementation(async () => ({ docs: [], total: 0 }))
})

function renderAt(initialPath: string) {
  return render(
    <LangProvider>
      <TenantProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/vouchers" element={<Vouchers />} />
            <Route path="/vouchers/new" element={<div>chooser route</div>} />
            <Route path="/vouchers/new/:docType" element={<div>typed form route</div>} />
          </Routes>
        </MemoryRouter>
      </TenantProvider>
    </LangProvider>,
  )
}

describe('All Transactions list page', () => {
  it('renders the list with a primary create action and no entry form', async () => {
    renderAt('/vouchers')

    expect(await screen.findByRole('heading', { name: 'All Transactions' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: /transaction entry views/i })).toBeNull()
    // The old New tab embedded the form; it must be gone.
    expect(screen.queryByRole('button', { name: /save & post/i })).toBeNull()
    expect(screen.getByRole('button', { name: /new transaction/i })).toBeInTheDocument()
  })

  it('uses the URL type as a filter instead of opening the form', async () => {
    renderAt('/vouchers?type=receipt-voucher')

    await waitFor(() =>
      expect(screen.getByLabelText('Filter by transaction type')).toHaveValue('receipt-voucher'),
    )
    expect(screen.queryByRole('button', { name: /save & post/i })).toBeNull()
  })

  it('shows the health-filter banner for transaction-health drill-downs', async () => {
    renderAt('/vouchers?missingTax=true&duplicates=true')

    expect(await screen.findByText(/health filter/i)).toBeInTheDocument()
    expect(screen.getByText(/missing tax code/i)).toBeInTheDocument()
    expect(screen.getByText(/duplicate numbers/i)).toBeInTheDocument()
  })

  it('offers a create CTA when the ledger is empty', async () => {
    renderAt('/vouchers')

    const cta = await screen.findByRole('button', { name: /record your first transaction/i })
    fireEvent.click(cta)
    expect(await screen.findByText('chooser route')).toBeInTheDocument()
  })

  it('opens the voucher a highlight deep link points at', async () => {
    listMock.mockImplementation(async (slug: string) =>
      slug === 'documents'
        ? {
            docs: [
              {
                id: 42,
                docType: 'journal-voucher',
                number: 'JV-0042',
                status: 'draft',
                date: '2026-12-01',
                netTotal: 100,
                grossTotal: 100,
                lines: [],
                journalLines: [],
                taxLines: [],
              },
            ],
            total: 1,
          }
        : { docs: [], total: 0 },
    )
    renderAt('/vouchers?highlight=42')

    expect(await screen.findByText('JV-0042')).toBeInTheDocument()
  })

  it('redirects legacy ?tab=new links to the create route', async () => {
    renderAt('/vouchers?tab=new&type=receipt')

    expect(await screen.findByText('typed form route')).toBeInTheDocument()
  })
})
