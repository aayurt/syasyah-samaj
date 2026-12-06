/**
 * Opening Balances (company-level, Phase 1+4) page tests.
 *
 * Pins the workflow contract of SetupOpeningBalances.tsx:
 *   - batch summary + per-row status badges from GET /opening-balances/for-year
 *     and GET /opening-balances/validate (incl. partyReconciliation/warnings)
 *   - Approve / Post / Reverse call the atomic endpoints with
 *     { fiscalYear, tenant, reason? } and immediate:true (never outbox)
 *   - role gating: central approvers approve, admins post/reverse, viewers none
 *   - posted/reversed rows read-only; a closed FY locks the whole grid
 *   - Dr/Cr mutual exclusion, non-negative amounts, and the 2-dp balance
 *     tolerance that blocks Save when the trial balance is off
 *   - save consumes { saved, skipped, cleared, ids } bookkeeping: created ids
 *     are remembered so a retry PATCHes instead of duplicating rows
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor, within } from '@testing-library/react'
import SetupOpeningBalances from './SetupOpeningBalances'
import { renderWithProviders } from '../test/testUtils'

const apiMock = vi.hoisted(() => vi.fn())
const pushToastMock = vi.hoisted(() => vi.fn())

const tenantState = vi.hoisted(() => ({
  tenantId: '9' as string | null,
  setTenantId: vi.fn(),
  tenants: [] as any[],
  isCentral: true,
  isIllaka: false,
  isSuperAdmin: false,
  isAdmin: true,
  isViewer: false,
  role: 'admin' as string | null,
  illakaCode: null as string | null,
  multiCompanyEnabled: true,
}))

const fyState = vi.hoisted(() => ({
  years: [] as any[],
  selectedYear: null as any,
  selectYear: vi.fn(),
  activeYear: null as any,
  setActiveYearOptimistic: vi.fn(),
  loading: false,
  refresh: vi.fn(),
  fyTenantId: null as string | null,
}))

const apiState = vi.hoisted(() => ({
  accounts: [] as any[],
  forYearDocs: [] as any[],
  validation: null as any,
  validateThrows: null as string | null,
  postThrows: null as string | null,
  nextId: 100,
  approveBody: null as any,
  postBody: null as any,
  reverseBody: null as any,
  createBodies: [] as any[],
  patchUrls: [] as string[],
  deleteUrls: [] as string[],
}))

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api')
  return {
    ...actual,
    api: apiMock,
    useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  }
})
vi.mock('../lib/toast', () => ({ pushToast: pushToastMock }))
vi.mock('../lib/tenant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/tenant')>()
  return {
    ...actual,
    useTenant: () => tenantState,
    useTenantQuery: () => ({}),
  }
})
vi.mock('../lib/fiscalYear', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/fiscalYear')>()
  return {
    ...actual,
    useFiscalYear: () => ({
      years: fyState.years,
      selectedYear: fyState.selectedYear,
      selectYear: fyState.selectYear,
      activeYear: fyState.activeYear,
      setActiveYearOptimistic: fyState.setActiveYearOptimistic,
      loading: fyState.loading,
      refresh: fyState.refresh,
      fyTenantId: fyState.fyTenantId,
    }),
  }
})
vi.mock('../lib/calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/calendar')>()
  return {
    ...actual,
    useCalendar: () => ({ formatDate: (d: string) => d }),
  }
})

const ACCOUNTS = [
  { id: 1, code: '1000', name: 'Cash in Hand', type: 'asset', group: { id: 10, name: 'Current Assets' } },
  { id: 2, code: '1010', name: 'Bank — Nabil', type: 'asset', group: { id: 10, name: 'Current Assets' } },
  { id: 3, code: '2000', name: 'Accounts Payable', type: 'liability', group: { id: 11, name: 'Current Liabilities' } },
  { id: 4, code: '4000', name: "Owner's Capital", type: 'equity', group: { id: 12, name: 'Equity' } },
  { id: 5, code: '5000', name: 'Sales Revenue', type: 'income', group: { id: 13, name: 'Revenue' } },
  { id: 6, code: '6000', name: 'Salary Expense', type: 'expense', group: { id: 14, name: 'Expenses' } },
]

const WORKING_YEAR = {
  id: 1,
  label: '2083-84',
  startDate: '2026-07-16',
  endDate: '2027-07-15',
  status: 'active',
  isActive: true,
}

const baseValidation = () => ({
  balanced: true,
  totalDebit: 0,
  totalCredit: 0,
  difference: 0,
  accountCount: 0,
  statusCounts: { draft: 0, approved: 0, posted: 0, reversed: 0, rejected: 0 },
  unpostedAdded: 0,
  draftIgnored: 0,
  partyReconciliation: null,
  warnings: [],
})

beforeEach(() => {
  apiMock.mockReset()
  pushToastMock.mockReset()
  tenantState.tenantId = '9'
  tenantState.isCentral = true
  tenantState.isAdmin = true
  tenantState.isViewer = false
  tenantState.isSuperAdmin = false
  tenantState.role = 'admin'
  fyState.years = [WORKING_YEAR]
  fyState.selectedYear = WORKING_YEAR
  fyState.loading = false
  apiState.accounts = [...ACCOUNTS]
  apiState.forYearDocs = []
  apiState.validation = baseValidation()
  apiState.validateThrows = null
  apiState.postThrows = null
  apiState.nextId = 100
  apiState.approveBody = null
  apiState.postBody = null
  apiState.reverseBody = null
  apiState.createBodies = []
  apiState.patchUrls = []
  apiState.deleteUrls = []

  apiMock.mockImplementation(async (url: string, options?: any) => {
    const method = options?.method || 'GET'
    if (url === '/gl-accounts') return { docs: apiState.accounts }
    if (url === '/opening-balances/for-year') return { docs: apiState.forYearDocs }
    if (url === '/opening-balances/validate') {
      if (apiState.validateThrows) throw new Error(apiState.validateThrows)
      return apiState.validation
    }
    if (url === '/opening-balances/approve' && method === 'POST') {
      apiState.approveBody = options.body
      apiState.forYearDocs = apiState.forYearDocs.map((d) => ({ ...d, status: 'approved' }))
      return { message: 'Approved 2 opening-balance records.', approved: 2, status: 'approved' }
    }
    if (url === '/opening-balances/post' && method === 'POST') {
      if (apiState.postThrows) throw new Error(apiState.postThrows)
      apiState.postBody = options.body
      apiState.forYearDocs = apiState.forYearDocs.map((d) => ({
        ...d,
        status: 'posted',
        postedToJournal: true,
        postedJournalEntry: 77,
      }))
      return {
        message: 'Posted 2 opening-balance records to journal entry #77.',
        posted: 2,
        journalId: 77,
        status: 'posted',
      }
    }
    if (url === '/opening-balances/reverse' && method === 'POST') {
      apiState.reverseBody = options.body
      apiState.forYearDocs = apiState.forYearDocs.map((d) => ({ ...d, status: 'reversed' }))
      return {
        message: 'Reversed 2 opening-balance records into journal entry #88.',
        reversed: 2,
        journalId: 88,
        status: 'reversed',
      }
    }
    if (url === '/opening-balances' && method === 'POST') {
      const id = apiState.nextId++
      apiState.createBodies.push(options.body)
      apiState.forYearDocs = [
        ...apiState.forYearDocs,
        { id, account: options.body.account, fiscalYear: 1, amount: options.body.amount, status: 'draft' },
      ]
      return { doc: { id } }
    }
    if (/^\/opening-balances\/\d+$/.test(url) && (method === 'PATCH' || method === 'DELETE')) {
      if (method === 'PATCH') {
        apiState.patchUrls.push(url)
        const id = Number(url.split('/').pop())
        apiState.forYearDocs = apiState.forYearDocs.map((d) =>
          d.id === id ? { ...d, amount: options.body.amount } : d,
        )
        return { doc: { id } }
      }
      apiState.deleteUrls.push(url)
      return { doc: { id: Number(url.split('/').pop()) } }
    }
    throw new Error(`unexpected api call: ${method} ${url}`)
  })
})

async function renderPage() {
  const view = renderWithProviders(<SetupOpeningBalances />)
  await screen.findByText('Cash in Hand')
  return view
}

/** Accessible label for the Dr/Cr inputs is `${account.name} debit|credit`. */
function amountInput(accountName: string, side: 'debit' | 'credit') {
  return screen.getByLabelText(`${accountName} ${side}`) as HTMLInputElement
}

