/**
 * Account Mappings page — company scoping, consolidation payload and error UI.
 *
 * Regression pins:
 * - the page must not call the API without an active company (used to render an
 *   empty, broken table for "All companies" users);
 * - a branch company creates branch-scope rows against its PARENT accounting
 *   entity (`parentTenant`), not against itself;
 * - writes pass `immediate: true` because `account-mappings` is not on the
 *   offline sync allow-list (queued writes would never land);
 * - a failed load shows an inline banner with Retry instead of a blank table.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import AccountMappings from './AccountMappings'

const apiMock = vi.hoisted(() => vi.fn())
const tenantState = vi.hoisted(() => ({ tenantId: '42' as string }))
const lists = vi.hoisted(() => ({
  mappings: [] as unknown[],
  accounts: [] as unknown[],
  templates: [] as unknown[],
}))

const { syncState, tStable, queryCache } = vi.hoisted(() => ({
  syncState: { online: true, syncingCount: 0, lastSyncAt: null as number | null, cacheVersion: 1 },
  tStable: (key: string, fallback?: string) => fallback ?? key,
  queryCache: new Map<string, Record<string, string>>(),
}))

vi.mock('../lib/api', () => ({
  api: apiMock,
  useSyncState: () => syncState,
  getEngine: () => ({}),
}))

vi.mock('../lib/useCachedList', () => ({
  useCachedList: (slug: string) => {
    const docs =
      slug === 'account-mappings'
        ? lists.mappings
        : slug === 'gl-accounts'
          ? lists.accounts
          : lists.templates
    return { docs, setDocs: vi.fn(), loading: false, error: '' }
  },
}))

const TENANTS = [
  { id: '1', name: 'Syasyah Samaj', parentId: null },
  { id: '41', name: 'ABC Company', parentId: null },
  { id: '42', name: 'Branch A', parentId: 41 },
]

vi.mock('../lib/tenant', () => ({
  useTenant: () => ({
    tenantId: tenantState.tenantId,
    setTenantId: vi.fn(),
    tenants: TENANTS,
    isCentral: true,
  }),
  useTenantQuery: () => {
    const key = tenantState.tenantId
    if (!queryCache.has(key)) queryCache.set(key, key ? { tenant: key } : {})
    return queryCache.get(key) as Record<string, string>
  },
}))

vi.mock('../lib/i18n', () => ({ useT: () => tStable }))

vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))

const UNMAPPED_ACCOUNT = {
  id: 677,
  code: '4100',
  name: 'Unmapped Expense',
  type: 'expense',
  postingAllowed: true,
  active: true,
}
const TEMPLATE = {
  id: 501,
  code: 'STMT-6000',
  name: 'Operating Expenses (template)',
  active: true,
}

function mockUnmapped(docs: unknown[] = [UNMAPPED_ACCOUNT]) {
  apiMock.mockImplementation((path: string) => {
    if (path === '/account-mappings/unmapped') return Promise.resolve({ docs, total: docs.length })
    return Promise.resolve({ doc: { id: 9 } })
  })
}

beforeEach(() => {
  apiMock.mockReset()
  tenantState.tenantId = '42'
  lists.mappings = []
  lists.accounts = [
    { id: 101, code: '1101', name: 'Cash on Hand', postingAllowed: true, active: true },
  ]
  lists.templates = [TEMPLATE]
  mockUnmapped()
})

describe('AccountMappings page', () => {
  it('asks for a company instead of loading mappings when none is selected', () => {
    tenantState.tenantId = ''
    render(<AccountMappings />)
    expect(screen.getByText('Select a company first')).toBeTruthy()
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('renders mappings, validation warnings and unmapped accounts', async () => {
    lists.mappings = [
      {
        id: 55,
        parentTenant: 41,
        sourceTenant: 42,
        sourceAccount: 101,
        parentTemplateAccount: 501,
        scope: 'branch',
        status: 'active',
        validation: { typeCompatible: false },
      },
    ]
    render(<AccountMappings />)
    await screen.findByText('1101 · Cash on Hand')
    // The template label appears both in the picker options and in the table.
    expect(screen.getAllByText('STMT-6000 · Operating Expenses (template)').length).toBeGreaterThan(0)
    expect(screen.getByText('Branch')).toBeTruthy()
    expect(screen.getByText('Type mismatch')).toBeTruthy()
    expect(screen.getAllByText('4100 · Unmapped Expense').length).toBeGreaterThan(0)
    expect(screen.getByText(/Branch mappings/)).toBeTruthy()
  })

  it('creates a branch mapping against the parent accounting entity, immediately', async () => {
    render(<AccountMappings />)
    await screen.findAllByText('4100 · Unmapped Expense')

    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: '677' } })
    fireEvent.change(selects[1], { target: { value: '501' } })
    fireEvent.click(screen.getByText('Create & activate'))

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        '/account-mappings',
        expect.objectContaining({
          method: 'POST',
          immediate: true,
          body: expect.objectContaining({
            sourceAccount: 677,
            parentTemplateAccount: 501,
            scope: 'branch',
            parentTenant: 41,
            sourceTenant: 42,
            tenant: 42,
          }),
        }),
      )
    })
  })

  it('toggles a mapping status with an immediate PATCH', async () => {
    lists.mappings = [
      {
        id: 55,
        parentTenant: 41,
        sourceTenant: 42,
        sourceAccount: 101,
        parentTemplateAccount: 501,
        scope: 'branch',
        status: 'active',
      },
    ]
    render(<AccountMappings />)
    fireEvent.click(await screen.findByText('Deactivate'))
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        '/account-mappings/55',
        expect.objectContaining({ method: 'PATCH', immediate: true, body: { status: 'inactive' } }),
      )
    })
  })

  it('shows an inline error with Retry when the unmapped load fails', async () => {
    apiMock.mockRejectedValueOnce(new Error('Forbidden'))
    render(<AccountMappings />)
    expect(await screen.findByText('Forbidden')).toBeTruthy()

    mockUnmapped()
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(screen.queryByText('Forbidden')).toBeNull())
    expect((await screen.findAllByText('4100 · Unmapped Expense')).length).toBeGreaterThan(0)
  })
})
