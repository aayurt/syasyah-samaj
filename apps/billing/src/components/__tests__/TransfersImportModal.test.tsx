/**
 * Transfers import wizard (Import + AI Import).
 *
 * Parsing/validation/duplicate/posting logic is real (lib/transfersImport is
 * unit-tested separately); only `api`, tenant/calendar context and i18n are
 * mocked. Tests drive the wizard from paste → review → post and assert each
 * transfer hits the atomic `/journal-entries/transfers` endpoint.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import TransfersImportModal from '../TransfersImportModal'
import type { ExistingTransfer } from '../../lib/transfersImport'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../../lib/api', () => ({
  api: apiMock,
  fmt: (n: number | undefined | null) =>
    (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}))

const TENANTS = [
  { id: '9', name: 'Illaka 7', code: 'SYAS-07', type: 'illaka' },
  { id: '10', name: 'Illaka 8', code: 'SYAS-08', type: 'illaka' },
]

vi.mock('../../lib/tenant', () => ({
  useTenant: () => ({ tenants: TENANTS, tenantId: '9', isCentral: true }),
}))

vi.mock('../../lib/calendar', () => ({
  useCalendar: () => ({
    calendarType: 'AD',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
    formatDate: (d: string | null | undefined) => d ?? '',
    formatDateTime: (d: string | null | undefined) => d ?? '',
    formatTime: (d: string | null | undefined) => d ?? '',
    update: vi.fn(),
  }),
}))

vi.mock('../../lib/i18n', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}))

const IL_7_ACCOUNTS = {
  docs: [
    { id: 101, code: '1101', name: 'Bank Account', active: true },
    { id: 103, code: '1999', name: 'Inter-Illaka Clearing', active: true },
  ],
}
const IL_8_ACCOUNTS = {
  docs: [{ id: 201, code: '1101', name: 'Bank Account', active: true }],
}

const onClose = vi.fn()
const onImported = vi.fn()

type ApiCall = [
  string,
  { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown> }?,
]

function transferPosts(): ApiCall[] {
  return (apiMock.mock.calls as unknown as ApiCall[]).filter(
    ([path, options]) => path === '/journal-entries/transfers' && options?.method === 'POST',
  )
}

const GOOD_ROW = {
  date: '2026-11-30',
  fromIllaka: 'SYAS-07',
  toIllaka: 'SYAS-08',
  amount: 2500,
  // Account codes of each illaka (resolved to ids by the importer).
  fromAccount: '1101',
  toAccount: '1101',
  narration: 'Monthly support',
}

function mockApi(opts: { duplicate?: boolean } = {}) {
  apiMock.mockImplementation(async (path: string, options?: { query?: Record<string, unknown> }) => {
    if (path === '/gl-accounts') {
      return String(options?.query?.tenant) === '10' ? IL_8_ACCOUNTS : IL_7_ACCOUNTS
    }
    if (path === '/journal-entries/transfers') {
      return { message: 'ok', transferRef: 'TXF-9', amount: opts.duplicate ? 0 : 2500 }
    }
    return { docs: [] }
  })
}

function renderModal(
  props: Partial<{ source: 'file' | 'ai'; existing: ExistingTransfer[] }> = {},
) {
  return render(
    <TransfersImportModal
      source={props.source ?? 'ai'}
      existing={props.existing ?? []}
      onClose={onClose}
      onImported={onImported}
    />,
  )
}

async function pasteAndReview(payload: unknown) {
  const paste = await screen.findByLabelText('2. Paste the JSON reply')
  fireEvent.change(paste, { target: { value: JSON.stringify(payload) } })
  fireEvent.click(screen.getByRole('button', { name: /Review rows/ }))
  return screen.findByRole('table')
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi()
})

describe('TransfersImportModal — AI flow', () => {
  it('posts valid rows through the atomic transfer endpoint', async () => {
    renderModal()
    const table = await pasteAndReview({ transfers: [GOOD_ROW] })

    expect(within(table).getAllByText('Ready').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: /Post 1 transfer/ }))

    await waitFor(() => expect(transferPosts()).toHaveLength(1))
    expect(transferPosts()[0][1]?.body).toMatchObject({
      fromTenant: 9,
      toTenant: 10,
      amount: 2500,
      fromAccount: 101,
      toAccount: 201,
      date: '2026-11-30',
      narration: 'Monthly support',
    })

    expect(await screen.findByText('1 transfer(s) posted')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onImported).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('skips rows that already exist and disables posting when nothing is ready', async () => {
    renderModal({
      existing: [
        {
          date: '2026-11-30',
          fromTenant: '9',
          toTenant: '10',
          amount: 2500,
          narration: 'Monthly support',
        },
      ],
    })
    const table = await pasteAndReview({ transfers: [GOOD_ROW] })

    expect(within(table).getByText('Already imported')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Post 0 transfer/ })).toBeDisabled()
    expect(transferPosts()).toHaveLength(0)
  })

  it('keeps invalid rows out of the import and explains why', async () => {
    renderModal()
    const table = await pasteAndReview({
      transfers: [{ ...GOOD_ROW, toIllaka: 'SYAS-07' }],
    })

    expect(within(table).getByText(/must differ/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Post 0 transfer/ })).toBeDisabled()
  })

  it('does not resolve accounts the user has not chosen', async () => {
    renderModal()
    await pasteAndReview({
      transfers: [{ ...GOOD_ROW, fromAccount: undefined, toAccount: undefined }],
    })

    // Only the first error is shown inline; the extra count flags the rest.
    expect(screen.getByText(/Select a from account/)).toBeInTheDocument()
    expect(screen.getByText(/\(\+1\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Post 0 transfer/ })).toBeDisabled()
  })

  it('becomes postable once the user picks the missing accounts', async () => {
    renderModal()
    const table = await pasteAndReview({
      transfers: [{ ...GOOD_ROW, fromAccount: undefined, toAccount: undefined }],
    })

    const [, , fromAccount, toAccount] = within(table).getAllByRole('combobox')
    fireEvent.change(fromAccount, { target: { value: '101' } })
    fireEvent.change(toAccount, { target: { value: '201' } })

    expect(within(table).getByText('Ready')).toBeInTheDocument()
    const post = screen.getByRole('button', { name: /Post 1 transfer/ })
    expect(post).toBeEnabled()

    fireEvent.click(post)
    await waitFor(() => expect(transferPosts()).toHaveLength(1))
    expect(transferPosts()[0][1]?.body).toMatchObject({
      fromAccount: 101,
      toAccount: 201,
      amount: 2500,
    })
  })
})

describe('TransfersImportModal — file flow', () => {
  it('parses a CSV export and posts its rows', async () => {
    renderModal({ source: 'file' })
    // Wait for the accounts load before picking the file.
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/gl-accounts', expect.anything()))

    const csv = [
      'Ref,Date,From illaka,To illaka,From account,To account,Amount,Narration,Status',
      'TXF-1,2026-11-30,SYAS-07,SYAS-08,1101,1101,"2,500.00",Monthly support,Posted',
    ].join('\n')
    const file = new File([csv], 'transfers.csv', { type: 'text/csv' })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    const table = await screen.findByRole('table')
    expect(within(table).getByDisplayValue('2026-11-30')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Post 1 transfer/ }))
    await waitFor(() => expect(transferPosts()).toHaveLength(1))
    expect(transferPosts()[0][1]?.body).toMatchObject({ amount: 2500, fromTenant: 9, toTenant: 10 })
  })
})
