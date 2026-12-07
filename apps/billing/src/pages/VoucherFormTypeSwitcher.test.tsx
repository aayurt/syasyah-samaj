/**
 * Transaction type UX — chooser + compact switcher.
 *
 * The 14-tile type grid that used to sit above the voucher fields is gone:
 *   - /vouchers/new without a type shows the chooser (decision step)
 *   - a typed URL opens the form with a grouped <select> in the header
 *   - switching type after typing lines asks before discarding them
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../test/testUtils'
import { hasTypeDependentInput } from './VoucherForm'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api')
  return {
    ...actual,
    api: apiMock,
    useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  }
})
vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))

function handler(url: string, options?: { method?: string }) {
  switch (url) {
    case '/parties':
      return { docs: [{ id: 7, name: 'Himal Builders Pvt Ltd', phone: '', address: '' }] }
    case '/gl-accounts':
      return { docs: [] }
    case '/items':
      return { docs: [{ id: 3, name: 'Steel Rod 12mm', unit: 'kg', salePrice: 100, purchasePrice: 90 }] }
    case '/tax-types':
      return { docs: [] }
    case '/items/stock-levels':
      return { docs: [] }
    default:
      if (options?.method) return { ok: true }
      return { docs: [] }
  }
}

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => handler(url, options))
  vi.restoreAllMocks()
})

async function renderForm(initialPath: string) {
  const { default: VoucherForm } = await import('./VoucherForm')
  // The chooser navigates to /vouchers/new/<type>; mount real routes so the
  // form reads the type from the path instead of a ?type= hint.
  renderWithProviders(
    <Routes>
      <Route path="/vouchers/new" element={<VoucherForm mode="create" />} />
      <Route path="/vouchers/new/:docType" element={<VoucherForm mode="create" />} />
    </Routes>,
    { initialPath },
  )
}

/** First description input in the item-lines table. */
function lineDescriptionInput(): HTMLInputElement | undefined {
  const table = screen
    .queryAllByRole('table')
    .find((t) => t.querySelector('tbody tr input[type="number"]'))
  const row = table?.querySelector('tbody tr')
  const input = row?.querySelector('input[type="text"]')
  return (input as HTMLInputElement) ?? undefined
}

describe('hasTypeDependentInput', () => {
  it('is false for pristine drafts', () => {
    expect(hasTypeDependentInput([{ item: '', description: '', qty: '', rate: '', amount: '' }], [{ account: '', debit: '', credit: '', memo: '' }])).toBe(false)
  })

  it('detects an item line with typed values', () => {
    expect(hasTypeDependentInput([{ description: 'Cement bags', qty: '2' }], [])).toBe(true)
  })

  it('detects a journal line with an amount', () => {
    expect(hasTypeDependentInput([], [{ account: '', debit: '500', credit: '', memo: '' }])).toBe(true)
  })

  it('ignores whitespace-only values', () => {
    expect(hasTypeDependentInput([{ item: '  ', description: '   ' }], [{ memo: '  ' }])).toBe(false)
  })
})

describe('transaction type chooser', () => {
  it('shows the chooser instead of a form when no type is in the URL', async () => {
    await renderForm('/vouchers/new')

    expect(screen.getByRole('heading', { name: /new transaction/i })).toBeInTheDocument()
    // Most-used row and the Cash & Bank section both offer these
    expect(screen.getAllByRole('button', { name: /^Receipt$/ }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /^Payment$/ }).length).toBeGreaterThan(0)
    // No form fields yet
    expect(screen.queryByPlaceholderText(/Search for party/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /Save & post/i })).toBeNull()
  })

  it('opens the typed form after picking a type', async () => {
    await renderForm('/vouchers/new')

    fireEvent.click(screen.getAllByRole('button', { name: /^Sales Invoice$/ })[0])

    await waitFor(() => expect(screen.getByPlaceholderText(/Search for party/i)).toBeInTheDocument())
    expect(screen.getByLabelText(/transaction type/i)).toHaveValue('sales-invoice')
  })
})

describe('compact type switcher on the form', () => {
  it('renders a grouped select instead of the old tile grid', async () => {
    await renderForm('/vouchers/new?type=journal-voucher')

    const select = screen.getByLabelText(/transaction type/i)
    expect(select).toHaveValue('journal-voucher')
    expect(screen.getByRole('option', { name: /^Receipt$/ })).toBeInTheDocument()
    // Old grid buttons are gone
    expect(screen.queryByRole('button', { name: /^Sales Invoice$/ })).toBeNull()
  })

  it('switches type silently when nothing has been entered', async () => {
    await renderForm('/vouchers/new?type=journal-voucher')

    fireEvent.change(screen.getByLabelText(/transaction type/i), { target: { value: 'sales-invoice' } })

    await waitFor(() => expect(screen.getByLabelText(/transaction type/i)).toHaveValue('sales-invoice'))
    expect(screen.getByPlaceholderText(/Search for party/i)).toBeInTheDocument()
  })

  it('asks before dropping typed lines and keeps them when cancelled', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await renderForm('/vouchers/new?type=sales-invoice')

    const description = lineDescriptionInput()
    expect(description).toBeDefined()
    fireEvent.change(description!, { target: { value: 'Cement bags' } })

    fireEvent.change(screen.getByLabelText(/transaction type/i), { target: { value: 'payment-voucher' } })

    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText(/transaction type/i)).toHaveValue('sales-invoice')
    expect(lineDescriptionInput()?.value).toBe('Cement bags')
  })

  it('switches and clears the lines once the discard is confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await renderForm('/vouchers/new?type=sales-invoice')

    const description = lineDescriptionInput()
    fireEvent.change(description!, { target: { value: 'Cement bags' } })

    fireEvent.change(screen.getByLabelText(/transaction type/i), { target: { value: 'payment-voucher' } })

    await waitFor(() => expect(screen.getByLabelText(/transaction type/i)).toHaveValue('payment-voucher'))
    expect(lineDescriptionInput()).toBeUndefined()
  })
})
