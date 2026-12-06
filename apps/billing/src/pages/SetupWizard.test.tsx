import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SetupWizard from './SetupWizard'
import { LangContext } from '../lib/i18n'
import { TenantProvider } from '../lib/tenant'
import { CompanyProvider } from '../features/company'

const useTenantMock = vi.hoisted(() => vi.fn())
const useFiscalYearMock = vi.hoisted(() => vi.fn())
const apiMock = vi.hoisted(() => vi.fn())
const listMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/tenant', async () => {
  const actual = await vi.importActual('../lib/tenant')
  return {
    ...actual,
    useTenant: useTenantMock,
  }
})

vi.mock('../lib/fiscalYear', () => ({
  useFiscalYear: useFiscalYearMock,
}))

vi.mock('../lib/api', () => ({
  api: apiMock,
  list: listMock,
  getEngine: () => ({ syncAll: vi.fn().mockResolvedValue({}), setTenant: vi.fn() }),
}))

vi.mock('../lib/dataOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/dataOps')>()
  return {
    ...actual,
    useDataEpochWatcher: vi.fn(),
    runSeedSelective: vi.fn(),
  }
})

vi.mock('../lib/toast', () => ({
  pushToast: vi.fn(),
}))

// Mock tenant data for tests
const mockTenants = [
  { id: '1', code: 'SYASYA', name: 'Syasyah Samaj', type: 'central', active: true, slug: 'syasyah-samaj', pan: '', contactInfo: { phone: '9876543210', email: 'test@example.com' }, location: { address: 'Kathmandu' }, description: '', coverImage: '', enabled: true, allowPublicRead: false, domain: '', gallery: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), parentId: null, parent: null },
  { id: '2', code: 'ABC', name: 'ABC Company', type: 'central', active: true, slug: 'abc-company', pan: '', contactInfo: null, location: null, description: '', coverImage: '', enabled: true, allowPublicRead: false, domain: '', gallery: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), parentId: null, parent: null },
  { id: '3', code: 'ABC-01', name: 'ABC sub-company -1', type: 'illaka', active: true, slug: 'abc-sub-company-1', pan: '', contactInfo: null, location: null, description: '', coverImage: '', enabled: true, allowPublicRead: false, domain: '', gallery: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), parentId: '2', parent: { id: '2', code: 'ABC', name: 'ABC Company', type: 'central' } },
]

function renderWizard() {
  return render(
    <MemoryRouter initialEntries={['/setup']}>
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <TenantProvider>
          <CompanyProvider>
            <SetupWizard />
          </CompanyProvider>
        </TenantProvider>
      </LangContext.Provider>
    </MemoryRouter>,
  )
}

