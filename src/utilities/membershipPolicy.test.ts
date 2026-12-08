/**
 * Unit tests for the pure membership policy (validity, overlap, fee schedule,
 * discounts, deferral). DB-free — the collection hooks call exactly these
 * functions, so the rules are verified here once instead of per hook.
 */

import {
  MembershipPolicyError,
  addMonths,
  computeMembershipValidity,
  computeNet,
  deferralSplit,
  deriveMembershipStatus,
  isValidBsDateString,
  parseAdDateString,
  periodsOverlap,
  resolveFeeSchedule,
  scheduleIsEffectiveOn,
  toAdDateString,
  validateBsDateString,
  validateFeeSchedule,
  type FeeScheduleLike,
} from './membershipPolicy'

/* ───────────────────────────── validity ────────────────────────────── */

describe('computeMembershipValidity', () => {
  it('computes an inclusive 12-month period (start 2026-01-01 ends 2026-12-31)', () => {
    const v = computeMembershipValidity({
      startDate: '2026-01-01',
      months: 12,
      validityRule: 'fixed-months',
    })
    expect(v).toMatchObject({
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
      isLifetime: false,
      validityRule: 'fixed-months',
      months: 12,
    })
  })

  it('clamps month-end starts (Jan 31 + 1 month ends Feb 28 in a non-leap year)', () => {
    const v = computeMembershipValidity({
      startDate: '2026-01-31',
      months: 1,
    })
    expect(v.validTo).toBe('2026-02-27')
  })

  it('handles leap years (Jan 31 2024 + 1 month ends Feb 29)', () => {
    const v = computeMembershipValidity({ startDate: '2024-01-31', months: 1 })
    expect(v.validTo).toBe('2024-02-28')
  })

  it('never expires a lifetime membership', () => {
    const v = computeMembershipValidity({
      startDate: '2026-06-15',
      months: 12,
      isLifetime: true,
    })
    expect(v.validTo).toBeNull()
    expect(v.isLifetime).toBe(true)
    expect(v.validityRule).toBe('lifetime')
    expect(v.months).toBeNull()
  })

  it('treats validityRule=lifetime as lifetime even without isLifetime', () => {
    const v = computeMembershipValidity({
      startDate: '2026-06-15',
      validityRule: 'lifetime',
    })
    expect(v.validTo).toBeNull()
    expect(v.isLifetime).toBe(true)
  })

  it('calendar-year ends on 31 December of the start year', () => {
    const v = computeMembershipValidity({
      startDate: '2026-08-01',
      validityRule: 'calendar-year',
    })
    expect(v.validFrom).toBe('2026-08-01')
    expect(v.validTo).toBe('2026-12-31')
    expect(v.validityRule).toBe('calendar-year')
  })

  it('accepts a valid BS mirror and returns it canonicalised', () => {
    const v = computeMembershipValidity({
      startDate: '2026-01-01',
      startBs: '2082-09-17',
      months: 12,
    })
    expect(v.validFromBs).toBe('2082-09-17')
  })

  it('rejects an invalid BS mirror with a clear message', () => {
    expect(() =>
      computeMembershipValidity({
        startDate: '2026-01-01',
        startBs: '2082-13-01',
        months: 12,
      }),
    ).toThrow(/Invalid membership start date \(BS\)/)
  })

  it('rejects a BS-only start instead of converting it with a naive offset', () => {
    expect(() =>
      computeMembershipValidity({ startBs: '2083-01-01', months: 12 }),
    ).toThrow(/AD.*required/i)
  })

  it('rejects a missing/invalid AD start date', () => {
    expect(() => computeMembershipValidity({ months: 12 })).toThrow(MembershipPolicyError)
    expect(() =>
      computeMembershipValidity({ startDate: '2026-02-30', months: 12 }),
    ).toThrow(/Invalid membership start date/)
    expect(() =>
      computeMembershipValidity({ startDate: '01/02/2026', months: 12 }),
    ).toThrow(/Invalid membership start date/)
  })

  it('rejects a non-positive or non-integer duration', () => {
    expect(() =>
      computeMembershipValidity({ startDate: '2026-01-01', months: 0 }),
    ).toThrow(/positive membership duration/)
    expect(() =>
      computeMembershipValidity({ startDate: '2026-01-01', months: 1.5 }),
    ).toThrow(/whole number/)
  })
})

