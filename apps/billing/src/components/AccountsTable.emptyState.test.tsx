/**
 * COA group-integrity: the legacy COA page must explain a company that has
 * accounts but no owned headings, and must offer a headings-only fix.
 * Regression guard for "headings disappeared" after headings became
 * company-owned (no more cross-company/shared heading display).
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccountsTable from './AccountsTable'
import { LangContext } from '../lib/i18n'
import type { Account, AccountGroup } from '../lib/types'

const account = (id: number, name: string, type: Account['type'] = 'asset'): Account =>
  ({
    id,
    name,
    code: String(1000 + id),
    type,
    class: 'other',
    currency: 'NPR',
    group: null,
    parent: null,
  }) as unknown as Account

const group = (id: number, name: string): AccountGroup =>
  ({
    id,
    name,
    code: `G${id}`,
    type: 'asset',
    parent: null,
  }) as unknown as AccountGroup

function renderTable(
  accounts: Account[],
  groups: AccountGroup[],
  onSeedHeadings?: () => void,
  extra: { inUseOnly?: boolean; onClearInUseFilter?: () => void } = {},
) {
  return render(
    <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
      <AccountsTable
        accounts={accounts}
        groups={groups}
        openings={{}}
        onEdit={() => {}}
        onEditGroup={() => {}}
        onDelete={() => {}}
        onSeedHeadings={onSeedHeadings}
        inUseOnly={extra.inUseOnly}
        onClearInUseFilter={extra.onClearInUseFilter}
      />
    </LangContext.Provider>,
  )
}

describe('AccountsTable account-based chart state', () => {
  it('explains an account-based hierarchy and offers headings-only setup', async () => {
    const onSeedHeadings = vi.fn()
    renderTable([account(1, 'Assets'), account(2, 'Cash in Hand')], [], onSeedHeadings)

    expect(screen.getByText('Account-based chart of accounts')).toBeInTheDocument()
    expect(screen.getByText(/form their own hierarchy/)).toBeInTheDocument()
    expect(screen.getByText(/never shared between companies/)).toBeInTheDocument()
    expect(
      screen.queryByText('No account headings set up for this company'),
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Create standard headings/ }))
    expect(onSeedHeadings).toHaveBeenCalledTimes(1)
  })

  it('renders the account hierarchy when no headings exist', () => {
    const parent = { ...account(1, 'Assets'), id: 1 }
    const child = { ...account(2, 'Current Assets'), parent: 1 } as unknown as Account
    renderTable([parent, child], [], () => {})

    expect(screen.getAllByText('Assets').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/1 root account/).length).toBeGreaterThan(0)
  })

  it('does not show the callout once the company has headings', () => {
    renderTable([account(1, 'Cash in Hand')], [group(10, 'Current Assets')], () => {})
    expect(screen.queryByText('Account-based chart of accounts')).not.toBeInTheDocument()
  })

  it('does not show the callout when the company has no accounts at all', () => {
    renderTable([], [], () => {})
    expect(screen.queryByText('Account-based chart of accounts')).not.toBeInTheDocument()
    expect(screen.getByText('No Chart of Accounts Configured')).toBeInTheDocument()
  })

  it('shows an in-use empty state with a way back to the full chart', async () => {
    const onClear = vi.fn()
    renderTable([], [], undefined, { inUseOnly: true, onClearInUseFilter: onClear })

    expect(screen.getByText('No accounts with balances or activity')).toBeInTheDocument()
    expect(screen.queryByText('No Chart of Accounts Configured')).not.toBeInTheDocument()
    // The account-based callout must not show in the filtered view either.
    expect(screen.queryByText('Account-based chart of accounts')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Show all accounts/ }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('labels the filtered header as accounts in use', () => {
    renderTable([account(1, 'Branch Cash')], [], undefined, { inUseOnly: true })
    expect(screen.getByText(/accounts in use/)).toBeInTheDocument()
    expect(screen.queryByText('Account-based chart of accounts')).not.toBeInTheDocument()
  })
})