function rowOf(accountName: string) {
  const cell = screen.getByText(accountName)
  return cell.closest('tr') as HTMLElement
}

function saveButton() {
  return screen.getByRole('button', { name: 'Save Opening Balances' })
}

function typeAmount(accountName: string, side: 'debit' | 'credit', value: string) {
  fireEvent.change(amountInput(accountName, side), { target: { value } })
}

describe('SetupOpeningBalances — status badges and guardrails', () => {
  it('shows batch summary chips and per-row status badges; posted rows are read-only', async () => {
    apiState.forYearDocs = [
      { id: 11, account: 1, fiscalYear: 1, amount: 5000, status: 'posted', postedToJournal: true, postedJournalEntry: 77 },
      { id: 12, account: 2, fiscalYear: 1, amount: 2000, status: 'draft' },
    ]
    apiState.validation = {
      ...baseValidation(),
      balanced: false,
      totalDebit: 5000,
      totalCredit: 2000,
      difference: 3000,
      statusCounts: { draft: 1, approved: 0, posted: 1, reversed: 0, rejected: 0 },
    }
    await renderPage()

    // Batch summary chips incl. all five statuses.
    expect(screen.getByText('Batch summary')).toBeTruthy()
    expect(screen.getByText('Posted (1)')).toBeTruthy()
    expect(screen.getByText('Draft (1)')).toBeTruthy()
    expect(screen.getByText('Approved (0)')).toBeTruthy()
    expect(screen.getByText('Reversed (0)')).toBeTruthy()
    expect(screen.getByText('Rejected (0)')).toBeTruthy()

    // Posted row: badge + journal entry number + disabled inputs.
    const postedRow = rowOf('Cash in Hand')
    expect(within(postedRow).getByText('Posted')).toBeTruthy()
    expect(within(postedRow).getByText('#77')).toBeTruthy()
    expect(within(postedRow).getByLabelText('Cash in Hand debit')).toBeDisabled()
    expect(within(postedRow).getByLabelText('Cash in Hand credit')).toBeDisabled()

    // Draft row stays editable.
    expect(within(rowOf('Bank — Nabil')).getByLabelText('Bank — Nabil debit')).not.toBeDisabled()

    // A posted batch blocks Save entirely (reverse workflow instead).
    expect(saveButton()).toBeDisabled()
  })

  it('disables Save when the trial balance is off by more than the 2-dp tolerance', async () => {
    await renderPage()

    typeAmount('Cash in Hand', 'debit', '100')
    typeAmount("Owner's Capital", 'credit', '99.99')
    // Off by 0.01 — within tolerance, Save is allowed.
    expect(saveButton()).not.toBeDisabled()

    typeAmount("Owner's Capital", 'credit', '99.98')
    // Off by 0.02 — beyond tolerance, Save blocked.
    expect(saveButton()).toBeDisabled()

    // Clearing both rows restores balance (0 = 0).
    typeAmount('Cash in Hand', 'debit', '')
    typeAmount("Owner's Capital", 'credit', '')
    expect(saveButton()).not.toBeDisabled()
  })

  it('blocks negative amounts and keeps Dr/Cr mutually exclusive', async () => {
    await renderPage()

    typeAmount('Cash in Hand', 'debit', '-500')
    expect(saveButton()).toBeDisabled()

    typeAmount('Cash in Hand', 'debit', '100')
    expect(saveButton()).toBeDisabled() // unbalanced
    // Typing on the credit side clears the debit side for the same account.
    typeAmount('Cash in Hand', 'credit', '100')
    expect(amountInput('Cash in Hand', 'debit').value).toBe('')
    expect(amountInput('Cash in Hand', 'credit').value).toBe('100')
    // Offset it on another account so the batch balances again.
    typeAmount('Bank — Nabil', 'debit', '100')
    expect(saveButton()).not.toBeDisabled()

    // And the other direction: debit clears credit.
    typeAmount('Cash in Hand', 'debit', '25')
    expect(amountInput('Cash in Hand', 'credit').value).toBe('')
    expect(amountInput('Cash in Hand', 'debit').value).toBe('25')
  })

  it('can auto-balance a difference into the equity balancing account', async () => {
    await renderPage()

    typeAmount('Cash in Hand', 'debit', '500')
    const autoBtn = screen.getByRole('button', { name: /Auto-balance to Owner's Capital/ })
    fireEvent.click(autoBtn)

    expect(amountInput("Owner's Capital", 'credit').value).toBe('500.00')
    await waitFor(() => expect(saveButton()).not.toBeDisabled())
  })

  it('locks the whole grid for a closed fiscal year', async () => {
    fyState.selectedYear = { ...WORKING_YEAR, status: 'closed', isActive: false }
    await renderPage()

    expect(
      screen.getByText(
        'This fiscal year is closed — opening balances are read-only.',
      ),
    ).toBeTruthy()
    expect(amountInput('Cash in Hand', 'debit')).toBeDisabled()
    expect(saveButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Post to journal' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Reverse' })).toBeDisabled()
  })
})

