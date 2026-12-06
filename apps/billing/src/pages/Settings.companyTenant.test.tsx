/**
 * Settings → Company Profile (company setup) regression tests.
 *
 * The multi-company hierarchy creates tenants from inside Settings. The header
 * company switcher and tenant context both hydrate from the `/tenants` list and
 * only refresh when the app receives `billing-settings-changed`, so the section
 * must announce changes on that same event (otherwise a freshly created company
 * stays invisible in the header selector until a full reload).
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LangContext } from '../lib/i18n'
import Settings from './Settings'
import { api } from '../lib/api'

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
}))

vi.mock('../lib/auth', () => ({
  authClient: {
    useSession: () => ({
      data: { user: { id: '1', email: 'demo@syasyahsamaj.com', role: 'super-admin' } },
    }),
  },
  clearCachedSession: vi.fn(),
  isAdminUser: () => true,
  isSuperAdminUser: () => true,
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
  useTenant: () => ({
    tenantId: 1,
    tenants: [{ id: 1, name: 'Acme', code: 'ACME', slug: 'acme', type: 'central', parentId: null }],
    setTenantId: vi.fn(),
  }),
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

function renderSettings() {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: vi.fn() }}>
      <Settings />
    </LangContext.Provider>,
  )
}

function mockApi() {
  const apiMock = vi.mocked(api)
  apiMock.mockReset()
  apiMock.mockImplementation(async (path: string, options?: any) => {
    if (path === '/globals/billing-settings') {
      return {
        multiCompanyEnabled: true,
        companyName: 'Acme',
        defaultCurrency: 'NPR',
        calendarType: 'BS',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      }
    }
    if (path === '/tenants') {
      if (options?.method === 'POST') return { doc: { id: 2, name: options.body?.name } }
      return { docs: [PARENT_DOC] }
    }
    return { docs: [] }
  })
  return apiMock
}

describe('Settings → Company Profile company setup', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('renders the multi-company hierarchy when multi-company is enabled', async () => {
    mockApi()
    renderSettings()

    expect(await screen.findByText('Companies & Sub-Companies Hierarchy')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add Parent Company/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add Sub-Company/i })).toBeInTheDocument()
  })

  it('creates a parent company and announces the change so the header selector refreshes', async () => {
    const apiMock = mockApi()
    const changed = vi.fn()
    window.addEventListener('billing-settings-changed', changed)

    renderSettings()
    await screen.findByText('Companies & Sub-Companies Hierarchy')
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
})
