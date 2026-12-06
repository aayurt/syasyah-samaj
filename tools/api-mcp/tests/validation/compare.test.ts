import { describe, expect, it } from 'vitest'
import type { ApiResult, AppClient, RequestOptions } from '../../src/http/client.js'
import { compareWithApiReports } from '../../src/validation/compare.js'
import { mainDataset } from './fixtures.js'

type Handler = (options: RequestOptions) => ApiResult<unknown>

const ok = (data: unknown): ApiResult<unknown> => ({ status: 200, data, headers: new Headers() })

class FakeClient {
  calls: Array<{ path: string; options: RequestOptions }> = []
  sessionCalls = 0
  private handlers = new Map<string, Handler>()

  constructor(handlers: Record<string, Handler> = {}) {
    for (const [path, handler] of Object.entries(handlers)) this.handlers.set(path, handler)
  }

  async ensureSystemSession(): Promise<void> {
    this.sessionCalls += 1
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    this.calls.push({ path, options })
    const handler = this.handlers.get(path)
    if (!handler) return ok({ docs: [] }) as ApiResult<T>
    return handler(options) as ApiResult<T>
  }
}

const TB_PAYLOAD = {
  docs: [
    { account: { id: 'a1' }, debit: 13500, credit: 2000 },
    { account: { id: 'a10' }, debit: 200, credit: 6000 },
  ],
  totals: { debit: 28716, credit: 28716 },
  balanced: true,
}

const PL_PAYLOAD = {
  income: [],
  totals: { income: 6300, grossProfit: 6100, netProfit: 4100 },
}

const BS_PAYLOAD = {
  assets: [],
  assetsTotal: 20204,
  liabilitiesTotal: 2104,
  equityTotal: 18100,
  totals: { assets: 20204, liabilities: 2104, equity: 18100, liabilitiesEquity: 20204 },
  balanced: true,
  integrityWarnings: [],
}

const GLB_PAYLOAD = {
  docs: [
    { account: { id: 'a1' }, debit: 13500, credit: 2000, openingBalance: 0, balance: 11500 },
    { account: { id: 'a10' }, debit: 200, credit: 6000, openingBalance: 0, balance: -5800 },
  ],
  total: 2,
  hasMore: false,
}

function handlerFor(payload: unknown): Handler {
  return () => ok(payload)
}

function client(overrides: Record<string, Handler> = {}): FakeClient {
  return new FakeClient({
    '/journal-entries/trial-balance': handlerFor(TB_PAYLOAD),
    '/journal-entries/profit-loss': handlerFor(PL_PAYLOAD),
    '/journal-entries/balance-sheet': handlerFor(BS_PAYLOAD),
    '/gl-accounts/balances': handlerFor(GLB_PAYLOAD),
    ...overrides,
  })
}

const OPTIONS = { tenantId: '1', fiscalYearId: 'fy1' }

function report(reports: Array<{ report: string }>, name: string) {
  return reports.find((item) => item.report === name)!
}

