import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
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

vi.mock('../lib/dataOps', () => ({
  useDataEpochWatcher: vi.fn(),
  runSeedSelective: vi.fn(),
}))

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