describe('addMonths', () => {
  it('rolls across a year boundary', () => {
    expect(toAdDateString(addMonths(new Date(Date.UTC(2026, 11, 15)), 3))).toBe('2027-03-15')
  })
})

/* ─────────────────────────────── overlap ───────────────────────────── */

describe('periodsOverlap', () => {
  it('rejects a 1-day overlap', () => {
    expect(periodsOverlap('2026-01-01', '2026-12-31', '2026-12-31', '2027-06-30')).toBe(true)
  })

  it('allows adjacent periods', () => {
    expect(periodsOverlap('2026-01-01', '2026-12-31', '2027-01-01', '2027-12-31')).toBe(false)
  })

  it('allows fully disjoint periods', () => {
    expect(periodsOverlap('2024-01-01', '2024-12-31', '2026-01-01', '2026-12-31')).toBe(false)
  })

  it('detects full containment', () => {
    expect(periodsOverlap('2026-01-01', '2026-12-31', '2026-03-01', '2026-06-30')).toBe(true)
    expect(periodsOverlap('2026-03-01', '2026-06-30', '2026-01-01', '2026-12-31')).toBe(true)
  })

  it('treats a null end as infinity', () => {
    expect(periodsOverlap('2026-01-01', null, '2030-01-01', '2030-12-31')).toBe(true)
    expect(periodsOverlap('2026-01-01', null, '2020-01-01', '2020-12-31')).toBe(false)
    expect(periodsOverlap('2026-01-01', '2026-12-31', '2020-01-01', null)).toBe(true)
  })

  it('rejects malformed periods', () => {
    expect(() => periodsOverlap('2026-12-31', '2026-01-01', '2027-01-01', '2027-12-31')).toThrow(
      /end date is before the start date/,
    )
  })
})

/* ───────────────────────── fee-schedule helpers ────────────────────── */

const schedule = (over: Partial<FeeScheduleLike> = {}): FeeScheduleLike => ({
  id: 1,
  category: 10,
  tenant: 2,
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-12-31',
  fee: 1200,
  durationMonths: 12,
  allowDiscount: true,
  maxDiscountPct: 10,
  status: 'active',
  ...over,
})

describe('scheduleIsEffectiveOn', () => {
  it('is inclusive on both ends', () => {
    expect(scheduleIsEffectiveOn(schedule(), '2026-01-01')).toBe(true)
    expect(scheduleIsEffectiveOn(schedule(), '2026-12-31')).toBe(true)
    expect(scheduleIsEffectiveOn(schedule(), '2025-12-31')).toBe(false)
    expect(scheduleIsEffectiveOn(schedule(), '2027-01-01')).toBe(false)
  })

  it('treats a missing effective-to as open ended', () => {
    expect(scheduleIsEffectiveOn(schedule({ effectiveTo: null }), '2099-06-01')).toBe(true)
  })
})