describe('SetupOpeningBalances — workflow actions and role gating', () => {
  it('approves a draft batch via POST /opening-balances/approve with immediate:true', async () => {
    apiState.forYearDocs = [
      { id: 11, account: 1, fiscalYear: 1, amount: 100, status: 'draft' },
      { id: 12, account: 2, fiscalYear: 1, amount: 100, status: 'draft' },
    ]
    apiState.validation = {
      ...baseValidation(),
      totalDebit: 100,
      totalCredit: 100,
      statusCounts: { draft: 2, approved: 0, posted: 0, reversed: 0, rejected: 0 },
    }
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Approve this opening-balance batch\?/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(apiState.approveBody).not.toBeNull())
    expect(apiState.approveBody).toEqual({ fiscalYear: 1, tenant: 9 })
    expect(apiMock).toHaveBeenCalledWith('/opening-balances/approve', {
      method: 'POST',
      body: { fiscalYear: 1, tenant: 9 },
      immediate: true,
    })
    await waitFor(() =>
      expect(pushToastMock).toHaveBeenCalledWith(
        'success',
        'Approved 2 opening-balance records.',
      ),
    )
  })

  it('posts an approved batch via POST /opening-balances/post and surfaces the journal entry', async () => {
    apiState.forYearDocs = [
      { id: 11, account: 1, fiscalYear: 1, amount: 100, status: 'approved' },
      { id: 12, account: 2, fiscalYear: 1, amount: 100, status: 'approved' },
    ]
    apiState.validation = {
      ...baseValidation(),
      totalDebit: 100,
      totalCredit: 100,
      statusCounts: { draft: 0, approved: 2, posted: 0, reversed: 0, rejected: 0 },
    }
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Post to journal' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Post this opening-balance batch to the journal\?/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(apiState.postBody).not.toBeNull())
    expect(apiMock).toHaveBeenCalledWith('/opening-balances/post', {
      method: 'POST',
      body: { fiscalYear: 1, tenant: 9 },
      immediate: true,
    })
    // Journal entry id from the response is displayed back to the user.
    expect(await screen.findByText(/Journal entry #77/)).toBeTruthy()
  })

  it('requires a reason before reversing via POST /opening-balances/reverse', async () => {
    apiState.forYearDocs = [
      { id: 11, account: 1, fiscalYear: 1, amount: 100, status: 'posted', postedToJournal: true, postedJournalEntry: 77 },
    ]
    apiState.validation = {
      ...baseValidation(),
      totalDebit: 100,
      totalCredit: 100,
      statusCounts: { draft: 0, approved: 0, posted: 1, reversed: 0, rejected: 0 },
    }
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Reverse' }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' })
    // No reason yet → Confirm is disabled (reversals must be auditable).
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText('Reason for reversal'), {
      target: { value: 'Duplicate opening batch posted twice' },
    })
    expect(confirm).not.toBeDisabled()
    fireEvent.click(confirm)

    await waitFor(() => expect(apiState.reverseBody).not.toBeNull())
    expect(apiState.reverseBody).toEqual({
      fiscalYear: 1,
      tenant: 9,
      reason: 'Duplicate opening batch posted twice',
    })
    expect(apiMock).toHaveBeenCalledWith('/opening-balances/reverse', {
      method: 'POST',
      body: {
        fiscalYear: 1,
        tenant: 9,
        reason: 'Duplicate opening batch posted twice',
      },
      immediate: true,
    })
    await waitFor(() =>
      expect(pushToastMock).toHaveBeenCalledWith(
        'success',
        'Reversed 2 opening-balance records into journal entry #88.',
      ),
    )
  })

  it('surfaces the exact server error text when a workflow action fails', async () => {
    apiState.forYearDocs = [
      { id: 11, account: 1, fiscalYear: 1, amount: 100, status: 'approved' },
    ]
    apiState.validation = {
      ...baseValidation(),
      totalDebit: 100,
      totalCredit: 100,
      statusCounts: { draft: 0, approved: 1, posted: 0, reversed: 0, rejected: 0 },
    }
    apiState.postThrows = 'Opening balances are not balanced. Debit 100.00 ≠ Credit 100.01 (diff 0.01). Post rejected — post an adjustment journal first.'
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Post to journal' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }))

    await waitFor(() =>
      expect(pushToastMock).toHaveBeenCalledWith('error', apiState.postThrows),
    )
  })

  it('gates actions by role: viewers see none, central approvers approve, admins post/reverse', async () => {
    // Viewer: no workflow actions at all, grid read-only.
    tenantState.isViewer = true
    tenantState.isAdmin = false
    tenantState.isCentral = false
    const { unmount } = await renderPage()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Post to journal' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeNull()
    expect(saveButton()).toBeDisabled()
    unmount()

    // Central approver, not admin: Approve only.
    tenantState.isViewer = false
    tenantState.isAdmin = false
    tenantState.isCentral = true
    const second = await renderPage()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Post to journal' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeNull()
    second.unmount()

    // Admin, not central: Post + Reverse, no Approve.
    tenantState.isViewer = false
    tenantState.isAdmin = true
    tenantState.isCentral = false
    await renderPage()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Post to journal' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reverse' })).toBeTruthy()
  })
})

