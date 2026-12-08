/* ================================================================
 * Membership domain helpers (pure — no React, no network).
 *
 * Encodes the membership contract once: validity math, overlap rules,
 * effective-dated fee resolution, discount policy, status derivation,
 * dashboard KPIs, register filtering and transaction lifecycle actions.
 * The server (`MembershipPolicy` / `membership-transactions`) is
 * authoritative; these helpers keep the SPA consistent with it and let
 * forms preview validity instantly.
 * ================================================================ */

import type { Document } from './types'

/* ── Contract vocabulary ────────────────────────────────────────── */

export const MEMBER_STATUSES = ['active', 'expired', 'suspended', 'inactive', 'lifetime'] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

export const MEMBERSHIP_TXN_TYPES = [
  'new-registration',
  'renewal',
  'lifetime',
  'adjustment',
  'reversal',
] as const
export type MembershipTxnType = (typeof MEMBERSHIP_TXN_TYPES)[number]

export const MEMBERSHIP_TXN_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'posted',
  'rejected',
  'reversed',
  'cancelled',
] as const
export type MembershipTxnStatus = (typeof MEMBERSHIP_TXN_STATUSES)[number]

export const MEMBERSHIP_ACTIONS = ['submit', 'approve', 'reject', 'post', 'reverse'] as const
export type MembershipAction = (typeof MEMBERSHIP_ACTIONS)[number]

export const VALIDITY_RULES = ['fixed-months', 'calendar-year', 'lifetime'] as const
export type ValidityRule = (typeof VALIDITY_RULES)[number]

/** Transaction statuses that actually grant membership (mirror server). */
export const EFFECTIVE_TXN_STATUSES: MembershipTxnStatus[] = ['approved', 'posted']

/* ── API shapes ─────────────────────────────────────────────────── */

export interface MembershipCategory {
  id: number | string
  code?: string
  name: string
  /** Legacy `fee` on the simple membership-types collection. */
  fee?: number
  periodMonths?: number
  durationMonths?: number
  isLifetime?: boolean
  orgWide?: boolean
  validityRule?: ValidityRule
  category?: string
  description?: string
  active?: boolean
}

export interface MembershipFeeSchedule {
  id: number | string
  category: number | MembershipCategory | string
  effectiveFrom: string
  effectiveTo?: string | null
  fee: number
  currency?: string
  durationMonths?: number
  isLifetime?: boolean
  allowDiscount?: boolean
  maxDiscountPct?: number
  allowOverride?: boolean
  overrideRequiresRole?: string | null
  approvalThreshold?: number | null
  status?: 'active' | 'inactive'
  notes?: string
  tenant?: number | string | null
}

export interface MembershipTransaction {
  id: number | string
  number?: string
  member: number | { id: number; fullName?: string; memberCode?: string; memberId?: string } | string
  category?: number | MembershipCategory | string | null
  feeSchedule?: number | MembershipFeeSchedule | null
  /** Server field (`membership-transactions.feeType`); `type` is the legacy alias. */
  feeType?: MembershipTxnType
  type?: MembershipTxnType
  status: MembershipTxnStatus
  memberCode?: string
  validFrom?: string
  validTo?: string | null
  isLifetime?: boolean
  paymentDate?: string
  paymentDateBs?: string
  transactionDate?: string
  /** Server fields (`grossFee`/`discount`); the `*Amount` names are the legacy aliases. */
  grossFee?: number
  discount?: number
  grossAmount?: number
  discountAmount?: number
  netAmount?: number
  paymentMethod?: 'cash' | 'bank' | 'cheque' | 'mobile-wallet' | 'online' | 'other'
  /** Server field `cashOrBank`; `settlementAccount` is the legacy alias. */
  cashOrBank?: number | { id: number } | null
  settlementAccount?: number | { id: number } | null
  referenceNo?: string
  receiptNumber?: string
  document?: number | { id: number; number?: string } | null
  narration?: string
  discountReason?: string
  overrideReason?: string
  submittedBy?: string
  submittedAt?: string
  approvedBy?: string
  approvedAt?: string
  rejectedBy?: string
  rejectedAt?: string
  rejectionReason?: string
  reversedBy?: string | number | { id: number } | null
  reversedAt?: string
  reversalReason?: string
  createdAt?: string
  /** Approval metadata when membership approval is enabled. */
  approvalStatus?: 'draft' | 'submitted' | 'approved' | 'rejected'
}

