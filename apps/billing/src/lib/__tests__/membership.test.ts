import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  availableMembershipActions,
  categoryDistribution,
  computeNetAmount,
  computeValidity,
  deriveMemberStatus,
  filterMembers,
  findOverlapError,
  isLifetimeCategory,
  isValidIsoDate,
  memberStatusInfo,
  membershipKpis,
  periodsOverlap,
  renewalStart,
  resolveFeeSchedule,
  validateDiscount,
  type MemberRecord,
  type MembershipCategory,
  type MembershipFeeSchedule,
  type MembershipTransaction,
} from '../membership'

const CATEGORY: MembershipCategory = {
  id: 2,
  name: 'General',
  code: 'GEN',
  fee: 1000,
  durationMonths: 12,
}

function member(patch: Partial<MemberRecord> = {}): MemberRecord {
  return {
    id: 1,
    fullName: 'Ram Shrestha',
    membershipCategory: CATEGORY,
    membershipStatus: 'active',
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    paymentStatus: 'paid',
    ...patch,
  }
}

function txn(patch: Partial<MembershipTransaction> = {}): MembershipTransaction {
  return {
    id: 1,
    member: 1,
    type: 'new-registration',
    status: 'posted',
    transactionDate: '2025-01-01',
    grossAmount: 1000,
    discountAmount: 0,
    netAmount: 1000,
    ...patch,
  }
}

function schedule(patch: Partial<MembershipFeeSchedule> = {}): MembershipFeeSchedule {
  return {
    id: 1,
    category: 2,
    effectiveFrom: '2024-01-01',
    fee: 1000,
    durationMonths: 12,
    allowDiscount: true,
    maxDiscountPct: 20,
    status: 'active',
    ...patch,
  }
}

describe('date helpers', () => {
  it('adds months with day clamping', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2025-12-15', 1)).toBe('2026-01-15')
    expect(addMonths('2025-01-01', 12)).toBe('2026-01-01')
  })

  it('adds days, including negative', () => {
    expect(addDays('2025-03-01', -1)).toBe('2025-02-28')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
  })

  it('validates real calendar dates only', () => {
    expect(isValidIsoDate('2025-02-28')).toBe(true)
    expect(isValidIsoDate('2025-02-30')).toBe(false)
    expect(isValidIsoDate('hello')).toBe(false)
  })
})

describe('computeValidity', () => {
  it('ends an N-month period the day before the anniversary', () => {
    expect(computeValidity({ validFrom: '2025-01-01', durationMonths: 12 })).toEqual({
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      isLifetime: false,
      durationMonths: 12,
      rule: 'fixed-months',
    })
  })

  it('uses full calendar years for calendar-year validity', () => {
    expect(computeValidity({ validFrom: '2025-05-17', validityRule: 'calendar-year' }).validTo).toBe(
      '2025-12-31',
    )
  })

  it('has no expiry for lifetime memberships', () => {
    expect(computeValidity({ validFrom: '2025-01-01', isLifetime: true })).toMatchObject({
      validTo: null,
      isLifetime: true,
      rule: 'lifetime',
    })
  })

  it('defaults a missing duration to 12 months', () => {
    expect(computeValidity({ validFrom: '2025-01-01' }).validTo).toBe('2025-12-31')
  })

  it('returns no expiry for an invalid start date (form will flag it)', () => {
    expect(computeValidity({ validFrom: 'nope', durationMonths: 12 }).validTo).toBeNull()
  })
})

describe('period overlap', () => {
  it('detects intersecting and lifetime periods', () => {
    expect(
      periodsOverlap(
        { validFrom: '2025-01-01', validTo: '2025-12-31' },
        { validFrom: '2025-06-01', validTo: '2026-05-31' },
      ),
    ).toBe(true)
    expect(
      periodsOverlap(
        { validFrom: '2025-01-01', validTo: '2025-12-31' },
        { validFrom: '2026-01-01', validTo: '2026-12-31' },
      ),
    ).toBe(false)
    expect(
      periodsOverlap(
        { validFrom: '2020-01-01', isLifetime: true },
        { validFrom: '2030-01-01', validTo: '2030-12-31' },
      ),
    ).toBe(true)
  })

  it('reports overlap errors only against effective transactions', () => {
    const existing: MembershipTransaction[] = [
      txn({ status: 'posted', validFrom: '2025-01-01', validTo: '2025-12-31' }),
      txn({ id: 2, status: 'draft', validFrom: '2025-06-01', validTo: '2026-05-31' }),
    ]
    expect(
      findOverlapError(existing, { validFrom: '2025-12-31', validTo: '2026-12-30' }),
    ).toBe('overlap')
    expect(
      findOverlapError(existing, { validFrom: '2026-01-01', validTo: '2026-12-31' }),
    ).toBeNull()
    expect(findOverlapError(existing, { validFrom: 'bad' })).toBe('invalid-from')
  })
})

