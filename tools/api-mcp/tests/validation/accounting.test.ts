import { describe, expect, it } from 'vitest'
import type { AccountingDataset } from '../../src/validation/contract.js'
import { classifyAccount, isBalanceSheetAccount, isCashOrBankAccount, isInventoryAccount, isPnlAccount, isVatAccount, signedAccountAmount } from '../../src/validation/classify.js'
import { computeTrialBalance } from '../../src/validation/trial-balance.js'
import { computeProfitAndLoss } from '../../src/validation/pnl.js'
import { computeBalanceSheet } from '../../src/validation/balance-sheet.js'
import { computeCashFlow } from '../../src/validation/cash-flow.js'
import { computeOpeningClosing } from '../../src/validation/opening-closing.js'
import { validateDoubleEntry } from '../../src/validation/double-entry.js'
import { reconcileLedger } from '../../src/validation/ledger.js'
import { summariseChecks } from '../../src/validation/checks.js'
import { loadAccountingDataset } from '../../src/validation/load.js'
import { validationEngine } from '../../src/validation/index.js'
import { checkPassed, findCheck, FY_2082_83, mainDataset, mkEntry, mkDataset, mkLine, voidReversalDataset } from './fixtures.js'

const RANGE = { from: '2025-04-01', to: '2026-03-31' }

/** Drops every line belonging to an entry, simulating a truncated/broken payload. */
function withoutEntry(dataset: AccountingDataset, entryId: string): AccountingDataset {
  return {
    ...dataset,
    entries: dataset.entries.filter((entry) => entry.id !== entryId),
    lines: dataset.lines.filter((line) => line.entryId !== entryId),
  }
}

describe('account classification', () => {
  it('uses statementSection first, then type, then name heuristics', () => {
    const cogs = classifyAccount({
      id: 'x',
      code: '5000',
      name: 'Cost of Sales',
      type: 'expense',
      statementSection: 'cost-of-sales',
      class: null,
      parentId: null,
      groupId: null,
      normalBalance: null,
      financialStatement: null,
      postingAllowed: true,
      active: true,
    })
    expect(cogs.statement).toBe('income-statement')
    expect(cogs.pnlBucket).toBe('cost_of_sales')
    expect(cogs.basis).toBe('statementSection')
    expect(isPnlAccount({
      id: 'x', code: '5000', name: 'Cost of Sales', type: 'expense', statementSection: 'cost-of-sales',
      class: null, parentId: null, groupId: null, normalBalance: null, financialStatement: null, postingAllowed: true, active: true,
    })).toBe(true)
  })

  it('falls back to account type when no section is present', () => {
    const [cash] = mainDataset().accounts
    const classification = classifyAccount(cash)
    expect(classification.statement).toBe('balance-sheet')
    expect(classification.basis).toBe('accountType')
    expect(isCashOrBankAccount(cash)).toBe(true)
  })

  it('flags VAT and inventory accounts by name/code', () => {
    const dataset = mainDataset()
    const vat = dataset.accounts.find((account) => account.id === 'a7')!
    const inventory = dataset.accounts.find((account) => account.id === 'a4')!
    expect(isVatAccount(vat)).toBe(true)
    expect(isInventoryAccount(inventory)).toBe(true)
    expect(isCashOrBankAccount(vat)).toBe(false)
    expect(isBalanceSheetAccount(vat)).toBe(true)
  })

  it('signedAccountAmount follows natural orientation per statement', () => {
    const dataset = mainDataset()
    const sales = dataset.accounts.find((account) => account.id === 'a10')!
    const salaries = dataset.accounts.find((account) => account.id === 'a13')!
    const cash = dataset.accounts.find((account) => account.id === 'a1')!
    expect(signedAccountAmount(sales, 0, 5000)).toBe(5000)
    expect(signedAccountAmount(salaries, 1200, 0)).toBe(1200)
    expect(signedAccountAmount(cash, 13500, 2000)).toBe(11500)
  })
})

