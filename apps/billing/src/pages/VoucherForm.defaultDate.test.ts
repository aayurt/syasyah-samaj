/**
 * Default date for a new voucher must land inside the selected fiscal year.
 *
 * Regression: with only FY 2081/82 configured (2024-07-16 → 2025-07-15) the
 * form defaulted to the machine's "today" and the first save failed with
 * "Date is outside all configured fiscal years."
 */
import { describe, expect, it } from 'vitest'
import { clampDateToFiscalYear } from './VoucherForm'

const FY = { startDate: '2024-07-16T00:00:00.000Z', endDate: '2025-07-15T00:00:00.000Z' }

describe('clampDateToFiscalYear', () => {
  it('keeps a date inside the fiscal year', () => {
    expect(clampDateToFiscalYear('2025-06-30', FY)).toBe('2025-06-30')
  })

  it('moves a date after the fiscal year back to its end', () => {
    expect(clampDateToFiscalYear('2026-12-07', FY)).toBe('2025-07-15')
  })

  it('moves a date before the fiscal year forward to its start', () => {
    expect(clampDateToFiscalYear('2019-01-01', FY)).toBe('2024-07-16')
  })

  it('is a no-op when no fiscal year is selected or dates are missing', () => {
    expect(clampDateToFiscalYear('2026-12-07', null)).toBe('2026-12-07')
    expect(clampDateToFiscalYear('2026-12-07', {})).toBe('2026-12-07')
    expect(clampDateToFiscalYear('2026-12-07', { startDate: '2024-07-16' })).toBe('2026-12-07')
  })
})
