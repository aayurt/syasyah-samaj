/**
 * CompanyConfigurationProvider resilience tests.
 *
 * Regression coverage for the boot-time crash
 * `Cannot read properties of undefined (reading 'map')` in `toRecords`:
 * a stale cached payload (or a partial API response) without the resolved
 * `modules`/`transactions` arrays used to take the whole SPA down at render.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MODULES, defaultCompanyConfiguration } from '@shared/capabilities'
import { CompanyConfigurationProvider, useCompanyConfiguration } from '../companyConfiguration'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../api', () => ({ api: apiMock }))

vi.mock('../tenant', () => ({
  useTenant: () => ({ tenantId: 1, role: 'super-admin' }),
}))

function Probe() {
  const { modules, transactions } = useCompanyConfiguration()
  return (
    <>
      <span data-testid="module-count">{Object.keys(modules).length}</span>
      <span data-testid="transaction-count">{Object.keys(transactions).length}</span>
    </>
  )
}

function SaveProbe() {
  const { modules, transactions, saveConfiguration } = useCompanyConfiguration()
  return (
    <>
      <span data-testid="module-count">{Object.keys(modules).length}</span>
      <span data-testid="transaction-count">{Object.keys(transactions).length}</span>
      <button
        type="button"
        onClick={() =>
          void saveConfiguration({ transactions: { salesInvoice: false }, preset: 'custom' })
        }
      >
        save
      </button>
    </>
  )
}

function renderProvider(children: React.ReactNode = <Probe />) {
  return render(
    <CompanyConfigurationProvider>{children}</CompanyConfigurationProvider>,
  )
}

function payload(configuration: ReturnType<typeof defaultCompanyConfiguration>) {
  return {
    tenantId: 1,
    source: 'company' as const,
    configuration,
    permissions: { patterns: [], permissions: [], roles: [], isSuperAdmin: true, isCompanyAdmin: true },
    canConfigure: true,
  }
}

beforeEach(() => {
  localStorage.clear()
  apiMock.mockReset()
})

describe('CompanyConfigurationProvider resilience', () => {
  it('boots from a legacy cache entry that predates the resolved arrays', async () => {
    const configuration = defaultCompanyConfiguration()
    // Shape written by an older build: configuration only, no `modules` array.
    localStorage.setItem(
      'billing.companyConfiguration',
      JSON.stringify({
        '1': {
          tenantId: 1,
          source: 'company',
          configuration,
          permissions: {
            patterns: [],
            permissions: [],
            roles: [],
            isSuperAdmin: true,
            isCompanyAdmin: true,
          },
        },
      }),
    )
    apiMock.mockResolvedValue({
      tenantId: 1,
      source: 'company',
      configuration,
      permissions: { patterns: [], permissions: [], roles: [], isSuperAdmin: true, isCompanyAdmin: true },
      canConfigure: true,
    })

    renderProvider()

    await waitFor(() =>
      expect(screen.getByTestId('module-count')).toHaveTextContent(String(MODULES.length)),
    )
    // The cache is rewritten in the current shape (versioned wrapper).
    await waitFor(() => {
      const cached = JSON.parse(localStorage.getItem('billing.companyConfiguration') || '{}')
      expect(cached['1']?.v).toBe(2)
    })
  })

  it('recovers when the API response is missing resolved arrays and permissions', async () => {
    const base = defaultCompanyConfiguration()
    apiMock.mockResolvedValue({
      tenantId: 1,
      source: 'legacy',
      configuration: { ...base, modules: { ...base.modules, payroll: true } },
    })

    renderProvider()

    await waitFor(() =>
      expect(screen.getByTestId('module-count')).toHaveTextContent(String(MODULES.length)),
    )
    expect(Number((screen.getByTestId('transaction-count').textContent ?? '').trim())).toBeGreaterThan(0)
  })

  it('ignores cached entries with an unknown shape', () => {
    localStorage.setItem(
      'billing.companyConfiguration',
      JSON.stringify({ '1': { v: 99, payload: {} } }),
    )
    // Never resolves — the provider must still boot from the fallback snapshot.
    apiMock.mockReturnValue(new Promise(() => {}))

    renderProvider()

    expect(screen.getByTestId('module-count')).toHaveTextContent(String(MODULES.length))
  })

  it('saves through the custom endpoint immediately instead of queueing to the outbox', async () => {
    const configuration = defaultCompanyConfiguration()
    apiMock.mockResolvedValue(payload(configuration))

    renderProvider(<SaveProbe />)
    await waitFor(() =>
      expect(screen.getByTestId('module-count')).toHaveTextContent(String(MODULES.length)),
    )

    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => {
      const patchCall = apiMock.mock.calls.find(([path, options]) =>
        String(path) === '/company-configuration' && (options as { method?: string })?.method === 'PATCH',
      )
      expect(patchCall).toBeTruthy()
      // Custom (non-collection) endpoints must bypass the offline outbox:
      // offlineWrite turns "PATCH without an id" into a create op on a
      // non-existent collection, and the batch sync endpoint rejects it —
      // the save would toast success while persisting nothing.
      expect(patchCall?.[1]).toMatchObject({ immediate: true })
    })
  })
})
