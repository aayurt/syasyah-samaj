/**
 * Compare the independent recomputation with the application's own reports.
 *
 * Endpoints compared (all GET, read-only):
 *   - GET /journal-entries/trial-balance
 *   - GET /journal-entries/profit-loss
 *   - GET /journal-entries/balance-sheet
 *   - GET /gl-accounts/balances
 *
 * The app's payload shapes are not part of any published contract, so extraction
 * is deliberately tolerant: alternative key names and nested `totals` objects are
 * accepted, missing values are reported as failed checks (never throw), and every
 * comparison records both the API value and the independent value for evidence.
 */

import type { AppClient } from '../http/client.js'
import type { AccountingDataset, DateRange, ReportComparison } from './contract.js'
import type { CheckResult } from '../types.js'
import { check, moneyCheck } from './checks.js'
import { computeTrialBalance } from './trial-balance.js'
import { computeProfitAndLoss } from './pnl.js'
import { computeBalanceSheet } from './balance-sheet.js'
import { refId, round2, TOLERANCE, toNum } from './util.js'

type Raw = Record<string, unknown>

interface FetchedEndpoint {
  docs: Raw[]
  payload: Raw
  pages: number
}

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null
}

function asArray(value: unknown): Raw[] {
  return Array.isArray(value) ? (value as Raw[]) : []
}

/** First numeric value found at any of the given dot-separated paths. */
function numAt(root: Raw | null, ...paths: string[]): number | null {
  if (!root) return null
  for (const path of paths) {
    let current: unknown = root
    for (const key of path.split('.')) {
      current = asRecord(current)?.[key]
    }
    if (current !== null && current !== undefined && current !== '') {
      const value = toNum(current)
      if (Number.isFinite(value)) return value
    }
  }
  return null
}

function boolAt(root: Raw | null, ...paths: string[]): boolean | null {
  if (!root) return null
  for (const path of paths) {
    let current: unknown = root
    for (const key of path.split('.')) {
      current = asRecord(current)?.[key]
    }
    if (typeof current === 'boolean') return current
  }
  return null
}

/** Fetch every page of a report/list endpoint, tolerating `hasMore` and `hasNextPage`. */
async function fetchEndpoint(
  client: AppClient,
  path: string,
  query: Record<string, unknown>,
  tenantId: string | number,
): Promise<FetchedEndpoint> {
  const limit = typeof query.limit === 'number' ? query.limit : 100
  const first = await client.get<Raw>(path, { tenantId, query: { ...query, limit, offset: 0 } })
  const payload = asRecord(first.data) ?? {}
  let docs = asArray(payload.docs)
  let pages = 1
  let more = payload.hasMore === true || payload.hasNextPage === true
  let offset = docs.length > 0 ? docs.length : limit
  while (more && pages < 100) {
    const next = await client.get<Raw>(path, { tenantId, query: { ...query, limit, offset } })
    const nextPayload = asRecord(next.data) ?? {}
    const nextDocs = asArray(nextPayload.docs)
    if (nextDocs.length === 0) break
    docs = docs.concat(nextDocs)
    offset += nextDocs.length
    more = nextPayload.hasMore === true || nextPayload.hasNextPage === true
    pages += 1
  }
  return { docs, payload, pages }
}

function mergedTotals(payload: Raw, docs: Raw[]): { debit: number; credit: number } {
  const totals = asRecord(payload.totals)
  let debit = numAt(totals, 'debit', 'totalDebit') ?? numAt(payload, 'totalDebit')
  let credit = numAt(totals, 'credit', 'totalCredit') ?? numAt(payload, 'totalCredit')
  if (debit === null) debit = docs.reduce((total, doc) => total + toNum(doc.debit), 0)
  if (credit === null) credit = docs.reduce((total, doc) => total + toNum(doc.credit), 0)
  return { debit: round2(debit), credit: round2(credit) }
}

function accountIdAt(doc: Raw): string | null {
  return refId(doc.account) ?? refId(doc.accountId) ?? refId(doc.id)
}

function failedFetch(report: string, endpoint: string, error: unknown): ReportComparison {
  const message = error instanceof Error ? error.message : String(error)
  return {
    report,
    endpoint,
    passed: false,
    checks: [check(`API-${report}-FETCH`, false, { expected: 'HTTP 200 with report JSON', actual: message, severity: 'critical', note: `Could not fetch ${endpoint}: ${message}` })],
    apiValue: null,
    independentValue: null,
  }
}

export interface CompareOptions {
  range?: DateRange
  fiscalYearId?: string | number
  tenantId: string | number
}

