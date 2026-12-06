import { describe, expect, it } from 'vitest'
import {
  addMonths,
  compareCode,
  dateOnly,
  dateInRange,
  daysBetween,
  defaultNormalForType,
  maxIso,
  minIso,
  moneyEquals,
  naturalBalance,
  normaliseRange,
  refId,
  round2,
  sum,
  toIsoDate,
  toNum,
  wholeMonths,
} from '../../src/validation/util.js'

describe('number helpers', () => {
  it('toNum tolerates numbers, numeric strings, null and junk', () => {
    expect(toNum(12.5)).toBe(12.5)
    expect(toNum('12.50')).toBe(12.5)
    expect(toNum('  42 ')).toBe(42)
    expect(toNum(null)).toBe(0)
    expect(toNum(undefined)).toBe(0)
    expect(toNum('abc')).toBe(0)
    expect(toNum(true)).toBe(0)
  })

  it('round2 rounds half away from zero at two decimals', () => {
    expect(round2(1.005)).toBe(1.01)
    expect(round2(-1.005)).toBe(-1.01)
    expect(round2(2.675)).toBe(2.68)
    expect(round2(0.004)).toBe(0)
  })

  it('moneyEquals uses the cent tolerance', () => {
    expect(moneyEquals(100, 100.009)).toBe(true)
    expect(moneyEquals(100, 100.02)).toBe(false)
    expect(moneyEquals(100, 100, 0)).toBe(true)
  })

  it('sum adds iterables including empty ones', () => {
    expect(sum([1, 2, 3.5])).toBe(6.5)
    expect(sum(new Set([1, 1, 2]))).toBe(3)
    expect(sum([])).toBe(0)
  })
})

describe('date helpers', () => {
  it('toIsoDate accepts ISO strings, dates and timestamps', () => {
    expect(toIsoDate('2025-04-01')).toBe('2025-04-01T00:00:00.000Z')
    expect(toIsoDate('2025-04-01T10:11:12.000Z')).toBe('2025-04-01T10:11:12.000Z')
    expect(toIsoDate(new Date('2025-04-01T00:00:00.000Z'))).toBe('2025-04-01T00:00:00.000Z')
    expect(toIsoDate('not-a-date')).toBeNull()
    expect(toIsoDate(null)).toBeNull()
  })

  it('dateOnly returns the calendar day or empty string', () => {
    expect(dateOnly('2025-04-01T10:11:12.000Z')).toBe('2025-04-01')
    expect(dateOnly(null)).toBe('')
    expect(dateOnly(undefined)).toBe('')
  })

  it('normaliseRange keeps inclusive bounds', () => {
    expect(normaliseRange(undefined)).toEqual({ from: null, to: null })
    expect(normaliseRange({ from: '2025-04-01', to: '2026-03-31' })).toEqual({ from: '2025-04-01', to: '2026-03-31' })
  })

  it('dateInRange is inclusive on both ends and ignores empty range', () => {
    const range = normaliseRange({ from: '2025-04-01', to: '2026-03-31' })
    expect(dateInRange('2025-04-01', range)).toBe(true)
    expect(dateInRange('2026-03-31', range)).toBe(true)
    expect(dateInRange('2025-03-31', range)).toBe(false)
    expect(dateInRange('2026-04-01', range)).toBe(false)
    expect(dateInRange('2026-04-01', normaliseRange(undefined))).toBe(true)
    expect(dateInRange(null, range)).toBe(false)
  })

  it('daysBetween and wholeMonths count forward only', () => {
    expect(daysBetween('2025-04-01', '2025-04-11')).toBe(10)
    expect(daysBetween('2025-04-11', '2025-04-01')).toBe(0)
    expect(wholeMonths('2025-04-01', '2025-10-01')).toBe(6)
    expect(wholeMonths('2025-04-15', '2025-10-01')).toBe(5)
    expect(wholeMonths(null, '2025-10-01')).toBe(0)
  })

  it('addMonths clamps to month end', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28T00:00:00.000Z')
    expect(addMonths('2025-04-01', 12)).toBe('2026-04-01T00:00:00.000Z')
  })

  it('maxIso/minIso ignore nulls', () => {
    expect(maxIso(null, '2025-01-01')).toBe('2025-01-01')
    expect(maxIso('2025-02-01', '2025-01-01')).toBe('2025-02-01')
    expect(minIso(null, '2025-01-01')).toBe('2025-01-01')
    expect(minIso('2025-02-01', '2025-01-01')).toBe('2025-01-01')
  })
})

describe('account helpers', () => {
  it('refId normalises payload relationships', () => {
    expect(refId(12)).toBe('12')
    expect(refId('12')).toBe('12')
    expect(refId({ id: 12 })).toBe('12')
    expect(refId({ id: 'abc' })).toBe('abc')
    expect(refId(null)).toBeNull()
    expect(refId({})).toBeNull()
  })

  it('naturalBalance flips credit-normal accounts', () => {
    expect(naturalBalance('debit', 100, 20)).toBe(80)
    expect(naturalBalance('credit', 100, 20)).toBe(-80)
    // type is the fallback when no explicit normal balance exists
    expect(naturalBalance(null, 100, 20, 'asset')).toBe(80)
    expect(naturalBalance(null, 100, 20, 'liability')).toBe(-80)
  })

  it('defaultNormalForType follows the accounting equation', () => {
    expect(defaultNormalForType('asset')).toBe('debit')
    expect(defaultNormalForType('expense')).toBe('debit')
    expect(defaultNormalForType('liability')).toBe('credit')
    expect(defaultNormalForType('equity')).toBe('credit')
    expect(defaultNormalForType('income')).toBe('credit')
    expect(defaultNormalForType('whatever')).toBeNull()
    expect(defaultNormalForType(null)).toBeNull()
  })

  it('compareCode sorts codes numerically when possible', () => {
    const codes = ['1000', '900', '1100', '200']
    expect([...codes].sort(compareCode)).toEqual(['200', '900', '1000', '1100'])
  })
})
