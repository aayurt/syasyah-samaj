/**
 * Fixed Assets page tests.
 *
 * The backend (`src/collections/FixedAssets`, `DepreciationRuns`,
 * `AssetCategories` and the company accounting policy) is implemented — these
 * tests pin the SPA surfaces that are easy to break:
 *
 *  - the register (asset-type badges, financial vs tax accumulated values),
 *  - the depreciation-run workflow (preview → approve → post → void),
 *  - intangibles & goodwill (framework-derived banner, filtered register),
 *  - the financial-vs-tax reconciliation report,
 *  - and the accounting policy / asset category contracts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import FixedAssetsPage, { monthlyDepreciation } from './FixedAssets'
import AccountingPolicyPanel from '../components/fixedAssets/AccountingPolicyPanel'
import { renderWithProviders } from '../test/testUtils'
import {
  saveAccountingPolicy,
  seedDefaultAssetCategories,
  DEFAULT_ACCOUNTING_POLICY,
} from '../lib/fixedAssetsApi'

const apiMock = vi.hoisted(() => vi.fn())
const tenantState = vi.hoisted(() => ({ id: '894' }))

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api')
  return {
    ...actual,
    api: apiMock,
    useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  }
})
vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../lib/tenant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/tenant')>()
  return {
    ...actual,
    useTenant: () => ({
      tenantId: tenantState.id,
      setTenantId: vi.fn(),
      tenants: [],
      isCentral: false,
      isIllaka: false,
      illakaCode: null,
    }),
    useTenantQuery: () => ({ tenant: tenantState.id }),
  }
})

const REGISTER = {
  docs: [
    {
      id: 1,
      code: 'FA-001',
      name: 'Projector — Hall A',
      category: 'equipment',
      assetType: 'tangible',
      location: 'Hall A',
      status: 'active',
      purchaseDate: '2026-01-15',
      purchaseCost: 120000,
      salvageValue: 20000,
      usefulLifeYears: 5,
      accumulatedDepreciation: 20000,
      netBookValue: 100000,
      depreciatedPct: 20,
      taxAccumulatedDepreciation: 24000,
      taxNetBookValue: 96000,
      method: 'straight-line',
      annualRatePercent: 20,
    },
    {
      id: 2,
      code: 'GW-001',
      name: 'Acquired goodwill — Branch B',
      category: 'other',
      assetType: 'goodwill',
      status: 'active',
      purchaseDate: '2025-07-01',
      purchaseCost: 500000,
      salvageValue: 0,
      usefulLifeYears: 0,
      accumulatedDepreciation: 0,
      netBookValue: 500000,
      depreciatedPct: 0,
      taxAccumulatedDepreciation: 0,
      taxNetBookValue: 500000,
      method: 'none',
    },
  ],
  totals: {
    cost: 620000,
    accumulatedDepreciation: 20000,
    netBookValue: 600000,
  },
}

const CATEGORY = {
  id: 11,
  code: 'EQP',
  name: 'Office equipment',
  assetType: 'tangible',
  method: 'straight-line',
  usefulLifeYears: 5,
  annualRatePercent: 20,
  residualPercent: 0,
  frequency: 'annual',
  convention: 'next-month',
  taxClass: 'B',
  taxRatePercent: 25,
  assetAccount: null,
  accumulatedAccount: null,
  expenseAccount: null,
  active: true,
}

const PREVIEW = {
  runId: 77,
  runNumber: 'DEP-2026-0001',
  book: 'financial',
  frequency: 'annual',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  status: 'draft',
  assetCount: 1,
  lineCount: 1,
  totalAmount: 1666.67,
  openingAccumulated: 20000,
  closingAccumulated: 21666.67,
  warnings: ['Asset GW-001 has no useful life — skipped.'],
  lines: [
    {
      asset: 1,
      code: 'FA-001',
      name: 'Projector — Hall A',
      assetType: 'tangible',
      method: 'straight-line',
      ratePercent: 20,
      periodStart: '2026-01-01',
      periodEnd: '2026-12-31',
      date: '2026-12-31',
      amount: 1666.67,
      openingAccumulated: 20000,
      closingAccumulated: 21666.67,
      netBookValue: 98333.33,
      expenseAccount: 31,
      accumulatedAccount: 32,
      warning: null,
    },
  ],
}

const RUN_HISTORY = {
  docs: [
    {
      id: 88,
      runNumber: 'DEP-2026-0000',
      book: 'financial',
      frequency: 'annual',
      periodStart: '2026-01-01',
      periodEnd: '2026-12-31',
      status: 'draft',
      assetCount: 1,
      totalAmount: 500,
      warnings: [{ message: 'Missing tax class on one asset.' }],
    },
  ],
  totalDocs: 1,
}

function installApiMock(overrides: { register?: unknown } = {}) {
  apiMock.mockImplementation(async (url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET'
    if (url === '/fixed-assets/register') return overrides.register ?? REGISTER
    if (url === '/asset-categories' && method === 'GET') return { docs: [CATEGORY], totalDocs: 1 }
    if (url === '/asset-categories/seed-defaults') return { tenant: 894, created: 8, total: 8 }
    if (url === '/gl-accounts') return { docs: [] }
    if (url === '/depreciation-runs/preview') return PREVIEW
    if (url.includes('/approve')) return { id: 77, status: 'approved' }
    if (url.includes('/post')) return { id: 77, status: 'posted', journalEntries: [501, 502] }
    if (url.includes('/void')) return { id: 88, status: 'void' }
    if (url === '/depreciation-runs') return RUN_HISTORY
    if (method === 'POST' && url === '/fixed-assets') return { doc: { id: 3 } }
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') return { id: 2 }
    return { docs: [], totalDocs: 0 }
  })
}

beforeEach(() => {
  tenantState.id = '894'
  apiMock.mockReset()
  installApiMock()
})

describe('monthlyDepreciation', () => {
  it('computes straight-line monthly depreciation as (cost - salvage) / (years * 12)', () => {
    // Mirrors the server engine: (120000 - 20000) / (5 * 12) = 1666.67
    expect(monthlyDepreciation(120000, 20000, 5)).toBeCloseTo(1666.6667, 3)
  })

  it('handles a fractional useful life', () => {
    expect(monthlyDepreciation(12000, 0, 0.5)).toBeCloseTo(2000, 6)
  })

  it('returns null when the useful life is zero or negative', () => {
    expect(monthlyDepreciation(100000, 0, 0)).toBeNull()
    expect(monthlyDepreciation(100000, 0, -3)).toBeNull()
  })

  it('returns null when the asset has no depreciable base (cost <= salvage)', () => {
    expect(monthlyDepreciation(10000, 10000, 5)).toBeNull()
    expect(monthlyDepreciation(5000, 10000, 5)).toBeNull()
  })
})

describe('Fixed Assets page — register', () => {
  it('loads the register and renders book values, asset type badges and tax accumulated', async () => {
    renderWithProviders(<FixedAssetsPage />)

    expect(await screen.findByText('Projector — Hall A')).toBeInTheDocument()
    expect(screen.getByText('FA-001')).toBeInTheDocument()
    expect(screen.getByText('Total Cost')).toBeInTheDocument()
    expect(screen.getAllByText('Net Book Value').length).toBeGreaterThan(0)
    expect(screen.getByText('20.0%')).toBeInTheDocument()
    // Asset-type badge + tax accumulated column.
    expect(screen.getAllByText('Tangible').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Tax accumulated/i).length).toBeGreaterThan(0)

    expect(apiMock).toHaveBeenCalledWith(
      '/fixed-assets/register',
      expect.objectContaining({ query: expect.any(Object) }),
    )
  })

  it('offers the five reworked tabs', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    expect(screen.getByTestId('tab-register')).toBeInTheDocument()
    expect(screen.getByTestId('tab-depreciation')).toBeInTheDocument()
    expect(screen.getByTestId('tab-intangibles')).toBeInTheDocument()
    expect(screen.getByTestId('tab-reports')).toBeInTheDocument()
    expect(screen.getByTestId('tab-disposal')).toBeInTheDocument()
  })

  it('filters the register by asset type', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('type-filter-goodwill'))

    await waitFor(() => expect(screen.queryByText('Projector — Hall A')).not.toBeInTheDocument())
    expect(screen.getByText('Acquired goodwill — Branch B')).toBeInTheDocument()
  })

  it('opens the new-asset form and posts the entered values', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('new-asset'))

    const nameInput = await screen.findByTestId('asset-name')
    fireEvent.change(nameInput, { target: { value: 'Delivery Van' } })
    // purchaseCost is a required field in the drawer, so fill it before saving.
    const costInput = document.querySelector(
      '[data-testid="asset-form"] input[type="number"]',
    ) as HTMLInputElement
    fireEvent.change(costInput, { target: { value: '50000' } })

    fireEvent.click(screen.getByTestId('asset-form-submit'))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/fixed-assets',
        expect.objectContaining({
          method: 'POST',
          immediate: true,
          body: expect.objectContaining({ name: 'Delivery Van' }),
        }),
      ),
    )
  })

  it('shows an empty state when the register has no assets', async () => {
    installApiMock({ register: { docs: [], totals: null } })
    renderWithProviders(<FixedAssetsPage />)

    expect(await screen.findByText('No fixed assets yet.')).toBeInTheDocument()
  })

  it('surfaces a load failure instead of rendering an empty table silently', async () => {
    apiMock.mockImplementation(async (url: string) => {
      if (url === '/fixed-assets/register') {
        throw new Error('Depreciation accounts are not configured.')
      }
      return { docs: [], totalDocs: 0 }
    })

    renderWithProviders(<FixedAssetsPage />)

    expect(await screen.findByText(/Depreciation accounts are not configured/)).toBeInTheDocument()
  })
})

describe('Fixed Assets page — depreciation runs', () => {
  it('previews a run, approves it, then posts it and shows the lines', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('tab-depreciation'))
    fireEvent.click(await screen.findByTestId('run-preview'))

    // Preview lines + warnings render (warnings are plain strings from /preview).
    expect(await screen.findByText('DEP-2026-0001')).toBeInTheDocument()
    expect(await screen.findByTestId('run-warnings')).toHaveTextContent(
      'Asset GW-001 has no useful life',
    )
    expect(screen.getAllByText('Projector — Hall A').length).toBeGreaterThan(0)

    expect(apiMock).toHaveBeenCalledWith(
      '/depreciation-runs/preview',
      expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({ asOf: expect.any(String), book: 'financial' }),
      }),
    )

    fireEvent.click(screen.getByTestId('run-approve'))
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/depreciation-runs/77/approve',
        expect.objectContaining({ method: 'POST' }),
      ),
    )

    const postButton = await screen.findByTestId('run-post')
    await waitFor(() => expect(postButton).not.toBeDisabled())
    fireEvent.click(postButton)

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/depreciation-runs/77/post',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
  })

  it('voids a draft run with a mandatory reason and maps saved warning objects', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('tab-depreciation'))

    // Saved runs expose warnings as objects — they must be mapped to text.
    expect(await screen.findByTestId('run-history')).toHaveTextContent(
      'Missing tax class on one asset.',
    )

    fireEvent.click(screen.getByRole('button', { name: /Void/i }))
    const confirm = await screen.findByTestId('void-confirm')
    expect(confirm).toBeDisabled()

    fireEvent.change(screen.getByTestId('void-reason'), { target: { value: 'Wrong period' } })
    fireEvent.click(screen.getByTestId('void-confirm'))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/depreciation-runs/88/void',
        expect.objectContaining({ method: 'POST', body: { reason: 'Wrong period' } }),
      ),
    )
  })
})

describe('Fixed Assets page — intangibles, goodwill and reports', () => {
  it('shows the framework-derived goodwill banner and only intangible/goodwill rows', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('tab-intangibles'))

    const banner = await screen.findByTestId('goodwill-banner')
    expect(banner).toHaveTextContent(/Goodwill/i)
    expect(await screen.findByText('Acquired goodwill — Branch B')).toBeInTheDocument()
    expect(screen.queryByText('Projector — Hall A')).not.toBeInTheDocument()
    expect(screen.getByTestId('new-goodwill')).toBeInTheDocument()
  })

  it('renders the financial vs tax reconciliation per asset', async () => {
    renderWithProviders(<FixedAssetsPage />)
    await screen.findByText('Projector — Hall A')

    fireEvent.click(screen.getByTestId('tab-reports'))

    const table = await screen.findByTestId('reconciliation-table')
    expect(table).toHaveTextContent('Projector — Hall A')
    expect(table).toHaveTextContent('Financial accumulated')
    expect(table).toHaveTextContent('Tax accumulated')
  })
})

describe('accounting policy & asset categories contracts', () => {
  it('saves the accounting policy through PATCH /company-configuration', async () => {
    apiMock.mockImplementation(async () => ({
      doc: { id: 1, accountingPolicy: DEFAULT_ACCOUNTING_POLICY },
    }))

    await saveAccountingPolicy('894', {
      ...DEFAULT_ACCOUNTING_POLICY,
      framework: 'nfrs-smes',
    })

    expect(apiMock).toHaveBeenCalledWith(
      '/company-configuration',
      expect.objectContaining({
        method: 'PATCH',
        immediate: true,
        body: expect.objectContaining({
          tenant: '894',
          configuration: expect.objectContaining({
            accountingPolicy: expect.objectContaining({ framework: 'nfrs-smes' }),
          }),
        }),
      }),
    )
  })

  it('seeds default categories for the active tenant', async () => {
    apiMock.mockImplementation(async () => ({ tenant: 894, created: 8, total: 8 }))
    const res = await seedDefaultAssetCategories('894')
    expect(res.created).toBe(8)
    expect(apiMock).toHaveBeenCalledWith(
      '/asset-categories/seed-defaults',
      expect.objectContaining({ method: 'POST', body: { tenant: '894' } }),
    )
  })

  it('renders the policy panel with framework, derived goodwill and the tax disclaimer', async () => {
    renderWithProviders(<AccountingPolicyPanel accounts={[]} />)

    expect((await screen.findAllByText(/Reporting framework/i)).length).toBeGreaterThan(0)
    expect(screen.getByTestId('goodwill-derived')).toBeInTheDocument()
    expect(screen.getByText(/not tax advice/i)).toBeInTheDocument()
  })
})
