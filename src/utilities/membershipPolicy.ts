/**
 * Membership policy — pure, DB-free decision functions.
 *
 * Everything here is deterministic and side-effect free so the collection
 * hooks and endpoints can share one implementation, and so the business rules
 * (validity, overlap, fee resolution, discounts, deferral) are unit-testable
 * without a database.
 *
 * Conventions
 * -----------
 * - AD dates are the stored source of truth (`YYYY-MM-DD`). BS strings are
 *   mirrors: they are validated with `parseBsDate` from `bsDateUtils`, never
 *   converted to AD with a naive offset (a BS date entered on its own is
 *   rejected with a clear message rather than silently shifted).
 * - Periods are INCLUSIVE on both ends: a 12-month membership starting
 *   2026-01-01 ends on 2026-12-31, not 2027-01-01. A null end means
 *   "open ended / infinity" (lifetime).
 * - Adjacent periods do not overlap (end 2026-12-31, next start 2027-01-01);
 *   one shared day does.
 * - Money is 2dp (`round2`).
 */

import { parseBsDate } from '@/utilities/bsDateUtils'
import { round2, toNum } from '@/utilities/journalValidation'

/** Raised for invalid policy input. Message is safe to surface to the client. */
export class MembershipPolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MembershipPolicyError'
  }
}

const AD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86_400_000
const DAYS_PER_MONTH = 30.4375

/* ────────────────────────── relation helpers ────────────────────────── */

/**
 * Id of a relationship value (raw id, populated doc, or null).
 *
 * Postgres uses numeric primary keys, so numeric-looking ids are returned as
 * numbers: Payload's relationship validation rejects the string form of a
 * numeric id (`isValidID('23', 'number') === false`). Non-numeric ids (uuid /
 * text id configurations) stay strings.
 */
export function relationIdOf(value: unknown): string | number | null {
  let raw: unknown = value
  if (typeof raw === 'object' && raw !== null) raw = (raw as { id?: unknown }).id
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  const asString = String(raw)
  return /^\d+$/.test(asString) ? Number(asString) : asString
}

/** Tenant considered "org-wide" when the relationship is empty. */
export function isOrgWideSchedule(row: { tenant?: unknown }): boolean {
  return relationIdOf(row?.tenant) === null
}

/* ───────────────────────────── AD dates ─────────────────────────────── */

/** Parse a strict `YYYY-MM-DD` string as a UTC-midnight Date, or null. */
export function parseAdDateString(value: unknown): Date | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
  }
  if (typeof value !== 'string' || !value.trim()) return null
  const trimmed = value.trim()
  const match = AD_DATE_RE.exec(trimmed)
  if (!match) {
    // Tolerate full ISO timestamps (Payload date fields serialize to ISO).
    if (!trimmed.includes('T')) return null
    const parsed = new Date(trimmed)
    if (Number.isNaN(parsed.getTime())) return null
    return new Date(
      Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()),
    )
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  // Reject impossible calendar dates (2026-02-30 must not roll over to March).
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date
}

