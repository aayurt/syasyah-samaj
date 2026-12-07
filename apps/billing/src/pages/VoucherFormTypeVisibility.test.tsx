/**
 * Settings → Transactions gating for voucher document types.
 *
 * Disabled transaction types must not be offered in the entry form's type
 * switcher, in the "New transaction" chooser, or as quick-create / filter
 * options on the All Transactions page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../test/testUtils'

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

// Two types disabled, the rest enabled — mirrors the Settings → Transactions toggles.
const disabled = new Set(['sales-quote', 'sales-order'])
const fakeConfiguration = {
  loading: false,
  failed: false,
  saving: false,
  error: null,
  tenantId: '2',
  source: 'company',
  organisationType: 'general',
  configuration: {},
  capabilities: {},
  modules: {},
  transactions: {},
  permissions: {},
  canConfigure: true,
  organisationTypes: [],
  rolePresets: null,
  roleLabels: {},
  isModuleEnabled: () => true,
  isTransactionEnabled: (key: string) => !disabled.has(key),
  can: () => true,
  refresh: async () => {},
  saveConfiguration: async () => {},
}

vi.mock('../lib/companyConfiguration', async () => {
  const actual = await vi.importActual<typeof import('../lib/companyConfiguration')>(
    '../lib/companyConfiguration',
  )
  return { ...actual, useOptionalCompanyConfiguration: () => fakeConfiguration }
})

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation(async (url: string) => {
    if (url === '/parties' || url === '/gl-accounts' || url === '/items' || url === '/tax-types') {
      return { docs: [] }
    }
    return { docs: [] }
  })
})

function renderForm(initialPath: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return import('./VoucherForm').then(({ default: VoucherForm }) => {
    renderWithProviders(<VoucherForm mode="create" />, { initialPath })
  })
}

describe('transaction type visibility follows company configuration', () => {
  it('hides disabled types from the form type switcher', async () => {
    await renderForm('/vouchers/new?type=journal-voucher')
    await waitFor(() => screen.getByLabelText(/transaction type/i))

    expect(screen.queryByRole('option', { name: /^Sales Quote$/i })).toBeNull()
    expect(screen.queryByRole('option', { name: /^Sales Order$/i })).toBeNull()
    // Enabled types are still offered.
    expect(screen.getByRole('option', { name: /^Sales Invoice$/i })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^Journal Entry$/i })).toBeInTheDocument()
  })

  it('hides disabled types from the new-transaction chooser', async () => {
    await renderForm('/vouchers/new')
    await waitFor(() => screen.getByText('New transaction'))

    expect(screen.queryByRole('button', { name: /^Quote$/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Sales Order$/i })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Sales Invoice$/i }).length).toBeGreaterThan(0)
  })

  it('sends a directly-requested disabled type back to the chooser', async () => {
    await renderForm('/vouchers/new?type=sales-quote')
    await waitFor(() => screen.getByText('New transaction'))
    expect(screen.queryByLabelText(/transaction type/i)).toBeNull()
  })

  it('normalizes legacy short type aliases to the canonical document type', async () => {
    await renderForm('/vouchers/new?type=receipt')
    const select = await screen.findByLabelText(/transaction type/i)
    expect(select).toHaveValue('receipt-voucher')
  })
})
