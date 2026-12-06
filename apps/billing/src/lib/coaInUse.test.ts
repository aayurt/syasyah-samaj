import { describe, expect, it } from 'vitest'
import { activityAccountIds, filterInUseAccounts } from './coaInUse'
import type { Account, AccountGroup } from './types'

const account = (over: Partial<Account> & { id: number }): Account =>
  ({ code: `A${over.id}`, name: `Account ${over.id}`, type: 'asset', ...over }) as Account

const group = (over: Partial<AccountGroup> & { id: number }): AccountGroup =>
  ({ code: `G${over.id}`, name: `Group ${over.id}`, type: 'asset', ...over }) as AccountGroup

describe('activityAccountIds', () => {
  it('collects accounts with non-zero debit or credit', () => {
    const ids = activityAccountIds([
      { account: { id: 1 }, debit: 100, credit: 0 },
      { account: 2, debit: 0, credit: 50 },
      { account: 3, debit: 0, credit: 0 },
      { account: 3, debit: 0, credit: 0 },
      { account: null, debit: 10 },
    ])
    expect([...ids].sort()).toEqual([1, 2])
  })

  it('handles empty payloads', () => {
    expect(activityAccountIds(undefined).size).toBe(0)
    expect(activityAccountIds([]).size).toBe(0)
  })
})

describe('filterInUseAccounts', () => {
  const groups = [
    group({ id: 10, code: '1', name: 'Current Assets' }),
    group({ id: 11, code: '2', name: 'Fixed Assets' }),
    group({ id: 12, code: '3', name: 'Liabilities' }),
  ]
  const accounts = [
    account({ id: 1, code: '1000', name: 'Assets', parent: null, group: null }),
    account({ id: 2, code: '1100', name: 'Current Assets', parent: 1, group: 10 }),
    account({ id: 3, code: '1110', name: 'Cash', parent: 2, group: 10 }),
    account({ id: 4, code: '1120', name: 'Bank', parent: 2, group: 10 }),
    account({ id: 5, code: '1200', name: 'Equipment', parent: 1, group: 11 }),
    account({ id: 6, code: '2000', name: 'Liabilities', parent: null, group: null }),
    account({ id: 7, code: '2100', name: 'Payable', parent: 6, group: 12 }),
  ]

  it('keeps an account with activity plus its ancestors and groups', () => {
    const { accounts: kept, groups: keptGroups } = filterInUseAccounts(
      accounts,
      groups,
      new Set([3]),
      {},
    )
    expect(kept.map((a) => a.id)).toEqual([1, 2, 3])
    expect(keptGroups.map((g) => g.id)).toEqual([10])
  })

  it('keeps an account with a non-zero opening balance', () => {
    const { accounts: kept } = filterInUseAccounts(accounts, groups, new Set(), { 7: 250 })
    expect(kept.map((a) => a.id)).toEqual([6, 7])
  })

  it('ignores zero balances and detached zero-value accounts', () => {
    const { accounts: kept, groups: keptGroups } = filterInUseAccounts(accounts, groups, new Set(), {
      3: 0,
      5: 0,
    })
    expect(kept).toEqual([])
    expect(keptGroups).toEqual([])
  })

  it('keeps an account under no group when it has activity', () => {
    const { accounts: kept, groups: keptGroups } = filterInUseAccounts(
      accounts,
      groups,
      new Set([0, 1]),
      {},
    )
    expect(kept.map((a) => a.id)).toEqual([1])
    // Root account 1 has no group — the list of groups stays empty.
    expect(keptGroups).toEqual([])
  })
})