/** Format a Date as a UTC `YYYY-MM-DD` string. */
export function toAdDateString(value: Date): string {
  const y = value.getUTCFullYear()
  const m = String(value.getUTCMonth() + 1).padStart(2, '0')
  const d = String(value.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Parse an AD date (string or Date) and throw a clear error when invalid. */
export function requireAdDate(value: unknown, field = 'date'): Date {
  const parsed = parseAdDateString(value)
  if (!parsed) {
    throw new MembershipPolicyError(
      `Invalid ${field}: expected a calendar date in YYYY-MM-DD format.`,
    )
  }
  return parsed
}

/**
 * Validate a BS date string (`YYYY-MM-DD`). Returns the canonical string.
 * Throws `MembershipPolicyError` with a client-safe message when invalid.
 */
export function validateBsDateString(value: unknown, field = 'BS date'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new MembershipPolicyError(`Invalid ${field}: a date is required in YYYY-MM-DD format.`)
  }
  const parsed = parseBsDate(value.trim())
  if (!parsed) {
    throw new MembershipPolicyError(
      `Invalid ${field} "${value}": expected a Bikram Sambat date in YYYY-MM-DD format with month 01-12 and day 01-31.`,
    )
  }
  if (parsed.year < 1970 || parsed.year > 2200) {
    throw new MembershipPolicyError(
      `Invalid ${field} "${value}": BS year ${parsed.year} is outside the supported range 1970-2200.`,
    )
  }
  return `${parsed.year}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`
}

/** Non-throwing BS validation, for optional mirror fields. */
export function isValidBsDateString(value: unknown): boolean {
  try {
    if (value === null || value === undefined || value === '') return true
    validateBsDateString(value)
    return true
  } catch {
    return false
  }
}

/* ───────────────────────────── date maths ───────────────────────────── */

/** Add whole months in UTC, clamping the day to the target month's length. */
export function addMonths(value: Date, months: number): Date {
  if (!Number.isFinite(months) || months < 0) {
    throw new MembershipPolicyError('Months must be a non-negative number.')
  }
  const year = value.getUTCFullYear()
  const month = value.getUTCMonth()
  const day = value.getUTCDate()
  // Build the first of the target month, then clamp the original day.
  const target = new Date(Date.UTC(year, month + Math.trunc(months), 1))
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target
}

/** Add whole days in UTC. */
export function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + Math.trunc(days) * MS_PER_DAY)
}

/** Whole days between two UTC dates (b - a), using date parts only. */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY)
}

/** Inclusive day count of [from, to]. */
export function daysInclusive(from: Date, to: Date): number {
  return Math.max(0, daysBetween(from, to) + 1)
}

/* ─────────────────────────── validity window ────────────────────────── */

export type ValidityRule = 'fixed-months' | 'calendar-year' | 'lifetime'

export interface ComputeMembershipValidityInput {
  /** AD start date — the stored source of truth. */
  startDate?: string | Date | null
  /** BS mirror of the start date; validated, not converted. */
  startBs?: string | null
  /** Membership duration in months (fixed-months rule). */
  months?: number | string | null
  /** Lifetime memberships never expire. Wins over any rule. */
  isLifetime?: boolean | null
  validityRule?: ValidityRule | string | null
}

export interface MembershipValidity {
  /** AD start date, `YYYY-MM-DD`. */
  validFrom: string
  /** AD end date inclusive; null for lifetime. */
  validTo: string | null
  isLifetime: boolean
  validityRule: ValidityRule
  /** Duration used (null for lifetime). */
  months: number | null
  /** Canonical BS mirror when supplied/valid, else null. */
  validFromBs: string | null
}

/**
 * Compute a membership validity window.
 *
 * - `lifetime` (or `isLifetime`) → no end date.
 * - `fixed-months` → end = start + months - 1 day (inclusive periods).
 * - `calendar-year` → end = 31 December of the start date's AD year.
 *
 * An AD `startDate` is required: BS dates are stored as mirrors and are
 * validated, never converted with a naive offset.
 */
export function computeMembershipValidity(
  input: ComputeMembershipValidityInput,
): MembershipValidity {
  const rawRule = (input.validityRule ?? '').toString().trim()
  const rule: ValidityRule =
    input.isLifetime === true || rawRule === 'lifetime'
      ? 'lifetime'
      : rawRule === 'calendar-year'
        ? 'calendar-year'
        : 'fixed-months'

  const startBs =
    input.startBs === null || input.startBs === undefined || input.startBs === ''
      ? null
      : validateBsDateString(input.startBs, 'membership start date (BS)')

  if (input.startDate === null || input.startDate === undefined || input.startDate === '') {
    throw new MembershipPolicyError(
      'A membership start date (AD) is required to compute validity. ' +
        'The BS date is stored as a mirror and validated, not converted: pass both the AD start date and the BS mirror.',
    )
  }
  const start = requireAdDate(input.startDate, 'membership start date')

  if (rule === 'lifetime') {
    return {
      validFrom: toAdDateString(start),
      validTo: null,
      isLifetime: true,
      validityRule: 'lifetime',
      months: null,
      validFromBs: startBs,
    }
  }

  if (rule === 'calendar-year') {
    const end = new Date(Date.UTC(start.getUTCFullYear(), 11, 31))
    return {
      validFrom: toAdDateString(start),
      validTo: toAdDateString(end),
      isLifetime: false,
      validityRule: 'calendar-year',
      months: null,
      validFromBs: startBs,
    }
  }

  const months = Number(input.months)
  if (!Number.isFinite(months) || months <= 0) {
    throw new MembershipPolicyError(
      'A positive membership duration in months is required for a fixed-months membership.',
    )
  }
  if (!Number.isInteger(months)) {
    throw new MembershipPolicyError('Membership duration must be a whole number of months.')
  }
  if (months > 1200) {
    throw new MembershipPolicyError('Membership duration cannot exceed 1200 months (100 years).')
  }
  const end = addDays(addMonths(start, months), -1)
  return {
    validFrom: toAdDateString(start),
    validTo: toAdDateString(end),
    isLifetime: false,
    validityRule: 'fixed-months',
    months,
    validFromBs: startBs,
  }
}

