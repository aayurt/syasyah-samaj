/**
 * Settings → Company Profile (company setup) regression tests.
 *
 * Covers the behaviours this page must guarantee:
 *  1. The profile opens read-only for the active parent company; Edit Organisation
 *     reveals the form and Save persists to the parent tenant, not only globals.
 *  2. Children are scoped to the active parent company and remain switchable.
 *  3. Switch Organisation lists parents with nested children and switches company.
 *  4. The hierarchy is visible even when multi-company mode is OFF, provided
 *     companies already exist: it renders read-only with an opt-in CTA instead
 *     of falsely claiming "Single-Company Mode Active".
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LangContext } from '../lib/i18n'
import Settings from './Settings'
import { api } from '../lib/api'

const { setTenantId, tenantState, authState, engineMock } = vi.hoisted(() => ({
  setTenantId: vi.fn(),
  // Settings derives admin rights from the auth session role, so tests vary
  // this to exercise the role-gated delete action.
  authState: { current: { role: 'super-admin' as string | undefined } },
  engineMock: {
    resolveLocalId: vi.fn(async () => null as number | null),
    removeDoc: vi.fn(async () => {}),
  },
  // Mutable so individual tests can vary the caller's role / active company.
  tenantState: {
    current: {
      tenantId: 1 as number | string,
      tenants: [
        { id: 1, name: 'Acme', code: 'ACME', slug: 'acme', type: 'central', parentId: null },
      ],
      isCentral: true,
      isIllaka: false,
      isSuperAdmin: true,
      isAdmin: true,
    },
  },
}))

vi.mock('react-router-dom', () => ({
  Link: ({ to, children, className, ...rest }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({ section: 'company' }),
  useNavigate: () => vi.fn(),
}))

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  fmt: (n: number) => String(n),
  protectGlobalsFields: (body: unknown) => body,
  useSyncState: () => ({ cacheVersion: 0 }),
  getEngine: () => engineMock,
}))

vi.mock('../lib/auth', () => ({
  authClient: {
    useSession: () => ({
      data: {
        user: { id: '1', email: 'demo@syasyahsamaj.com', role: authState.current.role },
      },
    }),
  },
  clearCachedSession: vi.fn(),
  isAdminUser: (role?: string) => role === 'admin' || role === 'super-admin',
  isSuperAdminUser: (role?: string) => role === 'super-admin',
}))

vi.mock('../lib/nepaliDate', () => ({
  adToBsString: () => '',
  formatDate: (value: string) => value,
}))

vi.mock('../lib/calendar', () => ({
  useCalendar: () => ({ update: vi.fn() }),
}))

vi.mock('../lib/fiscalYear', () => ({
  useFiscalYear: () => ({
    years: [],
    selectedYear: {
      id: 1,
      label: '2084-85',
      startDate: '2027-07-17',
      endDate: '2028-07-15',
      status: 'open',
    },
    activeYear: null,
    selectYear: vi.fn(),
    setActiveYearOptimistic: vi.fn(),
    loading: false,
    refresh: vi.fn(),
    fyTenantId: 1,
  }),
  findOverlappingFiscalYear: () => null,
}))

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({ ...tenantState.current, setTenantId }),
  useTenantQuery: () => ({}),
  getActiveTenantId: () => '1',
}))

vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../hooks/useTooltips', () => ({
  useTooltips: () => ({ enabled: true, setEnabled: vi.fn() }),
}))
vi.mock('../lib/importExport', () => ({ parseImportFile: vi.fn() }))
vi.mock('../components/ExportModal', () => ({ default: () => null }))
vi.mock('../components/ImportPreviewModal', () => ({ default: () => null }))
vi.mock('../components/NepaliDateInput', () => ({ default: () => null }))
vi.mock('../components/AccountSelect', () => ({ default: () => null }))
vi.mock('../components/SearchSelect', () => ({ default: () => null }))

const PARENT_DOC = {
  id: 1,
  name: 'Acme',
  code: 'ACME',
  slug: 'acme',
  type: 'central',
  parent: null,
  active: true,
}

const CHILD_DOC = {
  id: 2,
  name: 'Acme Branch',
  code: 'ACME-01',
  slug: 'acme-branch',
  type: 'illaka',
  parent: 1,
  active: true,
}

const OTHER_PARENT_DOC = {
  id: 5,
  name: 'Beta Holdings',
  code: 'BETA',
  slug: 'beta',
  type: 'central',
  parent: null,
  active: true,
}

const OTHER_CHILD_DOC = {
  id: 6,
  name: 'Beta Branch',
  code: 'BETA-01',
  slug: 'beta-branch',
  type: 'illaka',
  parent: 5,
  active: true,
}

function renderSettings() {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: vi.fn() }}>
      <Settings />
    </LangContext.Provider>,
  )
}

function mockApi({
  multiCompanyEnabled = true,
  docs = [PARENT_DOC],
}: { multiCompanyEnabled?: boolean; docs?: unknown[] } = {}) {
  const apiMock = vi.mocked(api)
  apiMock.mockReset()
  apiMock.mockImplementation(async (path: string, options?: any) => {
    if (path === '/globals/billing-settings') {
      if (options?.method === 'POST') return {}
      return {
        multiCompanyEnabled,
        companyName: 'Acme',
        defaultCurrency: 'NPR',
        calendarType: 'BS',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      }
    }
    if (path === '/tenants') {
      if (options?.method === 'POST') return { doc: { id: 3, name: options.body?.name } }
      return { docs }
    }
    if (path.startsWith('/tenants/')) {
      return { doc: { id: 1 } }
    }
    return { docs: [] }
  })
  return apiMock
}

/** Wait until the company list has rendered so the profile is fully resolved. */
async function waitForCompanyList() {
  await screen.findByText(/Sub-Companies & Branches/)
  await screen.findByText('Acme Branch').catch(() => {})
  await waitFor(() => expect(screen.queryByText('Loading companies & branches…')).toBeNull())
}

