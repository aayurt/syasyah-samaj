import { bsYearFromAdStart, labelFromBsYear, adYearLabel } from './bsYear'

describe('derives the Bikram Sambat fiscal year from an AD start date', () => {
  it('maps the Shrawan-start AD year to the BS year (AD + 57)', () => {
    expect(bsYearFromAdStart('2024-07-16')).toBe(2081)
    expect(bsYearFromAdStart('2026-07-17')).toBe(2083)
    expect(bsYearFromAdStart('2025-07-16')).toBe(2082)
  })

  it('accepts full ISO timestamps as well as date-only strings and Date objects', () => {
    expect(bsYearFromAdStart('2026-07-17T00:00:00.000Z')).toBe(2083)
    expect(bsYearFromAdStart(new Date('2024-07-16T00:00:00.000Z'))).toBe(2081)
  })

  it('returns 0 for an unparseable date instead of a nonsense year', () => {
    expect(bsYearFromAdStart('not-a-date')).toBe(0)
    expect(bsYearFromAdStart('')).toBe(0)
  })

  it('builds the canonical YYYY-YY label from the stored BS year', () => {
    expect(labelFromBsYear(2081)).toBe('2081-82')
    expect(labelFromBsYear(2083)).toBe('2083-84')
    expect(labelFromBsYear(1970)).toBe('')
  })

  it('keeps the AD-year legacy fallback separate from the BS identity', () => {
    expect(adYearLabel('2026-07-17')).toBe('2026-27')
  })
})
