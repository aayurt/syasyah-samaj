import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  buildTransferImportPrompt,
  findTransferDuplicates,
  normalizeTransferAmount,
  normalizeTransferDate,
  parseTransferImportText,
  parseTransferRecords,
  postTransfers,
  resolveTransferRows,
  validateTransferDraft,
  type AccountRef,
  type TenantRef,
  type TransferDraft,
} from '../transfersImport'
import { adToBsString } from '../nepaliDate'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ api: apiMock }))

const TENANTS: TenantRef[] = [
  { id: 9, name: 'Illaka 7', code: 'SYAS-07', type: 'illaka' },
  { id: 10, name: 'Illaka 8', code: 'SYAS-08', type: 'illaka' },
]

const ACCOUNTS: Record<string, AccountRef[]> = {
  '9': [
    { id: 101, code: '1101', name: 'Bank Account', active: true },
    { id: 103, code: '1999', name: 'Inter-Illaka Clearing', active: true },
  ],
  '10': [
    { id: 201, code: '1101', name: 'Bank Account', active: true },
  ],
}

const ctx = { tenants: TENANTS, accountsByTenant: ACCOUNTS }

function draft(overrides: Partial<TransferDraft> = {}): TransferDraft {
  return {
    key: 'row-1',
    date: '2026-11-30',
    fromTenant: '9',
    toTenant: '10',
    amount: '1000',
    fromAccount: '101',
    toAccount: '201',
    narration: 'Monthly support',
    sourceRow: 1,
    ...overrides,
  }
}

beforeEach(() => {
  apiMock.mockReset()
})

describe('normalizeTransferDate', () => {
  it('accepts AD dates in ISO and slash form', () => {
    expect(normalizeTransferDate('2026-11-30', 'AD')).toBe('2026-11-30')
    expect(normalizeTransferDate('2026/11/3', 'AD')).toBe('2026-11-03')
    expect(normalizeTransferDate('2026-02-30', 'AD')).toBe('')
  })

  it('reads bare dates as BS when the calendar is BS', () => {
    const ad = '2026-11-30'
    const bs = adToBsString(ad)
    expect(normalizeTransferDate(bs, 'BS')).toBe(ad)
    expect(normalizeTransferDate('2026-11-30', 'BS')).not.toBe('2026-11-30')
  })

  it('rejects junk', () => {
    expect(normalizeTransferDate('', 'AD')).toBe('')
    expect(normalizeTransferDate('tomorrow', 'AD')).toBe('')
  })
})

describe('normalizeTransferAmount', () => {
  it('strips currency and grouping separators', () => {
    expect(normalizeTransferAmount('Rs 12,500.50')).toBe(12500.5)
    expect(normalizeTransferAmount('NPR 1,00,000')).toBe(100000)
    expect(normalizeTransferAmount('')).toBeNull()
    expect(normalizeTransferAmount('abc')).toBeNull()
  })
})

describe('parseTransferImportText', () => {
  it('parses the AI JSON contract', () => {
    const parsed = parseTransferImportText(
      JSON.stringify({
        transfers: [
          {
            date: '2026-11-30',
            fromIllaka: 'SYAS-07',
            toIllaka: 'Illaka 8',
            amount: 2500,
            narration: 'Support',
          },
        ],
      }),
      { calendarType: 'AD' },
    )
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]).toMatchObject({
      date: '2026-11-30',
      fromTenant: 'SYAS-07',
      toTenant: 'Illaka 8',
      amount: '2500',
      narration: 'Support',
    })
    expect(parsed.issues).toHaveLength(0)
  })

  it('parses a CSV export with human headers', () => {
    const csv = [
      'Ref,Date,From illaka,To illaka,From account,To account,Amount,Narration,Status',
      'TXF-1,2026-11-30,SYAS-07,SYAS-08,1101,1101,"1,000.00",Support,Posted',
    ].join('\n')
    const parsed = parseTransferImportText(csv, { calendarType: 'AD' })
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0].fromTenant).toBe('SYAS-07')
    expect(parsed.rows[0].amount).toBe('1000')
    expect(parsed.rows[0].fromAccount).toBe('1101')
  })

  it('reports bad dates and amounts as row issues', () => {
    const parsed = parseTransferRecords(
      [
        { date: 'not-a-date', 'from illaka': 'SYAS-07', 'to illaka': 'SYAS-08', amount: '0' },
      ],
      { calendarType: 'AD' },
    )
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'date', severity: 'error' }),
        expect.objectContaining({ field: 'amount', severity: 'error' }),
      ]),
    )
  })

  it('rejects invalid JSON and empty data', () => {
    expect(parseTransferImportText('{oops', { calendarType: 'AD' }).rows).toHaveLength(0)
    expect(parseTransferImportText('', { calendarType: 'AD' }).rows).toHaveLength(0)
  })
})