describe('resolveFeeSchedule', () => {
  const orgWide = schedule({ id: 1, tenant: null, fee: 1000 })
  const tenantSpecific = schedule({ id: 2, tenant: 2, fee: 1500 })

  it('prefers the tenant-specific row over the org-wide row', () => {
    const resolved = resolveFeeSchedule([orgWide, tenantSpecific], {
      categoryId: 10,
      tenantId: 2,
      date: '2026-06-01',
    })
    expect(resolved?.id).toBe(2)
    expect(resolved?.fee).toBe(1500)
  })

  it('falls back to the org-wide row when the tenant has no row', () => {
    const resolved = resolveFeeSchedule([orgWide], {
      categoryId: 10,
      tenantId: 99,
      date: '2026-06-01',
    })
    expect(resolved?.id).toBe(1)
  })

  it('returns only org-wide rows when no tenant is supplied', () => {
    expect(
      resolveFeeSchedule([orgWide, tenantSpecific], { categoryId: 10, date: '2026-06-01' })?.id,
    ).toBe(1)
  })

  it('ignores superseded rows and rows outside their effective period', () => {
    expect(
      resolveFeeSchedule(
        [schedule({ status: 'superseded' })],
        { categoryId: 10, tenantId: 2, date: '2026-06-01' },
      ),
    ).toBeNull()
    expect(
      resolveFeeSchedule([schedule({ effectiveFrom: '2027-01-01' })], {
        categoryId: 10,
        tenantId: 2,
        date: '2026-06-01',
      }),
    ).toBeNull()
  })

  it('ignores schedules for another category', () => {
    expect(
      resolveFeeSchedule([schedule({ category: 11 })], {
        categoryId: 10,
        tenantId: 2,
        date: '2026-06-01',
      }),
    ).toBeNull()
  })

  it('picks the latest effectiveFrom among qualifying rows', () => {
    const older = schedule({ id: 1, effectiveFrom: '2025-01-01', effectiveTo: '2026-06-30' })
    const newer = schedule({ id: 2, effectiveFrom: '2026-06-01', effectiveTo: null })
    expect(
      resolveFeeSchedule([older, newer], { categoryId: 10, tenantId: 2, date: '2026-06-15' })?.id,
    ).toBe(2)
  })

  it('returns null for an empty or missing row set', () => {
    expect(resolveFeeSchedule([], { categoryId: 10, tenantId: 2, date: '2026-06-01' })).toBeNull()
    expect(
      resolveFeeSchedule(null as unknown as FeeScheduleLike[], {
        categoryId: 10,
        tenantId: 2,
        date: '2026-06-01',
      }),
    ).toBeNull()
  })

  it('accepts populated relationship objects', () => {
    const resolved = resolveFeeSchedule(
      [schedule({ category: { id: 10 }, tenant: { id: 2 } } as unknown as FeeScheduleLike)],
      { categoryId: '10', tenantId: '2', date: '2026-06-01' },
    )
    expect(resolved).not.toBeNull()
  })
})

