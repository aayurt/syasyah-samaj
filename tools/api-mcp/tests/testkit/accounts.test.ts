import { describe, expect, it } from 'vitest'
import {
  ACCOUNT_KEYS,
  type RawAccount,
  isBalanceSheetAccount,
  openingBalanceAccounts,
  resolveSemanticAccounts,
} from '../../src/testkit/accounts.js'

/** Canonical chart of accounts (subset of src/utilities/defaultChartOfAccounts.ts). */
const DEFAULT_CHART: RawAccount[] = [
  { id: 2, code: '1001', name: 'Cash on Hand', type: 'asset', class: 'cash' },
  { id: 3, code: '1101', name: 'Bank Account', type: 'asset', class: 'bank' },
  { id: 4, code: '1201', name: 'Accounts Receivable', type: 'asset' },
  { id: 5, code: '1301', name: 'Inventory', type: 'asset' },
  { id: 6, code: '2001', name: 'Accounts Payable', type: 'liability' },
  { id: 7, code: '2101', name: 'VAT Payable', type: 'liability' },
  { id: 8, code: '2102', name: 'VAT Receivable', type: 'asset' },
  { id: 9, code: '3001', name: 'Capital', type: 'equity' },
  { id: 10, code: '3101', name: 'Retained Earnings', type: 'equity' },
  { id: 11, code: '4001', name: 'Sales Revenue', type: 'income' },
  { id: 12, code: '4101', name: 'Service Income', type: 'income' },
  { id: 13, code: '4301', name: 'Membership Fee Income', type: 'income' },
  { id: 14, code: '4401', name: 'Donation Income', type: 'income' },
  { id: 15, code: '5001', name: 'Cost of Goods Sold', type: 'expense' },
  { id: 16, code: '5002', name: 'Purchase Expense', type: 'expense' },
  { id: 17, code: '5101', name: 'Salary and Wages', type: 'expense' },
  { id: 18, code: '5201', name: 'Rent', type: 'expense' },
]

describe('resolveSemanticAccounts', () => {
  it('resolves every canonical key from the default chart', () => {
    const resolved = resolveSemanticAccounts(DEFAULT_CHART)
    for (const key of ACCOUNT_KEYS) {
      expect(resolved[key], `expected ${key} to resolve`).toBeTypeOf('string')
    }
    expect(resolved.cash).toBe('2')
    expect(resolved.bank).toBe('3')
    expect(resolved.vatOutput).toBe('7')
    expect(resolved.vatInput).toBe('8')
    expect(resolved.purchaseExpense).toBe('16')
  })

  it('prefers an exact code match over a name match', () => {
    const accounts: RawAccount[] = [
      { id: 50, code: '9999', name: 'Cash on Hand (legacy duplicate)' },
      { id: 51, code: '1001', name: 'Main Cash' },
    ]
    expect(resolveSemanticAccounts(accounts).cash).toBe('51')
  })

  it('falls back to the first name match ordered by code', () => {
    const accounts: RawAccount[] = [
      { id: 61, code: '1010', name: 'Petty Cash' },
      { id: 60, code: '1005', name: 'Cash on Hand' },
    ]
    expect(resolveSemanticAccounts(accounts).cash).toBe('60')
  })

  it('ignores soft-deleted and non-postable accounts', () => {
    const accounts: RawAccount[] = [
      { id: 70, code: '1001', name: 'Cash on Hand', deletedAt: '2026-01-01' },
      { id: 71, code: '1001', name: 'Cash on Hand', deleted_at: '2026-01-01' },
      { id: 72, code: '1001', name: 'Cash on Hand', postingAllowed: false },
      { id: 73, code: '1001', name: 'Cash on Hand' },
    ]
    expect(resolveSemanticAccounts(accounts).cash).toBe('73')
  })

  it('respects account classes for cash and bank', () => {
    const accounts: RawAccount[] = [
      { id: 80, code: '1001', name: 'Cash on Hand', type: 'asset', class: 'bank' },
      { id: 81, code: '1001', name: 'Cash on Hand', type: 'asset', class: 'cash' },
    ]
    expect(resolveSemanticAccounts(accounts).cash).toBe('81')
  })

  it('omits keys that cannot be resolved instead of inventing ids', () => {
    const resolved = resolveSemanticAccounts([{ id: 1, code: '1001', name: 'Cash on Hand', type: 'asset' }])
    expect(resolved.cash).toBe('1')
    expect(resolved.salesRevenue).toBeUndefined()
    expect(resolved.inventory).toBeUndefined()
  })

  it('tolerates empty input', () => {
    expect(resolveSemanticAccounts([])).toEqual({})
  })
})

describe('balance-sheet helpers', () => {
  it('classifies asset/liability/equity as balance-sheet accounts', () => {
    expect(isBalanceSheetAccount({ type: 'asset' })).toBe(true)
    expect(isBalanceSheetAccount({ type: 'Liability' })).toBe(true)
    expect(isBalanceSheetAccount({ type: 'equity' })).toBe(true)
    expect(isBalanceSheetAccount({ type: 'income' })).toBe(false)
    expect(isBalanceSheetAccount({ type: 'expense' })).toBe(false)
    expect(isBalanceSheetAccount({})).toBe(false)
  })

  it('picks a cash debit account and a capital credit account', () => {
    const resolved = resolveSemanticAccounts(DEFAULT_CHART)
    expect(openingBalanceAccounts(DEFAULT_CHART, resolved)).toEqual({ debit: '2', credit: '9' })
  })

  it('falls back to bank/AR/inventory and surplus/AP', () => {
    const accounts: RawAccount[] = [
      { id: 90, code: '1101', name: 'Bank Account', type: 'asset', class: 'bank' },
      { id: 91, code: '2001', name: 'Accounts Payable', type: 'liability' },
    ]
    const resolved = resolveSemanticAccounts(accounts)
    expect(openingBalanceAccounts(accounts, resolved)).toEqual({ debit: '90', credit: '91' })
  })

  it('refuses account pairs that are not balance-sheet accounts', () => {
    const accounts: RawAccount[] = [
      { id: 100, code: '1001', name: 'Cash on Hand', type: 'income' },
      { id: 101, code: '3001', name: 'Capital', type: 'expense' },
    ]
    const resolved = resolveSemanticAccounts(accounts)
    expect(openingBalanceAccounts(accounts, resolved)).toBeNull()
  })

  it('returns null when the pair is incomplete', () => {
    expect(openingBalanceAccounts([], {})).toBeNull()
  })
})
