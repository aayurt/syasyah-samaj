/** Shared ledger aggregation used by every statement computer. */

import type { AccountInfo, AccountingDataset, DateRange, LedgerLine } from './contract.js'
import { dateInRange, normaliseRange, round2, type NormalisedRange } from './util.js'

export interface AccountMovement {
  accountId: string
  debit: number
  credit: number
  lineCount: number
}

export function rangeOf(range?: DateRange): NormalisedRange {
  return normaliseRange(range)
}

/** Index of chart-of-accounts rows by id. */
export function accountIndex(dataset: AccountingDataset): Map<string, AccountInfo> {
  const index = new Map<string, AccountInfo>()
  for (const account of dataset.accounts) index.set(account.id, account)
  return index
}

export function fiscalYearIndex(dataset: AccountingDataset) {
  const byId = new Map(dataset.fiscalYears.map((fy) => [fy.id, fy]))
  return {
    byId,
    sorted: [...dataset.fiscalYears].sort((a, b) => a.startDate.localeCompare(b.startDate)),
  }
}

/** Posted lines only — drafts and voided entries never affect reported balances. */
export function postedLines(dataset: AccountingDataset, range?: DateRange): LedgerLine[] {
  const normalised = rangeOf(range)
  return dataset.lines.filter(
    (line) => line.entryStatus === 'posted' && (normalised.from || normalised.to ? dateInRange(line.date, normalised) : true),
  )
}

/** Posted lines up to (and including) an upper date bound — cumulative balance view. */
export function postedLinesThrough(dataset: AccountingDataset, through: string | null): LedgerLine[] {
  if (!through) return dataset.lines.filter((line) => line.entryStatus === 'posted')
  return dataset.lines.filter((line) => line.entryStatus === 'posted' && line.date.slice(0, 10) <= through)
}

/** Posted lines strictly before a date — the "brought forward" view. */
export function postedLinesBefore(dataset: AccountingDataset, before: string | null): LedgerLine[] {
  if (!before) return []
  return dataset.lines.filter((line) => line.entryStatus === 'posted' && line.date.slice(0, 10) < before)
}

/** Debit/credit movement per account for the supplied lines. */
export function movementsByAccount(lines: LedgerLine[]): Map<string, AccountMovement> {
  const map = new Map<string, AccountMovement>()
  for (const line of lines) {
    const current = map.get(line.accountId)
    if (current) {
      current.debit += line.debit
      current.credit += line.credit
      current.lineCount += 1
    } else {
      map.set(line.accountId, {
        accountId: line.accountId,
        debit: line.debit,
        credit: line.credit,
        lineCount: 1,
      })
    }
  }
  for (const movement of map.values()) {
    movement.debit = round2(movement.debit)
    movement.credit = round2(movement.credit)
  }
  return map
}

/** Signed debit-minus-credit balance for one account movement. */
export function debitPositive(movement: { debit: number; credit: number }): number {
  return round2(movement.debit - movement.credit)
}

/** Rows in the dataset's account order but keyed for lookup. */
export function accountCode(account: AccountInfo | undefined, fallback: string): string {
  return account?.code || fallback
}