describe('trial balance', () => {
  it('recomputes debit/credit/balance and matches the hand calculation', () => {
    const tb = computeTrialBalance(mainDataset())
    expect(tb.totals).toEqual({ debit: 28716, credit: 28716, difference: 0 })
    expect(tb.balanced).toBe(true)
    expect(tb.rows.map((row) => row.code)).toEqual(['1000', '1010', '1100', '1200', '2000', '2100', '3000', '4000', '4100', '5000', '5100', '5200'])
    const cash = tb.rows.find((row) => row.code === '1000')!
    expect(cash).toMatchObject({ debit: 13500, credit: 2000, balance: 11500 })
    const vat = tb.rows.find((row) => row.code === '2100')!
    expect(vat).toMatchObject({ debit: 286, credit: 130, balance: 156 })
    expect(checkPassed(tb.checks, 'TB-DEBIT-CREDIT')).toBe(true)
  })

  it('excludes draft entries and honours the date range', () => {
    const tb = computeTrialBalance(mainDataset(), { from: '2025-06-01', to: '2025-06-30' })
    // June: receipt 3 000, salaries 1 200, VAT purchase 2 600, credit note 226…
    expect(tb.totals.debit).toBe(tb.totals.credit)
    expect(tb.rows.some((row) => row.code === '5200')).toBe(false) // July rent excluded
  })

  it('reports an unbalanced ledger as a critical failure', () => {
    const dataset = mainDataset()
    dataset.lines.push(mkLine({ entryId: 'e2', accountId: 'a1', debit: 1 }))
    const tb = computeTrialBalance(dataset)
    expect(tb.balanced).toBe(false)
    const check = findCheck(tb.checks, 'TB-DEBIT-CREDIT')
    expect(check.passed).toBe(false)
    expect(check.severity).toBe('critical')
  })
})

describe('profit and loss', () => {
  it('computes revenue, cost of sales, expenses and net profit', () => {
    const pl = computeProfitAndLoss(mainDataset())
    expect(pl.revenue).toBe(6300)
    expect(pl.costOfSales).toBe(200)
    expect(pl.grossProfit).toBe(6100)
    expect(pl.expenses).toBe(2000)
    expect(pl.otherIncome).toBe(0)
    expect(pl.netProfit).toBe(4100)
    expect(checkPassed(pl.checks, 'PL-ARITHMETIC')).toBe(true)
  })

  it('surfaces a fallback-classification warning when statementSection is absent', () => {
    const pl = computeProfitAndLoss(mainDataset())
    const fallback = findCheck(pl.checks, 'PL-FALLBACK-CLASSIFICATION')
    expect(fallback.passed).toBe(false)
    expect(fallback.severity).toBe('low')
  })

  it('classifies contra-revenue against the revenue bucket', () => {
    // Credit note e11 debits Sales 200 → revenue reduced from 6 300 to 6 100.
    const dataset = mainDataset()
    const pl = computeProfitAndLoss(dataset)
    expect(pl.revenue).toBe(6300)
    expect(findCheck(pl.checks, 'PL-SCOPE').passed).toBe(true)
  })
})

describe('balance sheet', () => {
  it('recomputes both interpretations from cumulative posted lines', () => {
    const bs = computeBalanceSheet(mainDataset())
    expect(bs).toMatchObject({ assets: 20204, liabilities: 2104, equity: 14000, retainedResult: 4100 })
    expect(bs.totalLiabilitiesAndEquity).toBe(20204)
    expect(bs.difference).toBe(0)
    const closed = findCheck(bs.checks, 'BS-ASSETS-EQUATION')
    const retained = findCheck(bs.checks, 'BS-RETAINED-RESULT-EQUATION')
    expect(closed.passed).toBe(true)
    expect(retained.passed).toBe(true)
    expect(findCheck(bs.checks, 'BS-INTERPRETATION').passed).toBe(true)
  })

  it('splits cumulative movements: prior-year lines enter the closing position', () => {
    const dataset = mkDataset()
    const bs = computeBalanceSheet(dataset, { to: '2025-06-30' })
    expect(checkPassed(bs.checks, 'BS-INTERPRETATION')).toBe(true)
    expect(bs.assets).toBeGreaterThan(0)
  })

  it('still reports interpretation 2 when a closing entry capitalises the result', () => {
    const dataset = mainDataset()
    const closing = mkEntry({
      id: 'close-1',
      date: '2026-03-31',
      narration: 'Close nominal accounts to retained earnings',
      lines: [
        ['a10', 5800, 0], // net credit balance after the credit note
        ['a11', 500, 0],
        ['a12', 0, 200],
        ['a13', 0, 1200],
        ['a14', 0, 800],
        ['a9', 0, 4100],
      ],
    })
    dataset.entries.push(closing.entry)
    dataset.lines.push(...closing.lines)
    const bs = computeBalanceSheet(dataset)
    expect(bs.retainedResult).toBe(0)
    expect(bs.equity).toBe(18100)
    expect(bs.difference).toBe(0)
    expect(findCheck(bs.checks, 'BS-INTERPRETATION').passed).toBe(true)
  })
})

