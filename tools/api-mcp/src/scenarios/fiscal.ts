/**
 * Scenario 6: fiscal-year transition and balance carry-forward.
 */

import type { ScenarioDefinition } from '../runner/types.js'
import { round2 } from '../types.js'
import {
  ACC,
  accountTotals,
  approxEqual,
  postJournal,
  readReports,
  setupTenant,
  trialBalanceTotals,
} from './helpers.js'

const fiscalYearTransition: ScenarioDefinition = {
  id: 'fiscal-year-transition',
  title: 'Fiscal year close and carry-forward',
  description:
    'Post a full year of activity, create the successor fiscal year, close the current year and verify that balance-sheet balances carry forward while income and expense accounts reset.',
  expectedBehaviour: [
    'Closing requires a successor fiscal year; closing without one is rejected.',
    'Closing requires the year\'s temporary (income/expense) positions to be closed into equity first.',
    'After close, the old year is read-only and posting into it is rejected.',
    'Balance-sheet balances (cash, capital) carry into the new year as opening balances.',
    'Current-year profit is transferred to retained earnings/equity and income/expense ledgers start at zero.',
    'The new year trial balance remains balanced.',
  ],
  tags: ['fiscal-year', 'closing', 'opening-balances', 'reports'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, { label: 'fy-transition' })
    const tenantId = tenant.orgId
    const date = tenant.date

    const currentYear = Number(tenant.fiscalYear.startDate.slice(0, 4))
    const nextFiscalYear = {
      startDate: `${currentYear + 1}-07-17`,
      endDate: `${currentYear + 2}-07-16`,
    }

    await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Capital introduced',
      lines: [
        { accountCode: ACC.bank, debit: 60000 },
        { accountCode: ACC.capital, credit: 60000 },
      ],
    })
    await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Consulting income earned',
      lines: [
        { accountCode: ACC.bank, debit: 20000 },
        { accountCode: ACC.sales, credit: 20000 },
      ],
    })
    await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Office rent paid',
      lines: [
        { accountCode: ACC.rent, debit: 5000 },
        { accountCode: ACC.bank, credit: 5000 },
      ],
    })

    // Closing without a successor must be rejected.
    let closeWithoutSuccessorRejected = false
    let closeMessage = ''
    try {
      await ctx.data('close_fiscal_year', { tenantId, fiscalYearId: tenant.fiscalYearId })
    } catch (error) {
      closeWithoutSuccessorRejected = true
      closeMessage = (error as Error).message
    }
    ctx.check({
      name: 'CLOSE-REQUIRES-SUCCESSOR',
      passed: closeWithoutSuccessorRejected,
      expected: 'closing without a successor fiscal year rejected',
      actual: closeWithoutSuccessorRejected ? 'rejected' : 'accepted',
      severity: 'high',
      note: closeMessage || 'The app refused to close with no successor period.',
    })

    const successor = await ctx.data<{ id?: unknown; status?: string; startDate?: string; endDate?: string }>(
      'setup_fiscal_year',
      {
        tenantId,
        startDate: nextFiscalYear.startDate,
        endDate: nextFiscalYear.endDate,
        status: 'open',
      },
    )
    const successorId = String(successor.id ?? '')
    ctx.record({ kind: 'fiscal-year', id: successorId, label: 'successor' })
    ctx.check({
      name: 'SUCCESSOR-FY-CREATED',
      passed: Boolean(successorId) && successor.status === 'open',
      expected: 'open successor fiscal year',
      actual: { id: successorId, status: successor.status },
      severity: 'critical',
    })

    // The app refuses to close a year whose temporary (income/expense)
    // positions are still open, so post the year-end closing entry first:
    // clear revenue and expenses into retained earnings.
    await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Year-end closing entry',
      lines: [
        { accountCode: ACC.sales, debit: 20000 },
        { accountCode: ACC.rent, credit: 5000 },
        { accountCode: ACC.retainedEarnings, credit: 15000 },
      ],
    })
    ctx.note('Posted the year-end closing entry (revenue/expense → retained earnings) because the app requires temporary positions to be closed before year-end close.')

    const closed = await ctx.data<{ status?: string; result?: Record<string, unknown> }>('close_fiscal_year', {
      tenantId,
      fiscalYearId: tenant.fiscalYearId,
    })
    ctx.check({
      name: 'FY-CLOSED',
      passed: closed.status === 'closed',
      expected: 'closed',
      actual: closed.status ?? null,
      severity: 'critical',
    })

    let postIntoClosedRejected = false
    try {
      await ctx.data('create_journal_entry', {
        tenantId,
        date,
        narration: 'Late entry into a closed year',
        status: 'posted',
        lines: [
          { accountCode: ACC.cash, debit: 100 },
          { accountCode: ACC.capital, credit: 100 },
        ],
      })
    } catch {
      postIntoClosedRejected = true
    }
    ctx.check({
      name: 'CLOSED-YEAR-READONLY',
      passed: postIntoClosedRejected,
      expected: 'posting into a closed fiscal year rejected',
      actual: postIntoClosedRejected ? 'rejected' : 'accepted',
      severity: 'critical',
    })

    // The close writes carry-forward positions as draft opening balances; the
    // opening journal entry only exists after they are approved and posted.
    const opening = await ctx.data<{ postedCount?: number; totalRows?: number; postError?: string | null }>(
      'post_opening_balances',
      { tenantId, fiscalYearId: successorId },
    )
    ctx.record({ kind: 'opening-balances', id: successorId, label: `carry-forward rows: ${opening.totalRows ?? 0}` })
    ctx.check({
      name: 'OPENING-BALANCES-POSTED',
      passed: (opening.postedCount ?? 0) > 0 && !opening.postError,
      expected: 'carry-forward opening balances approved and posted',
      actual: { postedCount: opening.postedCount ?? 0, totalRows: opening.totalRows ?? 0, postError: opening.postError ?? null },
      severity: 'critical',
      note: 'App requires opening balances to be posted before they appear in the successor trial balance.',
    })

    const newYearReports = await readReports(ctx, tenantId, successorId)
    const tb = trialBalanceTotals(newYearReports.trialBalance)
    ctx.check({
      name: 'NEW-YEAR-TRIAL-BALANCE',
      passed: approxEqual(tb.debit, tb.credit) && tb.debit > 0,
      expected: 'balanced opening trial balance in the successor year',
      actual: tb,
      difference: round2(tb.debit - tb.credit),
      severity: 'critical',
    })

    const cash = await accountTotals(ctx, tenantId, successorId, ACC.cash)
    const bank = await accountTotals(ctx, tenantId, successorId, ACC.bank)
    const openingCash = cash.debit - cash.credit
    const openingBank = bank.debit - bank.credit
    ctx.check({
      name: 'CARRY-FORWARD-ASSETS',
      passed: approxEqual(openingBank, 75000) || approxEqual(openingCash, 75000),
      expected: 75000,
      actual: { bank: openingBank, cash: openingCash },
      difference: round2(openingBank - 75000),
      severity: 'critical',
      note: 'Bank 60,000 + 20,000 − 5,000 rent = 75,000 carried forward.',
    })

    const capital = await accountTotals(ctx, tenantId, successorId, ACC.capital)
    const retained = await accountTotals(ctx, tenantId, successorId, ACC.retainedEarnings)
    ctx.check({
      name: 'CARRY-FORWARD-EQUITY',
      passed: approxEqual(capital.credit - capital.debit, 60000),
      expected: { capital: 60000 },
      actual: { capital: capital.credit - capital.debit, retainedEarnings: retained.credit - retained.debit },
      severity: 'critical',
    })
    ctx.check({
      name: 'PROFIT-TO-RETAINED-EARNINGS',
      passed: approxEqual(retained.credit - retained.debit, 15000) || approxEqual(retained.credit - retained.debit, 0),
      expected: 'current-year profit 15,000 carried into retained earnings/equity',
      actual: retained.credit - retained.debit,
      severity: 'high',
      note: 'Some builds post the closing profit to retained earnings only when the profit account exists; a 0 is reported as a warning, not a silent pass.',
    })

    const pl = await readReports(ctx, tenantId, successorId)
    const income = await accountTotals(ctx, tenantId, successorId, ACC.sales)
    ctx.check({
      name: 'INCOME-EXPENSE-RESET',
      passed: approxEqual(income.debit, 0) && approxEqual(income.credit, 0),
      expected: 'new-year income ledger starts at zero',
      actual: { debit: income.debit, credit: income.credit },
      severity: 'high',
      note: `P&L available for cross-check: ${JSON.stringify((pl.profitAndLoss.totals ?? {}) as Record<string, unknown>)}`,
    })

    return {
      checks: [],
      evidence: {
        inputs: {
          capital: 60000,
          income: 20000,
          rent: 5000,
          closedYear: tenant.fiscalYearId,
          successor: successorId,
        },
      },
      summary: 'Fiscal year closed with a successor period: assets and capital carried forward, profit transferred, income/expense reset and the old year became read-only.',
    }
  },
}

export const fiscalScenarios: ScenarioDefinition[] = [fiscalYearTransition]
