import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  resolveTransactionFiscalYear,
  resolveReportPeriod,
  hasFiscalYearsForTenant,
} from '@/utilities/fiscalPeriod'

/**
 * Phase 2 — transaction fiscal-year persistence.
 *
 * The behavioural cases drive the real resolver (`resolveTransactionFiscalYear`)
 * against an in-memory Payload stand-in that mirrors the queries the resolver
 * issues (tenant lookup for parent resolution, fiscal-year containment lookup).
 * Wiring cases assert that each transaction collection actually uses the
 * resolver, and migration cases assert the backfill guarantees.
 */

const ROOT = path.resolve(__dirname, '../..')
const source = (p: string) => readFileSync(path.resolve(ROOT, p), 'utf8')

const journalSource = source('collections/JournalEntries/index.ts')
const documentsSource = source('collections/Documents/index.ts')
const stockSource = source('collections/StockMovements/index.ts')
const claimsSource = source('collections/ExpenseClaims/index.ts')
const recurringSource = source('collections/RecurringSchedules/index.ts')
const openingSource = source('collections/OpeningBalances/index.ts')
const fixedAssetsSource = source('collections/FixedAssets/index.ts')
const payrollProcessorSource = source('utilities/payrollProcessor.ts')
const migrationSource = source(
  'migrations/20261202_120000_transaction_fiscal_year_persistence.ts',
)

// ── In-memory dataset ───────────────────────────────────────────────────────
// 1  = parent accounting entity (owns the calendar)
// 8  = branch A (illaka)   9 = branch B (illaka)
// 2  = a second, unrelated parent accounting entity
const TENANTS: any[] = [
  { id: 1, name: 'Parent', parent: null },
  { id: 8, name: 'Branch A', parent: 1 },
  { id: 9, name: 'Branch B', parent: 1 },
  { id: 2, name: 'Other Parent', parent: null },
]

const FISCAL_YEARS: any[] = [
  // Parent calendar
  {
    id: 10,
    tenant: 1,
    label: '2082/83',
    startDate: '2082-07-17T00:00:00.000Z',
    endDate: '2083-07-15T23:59:59.000Z',
    status: 'open',
  },
  {
    id: 11,
    tenant: 1,
    label: '2083/84',
    startDate: '2083-07-16T00:00:00.000Z',
    endDate: '2084-07-15T23:59:59.000Z',
    status: 'closed',
  },
  // Different parent's calendar — must never leak across entities
  {
    id: 20,
    tenant: 2,
    label: '2083/84 (other)',
    startDate: '2083-07-16T00:00:00.000Z',
    endDate: '2084-07-15T23:59:59.000Z',
    status: 'open',
  },
]

function matches(record: any, where: any): boolean {
  if (!where) return true
  if (Array.isArray(where.and)) return where.and.every((w: any) => matches(record, w))
  return Object.entries(where).every(([field, condition]: [string, any]) => {
    const value = record[field]
    if (condition && typeof condition === 'object') {
      if ('equals' in condition) return String(value) === String(condition.equals)
      if ('less_than_equal' in condition) {
        return new Date(value).getTime() <= new Date(condition.less_than_equal).getTime()
      }
      if ('greater_than_equal' in condition) {
        return new Date(value).getTime() >= new Date(condition.greater_than_equal).getTime()
      }
    }
    return String(value) === String(condition)
  })
}

function makePayload() {
  return {
    findByID: jest.fn(async ({ collection, id }: any) => {
      const table =
        collection === 'tenants' ? TENANTS : collection === 'fiscal-years' ? FISCAL_YEARS : null
      if (!table) throw new Error(`unsupported collection ${collection}`)
      const found = table.find((r) => String(r.id) === String(id))
      if (!found) throw new Error('not found')
      return found
    }),
    find: jest.fn(async ({ collection, where }: any) => {
      if (collection !== 'fiscal-years') throw new Error(`unsupported collection ${collection}`)
      const docs = FISCAL_YEARS.filter((fy) => matches(fy, where))
      return { docs, totalDocs: docs.length }
    }),
  }
}

const payload = makePayload()

/** Resolve the fiscal year a transaction in `tenant` dated `date` would get. */
const resolve = (
  date: string,
  tenantRef: unknown,
  extra: Partial<Parameters<typeof resolveTransactionFiscalYear>[1]> = {},
) => resolveTransactionFiscalYear(payload, { date, tenantRef, willPost: false, ...extra })

afterEach(() => jest.clearAllMocks())

// ── Step 6 cases ────────────────────────────────────────────────────────────

