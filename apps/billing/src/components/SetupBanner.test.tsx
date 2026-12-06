/**
 * SetupBanner component tests.
 * Sticky setup notice: skip routes, loading/complete/in-use guards, dismissal
 * per tenant and the step → wizard links.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import SetupBanner from './SetupBanner'

const locationMock = vi.hoisted(() => ({ pathname: '/dashboard' }))
const setupMock = vi.hoisted(() => ({ value: {} as any }))
const tenantMock = vi.hoisted(() => ({ value: { tenantId: 1 as number | null } }))

vi.mock('react-router-dom', () => ({
  Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
  useLocation: () => locationMock,
}))

vi.mock('../lib/setup', async (importOriginal) => {
  const original = await importOriginal<typeof import('../lib/setup')>()
  return { ...(original as object), useSetupStatus: () => setupMock.value }
})

vi.mock('../lib/tenant', () => ({
  useTenant: () => tenantMock.value,
}))

const status = (overrides: Partial<Record<string, unknown>> = {}) => ({
  loading: false,
  company: true,
  fiscalYear: true,
  chart: true,
  defaults: true,
  complete: false,
  missingCount: 0,
  inUse: false,
  ...overrides,
})

function baseStatus(overrides: Partial<Record<string, unknown>> = {}) {
  return status({ company: false, missingCount: 1, ...overrides })
}

beforeEach(() => {
  vi.clearAllMocks()
  locationMock.pathname = '/dashboard'
  tenantMock.value = { tenantId: 1 }
  setupMock.value = baseStatus()
  try {
    sessionStorage.clear()
  } catch {
    /* ignore */
  }
})

describe('SetupBanner', () => {
  it('is hidden on the setup wizard route', () => {
    locationMock.pathname = '/setup'
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('is hidden on payroll routes', () => {
    locationMock.pathname = '/payroll/run'
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('is hidden while setup status is loading', () => {
    setupMock.value = baseStatus({ loading: true })
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('is hidden once setup is complete', () => {
    setupMock.value = baseStatus({ complete: true })
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('is hidden when the books are already in use', () => {
    setupMock.value = baseStatus({ inUse: true })
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('is hidden when no steps are missing', () => {
    setupMock.value = status()
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('lists the missing steps with links into the wizard', () => {
    render(<SetupBanner />)
    expect(screen.getByText('Setup incomplete')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add your company name' })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.getByRole('link', { name: 'Finish setup' })).toHaveAttribute('href', '/setup')
    expect(screen.getByText(/1 step/)).toBeInTheDocument()
  })

  it('pluralises the missing-step counter', () => {
    setupMock.value = baseStatus({ company: true, chart: false, defaults: false, missingCount: 2 })
    render(<SetupBanner />)
    expect(screen.getByText(/2 step/)).toBeInTheDocument()
  })

  it('dismisses for the current tenant and hides the banner', () => {
    render(<SetupBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(sessionStorage.getItem('setup-banner-dismissed')).toBe('1')
    expect(screen.queryByText('Setup incomplete')).not.toBeInTheDocument()
  })

  it('stays dismissed on remount for the same tenant', () => {
    sessionStorage.setItem('setup-banner-dismissed', '1')
    const { container } = render(<SetupBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('re-shows the banner for a different tenant', () => {
    sessionStorage.setItem('setup-banner-dismissed', '2')
    tenantMock.value = { tenantId: 1 }
    render(<SetupBanner />)
    expect(screen.getByText('Setup incomplete')).toBeInTheDocument()
  })

  it('shows the banner when the tenant id is unset', () => {
    tenantMock.value = { tenantId: null }
    sessionStorage.setItem('setup-banner-dismissed', 'x')
    render(<SetupBanner />)
    expect(screen.getByText('Setup incomplete')).toBeInTheDocument()
  })
})
