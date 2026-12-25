import { describe, expect, it } from 'vitest'
import {
  annualColumnValue,
  formatAnnualNumber,
  hasAnnualComparative,
  nextComparisonYear,
  previousFiscalYear,
  resolveAnnualReportAccess,
} from './annualReportFormat'

describe('formatAnnualNumber', () => {
  it('uses Indian grouping and the printed /- suffix', () => {
    expect(formatAnnualNumber(14720818)).toBe('1,47,20,818/-')
    expect(formatAnnualNumber(61000)).toBe('61,000/-')
    expect(formatAnnualNumber(100)).toBe('100/-')
  })

  it('keeps paise only for fractional amounts', () => {
    expect(formatAnnualNumber(1234.5)).toBe('1,234.50')
    expect(formatAnnualNumber(-2500.25)).toBe('-2,500.25')
  })

  it('distinguishes zero from a missing value', () => {
    expect(formatAnnualNumber(0)).toBe('-')
    expect(formatAnnualNumber(null)).toBe('—')
    expect(formatAnnualNumber(undefined)).toBe('—')
    expect(formatAnnualNumber(Number.NaN)).toBe('—')
  })
})

describe('comparative presence', () => {
  it('requires a comparative column', () => {
    expect(hasAnnualComparative({ columns: [{ key: 'current', label: 'FY 2081/082', fiscalYearId: 1 }] })).toBe(false)
    expect(
      hasAnnualComparative({
        columns: [
          { key: 'current', label: 'FY 2081/082', fiscalYearId: 1 },
          { key: 'comparative', label: 'FY 2080/081', fiscalYearId: 2 },
        ],
      }),
    ).toBe(true)
  })

  it('recognises later comparison column keys too', () => {
    expect(
      hasAnnualComparative({
        columns: [
          { key: 'current', label: 'FY 2081/082', fiscalYearId: 1 },
          { key: 'comparative-1180', label: 'FY 2079/080', fiscalYearId: 3 },
        ],
      }),
    ).toBe(true)
  })
})

describe('annualColumnValue', () => {
  const column = (key: 'current' | 'comparative' | 'comparative-1180') => ({ key })

  it('reads each value by its dynamic column key', () => {
    const amounts = { current: 500, comparative: 400, 'comparative-1180': 300 }
    expect(annualColumnValue(amounts, column('current'))).toBe(500)
    expect(annualColumnValue(amounts, column('comparative'))).toBe(400)
    expect(annualColumnValue(amounts, column('comparative-1180'))).toBe(300)
  })

  it('returns null for a missing amount instead of borrowing the current year', () => {
    expect(annualColumnValue(undefined, column('current'))).toBeNull()
    expect(annualColumnValue({ current: 500, comparative: null }, column('comparative-1180'))).toBeNull()
  })
})

describe('previousFiscalYear', () => {
  const years = [
    { id: 3, startDate: '2025-07-17', endDate: '2026-07-16' },
    { id: 2, startDate: '2024-07-17', endDate: '2025-07-16' },
    { id: 1, startDate: '2023-07-17', endDate: '2024-07-16' },
  ]

  it('defaults to the immediately preceding year', () => {
    expect(previousFiscalYear(years, 3)?.id).toBe(2)
    expect(previousFiscalYear(years, 2)?.id).toBe(1)
  })

  it('returns null when there is no earlier year', () => {
    expect(previousFiscalYear(years, 1)).toBeNull()
    expect(previousFiscalYear(years, 999)).toBeNull()
    expect(previousFiscalYear(years, null)).toBeNull()
  })
})

describe('nextComparisonYear', () => {
  const years = [
    { id: 5, startDate: '2025-07-17', endDate: '2026-07-16' },
    { id: 4, startDate: '2024-07-17', endDate: '2025-07-16' },
    { id: 3, startDate: '2023-07-17', endDate: '2024-07-16' },
    { id: 2, startDate: '2022-07-17', endDate: '2023-07-16' },
  ]

  it('prefers the closest unused prior year, then the next older one', () => {
    expect(nextComparisonYear(years, 5, [])?.id).toBe(4)
    expect(nextComparisonYear(years, 5, [4])?.id).toBe(3)
    expect(nextComparisonYear(years, 5, [4, 3])?.id).toBe(2)
  })

  it('falls back to the nearest later year when no earlier year is available', () => {
    expect(nextComparisonYear(years, 2, [])?.id).toBe(3)
  })

  it('returns null when only the current year remains', () => {
    expect(nextComparisonYear(years, 5, [4, 3, 2])).toBeNull()
    expect(nextComparisonYear(years, 5, [4, 3, 2, 5])).toBeNull()
  })
})

describe('resolveAnnualReportAccess', () => {
  const centralTenant = { id: '10', type: 'central' }
  const illakaTenant = { id: '11', type: 'illaka' }

  it('blocks non-central users before any fetch', () => {
    expect(
      resolveAnnualReportAccess({
        isCentral: false,
        canViewReports: true,
        tenantId: '11',
        tenants: [centralTenant, illakaTenant],
      }),
    ).toBe('not-central')
  })

  it('blocks central users without reports:view', () => {
    expect(
      resolveAnnualReportAccess({
        isCentral: true,
        canViewReports: false,
        tenantId: '',
        tenants: [centralTenant, illakaTenant],
      }),
    ).toBe('no-permission')
  })

  it('blocks an illaka context selected by a central user', () => {
    expect(
      resolveAnnualReportAccess({
        isCentral: true,
        canViewReports: true,
        tenantId: '11',
        tenants: [centralTenant, illakaTenant],
      }),
    ).toBe('illaka-context')
  })

  it('allows all-companies and parent-company contexts', () => {
    expect(
      resolveAnnualReportAccess({
        isCentral: true,
        canViewReports: true,
        tenantId: '',
        tenants: [centralTenant, illakaTenant],
      }),
    ).toBe('ok')
    expect(
      resolveAnnualReportAccess({
        isCentral: true,
        canViewReports: true,
        tenantId: '10',
        tenants: [centralTenant, illakaTenant],
      }),
    ).toBe('ok')
  })
})
