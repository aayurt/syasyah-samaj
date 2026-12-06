/**
 * Independent accounting validation tools.
 *
 * These tools never trust the application's report endpoints. They load raw
 * ledger/journal data, recompute statements from first principles through the
 * independent engine, then compare the two and report every discrepancy.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { ok, round2, type CheckResult, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { validationEngine } from '../validation/index.js'
import type { AccountingDataset, DateRange } from '../validation/contract.js'
import { ensureSystemSession, requireId } from './shared.js'

type SeverityName = CheckResult['severity']

function approx(a: number, b: number, tolerance = 0.01): boolean {
  return Math.abs(a - b) <= tolerance
}

function naturalBalance(dataset: AccountingDataset): Map<string, number> {
  const accountType = new Map(dataset.accounts.map((account) => [account.id, account.type]))
  const balances = new Map<string, number>()
  for (const line of dataset.lines) {
    if (line.entryStatus !== 'posted') continue
    const type = accountType.get(line.accountId) ?? 'asset'
    const debitNormal = type === 'asset' || type === 'expense'
    const delta = debitNormal ? line.debit - line.credit : line.credit - line.debit
    balances.set(line.accountId, (balances.get(line.accountId) ?? 0) + delta)
  }
  return balances
}

function balanceByCode(dataset: AccountingDataset, code: string): number | null {
  const account = dataset.accounts.find((entry) => entry.code === code)
  if (!account) return null
  const balances = naturalBalance(dataset)
  return round2(balances.get(account.id) ?? 0)
}

function expectationChecks(
  dataset: AccountingDataset,
  statement: {
    revenue: number
    expenses: number
    netProfit: number
    assets: number
    liabilities: number
    equity: number
    retainedResult: number
    totalLiabilitiesAndEquity: number
    trialDebit: number
    trialCredit: number
  },
  expectations: Record<string, number>,
): CheckResult[] {
  const checks: CheckResult[] = []
  const tolerance = expectations.tolerance ?? 0.02

  const push = (name: string, expected: number, actual: number | null, severity: SeverityName = 'high') => {
    checks.push({
      name: `EXPECT-${name}`,
      passed: actual !== null && approx(expected, actual, tolerance),
      expected,
      actual,
      difference: actual === null ? null : round2(actual - expected),
      severity,
      note: 'Expected value is computed by the scenario from the raw inputs it created.',
    })
  }

  if (expectations.revenue !== undefined) push('REVENUE', expectations.revenue, round2(statement.revenue))
  if (expectations.expenses !== undefined) push('EXPENSES', expectations.expenses, round2(statement.expenses))
  if (expectations.netIncome !== undefined) push('NET-INCOME', expectations.netIncome, round2(statement.netProfit))
  if (expectations.totalAssets !== undefined) push('TOTAL-ASSETS', expectations.totalAssets, round2(statement.assets))
  if (expectations.totalLiabilities !== undefined) {
    push('TOTAL-LIABILITIES', expectations.totalLiabilities, round2(statement.liabilities), 'critical')
  }
  if (expectations.totalEquity !== undefined) {
    const combined = round2(statement.equity + statement.retainedResult)
    const matches =
      approx(expectations.totalEquity, statement.equity, tolerance) ||
      approx(expectations.totalEquity, combined, tolerance)
    checks.push({
      name: 'EXPECT-TOTAL-EQUITY',
      passed: matches,
      expected: expectations.totalEquity,
      actual: { equity: statement.equity, retainedResult: statement.retainedResult },
      difference: round2(combined - expectations.totalEquity),
      severity: 'critical',
      note: 'Compared against equity including any retained/current-year result, as the app may present both.',
    })
  }
  if (expectations.trialBalanceDebit !== undefined) {
    push('TB-DEBIT', expectations.trialBalanceDebit, round2(statement.trialDebit), 'critical')
  }
  if (expectations.trialBalanceCredit !== undefined) {
    push('TB-CREDIT', expectations.trialBalanceCredit, round2(statement.trialCredit), 'critical')
  }
  for (const [key, code] of Object.entries({
    cash: '1001',
    bank: '1101',
    receivable: '1201',
    inventory: '1301',
    payable: '2001',
    vatPayable: '2101',
    capital: '3001',
    cogs: '5001',
    sales: '4001',
  }) as Array<[string, string]>) {
    const expected = expectations[key]
    if (expected === undefined) continue
    push(key.toUpperCase(), expected, balanceByCode(dataset, code))
  }

  return checks
}

export function registerValidationTools(server: ToolRegister): void {
  server(
    {
      name: 'validate_accounting',
      title: 'Independently validate accounting',
      description:
        'Recompute the full accounting statements from raw posted journal data (double-entry, trial balance, P&L, balance sheet, cash flow, VAT, inventory, fixed assets, opening/closing balances), compare them with the app report endpoints and check scenario-computed expectations. This is the tool to use instead of trusting a report response.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        expectations: z
          .record(z.string(), z.number())
          .optional()
          .describe(
            'Expected amounts computed from raw inputs: revenue, expenses, netIncome, totalAssets, totalLiabilities, totalEquity, cash, bank, receivable, payable, vatPayable, inventory, trialBalanceDebit, trialBalanceCredit, tolerance.',
          ),
        includeInventory: z.boolean().optional(),
        includeFixedAssets: z.boolean().optional(),
        includeDatabase: z.boolean().optional().describe('Also run read-only database integrity checks'),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYearId = args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined
      const range: DateRange = { from: args.from, to: args.to }

      const dataset = await validationEngine.loadAccountingDataset(api, {
        tenantId,
        fiscalYearId,
        from: range.from,
        to: range.to,
        sessionLabel: args.sessionLabel,
      })

      const trialBalance = validationEngine.computeTrialBalance(dataset, range)
      const profitAndLoss = validationEngine.computeProfitAndLoss(dataset, range)
      const balanceSheet = validationEngine.computeBalanceSheet(dataset, range)
      const cashFlow = validationEngine.computeCashFlow(dataset, range)
      const vat = validationEngine.computeVatSummary(dataset, range)
      const inventory = validationEngine.computeInventory(dataset, range)
      const fixedAssets = validationEngine.computeFixedAssets(dataset, range)
      const openingClosing = validationEngine.computeOpeningClosing(dataset, fiscalYearId)

      const checks: CheckResult[] = [
        ...validationEngine.validateDoubleEntry(dataset),
        ...validationEngine.reconcileLedger(dataset),
        ...trialBalance.checks,
        ...profitAndLoss.checks,
        ...balanceSheet.checks,
        ...cashFlow.checks,
        ...vat.checks,
        ...(args.includeInventory === false ? [] : inventory.checks),
        ...(args.includeFixedAssets === false ? [] : fixedAssets.checks),
        ...openingClosing.checks,
      ]

      let comparisons: Awaited<ReturnType<typeof validationEngine.compareWithApiReports>> = []
      try {
        comparisons = await validationEngine.compareWithApiReports(api, dataset, { fiscalYearId, tenantId })
        for (const comparison of comparisons) checks.push(...comparison.checks)
      } catch (error) {
        checks.push({
          name: 'REPORT-COMPARISON-SKIPPED',
          passed: false,
          expected: 'independent vs API report comparison',
          actual: `failed to compare: ${(error as Error).message}`,
          severity: 'high',
        })
      }

      const expectations = args.expectations ?? {}
      if (Object.keys(expectations).length > 0) {
        checks.push(
          ...expectationChecks(
            dataset,
            {
              revenue: profitAndLoss.revenue,
              expenses: profitAndLoss.expenses,
              netProfit: profitAndLoss.netProfit,
              assets: balanceSheet.assets,
              liabilities: balanceSheet.liabilities,
              equity: balanceSheet.equity,
              retainedResult: balanceSheet.retainedResult,
              totalLiabilitiesAndEquity: balanceSheet.totalLiabilitiesAndEquity,
              trialDebit: trialBalance.totals.debit,
              trialCredit: trialBalance.totals.credit,
            },
            expectations,
          ),
        )
      }

      let database: Record<string, unknown> | undefined
      if (args.includeDatabase) {
        const { dbInspector } = await import('../db/index.js')
        database = (await dbInspector.inspectIntegrity({ tenantId })) as unknown as Record<string, unknown>
      }

      const summary = validationEngine.summariseChecks(checks)
      return ok(
        'validate_accounting',
        {
          tenantId,
          fiscalYearId: fiscalYearId ?? null,
          dataset: {
            entries: dataset.entries.length,
            lines: dataset.lines.length,
            accounts: dataset.accounts.length,
            documents: dataset.documents.length,
            fetchedAt: dataset.fetchedAt,
            warnings: dataset.warnings,
          },
          trialBalance,
          profitAndLoss,
          balanceSheet,
          cashFlow,
          vat,
          inventory: args.includeInventory === false ? null : inventory,
          fixedAssets: args.includeFixedAssets === false ? null : fixedAssets,
          openingClosing,
          comparisons: comparisons.map((comparison) => ({
            report: comparison.report,
            endpoint: comparison.endpoint,
            passed: comparison.passed,
            checks: comparison.checks,
            apiValue: comparison.apiValue,
            independentValue: comparison.independentValue,
          })),
          checks,
          summary,
          ...(database ? { database } : {}),
        },
        { checks },
      )
    },
  )

  server(
    {
      name: 'validate_journal_entry',
      title: 'Validate one journal entry',
      description: 'Independently validate a single journal entry (balance, account restrictions, period and tenant scope).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        journalEntryId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const journalEntryId = requireId(args.journalEntryId, 'journalEntryId')
      const dataset = await validationEngine.loadAccountingDataset(api, { tenantId })
      const entry = dataset.entries.find((candidate) => candidate.id === journalEntryId)
      if (!entry) {
        return ok('validate_journal_entry', {
          tenantId,
          journalEntryId,
          found: false,
          checks: [
            {
              name: 'ENTRY-EXISTS',
              passed: false,
              expected: 'entry present in the posted dataset',
              actual: 'not found',
              severity: 'high',
            },
          ],
        })
      }
      const checks = validationEngine.validateJournal(entry, dataset)
      return ok(
        'validate_journal_entry',
        { tenantId, journalEntryId, found: true, entry, checks },
        { checks },
      )
    },
  )
}
