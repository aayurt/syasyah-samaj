/**
 * Deterministic mapping from semantic baseline keys to live general-ledger
 * accounts.
 *
 * Two rules make this safe:
 *  1. exact code match wins (the default chart of accounts uses stable codes);
 *  2. otherwise the first name that matches the documented pattern wins, where
 *     matches are ordered by code so the result is reproducible.
 *
 * Nothing is invented: keys with no matching account are simply omitted from the
 * resolved record, and the baseline treats the missing account as a warning
 * rather than fabricating an id.
 */

import type { BaselineKeys } from './contract.js'

export type AccountKey = keyof BaselineKeys

export interface RawAccount {
  id?: number | string
  code?: string | null
  name?: string | null
  type?: string | null
  class?: string | null
  deletedAt?: string | null
  deleted_at?: string | null
  tenant?: number | string | { id?: number | string } | null
}

interface Matcher {
  codes: string[]
  names: RegExp[]
  /** Optional type filter from the app's account `type` field. */
  types?: string[]
  /** Optional account `class` filter (cash/bank). */
  classes?: string[]
}

/**
 * Canonical codes come from `src/utilities/defaultChartOfAccounts.ts`. The name
 * patterns are the fallback for tenants / earlier seeds whose codes differ
 * (e.g. legacy charts using 1100/1200/2100 codes).
 */
export const ACCOUNT_MATCHERS: Record<AccountKey, Matcher> = {
  cash: { codes: ['1001'], names: [/cash on hand/i, /petty cash/i, /^cash/i], classes: ['cash'] },
  bank: { codes: ['1101'], names: [/bank account/i, /^bank/i], classes: ['bank'] },
  accountsReceivable: { codes: ['1201'], names: [/accounts? receivable/i, /debtors?/i] },
  accountsPayable: { codes: ['2001'], names: [/accounts? payable/i, /creditors?/i] },
  salesRevenue: { codes: ['4001'], names: [/sales revenue/i, /^sales$/i] },
  serviceRevenue: { codes: ['4101'], names: [/service (income|revenue)/i, /^service/i] },
  purchaseExpense: { codes: ['5002'], names: [/purchase expense/i, /^purchases?$/i] },
  salaryExpense: { codes: ['5101'], names: [/salary/i, /wages?/i] },
  rentExpense: { codes: ['5201'], names: [/^rent/i] },
  vatOutput: { codes: ['2101'], names: [/vat (payable|output)/i, /output vat/i] },
  vatInput: { codes: ['2102', '1402'], names: [/vat (receivable|input)/i, /input vat/i] },
  inventory: { codes: ['1301'], names: [/^inventory/i, /stock/i] },
  costOfGoodsSold: { codes: ['5001'], names: [/cost of (goods|sales)/i, /cogs/i] },
  capital: { codes: ['3001'], names: [/^capital/i, /share capital/i] },
  accumulatedSurplus: { codes: ['3101'], names: [/retained earnings/i, /accumulated (surplus|fund|earnings)/i] },
  membershipIncome: { codes: ['4301'], names: [/membership .*(income|fee|revenue)/i] },
  donationIncome: { codes: ['4401'], names: [/donation/i, /^grants?$/i] },
}

export const ACCOUNT_KEYS = Object.keys(ACCOUNT_MATCHERS) as AccountKey[]

function isDeleted(account: RawAccount): boolean {
  return Boolean(account.deletedAt ?? account.deleted_at)
}

function accountCode(account: RawAccount): string {
  return String(account.code ?? '').trim()
}

function accountName(account: RawAccount): string {
  return String(account.name ?? '').trim()
}

function isPostable(account: RawAccount): boolean {
  // Accounts with any of these flags off cannot receive manual journals. Most
  // seeded charts leave them undefined, which is treated as postable.
  const anyAccount = account as Record<string, unknown>
  if (anyAccount.postingAllowed === false) return false
  if (anyAccount.allowManualPosting === false) return false
  if (typeof anyAccount.status === 'string' && anyAccount.status !== 'active') return false
  return true
}

function matchesCode(account: RawAccount, matcher: Matcher): boolean {
  const code = accountCode(account)
  return code.length > 0 && matcher.codes.includes(code)
}

function matchesName(account: RawAccount, matcher: Matcher): boolean {
  const name = accountName(account)
  if (!name) return false
  return matcher.names.some((pattern) => pattern.test(name))
}

function matchesShape(account: RawAccount, matcher: Matcher): boolean {
  if (matcher.types && matcher.types.length > 0) {
    const type = String(account.type ?? '').toLowerCase()
    if (!matcher.types.includes(type)) return false
  }
  if (matcher.classes && matcher.classes.length > 0) {
    // Charts that predate the class field leave it empty; absence is not a
    // mismatch, but a conflicting class is.
    const cls = String(account.class ?? '').toLowerCase()
    if (cls.length > 0 && !matcher.classes.includes(cls)) return false
  }
  return true
}

/**
 * Resolve the semantic keys for one tenant.
 *
 * @param accounts raw account docs (depth 0) for a single tenant.
 * @returns a partial map of key → account id (only resolved keys are present).
 */
export function resolveSemanticAccounts(accounts: RawAccount[]): Partial<Record<AccountKey, string>> {
  const usable = accounts
    .filter((account) => !isDeleted(account) && isPostable(account))
    .slice()
    .sort((a, b) => {
      const byCode = accountCode(a).localeCompare(accountCode(b))
      if (byCode !== 0) return byCode
      const aId = Number(a.id ?? 0)
      const bId = Number(b.id ?? 0)
      return aId - bId
    })

  const resolved: Partial<Record<AccountKey, string>> = {}
  for (const key of ACCOUNT_KEYS) {
    const matcher = ACCOUNT_MATCHERS[key]
    const byCode = usable.find((account) => matchesShape(account, matcher) && matchesCode(account, matcher))
    const byName = usable.find((account) => matchesShape(account, matcher) && matchesName(account, matcher))
    const chosen = byCode ?? byName
    if (chosen?.id !== undefined && chosen?.id !== null) resolved[key] = String(chosen.id)
  }
  return resolved
}

/** Accounts that may legally carry an opening balance (balance-sheet only). */
export function isBalanceSheetAccount(account: RawAccount): boolean {
  const type = String(account.type ?? '').toLowerCase()
  return type === 'asset' || type === 'liability' || type === 'equity'
}

/**
 * Pick the two accounts used for the opening-balance proof: a debit-side asset
 * and a credit-side equity account. Both must exist and be balance-sheet type.
 */
export function openingBalanceAccounts(
  accounts: RawAccount[],
  resolved: Partial<Record<AccountKey, string>>,
): { debit: string; credit: string } | null {
  const byId = new Map<string, RawAccount>()
  for (const account of accounts) {
    if (account.id !== undefined && account.id !== null) byId.set(String(account.id), account)
  }
  const debitId = resolved.cash ?? resolved.bank ?? resolved.accountsReceivable ?? resolved.inventory
  const creditId = resolved.capital ?? resolved.accumulatedSurplus ?? resolved.accountsPayable
  if (!debitId || !creditId) return null
  const debitAccount = byId.get(debitId)
  const creditAccount = byId.get(creditId)
  if (!debitAccount || !creditAccount) return null
  if (!isBalanceSheetAccount(debitAccount) || !isBalanceSheetAccount(creditAccount)) return null
  return { debit: debitId, credit: creditId }
}