/** Member document as extended by the membership module. */
export interface MemberRecord {
  id: number | string
  memberId?: string
  memberCode?: string
  fullName: string
  email?: string
  phoneNumber?: string
  address?: string
  membershipType?: number | MembershipCategory | null
  membershipCategory?: number | MembershipCategory | null
  status?: string
  membershipStatus?: MemberStatus
  paymentStatus?: string
  joinedDate?: string
  validFrom?: string
  validTo?: string | null
  isLifetime?: boolean
  discountPct?: number
  tenant?: number | { id: number; name?: string } | null
  lastReceipt?: { id: number; number?: string } | null
}

/* ── Coercion / date helpers ────────────────────────────────────── */

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

export function relId(v: unknown): string | null {
  if (v == null || v === '') return null
  if (typeof v === 'object') {
    const id = (v as { id?: unknown }).id
    return id == null ? null : String(id)
  }
  return String(v)
}

export function relName(v: unknown, fallback = ''): string {
  if (v && typeof v === 'object') {
    const obj = v as { name?: unknown; fullName?: unknown; code?: unknown }
    const label = obj.name ?? obj.fullName ?? obj.code
    if (label != null && String(label) !== '') return String(label)
  }
  return fallback
}

/** `YYYY-MM-DD` from a date-only string or full ISO timestamp. */
export function dateOnly(v: unknown): string {
  if (v == null || v === '') return ''
  const s = String(v)
  return s.length >= 10 ? s.slice(0, 10) : s
}

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseIso(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return null
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  // Reject impossible dates (2025-02-30 would roll into March).
  if (date.getUTCMonth() !== Number(m[2]) - 1 || date.getUTCDate() !== Number(m[3])) return null
  return date
}

export function isValidIsoDate(iso: unknown): boolean {
  return typeof iso === 'string' && parseIso(iso) !== null
}

