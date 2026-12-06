/**
 * Chart of Accounts — the table view must actually sort.
 *
 * Regression guard: Accounts.tsx used to call useSortSearch and never render
 * the result, so the 170-row account table had clickable-looking headers that
 * did nothing. Sorting now happens inside AccountsTable, before pagination, so
 * page 1 shows the head of the sorted list rather than page 1 of the old order.
 */
import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccountsTable from './AccountsTable'
import { LangContext } from '../lib/i18n'
import type { Account, AccountGroup } from '../lib/types'

const account = (
  id: number,
  name: string,
  opts: { code?: string; openingBalance?: number; type?: Account['type'] } = {},
): Account =>
  ({
    id,
    name,
    code: opts.code ?? String(1000 + id),
    type: opts.type ?? 'asset',
    class: 'other',
    currency: 'NPR',
    group: null,
    parent: null,
    openingBalance: opts.openingBalance ?? 0,
  }) as unknown as Account

function renderTable(accounts: Account[], groups: AccountGroup[] = []) {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
      <AccountsTable
        accounts={accounts}
        groups={groups}
        openings={{}}
        onEdit={() => {}}
        onEditGroup={() => {}}
        onDelete={() => {}}
        view="table"
      />
    </LangContext.Provider>,
  )
}

/** Account-name column of the rendered rows, in display order. */
const column = (index: number) =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell')[index]?.textContent?.trim() ?? '')
    .filter(Boolean)

describe('AccountsTable table-view sorting', () => {
  it('sorts by account name in both directions', async () => {
    renderTable([account(1, 'Cash in Hand'), account(2, 'Bank — Nabil'), account(3, 'Accounts Receivable')])

    // Default sort is name ascending.
    expect(column(1)).toEqual(['Accounts Receivable', 'Bank — Nabil', 'Cash in Hand'])

    await userEvent.click(screen.getByRole('button', { name: 'Account Name' }))
    expect(column(1)).toEqual(['Cash in Hand', 'Bank — Nabil', 'Accounts Receivable'])

    await userEvent.click(screen.getByRole('button', { name: 'Account Name' }))
    expect(column(1)).toEqual(['Accounts Receivable', 'Bank — Nabil', 'Cash in Hand'])
  })

  it('sorts before paginating, so page 1 shows the head of the sorted list', async () => {
    // 20 accounts: opening balance descends exactly as the name ascends, so a
    // pre-pagination sort by opening must put the *last* account first.
    const accounts = Array.from({ length: 20 }, (_, i) =>
      account(i + 1, `Account ${String(i + 1).padStart(2, '0')}`, { openingBalance: i * 100 }),
    )
    renderTable(accounts)

    await userEvent.click(screen.getByRole('button', { name: 'Opening (FY)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Opening (FY)' }))

    const names = column(1)
    expect(names[0]).toBe('Account 20')
    expect(names).toHaveLength(15) // page size — the rest is on page 2
    expect(names).toContain('Account 06')
  })

  it('sorts right-aligned numeric columns numerically, not as text', async () => {
    renderTable([
      account(1, 'Small', { openingBalance: 900 }),
      account(2, 'Big', { openingBalance: 10312 }),
      account(3, 'Medium', { openingBalance: 8200 }),
    ])

    await userEvent.click(screen.getByRole('button', { name: 'Opening (FY)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Opening (FY)' }))

    expect(column(1)).toEqual(['Big', 'Medium', 'Small'])
  })
})