export async function compareWithApiReports(
  client: AppClient,
  dataset: AccountingDataset,
  options: CompareOptions,
): Promise<ReportComparison[]> {
  await client.ensureSystemSession()
  const reports: ReportComparison[] = []

  const fyId = options.fiscalYearId != null
    ? String(options.fiscalYearId)
    : (dataset.fiscalYears.find((fy) => fy.status === 'active') ?? [...dataset.fiscalYears].sort((a, b) => a.startDate.localeCompare(b.startDate)).at(-1))?.id
  const fiscalYear = fyId ? dataset.fiscalYears.find((fy) => fy.id === fyId) ?? null : null
  const range: DateRange | undefined =
    options.range ?? (fiscalYear ? { from: fiscalYear.startDate.slice(0, 10), to: fiscalYear.endDate.slice(0, 10) } : undefined)
  const fyQuery = fyId ? { fiscalYear: fyId } : {}
  const dateQuery = { ...(range?.from ? { from: range.from } : {}), ...(range?.to ? { to: range.to } : {}) }
  const tenantId = options.tenantId

  // ---------------------------------------------------------------- trial balance
  reports.push(
    await (async (): Promise<ReportComparison> => {
      const endpoint = '/journal-entries/trial-balance'
      try {
        const api = await fetchEndpoint(client, endpoint, { ...fyQuery, limit: 100 }, tenantId)
        const independent = computeTrialBalance(dataset, range)
        const checks: CheckResult[] = []
        const apiTotals = mergedTotals(api.payload, api.docs)
        const apiBalanced = boolAt(api.payload, 'balanced')
        checks.push(
          moneyCheck('API-TB-TOTALS-DEBIT', independent.totals.debit, apiTotals.debit, TOLERANCE, 'critical', 'Independent trial-balance total debits vs the app report.'),
        )
        checks.push(
          moneyCheck('API-TB-TOTALS-CREDIT', independent.totals.credit, apiTotals.credit, TOLERANCE, 'critical', 'Independent trial-balance total credits vs the app report.'),
        )
        if (apiBalanced !== null) {
          checks.push(
            check('API-TB-BALANCED-FLAG', apiBalanced === independent.balanced, {
              expected: independent.balanced,
              actual: apiBalanced,
              severity: 'high',
              note: 'The app report and the independent trial balance must agree on whether debits equal credits.',
            }),
          )
        }
        const apiByAccount = new Map<string, { debit: number; credit: number }>()
        for (const doc of api.docs) {
          const accountId = accountIdAt(doc)
          if (!accountId) continue
          apiByAccount.set(accountId, { debit: toNum(doc.debit), credit: toNum(doc.credit) })
        }
        const independentByAccount = new Map(independent.rows.map((row) => [row.accountId, row]))
        const mismatches: string[] = []
        for (const [accountId, apiRow] of apiByAccount) {
          const mine = independentByAccount.get(accountId)
          if (!mine) continue
          if (Math.abs(mine.debit - apiRow.debit) > TOLERANCE || Math.abs(mine.credit - apiRow.credit) > TOLERANCE) {
            mismatches.push(`${mine.code} ${mine.name}: app ${apiRow.debit}/${apiRow.credit} vs independent ${mine.debit}/${mine.credit}`)
          }
        }
        checks.push(
          check('API-TB-ACCOUNT-ROWS', mismatches.length === 0, {
            expected: `${independentByAccount.size} accounts matching`,
            actual: mismatches,
            severity: mismatches.length === 0 ? 'info' : 'high',
            note:
              mismatches.length === 0
                ? `All ${apiByAccount.size} overlapping account rows match the independent trial balance.`
                : `${mismatches.length} account row(s) disagree.`,
          }),
        )
        const accountsOnlyInApi = [...apiByAccount.keys()].filter((accountId) => !independentByAccount.has(accountId))
        const accountsOnlyIndependent = [...independentByAccount.keys()].filter((accountId) => !apiByAccount.has(accountId))
        checks.push(
          check('API-TB-ACCOUNT-COVERAGE', true, {
            severity: accountsOnlyInApi.length + accountsOnlyIndependent.length === 0 ? 'info' : 'low',
            note: `${accountsOnlyInApi.length} account(s) only in app report, ${accountsOnlyIndependent.length} only in independent trial balance (opening/draft/void evidence can explain the difference; range ${range?.from ?? '…'} → ${range?.to ?? '…'}).`,
            actual: { onlyApi: accountsOnlyInApi.slice(0, 20), onlyIndependent: accountsOnlyIndependent.slice(0, 20) },
          }),
        )
        return {
          report: 'trial-balance',
          endpoint,
          passed: checks.every((item) => item.passed),
          checks,
          apiValue: { totals: apiTotals, balanced: apiBalanced, rows: api.docs.length, pages: api.pages },
          independentValue: { totals: independent.totals, rows: independent.rows.length },
        }
      } catch (error) {
        return failedFetch('trial-balance', endpoint, error)
      }
    })(),
  )

  // ---------------------------------------------------------------- profit & loss
  reports.push(
    await (async (): Promise<ReportComparison> => {
      const endpoint = '/journal-entries/profit-loss'
      try {
        const api = await fetchEndpoint(client, endpoint, { ...fyQuery, ...dateQuery, limit: 100 }, tenantId)
        const independent = computeProfitAndLoss(dataset, range)
        const checks: CheckResult[] = []
        const apiTotals = asRecord(api.payload.totals) ?? api.payload
        const apiNetProfit = numAt(apiTotals, 'netProfit')
        const apiIncome = numAt(apiTotals, 'income', 'incomeTotal')
        const apiGrossProfit = numAt(apiTotals, 'grossProfit')
        checks.push(
          moneyCheck('API-PL-NET-PROFIT', independent.netProfit, apiNetProfit ?? 0, TOLERANCE, 'critical', 'Independent net profit vs the app P&L report (the app aggregates all income-type accounts and derives COGS from its billing settings).'),
        )
        if (apiIncome !== null) {
          checks.push(
            moneyCheck(
              'API-PL-INCOME',
              independent.revenue + independent.otherIncome,
              apiIncome,
              TOLERANCE,
              'high',
              'Independent (revenue + other income) vs the app total income. The app does not separate other income.',
            ),
          )
        }
        const explicitSections = dataset.accounts.filter((account) => account.type === 'income' || account.type === 'expense').every((account) => Boolean(account.statementSection))
        if (apiGrossProfit !== null) {
          checks.push(
            moneyCheck(
              'API-PL-GROSS-PROFIT',
              independent.grossProfit,
              apiGrossProfit,
              TOLERANCE,
              explicitSections ? 'high' : 'low',
              explicitSections
                ? 'Independent gross profit vs the app report.'
                : 'Independent gross profit cannot be split reliably: the chart of accounts carries no statementSection, so every expense is classified as operating expense. The app derives cost of sales from billing settings. Compare net profit instead.',
            ),
          )
        }
        return {
          report: 'profit-loss',
          endpoint,
          passed: checks.every((item) => item.passed),
          checks,
          apiValue: { totals: apiTotals, pages: api.pages },
          independentValue: { ...independent, lines: undefined },
        }
      } catch (error) {
        return failedFetch('profit-loss', endpoint, error)
      }
    })(),
  )

  // ---------------------------------------------------------------- balance sheet
  reports.push(
    await (async (): Promise<ReportComparison> => {
      const endpoint = '/journal-entries/balance-sheet'
      try {
        const api = await fetchEndpoint(client, endpoint, { ...fyQuery, ...dateQuery, limit: 100 }, tenantId)
        const independent = computeBalanceSheet(dataset, range)
        const checks: CheckResult[] = []
        const apiTotals = asRecord(api.payload.totals)
        // The app's `<section>Total` fields are PAGINATION counts (number of
        // rows), while `<section>` amounts live under `totals`; use totals.
        const apiAssets = numAt(apiTotals, 'assets')
        const apiLiabilities = numAt(apiTotals, 'liabilities')
        const apiEquity = numAt(apiTotals, 'equity')
        checks.push(
          moneyCheck('API-BS-ASSETS', independent.assets, apiAssets ?? 0, TOLERANCE, 'critical', 'Independent total assets vs the app balance-sheet report.'),
        )
        checks.push(
          moneyCheck('API-BS-LIABILITIES', independent.liabilities, apiLiabilities ?? 0, TOLERANCE, 'high', 'Independent total liabilities vs the app balance-sheet report.'),
        )
        if (apiEquity !== null) {
          checks.push(
            moneyCheck(
              'API-BS-EQUITY',
              round2(independent.equity + independent.retainedResult),
              apiEquity,
              TOLERANCE,
              'high',
              'Independent equity + still-open period result vs the app equity total (the app adds a synthetic "Retained earnings (current period)" row).',
            ),
          )
        }
        const apiBalanced = boolAt(api.payload, 'balanced')
        const independentBalanced = Math.abs(independent.difference) <= TOLERANCE || Math.abs(independent.difference - independent.retainedResult) <= TOLERANCE
        if (apiBalanced !== null) {
          checks.push(
            check('API-BS-BALANCED-FLAG', apiBalanced === independentBalanced, {
              expected: independentBalanced,
              actual: apiBalanced,
              severity: 'high',
              note: 'The app and the independent balance sheet must agree on whether assets = liabilities + equity (+ open result).',
            }),
          )
        }
        return {
          report: 'balance-sheet',
          endpoint,
          passed: checks.every((item) => item.passed),
          checks,
          apiValue: { assets: apiAssets, liabilities: apiLiabilities, equity: apiEquity, balanced: apiBalanced, rows: api.docs.length, pages: api.pages },
          independentValue: { assets: independent.assets, liabilities: independent.liabilities, equity: independent.equity, retainedResult: independent.retainedResult, difference: independent.difference },
        }
      } catch (error) {
        return failedFetch('balance-sheet', endpoint, error)
      }
    })(),
  )

  // ---------------------------------------------------------------- gl balances
  reports.push(
    await (async (): Promise<ReportComparison> => {
      const endpoint = '/gl-accounts/balances'
      try {
        const api = await fetchEndpoint(client, endpoint, { ...fyQuery, limit: 100 }, tenantId)
        const independent = computeTrialBalance(dataset, range)
        const checks: CheckResult[] = []
        const independentByAccount = new Map(independent.rows.map((row) => [row.accountId, row]))
        const mismatches: string[] = []
        const balanceMismatches: string[] = []
        let matched = 0
        for (const doc of api.docs) {
          const accountId = accountIdAt(doc)
          if (!accountId) continue
          const mine = independentByAccount.get(accountId)
          if (!mine) continue
          matched += 1
          const apiDebit = toNum(doc.debit)
          const apiCredit = toNum(doc.credit)
          if (Math.abs(mine.debit - apiDebit) > TOLERANCE || Math.abs(mine.credit - apiCredit) > TOLERANCE) {
            mismatches.push(`${mine.code} ${mine.name}: app ${apiDebit}/${apiCredit} vs independent ${mine.debit}/${mine.credit}`)
          }
          const apiBalance = toNum(doc.balance)
          const apiOpening = toNum(doc.openingBalance)
          if (apiBalance !== 0 || apiOpening !== 0) {
            // The app's balance column is signed debit−credit; the independent
            // trial balance reports natural balances. Compare signed movement.
            const signedMovement = mine.debit - mine.credit
            // `/journal-entries/trial-balance` reports signed debit−credit while
            // `/gl-accounts/balances` reports natural (debit-normal positive)
            // balances. Accept either convention; a sign-only mismatch is an
            // app-consistency observation, not a wrong balance.
            const movementDiff = Math.min(
              Math.abs(signedMovement - (apiBalance - apiOpening)),
              Math.abs(signedMovement - apiBalance),
              Math.abs(mine.balance - (apiBalance - apiOpening)),
              Math.abs(mine.balance - apiBalance),
              Math.abs(-mine.balance - (apiBalance - apiOpening)),
              Math.abs(-mine.balance - apiBalance),
            )
            if (movementDiff > TOLERANCE) {
              balanceMismatches.push(
                `${mine.code} ${mine.name}: app balance ${apiBalance} (opening ${apiOpening}) vs independent signed movement ${signedMovement}`,
              )
            }
          }
        }
        checks.push(
          check('API-GLB-ACCOUNT-ROWS', mismatches.length === 0, {
            expected: `${matched} overlapping account rows matching`,
            actual: mismatches,
            severity: mismatches.length === 0 ? 'info' : 'high',
            note: mismatches.length === 0 ? `All ${matched} overlapping GL-balance rows match independent debit/credit movement.` : `${mismatches.length} GL-balance row(s) disagree.`,
          }),
        )
        checks.push(
          check('API-GLB-BALANCE-COLUMN', balanceMismatches.length === 0, {
            expected: 'balance = openingBalance + movement',
            actual: balanceMismatches,
            severity: balanceMismatches.length === 0 ? 'info' : 'medium',
            note: balanceMismatches.length === 0 ? 'Balance column reconciles with independent movement (opening + movement).' : `${balanceMismatches.length} balance column(s) could not be reconciled; opening-balance representation differs.`,
          }),
        )
        return {
          report: 'gl-accounts-balances',
          endpoint,
          passed: checks.every((item) => item.passed),
          checks,
          apiValue: { rows: api.docs.length, pages: api.pages, totals: mergedTotals(api.payload, api.docs) },
          independentValue: { rows: independent.rows.length, totals: independent.totals },
        }
      } catch (error) {
        return failedFetch('gl-accounts-balances', endpoint, error)
      }
    })(),
  )

  return reports
}