describe('1. Child transaction references the parent fiscal year', () => {
  it('resolves a branch transaction against the parent-owned calendar', async () => {
    const res = await resolve('2082-09-01', 8)
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBe(10)
    expect(res.provisional).toBe(true)
  })

  it('never resolves against the branch id itself', async () => {
    expect(await hasFiscalYearsForTenant(payload, 8)).toBe(true)
    const calls = (payload.find as jest.Mock).mock.calls.map(([arg]) => arg.where)
    expect(JSON.stringify(calls)).toContain('"equals":1')
    expect(JSON.stringify(calls)).not.toContain('"equals":8')
  })
})

describe('2. Two branches can reference the same fiscal year', () => {
  it('branch A and branch B both resolve to fiscal year 10', async () => {
    const a = await resolve('2082-09-01', 8)
    const b = await resolve('2082-12-31', 9)
    expect(a.fiscalYearId).toBe(10)
    expect(b.fiscalYearId).toBe(10)
    expect(a.fiscalYearId).toBe(b.fiscalYearId)
  })
})

describe('3. Branch transactions remain isolated', () => {
  it("does not resolve another accounting entity's fiscal year", async () => {
    // Same date, different parent entity (2 owns fiscal year 20, not 11).
    const other = await resolve('2083-09-01', 2)
    const branch = await resolve('2083-09-01', 8)
    expect(other.fiscalYearId).toBe(20)
    expect(branch.fiscalYearId).toBe(11)
    expect(branch.fiscalYearId).not.toBe(other.fiscalYearId)
  })

  it('reports no configured calendar for a tenant outside either entity', async () => {
    const res = await resolve('2083-09-01', 99)
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBeNull()
  })
})

describe('4. Transaction outside all fiscal years is rejected', () => {
  it('rejects a date after the last configured year', async () => {
    const res = await resolve('2090-01-01', 8)
    expect(res.error).toBe('Date is outside all configured fiscal years.')
    expect(res.fiscalYearId).toBeUndefined()
  })

  it('rejects a date before the first configured year', async () => {
    const res = await resolve('2070-01-01', 8)
    expect(res.error).toBe('Date is outside all configured fiscal years.')
  })

  it('does not reject when the entity has no calendar at all', async () => {
    const res = await resolve('2090-01-01', 99)
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBeNull()
  })
})

describe('5. Draft date changes recalculate the fiscal-year association', () => {
  it('moves a draft from FY 10 to FY 11 when its date changes', async () => {
    const before = await resolve('2082-09-01', 8)
    const after = await resolve('2083-09-01', 8)
    expect(before.fiscalYearId).toBe(10)
    expect(after.fiscalYearId).toBe(11)
    expect(before.provisional).toBe(true)
    expect(after.provisional).toBe(true)
  })

  it('allows a draft dated inside a closed year (provisional only)', async () => {
    const res = await resolve('2083-09-01', 8)
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBe(11)
    expect(res.provisional).toBe(true)
  })
})

describe('6. Posting persists fiscal_year_id', () => {
  it('resolves a definite association when the record is posted', async () => {
    const res = await resolve('2082-09-01', 8, { willPost: true })
    expect(res.fiscalYearId).toBe(10)
    expect(res.provisional).toBe(false)
  })
})

describe('7. Posted fiscal-year association cannot be silently changed', () => {
  it('rejects a different fiscal year on an update to a posted record', async () => {
    const res = await resolveTransactionFiscalYear(payload, {
      date: '2082-09-01',
      tenantRef: 8,
      willPost: true,
      originalStatus: 'posted',
      originalFiscalYear: 10,
      requestedFiscalYear: 11,
    })
    expect(res.error).toBe('Posted fiscal-year association cannot be changed.')
  })

  it('keeps the stored association when the update does not mention it', async () => {
    const res = await resolveTransactionFiscalYear(payload, {
      date: '2082-09-01',
      tenantRef: 8,
      willPost: true,
      originalStatus: 'posted',
      originalFiscalYear: 10,
      requestedFiscalYear: undefined,
    })
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBe(10)
    expect(res.preserved).toBe(true)
  })

  it('accepts an unchanged association (including a populated object)', async () => {
    const res = await resolveTransactionFiscalYear(payload, {
      date: '2082-09-01',
      tenantRef: 8,
      willPost: true,
      originalStatus: 'posted',
      originalFiscalYear: { id: 10, label: '2082/83' },
      requestedFiscalYear: 10,
    })
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBe(10)
  })
})

describe('8. Closed fiscal year rejects posting', () => {
  it('rejects posting into the closed year 2083/84', async () => {
    const res = await resolve('2083-09-01', 8, { willPost: true })
    expect(res.error).toBe('Cannot post a transaction to a closed fiscal year.')
  })

  it('still posts into the open year 2082/83', async () => {
    const res = await resolve('2082-09-01', 8, { willPost: true })
    expect(res.error).toBeUndefined()
    expect(res.fiscalYearId).toBe(10)
  })
})