/* ────────────────────────── overlap detection ───────────────────────── */

/** A period end of null / undefined / '' means infinity (open ended). */
export function periodsOverlap(
  aStart: string | Date | null | undefined,
  aEnd: string | Date | null | undefined,
  bStart: string | Date | null | undefined,
  bEnd: string | Date | null | undefined,
): boolean {
  const aFrom = requireAdDate(aStart, 'period start')
  const bFrom = requireAdDate(bStart, 'period start')
  const aTo = aEnd === null || aEnd === undefined || aEnd === '' ? null : requireAdDate(aEnd, 'period end')
  const bTo = bEnd === null || bEnd === undefined || bEnd === '' ? null : requireAdDate(bEnd, 'period end')
  if (aTo && aTo.getTime() < aFrom.getTime()) {
    throw new MembershipPolicyError('Invalid period: the end date is before the start date.')
  }
  if (bTo && bTo.getTime() < bFrom.getTime()) {
    throw new MembershipPolicyError('Invalid period: the end date is before the start date.')
  }
  // Overlap when each period starts on or before the other's (inclusive) end.
  if (aTo && bFrom.getTime() > aTo.getTime()) return false
  if (bTo && aFrom.getTime() > bTo.getTime()) return false
  return true
}

/* ──────────────────────── fee schedule resolution ───────────────────── */

export type FeeScheduleStatus = 'active' | 'superseded'

export interface FeeScheduleLike {
  id?: number | string | null
  category?: unknown
  tenant?: unknown
  effectiveFrom: string | Date
  effectiveTo?: string | Date | null
  fee?: number | string | null
  currency?: string | null
  durationMonths?: number | string | null
  allowDiscount?: boolean | null
  maxDiscountPct?: number | string | null
  allowOverride?: boolean | null
  overrideRequiresRole?: string[] | null
  approvalThreshold?: number | string | null
  status?: string | null
  notes?: string | null
}

export interface ResolveFeeScheduleInput {
  categoryId?: number | string | null
  tenantId?: number | string | null
  /** Effective date to resolve, AD `YYYY-MM-DD`. */
  date: string | Date
}

/** True when a schedule covers `date` (inclusive, `effectiveTo` null = open). */
export function scheduleIsEffectiveOn(row: FeeScheduleLike, date: string | Date): boolean {
  const at = requireAdDate(date, 'effective date')
  const from = parseAdDateString(row?.effectiveFrom)
  if (!from) return false
  if (at.getTime() < from.getTime()) return false
  const to = parseAdDateString(row?.effectiveTo)
  if (to && at.getTime() > to.getTime()) return false
  return true
}

/**
 * Resolve the schedule effective on `date` for a category:
 *   1. an active tenant-specific row for the requested tenant,
 *   2. else an active org-wide row (`tenant` null),
 *   3. else null.
 * When several rows qualify the latest `effectiveFrom` wins.
 */
export function resolveFeeSchedule<T extends FeeScheduleLike>(
  rows: readonly T[] | null | undefined,
  input: ResolveFeeScheduleInput,
): T | null {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const categoryId = relationIdOf(input.categoryId)
  const tenantId = relationIdOf(input.tenantId)
  const candidates = rows.filter((row) => {
    if (!row) return false
    if (row.status && row.status !== 'active') return false
    if (!scheduleIsEffectiveOn(row, input.date)) return false
    if (categoryId && relationIdOf(row.category) !== categoryId) return false
    return true
  })
  if (candidates.length === 0) return null

  const tenantScoped = tenantId
    ? candidates.filter((row) => relationIdOf(row.tenant) === tenantId)
    : []
  const pool = tenantScoped.length > 0
    ? tenantScoped
    : candidates.filter((row) => isOrgWideSchedule(row))

  if (pool.length === 0) return null
  return [...pool].sort(compareSchedulesNewestFirst)[0] ?? null
}

