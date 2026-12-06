/**
 * Membership Types — table, filters, sorting, import + add/edit drawer.
 *
 * Pins the behaviours the page previously got wrong:
 *  - the Status column is labelled "Status" (cells are Active/Inactive chips)
 *  - the drawer actually edits `description` (it was rendered in the table but
 *    had no input, so it could never be set or changed)
 *  - editing an inactive type keeps `active: false` (the payload used to be
 *    hardcoded to `true`, silently re-activating the type)
 *  - CSV import exists (only export did) and maps its header row back onto the
 *    canonical fields
 *  - headers sort, and the status filter narrows the list
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import MembershipTypes from './MembershipTypes'

const apiMock = vi.hoisted(() => vi.fn())

const rows = [
  { id: 1, name: 'Life Member', fee: 5000, periodMonths: 12, description: 'Lifetime', active: true },
  { id: 2, name: 'Student Member', fee: 250, periodMonths: 12, description: '', active: false },
  { id: 3, name: 'Patron Member', fee: 15000, periodMonths: 24, description: 'Top tier', active: true },
]

vi.mock('../lib/api', () => ({
  api: apiMock,
  useSyncState: () => ({ cacheVersion: 0, online: true }),
  fmt: (n: number | undefined | null) =>
    (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}))

vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))

// The real modal fetches, dedups and POSTs; here we only assert what it receives.
vi.mock('../components/ImportPreviewModal', () => ({
  default: ({ docs }: { docs: Record<string, unknown>[] }) => (
    <pre data-testid="import-docs">{JSON.stringify(docs)}</pre>
  ),
}))

beforeEach(() => {
  apiMock.mockReset()
  apiMock.mockImplementation((path: string, opts?: { method?: string }) => {
    if (!opts?.method && path === '/membership-types') {
      return Promise.resolve({ docs: rows })
    }
    return Promise.resolve({})
  })
})

function clickEdit(name: string) {
  const row = screen.getByText(name).closest('tr')!
  fireEvent.click(row.querySelector('button[title="Edit"]') as HTMLButtonElement)
}

const bodyNames = () =>
  screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent)


describe('MembershipTypes', () => {
  it('labels the status column "Status" and renders the chips', async () => {
    render(<MembershipTypes />)

    expect(await screen.findByText('Life Member')).toBeDefined()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeDefined()
    expect(screen.queryByRole('columnheader', { name: 'Active' })).toBeNull()

    const studentRow = screen.getByText('Student Member').closest('tr')!
    expect(studentRow.textContent).toContain('Inactive')
  })

  it('edits the description and preserves an inactive status on save', async () => {
    render(<MembershipTypes />)
    await screen.findByText('Student Member')

    clickEdit('Student Member')
    await screen.findByText('Edit Membership Type')

    const description = screen.getByLabelText('Description') as HTMLTextAreaElement
    expect(description.value).toBe('')
    fireEvent.change(description, { target: { value: ' Valid student ID required ' } })

    const active = screen.getByRole('checkbox') as HTMLInputElement
    expect(active.checked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Update' }))

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/membership-types/2', {
        method: 'PATCH',
        body: {
          name: 'Student Member',
          fee: 250,
          periodMonths: 12,
          description: 'Valid student ID required',
          active: false,
        },
      })
    })
  })

  it('creates a type with the description and active flag from the form', async () => {
    render(<MembershipTypes />)
    await screen.findByText('Life Member')

    fireEvent.click(screen.getByRole('button', { name: 'Add Type' }))
    await screen.findByText('New Membership Type')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Patron Member' } })
    fireEvent.change(screen.getByLabelText('Fee (NPR)'), { target: { value: '15000' } })
    fireEvent.change(screen.getByLabelText('Period (months)'), { target: { value: '24' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Patron tier' } })
    fireEvent.click(screen.getByRole('checkbox'))

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/membership-types', {
        method: 'POST',
        body: {
          name: 'Patron Member',
          fee: 15000,
          periodMonths: 24,
          description: 'Patron tier',
          active: false,
        },
      })
    })
  })

  it('sorts by column when a header is clicked', async () => {
    render(<MembershipTypes />)
    await screen.findByText('Life Member')

    // Default sort: name ascending.
    expect(bodyNames()).toEqual(['Life Member', 'Patron Member', 'Student Member'])

    fireEvent.click(screen.getByRole('button', { name: /Fee/ }))
    expect(bodyNames()).toEqual(['Student Member', 'Life Member', 'Patron Member'])

    fireEvent.click(screen.getByRole('button', { name: /Fee/ }))
    expect(bodyNames()).toEqual(['Patron Member', 'Life Member', 'Student Member'])
  })

  it('filters by status and searches name or description', async () => {
    render(<MembershipTypes />)
    await screen.findByText('Life Member')

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'inactive' } })
    expect(bodyNames()).toEqual(['Student Member'])

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'all' } })
    fireEvent.change(screen.getByPlaceholderText('Search types…'), { target: { value: 'top tier' } })
    expect(bodyNames()).toEqual(['Patron Member'])

    fireEvent.change(screen.getByPlaceholderText('Search types…'), { target: { value: 'nothing' } })
    expect(screen.getByText('No types match.')).toBeDefined()
  })

  it('imports a CSV, mapping its header row back onto canonical fields', async () => {
    const { container } = render(<MembershipTypes />)
    await screen.findByText('Life Member')

    const csv = [
      'Name,Fee (NPR),Period (Months),Description,Active',
      'Family Member,2000,12,Two adults,Yes',
      'Old Type,100,6,,No',
    ].join('\n')
    const file = new File([csv], 'membership-types.csv', { type: 'text/csv' })

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    const out = await screen.findByTestId('import-docs')
    expect(JSON.parse(out.textContent || '[]')).toEqual([
      { name: 'Family Member', fee: 2000, periodMonths: 12, description: 'Two adults', active: true },
      { name: 'Old Type', fee: 100, periodMonths: 6, description: '', active: false },
    ])
  })
})
