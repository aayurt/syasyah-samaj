/**
 * Balance sheet — recomputed cumulatively from posted journal movements.
 *
 * The engine reports BOTH accounting interpretations explicitly instead of
 * assuming one:
 *
 *  1. `assets = liabilities + equity`            — year-end closing entries have
 *     been posted and the period result already sits in an equity account.
 *  2. `assets = liabilities + equity + retainedResult` — no closing entries;
 *     the current period result is still open in the nominal accounts.
 *
 * `difference` is `assets − liabilities − equity` (the retained result is then
 * reported separately as `retainedResult`). Classification of asset/liability/
 * equity comes from the account `type` (the only field that is always present);
 * `statementSection` is used for presentation grouping when available.
 */

import type { AccountingDataset, BalanceSheetResult, DateRange, StatementLine } from './contract.js'
import { accountIndex, movementsByAccount, postedLinesThrough, rangeOf } from './aggregate.js'
import { classifyAccount, isClosingEquityAccount, type BalanceSheetBucket } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck } from './checks.js'
import { compareCode, round2, TOLERANCE } from './util.js'

export function computeBalanceSheet(dataset: AccountingDataset, range?: DateRange): BalanceSheetResult {
  const accounts = accountIndex(dataset)
  const normalised = rangeOf(range)
  const through = normalised.to
  const lines = postedLinesThrough(dataset, through)
  const movements = movementsByAccount(lines)

  let assets = 0
  let liabilities = 0
  let equity = 0
  let retainedResult = 0
  let closingEquityMovement = 0
  const unclassified: string[] = []
  const bucketAmounts = new Map<BalanceSheetBucket, number>()
  const bucketAccounts = new Map<BalanceSheetBucket, string[]>()
  const accountRows: Array<{ code: string; name: string; bucket: BalanceSheetBucket; amount: number; id: string }> = []

  const addToBucket = (bucket: BalanceSheetBucket, accountId: string, amount: number) => {
    bucketAmounts.set(bucket, round2((bucketAmounts.get(bucket) ?? 0) + amount))
    const ids = bucketAccounts.get(bucket) ?? []
    ids.push(accountId)
    bucketAccounts.set(bucket, ids)
  }

  for (const movement of movements.values()) {
    const account = accounts.get(movement.accountId)
    if (!account) {
      if (movement.debit !== 0 || movement.credit !== 0) {
        unclassified.push(`${movement.accountId} (account not in chart of accounts)`)
      }
      continue
    }
    const type = (account.type ?? '').toLowerCase()
    if (type === 'asset') {
      const amount = round2(movement.debit - movement.credit)
      assets += amount
      addToBucket('current_asset', account.id, amount)
      accountRows.push({ code: account.code, name: account.name, bucket: 'current_asset', amount, id: account.id })
      continue
    }
    if (type === 'liability') {
      const amount = round2(movement.credit - movement.debit)
      liabilities += amount
      addToBucket('current_liability', account.id, amount)
      accountRows.push({ code: account.code, name: account.name, bucket: 'current_liability', amount, id: account.id })
      continue
    }
    if (type === 'equity') {
      const amount = round2(movement.credit - movement.debit)
      equity += amount
      if (isClosingEquityAccount(account)) closingEquityMovement += amount
      addToBucket('equity', account.id, amount)
      accountRows.push({ code: account.code, name: account.name, bucket: 'equity', amount, id: account.id })
      continue
    }
    if (type === 'income' || type === 'expense') {
      // Cumulative result still sitting in nominal accounts (no closing entries).
      retainedResult += round2(movement.credit - movement.debit)
      continue
    }
    if (movement.debit !== 0 || movement.credit !== 0) {
      unclassified.push(`${account.code || account.id} ${account.name} (type "${account.type}")`)
    }
  }

  assets = round2(assets)
  liabilities = round2(liabilities)
  equity = round2(equity)
  retainedResult = round2(retainedResult)
  const totalLiabilitiesAndEquity = round2(liabilities + equity + retainedResult)
  const difference = round2(assets - totalLiabilitiesAndEquity)

  const outLines: StatementLine[] = []
  const addBucketLine = (key: string, label: string, bucket: BalanceSheetBucket) => {
    const ids = bucketAccounts.get(bucket) ?? []
    if (ids.length === 0) return
    outLines.push({ key, label, amount: round2(bucketAmounts.get(bucket) ?? 0), accountIds: ids })
  }
  addBucketLine('current_asset', 'Current assets', 'current_asset')
  addBucketLine('non_current_asset', 'Non-current assets', 'non_current_asset')
  addBucketLine('contra_asset', 'Less: contra assets', 'contra_asset')
  outLines.push({ key: 'assets_total', label: 'Total assets', amount: assets })
  addBucketLine('current_liability', 'Current liabilities', 'current_liability')
  addBucketLine('non_current_liability', 'Non-current liabilities', 'non_current_liability')
  outLines.push({ key: 'liabilities_total', label: 'Total liabilities', amount: liabilities })
  addBucketLine('equity', 'Equity', 'equity')
  if (retainedResult !== 0 || Math.abs(difference) > TOLERANCE) {
    outLines.push({
      key: 'retained_result',
      label: 'Current period result (retained result, no closing entries)',
      amount: retainedResult,
    })
  }
  outLines.push({ key: 'liabilities_equity_total', label: 'Total liabilities and equity', amount: totalLiabilitiesAndEquity })

  // Both accounting interpretations are reported explicitly:
  //   1. closing entries posted:        assets − liabilities − equity = 0
  //   2. no closing entries:            assets − liabilities − equity = retainedResult
  const assetsMinusLiabilitiesAndEquity = round2(assets - liabilities - equity)
  const closed = Math.abs(assetsMinusLiabilitiesAndEquity) <= TOLERANCE
  const open = !closed && Math.abs(assetsMinusLiabilitiesAndEquity - retainedResult) <= TOLERANCE
  const checks = []
  checks.push(
    check('BS-ASSETS-EQUATION', closed || open, {
      expected: closed ? 0 : retainedResult,
      actual: assetsMinusLiabilitiesAndEquity,
      difference: round2(assetsMinusLiabilitiesAndEquity - (closed ? 0 : retainedResult)),
      severity: closed || open ? 'high' : 'critical',
      note: closed
        ? 'Interpretation 1 holds: assets − liabilities − equity = 0, so closing entries appear to have been posted.'
        : 'Interpretation 1 does not hold, but the difference equals the still-open period result (interpretation 2).',
    }),
  )
  checks.push(
    check('BS-RETAINED-RESULT-EQUATION', closed || open, {
      expected: retainedResult,
      actual: assetsMinusLiabilitiesAndEquity,
      difference: round2(assetsMinusLiabilitiesAndEquity - retainedResult),
      severity: closed || open ? 'high' : 'critical',
      note: closed && retainedResult === 0
        ? 'No open period result remains in nominal accounts: the result has been closed to equity.'
        : 'When no closing entries are posted, assets − liabilities − equity equals the still-open period result (retainedResult).',
    }),
  )
  checks.push(
    check('BS-INTERPRETATION', closed || open, {
      expected: 'one of the two interpretations reconciles within tolerance',
      actual: { assets, liabilities, equity, retainedResult, difference },
      severity: closed || open ? 'info' : 'critical',
      note: closed
        ? 'Interpretation 1 holds: A = L + E. Closing entries appear to have been posted (or the period result was already capitalised into equity).'
        : open
          ? 'Interpretation 2 holds: A = L + E + retainedResult. P&L accounts are still open; the app’s balance-sheet report adds a synthetic "Retained earnings (current period)" row for exactly this amount.'
          : `Neither interpretation reconciles: A − L − E = ${difference}, retainedResult = ${retainedResult}. The gap is ${round2(difference - retainedResult)}.`,
    }),
  )
  if (closingEquityMovement !== 0) {
    checks.push(
      infoCheck(
        'BS-CLOSING-EQUITY-MOVEMENT',
        'A retained-earnings / accumulated-fund-style equity account carries movement in the loaded period, which is consistent with year-end closing entries being posted into equity.',
        round2(closingEquityMovement),
      ),
    )
  }
  checks.push(
    aggregateCheck('BS-UNCLASSIFIED-ACCOUNTS', unclassified, {
      severity: 'low',
      note: 'Accounts with a balance-sheet movement but no usable asset/liability/equity type are excluded from the equation. Never silently dropped — investigate the chart of accounts.',
      failMessage: 'Unclassified balance-sheet accounts with movement',
    }),
  )
  const fallback = [...movements.values()]
    .map((movement) => accounts.get(movement.accountId))
    .filter((account): account is NonNullable<typeof account> => Boolean(account))
    .map((account) => ({ account, classification: classifyAccount(account) }))
    .filter(({ account, classification }) => classification.statement === 'balance-sheet' && !account.statementSection && !account.financialStatement)
    .map(({ account }) => `${account.code || account.id} ${account.name}`)
  checks.push(
    aggregateCheck('BS-FALLBACK-CLASSIFICATION', fallback, {
      severity: 'low',
      note: 'Balance-sheet side inferred from account type only (no statementSection). Totals are unaffected; presentation grouping may differ from the app.',
      failMessage: 'Accounts classified from fallbacks',
    }),
  )
  if (movements.size === 0) {
    checks.push(emptyDatasetCheck('BS', 'No posted movements were supplied; every balance is zero.'))
  } else {
    checks.push(
      infoCheck(
        'BS-SCOPE',
        `Balance sheet is cumulative${through ? ` through ${through}` : ' to the end of the loaded ledger'}; ${lines.length} posted line(s), ${accountRows.length} balance-sheet account(s) with movement.`,
        { assets, liabilities, equity, retainedResult, difference },
      ),
    )
  }
  accountRows.sort((a, b) => compareCode(a.code, b.code))

  return {
    assets,
    liabilities,
    equity,
    retainedResult,
    totalLiabilitiesAndEquity,
    difference,
    lines: outLines,
    checks,
  }
}