describe('resolveFeeSchedule', () => {
  it('picks the schedule effective on the date', () => {
    const schedules = [
      schedule({ id: 1, effectiveFrom: '2024-01-01', fee: 1000 }),
      schedule({ id: 2, effectiveFrom: '2025-07-01', fee: 1200 }),
    ]
    expect(resolveFeeSchedule(schedules, '2', '2025-06-30').fee).toBe(1000)
    expect(resolveFeeSchedule(schedules, '2', '2025-07-01').fee).toBe(1200)
  })

  it('ignores future schedules and inactive ones', () => {
    const schedules = [
      schedule({ id: 1, effectiveFrom: '2025-07-01', fee: 1200 }),
      schedule({ id: 2, effectiveFrom: '2024-01-01', fee: 900, status: 'inactive' }),
    ]
    const resolved = resolveFeeSchedule(schedules, '2', '2025-01-01', { category: CATEGORY })
    expect(resolved.schedule).toBeNull()
    expect(resolved.fromCategoryFallback).toBe(true)
    expect(resolved.fee).toBe(1000)
  })

  it('prefers the tenant-specific schedule on a tie', () => {
    const schedules = [
      schedule({ id: 1, tenant: null, fee: 1000 }),
      schedule({ id: 2, tenant: 5, fee: 800 }),
    ]
    expect(resolveFeeSchedule(schedules, '2', '2025-01-01', { tenantId: 5 }).fee).toBe(800)
    expect(resolveFeeSchedule(schedules, '2', '2025-01-01', { tenantId: 9 }).fee).toBe(1000)
  })

  it('uses the effectiveTo window', () => {
    const schedules = [schedule({ effectiveFrom: '2024-01-01', effectiveTo: '2024-12-31', fee: 700 })]
    expect(resolveFeeSchedule(schedules, '2', '2025-01-01').schedule).toBeNull()
  })
})

describe('pricing and discount policy', () => {
  it('computeNetAmount clamps to zero', () => {
    expect(computeNetAmount(1000, 200)).toBe(800)
    expect(computeNetAmount(1000, 1500)).toBe(0)
    expect(computeNetAmount('1000', '99.999')).toBe(900)
  })

  it('applies the schedule max discount percentage', () => {
    expect(validateDiscount({ gross: 1000, discount: 100, schedule: schedule() })).toBeNull()
    expect(validateDiscount({ gross: 1000, discount: 250, schedule: schedule() })).toBe(
      'discount-exceeds-max',
    )
    expect(
      validateDiscount({ gross: 1000, discount: 50, schedule: schedule({ allowDiscount: false }) }),
    ).toBe('discount-not-allowed')
  })

  it('rejects negative and over-fee discounts', () => {
    expect(validateDiscount({ gross: 1000, discount: -1 })).toBe('discount-negative')
    expect(validateDiscount({ gross: 1000, discount: 1001, schedule: schedule() })).toBe(
      'discount-exceeds-fee',
    )
  })

  it('enforces override roles', () => {
    expect(
      validateDiscount({
        gross: 1000,
        discount: 10,
        schedule: schedule({ overrideRequiresRole: 'admin' }),
        role: 'cashier',
      }),
    ).toBe('override-role-required')
    expect(
      validateDiscount({
        gross: 1000,
        discount: 10,
        schedule: schedule({ overrideRequiresRole: 'admin' }),
        role: 'admin',
      }),
    ).toBeNull()
  })

  it('detects lifetime categories', () => {
    expect(isLifetimeCategory({ id: 1, name: 'Life', isLifetime: true })).toBe(true)
    expect(isLifetimeCategory({ id: 1, name: 'Life', validityRule: 'lifetime' })).toBe(true)
    expect(isLifetimeCategory(CATEGORY)).toBe(false)
  })
})

describe('member status derivation', () => {
  it('derives active/expired/lifetime and respects suspended', () => {
    expect(deriveMemberStatus(member(), '2025-06-01')).toBe('active')
    expect(deriveMemberStatus(member(), '2026-01-01')).toBe('expired')
    expect(deriveMemberStatus(member({ isLifetime: true }), '2026-01-01')).toBe('lifetime')
    expect(deriveMemberStatus(member({ membershipStatus: 'suspended' }), '2025-06-01')).toBe(
      'suspended',
    )
  })

  it('flags upcoming renewals and keeps the day count', () => {
    expect(memberStatusInfo(member({ validTo: '2025-12-31' }), '2025-12-10', 30)).toMatchObject({
      status: 'active',
      daysLeft: 21,
      expiringSoon: true,
    })
    expect(memberStatusInfo(member({ validTo: '2025-12-31' }), '2025-01-01', 30).expiringSoon).toBe(
      false,
    )
    expect(memberStatusInfo(member({ isLifetime: true }), '2025-01-01')).toMatchObject({
      status: 'lifetime',
      daysLeft: null,
      expiringSoon: false,
    })
  })

  it('renewal starts the day after expiry, or today when lapsed', () => {
    expect(renewalStart(member({ validTo: '2025-12-31' }), '2025-06-01')).toBe('2026-01-01')
    expect(renewalStart(member({ validTo: '2024-12-31' }), '2025-06-01')).toBe('2025-06-01')
  })
})

