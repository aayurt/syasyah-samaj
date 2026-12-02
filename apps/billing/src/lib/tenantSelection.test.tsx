/**
 * Company-switcher persistence: an explicit tenant switch must rewrite
 * `billing.selectedCompany` (used by the post-login company gate and the
 * `x-parent-company-id` headers) and emit TENANT_CHANGED_EVENT so the gate in
 * App does not snap back to the previously stored company.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, waitFor, act } from '@testing-library/react'
import { TenantProvider, useTenant, TENANT_CHANGED_EVENT } from './tenant'

vi.mock('./auth', () => ({
  authClient: {
    useSession: () => ({
      data: { user: { email: 'demo@example.com', role: 'super-admin' } },
    }),
    signOut: vi.fn(),
  },
}))

const tenants = [
  { id: 'parent-1', code: 'ACC-B', name: 'Acceptance Central B', type: 'central' },
  { id: 'child-1', code: 'ACC-B1', name: 'Acceptance Branch B1', type: 'illaka', parent: 'parent-1' },
  { id: 'parent-2', code: 'PBP', name: 'PBP', type: 'central' },
]

vi.mock('./api', () => ({
  api: vi.fn((path: string) => {
    if (path === '/tenants') return Promise.resolve({ docs: tenants })
    return Promise.resolve({})
  }),
  getEngine: () => ({ setTenant: vi.fn() }),
}))

let ctx: ReturnType<typeof useTenant> | null = null

function Probe() {
  ctx = useTenant()
  return null
}

describe('TenantProvider company selection sync', () => {
  beforeEach(() => {
    localStorage.clear()
    ctx = null
  })

  it('persists the selected child company with its parent and notifies listeners', async () => {
    const changed = vi.fn()
    window.addEventListener(TENANT_CHANGED_EVENT, changed)
    render(
      <TenantProvider>
        <Probe />
      </TenantProvider>,
    )
    await waitFor(() => expect(ctx?.tenants).toHaveLength(3))

    act(() => ctx!.setTenantId('child-1'))

    expect(localStorage.getItem('billing.tenant')).toBe('child-1')
    const stored = JSON.parse(localStorage.getItem('billing.selectedCompany') || '{}')
    expect(stored.companyId).toBe('child-1')
    expect(stored.parentCompanyId).toBe('parent-1')
    expect(stored.userEmail).toBe('demo@example.com')
    expect(changed).toHaveBeenCalled()
    window.removeEventListener(TENANT_CHANGED_EVENT, changed)
  })

  it('clears the parent for a parent-company selection', async () => {
    render(
      <TenantProvider>
        <Probe />
      </TenantProvider>,
    )
    await waitFor(() => expect(ctx?.tenants).toHaveLength(3))

    act(() => ctx!.setTenantId('parent-2'))

    const stored = JSON.parse(localStorage.getItem('billing.selectedCompany') || '{}')
    expect(stored.companyId).toBe('parent-2')
    expect(stored.parentCompanyId).toBeNull()
  })
})