export function isoOf(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Add whole months, clamping the day to the target month's length. */
export function addMonths(iso: string, months: number): string {
  const date = parseIso(iso)
  if (!date) return ''
  const targetMonth = date.getUTCMonth() + Math.trunc(months)
  const year = date.getUTCFullYear() + Math.floor(targetMonth / 12)
  const month = ((targetMonth % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(date.getUTCDate(), lastDay)
  return isoOf(new Date(Date.UTC(year, month, day)))
}

/** Add days (can be negative). */
export function addDays(iso: string, days: number): string {
  const date = parseIso(iso)
  if (!date) return ''
  date.setUTCDate(date.getUTCDate() + Math.trunc(days))
  return isoOf(date)
}

export function isBefore(a: string, b: string): boolean {
  return Boolean(a && b) && a < b
}

/* ── Validity math ──────────────────────────────────────────────── */

export interface ValidityPreview {
  validFrom: string
  /** null = lifetime / no expiry. */
  validTo: string | null
  isLifetime: boolean
  durationMonths: number
  rule: ValidityRule
}

/**
 * Derive `validTo` for a grant starting at `validFrom`.
 *
 * - `fixed-months`: N months from the start date, inclusive — so 12 months
 *   from 2025-01-01 ends 2025-12-31.
 * - `calendar-year`: end of the AD calendar year containing the start.
 * - `lifetime` / `isLifetime`: never expires.
 */
export function computeValidity(input: {
  validFrom: string
  durationMonths?: number
  isLifetime?: boolean
  validityRule?: ValidityRule
}): ValidityPreview {
  const validFrom = dateOnly(input.validFrom)
  const rule: ValidityRule = input.isLifetime
    ? 'lifetime'
    : input.validityRule ?? 'fixed-months'
  const durationMonths = Math.max(0, Math.trunc(toNumber(input.durationMonths)))

  if (rule === 'lifetime') {
    return { validFrom, validTo: null, isLifetime: true, durationMonths, rule }
  }
  if (!isValidIsoDate(validFrom)) {
    return { validFrom, validTo: null, isLifetime: false, durationMonths, rule }
  }
  if (rule === 'calendar-year') {
    const year = Number(validFrom.slice(0, 4))
    return {
      validFrom,
      validTo: `${year}-12-31`,
      isLifetime: false,
      durationMonths,
      rule,
    }
  }
  const months = durationMonths > 0 ? durationMonths : 12
  return {
    validFrom,
    validTo: addDays(addMonths(validFrom, months), -1),
    isLifetime: false,
    durationMonths: months,
    rule,
  }
}

export interface MembershipPeriod {
  validFrom?: string
  validTo?: string | null
  isLifetime?: boolean
  status?: MembershipTxnStatus
}

/** Two membership periods overlap when their date ranges intersect
 *  (inclusive). Lifetime periods run to infinity. */
export function periodsOverlap(a: MembershipPeriod, b: MembershipPeriod): boolean {
  const aFrom = dateOnly(a.validFrom)
  const bFrom = dateOnly(b.validFrom)
  if (!aFrom || !bFrom) return false
  const aLifetime = Boolean(a.isLifetime) || !a.validTo
  const bLifetime = Boolean(b.isLifetime) || !b.validTo
  const aTo = aLifetime ? '9999-12-31' : dateOnly(a.validTo)
  const bTo = bLifetime ? '9999-12-31' : dateOnly(b.validTo)
  return aFrom <= bTo && bFrom <= aTo
}

/**
 * Returns a human error key when `candidate` overlaps an effective period,
 * or null when it is free. Only approved/posted transactions count.
 */
export function findOverlapError(
  existing: MembershipPeriod[],
  candidate: MembershipPeriod,
): string | null {
  if (!isValidIsoDate(dateOnly(candidate.validFrom))) return 'invalid-from'
  const effective = existing.filter(
    (p) => !p.status || EFFECTIVE_TXN_STATUSES.includes(p.status),
  )
  const clash = effective.find((p) => periodsOverlap(p, candidate))
  return clash ? 'overlap' : null
}

/* ── Fee schedules ──────────────────────────────────────────────── */

export interface ResolvedFee {
  schedule: MembershipFeeSchedule | null
  fee: number
  durationMonths: number
  isLifetime: boolean
  /** true when no schedule matched and the category's legacy fee was used. */
  fromCategoryFallback: boolean
}

/** Effective-dated fee resolution: the latest schedule whose window contains
 *  `date`; tenant-specific schedules beat org-wide ones on a tie. */
export function resolveFeeSchedule(
  schedules: MembershipFeeSchedule[],
  categoryId: string | number | null,
  date: string,
  opts: { tenantId?: string | number | null; category?: MembershipCategory | null } = {},
): ResolvedFee {
  const day = dateOnly(date)
  const cat = categoryId == null ? null : String(categoryId)
  const matches = schedules.filter((s) => {
    if ((s.status ?? 'active') !== 'active') return false
    if (s.category != null && relId(s.category) !== null && relId(s.category) !== cat) return false
    if (s.effectiveFrom && dateOnly(s.effectiveFrom) > day) return false
    const to = dateOnly(s.effectiveTo)
    if (to && day > to) return false
    return true
  })
  const rank = (s: MembershipFeeSchedule) => {
    const tenantMatch =
      opts.tenantId != null && s.tenant != null && String(s.tenant) === String(opts.tenantId) ? 1 : 0
    return [tenantMatch, dateOnly(s.effectiveFrom)] as const
  }
  matches.sort((a, b) => {
    const [ta, fa] = rank(a)
    const [tb, fb] = rank(b)
    if (ta !== tb) return tb - ta
    return fb.localeCompare(fa)
  })
  const schedule = matches[0] ?? null
  if (schedule) {
    return {
      schedule,
      fee: round2(toNumber(schedule.fee)),
      durationMonths: Math.max(0, Math.trunc(toNumber(schedule.durationMonths))),
      isLifetime: Boolean(schedule.isLifetime),
      fromCategoryFallback: false,
    }
  }
  const category = opts.category ?? null
  return {
    schedule: null,
    fee: round2(toNumber(category?.fee)),
    durationMonths: Math.max(
      0,
      Math.trunc(toNumber(category?.durationMonths ?? category?.periodMonths)),
    ),
    isLifetime: Boolean(category?.isLifetime),
    fromCategoryFallback: true,
  }
}

/* ── Pricing + discount policy ─────────────────────────────────── */

export function computeNetAmount(gross: unknown, discount: unknown): number {
  const g = round2(Math.max(0, toNumber(gross)))
  const d = round2(Math.max(0, toNumber(discount)))
  return round2(Math.max(0, g - d))
}

export interface DiscountCheckInput {
  gross: number
  discount: number
  schedule?: MembershipFeeSchedule | null
  /** Role code of the operator, matched against overrideRequiresRole. */
  role?: string | null
}

/** Returns an i18n key for the blocking reason, or null when allowed. */
export function validateDiscount(input: DiscountCheckInput): string | null {
  const gross = round2(toNumber(input.gross))
  const discount = round2(toNumber(input.discount))
  if (discount < 0) return 'discount-negative'
  if (discount > gross) return 'discount-exceeds-fee'
  if (discount === 0) return null

  const schedule = input.schedule ?? null
  const pct = gross > 0 ? (discount / gross) * 100 : 0
  if (schedule && schedule.allowDiscount === false) return 'discount-not-allowed'
  if (schedule && schedule.maxDiscountPct != null && pct > toNumber(schedule.maxDiscountPct) + 1e-9) {
    return 'discount-exceeds-max'
  }
  const needsOverride = Boolean(schedule && schedule.allowOverride === false)
  const overrideRole = schedule?.overrideRequiresRole
  if (overrideRole && String(input.role ?? '') !== String(overrideRole)) return 'override-role-required'
  if (needsOverride && !input.role) return 'override-not-allowed'
  return null
}

/** Lifetime grants cannot be renewed or discounted into a normal renewal. */
export function isLifetimeCategory(category: MembershipCategory | null | undefined): boolean {
  return Boolean(category?.isLifetime) || category?.validityRule === 'lifetime'
}

/* ── Status derivation ─────────────────────────────────────────── */

export function daysUntil(iso: string, today: string = todayIso()): number {
  const from = parseIso(dateOnly(today))
  const to = parseIso(dateOnly(iso))
  if (!from || !to) return Number.POSITIVE_INFINITY
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

/** Status shown in the UI, derived from validity unless explicitly suspended. */
export function deriveMemberStatus(member: MemberRecord, today: string = todayIso()): MemberStatus {
  const explicit = member.membershipStatus
  if (explicit === 'suspended' || explicit === 'inactive') return explicit
  if (member.isLifetime || explicit === 'lifetime' || !member.validTo) return 'lifetime'
  const validTo = dateOnly(member.validTo)
  if (!validTo) return explicit ?? 'inactive'
  return daysUntil(validTo, today) < 0 ? 'expired' : 'active'
}

export interface MemberStatusInfo {
  status: MemberStatus
  /** Days remaining (>0) or days overdue (<0); null for lifetime/unknown. */
  daysLeft: number | null
  expiringSoon: boolean
}

export function memberStatusInfo(
  member: MemberRecord,
  today: string = todayIso(),
  upcomingDays = 30,
): MemberStatusInfo {
  const status = deriveMemberStatus(member, today)
  if (status === 'lifetime' || !member.validTo) {
    return { status, daysLeft: null, expiringSoon: false }
  }
  const daysLeft = daysUntil(dateOnly(member.validTo), today)
  return {
    status,
    daysLeft,
    expiringSoon: status === 'active' && daysLeft >= 0 && daysLeft <= upcomingDays,
  }
}

/* ── Dashboard KPIs ─────────────────────────────────────────────── */

export interface MembershipKpis {
  total: number
  active: number
  lifetime: number
  expired: number
  suspended: number
  newThisPeriod: number
  renewals: number
  upcomingRenewals: number
  feeCollected: number
  outstanding: number
}

export interface MembershipKpiOptions {
  /** Inclusive period for "new" / "renewal" counts (defaults: all time). */
  from?: string
  to?: string
  today?: string
  upcomingDays?: number
}

/**
 * Dashboard KPIs. Money comes from posted/approved membership transactions
 * only, never from draft rows — the accounting view must match the ledger.
 */
export function membershipKpis(
  members: MemberRecord[],
  transactions: MembershipTransaction[],
  opts: MembershipKpiOptions = {},
): MembershipKpis {
  const today = dateOnly(opts.today) || todayIso()
  const upcomingDays = opts.upcomingDays ?? 30
  const inRange = (iso: string) => {
    const d = dateOnly(iso)
    if (!d) return true
    if (opts.from && d < opts.from) return false
    if (opts.to && d > opts.to) return false
    return true
  }
  const effective = transactions.filter((t) =>
    EFFECTIVE_TXN_STATUSES.includes(t.status),
  )

  let active = 0
  let lifetime = 0
  let expired = 0
  let suspended = 0
  let upcoming = 0
  for (const m of members) {
    const info = memberStatusInfo(m, today, upcomingDays)
    if (info.status === 'lifetime') lifetime += 1
    else if (info.status === 'active') {
      active += 1
      if (info.expiringSoon) upcoming += 1
    } else if (info.status === 'expired') expired += 1
    else if (info.status === 'suspended') suspended += 1
  }

  const txnDate = (t: MembershipTransaction) =>
    dateOnly(t.paymentDate) || dateOnly(t.transactionDate) || dateOnly(t.createdAt) || dateOnly(t.validFrom)
  const newThisPeriod = effective.filter(
    (t) => (t.feeType ?? t.type) === 'new-registration' && inRange(txnDate(t)),
  ).length
  const renewals = effective.filter((t) => (t.feeType ?? t.type) === 'renewal' && inRange(txnDate(t))).length
  const feeCollected = round2(
    effective
      .filter((t) => inRange(txnDate(t)))
      .reduce((s, t) => s + round2(toNumber(t.netAmount ?? t.grossFee ?? t.grossAmount)), 0),
  )

  const memberById = new Map(members.map((m) => [String(m.id), m]))
  const outstanding = round2(
    members.reduce((s, m) => {
      if (m.paymentStatus !== 'unpaid' && m.paymentStatus !== 'overdue') return s
      const cat = (m.membershipCategory ?? m.membershipType) as MembershipCategory | null
      return s + round2(toNumber(cat?.fee))
    }, 0),
  )

  return {
    total: members.length,
    active,
    lifetime,
    expired,
    suspended,
    newThisPeriod,
    renewals,
    upcomingRenewals: upcoming,
    feeCollected,
    outstanding: memberById.size ? outstanding : 0,
  }
}

/* ── Register filters ──────────────────────────────────────────── */

export interface MemberFilters {
  query?: string
  categoryId?: string | 'all'
  status?: MemberStatus | 'all'
  centerId?: string | 'all'
  paymentStatus?: string
  expiringInDays?: number | null
  today?: string
}

export function filterMembers(members: MemberRecord[], filters: MemberFilters): MemberRecord[] {
  const q = (filters.query ?? '').trim().toLowerCase()
  const today = filters.today ?? todayIso()
  return members.filter((m) => {
    if (filters.categoryId && filters.categoryId !== 'all') {
      const cat = relId(m.membershipCategory) ?? relId(m.membershipType)
      if (cat !== filters.categoryId) return false
    }
    if (filters.status && filters.status !== 'all') {
      if (deriveMemberStatus(m, today) !== filters.status) return false
    }
    if (filters.centerId && filters.centerId !== 'all') {
      if (relId(m.tenant) !== filters.centerId) return false
    }
    if (filters.paymentStatus && filters.paymentStatus !== 'all' && m.paymentStatus !== filters.paymentStatus) {
      return false
    }
    if (filters.expiringInDays != null) {
      const info = memberStatusInfo(m, today, filters.expiringInDays)
      if (!info.expiringSoon) return false
    }
    if (q) {
      const hay = `${m.fullName} ${m.memberId ?? ''} ${m.memberCode ?? ''} ${m.email ?? ''} ${m.phoneNumber ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export interface CategoryCount {
  categoryId: string
  name: string
  count: number
}

export function categoryDistribution(
  members: MemberRecord[],
  categories: MembershipCategory[],
): CategoryCount[] {
  const nameById = new Map(categories.map((c) => [String(c.id), c.name]))
  const map = new Map<string, number>()
  for (const m of members) {
    const id = relId(m.membershipCategory) ?? relId(m.membershipType) ?? 'unassigned'
    map.set(id, (map.get(id) ?? 0) + 1)
  }
  return [...map.entries()]
    .map(([categoryId, count]) => ({
      categoryId,
      name: nameById.get(categoryId) ?? categoryId,
      count,
    }))
    .sort((a, b) => b.count - a.count)
}

/** Next renewal start: the day after the current expiry, or today when the
 *  membership has already lapsed (no retroactive overlapping renewal). */
export function renewalStart(member: MemberRecord, today: string = todayIso()): string {
  const validTo = dateOnly(member.validTo)
  if (!validTo || validTo < dateOnly(today)) return dateOnly(today)
  return addDays(validTo, 1)
}

/* ── Transaction lifecycle ─────────────────────────────────────── */

export interface MembershipActionContext {
  approvalEnabled?: boolean
  canSubmit?: boolean
  canApprove?: boolean
  canPost?: boolean
  canReverse?: boolean
}

export function availableMembershipActions(
  txn: Pick<MembershipTransaction, 'status'> & {
    approvalStatus?: MembershipTransaction['approvalStatus']
  },
  ctx: MembershipActionContext = {},
): MembershipAction[] {
  const {
    approvalEnabled = false,
    canSubmit = true,
    canApprove = true,
    canPost = true,
    canReverse = true,
  } = ctx
  if (txn.status === 'posted') return canReverse ? ['reverse'] : []
  if (txn.status === 'reversed' || txn.status === 'cancelled') return []
  if (!approvalEnabled) return canPost ? ['post'] : []
  const approval = txn.approvalStatus ?? txn.status
  if (approval === 'draft' || approval === 'rejected') return canSubmit ? ['submit'] : []
  if (approval === 'submitted') return canApprove ? ['approve', 'reject'] : []
  if (approval === 'approved') return canPost ? ['post'] : []
  return []
}

export function membershipStatusLabel(txn: Pick<MembershipTransaction, 'status'>): string {
  return String(txn.status)
}

/** Effective receipt document (membership receipts are documents). */
export type MembershipReceiptDoc = Document & {
  membershipTransaction?: number | { id: number } | null
  member?: number | { id: number; fullName?: string } | null
}
