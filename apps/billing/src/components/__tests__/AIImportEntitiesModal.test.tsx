/**
 * AI Import wizard (master-data pages: Parties / Members / Items / Fixed
 * Assets / Chart of Accounts / Membership Types).
 *
 * The parsing + duplicate logic is REAL (lib/ai/entityImport, unit-tested);
 * only the write pipeline (`executeImport`), `api`, cached globals and the
 * tenant query are mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AIImportEntitiesModal, {
  type AIImportEntitiesModalProps,
} from '../AIImportEntitiesModal'
import { LangProvider } from '../../lib/i18n'

const apiMock = vi.hoisted(() => vi.fn())
const executeImportMock = vi.hoisted(() => vi.fn())
const pushToastMock = vi.hoisted(() => vi.fn())

vi.mock('../../lib/api', () => ({
  api: apiMock,
  list: vi.fn().mockResolvedValue({ docs: [], total: 0 }),
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
}))

vi.mock('../../lib/toast', () => ({ pushToast: pushToastMock }))

vi.mock('../../lib/importExport', () => ({
  executeImport: executeImportMock,
  normalizeEntityDocs: (_collection: string, docs: Record<string, unknown>[]) => docs,
}))

const tenantQuery = vi.hoisted(() => ({ tenant: 't1' }))
vi.mock('../../lib/tenant', () => ({
  useTenantQuery: () => tenantQuery,
  useTenant: () => ({ tenantId: 't1' }),
  getActiveTenantId: () => 't1',
}))

const EXISTING_PARTIES = [{ id: 1, name: 'Hari Traders', phone: '9841000001' }]

function apiImpl(path: string, options?: { query?: { page?: number } }) {
  if (path === '/globals/billing-settings') return Promise.resolve({ companyName: 'Acme Cooperative' })
  if (path === '/parties') {
    const page = options?.query?.page ?? 0
    return Promise.resolve({ docs: page === 0 ? EXISTING_PARTIES : [] })
  }
  return Promise.resolve({ docs: [] })
}

const onClose = vi.fn()
const onImported = vi.fn()

function renderModal(overrides: Partial<AIImportEntitiesModalProps> = {}) {
  return render(
    <LangProvider>
      <AIImportEntitiesModal
        collection="parties"
        onClose={onClose}
        onImported={onImported}
        {...overrides}
      />
    </LangProvider>,
  )
}

async function pasteAndParse(raw: string) {
  await userEvent.click(screen.getByRole('button', { name: /Next: paste data/i }))
  fireEvent.change(screen.getByLabelText('AI response data'), { target: { value: raw } })
  await userEvent.click(screen.getByRole('button', { name: /Parse rows/i }))
  await waitFor(() => expect(screen.getByLabelText('Include row 1')).toBeInTheDocument())
}

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation(apiImpl)
  executeImportMock.mockReset()
  executeImportMock.mockImplementation(async (_c: string, records: unknown[]) => ({
    created: records.length,
    updated: 0,
    skipped: 0,
    errors: [],
  }))
  pushToastMock.mockReset()
  onClose.mockReset()
  onImported.mockReset()
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  })
})

describe('AIImportEntitiesModal', () => {
  it('builds a per-entity prompt with the company name and copies it', async () => {
    renderModal()

    const prompt = screen.getByLabelText('AI import prompt') as HTMLTextAreaElement
    await waitFor(() => expect(prompt.value).toContain('Acme Cooperative'))
    expect(prompt.value).toContain('"records"')
    expect(prompt.value).toContain('- name: Name (required)')

    await userEvent.click(screen.getByRole('button', { name: /Copy prompt/i }))
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(prompt.value),
    )
  })

  it('flags saved duplicates, excludes them by default and imports the rest', async () => {
    renderModal()

    await pasteAndParse(
      JSON.stringify({
        records: [
          { name: 'Hari Traders', type: 'vendor' },
          { name: 'New Party', type: 'customer', phone: '9812345678' },
        ],
      }),
    )

    // 1 saved duplicate (excluded) + 1 new row (selected)
    expect(screen.getByTitle(/Already exists — Name \"Hari Traders\" is saved/)).toBeInTheDocument()

    const duplicateToggle = screen.getByLabelText('Include row 1') as HTMLInputElement
    const newToggle = screen.getByLabelText('Include row 2') as HTMLInputElement
    expect(duplicateToggle.checked).toBe(false)
    expect(newToggle.checked).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: /Import 1 rows/i }))

    await waitFor(() =>
      expect(executeImportMock).toHaveBeenCalledWith(
        'parties',
        [{ doc: expect.objectContaining({ name: 'New Party' }), action: 'create' }],
        expect.any(Function),
        { tenant: 't1' },
      ),
    )
    await waitFor(() => expect(screen.getByText('AI import finished')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: /Done/i }))
    expect(onImported).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('blocks invalid rows and lets the user edit them before importing', async () => {
    renderModal()

    await pasteAndParse(
      JSON.stringify({ records: [{ type: 'vendor' }, { name: 'New Party', type: 'customer' }] }),
    )

    const blockedToggle = screen.getByLabelText('Include row 1') as HTMLInputElement
    expect(blockedToggle.disabled).toBe(true)
    expect(blockedToggle.checked).toBe(false)
    expect(screen.getByText(/Party name is required/i)).toBeInTheDocument()

    // Fix the row inline → the checkbox becomes usable.
    fireEvent.change(screen.getByLabelText('Name row 1'), { target: { value: 'Fixed Party' } })
    expect((screen.getByLabelText('Include row 1') as HTMLInputElement).disabled).toBe(false)

    await userEvent.click(screen.getByLabelText('Include row 1'))
    await userEvent.click(screen.getByRole('button', { name: /Import 2 rows/i }))

    await waitFor(() => expect(executeImportMock).toHaveBeenCalledTimes(1))
    const records = executeImportMock.mock.calls[0][1] as { doc: Record<string, unknown> }[]
    expect(records.map((r) => r.doc.name)).toEqual(['Fixed Party', 'New Party'])
  })

  it('shows per-field inputs for the collection and rejects unparseable pastes', async () => {
    renderModal()

    await userEvent.click(screen.getByRole('button', { name: /Next: paste data/i }))
    fireEvent.change(screen.getByLabelText('AI response data'), {
      target: { value: '{"error":"model refused"}' },
    })
    await userEvent.click(screen.getByRole('button', { name: /Parse rows/i }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/No usable records/i),
    )
  })
})
