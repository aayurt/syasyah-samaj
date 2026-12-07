/**
 * AI Import wizard (All Transactions → AI Import).
 *
 * The parsing/duplicate/document-body logic is REAL
 * (lib/ai/transactionsImport, already unit-tested); only `api`, `toast` and
 * the tenant query are mocked. Tests drive the wizard from prompt → paste →
 * review → save and assert the POST bodies and commit endpoints.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AIImportTransactionsModal, {
  type AIImportTransactionsModalProps,
} from '../AIImportTransactionsModal'
import { LangProvider } from '../../lib/i18n'
import type { Account, Party } from '../../lib/types'

const apiMock = vi.hoisted(() => vi.fn())
const pushToastMock = vi.hoisted(() => vi.fn())

vi.mock('../../lib/api', () => ({
  api: apiMock,
  list: vi.fn().mockResolvedValue({ docs: [], total: 0 }),
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
  getEngine: () => ({ getState: () => ({ online: true }), discard: vi.fn() }),
}))

vi.mock('../../lib/toast', () => ({ pushToast: pushToastMock }))

// Stable query object: the modal reads it once when parsing.
const tenantQuery = vi.hoisted(() => ({ tenant: 't1' }))
vi.mock('../../lib/tenant', () => ({
  useTenantQuery: () => tenantQuery,
  useTenant: () => ({ tenantId: 't1' }),
  getActiveTenantId: () => 't1',
}))

const DOC_TYPES = [
  { value: 'receipt-voucher', label: 'Receipt' },
  { value: 'sales-order', label: 'Sales Order' },
  { value: 'journal-voucher', label: 'Journal Entry' },
]

const PARTIES: Party[] = [{ id: 7, name: 'Ram Shrestha', type: 'customer' }]
const ACCOUNTS: Account[] = [{ id: 11, code: '1000', name: 'Cash', type: 'asset' }]

const onClose = vi.fn()
const onImported = vi.fn()

type ApiCall = [
  string,
  { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown> }?,
]

/** POST /documents calls captured from the mock. */
function documentPosts(): ApiCall[] {
  return (apiMock.mock.calls as unknown as ApiCall[]).filter(
    ([path, options]) => path === '/documents' && options?.method === 'POST',
  )
}

const JSON_ROW = {
  date: '2026-04-01',
  docType: 'receipt-voucher',
  number: '',
  party: 'Ram Shrestha',
  narration: 'Membership fee',
  amount: 100,
  taxRate: 13,
}

function renderModal(overrides: Partial<AIImportTransactionsModalProps> = {}) {
  return render(
    <LangProvider>
      <AIImportTransactionsModal
        docTypes={DOC_TYPES}
        parties={PARTIES}
        accounts={ACCOUNTS}
        companyName="Acme Cooperative"
        fiscalYear={{ label: 'FY 2082/83', startDate: '2025-07-17', endDate: '2026-07-16' }}
        onClose={onClose}
        onImported={onImported}
        {...overrides}
      />
    </LangProvider>,
  )
}

function pasteData(value: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Next: paste data' }))
  fireEvent.change(screen.getByLabelText('AI response data'), { target: { value } })
}

beforeEach(() => {
  apiMock.mockReset()
  pushToastMock.mockReset()
  onClose.mockReset()
  onImported.mockReset()
  // GET /documents → no existing rows; POST → a created document.
  apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path === '/documents' && (!options || !options.method)) return { docs: [] }
    if (path === '/documents' && options?.method === 'POST') return { doc: { id: 100 } }
    return {}
  })
})