describe('Settings → Company Profile company setup', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    engineMock.resolveLocalId.mockResolvedValue(null)
    engineMock.removeDoc.mockResolvedValue(undefined)
    authState.current = { role: 'super-admin' }
    tenantState.current = {
      tenantId: 1,
      tenants: [
        { id: 1, name: 'Acme', code: 'ACME', slug: 'acme', type: 'central', parentId: null },
      ],
      isCentral: true,
      isIllaka: false,
      isSuperAdmin: true,
      isAdmin: true,
    }
  })

  it('shows a read-only profile until Edit Organisation is clicked', async () => {
    mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()
    await waitForCompanyList()

    // No form inputs in read-only mode, and the old separate tenant-record
    // link is gone (code/slug/status now live inside Edit Organisation).
    expect(screen.queryByPlaceholderText('e.g. Syasyah Samaj')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Save$/ })).toBeNull()
    expect(screen.queryByText(/Edit code, slug & status/i)).toBeNull()

    // Current parent's details are shown (profile card + parent rows).
    expect(screen.getAllByText('Acme').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    const nameInput = await screen.findByPlaceholderText('e.g. Syasyah Samaj')
    expect(nameInput).toHaveValue('Acme')
    expect(screen.getByRole('button', { name: /^Save$/ })).toBeInTheDocument()

    fireEvent.change(nameInput, { target: { value: 'Acme Draft' } })
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }))
    await waitFor(() => expect(screen.queryByPlaceholderText('e.g. Syasyah Samaj')).toBeNull())
  })

  it('opens the organisation editor as a dialog and closes it without saving on Escape', async () => {
    const apiMock = mockApi()
    renderSettings()
    await waitForCompanyList()

    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    const dialog = screen.getByRole('dialog', { name: /Edit Organisation/i })
    expect(dialog).toBeInTheDocument()

    const save = within(dialog).getByRole('button', { name: /^Save$/ })
    expect(save).toBeDisabled()

    const nameInput = within(dialog).getByPlaceholderText('e.g. Syasyah Samaj')
    fireEvent.change(nameInput, { target: { value: 'Discarded Draft' } })
    await waitFor(() => expect(save).toBeEnabled())

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(apiMock).not.toHaveBeenCalledWith('/tenants/1', expect.objectContaining({ method: 'PATCH' }))

    // Reopening shows the saved values, not the discarded draft.
    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    expect(screen.getByPlaceholderText('e.g. Syasyah Samaj')).toHaveValue('Acme')
  })

  it('closes the organisation dialog from the backdrop and the close button', async () => {
    mockApi()
    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    fireEvent.click(screen.getByTestId('edit-organisation-backdrop'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Close/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('creates a parent company and announces the change so the header selector refreshes', async () => {
    const apiMock = mockApi()
    const changed = vi.fn()
    window.addEventListener('billing-settings-changed', changed)

    renderSettings()
    await waitForCompanyList()
    fireEvent.click(screen.getByRole('button', { name: /Add Parent Company/i }))

    fireEvent.change(await screen.findByPlaceholderText('e.g. ABC Company'), {
      target: { value: 'New Parent Co' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Create Parent Company$/ }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/tenants', expect.objectContaining({ method: 'POST' })),
    )
    await waitFor(() => expect(changed).toHaveBeenCalled())
    window.removeEventListener('billing-settings-changed', changed)
  })

  it('persists the organisation profile to the parent tenant, not only to globals', async () => {
    const apiMock = mockApi()
    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    const nameInput = await screen.findByPlaceholderText('e.g. Syasyah Samaj')
    await waitFor(() => expect(nameInput).toHaveValue('Acme'))
    fireEvent.change(nameInput, {
      target: { value: 'Acme Renamed' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/tenants/1',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.objectContaining({ name: 'Acme Renamed' }),
        }),
      ),
    )
    // globals are still written as the documents mirror
    expect(apiMock).toHaveBeenCalledWith(
      '/globals/billing-settings',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('saves code, slug and status in the same Edit Organisation form', async () => {
    const apiMock = mockApi()
    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    const codeInput = await screen.findByPlaceholderText('e.g. C00')
    const slugInput = screen.getByPlaceholderText('e.g. syasyah-samaj')
    expect(codeInput).toHaveValue('ACME')
    expect(slugInput).toHaveValue('acme')

    fireEvent.change(codeInput, { target: { value: 'acme2' } })
    fireEvent.change(slugInput, { target: { value: 'acme-renamed' } })
    fireEvent.click(screen.getByLabelText(/Active company/i))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/tenants/1',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.objectContaining({
            code: 'ACME2',
            slug: 'acme-renamed',
            active: false,
          }),
        }),
      ),
    )
  })

  it('derives the slug from the name when the slug field is cleared', async () => {
    const apiMock = mockApi()
    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Edit Organisation/i }))
    const nameInput = await screen.findByPlaceholderText('e.g. Syasyah Samaj')
    const slugInput = screen.getByPlaceholderText('e.g. syasyah-samaj')
    fireEvent.change(nameInput, { target: { value: 'Acme Holdings' } })
    fireEvent.change(slugInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/tenants/1',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.objectContaining({ slug: 'acme-holdings' }),
        }),
      ),
    )
  })

  it('lists only the children of the active parent company', async () => {
    mockApi({
      multiCompanyEnabled: true,
      docs: [PARENT_DOC, CHILD_DOC, OTHER_PARENT_DOC, OTHER_CHILD_DOC],
    })
    renderSettings()
    await waitForCompanyList()

    expect(screen.getByText('Acme Branch')).toBeInTheDocument()
    expect(screen.queryByText('Beta Branch')).toBeNull()
  })

  it('switches company from the Switch Organisation picker', async () => {
    mockApi({
      multiCompanyEnabled: true,
      docs: [PARENT_DOC, CHILD_DOC, OTHER_PARENT_DOC, OTHER_CHILD_DOC],
    })
    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Switch Organisation/i }))
    const dialog = await screen.findByRole('dialog', { name: /Switch Organisation/i })
    expect(within(dialog).getByText('Beta Holdings')).toBeInTheDocument()
    expect(within(dialog).getByText('Beta Branch')).toBeInTheDocument()
    expect(within(dialog).getByText('Acme Branch')).toBeInTheDocument()

    fireEvent.click(within(dialog).getByText('Acme Branch'))
    expect(setTenantId).toHaveBeenCalledWith('2')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('hides Switch Organisation when only one company exists', async () => {
    mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC] })
    renderSettings()
    await waitForCompanyList()

    expect(screen.queryByRole('button', { name: /Switch Organisation/i })).toBeNull()
  })

  it('shows the hierarchy read-only when multi-company is off but companies exist', async () => {
    const apiMock = mockApi({ multiCompanyEnabled: false, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()

    await screen.findByText(/Sub-Companies & Branches/)
    expect(
      screen.getByText(
        (_content, el) => el?.tagName === 'P' && /Multi-Company is/.test(el.textContent || ''),
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add Parent Company/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Add Sub-Company/i })).toBeNull()
    expect(screen.queryByText('Single-Company Mode Active')).toBeNull()
    // the existing companies stay browsable/switchable
    expect(await screen.findByText('Acme Branch')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Switch$/ }))
    expect(setTenantId).toHaveBeenCalledWith('2')

    fireEvent.click(screen.getByRole('button', { name: /Enable Multi-Company/i }))
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/globals/billing-settings', {
        method: 'POST',
        body: { multiCompanyEnabled: true },
      }),
    )
  })

  it('deletes a sub-company through the resumable purge endpoint after confirmation', async () => {
    const apiMock = mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, CHILD_DOC] })
    const changed = vi.fn()
    window.addEventListener('billing-settings-changed', changed)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Delete Acme Branch/i }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/data-ops/purge-tenant',
        expect.objectContaining({
          method: 'POST',
          body: { tenant: '2', confirm: '2' },
        }),
      ),
    )
    await waitFor(() => expect(changed).toHaveBeenCalled())
    // The deleted tenant is dropped from the offline cache so cache-first
    // lists cannot resurrect it.
    expect(engineMock.removeDoc).toHaveBeenCalledWith('tenants', '2')
    window.removeEventListener('billing-settings-changed', changed)
    confirmSpy.mockRestore()
  })

  it('deletes a just-created sub-company by resolving its local id', async () => {
    const localChild = { ...CHILD_DOC, id: 'local-42' }
    const apiMock = mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, localChild] })
    engineMock.resolveLocalId.mockResolvedValue(42)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Delete Acme Branch/i }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/data-ops/purge-tenant',
        expect.objectContaining({
          method: 'POST',
          body: { tenant: '42', confirm: '42' },
        }),
      ),
    )
    expect(engineMock.resolveLocalId).toHaveBeenCalledWith('local-42')
    expect(engineMock.removeDoc).toHaveBeenCalledWith('tenants', 'local-42')
    expect(engineMock.removeDoc).toHaveBeenCalledWith('tenants', '42')
    confirmSpy.mockRestore()
  })

  it('refuses to delete a local row that has not synced yet', async () => {
    const localChild = { ...CHILD_DOC, id: 'local-42' }
    const apiMock = mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, localChild] })
    engineMock.resolveLocalId.mockResolvedValue(null)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Delete Acme Branch/i }))

    await waitFor(() => expect(engineMock.resolveLocalId).toHaveBeenCalledWith('local-42'))
    expect(apiMock).not.toHaveBeenCalledWith('/data-ops/purge-tenant', expect.anything())
    confirmSpy.mockRestore()
  })

  it('does nothing when the delete confirmation is dismissed', async () => {
    const apiMock = mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, CHILD_DOC] })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)

    renderSettings()
    await waitForCompanyList()

    fireEvent.click(screen.getByRole('button', { name: /Delete Acme Branch/i }))

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled())
    expect(apiMock).not.toHaveBeenCalledWith('/data-ops/purge-tenant', expect.anything())
    confirmSpy.mockRestore()
  })

  it('never offers delete for the company currently in use', async () => {
    // Active company is the child (id 2): its own row must not be deletable.
    tenantState.current = {
      ...tenantState.current,
      tenantId: 2,
    }
    mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()
    await waitForCompanyList()

    expect(screen.queryByRole('button', { name: /Delete Acme Branch/i })).toBeNull()
  })

  it('shows delete only to roles that may manage companies', async () => {
    // Non-admin central roles (e.g. central-exec) get no delete action.
    authState.current = { role: 'central-exec' }
    mockApi({ multiCompanyEnabled: true, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()
    await waitForCompanyList()
    expect(screen.queryByRole('button', { name: /Delete Acme Branch/i })).toBeNull()
  })

  it('lets a super-admin clean up sub-companies while multi-company is disabled', async () => {
    mockApi({ multiCompanyEnabled: false, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()
    await waitForCompanyList()

    // Hierarchy is read-only for adding/editing, but a super-admin can still
    // delete an unwanted sub-company (switch/delete remain available).
    expect(screen.queryByRole('button', { name: /Add Sub-Company/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Delete Acme Branch/i })).toBeInTheDocument()
  })

  it('does not let a plain admin delete while multi-company is disabled', async () => {
    authState.current = { role: 'admin' }
    mockApi({ multiCompanyEnabled: false, docs: [PARENT_DOC, CHILD_DOC] })
    renderSettings()
    await waitForCompanyList()

    expect(screen.getByRole('button', { name: /^Switch$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete Acme Branch/i })).toBeNull()
  })

  it('still shows single-company mode when only one company exists', async () => {
    mockApi({ multiCompanyEnabled: false, docs: [PARENT_DOC] })
    renderSettings()

    expect(await screen.findByText('Single-Company Mode Active')).toBeInTheDocument()
    expect(screen.queryByText(/Multi-Company is disabled/i)).toBeNull()
    expect(screen.queryByText(/Companies & Sub-Companies Hierarchy/)).toBeNull()
  })
})
