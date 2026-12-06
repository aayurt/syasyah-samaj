/**
 * Chart of Accounts — "in use" view filter.
 *
 * A company's chart is usually seeded with the full standard structure (172
 * accounts), but day-to-day the user only cares about accounts that carry a
 * balance or have been posted to. This helper builds that subset **without
 * touching any data**: it only decides which rows the COA page renders.
 *
 * Definition of "in use": the account has a non-zero opening balance for the
 * selected fiscal year, or at least one non-zero journal line (any fiscal
 * year). Ancestors (parent accounts and parent groups/headings) are always
 * kept, otherwise a used leaf account would become unreachable in the tree.
 */
import type { Account, AccountGroup } from './types'

const refId = (value: number | { id: number } | null | undefined): number | null => {
  if (value === null || value === undefined) return null
  return typeof value === 'object' ? value.id : value
}

/** One row of GET /journal-entries/trial-balance (all-time period). */
export type TrialBalanceRow = {
  account?: number | { id?: number } | null
  debit?: number
  credit?: number
}

/** Account ids that have at least one non-zero debit or credit line. */
export function activityAccountIds(rows: TrialBalanceRow[] | null | undefined): Set<number> {
  const ids = new Set<number>()
  for (const row of rows || []) {
    const id = typeof row.account === 'number' ? row.account : row.account?.id
    if (typeof id !== 'number') continue
    if (Number(row.debit || 0) !== 0 || Number(row.credit || 0) !== 0) ids.add(id)
  }
  return ids
}

/**
 * Keep accounts with an opening balance or journal activity, plus their
 * ancestors (parent accounts) and the group/heading chain they hang under.
 * Ordering of both inputs is preserved.
 */
export function filterInUseAccounts(
  accounts: Account[],
  groups: AccountGroup[],
  activeIds: Set<number>,
  openings: Record<number, number>,
): { accounts: Account[]; groups: AccountGroup[] } {
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const keep = new Set<number>()

  for (const account of accounts) {
    const opening = Number(openings[account.id] || 0)
    if (opening === 0 && !activeIds.has(account.id)) continue
    // Walk up the parent chain so used accounts stay reachable in the tree.
    const seen = new Set<number>()
    let current: Account | undefined = account
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      keep.add(current.id)
      const parentId = refId(current.parent)
      current = parentId === null ? undefined : accountById.get(parentId)
    }
  }

  const keptAccounts = accounts.filter((a) => keep.has(a.id))
  if (keptAccounts.length === 0) return { accounts: [], groups: [] }

  // Keep only the headings that still have a kept account underneath them.
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const keptGroupIds = new Set<number>()
  for (const account of keptAccounts) {
    const groupId = refId(account.group)
    let group = groupId === null ? undefined : groupById.get(groupId)
    const seen = new Set<number>()
    while (group && !seen.has(group.id)) {
      seen.add(group.id)
      keptGroupIds.add(group.id)
      const parentId = refId(group.parent)
      group = parentId === null ? undefined : groupById.get(parentId)
    }
  }

  return {
    accounts: keptAccounts,
    groups: groups.filter((g) => keptGroupIds.has(g.id)),
  }
}
