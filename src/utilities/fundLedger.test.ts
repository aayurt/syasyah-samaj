import type { Payload } from 'payload'

import {
  fundBalances,
  fundBalancesByIds,
  fundLedgerRows,
  reconcileFund,
  type FundBalance,
} from './fundLedger'
import { sumPostedByAccount } from './journalSums'

jest.mock('./journalSums', () => ({
  sumPostedByAccount: jest.fn(),
}))

const mockedSums = sumPostedByAccount as jest.MockedFunction<typeof sumPostedByAccount>

/**
 * The fund balance is derived, never stored: these tests pin the derivation so
 * a future "speed optimisation" cannot turn the fund register into a mutable
 * aggregate that drifts from the immutable event stream.
 */

type Row = {
  id: number
  fund: number
  type: string
  direction: 'in' | 'out'
  amount: number | string
  date: string
  tenant?: number
  document?: number | null
  journalEntry?: number | null
  narration?: string | null
  source?: string | null
}

const fakePayload = (rowsByPage: Row[][], accounts: Record<number, any> = {}) => {
  let page = 0
  return {
    find: jest.fn(async () => {
      const docs = rowsByPage[page] ?? []
      page += 1
      return { docs }
    }),
    findByID: jest.fn(async ({ id }: { id: number }) => accounts[Number(id)] ?? { id }),
  } as unknown as Payload & { find: jest.Mock; findByID: jest.Mock }
}

const row = (partial: Partial<Row>): Row => ({
  id: 1,
  fund: 5,
  type: 'contribution',
  direction: 'in',
  amount: 1000,
  date: '2026-01-01',
  ...partial,
})

describe('fundBalances', () => {
  it('derives contributed / utilised / released / adjustments and the balance', async () => {
    const payload = fakePayload([
      [
        row({ id: 1, type: 'contribution', direction: 'in', amount: 10000 }),
        row({ id: 2, type: 'utilisation', direction: 'out', amount: 2500.5 }),
        row({ id: 3, type: 'release', direction: 'out', amount: 500 }),
        row({ id: 4, type: 'adjustment', direction: 'in', amount: 75.25 }),
        row({ id: 5, type: 'adjustment', direction: 'out', amount: 25.25 }),
      ],
    ])
    const balance: FundBalance = await fundBalances(payload, 5)
    expect(balance).toMatchObject({
      fundId: 5,
      contributed: 10000,
      utilised: 2500.5,
      released: 500,
      adjustmentsIn: 75.25,
      adjustmentsOut: 25.25,
      balance: 7049.5,
    })
  })

  it('nets a reversal against the original movement', async () => {
    const payload = fakePayload([
      [
        row({ id: 1, type: 'contribution', direction: 'in', amount: 4000 }),
        row({ id: 2, type: 'reversal', direction: 'out', amount: 4000 }),
      ],
    ])
    const balance = await fundBalances(payload, 5)
    expect(balance.balance).toBe(0)
    expect(balance.contributed).toBe(4000)
  })

  it('keeps two-decimal precision across many events', async () => {
    const payload = fakePayload([
      [0.1, 0.2, 0.3].map((amount, i) =>
        row({ id: i + 1, type: 'contribution', direction: 'in', amount }),
      ),
    ])
    const balance = await fundBalances(payload, 5)
    expect(balance.balance).toBe(0.6)
  })

  it('treats a missing/empty event stream as a zero balance', async () => {
    const payload = fakePayload([[]])
    const balance = await fundBalances(payload, 9)
    expect(balance).toMatchObject({ fundId: 9, balance: 0, contributed: 0, utilised: 0 })
  })

  it('passes the fiscal-year and date filters to the query', async () => {
    const payload = fakePayload([[]])
    await fundBalances(payload, 5, { from: '2026-01-01', to: '2026-06-30', fiscalYear: 3 })
    const where = (payload.find as jest.Mock).mock.calls[0][0].where
    expect(where.fiscalYear).toEqual({ equals: 3 })
    expect(where.date).toEqual({ greater_than_equal: '2026-01-01', less_than_equal: '2026-06-30' })
  })
})

describe('fundBalancesByIds', () => {
  it('groups events per fund and zero-fills funds with no activity', async () => {
    const payload = {
      find: jest.fn(async () => ({
        docs: [
          row({ id: 1, fund: 5, type: 'contribution', direction: 'in', amount: 1000 }),
          row({ id: 2, fund: 5, type: 'utilisation', direction: 'out', amount: 400 }),
          row({ id: 3, fund: 6, type: 'contribution', direction: 'in', amount: 250 }),
        ],
      })),
    } as unknown as Payload
    const balances = await fundBalancesByIds(payload, [5, 6, 7])
    expect(balances.get(5)?.balance).toBe(600)
    expect(balances.get(6)?.balance).toBe(250)
    expect(balances.get(7)?.balance).toBe(0)
  })

  it('does not query at all for an empty selection', async () => {
    const payload = { find: jest.fn() } as unknown as Payload
    const balances = await fundBalancesByIds(payload, [])
    expect(balances.size).toBe(0)
    expect((payload as any).find).not.toHaveBeenCalled()
  })
})

describe('fundLedgerRows', () => {
  it('returns a running balance with signed amounts in date order', async () => {
    const payload = fakePayload([
      [
        row({ id: 1, type: 'contribution', direction: 'in', amount: 1000, date: '2026-01-01' }),
        row({ id: 2, type: 'utilisation', direction: 'out', amount: 300, date: '2026-02-01' }),
        row({ id: 3, type: 'contribution', direction: 'in', amount: 50.5, date: '2026-03-01' }),
      ],
    ])
    const ledger = await fundLedgerRows(payload, 5)
    expect(ledger.rows.map((r) => r.signedAmount)).toEqual([1000, -300, 50.5])
    expect(ledger.totals.balance).toBe(750.5)
    expect(ledger.fundId).toBe(5)
  })
})

describe('reconcileFund', () => {
  const fund = {
    id: 5,
    code: 'EDU',
    name: 'Education Fund',
    incomeAccount: 100,
    utilizationAccount: 101,
    releaseAccount: 102,
  }

  it('reports no difference when the GL agrees with the event stream', async () => {
    mockedSums.mockResolvedValue(
      new Map<number, any>([
        [100, { debit: 0, credit: 5000 }],
        [101, { debit: 2000, credit: 0 }],
        [102, { debit: 0, credit: 0 }],
      ]) as any,
    )
    const payload = fakePayload([
      [
        row({ id: 1, type: 'contribution', direction: 'in', amount: 5000 }),
        row({ id: 2, type: 'utilisation', direction: 'out', amount: 2000 }),
      ],
    ], { 100: { type: 'income' }, 101: { type: 'expense' }, 102: { type: 'liability' } })

    const result = await reconcileFund(payload, fund)
    expect(result.glBalance).toBe(3000)
    expect(result.ledgerBalance).toBe(3000)
    expect(result.difference).toBe(0)
    expect(result.accounts.map((a) => a.role)).toEqual(['income', 'utilisation', 'release'])
  })

  it('flags a drift when GL has postings without fund events', async () => {
    mockedSums.mockResolvedValue(
      new Map<number, any>([[100, { debit: 0, credit: 5000 }]]) as any,
    )
    const payload = fakePayload([
      [row({ id: 1, type: 'contribution', direction: 'in', amount: 4000 })],
    ], { 100: { type: 'income' } })

    const result = await reconcileFund(payload, fund)
    expect(result.glBalance).toBe(5000)
    expect(result.ledgerBalance).toBe(4000)
    expect(result.difference).toBe(-1000)
  })
})
