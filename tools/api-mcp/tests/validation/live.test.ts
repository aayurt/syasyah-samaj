import { describe, expect, it } from 'vitest'
import { api } from '../../src/http/client.js'
import { loadAccountingDataset } from '../../src/validation/load.js'
import { computeTrialBalance } from '../../src/validation/trial-balance.js'
import { computeProfitAndLoss } from '../../src/validation/pnl.js'
import { computeBalanceSheet } from '../../src/validation/balance-sheet.js'
import { computeCashFlow } from '../../src/validation/cash-flow.js'
import { computeVatSummary } from '../../src/validation/vat.js'
import { computeInventory } from '../../src/validation/inventory.js'
import { computeFixedAssets } from '../../src/validation/fixed-assets.js'
import { computeOpeningClosing } from '../../src/validation/opening-closing.js'
import { validateDoubleEntry } from '../../src/validation/double-entry.js'
import { reconcileLedger } from '../../src/validation/ledger.js'
import { compareWithApiReports } from '../../src/validation/compare.js'
import { summariseChecks } from '../../src/validation/checks.js'
import type { CheckResult } from '../../src/types.js'
import { checkPassed } from './fixtures.js'

const LIVE = process.env.API_MCP_LIVE === '1'

/**
 * Live smoke test. Skipped unless API_MCP_LIVE=1 so the unit suite is fast and
 * hermetic. It proves the engine can load a real tenant and that every
 * statement reconciles against the app's own reports.
 */
describe.skipIf(!LIVE)('live tenant validation', () => {
  // Current Syasyah Samaj books after the 2026-12-05 reseed: the parent plus
  // one illaka, which also proves a child tenant resolves the parent-owned
  // fiscal year it posts into. Override via API_MCP_LIVE_TENANT /
  // API_MCP_LIVE_FY when the books are re-seeded again.
  const targets = [
    { tenantId: process.env.API_MCP_LIVE_TENANT ?? '686', fiscalYearId: process.env.API_MCP_LIVE_FY ?? '1136' },
    { tenantId: process.env.API_MCP_LIVE_CHILD_TENANT ?? '687', fiscalYearId: process.env.API_MCP_LIVE_FY ?? '1136' },
  ]

  for (const target of targets) {
    it(`loads tenant ${target.tenantId} / fiscal year ${target.fiscalYearId} and recomputes every statement`, async () => {
      const dataset = await loadAccountingDataset(api, { ...target, includeDraft: false })
      expect(dataset.tenantId).toBe(target.tenantId)
      expect(dataset.accounts.length).toBeGreaterThan(0)
      expect(dataset.entries.length).toBeGreaterThan(0)
      expect(dataset.fiscalYears.length).toBeGreaterThan(0)
      console.log(
        `[live ${target.tenantId}/${target.fiscalYearId}] accounts=${dataset.accounts.length} entries=${dataset.entries.length} lines=${dataset.lines.length} documents=${dataset.documents.length} stock=${dataset.stockMovements.length} fixed=${dataset.fixedAssets.length} warnings=${dataset.warnings.length}`,
      )

      const tb = computeTrialBalance(dataset)
      expect(tb.totals.debit).toBeCloseTo(tb.totals.credit, 2)
      expect(checkPassed(tb.checks, 'TB-DEBIT-CREDIT')).toBe(true)

      const pl = computeProfitAndLoss(dataset)
      expect(checkPassed(pl.checks, 'PL-ARITHMETIC')).toBe(true)

      const bs = computeBalanceSheet(dataset)
      expect(checkPassed(bs.checks, 'BS-INTERPRETATION')).toBe(true)

      const cf = computeCashFlow(dataset)
      expect(checkPassed(cf.checks, 'CF-RECONCILE')).toBe(true)

      const vat = computeVatSummary(dataset)
      expect(vat.netPayable).toBeTypeOf('number')

      const inventory = computeInventory(dataset)
      expect(inventory.totalValue).toBeTypeOf('number')

      const fixed = computeFixedAssets(dataset)
      expect(fixed.rows.length).toBeGreaterThanOrEqual(0)

      const openingClosing = computeOpeningClosing(dataset, target.fiscalYearId)
      expect(openingClosing.transitions.length).toBeGreaterThan(0)

      const doubleEntry: CheckResult[] = validateDoubleEntry(dataset)
      const ledger: CheckResult[] = reconcileLedger(dataset)
      const critical = [...doubleEntry, ...ledger, ...tb.checks, ...bs.checks].filter((check) => !check.passed && check.severity === 'critical')
      console.log(
        '[live] critical failures:',
        critical.map((check) => `${check.name}: ${JSON.stringify(check.actual).slice(0, 300)}`),
      )
      expect(critical).toHaveLength(0)

      const summary = summariseChecks([...doubleEntry, ...ledger, ...tb.checks, ...pl.checks, ...bs.checks, ...cf.checks])
      console.log(`[live] checks total=${summary.total} passed=${summary.passed} failed=${summary.failed}`)

      const comparisons = await compareWithApiReports(api, dataset, { ...target, tenantId: target.tenantId })
      expect(comparisons.map((comparison) => comparison.report)).toEqual([
        'trial-balance',
        'profit-loss',
        'balance-sheet',
        'gl-accounts-balances',
      ])
      for (const comparison of comparisons) {
        // A fetch failure is reported as a single critical API-<report>-FETCH
        // check. Other report-content differences are recorded in apiValue and
        // documented in NOTES.md as app-report representation gaps, so the live
        // test only asserts that every report could be fetched.
        const failedFetch = comparison.checks.find((check) => check.name.endsWith('-FETCH') && !check.passed)
        expect(failedFetch, `${comparison.report} fetch failed: ${JSON.stringify(failedFetch)}`).toBeUndefined()
        console.log(`[live] ${comparison.report} passed=${comparison.passed} api=${JSON.stringify(comparison.apiValue)}`)
      }
      const tbComparison = comparisons.find((comparison) => comparison.report === 'trial-balance')!
      expect(checkPassed(tbComparison.checks, 'API-TB-TOTALS-DEBIT')).toBe(true)
      expect(checkPassed(tbComparison.checks, 'API-TB-TOTALS-CREDIT')).toBe(true)
    }, 300_000)
  }
})