describe('SetupWizard - Company Creator & Multi-Company Onboarding', () => {
  const setTenantId = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    useFiscalYearMock.mockReturnValue({
      years: [],
      loading: false,
      refresh: vi.fn(),
    })
    listMock.mockResolvedValue({ docs: [], totalDocs: 0 })
  })

  it('shows empty state with Add Parent Company button when no companies exist (super admin)', async () => {
    // Mock API to return empty companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: [] })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: [],
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByText(/No companies found/i)).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: /Add Parent Company/i })).toBeInTheDocument()
  })

  it('renders company hierarchy with Add Parent Company button when parent companies exist (super admin)', async () => {
    // Mock API to return companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /Syasyah Samaj/i })).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: /Add Parent Company/i })).toBeInTheDocument()
    expect(screen.getByRole('treeitem', { name: /Syasyah Samaj/i })).toBeInTheDocument()
    expect(screen.getByRole('treeitem', { name: /ABC Company/i })).toBeInTheDocument()
  })

  it('shows sub-companies under their parent in hierarchy', async () => {
    // Mock API to return companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /ABC sub-company -1/i })).toBeInTheDocument()
    })

    // Click the sub-company treeitem to select it
    const subCompanyBtn = screen.getByRole('treeitem', { name: /ABC sub-company -1/i })
    fireEvent.click(subCompanyBtn)

    await waitFor(() => {
      expect(setTenantId).toHaveBeenCalledWith('3')
    })
  })

  it('opens Create Company modal when Add Parent Company is clicked', async () => {
    // Mock API to return companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Add Parent Company/i })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Add Parent Company/i }))

    await waitFor(() => {
      expect(screen.getByText(/Create Parent Company/i)).toBeInTheDocument()
    })

    // Check for the modal's form fields - CreateCompanyModal uses translated placeholders
    expect(screen.getByPlaceholderText(/Syasya Samaj/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/SYASYA-ILLAKA/i)).toBeInTheDocument()
  })

  it('shows Add Sub-Company button when a parent company is selected in hierarchy', async () => {
    // Mock API to return companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /Syasyah Samaj/i })).toBeInTheDocument()
    })

    // Click the parent company treeitem to select it (expand)
    const parentBtn = screen.getByRole('treeitem', { name: /Syasyah Samaj/i })
    fireEvent.click(parentBtn)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Add Sub-Company/i })).toBeInTheDocument()
    })
  })

  it('opens Create Sub-Company modal when Add Sub-Company is clicked', async () => {
    // Mock API to return companies list
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })

    useTenantMock.mockReturnValue({
      tenantId: '',
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })

    renderWizard()

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /Syasyah Samaj/i })).toBeInTheDocument()
    })

    // Click the parent company to select it
    const parentBtn = screen.getByRole('treeitem', { name: /Syasyah Samaj/i })
    fireEvent.click(parentBtn)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Add Sub-Company/i })).toBeInTheDocument()
    })

    // Click Add Sub-Company
    fireEvent.click(screen.getByRole('button', { name: /Add Sub-Company/i }))

    await waitFor(() => {
      expect(screen.getByText(/Create Sub-Company/i)).toBeInTheDocument()
    })

    // Check for the modal's form fields
    expect(screen.getByPlaceholderText(/Syasya Samaj/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/SYASYA-ILLAKA/i)).toBeInTheDocument()
  })
})

describe('SetupWizard — sub-company metric', () => {
  const setTenantId = vi.fn()

  function mockHierarchy() {
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })
  }

  function mockTenantContext(id: string) {
    useTenantMock.mockReturnValue({
      tenantId: id,
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    useFiscalYearMock.mockReturnValue({ years: [], loading: false, refresh: vi.fn() })
    listMock.mockResolvedValue({ docs: [], totalDocs: 0 })
    mockHierarchy()
  })

  it('shows the count of the active parent\'s direct sub-companies, not the global tenant total', async () => {
    mockTenantContext('2') // ABC Company — has exactly one child (ABC-01)
    renderWizard()

    const value = await screen.findByTestId('metric-sub-companies-value')
    expect(value).toHaveTextContent('1')
    expect(value).not.toHaveTextContent('3')
  })

  it('hides the sub-company metric when a branch company is active', async () => {
    mockTenantContext('3') // ABC sub-company -1
    renderWizard()

    // A branch gets the "Branch Status" card instead of a sub-company count.
    expect(await screen.findByText('Branch Status')).toBeInTheDocument()
    expect(screen.queryByTestId('metric-sub-companies-value')).not.toBeInTheDocument()
  })
})