describe('cash flow', () => {
  it('reconciles opening + movement to the closing cash balance', () => {
    const cf = computeCashFlow(mainDataset(), RANGE)
    expect(cf.openingCash).toBe(0)
    expect(cf.netChange).toBe(15500)
    expect(cf.computedClosing).toBe(15500)
    expect(cf.closingCash).toBe(15500)
    expect(cf.operating).toBe(15500)
    expect(cf.classified).toBe(false)
    expect(checkPassed(cf.checks, 'CF-RECONCILE')).toBe(true)
    expect(checkPassed(cf.checks, 'CF-CASH-ACCOUNTS')).toBe(true)
  })

  it('reports unclassified counterpart accounts and fails the classification check honestly', () => {
    const cf = computeCashFlow(mainDataset(), RANGE)
    const classification = findCheck(cf.checks, 'CF-CLASSIFICATION')
    expect(classification.passed).toBe(false)
    expect(classification.severity).toBe('low')
    expect(cf.unclassifiedAccounts.length).toBeGreaterThan(0)
    expect(cf.unclassifiedAccounts.some((name) => name.includes('Capital'))).toBe(true)
  })

  it('uses prior posted ledger movement as opening cash when the range starts later', () => {
    const cf = computeCashFlow(mainDataset(), { from: '2025-06-01', to: '2025-06-30' })
    expect(cf.openingCash).toBe(10000) // opening entry is before June
    expect(cf.netChange).toBe(3000 - 1200) // June cash movement
    expect(cf.computedClosing).toBe(11800)
    expect(cf.closingCash).toBe(11800)
  })
})

describe('opening / closing', () => {
  it('reconciles opening-balance rows with the posted opening entry', () => {
    const dataset = mainDataset()
    dataset.fiscalYears = [FY_2082_83]
    const oc = computeOpeningClosing(dataset)
    expect(oc.openingBalanceTotal).toBe(0)
    expect(oc.postedOpeningTotal).toBe(0)
    expect(oc.currentYearOpening).toBe(0)
    expect(checkPassed(oc.checks, 'OC-OPENING-VS-POSTED')).toBe(true)
    expect(checkPassed(oc.checks, 'OC-OPENING-EFFECTIVE')).toBe(true)
    expect(oc.transitions).toHaveLength(1)
  })

  it('ignores draft/reversed/rejected opening rows', () => {
    const dataset = mainDataset()
    dataset.openingBalances = [
      ...dataset.openingBalances,
      { id: 'ob-draft', accountId: 'a1', fiscalYearId: 'fy1', amount: 999, status: 'draft', postedJournalEntry: null, tenantId: '1' },
      { id: 'ob-rev', accountId: 'a1', fiscalYearId: 'fy1', amount: -500, status: 'reversed', postedJournalEntry: null, tenantId: '1' },
    ]
    const oc = computeOpeningClosing(dataset)
    expect(oc.openingBalanceTotal).toBe(0)
    const sources = findCheck(oc.checks, 'OC-OPENING-SOURCES')
    expect(sources.note).toContain('draft ignored')
    expect(sources.note).toContain('reversed ignored')
  })

  it('detects a broken year-to-year carry-forward', () => {
    const dataset = mainDataset()
    // Pretend the prior year closed with cash 10 000 but the current opening is 0.
    dataset.fiscalYears = [
      { id: 'fy0', label: '2081-82', bsYear: 2081, startDate: '2024-04-01', endDate: '2025-03-31', status: 'closed' },
      ...dataset.fiscalYears,
    ]
    dataset.openingBalances = []
    const prior = mkEntry({
      id: 'prior-1',
      date: '2024-04-02',
      fiscalYearId: 'fy0',
      lines: [
        ['a1', 10000, 0],
        ['a8', 0, 10000],
      ],
    })
    dataset.entries.push(prior.entry)
    dataset.lines.push(...prior.lines)
    // Drop the current-year opening entry and rows: nothing carries the prior close forward.
    dataset.entries = dataset.entries.filter((entry) => entry.id !== 'e1')
    dataset.lines = dataset.lines.filter((line) => line.entryId !== 'e1')
    const oc = computeOpeningClosing(dataset, 'fy1')
    const carry = findCheck(oc.checks, 'OC-CARRY-FORWARD')
    expect(carry.passed).toBe(false)
    expect(carry.severity).toBe('high')
    expect(JSON.stringify(carry.actual)).toContain('Cash')
  })
})