describe('AIImportTransactionsModal', () => {
  it('shows the generated prompt and copies it to the clipboard', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    renderModal()

    const prompt = screen.getByLabelText('AI import prompt') as HTMLTextAreaElement
    expect(prompt.value).toContain('Acme Cooperative')
    expect(prompt.value).toContain('receipt-voucher')
    expect(prompt.value).toContain('Ram Shrestha')
    expect(prompt.readOnly).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(prompt.value))
    expect(pushToastMock).toHaveBeenCalledWith(
      'success',
      'Prompt copied',
      expect.any(String),
    )
  })

  it('parses JSON and flags an existing duplicate as excluded', async () => {
    const user = userEvent.setup()
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === '/documents' && (!options || !options.method)) {
        // Same voucher number as the pasted row → duplicate by number.
        return {
          docs: [
            {
              id: 1,
              number: 'RCP-001',
              docType: 'receipt-voucher',
              date: '2026-04-01',
              grossTotal: 1130,
              narration: 'Membership fee',
            },
          ],
        }
      }
      if (path === '/documents' && options?.method === 'POST') return { doc: { id: 100 } }
      return {}
    })

    renderModal()
    pasteData(
      JSON.stringify({
        docs: [{ ...JSON_ROW, number: 'RCP-001' }],
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Parse rows' }))

    const checkbox = (await screen.findByLabelText('Include row 1')) as HTMLInputElement
    expect(checkbox).not.toBeChecked()
    expect(checkbox).not.toBeDisabled()
    expect(screen.getByText('Duplicate')).toBeInTheDocument()
    expect(screen.getByText('1 rows')).toBeInTheDocument()
  })

  it('saves an edited amount as a draft with recomputed totals', async () => {
    const user = userEvent.setup()
    renderModal()
    pasteData(JSON.stringify({ docs: [JSON_ROW] }))
    await user.click(screen.getByRole('button', { name: 'Parse rows' }))

    const amount = (await screen.findByLabelText('Amount row 1')) as HTMLInputElement
    fireEvent.change(amount, { target: { value: '200' } })

    await user.click(screen.getByRole('button', { name: 'Save as draft' }))

    await waitFor(() => expect(documentPosts()).toHaveLength(1))
    const [, options] = documentPosts()[0]
    expect(options?.body).toMatchObject({
      docType: 'receipt-voucher',
      netTotal: 200,
      taxTotal: 26,
      grossTotal: 226,
      taxRate: 13,
    })
    expect(await screen.findByText('AI import finished')).toBeInTheDocument()
  })

  it('submits by creating each row then posting it', async () => {
    const user = userEvent.setup()
    renderModal()
    pasteData(JSON.stringify({ docs: [JSON_ROW] }))
    await user.click(screen.getByRole('button', { name: 'Parse rows' }))

    await user.click(await screen.findByRole('button', { name: 'Submit' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/documents/100/post',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    expect(documentPosts()).toHaveLength(1)
    expect(await screen.findByText('AI import finished')).toBeInTheDocument()
    expect(screen.getByText('Posted / confirmed')).toBeInTheDocument()
  })

  it('confirms orders instead of posting them', async () => {
    const user = userEvent.setup()
    renderModal()
    pasteData(
      JSON.stringify({
        docs: [{ ...JSON_ROW, docType: 'sales-order', party: 'Ram Shrestha' }],
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Parse rows' }))

    await user.click(await screen.findByRole('button', { name: 'Submit' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/documents/100/confirm',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    expect(apiMock).not.toHaveBeenCalledWith(
      '/documents/100/post',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('cannot include a row with an invalid date and skips it on save', async () => {
    const user = userEvent.setup()
    renderModal()
    pasteData(
      JSON.stringify({
        docs: [
          { ...JSON_ROW, date: 'not-a-date', narration: 'Bad row' },
          { ...JSON_ROW, date: '2026-04-02', narration: 'Good row', amount: 50, taxRate: 0 },
        ],
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Parse rows' }))

    const badRow = (await screen.findByLabelText('Include row 1')) as HTMLInputElement
    expect(badRow).toBeDisabled()
    expect(badRow).not.toBeChecked()
    expect(screen.getByText('Error')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save as draft' }))

    await waitFor(() => expect(documentPosts()).toHaveLength(1))
    const [, options] = documentPosts()[0]
    expect(options?.body).toMatchObject({ date: '2026-04-02', netTotal: 50 })
    expect(options?.body?.date).not.toBe('not-a-date')
  })
})
