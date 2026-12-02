import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { buildAccountTree } from '../../../features/accounting/coa/lib/directory'
import type { CoaAccount, CoaGroup, CoaTaxonomy } from '../../../features/accounting/coa/lib/types'

const cash: CoaAccount = {
  id: 1,
  code: '1000',
  name: 'Cash',
  type: 'asset',
  status: 'active',
  statementSection: 'current_asset',
}

const groups: CoaGroup[] = [{ id: 5, name: 'Current Assets', type: 'asset' }]
const taxonomy: CoaTaxonomy = {
  sections: ['current_asset'],
  sectionMeta: {
    current_asset: {
      label: 'Current Assets',
      financialStatement: 'balance-sheet',
      defaultType: 'asset',
      normalBalance: 'debit',
      isContra: false,
      isEquity: false,
    },
  },
  types: ['asset', 'liability', 'equity', 'income', 'expense'],
  classes: ['cash'],
  normalBalances: ['debit', 'credit'],
  closingRoles: ['none'],
  protectedFields: [],
  warningCodes: [],
}

let directory: {
  accounts: CoaAccount[]
  groups: CoaGroup[]
  tree: ReturnType<typeof buildAccountTree>
  flat: unknown[]
  accountsByGroup: Map<unknown, unknown>
  loading: boolean
  error: string | null
  reload: ReturnType<typeof vi.fn>
}

let capabilities: Record<string, unknown>
const reload = vi.fn()

vi.mock('../../../features/accounting/coa/lib/useAccountDirectory', () => ({
  useAccountDirectory: () => directory,
}))
vi.mock('../../../features/accounting/coa/lib/useAccountTaxonomy', () => ({
  useAccountTaxonomy: () => ({ taxonomy, loading: false, error: null, reload: vi.fn() }),
}))
vi.mock('../../../features/accounting/coa/lib/useCapabilities', () => ({
  useCapabilities: () => capabilities,
}))
vi.mock('../../../lib/tenant', () => ({
  useTenant: () => ({ tenantId: '8', tenants: [], role: 'admin' }),
}))
vi.mock('../../../lib/offline', () => ({
  useSyncState: () => ({ online: true, syncingCount: 0, lastSyncAt: null, cacheVersion: 1 }),
}))
vi.mock('../../../lib/api', () => ({
  api: vi.fn(),
  list: vi.fn(),
  useSyncState: () => ({ online: true, syncingCount: 0, lastSyncAt: null, cacheVersion: 1 }),
}))
vi.mock('../../../lib/toast', () => ({ pushToast: vi.fn() }))

const { api } = await import('../../../lib/api')
const { pushToast } = await import('../../../lib/toast')
const AccountsTab = (await import('./AccountsTab')).default

const renderTab = () =>
  render(
    <MemoryRouter initialEntries={['/accounts']}>
      <AccountsTab />
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  directory = {
    accounts: [cash],
    groups,
    tree: buildAccountTree([cash]),
    flat: [],
    accountsByGroup: new Map(),
    loading: false,
    error: null,
    reload,
  }
  capabilities = {
    scope: 'central',
    canView: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    canDeactivate: true,
    canInitializeChart: true,
    canSeeTemplates: true,
    canSeeMappings: true,
    canCreateSharedHeadings: true,
  }
})

describe('AccountsTab', () => {
  it('creates an account through the shared form', async () => {
    vi.mocked(api).mockResolvedValue({ id: 9 })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: /New account/i }))
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1200' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Receivables' } })
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'asset' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }))

    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(vi.mocked(api).mock.calls[0][0]).toBe('/gl-accounts')
    const body = vi.mocked(api).mock.calls[0][1]?.body as Record<string, unknown>
    expect(body).toMatchObject({ code: '1200', name: 'Receivables', type: 'asset', tenant: '8' })
    expect(reload).toHaveBeenCalled()
    expect(pushToast).toHaveBeenCalledWith('success', expect.stringContaining('1200'))
  })

  it('offers to build the standard chart when the company is empty', async () => {
    directory.accounts = []
    directory.tree = []
    vi.mocked(api).mockResolvedValue({
      createdGroups: 4,
      createdAccounts: 20,
      skippedGroups: 0,
      skippedAccounts: 1,
    })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: /Create standard chart/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/gl-accounts/initialize-chart',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    expect(reload).toHaveBeenCalled()
  })

  it('does not initialize for roles that may only view', () => {
    directory.accounts = []
    directory.tree = []
    capabilities = { ...capabilities, canInitializeChart: false, canCreate: false }
    renderTab()
    expect(screen.queryByRole('button', { name: /Create standard chart/i })).not.toBeInTheDocument()
    expect(
      screen.getByText('Ask a company administrator to initialize the chart.'),
    ).toBeInTheDocument()
  })

  it('blocks delete when integrity says the account is still referenced', async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith('/integrity')) {
        return { canDelete: false, deleteReasons: ['Account has posted journal lines.'] } as never
      }
      return { docs: [], total: 0 } as never
    })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: /1000\s*Cash/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Delete/i }))

    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(
        'warning',
        'Account cannot be deleted',
        'Account has posted journal lines.',
      ),
    )
    const deleteCalls = vi.mocked(api).mock.calls.filter(([, opts]) => opts?.method === 'DELETE')
    expect(deleteCalls).toHaveLength(0)
  })

  it('shows server errors from the form verbatim', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Code 1200 already exists in this company.'))
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: /New account/i }))
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1200' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Receivables' } })
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'asset' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }))

    await waitFor(() =>
      expect(screen.getByText('Code 1200 already exists in this company.')).toBeInTheDocument(),
    )
  })
})
