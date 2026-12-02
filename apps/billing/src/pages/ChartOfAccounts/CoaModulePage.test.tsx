import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render } from '@testing-library/react'
import { LangProvider } from '../../lib/i18n'
import { buildAccountTree } from '../../features/accounting/coa/lib/directory'
import type { CoaAccount, CoaGroup, CoaTaxonomy } from '../../features/accounting/coa/lib/types'

const accounts: CoaAccount[] = [
  {
    id: 1,
    code: '1000',
    name: 'Cash',
    type: 'asset',
    status: 'active',
    statementSection: 'current_asset',
  },
  { id: 2, code: '1100', name: 'Bank', type: 'asset', status: 'active', parent: 1 },
]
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

let capabilities = {
  scope: 'central' as const,
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
  canDeactivate: true,
  canInitializeChart: true,
  canSeeTemplates: true,
  canManageTemplates: true,
  canSeeMappings: true,
  canManageMappings: true,
  canCreateSharedHeadings: true,
}

const directoryState = {
  accounts,
  groups,
  tree: buildAccountTree(accounts),
  flat: [],
  accountsByGroup: new Map(),
  loading: false,
  error: null,
  reload: vi.fn(),
}

vi.mock('../../features/accounting/coa/lib/useAccountDirectory', () => ({
  useAccountDirectory: () => directoryState,
}))
vi.mock('../../features/accounting/coa/lib/useAccountTaxonomy', () => ({
  useAccountTaxonomy: () => ({ taxonomy, loading: false, error: null, reload: vi.fn() }),
}))
vi.mock('../../features/accounting/coa/lib/useCapabilities', () => ({
  useCapabilities: () => capabilities,
}))
vi.mock('../../lib/tenant', () => ({
  useTenant: () => ({
    tenantId: '8',
    tenants: [
      { id: '1', code: 'SYAS-01', name: 'Samaj', type: 'central' },
      { id: '8', code: 'SYAS-08', name: 'Illaka 8', type: 'illaka', parent: '1' },
    ],
    role: 'admin',
  }),
}))
vi.mock('../../lib/offline', () => ({
  useSyncState: () => ({ online: true, syncingCount: 0, lastSyncAt: null, cacheVersion: 1 }),
}))
vi.mock('../../lib/api', () => ({
  api: vi.fn(),
  list: vi.fn(),
  useSyncState: () => ({ online: true, syncingCount: 0, lastSyncAt: null, cacheVersion: 1 }),
}))

const renderWithRouter = (ui: ReactNode, initial = '/accounts') =>
  render(
    <LangProvider>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/accounts" element={ui} />
          <Route path="/accounts/:tab" element={ui} />
        </Routes>
      </MemoryRouter>
    </LangProvider>,
  )

const CoaModulePage = (await import('./CoaModulePage')).default

describe('CoaModulePage shell', () => {
  it('renders the tabs, scope badge and the accounts tree', () => {
    renderWithRouter(<CoaModulePage tab="accounts" />)
    expect(screen.getByText('Chart of Accounts')).toBeInTheDocument()
    expect(screen.getByText(/Branch · SYAS-08 of SYAS-01/)).toBeInTheDocument()
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Accounts',
      'Headings',
      'Templates',
      'Mappings',
    ])
    expect(screen.getAllByText('Cash').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /New account/i })).toBeInTheDocument()
  })

  it('shows the honest placeholder on tabs that ship later', () => {
    renderWithRouter(<CoaModulePage tab="groups" />)
    expect(screen.getByText('Account headings')).toBeInTheDocument()
    expect(screen.queryByText(/No accounts in this company/)).not.toBeInTheDocument()
  })

  it('lets a viewer browse but hides write actions', () => {
    capabilities = {
      ...capabilities,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canDeactivate: false,
    }
    renderWithRouter(<CoaModulePage tab="accounts" />)
    expect(screen.queryByRole('button', { name: /New account/i })).not.toBeInTheDocument()
    expect(screen.getAllByText('Cash').length).toBeGreaterThan(0)
    capabilities = {
      ...capabilities,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canDeactivate: true,
    }
  })
})
