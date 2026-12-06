/**
 * ConsolidatedStatementReport component tests.
 * Central-only gate, loading/error states, balance-sheet + P&L totals,
 * section/unclassified/exception rendering, filters and CSV/PDF/print actions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ConsolidatedStatementReport from './ConsolidatedStatementReport'
import { LangContext } from '../lib/i18n'

const hookMock = vi.hoisted(() => ({ value: {} as any }))
const tenantsMock = vi.hoisted(() => ({ value: {} as any }))
const yearMock = vi.hoisted(() => ({ value: {} as any }))
const navigateMock = vi.hoisted(() => vi.fn())
const downloadCsvMock = vi.hoisted(() => vi.fn())
const exportPdfMock = vi.hoisted(() => vi.fn())

vi.mock('../hooks/useConsolidatedStatement', () => ({
  useConsolidatedStatement: () => hookMock.value,
}))

vi.mock('../lib/tenant', () => ({
  useTenant: () => tenantsMock.value,
  useTenantQuery: () => ({}),
}))

vi.mock('../lib/fiscalYear', () => ({
  useFiscalYear: () => yearMock.value,
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('../lib/api', () => ({
  fmt: (n: number) => String(n),
  useSyncState: () => ({ online: true, syncingCount: 0, lastSyncAt: null }),
  api: vi.fn(),
  getEngine: vi.fn(),
  ApiError: class ApiError extends Error {},
}))

vi.mock('../lib/csv', () => ({ downloadCsv: downloadCsvMock }))
vi.mock('../lib/pdf', () => ({ exportReportPdf: exportPdfMock }))

vi.mock('./ReportFilterBar', () => ({
  default: ({ extraControls }: { extraControls?: React.ReactNode }) => (
    <div data-testid="filter-bar">{extraControls}</div>
  ),
}))

const row = (over: Record<string, unknown> = {}) => ({
  key: 'r1',
  account: { id: 1, code: '1000', name: 'Cash' },
  section: 'current_asset',
  statement: 'balance-sheet',
  contra: false,
  normalBalance: 'debit',
  debit: 100,
  credit: 0,
  amount: 100,
  mapped: true,
  source: 'gl',
  requiresReview: false,
  accountIds: [1],
  tenants: [1],
  ...over,
})

function bsResponse(over: Record<string, unknown> = {}) {
  return {
    statement: 'balance-sheet',
    financialStatement: 'balance-sheet',
    scope: {
      parentTenant: { id: 1, name: 'HQ' },
      tenants: [{ id: 1, name: 'HQ', role: 'parent', isNonProfit: false }],
      model: 'commercial',
      mixedModel: false,
      modelGroups: [],
      branchFilter: null,
    },
    period: { from: '2026-01-01', to: '2026-12-31', asOf: '2026-12-31' },
    sections: {
      current_asset: {
        section: 'current_asset',
        label: 'Current Assets',
        isContra: false,
        total: 100,
        rows: [row()],
      },
      contra_asset: {
        section: 'contra_asset',
        label: 'Less: Contra Assets',
        isContra: true,
        total: 0,
        rows: [],
      },
    },
    totals: {
      currentAssets: 100,
      nonCurrentAssets: 0,
      contraAssets: 0,
      netAssets: 100,
      assets: 100,
      liabilities: 0,
      currentLiabilities: 0,
      nonCurrentLiabilities: 0,
      equity: 100,
      currentYearResult: 0,
      totalEquity: 100,
      liabilitiesAndEquity: 100,
    },
    resultBasis: {
      fromFiscalYearStart: '2026-07-17',
      asOf: '2026-12-31',
      basis: 'fiscal-year-to-date',
      preClosingResult: 0,
      closingPostedWithinScope: false,
      currentYearResult: 0,
    },
    exceptions: [
      { type: 'unmapped-account', account: { id: 2, code: '9999', name: 'Mystery' }, tenant: 1, amount: 5, message: 'unmapped' },
    ],
    unclassified: [row({ key: 'u1', account: { id: 3, code: 'X', name: 'Weird' } })],
    unclassifiedTotals: { debit: 10, credit: 0 },
    disclosures: {
      interBranchElimination: { status: 'deferred', detectedTransferEntries: 0, grossTransferAmount: 0, note: 'elim deferred' },
      mixedModel: { mixed: true, model: 'mixed', groups: [], note: 'mixed note' },
      openingBalances: {},
      modelBasisNote: 'basis note',
    },
    integrityWarnings: ['warning one'],
    balanced: true,
    reconciled: true,
    metadata: { generatedAt: 'now', engineVersion: '1' },
    ...over,
  }
}

function plResponse(over: Record<string, unknown> = {}) {
  return {
    ...bsResponse(),
    statement: 'profit-loss',
    financialStatement: 'income-statement',
    sections: {
      income: { section: 'income', label: 'Income', isContra: false, total: 500, rows: [row({ key: 'i1' })] },
    },
    totals: {
      income: 500,
      contraIncome: 0,
      netIncome: 500,
      costOfSales: 0,
      contraCostOfSales: 0,
      netCostOfSales: 0,
      grossProfit: 500,
      operatingExpense: 0,
      operatingResult: 500,
      otherIncome: 0,
      otherExpense: 0,
      netProfit: 500,
    },
    ...over,
  }
}

function renderReport(kind: 'balance-sheet' | 'profit-loss', over: Record<string, unknown> = {}) {
  hookMock.value = { data: kind === 'balance-sheet' ? bsResponse(over) : plResponse(over), loading: false, error: '', reload: vi.fn() }
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
      <ConsolidatedStatementReport kind={kind} />
    </LangContext.Provider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  tenantsMock.value = { tenantId: 1, isCentral: true, tenants: [{ id: 10, type: 'illaka', name: 'Branch 8', parentId: 1 }] }
  yearMock.value = { selectedYear: { id: 1, label: 'FY 2083/84' } }
})

describe('ConsolidatedStatementReport', () => {
  it('blocks non-central users with a back link', () => {
    tenantsMock.value = { tenantId: 10, isCentral: false, tenants: [] }
    hookMock.value = { data: null, loading: false, error: '', reload: vi.fn() }
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ConsolidatedStatementReport kind="balance-sheet" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Central-only report')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }))
    expect(navigateMock).toHaveBeenCalledWith('/reports')
  })

  it('renders the skeleton while loading without data', () => {
    hookMock.value = { data: null, loading: true, error: '', reload: vi.fn() }
    const { container } = render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ConsolidatedStatementReport kind="balance-sheet" />
      </LangContext.Provider>,
    )
    expect(container.querySelector('[data-testid="filter-bar"]')).toBeTruthy()
    expect(screen.queryByText('Assets (net)')).not.toBeInTheDocument()
  })

  it('renders the error panel and retries', () => {
    const reload = vi.fn()
    hookMock.value = { data: null, loading: false, error: 'boom', reload }
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ConsolidatedStatementReport kind="balance-sheet" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Could not build the consolidated statement')).toBeInTheDocument()
    expect(screen.getByText('boom')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reload).toHaveBeenCalled()
  })

  it('renders balance-sheet totals, sections, badges, disclosures and exceptions', () => {
    renderReport('balance-sheet')
    expect(screen.getByText('Assets (net)')).toBeInTheDocument()
    expect(screen.getByText('Liabilities + equity ✓')).toBeInTheDocument()
    expect(screen.getByText('Current Assets')).toBeInTheDocument()
    expect(screen.getByText('1000 · Cash')).toBeInTheDocument()
    expect(screen.getByText('mapped')).toBeInTheDocument()
    expect(screen.getByText('contra')).toBeInTheDocument()
    expect(screen.getByText('No accounts')).toBeInTheDocument()
    expect(screen.getByText('Unclassified accounts (1)')).toBeInTheDocument()
    expect(screen.getByText('Consolidation exceptions (1)')).toBeInTheDocument()
    expect(screen.getByText('unmapped-account')).toBeInTheDocument()
    expect(screen.getByText('mixed note')).toBeInTheDocument()
    expect(screen.getByText(/fiscal year start/)).toBeInTheDocument()
  })

  it('renders an unbalanced badge, warning panel and all-posted result basis', () => {
    renderReport('balance-sheet', {
      balanced: false,
      reconciled: false,
      integrityWarnings: [],
      resultBasis: {
        fromFiscalYearStart: null,
        asOf: null,
        basis: 'all-posted-to-date',
        preClosingResult: 0,
        closingPostedWithinScope: false,
        currentYearResult: 0,
      },
    })
    expect(screen.getByText('Liabilities + equity (unbalanced)')).toBeInTheDocument()
    expect(screen.getByText(/all posted entries/)).toBeInTheDocument()
  })

  it('renders reconciled but empty warning panel without mixed-model note', () => {
    renderReport('balance-sheet', {
      integrityWarnings: [],
      reconciled: true,
      disclosures: {
        interBranchElimination: { status: 'deferred', detectedTransferEntries: 0, grossTransferAmount: 0, note: 'elim' },
        mixedModel: { mixed: false, model: 'commercial', groups: [], note: null },
        openingBalances: {},
        modelBasisNote: 'basis',
      },
    })
    expect(screen.getByText('✓ Reconciled — no integrity warnings.')).toBeInTheDocument()
    expect(screen.queryByText('mixed note')).not.toBeInTheDocument()
  })

  it('renders P&L totals and section rows', () => {
    renderReport('profit-loss')
    expect(screen.getByText('Net profit')).toBeInTheDocument()
    expect(screen.getByText('Income')).toBeInTheDocument()
    expect(screen.queryByText(/Current-year result covers/)).not.toBeInTheDocument()
  })

  it('exports CSV and PDF from the rendered data', () => {
    renderReport('balance-sheet')
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    expect(downloadCsvMock).toHaveBeenCalledWith(
      'consolidated-balance-sheet.csv',
      ['Section', 'Code', 'Account', 'Amount'],
      expect.any(Array),
    )
    fireEvent.click(screen.getByRole('button', { name: /PDF/ }))
    expect(exportPdfMock).toHaveBeenCalledWith(
      expect.objectContaining({ filename: 'consolidated-balance-sheet.pdf' }),
    )
    fireEvent.click(screen.getByRole('button', { name: /Print/ }))
  })

  it('exports the P&L CSV filename', () => {
    renderReport('profit-loss')
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    expect(downloadCsvMock).toHaveBeenCalledWith(
      'consolidated-profit-loss.csv',
      expect.any(Array),
      expect.any(Array),
    )
  })

  it('updates the branch filter and mixed-model toggle', () => {
    renderReport('balance-sheet')
    const branchSelect = screen.getByRole('combobox')
    fireEvent.change(branchSelect, { target: { value: '10' } })
    expect(branchSelect).toHaveValue('10')
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).not.toBeChecked()
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()
  })
})