describe('membershipKpis', () => {
  it('counts active/expiring/expired from members and money from effective txns', () => {
    const members: MemberRecord[] = [
      member({ id: 1, validTo: '2025-12-31' }),
      member({ id: 2, validTo: '2025-12-15' }),
      member({ id: 3, validTo: '2024-12-31' }),
      member({ id: 4, isLifetime: true, membershipStatus: 'lifetime' }),
      member({ id: 5, membershipStatus: 'suspended' }),
    ]
    const transactions: MembershipTransaction[] = [
      txn({ id: 1, netAmount: 1000 }),
      txn({ id: 2, type: 'renewal', netAmount: 900 }),
      txn({ id: 3, status: 'draft', netAmount: 5000, type: 'new-registration' }),
    ]
    const kpis = membershipKpis(members, transactions, { today: '2025-12-01', upcomingDays: 30 })
    expect(kpis).toMatchObject({
      total: 5,
      active: 2,
      lifetime: 1,
      expired: 1,
      suspended: 1,
      upcomingRenewals: 2,
      newThisPeriod: 1,
      renewals: 1,
      feeCollected: 1900,
    })
  })

  it('filters by a period when asked', () => {
    const transactions = [
      txn({ id: 1, transactionDate: '2025-01-10', netAmount: 500 }),
      txn({ id: 2, transactionDate: '2025-07-10', netAmount: 700 }),
    ]
    const kpis = membershipKpis([], transactions, { from: '2025-07-01', to: '2025-07-31' })
    expect(kpis.feeCollected).toBe(700)
    expect(kpis.newThisPeriod).toBe(1)
  })
})

describe('filterMembers + categoryDistribution', () => {
  it('filters by category, status, centre and search text', () => {
    const members = [
      member({ id: 1, memberId: 'M-1', tenant: { id: 5 }, validTo: '2025-12-31' }),
      member({ id: 2, fullName: 'Sita', membershipCategory: { id: 3, name: 'Life' }, validTo: '2024-12-31' }),
    ]
    expect(filterMembers(members, { categoryId: '3' }).map((m) => m.id)).toEqual([2])
    expect(filterMembers(members, { status: 'expired', today: '2025-06-01' }).map((m) => m.id)).toEqual([2])
    expect(filterMembers(members, { centerId: '5' }).map((m) => m.id)).toEqual([1])
    expect(filterMembers(members, { query: 'sita' }).map((m) => m.id)).toEqual([2])
    expect(
      filterMembers(members, { expiringInDays: 30, today: '2025-12-10' }).map((m) => m.id),
    ).toEqual([1])
  })

  it('groups members by category with friendly names', () => {
    const members = [
      member({ id: 1 }),
      member({ id: 2 }),
      member({ id: 3, membershipCategory: { id: 3, name: 'Life' } }),
      member({ id: 4, membershipCategory: null, membershipType: null }),
    ]
    expect(categoryDistribution(members, [CATEGORY, { id: 3, name: 'Life' }])).toEqual([
      { categoryId: '2', name: 'General', count: 2 },
      { categoryId: '3', name: 'Life', count: 1 },
      { categoryId: 'unassigned', name: 'unassigned', count: 1 },
    ])
  })
})

describe('membership transaction lifecycle', () => {
  it('posts directly when approval is disabled', () => {
    expect(availableMembershipActions({ status: 'draft' })).toEqual(['post'])
  })

  it('walks submit → approve/reject → post when approval is enabled', () => {
    const ctx = { approvalEnabled: true }
    expect(availableMembershipActions({ status: 'draft', approvalStatus: 'draft' }, ctx)).toEqual([
      'submit',
    ])
    expect(availableMembershipActions({ status: 'draft', approvalStatus: 'submitted' }, ctx)).toEqual(
      ['approve', 'reject'],
    )
    expect(availableMembershipActions({ status: 'draft', approvalStatus: 'approved' }, ctx)).toEqual([
      'post',
    ])
  })

  it('offers reverse for posted and nothing for reversed', () => {
    expect(availableMembershipActions({ status: 'posted' })).toEqual(['reverse'])
    expect(availableMembershipActions({ status: 'reversed' })).toEqual([])
    expect(availableMembershipActions({ status: 'cancelled' })).toEqual([])
  })
})