describe('validateFeeSchedule', () => {
  it('accepts a valid row', () => {
    expect(validateFeeSchedule(schedule(), [])).toEqual([])
  })

  it('rejects an end date before the start date', () => {
    const errors = validateFeeSchedule(schedule({ effectiveTo: '2025-12-31' }), [])
    expect(errors.join(' ')).toMatch(/cannot be before/)
  })

  it('rejects a negative fee', () => {
    expect(validateFeeSchedule(schedule({ fee: -1 }), []).join(' ')).toMatch(/cannot be negative/)
  })

  it('rejects a non-positive duration', () => {
    expect(validateFeeSchedule(schedule({ durationMonths: 0 }), []).join(' ')).toMatch(/positive/)
  })

  it('rejects an out-of-range max discount percent', () => {
    expect(validateFeeSchedule(schedule({ maxDiscountPct: 150 }), []).join(' ')).toMatch(
      /between 0 and 100/,
    )
  })

  it('rejects overlapping active schedules in the same tenant scope', () => {
    const errors = validateFeeSchedule(schedule({ id: 2 }), [schedule({ id: 1 })])
    expect(errors.join(' ')).toMatch(/Overlaps another active fee schedule/)
  })

  it('allows adjacent, non-overlapping schedules', () => {
    const existing = schedule({ id: 1, effectiveFrom: '2025-01-01', effectiveTo: '2025-12-31' })
    const next = schedule({ id: 2, effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' })
    expect(validateFeeSchedule(next, [existing])).toEqual([])
  })

  it('allows a tenant-specific row alongside an org-wide row', () => {
    const existing = schedule({ id: 1, tenant: null })
    const tenantRow = schedule({ id: 2, tenant: 5 })
    expect(validateFeeSchedule(tenantRow, [existing])).toEqual([])
  })

  it('does not count superseded rows as overlaps, and ignores the row being edited', () => {
    expect(
      validateFeeSchedule(schedule({ id: 2 }), [schedule({ id: 1, status: 'superseded' })]),
    ).toEqual([])
    expect(validateFeeSchedule(schedule({ id: 1 }), [schedule({ id: 1 })])).toEqual([])
  })

  it('flags two open-ended active rows for the same scope', () => {
    const a = schedule({ id: 1, effectiveTo: null })
    const b = schedule({ id: 2, effectiveTo: null })
    expect(validateFeeSchedule(b, [a]).join(' ')).toMatch(/no end date|Overlaps another active fee schedule/)
  })
})

/* ────────────────────────────── discounts ──────────────────────────── */

describe('computeNet', () => {
  it('computes net = gross - discount', () => {
    const result = computeNet({ gross: 1200, discount: 200, maxDiscountPct: 20, allowDiscount: true })
    expect(result).toMatchObject({ gross: 1200, discount: 200, net: 1000, discountPct: 16.67 })
    expect(result.errors).toEqual([])
  })

  it('rounds money to 2dp', () => {
    const result = computeNet({ gross: 1000.005, discount: 0 })
    expect(result.gross).toBe(1000.01)
    expect(result.net).toBe(1000.01)
  })

  it('rejects a discount larger than the gross fee', () => {
    const result = computeNet({ gross: 100, discount: 150 })
    expect(result.errors.join(' ')).toMatch(/cannot exceed the gross fee/)
  })

  it('rejects a negative discount or gross', () => {
    expect(computeNet({ gross: 100, discount: -5 }).errors.join(' ')).toMatch(/positive amount/)
    expect(computeNet({ gross: -1 }).errors.join(' ')).toMatch(/positive amount/)
  })

  it('rejects a discount when the schedule does not allow discounts', () => {
    const result = computeNet({
      gross: 1000,
      discount: 50,
      maxDiscountPct: 10,
      allowDiscount: false,
    })
    expect(result.errors.join(' ')).toMatch(/does not allow discounts/)
  })

  it('rejects a discount above maxDiscountPct without an override', () => {
    const result = computeNet({ gross: 1000, discount: 300, maxDiscountPct: 10, allowDiscount: true })
    expect(result.requiresOverride).toBe(true)
    expect(result.errors.join(' ')).toMatch(/exceeds the allowed maximum/)
  })

  it('accepts an authorised override above maxDiscountPct', () => {
    const result = computeNet({
      gross: 1000,
      discount: 300,
      maxDiscountPct: 10,
      allowDiscount: true,
      override: true,
      overrideAuthorisedBy: 'treasurer@samaj.org',
    })
    expect(result.errors).toEqual([])
    expect(result.overrideApplied).toBe(true)
    expect(result.net).toBe(700)
  })

  it('rejects an override that is not attributed to an authorised actor', () => {
    const result = computeNet({
      gross: 1000,
      discount: 300,
      maxDiscountPct: 10,
      override: true,
    })
    expect(result.errors.join(' ')).toMatch(/requires authorisation/)
  })

  it('allows a discount exactly at the limit', () => {
    const result = computeNet({ gross: 1000, discount: 100, maxDiscountPct: 10, allowDiscount: true })
    expect(result.errors).toEqual([])
    expect(result.net).toBe(900)
    expect(result.requiresOverride).toBe(false)
  })

  it('never yields a negative net', () => {
    const result = computeNet({ gross: 0, discount: 0 })
    expect(result.net).toBe(0)
  })
})

/* ────────────────────────────── deferral ───────────────────────────── */

describe('deferralSplit', () => {
  const period = {
    amount: 1200,
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
  }

  it('recognises everything under recognise-immediately', () => {
    const split = deferralSplit({ ...period, policy: 'recognise-immediately' })
    expect(split.recognised).toBe(1200)
    expect(split.deferred).toBe(0)
  })

  it('defaults to recognise-immediately', () => {
    expect(deferralSplit(period).recognised).toBe(1200)
  })

  it('defers the unearned part at mid-period', () => {
    const split = deferralSplit({
      ...period,
      policy: 'defer',
      asOfDate: '2026-07-02', // 183 of 365 days elapsed
    })
    expect(split.totalMonths).toBe(12)
    expect(split.recognised).toBeCloseTo(1200 * (183 / 365), 2)
    expect(split.recognised + split.deferred).toBeCloseTo(1200, 2)
  })

  it('recognises the full amount once the period has ended', () => {
    const split = deferralSplit({ ...period, policy: 'defer', asOfDate: '2027-01-01' })
    expect(split.recognised).toBe(1200)
    expect(split.deferred).toBe(0)
    expect(split.remainingMonths).toBe(0)
  })

  it('recognises nothing before the period starts', () => {
    const split = deferralSplit({ ...period, policy: 'defer', asOfDate: '2025-12-01' })
    expect(split.recognised).toBe(0)
    expect(split.deferred).toBe(1200)
  })

  it('defers everything for an open-ended lifetime membership', () => {
    const split = deferralSplit({
      amount: 5000,
      validFrom: '2026-01-01',
      validTo: null,
      isLifetime: true,
      policy: 'defer',
    })
    expect(split.recognised).toBe(0)
    expect(split.deferred).toBe(5000)
    expect(split.totalMonths).toBe(0)
  })

  it('rejects a period that ends before it starts', () => {
    expect(() =>
      deferralSplit({
        amount: 100,
        validFrom: '2026-12-31',
        validTo: '2026-01-01',
        policy: 'defer',
      }),
    ).toThrow(/end date is before the start date/)
  })
})

/* ──────────────────────────── BS + status ──────────────────────────── */

describe('BS validation', () => {
  it('accepts canonical BS dates', () => {
    expect(validateBsDateString('2082-09-17')).toBe('2082-09-17')
    expect(isValidBsDateString('2082-09-17')).toBe(true)
  })

  it('rejects invalid month/day/format', () => {
    expect(() => validateBsDateString('2082-13-01')).toThrow(/month 01-12/)
    expect(() => validateBsDateString('2082-00-01')).toThrow(/month 01-12/)
    expect(() => validateBsDateString('2082-01-32')).toThrow(/day 01-31/)
    expect(() => validateBsDateString('2082/01/01')).toThrow(/YYYY-MM-DD/)
    expect(() => validateBsDateString('')).toThrow(/required/)
    expect(isValidBsDateString('2082-13-01')).toBe(false)
  })

  it('treats an empty optional BS mirror as valid', () => {
    expect(isValidBsDateString('')).toBe(true)
    expect(isValidBsDateString(null)).toBe(true)
  })
})

describe('parseAdDateString', () => {
  it('rejects impossible calendar dates instead of rolling them over', () => {
    expect(parseAdDateString('2026-02-30')).toBeNull()
    expect(parseAdDateString('2026-04-31')).toBeNull()
    expect(parseAdDateString('not-a-date')).toBeNull()
  })

  it('accepts ISO timestamps from Payload date fields', () => {
    expect(toAdDateString(parseAdDateString('2026-01-15T00:00:00.000Z')!)).toBe('2026-01-15')
  })

  it('round-trips the canonical string form', () => {
    expect(toAdDateString(parseAdDateString('2026-06-01')!)).toBe('2026-06-01')
  })
})

describe('deriveMembershipStatus', () => {
  it('is active inside the validity window and expired after it', () => {
    const base = { validFrom: '2026-01-01', validTo: '2026-12-31' }
    expect(deriveMembershipStatus({ ...base, asOfDate: '2026-06-01' })).toBe('active')
    expect(deriveMembershipStatus({ ...base, asOfDate: '2027-01-01' })).toBe('expired')
    expect(deriveMembershipStatus({ ...base, asOfDate: '2025-01-01' })).toBe('inactive')
  })

  it('keeps suspended members suspended', () => {
    expect(
      deriveMembershipStatus({
        validFrom: '2026-01-01',
        validTo: '2026-12-31',
        currentStatus: 'suspended',
        asOfDate: '2026-06-01',
      }),
    ).toBe('suspended')
  })

  it('reports lifetime members as lifetime', () => {
    expect(deriveMembershipStatus({ isLifetime: true })).toBe('lifetime')
  })
})
