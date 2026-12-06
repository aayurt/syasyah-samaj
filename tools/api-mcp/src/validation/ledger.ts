/**
 * Ledger reconciliation.
 *
 * Rebuilds the same per-account debit/credit/balance view that the app exposes
 * on `GET /gl-accounts/balances` (`docs[] = {account, debit, credit,
 * openingBalance, balance}`) and reconciles it against three independent
 * evidence sources that are available inside the dataset:
 *
 *  1. entry-level totals recorded on the journal entries themselves
 *     (`totalDebit`/`totalCredit`) vs the lines the loader actually read;
 *  2. opening-balance rows vs the posted opening journal entries they link to;
 *  3. chart-of-accounts membership for every posted account.
 *
 * A live endpoint comparison is performed separately by `compareWithApiReports`
 * — keeping this function synchronous and dataset-only makes it unit-testable.
 */

import type { AccountingDataset } from './contract.js'
import type { CheckResult } from '../types.js'
import { accountIndex, movementsByAccount, postedLines } from './aggregate.js'
import { aggregateCheck, check, infoCheck, moneyCheck } from './checks.js'
import { round2, TOLERANCE } from './util.js'

export function reconcileLedger(dataset: AccountingDataset): CheckResult[] {
  const accounts = accountIndex(dataset)
  const lines = postedLines(dataset)
  const movements = movementsByAccount(lines)

  const totalDebit = round2([...movements.values()].reduce((total, movement) => total + movement.debit, 0))
  const totalCredit = round2([...movements.values()].reduce((total, movement) => total + movement.credit, 0))
  const sumOfBalances = round2([...movements.values()].reduce((total, movement) => total + movement.debit - movement.credit, 0))

  // 1. Entry metadata vs the lines the loader read.
  const entryTotalMismatches: string[] = []
  const linesByEntry = new Map<string, { debit: number; credit: number }>()
  for (const line of dataset.lines) {
    const bucket = linesByEntry.get(line.entryId) ?? { debit: 0, credit: 0 }
    bucket.debit += line.debit
    bucket.credit += line.credit
    linesByEntry.set(line.entryId, bucket)
  }
  for (const entry of dataset.entries) {
    if (entry.linesCount === 0) continue
    const bucket = linesByEntry.get(entry.id)
    if (!bucket) continue
    const debit = round2(bucket.debit)
    const credit = round2(bucket.credit)
    if (Math.abs(debit - entry.totalDebit) > TOLERANCE || Math.abs(credit - entry.totalCredit) > TOLERANCE) {
      entryTotalMismatches.push(
        `${entry.id}: entry totals ${entry.totalDebit}/${entry.totalCredit} vs loaded lines ${debit}/${credit}`,
      )
    }
  }

  // 2. Opening-balance rows vs the posted opening journal entries they link to.
  const entriesById = new Map(dataset.entries.map((entry) => [entry.id, entry]))
  const brokenOpeningLinks: string[] = []
  const linkedAccountSums = new Map<string, number>()
  for (const row of dataset.openingBalances) {
    if (!row.postedJournalEntry) continue
    const entry = entriesById.get(row.postedJournalEntry)
    if (!entry) {
      brokenOpeningLinks.push(`${row.id}: linked journal entry ${row.postedJournalEntry} is not in the loaded dataset`)
      continue
    }
    if (entry.status !== 'posted') {
      brokenOpeningLinks.push(`${row.id}: linked journal entry ${row.postedJournalEntry} has status "${entry.status}"`)
      continue
    }
    if (row.accountId) linkedAccountSums.set(row.accountId, round2((linkedAccountSums.get(row.accountId) ?? 0) + row.amount))
  }
  const postedOpeningByAccount = new Map<string, number>()
  for (const line of dataset.lines) {
    if (!line.isOpenBalanceEntry || line.entryStatus !== 'posted') continue
    postedOpeningByAccount.set(line.accountId, round2((postedOpeningByAccount.get(line.accountId) ?? 0) + line.debit - line.credit))
  }
  const openingAmountMismatches: string[] = []
  if (brokenOpeningLinks.length === 0) {
    for (const [accountId, amount] of linkedAccountSums) {
      const posted = postedOpeningByAccount.get(accountId) ?? 0
      if (Math.abs(amount - posted) > TOLERANCE) {
        const account = accounts.get(accountId)
        openingAmountMismatches.push(
          `${account ? `${account.code} ${account.name}` : accountId}: opening row sum ${amount} vs posted opening lines ${posted}`,
        )
      }
    }
  }

  // 3. Chart membership for posted accounts.
  const unknownAccounts = [...movements.keys()].filter((accountId) => !accounts.has(accountId)).map((id) => `account ${id}`)

  const checks: CheckResult[] = []
  checks.push(
    moneyCheck('LEDGER-DEBIT-CREDIT', totalDebit, totalCredit, TOLERANCE, 'critical', 'Aggregate ledger debits must equal credits.'),
  )
  checks.push(
    moneyCheck('LEDGER-BALANCE-SUM-ZERO', 0, sumOfBalances, TOLERANCE, 'critical', 'The sum of every account balance (debit-positive) must be zero.'),
  )
  checks.push(
    aggregateCheck('LEDGER-ENTRY-TOTAL-MISMATCH', entryTotalMismatches, {
      severity: 'medium',
      note: 'The debit/credit totals recorded on the journal entry must equal the loaded line amounts. A mismatch means lines were dropped/truncated or the entry metadata is stale.',
      failMessage: 'Entries whose stored totals disagree with their lines',
    }),
  )
  checks.push(
    aggregateCheck('LEDGER-OPENING-LINKAGE', brokenOpeningLinks, {
      severity: 'medium',
      note: 'Opening-balance rows must link to a posted journal entry; broken links mean the carry-forward was recorded without a posted journal, or the entry is missing from the loaded fiscal-year window.',
      failMessage: 'Broken opening-balance → journal-entry links',
    }),
  )
  checks.push(
    aggregateCheck('LEDGER-OPENING-AMOUNTS', openingAmountMismatches, {
      severity: 'low',
      note: 'Per account, the sum of opening-balance rows linked to posted journal entries must equal the posted opening journal lines for that account.',
      failMessage: 'Opening-balance rows disagreeing with posted opening lines',
    }),
  )
  checks.push(
    aggregateCheck('LEDGER-UNKNOWN-ACCOUNTS', unknownAccounts, {
      severity: dataset.accounts.length === 0 ? 'info' : 'high',
      note: 'Posted lines referencing accounts missing from the loaded chart of accounts.',
      failMessage: 'Accounts missing from the chart',
    }),
  )
  checks.push(
    check('LEDGER-GL-BALANCES-SHAPE', true, {
      severity: 'info',
      note: 'GL balances endpoint projection: each row maps to {account:{id,code,name}, debit, credit, balance} with balance = debit − credit; openingBalance comes from opening-balance rows (debit-positive, effective statuses) plus posted opening journal lines. Endpoint-level comparison happens in compareWithApiReports.',
      actual: {
        rows: movements.size,
        totals: { debit: totalDebit, credit: totalCredit, difference: round2(totalDebit - totalCredit) },
      },
    }),
  )
  checks.push(
    infoCheck(
      'LEDGER-SCOPE',
      `${dataset.entries.length} entr(ies) / ${dataset.lines.length} line(s); ${movements.size} account(s) carry posted movement; ${dataset.openingBalances.length} opening-balance row(s).`,
    ),
  )

  return checks
}