describe('SetupOpeningBalances — save bookkeeping and validation report', () => {
  it('saves per-account rows rounded to 2 dp and reuses returned ids on retry (no duplicates)', async () => {
    await renderPage()

    typeAmount('Cash in Hand', 'debit', '12345.675')
    typeAmount("Owner's Capital", 'credit', '12345.675')
    await waitFor(() => expect(saveButton()).not.toBeDisabled())

    fireEvent.click(saveButton())

    await waitFor(() => expect(apiState.createBodies.length).toBe(2))
    const created = apiState.createBodies.find((b) => b.account === 1)
    expect(created).toEqual(
      expect.objectContaining({ account: 1, fiscalYear: 1, amount: 12345.68, tenant: '9' }),
    )
    expect(apiState.createBodies.find((b) => b.account === 4)).toEqual(
      expect.objectContaining({ account: 4, fiscalYear: 1, amount: -12345.68 }),
    )
    await waitFor(() =>
      expect(pushToastMock).toHaveBeenCalledWith('success', 'Opening balances saved'),
    )

    // Second save (e.g. retry after a partial failure) PATCHes the rows created
    // above instead of POSTing duplicates.
    fireEvent.click(saveButton())
    await waitFor(() => expect(apiState.patchUrls.length).toBe(2))
    expect(apiState.patchUrls.sort()).toEqual(['/opening-balances/100', '/opening-balances/101'])
    expect(apiState.createBodies.length).toBe(2)
  })

  it('surfaces save errors from the server instead of silently swallowing them', async () => {
    await renderPage()
    apiState.postThrows = null
    apiMock.mockImplementation(async (url: string, options?: any) => {
      if (url === '/gl-accounts') return { docs: apiState.accounts }
      if (url === '/opening-balances/for-year') return { docs: apiState.forYearDocs }
      if (url === '/opening-balances/validate') return apiState.validation
      if (url === '/opening-balances' && options?.method === 'POST') {
        throw new Error('Opening balance amount must be a non-negative number.')
      }
      throw new Error(`unexpected api call: ${url}`)
    })

    typeAmount('Cash in Hand', 'debit', '100')
    typeAmount("Owner's Capital", 'credit', '100')
    await waitFor(() => expect(saveButton()).not.toBeDisabled())
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(pushToastMock).toHaveBeenCalledWith(
        'error',
        'Opening balance amount must be a non-negative number.',
      ),
    )
  })

  it('renders party reconciliation (receivable/payable) and warnings from /validate', async () => {
    apiState.validation = {
      ...baseValidation(),
      totalDebit: 15000,
      totalCredit: 15000,
      statusCounts: { draft: 2, approved: 0, posted: 0, reversed: 0, rejected: 0 },
      unpostedAdded: 2,
      draftIgnored: 1,
      partyReconciliation: {
        receivable: { gl: 10000, parties: 9000, difference: 1000 },
        payable: { gl: 5000, parties: 5000, difference: 0 },
      },
      warnings: [
        'Receivable party ledger does not match the GL control total (diff 1,000.00).',
      ],
    }
    await renderPage()

    expect(screen.getByText('Party reconciliation')).toBeTruthy()
    expect(screen.getByText('Receivable')).toBeTruthy()
    expect(screen.getByText('Payable')).toBeTruthy()
    expect(screen.getByText('10,000.00')).toBeTruthy()
    expect(screen.getByText('1,000.00')).toBeTruthy()
    expect(
      screen.getByText(
        'Receivable party ledger does not match the GL control total (diff 1,000.00).',
      ),
    ).toBeTruthy()
    expect(screen.getByText('Unposted rows added: 2')).toBeTruthy()
    expect(screen.getByText('Draft rows ignored: 1')).toBeTruthy()
    expect(
      screen.getByText('Opening balances are saved but not posted yet.'),
    ).toBeTruthy()
  })

  it('degrades gracefully when /validate is unavailable', async () => {
    apiState.validateThrows = 'Failed to fetch'
    await renderPage()

    expect(screen.getByText(/Validation unavailable — Failed to fetch/)).toBeTruthy()
    // The grid and Save must still work from local state.
    typeAmount('Cash in Hand', 'debit', '100')
    typeAmount("Owner's Capital", 'credit', '100')
    await waitFor(() => expect(saveButton()).not.toBeDisabled())
  })
})