/** Newest effective schedule first; id is the deterministic tie-breaker. */
function compareSchedulesNewestFirst(a: FeeScheduleLike, b: FeeScheduleLike): number {
  const aFrom = parseAdDateString(a?.effectiveFrom)?.getTime() ?? 0
  const bFrom = parseAdDateString(b?.effectiveFrom)?.getTime() ?? 0
  if (aFrom !== bFrom) return bFrom - aFrom
  const aId = Number(a?.id ?? 0)
  const bId = Number(b?.id ?? 0)
  return bId - aId
}

/**
 * Validate a fee schedule row. Returns human-readable errors (empty = valid).
 * `existing` are the current rows used to reject overlapping ACTIVE schedules
 * for the same category + tenant scope.
 */
export function validateFeeSchedule(
  input: FeeScheduleLike & { id?: number | string | null },
  existing: readonly FeeScheduleLike[] = [],
): string[] {
  const errors: string[] = []

  const from = parseAdDateString(input?.effectiveFrom)
  if (!from) errors.push('Effective-from date is required and must be a valid calendar date.')
  const to =
    input?.effectiveTo === null || input?.effectiveTo === undefined || input?.effectiveTo === ''
      ? null
      : parseAdDateString(input.effectiveTo)
  if (
    input?.effectiveTo !== null &&
    input?.effectiveTo !== undefined &&
    input?.effectiveTo !== '' &&
    !to
  ) {
    errors.push('Effective-to date must be a valid calendar date.')
  }
  if (from && to && to.getTime() < from.getTime()) {
    errors.push('Effective-to date cannot be before the effective-from date.')
  }

  const fee = toNum(input?.fee)
  if (!Number.isFinite(fee)) errors.push('Fee must be a number.')
  else if (fee < 0) errors.push('Fee cannot be negative.')

  const duration = Number(input?.durationMonths)
  if (!Number.isFinite(duration) || duration <= 0) {
    errors.push('Duration (months) must be a positive number.')
  } else if (!Number.isInteger(duration)) {
    errors.push('Duration (months) must be a whole number.')
  }

  const maxDiscountPct = Number(input?.maxDiscountPct ?? 0)
  if (!Number.isFinite(maxDiscountPct) || maxDiscountPct < 0 || maxDiscountPct > 100) {
    errors.push('Maximum discount percent must be between 0 and 100.')
  }
  if (input?.allowDiscount === true && maxDiscountPct <= 0) {
    errors.push('Allow-discount is on but the maximum discount percent is 0.')
  }

  const status = input?.status ?? 'active'
  if (status !== 'active' && status !== 'superseded') {
    errors.push('Status must be active or superseded.')
  }

  if (from && status === 'active') {
    const categoryId = relationIdOf(input?.category)
    const tenantId = relationIdOf(input?.tenant)
    const candidate: FeeScheduleLike = {
      ...input,
      effectiveFrom: toAdDateString(from),
      effectiveTo: to ? toAdDateString(to) : null,
    }
    for (const row of existing) {
      if (!row || row.status === 'superseded') continue
      if (row.status !== undefined && row.status !== null && row.status !== 'active') continue
      if (String(row.id ?? '') === String(input?.id ?? '')) continue
      if (categoryId && relationIdOf(row.category) !== categoryId) continue
      if (relationIdOf(row.tenant) !== tenantId) continue // tenant-specific vs org-wide are separate scopes
      const rowFrom = parseAdDateString(row.effectiveFrom)
      if (!rowFrom) continue
      const rowTo = parseAdDateString(row.effectiveTo)
      if (!candidate.effectiveTo && !row.effectiveTo) {
        errors.push(
          'Another active schedule for this category and company has no end date — it would overlap. Supersede it or set an effective-to date.',
        )
        continue
      }
      try {
        if (
          periodsOverlap(
            candidate.effectiveFrom,
            candidate.effectiveTo,
            rowFrom,
            rowTo ? toAdDateString(rowTo) : null,
          )
        ) {
          errors.push(
            `Overlaps another active fee schedule (effective ${toAdDateString(rowFrom)} to ${
              rowTo ? toAdDateString(rowTo) : 'open-ended'
            }) for the same category and company. Set a non-overlapping effective period or supersede the old row.`,
          )
        }
      } catch {
        /* malformed existing rows are skipped */
      }
    }
  }

  return Array.from(new Set(errors))
}

