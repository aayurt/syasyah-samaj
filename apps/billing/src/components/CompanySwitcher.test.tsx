/**
 * Header CompanySwitcher — company creation actions.
 *
 * Regression: "Add parent company" / "Add sub-company" dispatched custom window
 * events that nothing listened to, so the buttons did nothing. They now open
 * the shared CreateCompanyModal directly, and that modal's footer Create
 * button submits (it is associated with the form by id).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import CompanySwitcher from './CompanySwitcher'
import { LangContext } from '../lib/i18n'

const useTenantMock = vi.hoisted(() => vi.fn())
const apiMock = vi.hoisted(() => vi.fn())
const setTenantIdMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/tenant', () => ({
  useTenant: useTenantMock,
}))

vi.mock('../lib/api', () => ({
  api: apiMock,
}))

vi.mock('../lib/toast', () => ({
  pushToast: vi.fn(),
}))

const tenants = [
  { id: '1', code: 'PARENT', name: 'QA Parent', type: 'central' as const, allowSubCompanies: true },
  { id: '2', code: 'CHILD', name: 'QA Child', type: 'illaka' as const, parentId: '1', allowSubCompanies: true },
]

function renderSwitcher() {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
      <CompanySwitcher />
    </LangContext.Provider>,
  )
}

function mockTenant({ tenantId = '1', isSuperAdmin = true, isAdmin = true } = {}) {
  useTenantMock.mockReturnValue({
    tenantId,
    setTenantId: setTenantIdMock,
    tenants,
    isCentral: true,
    isIllaka: false,
    isSuperAdmin,
    isAdmin,
    illakaCode: null,
  })
}

function openDropdown() {
  const switcher = screen.getByTestId('company-switcher')
  fireEvent.click(within(switcher).getAllByRole('button')[0])
}

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.mockResolvedValue({ doc: { id: '99', name: 'New Co', code: 'NEWCO', type: 'central', active: true } })
  mockTenant()
})

describe('CompanySwitcher — create actions', () => {
  it('opens Create Parent Company modal from the Add parent company action', async () => {
    renderSwitcher()
    openDropdown()

    fireEvent.click(screen.getByRole('button', { name: /add parent company/i }))

    await waitFor(() => {
      expect(screen.getByText('Create Parent Company')).toBeInTheDocument()
    })
    expect(screen.getByPlaceholderText(/Syasya Samaj/i)).toBeInTheDocument()
  })

  it('submits a new parent company and refreshes the tenant list', async () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')
    renderSwitcher()
    openDropdown()

    fireEvent.click(screen.getByRole('button', { name: /add parent company/i }))
    await waitFor(() => expect(screen.getByText('Create Parent Company')).toBeInTheDocument())

    fireEvent.change(screen.getByPlaceholderText(/Syasya Samaj/i), { target: { value: 'QA New Parent' } })
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }))

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/tenants', expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({ name: 'QA New Parent', type: 'central', parent: null }),
      }))
    })
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'billing-settings-changed' }))
    dispatchSpy.mockRestore()
  })

  it('shows validation error when Create is clicked with an empty form (submit is wired)', async () => {
    renderSwitcher()
    openDropdown()

    fireEvent.click(screen.getByRole('button', { name: /add parent company/i }))
    await waitFor(() => expect(screen.getByText('Create Parent Company')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }))

    await waitFor(() => {
      expect(screen.getByText(/Company name is required/i)).toBeInTheDocument()
    })
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('opens Create Sub-Company modal with the current parent when active company is a child', async () => {
    mockTenant({ tenantId: '2' })
    renderSwitcher()
    openDropdown()

    fireEvent.click(screen.getByRole('button', { name: /add sub-company/i }))

    await waitFor(() => {
      expect(screen.getByText('Create Sub-Company')).toBeInTheDocument()
    })
    // parent context line names the parent company, not the child
    expect(screen.getByText(/Parent Company:/i)).toBeInTheDocument()
    expect(screen.getByText('QA Parent')).toBeInTheDocument()
  })

  it('hides Add parent company for non super-admins', () => {
    mockTenant({ isSuperAdmin: false, isAdmin: true })
    renderSwitcher()
    openDropdown()

    expect(screen.queryByRole('button', { name: /add parent company/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add sub-company/i })).toBeInTheDocument()
  })
})
