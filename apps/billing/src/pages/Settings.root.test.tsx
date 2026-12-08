/**
 * Settings root landing view tests.
 *
 * The root grid groups the configuration cards into Organisation,
 * Accounting Setup and Preferences. Each card must keep its existing
 * `/settings/:section` deep link so setup flows and bookmarks still work.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LangContext } from '../lib/i18n'
import Settings from './Settings'
import { api } from '../lib/api'

vi.mock('react-router-dom', () => ({
  Link: ({ to, children, className, ...rest }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
}))

vi.mock('../lib/api', () => ({
  api: vi.fn(() => Promise.resolve({ docs: [] })),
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
    fyTenantId: 10,
  }),
  findOverlappingFiscalYear: () => null,
}))

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({
    tenantId: 10,
    tenants: [
      {
        id: 10,
        name: 'Illaka 8',
        code: 'SYAS-08',
        slug: 'illaka-8',
        type: 'illaka',
        parentId: 1,
        isNonProfit: false,
      },
    ],
    setTenantId: vi.fn(),
  }),
  useTenantQuery: () => ({}),
  getActiveTenantId: () => '10',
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

function renderRoot() {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: vi.fn() }}>
      <Settings />
    </LangContext.Provider>,
  )
}

function groupFor(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { name, level: 2 })
  const section = heading.closest('section')
  expect(section).not.toBeNull()
  return section as HTMLElement
}

describe('Settings root view', () => {
  beforeEach(() => {
    localStorage.clear()
    const apiMock = vi.mocked(api)
    apiMock.mockReset()
    apiMock.mockImplementation(async () => ({ docs: [] }))
  })

  it('renders the page header and the three settings groups in order', () => {
    renderRoot()

    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
    expect(
      screen.getByText('Manage organization preferences, ledger defaults, and system configuration.'),
    ).toBeInTheDocument()

    const groups = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(groups).toEqual([
      'Company Configuration',
      'Access Management',
      'Accounting Configuration',
      'System & Personal',
    ])
  })

  it('places each card in its group and preserves every /settings/:section link', () => {
    renderRoot()

    const expected: Record<string, string[]> = {
      'Company Configuration': [
        'company',
        'features',
        // Sidebar & Navigation: shown because the fallback configuration is
        // permissive (canConfigure true) when no provider is mounted.
        'sidebar',
        'transactions',
        'accounting',
        'donation-membership',
        'fiscal',
        'calendar',
        'tax',
        'inventory',
        'fixed-assets',
      ],
      'Access Management': ['users', 'roles', 'approvals'],
      'Accounting Configuration': ['default-accounts', 'coa', 'sequences'],
      'System & Personal': ['language', 'account'],
    }

    for (const [group, ids] of Object.entries(expected)) {
      const links = within(groupFor(group)).getAllByRole('link')
      expect(links.map((a) => a.getAttribute('href'))).toEqual(
        ids.map((id) => `/settings/${id}`),
      )
    }

    // All nine destination routes remain reachable from the root.
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    for (const id of Object.values(expected).flat()) {
      expect(hrefs).toContain(`/settings/${id}`)
    }
  })

  it('opens the Add user dialog from the Users card', () => {
    renderRoot()

    const usersCard = screen.getByRole('link', { name: 'Users' }).closest('div')
    expect(usersCard).not.toBeNull()

    const addButton = within(usersCard as HTMLElement).getByRole('button', { name: 'Add user' })
    expect(addButton).toHaveTextContent('Add')
    fireEvent.click(addButton)

    const dialog = screen.getByRole('dialog', { name: 'Add user' })
    expect(within(dialog).getByLabelText(/Full name/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/^Email/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/Temporary password/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/Data Entry Operator/)).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Create user' })).toBeInTheDocument()
  })

  it('submits a new company user immediately instead of queueing an offline write', async () => {
    const apiMock = vi.mocked(api)
    apiMock.mockImplementation(async (path) =>
      path === '/company-users' ? { user: { id: 123 } } : { docs: [] },
    )
    renderRoot()

    const usersCard = screen.getByRole('link', { name: 'Users' }).closest('div')
    const addButton = within(usersCard as HTMLElement).getByRole('button', { name: 'Add user' })
    fireEvent.click(addButton)

    const dialog = screen.getByRole('dialog', { name: 'Add user' })
    fireEvent.change(within(dialog).getByLabelText(/Full name/), { target: { value: 'Sita Sharma' } })
    fireEvent.change(within(dialog).getByLabelText(/^Email/), {
      target: { value: 'sita@example.com' },
    })
    fireEvent.change(within(dialog).getByLabelText(/Temporary password/), {
      target: { value: 'TempPass123!' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create user' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/company-users', {
        method: 'POST',
        immediate: true,
        body: {
          tenantId: 10,
          name: 'Sita Sharma',
          email: 'sita@example.com',
          phoneNumber: '',
          password: 'TempPass123!',
          roles: ['data-entry'],
        },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add user' })).toBeNull())
  })

  it('keeps the dialog open and shows the server error when user creation fails', async () => {
    const apiMock = vi.mocked(api)
    apiMock.mockImplementation(async (path) => {
      if (path === '/company-users') throw new Error('A user with this email already exists.')
      return { docs: [] }
    })
    renderRoot()

    const usersCard = screen.getByRole('link', { name: 'Users' }).closest('div')
    fireEvent.click(within(usersCard as HTMLElement).getByRole('button', { name: 'Add user' }))

    const dialog = screen.getByRole('dialog', { name: 'Add user' })
    fireEvent.change(within(dialog).getByLabelText(/Full name/), { target: { value: 'Sita Sharma' } })
    fireEvent.change(within(dialog).getByLabelText(/^Email/), {
      target: { value: 'sita@example.com' },
    })
    fireEvent.change(within(dialog).getByLabelText(/Temporary password/), {
      target: { value: 'TempPass123!' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create user' }))

    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/company-users', expect.anything()))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A user with this email already exists.',
    )
    expect(screen.getByRole('dialog', { name: 'Add user' })).toBeInTheDocument()
  })

  it('keeps card titles and live subtitles inside each group', () => {
    renderRoot()

    const companyGroup = groupFor('Company Configuration')
    expect(within(companyGroup).getByText('Company Profile')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Features & Modules')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Transaction Types')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Accounting Configuration')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Fiscal Settings')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Calendar')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Tax & Billing')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Inventory')).toBeInTheDocument()
    expect(within(companyGroup).getByText('Fixed Assets')).toBeInTheDocument()

    // Working-year subtitle comes from the fiscal-year hook.
    expect(within(companyGroup).getByText(/2084-85/)).toBeInTheDocument()

    expect(within(groupFor('Access Management')).getByText('Users')).toBeInTheDocument()
    expect(within(groupFor('Access Management')).getByText('Roles & Permissions')).toBeInTheDocument()
    expect(within(groupFor('Access Management')).getByText('Approval Workflows')).toBeInTheDocument()

    expect(within(groupFor('Accounting Configuration')).getByText('Default posting accounts')).toBeInTheDocument()
    expect(within(groupFor('Accounting Configuration')).getByText('Chart of Accounts')).toBeInTheDocument()
    expect(within(groupFor('Accounting Configuration')).getByText('Number Series')).toBeInTheDocument()
    expect(within(groupFor('Accounting Configuration')).getByText('0 accounts · 0 groups')).toBeInTheDocument()

    expect(within(groupFor('System & Personal')).getByText('Language')).toBeInTheDocument()
    expect(within(groupFor('System & Personal')).getByText('My Account')).toBeInTheDocument()
    expect(within(groupFor('System & Personal')).getByText('English / नेपाली')).toBeInTheDocument()
  })

  it('keeps the root description and group headings translated in Nepali', () => {
    render(
      <LangContext.Provider value={{ lang: 'ne', setLang: vi.fn() }}>
        <Settings />
      </LangContext.Provider>,
    )

    expect(screen.getByRole('heading', { name: 'सेटिङहरू', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'कम्पनी कन्फिगरेसन', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'पहुँच व्यवस्थापन', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'लेखा कन्फिगरेसन', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'प्रणाली र व्यक्तिगत', level: 2 })).toBeInTheDocument()
  })
})