/* ─────────────────────────── discounts / net ────────────────────────── */

export interface ComputeNetInput {
  gross: number | string | null | undefined
  discount?: number | string | null
  maxDiscountPct?: number | string | null
  /** True when the caller has already established an authorised override. */
  override?: boolean | null
  /** Actor (email) who authorised the override, recorded for the audit trail. */
  overrideAuthorisedBy?: string | null
  /** When false, any discount above zero is rejected. */
  allowDiscount?: boolean | null
}

export interface ComputeNetResult {
  gross: number
  discount: number
  net: number
  discountPct: number
  /** True when the discount exceeded the schedule limit and needs an override. */
  requiresOverride: boolean
  /** True when an override was applied (authorised discount above the limit). */
  overrideApplied: boolean
  errors: string[]
}

/**
 * Compute gross → discount → net for a membership fee.
 *
 * Order of enforcement:
 *  - discount must be ≥ 0 and ≤ gross;
 *  - a discount needs `allowDiscount` (schedule policy);
 *  - a discount above `maxDiscountPct` needs an authorised override
 *    (`override === true` AND `overrideAuthorisedBy` supplied);
 *  - net is always ≥ 0 and rounded to 2dp.
 */
export function computeNet(input: ComputeNetInput): ComputeNetResult {
  const errors: string[] = []
  const gross = round2(toNum(input?.gross))
  const discount = round2(toNum(input?.discount))
  const maxDiscountPct = toNum(input?.maxDiscountPct)
  const allowedByPolicy = input?.allowDiscount !== false

  if (!Number.isFinite(gross) || gross < 0) {
    errors.push('Gross fee must be zero or a positive amount.')
  }
  if (!Number.isFinite(discount) || discount < 0) {
    errors.push('Discount must be zero or a positive amount.')
  }
  if (discount > gross) {
    errors.push('Discount cannot exceed the gross fee.')
  }

  const discountPct = gross > 0 ? round2((discount / gross) * 100) : 0
  let requiresOverride = discountPct > maxDiscountPct + 1e-9
  let overrideApplied = false

  if (discount > 0 && !allowedByPolicy && !requiresOverride) {
    errors.push('This fee schedule does not allow discounts.')
  }

  if (requiresOverride) {
    const authorisedBy =
      typeof input?.overrideAuthorisedBy === 'string' ? input.overrideAuthorisedBy.trim() : ''
    if (input?.override !== true) {
      errors.push(
        `Discount of ${discountPct}% exceeds the allowed maximum of ${round2(maxDiscountPct)}%. ` +
          'An authorised override is required.',
      )
    } else if (!authorisedBy) {
      errors.push(
        'Discount override requires authorisation: an authorised approver must be recorded.',
      )
    } else {
      overrideApplied = true
      requiresOverride = false
    }
  }

  const net = round2(Math.max(0, gross - discount))
  if (net < 0) errors.push('Net amount cannot be negative.')

  return {
    gross,
    discount,
    net,
    discountPct,
    requiresOverride,
    overrideApplied,
    errors,
  }
}

/* ───────────────────────── deferral / recognition ───────────────────── */

export type DeferralPolicy = 'recognise-immediately' | 'defer'

export interface DeferralSplitInput {
  amount: number | string | null | undefined
  validFrom: string | Date | null | undefined
  validTo?: string | Date | null
  /** Recognition date; defaults to today. */
  asOfDate?: string | Date | null
  policy?: DeferralPolicy | string | null
  isLifetime?: boolean | null
}