describe('9. Backfill handles historical records', () => {
  it('adds nullable fiscal_year_id columns to every transaction table', () => {
    for (const table of ['journal_entries', 'documents', 'stock_movements', 'expense_claims']) {
      expect(migrationSource).toContain(`ALTER TABLE "${table}"`)
    }
    expect(migrationSource).toContain('"fiscal_year_id"')
  })

  it('resolves the parent accounting entity for each branch', () => {
    expect(migrationSource).toContain('COALESCE(t."parent_id", t."id")')
  })

  it('assigns the fiscal year containing each transaction date', () => {
    expect(migrationSource).toContain('je."date" >= fy."start_date"')
    expect(migrationSource).toContain('je."date" <= fy."end_date"')
    expect(migrationSource).toContain('d."date" >= fy."start_date"')
    expect(migrationSource).toContain('sm."date" >= fy."start_date"')
  })

  it('does not overwrite an existing relationship and never assigns on a miss', () => {
    expect(migrationSource).toContain('je."fiscal_year_id" IS NULL')
    expect(migrationSource).toContain('d."fiscal_year_id" IS NULL')
    expect(migrationSource).toContain('sm."fiscal_year_id" IS NULL')
    expect(migrationSource).toContain('ec."fiscal_year_id" IS NULL')
  })

  it('preserves tenant ownership (dates/ownership only, tenant untouched)', () => {
    expect(migrationSource).not.toContain('SET "tenant_id"')
  })
})

describe('10. Unmatched historical records are reported', () => {
  it('counts unmatched rows per collection without assigning them', () => {
    expect(migrationSource).toContain('AS unmatched')
    expect(migrationSource).toContain('migrated')
    expect(migrationSource).toContain('unmatched:')
    for (const table of ['journal_entries', 'documents', 'stock_movements', 'expense_claims']) {
      expect(migrationSource).toContain(table)
    }
    // Unmatched counting is a NOT EXISTS containment probe — no UPDATE.
    expect(migrationSource).toMatch(/count\(\*\)[\s\S]{0,40}AS unmatched/i)
  })
})

describe('11. Automated journal creation resolves the correct fiscal year', () => {
  it('posts depreciation through journal-entries, so the hook assigns the year', () => {
    expect(fixedAssetsSource).toContain("collection: 'journal-entries'")
    expect(journalSource).toContain('resolveTransactionFiscalYear(req.payload')
  })

  it('payroll posting goes through journal-entries with its pay date', () => {
    expect(payrollProcessorSource).toContain("collection: 'journal-entries'")
    expect(payrollProcessorSource).toContain('date: run.payDate')
  })

  it('opening-balance posting goes through journal-entries on the fiscal-year start', () => {
    expect(openingSource).toContain("collection: 'journal-entries'")
    expect(openingSource).toContain('date: fyStart')
  })

  it('recurring schedules stamp fiscal_year_id on generated documents', () => {
    expect(recurringSource).toContain('resolveFiscalYearForDate(req.payload, t, tenantId)')
    expect(recurringSource).toContain('fiscal_year_id')
  })

  it('the resolver gives the automation the parent year, not the branch entity', async () => {
    const res = await resolveTransactionFiscalYear(payload, {
      date: '2082-09-01',
      tenantRef: 9,
      willPost: true,
    })
    expect(res.fiscalYearId).toBe(10)
  })
})

// ── Wiring: every transaction collection uses the resolver ──────────────────

describe('transaction collection wiring', () => {
  it.each([
    ['journal entries', journalSource],
    ['documents', documentsSource],
    ['stock movements', stockSource],
    ['expense claims', claimsSource],
  ])('%s resolve and persist fiscalYear', (_label, src) => {
    expect(src).toContain('resolveTransactionFiscalYear')
    expect(src).toContain("name: 'fiscalYear'")
    expect(src).toContain("relationTo: 'fiscal-years'")
  })
})

// ── Report period: fiscal_year_id is authoritative ─────────────────────────

describe('report period resolution', () => {
  it('replaces client from/to with the fiscal-year dates and filters on its id', async () => {
    const period = await resolveReportPeriod(payload, {
      fiscalYear: 10,
      from: '2000-01-01',
      to: '2099-12-31',
    })
    expect(period.fiscalYearId).toBe(10)
    expect(new Date(period.from!).toISOString()).toBe('2082-07-17T00:00:00.000Z')
    expect(new Date(period.to!).toISOString()).toBe('2083-07-15T23:59:59.000Z')
  })

  it('keeps plain from/to when no fiscal year is selected', async () => {
    const period = await resolveReportPeriod(payload, { from: '2082-01-01', to: '2082-12-31' })
    expect(period).toEqual({ from: '2082-01-01', to: '2082-12-31' })
    expect(period.fiscalYearId).toBeUndefined()
  })
})
