/**
 * Cash flow — recomputed from cash/bank account movements.
 *
 * The application does not store any cash-flow activity classification
 * (operating / investing / financing) on journal lines or documents, so this
 * engine can only reproduce the *reconciliation* part of a cash-flow statement:
 * opening cash + net movement = closing cash. The whole movement is therefore
 * reported as `operating` and `classified: false`, and every non-cash
 * counterpart account with movement is listed in `unclassifiedAccounts` rather
 * than being silently allocated to an activity.
 */

import type { AccountingDataset, CashFlowResult, DateRange, StatementLine } from './contract.js'
import { accountIndex, movementsByAccount, postedLines, postedLinesBefore, postedLinesThrough, rangeOf } from './aggregate.js'
import { isCashOrBankAccount, looksLikeCashAccountByName } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { compareCode, dateOnly, round2, TOLERANCE } from './util.js'

export function computeCashFlow(dataset: AccountingDataset, range?: DateRange): CashFlowResult {
  const accounts = accountIndex(dataset)
  const normalised = rangeOf(range)
  const from = normalised.from
  const to = normalised.to

  const cashAccountIds = new Set<string>()
  for (const account of dataset.accounts) if (isCashOrBankAccount(account)) cashAccountIds.add(account.id)

  // Closing = cumulative cash balance through the range end.
  const throughLines = postedLinesThrough(dataset, to)
  const throughMovements = movementsByAccount(throughLines)
  let closingCash = 0
  for (const accountId of cashAccountIds) {
    const movement = throughMovements.get(accountId)
    if (movement) closingCash += movement.debit - movement.credit
  }
  closingCash = round2(closingCash)

  // Opening = pre-range cumulative cash, or the fiscal year's opening balances.
  let openingCash = 0
  let openingSource = 'zero (no range start supplied, nothing before it)'
  const preRange = postedLinesBefore(dataset, from)
  const preRangeCash = preRange.filter((line) => cashAccountIds.has(line.accountId))
  const rangeLines = postedLines(dataset, range)
  const postedOpeningInsideRange = rangeLines.some(
    (line) => line.isOpenBalanceEntry && cashAccountIds.has(line.accountId),
  )
  if (preRangeCash.length > 0) {
    openingCash = round2(preRangeCash.reduce((total, line) => total + line.debit - line.credit, 0))
    openingSource = 'pre-range posted ledger movements'
  } else if (postedOpeningInsideRange) {
    openingCash = 0
    openingSource = 'posted opening-balance entry inside the range (opening captured as movement)'
  } else if (from || to) {
    const anchor = from ?? to
    const fiscalYear = dataset.fiscalYears.find((fy) => {
      if (!anchor) return false
      const day = dateOnly(anchor)
      return fy.startDate.slice(0, 10) <= day && day <= fy.endDate.slice(0, 10)
    })
    if (fiscalYear) {
      const openingRows = dataset.openingBalances.filter((row) => row.fiscalYearId === fiscalYear.id)
      const openingCashRows = openingRows.filter((row) => row.accountId && cashAccountIds.has(row.accountId))
      if (openingCashRows.length > 0) {
        openingCash = round2(openingCashRows.reduce((total, row) => total + row.amount, 0))
        openingSource = `fiscal year ${fiscalYear.label} opening balances (debit-positive amounts)`
      } else {
        openingSource = `no opening balances for fiscal year ${fiscalYear.label} — assumed 0`
      }
    } else {
      openingSource = 'no fiscal year matched the range start — assumed 0'
    }
  }

  const rangeMovements = movementsByAccount(rangeLines)
  let netChange = 0
  const cashLines: StatementLine[] = []
  let cashLineTotal = 0
  for (const accountId of cashAccountIds) {
    const account = accounts.get(accountId)
    const movement = rangeMovements.get(accountId)
    const amount = movement ? round2(movement.debit - movement.credit) : 0
    if (movement && (movement.debit !== 0 || movement.credit !== 0)) {
      cashLines.push({ key: `cash:${accountId}`, label: account ? `${account.code} ${account.name}` : accountId, amount })
      cashLineTotal += amount
      netChange += amount
    }
  }
  cashLines.sort((a, b) => a.label.localeCompare(b.label))
  netChange = round2(netChange)
  cashLineTotal = round2(cashLineTotal)

  const computedClosing = round2(openingCash + netChange)
  const unclassifiedAccounts = [...rangeMovements.values()]
    .filter((movement) => !cashAccountIds.has(movement.accountId) && (movement.debit !== 0 || movement.credit !== 0))
    .map((movement) => {
      const account = accounts.get(movement.accountId)
      return account ? `${account.code || account.id} ${account.name}` : movement.accountId
    })
    .sort((a, b) => compareCode(a, b))

  const cashLinesAbsent = cashAccountIds.size === 0
  const missingClassButCashLike = dataset.accounts
    .filter((account) => !isCashOrBankAccount(account) && looksLikeCashAccountByName(account) && account.type === 'asset')
    .map((account) => `${account.code || account.id} ${account.name}`)

  const checks = []
  checks.push(
    moneyCheck(
      'CF-RECONCILE',
      computedClosing,
      closingCash,
      TOLERANCE,
      'high',
      'openingCash + netChange must equal the independently summed closing cash balance.',
    ),
  )
  checks.push(
    check('CF-CLASSIFICATION', false, {
      expected: 'cash flows classified into operating/investing/financing',
      actual: { operating: netChange, investing: 0, financing: 0 },
      severity: 'low',
      note:
        'The application stores no cash-flow activity classification. The engine therefore reports the entire movement as operating (the reconciliation identity still holds) and lists every non-cash counterpart account in unclassifiedAccounts.',
    }),
  )
  checks.push(
    aggregateCheck('CF-UNCLASSIFIED-COUNTERPARTS', unclassifiedAccounts, {
      severity: 'low',
      note: 'Non-cash accounts with movement in range. Without activity tags these cannot be split into investing/financing; the list is evidence, not an error.',
      failMessage: 'Unclassified counterpart accounts',
    }),
  )
  checks.push(
    check('CF-CASH-ACCOUNTS', !cashLinesAbsent, {
      expected: 'at least one gl-account with class "cash" or "bank"',
      actual: cashAccountIds.size,
      severity: 'medium',
      note: cashLinesAbsent
        ? 'No cash/bank account found (gl-accounts class field). Cash-flow figures are all zero and cannot be validated.'
        : `${cashAccountIds.size} cash/bank account(s) identified from the account class field.`,
    }),
  )
  checks.push(infoCheck('CF-OPENING-SOURCE', `Opening cash (${openingCash}) sourced from ${openingSource}.`, openingCash))
  checks.push(
    aggregateCheck('CF-CASH-LIKE-WITHOUT-CLASS', missingClassButCashLike, {
      severity: 'low',
      note: 'Asset accounts that look like cash/bank by name but are not tagged with class "cash" or "bank"; they are excluded from the cash flow. Review the chart of accounts.',
      failMessage: 'Cash-like accounts without a cash/bank class',
    }),
  )
  if (rangeLines.length === 0) {
    checks.push(emptyDatasetCheck('CF', 'No posted journal lines in range.'))
  } else {
    checks.push(
      infoCheck(
        'CF-SCOPE',
        `Cash flow covers posted movements${from || to ? ` from ${from ?? '…'} to ${to ?? '…'}` : ' across the whole loaded ledger'}; opening ${openingCash}, net change ${netChange}, closing ${closingCash}.`,
      ),
    )
  }

  return {
    operating: netChange,
    investing: 0,
    financing: 0,
    netChange,
    openingCash,
    closingCash,
    computedClosing,
    classified: false,
    unclassifiedAccounts,
    lines: cashLines,
    checks,
  }
}