describe('SetupWizard — existing data counts as complete', () => {
  const setTenantId = vi.fn()

  function mockHierarchy() {
    apiMock.mockImplementation((url: string, options?: any) => {
      if (url === '/tenants' && options?.query?.limit === 200) {
        return Promise.resolve({ docs: mockTenants })
      }
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      return Promise.resolve({})
    })
  }

  function mockTenantContext(id: string) {
    useTenantMock.mockReturnValue({
      tenantId: id,
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    useFiscalYearMock.mockReturnValue({ years: [], loading: false, refresh: vi.fn() })
    listMock.mockResolvedValue({ docs: [], totalDocs: 0 })
    mockHierarchy()
  })

  it('shows Parties and Items under Done when rows already exist for the company', async () => {
    listMock.mockImplementation((slug: string) => {
      if (slug === 'parties' || slug === 'items') {
        return Promise.resolve({ docs: [{ id: 1 }], totalDocs: 1 })
      }
      return Promise.resolve({ docs: [], totalDocs: 0 })
    })
    mockTenantContext('2') // ABC Company
    renderWizard()

    const done = (await screen.findByText('Done')).closest('.rounded-xl') as HTMLElement
    const todo = screen.getByText('To Do').closest('.rounded-xl') as HTMLElement

    await waitFor(() => {
      expect(within(done).getByText('Parties')).toBeInTheDocument()
      expect(within(done).getByText('Items')).toBeInTheDocument()
    })
    expect(within(todo).queryByText('Parties')).not.toBeInTheDocument()
    expect(within(todo).queryByText('Items')).not.toBeInTheDocument()
  })
})

describe('SetupWizard — opening balances truthfulness', () => {
  const setTenantId = vi.fn()
  const fy = {
    id: 1,
    label: '2083-84',
    startDate: '2026-07-16',
    endDate: '2027-07-15',
    status: 'active' as const,
    isActive: true,
    tenant: undefined,
  }

  function mockTenantContext(id: string) {
    useTenantMock.mockReturnValue({
      tenantId: id,
      setTenantId,
      tenants: mockTenants,
      isCentral: true,
      isIllaka: false,
      illakaCode: null,
      isSuperAdmin: true,
      isAdmin: true,
      isViewer: false,
      multiCompanyEnabled: true,
    })
  }

  function mockFiscalYear() {
    useFiscalYearMock.mockReturnValue({
      years: [fy],
      selectedYear: fy,
      activeYear: fy,
      loading: false,
      refresh: vi.fn(),
      setActiveYearOptimistic: vi.fn(),
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    listMock.mockResolvedValue({ docs: [], totalDocs: 0 })
  })

  it('shows Opening Balances under Done when for-year returns posted rows', async () => {
    mockFiscalYear()
    apiMock.mockImplementation((url: string) => {
      if (url === '/tenants') return Promise.resolve({ docs: mockTenants })
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      if (url.startsWith('/opening-balances/for-year')) {
        return Promise.resolve({
          docs: [{ id: 1, account: 11, fiscalYear: 1, amount: 5000, status: 'posted' }],
        })
      }
      return Promise.resolve({})
    })
    mockTenantContext('2')
    renderWizard()

    const done = (await screen.findByText('Done')).closest('.rounded-xl') as HTMLElement
    const todo = screen.getByText('To Do').closest('.rounded-xl') as HTMLElement

    await waitFor(() => {
      expect(within(done).getByText('Opening Balances')).toBeInTheDocument()
    })
    expect(within(todo).queryByText('Opening Balances')).not.toBeInTheDocument()

    // Open the panel — posted rows must not show the "saved but not posted" hint.
    fireEvent.click(within(done).getByText('Opening Balances'))
    await screen.findByRole('heading', { name: 'Opening Balances' })
    expect(screen.queryByText(/saved but not posted yet/i)).not.toBeInTheDocument()
  })

  it('keeps Opening Balances in To Do when for-year returns zero rows even when other facts are complete', async () => {
    mockFiscalYear()
    // Every other setup collection already has rows for this company.
    listMock.mockImplementation((slug: string) => {
      if (slug === 'tenants') return Promise.resolve({ docs: [], totalDocs: 0 })
      return Promise.resolve({ docs: [{ id: 1 }], totalDocs: 1 })
    })
    apiMock.mockImplementation((url: string) => {
      if (url === '/tenants') return Promise.resolve({ docs: mockTenants })
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      if (url.startsWith('/opening-balances/for-year')) {
        return Promise.resolve({ docs: [] })
      }
      return Promise.resolve({})
    })
    mockTenantContext('2')
    renderWizard()

    const done = (await screen.findByText('Done')).closest('.rounded-xl') as HTMLElement
    const todo = screen.getByText('To Do').closest('.rounded-xl') as HTMLElement

    await waitFor(() => {
      expect(within(done).getByText('Parties')).toBeInTheDocument()
    })
    expect(within(todo).getByText('Opening Balances')).toBeInTheDocument()
    expect(within(done).queryByText('Opening Balances')).not.toBeInTheDocument()
  })

  it('persists the Start Fresh skip flag in localStorage and marks Opening Balances satisfied', async () => {
    mockFiscalYear()
    apiMock.mockImplementation((url: string) => {
      if (url === '/tenants') return Promise.resolve({ docs: mockTenants })
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      if (url.startsWith('/opening-balances/for-year')) {
        return Promise.resolve({ docs: [] })
      }
      return Promise.resolve({})
    })
    mockTenantContext('2')
    const first = renderWizard()

    fireEvent.click(await screen.findByText('Opening Balances'))
    fireEvent.click(await screen.findByRole('button', { name: /Start Fresh/i }))

    const key = 'billing.setup.openingSkip.2.1'
    await waitFor(() => {
      expect(window.localStorage.getItem(key)).toBe('1')
    })

    // The persisted flag survives a remount and keeps the step satisfied.
    first.unmount()
    renderWizard()

    const done = (await screen.findByText('Done')).closest('.rounded-xl') as HTMLElement
    await waitFor(() => {
      expect(within(done).getByText('Opening Balances')).toBeInTheDocument()
    })
  })

  it('quick capital saves as draft and refreshes facts instead of blindly completing', async () => {
    mockFiscalYear()
    let saved = false
    const calls: string[] = []
    apiMock.mockImplementation((url: string) => {
      calls.push(url)
      if (url === '/tenants') return Promise.resolve({ docs: mockTenants })
      if (url === '/globals/billing-settings') {
        return Promise.resolve({ multiCompanyEnabled: true })
      }
      if (url.startsWith('/opening-balances/for-year')) {
        return Promise.resolve({
          docs: saved
            ? [{ id: 1, account: 11, fiscalYear: 1, amount: 5000, status: 'draft' }]
            : [],
        })
      }
      if (url === '/opening-balances/save-wizard') {
        saved = true
        return Promise.resolve({ message: 'Opening balances saved' })
      }
      return Promise.resolve({})
    })
    listMock.mockImplementation((slug: string) => {
      if (slug === 'gl-accounts') {
        return Promise.resolve({
          docs: [
            { id: 11, code: '1001', name: 'Cash on Hand', type: 'asset' },
            { id: 12, code: '1002', name: 'Petty Cash', type: 'asset' },
            { id: 13, code: '1101', name: 'Bank', type: 'asset' },
            { id: 14, code: '4000', name: "Owner's Capital", type: 'equity' },
          ],
          totalDocs: 4,
        })
      }
      return Promise.resolve({ docs: [], totalDocs: 0 })
    })
    mockTenantContext('2')
    renderWizard()

    fireEvent.click(await screen.findByText('Opening Balances'))
    fireEvent.click(await screen.findByRole('button', { name: /Quick Starting Capital/i }))
    fireEvent.change(await screen.findByLabelText(/Cash on Hand/i), {
      target: { value: '5000' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Save & Auto-Balance/i }))

    await waitFor(() => {
      expect(calls).toContain('/opening-balances/save-wizard')
    })

    const postCall = apiMock.mock.calls.find(([url]) => url === '/opening-balances/save-wizard')
    expect(postCall?.[1]?.body?.balances).toEqual(
      expect.arrayContaining([
        { account: 11, amount: 5000 },
        { account: 14, amount: -5000 },
      ]),
    )

    // Facts are re-read after the write: the board only turns Done because
    // the refreshed for-year response now returns a real (draft) row.
    const postIdx = calls.lastIndexOf('/opening-balances/save-wizard')
    await waitFor(() => {
      expect(calls.lastIndexOf('/opening-balances/for-year')).toBeGreaterThan(postIdx)
    })

    const done = (await screen.findByText('Done')).closest('.rounded-xl') as HTMLElement
    await waitFor(() => {
      expect(within(done).getByText('Opening Balances')).toBeInTheDocument()
    })

    // Draft rows exist but none are posted — the panel must say so.
    expect(await screen.findByText(/saved but not posted yet/i)).toBeInTheDocument()
  })
})