describe('resolveTransferRows', () => {
  it('resolves illakas and accounts by code or exact name', () => {
    const parsed = parseTransferRecords(
      [
        { date: '2026-11-30', 'from illaka': 'syas-07', 'to illaka': 'Illaka 8', amount: '1000', 'from account': '1101', 'to account': '1101' },
      ],
      { calendarType: 'AD' },
    )
    const resolved = resolveTransferRows(parsed.rows, ctx)
    expect(resolved.rows[0].fromTenant).toBe('9')
    expect(resolved.rows[0].toTenant).toBe('10')
    expect(resolved.rows[0].fromAccount).toBe('101')
    expect(resolved.rows[0].toAccount).toBe('201')
    expect(resolved.issues.filter((i) => i.severity === 'error')).toHaveLength(0)
  })

  it('never resolves the clearing account or an account of the other illaka', () => {
    const parsed = parseTransferRecords(
      [
        { date: '2026-11-30', 'from illaka': 'SYAS-07', 'to illaka': 'SYAS-08', amount: '500', 'from account': '1999', 'to account': '1101' },
      ],
      { calendarType: 'AD' },
    )
    const resolved = resolveTransferRows(parsed.rows, ctx)
    // 1999 is not resolvable, so the raw text stays and validation flags it.
    expect(resolved.rows[0].fromAccount).toBe('1999')
    expect(resolved.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'fromAccount', severity: 'error' }),
      ]),
    )
  })

  it('flags unknown illakas, same-illaka rows and missing accounts', () => {
    const issues = validateTransferDraft(
      draft({ fromTenant: 'SYAS-07', toTenant: 'SYAS-07', fromAccount: '', toAccount: '' }),
      ctx,
    )
    const fields = issues.map((i) => i.field)
    expect(fields).toContain('toTenant') // same illaka
    expect(fields).toContain('fromAccount')
    expect(fields).toContain('toAccount')
  })
})

describe('findTransferDuplicates', () => {
  const existing = [
    { date: '2026-11-30', fromTenant: '9', toTenant: '10', amount: 1000, narration: 'Monthly support' },
  ]

  it('flags rows already imported', () => {
    const dups = findTransferDuplicates([draft()], existing)
    expect(dups).toEqual([expect.objectContaining({ kind: 'existing' })])
  })

  it('flags repeats inside the same paste', () => {
    const dups = findTransferDuplicates(
      [draft({ key: 'a' }), draft({ key: 'b', sourceRow: 2 })],
      [],
    )
    expect(dups).toHaveLength(1)
    expect(dups[0]).toMatchObject({ key: 'b', kind: 'batch', matchedKey: 'a' })
  })

  it('treats a different amount as a new transfer', () => {
    expect(findTransferDuplicates([draft({ amount: '1001' })], existing)).toHaveLength(0)
  })
})

describe('buildTransferImportPrompt', () => {
  it('lists every illaka and states the date rule', () => {
    const prompt = buildTransferImportPrompt({ tenants: TENANTS, calendarType: 'BS', companyName: 'Syasyah' })
    expect(prompt).toContain('SYAS-07 — Illaka 7')
    expect(prompt).toContain('SYAS-08 — Illaka 8')
    expect(prompt).toContain('Bikram Sambat')
    expect(prompt).toContain('"transfers"')
    expect(prompt).toContain('"fromIllaka"')
  })
})

describe('postTransfers', () => {
  it('posts each row immediately and reports failures without aborting', async () => {
    apiMock
      .mockResolvedValueOnce({ transferRef: 'TXF-1' })
      .mockRejectedValueOnce(new Error('clearing account missing'))

    const progress: number[] = []
    const result = await postTransfers(
      [draft({ key: 'a' }), draft({ key: 'b', sourceRow: 2, amount: '2000' })],
      (done) => progress.push(done),
    )

    expect(result.posted).toBe(1)
    expect(result.failed).toEqual([
      expect.objectContaining({ key: 'b', sourceRow: 2, message: 'clearing account missing' }),
    ])
    expect(progress).toEqual([1, 2])
    expect(apiMock).toHaveBeenNthCalledWith(
      1,
      '/journal-entries/transfers',
      expect.objectContaining({
        method: 'POST',
        immediate: true,
        body: expect.objectContaining({
          fromTenant: 9,
          toTenant: 10,
          amount: 1000,
          fromAccount: 101,
          toAccount: 201,
          date: '2026-11-30',
        }),
      }),
    )
  })
})