describe('comparison with app reports', () => {
  it('agrees with all four app reports on a matching dataset', async () => {
    const fake = client()
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)

    expect(fake.sessionCalls).toBe(1)
    expect(reports.map((item) => item.report)).toEqual(['trial-balance', 'profit-loss', 'balance-sheet', 'gl-accounts-balances'])
    for (const comparison of reports) {
      expect(comparison.passed, `${comparison.report}: ${JSON.stringify(comparison.checks.filter((check) => !check.passed))}`).toBe(true)
    }

    const tb = report(reports, 'trial-balance')
    expect(tb.checks.map((check) => check.name)).toContain('API-TB-TOTALS-DEBIT')
    expect(tb.apiValue).toMatchObject({ balanced: true })
    expect(report(reports, 'profit-loss').checks.map((check) => check.name)).toContain('API-PL-NET-PROFIT')
    expect(report(reports, 'balance-sheet').checks.map((check) => check.name)).toContain('API-BS-ASSETS')
    expect(report(reports, 'gl-accounts-balances').passed).toBe(true)
  })

  it('requests the fiscal year and date range and tenant from options', async () => {
    const fake = client()
    await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)
    const tbCall = fake.calls.find((call) => call.path === '/journal-entries/trial-balance')!
    expect(tbCall.options.tenantId).toBe('1')
    expect(tbCall.options.query).toMatchObject({ fiscalYear: 'fy1', limit: 100, offset: 0 })
    const plCall = fake.calls.find((call) => call.path === '/journal-entries/profit-loss')!
    expect(plCall.options.query).toMatchObject({ from: '2025-04-01', to: '2026-03-31' })
  })

  it('reports mismatched trial-balance totals as a critical failure', async () => {
    const fake = client({
      '/journal-entries/trial-balance': handlerFor({ ...TB_PAYLOAD, totals: { debit: 28000, credit: 28000 } }),
    })
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)
    const tb = report(reports, 'trial-balance')
    expect(tb.passed).toBe(false)
    const debit = tb.checks.find((check) => check.name === 'API-TB-TOTALS-DEBIT')!
    expect(debit.passed).toBe(false)
    expect(debit.severity).toBe('critical')
  })

  it('flags per-account row mismatches in the trial balance', async () => {
    const drifted = {
      ...TB_PAYLOAD,
      docs: [{ account: { id: 'a1' }, debit: 13000, credit: 2000 }],
    }
    const reports = await compareWithApiReports(
      client({ '/journal-entries/trial-balance': handlerFor(drifted) }) as unknown as AppClient,
      mainDataset(),
      OPTIONS,
    )
    const rowCheck = report(reports, 'trial-balance').checks.find((check) => check.name === 'API-TB-ACCOUNT-ROWS')!
    expect(rowCheck.passed).toBe(false)
    expect(JSON.stringify(rowCheck.actual)).toContain('1000 Cash')
  })

  it('reports a balance-sheet assets mismatch', async () => {
    const fake = client({
      '/journal-entries/balance-sheet': handlerFor({ ...BS_PAYLOAD, assetsTotal: 999, totals: { ...BS_PAYLOAD.totals, assets: 999 } }),
    })
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)
    const bs = report(reports, 'balance-sheet')
    expect(bs.passed).toBe(false)
    expect(bs.checks.find((check) => check.name === 'API-BS-ASSETS')!.passed).toBe(false)
  })

  it('turns a failed report request into an explicit fetch check', async () => {
    const reports = await compareWithApiReports(
      client({
        '/journal-entries/profit-loss': () => {
          throw new Error('502 Bad Gateway')
        },
      }) as unknown as AppClient,
      mainDataset(),
      OPTIONS,
    )
    const pnl = report(reports, 'profit-loss')
    expect(pnl.passed).toBe(false)
    expect(pnl.checks[0].name).toBe('API-profit-loss-FETCH')
    expect(pnl.checks[0].severity).toBe('critical')
    expect(pnl.checks[0].actual).toContain('502')
    // Other reports still evaluate.
    expect(report(reports, 'trial-balance').passed).toBe(true)
  })

  it('follows hasMore pagination on the report endpoint', async () => {
    let call = 0
    const paged: Handler = (options) => {
      call += 1
      if (Number(options.query?.offset ?? 0) === 0) {
        return ok({ docs: [TB_PAYLOAD.docs[0]], totals: TB_PAYLOAD.totals, balanced: true, hasMore: true })
      }
      return ok({ docs: [TB_PAYLOAD.docs[1]], totals: TB_PAYLOAD.totals, balanced: true, hasMore: false })
    }
    const reports = await compareWithApiReports(
      client({ '/journal-entries/trial-balance': paged }) as unknown as AppClient,
      mainDataset(),
      OPTIONS,
    )
    expect(call).toBe(2)
    const tb = report(reports, 'trial-balance')
    expect((tb.apiValue as { rows: number }).rows).toBe(2)
    expect(tb.passed).toBe(true)
  })

  it('reconciles the GL balances balance column with opening + movement', async () => {
    const fake = client({
      '/gl-accounts/balances': handlerFor({
        docs: [{ account: { id: 'a1' }, debit: 13500, credit: 2000, openingBalance: 2000, balance: 13500 }],
        hasMore: false,
      }),
    })
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)
    const glb = report(reports, 'gl-accounts-balances')
    expect(glb.passed).toBe(true)
    expect(glb.checks.find((check) => check.name === 'API-GLB-BALANCE-COLUMN')!.passed).toBe(true)
  })

  it('flags a GL balance that cannot be reconciled to movement plus opening', async () => {
    const fake = client({
      '/gl-accounts/balances': handlerFor({
        docs: [{ account: { id: 'a1' }, debit: 13500, credit: 2000, openingBalance: 0, balance: 777 }],
        hasMore: false,
      }),
    })
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), OPTIONS)
    const glb = report(reports, 'gl-accounts-balances')
    expect(glb.passed).toBe(false)
    expect(glb.checks.find((check) => check.name === 'API-GLB-BALANCE-COLUMN')!.passed).toBe(false)
  })

  it('derives the fiscal year from the dataset when none is supplied', async () => {
    const fake = client()
    const reports = await compareWithApiReports(fake as unknown as AppClient, mainDataset(), { tenantId: '1' })
    expect(reports).toHaveLength(4)
    const tbCall = fake.calls.find((call) => call.path === '/journal-entries/trial-balance')!
    expect(tbCall.options.query?.fiscalYear).toBe('fy1')
  })
})