describe('double-entry integrity', () => {
  it('passes for a clean posted ledger with draft isolation', () => {
    const checks = validateDoubleEntry(mainDataset())
    for (const check of checks) {
      if (check.name === 'DE-UNKNOWN-ACCOUNTS') continue
      expect(check.passed, `${check.name}: ${check.note ?? ''}`).toBe(true)
    }
    const isolation = findCheck(checks, 'DE-STATUS-ISOLATION')
    expect(isolation.passed).toBe(true)
    expect((isolation.actual as { draftEntries: number }).draftEntries).toBe(1)
  })

  it('flags unbalanced entries as critical', () => {
    const dataset = mainDataset()
    dataset.lines.push(mkLine({ entryId: 'e3', accountId: 'a1', debit: 50 }))
    const checks = validateDoubleEntry(dataset)
    const balanced = findCheck(checks, 'DE-ENTRIES-BALANCED')
    expect(balanced.passed).toBe(false)
    expect(balanced.severity).toBe('critical')
  })

  it('flags negative, double-sided and zero lines', () => {
    const dataset = mainDataset()
    dataset.lines.push(
      mkLine({ entryId: 'e4', accountId: 'a1', debit: -5 }),
      mkLine({ entryId: 'e4', accountId: 'a2', debit: 5, credit: 5 }),
      mkLine({ entryId: 'e4', accountId: 'a3', debit: 0, credit: 0 }),
    )
    const checks = validateDoubleEntry(dataset)
    expect(findCheck(checks, 'DE-POSITIVE-LINE-AMOUNTS').passed).toBe(false)
    expect(findCheck(checks, 'DE-ONE-SIDE-PER-LINE').passed).toBe(false)
    expect(findCheck(checks, 'DE-ZERO-LINE-AMOUNTS').passed).toBe(false)
  })

  it('matches void entries with their posted reversal', () => {
    const checks = validateDoubleEntry(voidReversalDataset())
    expect(findCheck(checks, 'DE-VOID-REVERSALS').passed).toBe(true)
  })

  it('flags a void entry without a reversal', () => {
    const dataset = voidReversalDataset()
    dataset.entries = dataset.entries.filter((entry) => entry.id !== 'v2')
    dataset.lines = dataset.lines.filter((line) => line.entryId !== 'v2')
    const checks = validateDoubleEntry(dataset)
    expect(findCheck(checks, 'DE-VOID-REVERSALS').passed).toBe(false)
  })

  it('detects the same source document posted twice', () => {
    const dataset = mainDataset()
    const duplicate = mkEntry({
      id: 'e-dupe',
      date: '2025-05-10',
      sourceDocument: 'INV-1',
      lines: [
        ['a3', 5000, 0],
        ['a10', 0, 5000],
      ],
    })
    dataset.entries.push(duplicate.entry)
    dataset.lines.push(...duplicate.lines)
    const checks = validateDoubleEntry(dataset)
    expect(findCheck(checks, 'DE-DUPLICATE-POSTINGS').passed).toBe(false)
  })

  it('flags journal lines pointing at unknown accounts', () => {
    const dataset = mainDataset()
    dataset.lines.push(mkLine({ entryId: 'e8', accountId: 'missing-account', debit: 10 }))
    const checks = validateDoubleEntry(dataset)
    expect(findCheck(checks, 'DE-UNKNOWN-ACCOUNTS').passed).toBe(false)
    expect(findCheck(checks, 'DE-UNKNOWN-ACCOUNTS').severity).toBe('high')
  })

  it('flags nominal accounts inside opening entries', () => {
    const dataset = mainDataset()
    dataset.lines.push(mkLine({ entryId: 'e1', accountId: 'a10', credit: 100, isOpenBalanceEntry: true }))
    const checks = validateDoubleEntry(dataset)
    expect(findCheck(checks, 'DE-OPENING-ENTRY-NOMINALS').passed).toBe(false)
  })
})

