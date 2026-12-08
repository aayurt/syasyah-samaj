/**
 * Breadcrumbs component tests.
 * Root dashboard, mapped route labels, nested path links and unknown segments.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Breadcrumbs } from './Breadcrumbs'
import { LangContext } from '../../lib/i18n'

const locationMock = vi.hoisted(() => ({ pathname: '/' }))

vi.mock('react-router-dom', () => ({
  useLocation: () => locationMock,
  Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

function renderWith(pathname: string, lang: 'en' | 'ne' = 'en') {
  locationMock.pathname = pathname
  return render(
    <LangContext.Provider value={{ lang, setLang: () => {} }}>
      <Breadcrumbs />
    </LangContext.Provider>,
  )
}

beforeEach(() => {
  locationMock.pathname = '/'
})

describe('Breadcrumbs', () => {
  it('shows only the dashboard label at the root', () => {
    const { container } = renderWith('/')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(container.textContent).toContain('Dashboard')
    expect(container.querySelectorAll('a')).toHaveLength(0)
  })

  it('renders a single mapped segment as the current page', () => {
    renderWith('/accounts')
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.textContent).toContain('Home')
    expect(nav.textContent).toContain('Accounts')
    // Only the Home link is rendered; the last segment is a plain span.
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('renders intermediate mapped segments as links', () => {
    renderWith('/accounts/opening-balances')
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(2)
    expect(links[0]).toHaveAttribute('href', '/')
    expect(links[1]).toHaveAttribute('href', '/accounts')
    expect(links[1].textContent).toContain('Accounts')
  })

  it('falls back to the raw segment when the route is unknown', () => {
    renderWith('/unknown-segment')
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.textContent).toContain('unknown-segment')
  })

  it('translates known segments for the Nepali dictionary', () => {
    renderWith('/reports', 'ne')
    // The nav landmark label is localized too, so query it without a name.
    const nav = screen.getByRole('navigation')
    expect(nav.textContent).not.toContain('nav.reportsHub')
    expect(nav.textContent?.length).toBeGreaterThan(0)
  })

  it('names the voucher list All Transactions instead of the raw route', () => {
    renderWith('/vouchers')
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.textContent).toContain('All Transactions')
    expect(nav.textContent).not.toContain('vouchers')
  })

  it('labels the document-type segment with the human document name', () => {
    renderWith('/vouchers/new/sales-invoice')
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.textContent).toContain('New transaction')
    expect(nav.textContent).toContain('Sales Invoice')
  })

  it('normalizes legacy short document-type aliases in the crumb', () => {
    renderWith('/vouchers/new/receipt')
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav.textContent).toContain('Receipt')
    expect(nav.textContent).not.toContain('receipt-voucher')
  })
})
