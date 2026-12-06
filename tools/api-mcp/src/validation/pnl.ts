/**
 * Profit & Loss — recomputed from posted journal movements.
 *
 * Classification is explicit (see classify.ts) and never calls the app's report
 * grouping. Accounts that cannot be classified, and accounts classified only
 * through a fallback, are surfaced as checks instead of being dropped silently.
 */

import type { AccountingDataset, DateRange, ProfitAndLossResult, StatementLine } from './contract.js'
import { accountIndex, movementsByAccount, postedLines, rangeOf } from './aggregate.js'
import { classifyAccount, type AccountClassification, type PnlBucket } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck } from './checks.js'
import { round2 } from './util.js'

export function computeProfitAndLoss(dataset: AccountingDataset, range?: DateRange): ProfitAndLossResult {
  const accounts = accountIndex(dataset)
  const lines = postedLines(dataset, range)
  const movements = movementsByAccount(lines)
  const normalised = rangeOf(range)

  const bucketTotals: Record<PnlBucket, number> = {
    revenue: 0,
    contra_revenue: 0,
    cost_of_sales: 0,
    contra_cost_of_sales: 0,
    operating_expense: 0,
    other_income: 0,
    other_expense: 0,
  }
  const bucketAccounts: Record<PnlBucket, string[]> = {
    revenue: [],
    contra_revenue: [],
    cost_of_sales: [],
    contra_cost_of_sales: [],
    operating_expense: [],
    other_income: [],
    other_expense: [],
  }
  const unclassified: string[] = []
  const fallbackClassified: string[] = []
  const heuristicCogs: string[] = []

  for (const movement of movements.values()) {
    const account = accounts.get(movement.accountId)
    if (!account) {
      // A posted line against an account missing from the chart is a data defect
      // the journal validator reports; the P&L cannot classify it, so surface it.
      if (movement.debit !== 0 || movement.credit !== 0) {
        unclassified.push(`${movement.accountId} (account not in chart of accounts)`)
      }
      continue
    }
    const classification = classifyAccount(account)
    if (classification.statement !== 'income-statement' || !classification.pnlBucket) {
      if (classification.statement === 'unknown') {
        unclassified.push(`${account.code || account.id} ${account.name}`)
      }
      continue
    }
    const amount = signedAmountForBucket(movement, classification)
    bucketTotals[classification.pnlBucket] = round2(bucketTotals[classification.pnlBucket] + amount)
    bucketAccounts[classification.pnlBucket].push(account.id)
    if (classification.basis === 'accountType' || classification.basis === 'financialStatement') {
      fallbackClassified.push(`${account.code || account.id} ${account.name}`)
    }
    if (classification.basis === 'nameHeuristic') heuristicCogs.push(`${account.code || account.id} ${account.name}`)
  }

  const revenueTotal = round2(bucketTotals.revenue + bucketTotals.contra_revenue)
  const costOfSales = round2(bucketTotals.cost_of_sales + bucketTotals.contra_cost_of_sales)
  const grossProfit = round2(revenueTotal - costOfSales)
  const expenses = bucketTotals.operating_expense
  const otherIncome = bucketTotals.other_income
  const otherExpense = bucketTotals.other_expense
  const netProfit = round2(grossProfit - expenses + otherIncome - otherExpense)

  const outLines: StatementLine[] = []
  const addLine = (key: string, label: string, bucket: PnlBucket) => {
    const amount = round2(bucketTotals[bucket])
    if (amount === 0 && bucketAccounts[bucket].length === 0) return
    outLines.push({ key, label, amount, accountIds: bucketAccounts[bucket] })
  }
  addLine('revenue', 'Revenue', 'revenue')
  addLine('contra_revenue', 'Less: contra revenue (returns/discounts)', 'contra_revenue')
  addLine('cost_of_sales', 'Cost of sales', 'cost_of_sales')
  addLine('contra_cost_of_sales', 'Less: contra cost of sales', 'contra_cost_of_sales')
  outLines.push({ key: 'gross_profit', label: 'Gross profit', amount: grossProfit })
  addLine('operating_expense', 'Operating expenses', 'operating_expense')
  addLine('other_income', 'Other income', 'other_income')
  addLine('other_expense', 'Other expenses', 'other_expense')
  outLines.push({ key: 'net_profit', label: 'Net profit', amount: netProfit })

  const checks = []
  const arithmetic = round2(revenueTotal - costOfSales - expenses + otherIncome - otherExpense)
  checks.push(
    check('PL-ARITHMETIC', Math.abs(arithmetic - netProfit) <= 0.01, {
      expected: netProfit,
      actual: arithmetic,
      difference: round2(arithmetic - netProfit),
      severity: 'info',
      note: 'netProfit = (revenue − costOfSales) − expenses + otherIncome − otherExpense.',
    }),
  )
  checks.push(
    aggregateCheck('PL-UNCLASSIFIED-ACCOUNTS', unclassified, {
      severity: 'low',
      note: 'These accounts have posted movement but no usable statement classification from statementSection/financialStatement/type; they are excluded from the P&L and the retained-result equation. Never silently dropped — investigate the chart of accounts.',
      failMessage: 'Unclassified P&L accounts with movement',
    }),
  )
  checks.push(
    aggregateCheck('PL-FALLBACK-CLASSIFICATION', fallbackClassified, {
      severity: 'low',
      note: 'P&L classified by account type only because statementSection/financialStatement are missing. The income/expense split is reliable; the cost-of-sales split is NOT (statementSection absent).',
      failMessage: 'Accounts classified from fallbacks',
    }),
  )
  checks.push(
    aggregateCheck('PL-HEURISTIC-COGS', heuristicCogs, {
      severity: 'low',
      note: 'Cost of sales was inferred from account names because statementSection is missing. Review this classification against the app’s cogsAccount/billing-settings mapping.',
      failMessage: 'Accounts classified as cost of sales by name heuristic',
    }),
  )
  if (movements.size === 0) {
    checks.push(emptyDatasetCheck('PL', 'No posted income-statement movement in range.'))
  } else {
    checks.push(
      infoCheck(
        'PL-SCOPE',
        `P&L covers posted movements${normalised.from || normalised.to ? ` from ${normalised.from ?? '…'} to ${normalised.to ?? '…'}` : ' across the whole loaded ledger'}; revenue ${revenueTotal}, cost of sales ${costOfSales}, expenses ${expenses}, other income ${otherIncome}, other expense ${otherExpense}.`,
      ),
    )
  }
  if (otherIncome !== 0) {
    checks.push(
      infoCheck(
        'PL-OTHER-INCOME-PRESENTATION',
        'Other income is presented separately from revenue. Compare with the app, which aggregates every income-type account into one "income" total.',
        otherIncome,
      ),
    )
  }

  return {
    revenue: revenueTotal,
    costOfSales,
    grossProfit,
    expenses,
    otherIncome,
    netProfit,
    lines: outLines,
    checks,
  }
}

function signedAmountForBucket(
  movement: { debit: number; credit: number },
  classification: AccountClassification,
): number {
  const revenueLike =
    classification.pnlBucket === 'revenue' ||
    classification.pnlBucket === 'contra_revenue' ||
    classification.pnlBucket === 'other_income'
  return round2(revenueLike ? movement.credit - movement.debit : movement.debit - movement.credit)
}