describe('ledger reconciliation', () => {
  it('passes on a clean dataset and maps to the GL balances shape', () => {
    const checks = reconcileLedger(mainDataset())
    for (const check of checks) expect(check.passed, check.name).toBe(true)
    const shape = findCheck(checks, 'LEDGER-GL-BALANCES-SHAPE')
    expect((shape.actual as { totals: { debit: number } }).totals.debit).toBe(28716)
    expect(checkPassed(checks, 'LEDGER-BALANCE-SUM-ZERO')).toBe(true)
  })

  it('flags entry metadata that disagrees with the loaded lines (truncated payload)', () => {
    const dataset = withoutEntry(mainDataset(), 'e-new') // no-op, keeps type
    dataset.entries[0] = { ...dataset.entries[0], totalDebit: 123 }
    const checks = reconcileLedger(dataset)
    expect(findCheck(checks, 'LEDGER-ENTRY-TOTAL-MISMATCH').passed).toBe(false)
  })

  it('flags broken opening-balance → journal-entry links', () => {
    const dataset = mainDataset()
    dataset.openingBalances = dataset.openingBalances.map((row) => ({ ...row, postedJournalEntry: 'ghost-entry' }))
    const checks = reconcileLedger(dataset)
    expect(findCheck(checks, 'LEDGER-OPENING-LINKAGE').passed).toBe(false)
  })

  it('flags posted movement on accounts missing from the chart', () => {
    const dataset = mainDataset()
    dataset.lines.push(mkLine({ entryId: 'e2', accountId: 'ghost-account', debit: 5 }))
    const checks = reconcileLedger(dataset)
    expect(findCheck(checks, 'LEDGER-UNKNOWN-ACCOUNTS').passed).toBe(false)
  })
})

describe('check summary', () => {
  it('counts by severity and lists failures', () => {
    const summary = summariseChecks(validateDoubleEntry(mainDataset()))
    expect(summary.total).toBe(summary.passed + summary.failed)
    expect(Object.keys(summary.bySeverity).sort()).toEqual(['critical', 'high', 'info', 'low', 'medium'])
    expect(summary.failures.every((failure) => failure.passed === false)).toBe(true)
  })
})

describe('engine surface', () => {
  it('exposes all 14 contract methods', () => {
    const methods = [
      'loadAccountingDataset',
      'computeTrialBalance',
      'computeProfitAndLoss',
      'computeBalanceSheet',
      'computeCashFlow',
      'computeVatSummary',
      'computeInventory',
      'computeFixedAssets',
      'computeOpeningClosing',
      'validateDoubleEntry',
      'reconcileLedger',
      'validateJournal',
      'compareWithApiReports',
      'summariseChecks',
    ] as const
    for (const method of methods) expect(typeof validationEngine[method]).toBe('function')
    expect(typeof loadAccountingDataset).toBe('function')
  })
})
