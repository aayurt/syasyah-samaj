/**
 * Trial balance — independent recomputation from posted journal lines.
 *
 * Rows are sorted by account code. `balance` is debit-positive, matching the
 * conventional trial-balance ledger presentation.
 */

import type { AccountingDataset, DateRange, TrialBalanceResult, TrialBalanceRow } from './contract.js'
import { accountIndex, movementsByAccount, postedLines, rangeOf } from './aggregate.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { compareCode, round2, sum, TOLERANCE } from './util.js'

export function computeTrialBalance(dataset: AccountingDataset, range?: DateRange): TrialBalanceResult {
  const accounts = accountIndex(dataset)
  const lines = postedLines(dataset, range)
  const movements = movementsByAccount(lines)
  const normalised = rangeOf(range)

  const rows: TrialBalanceRow[] = []
  for (const movement of movements.values()) {
    const account = accounts.get(movement.accountId)
    const debit = round2(movement.debit)
    const credit = round2(movement.credit)
    if (Math.abs(debit) <= 1e-9 && Math.abs(credit) <= 1e-9) continue
    rows.push({
      accountId: movement.accountId,
      code: account?.code ?? movement.accountId,
      name: account?.name ?? `(unknown account ${movement.accountId})`,
      type: account?.type ?? 'unknown',
      debit,
      credit,
      balance: round2(debit - credit),
    })
  }
  rows.sort((a, b) => compareCode(a.code, b.code))

  const totalDebit = round2(sum(rows.map((row) => row.debit)))
  const totalCredit = round2(sum(rows.map((row) => row.credit)))
  const difference = round2(totalDebit - totalCredit)
  const balanced = Math.abs(difference) <= TOLERANCE

  const checks = [
    moneyCheck(
      'TB-DEBIT-CREDIT',
      totalDebit,
      totalCredit,
      TOLERANCE,
      'critical',
      `Debits must equal credits in every posted trial balance (difference ${difference}).`,
    ),
    check('TB-ROWS', rows.length > 0 || lines.length === 0, {
      expected: '> 0 rows (or an empty ledger)',
      actual: rows.length,
      severity: 'info',
      note:
        rows.length > 0
          ? `${rows.length} account(s) carry movement${normalised.from || normalised.to ? ` in ${normalised.from ?? '…'} → ${normalised.to ?? '…'}` : ''}.`
          : 'No posted movement — empty ledger (all zeros, trivially balanced).',
    }),
  ]

  const signViolations: string[] = []
  for (const row of rows) {
    const account = accounts.get(row.accountId)
    if (!account) continue
    const normal = (account.normalBalance ?? '').toLowerCase()
    if (normal !== 'debit' && normal !== 'credit') continue
    if (Math.abs(row.balance) <= TOLERANCE) continue
    const wrong = (normal === 'debit' && row.balance < 0) || (normal === 'credit' && row.balance > 0)
    if (wrong) signViolations.push(`${row.code} ${row.name} balance ${row.balance} contradicts ${normal} normal balance`)
  }
  checks.push(
    aggregateCheck('TB-NORMAL-SIGNS', signViolations, {
      severity: 'low',
      note: 'A balance on the wrong side of the account is not automatically an error (overdrawn bank, contra usage, data-entry reversal) — review these accounts.',
      failMessage: 'Accounts with a balance contradicting normalBalance',
    }),
  )

  if (rows.length === 0) {
    checks.push(emptyDatasetCheck('TB', 'No posted journal lines were supplied.'))
  } else {
    checks.push(
      infoCheck(
        'TB-SCOPE',
        `Trial balance covers ${lines.length} posted line(s) across ${rows.length} account(s)${normalised.from || normalised.to ? `, dates ${normalised.from ?? '…'} → ${normalised.to ?? '…'}` : ''}.`,
        { debit: totalDebit, credit: totalCredit },
      ),
    )
  }

  return {
    rows,
    totals: { debit: totalDebit, credit: totalCredit, difference },
    balanced,
    checks,
  }
}