export interface DeferralSplitResult {
  policy: DeferralPolicy
  recognised: number
  deferred: number
  /** Whole (rounded) months in the membership period; 0 when open ended. */
  totalMonths: number
  /** Months recognised as at `asOfDate` (2dp). */
  elapsedMonths: number
  remainingMonths: number
  /** Straight-line monthly recognition amount. */
  perMonth: number
}

/**
 * Straight-line split of a membership fee between recognised income and
 * deferred income at a point in time.
 *
 * `recognise-immediately` recognises everything. `defer` recognises the part
 * of the period that has elapsed by `asOfDate`, linearly by day, and defers
 * the rest. An open-ended (lifetime) period defers everything: there is no
 * schedule on which to release it.
 */
export function deferralSplit(input: DeferralSplitInput): DeferralSplitResult {
  const policy: DeferralPolicy = input?.policy === 'defer' ? 'defer' : 'recognise-immediately'
  const amount = round2(Math.max(0, toNum(input?.amount)))

  const empty: DeferralSplitResult = {
    policy,
    recognised: policy === 'defer' ? 0 : amount,
    deferred: policy === 'defer' ? amount : 0,
    totalMonths: 0,
    elapsedMonths: 0,
    remainingMonths: 0,
    perMonth: 0,
  }
  if (amount === 0) return empty
  if (policy !== 'defer') return empty

  const lifetime = input?.isLifetime === true
  const openEnded = lifetime || input?.validTo === null || input?.validTo === undefined || input?.validTo === ''
  if (openEnded) return empty

  const from = requireAdDate(input.validFrom, 'membership start date')
  const to = requireAdDate(input.validTo, 'membership end date')
  if (to.getTime() < from.getTime()) {
    throw new MembershipPolicyError('Invalid membership period: the end date is before the start date.')
  }

  const totalDays = daysInclusive(from, to)
  const totalMonths = Math.max(1, Math.round(totalDays / DAYS_PER_MONTH))
  const perMonth = round2(amount / totalMonths)

  const asOf =
    input?.asOfDate === null || input?.asOfDate === undefined || input?.asOfDate === ''
      ? parseAdDateString(new Date())
      : requireAdDate(input.asOfDate, 'recognition date')
  if (!asOf) throw new MembershipPolicyError('Invalid recognition date.')

  let elapsedDays = 0
  if (asOf.getTime() >= from.getTime()) {
    const recognisedThrough = asOf.getTime() > to.getTime() ? to : asOf
    elapsedDays = daysInclusive(from, recognisedThrough)
  }
  elapsedDays = Math.min(Math.max(0, elapsedDays), totalDays)

  const recognised = round2((amount * elapsedDays) / totalDays)
  const deferred = round2(Math.max(0, amount - recognised))
  const elapsedMonths = round2((totalMonths * elapsedDays) / totalDays)
  const remainingMonths = round2(Math.max(0, totalMonths - elapsedMonths))

  return {
    policy,
    recognised,
    deferred,
    totalMonths,
    elapsedMonths,
    remainingMonths,
    perMonth,
  }
}

/* ───────────────────────── membership status ────────────────────────── */

export type MembershipStatus = 'active' | 'expired' | 'suspended' | 'inactive' | 'lifetime'

/**
 * Derive the member status for a validity window at a point in time.
 * A suspended member stays suspended regardless of dates.
 */
export function deriveMembershipStatus(input: {
  validFrom?: string | Date | null
  validTo?: string | Date | null
  isLifetime?: boolean | null
  currentStatus?: MembershipStatus | string | null
  asOfDate?: string | Date | null
}): MembershipStatus {
  if (input?.currentStatus === 'suspended') return 'suspended'
  if (input?.isLifetime === true) return 'lifetime'

  const asOf =
    input?.asOfDate === null || input?.asOfDate === undefined || input?.asOfDate === ''
      ? parseAdDateString(new Date())
      : requireAdDate(input.asOfDate, 'status date')
  if (!asOf) return 'inactive'

  const from = parseAdDateString(input?.validFrom)
  if (!from || asOf.getTime() < from.getTime()) return 'inactive'
  const to = parseAdDateString(input?.validTo)
  if (to && asOf.getTime() > to.getTime()) return 'expired'
  return 'active'
}
