/**
 * Membership transaction lifecycle service.
 *
 * Shared by the `membership-transactions` endpoints and by the member-facing
 * endpoints (`/pay-fee`, `/renew`, `/membership-history`). Keeping the
 * create → submit → approve → post → reverse pipeline in one place means every
 * caller goes through the same server-side rules, the same posting engine and
 * the same member-validity update.
 *
 * All new collection slugs are accessed through `any`-typed handles until
 * `payload-types.ts` is regenerated with the new collections.
 */

import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { postDocument, voidPostedDocument } from '@/collections/Documents'
import { resolveTransactionFiscalYear } from '@/utilities/fiscalPeriod'
import { round2, toNum } from '@/utilities/journalValidation'
import {
  MembershipPolicyError,
  computeMembershipValidity,
  deferralSplit,
  deriveMembershipStatus,
  parseAdDateString,
  periodsOverlap,
  relationIdOf,
  resolveFeeSchedule,
  toAdDateString,
  validateBsDateString,
  type FeeScheduleLike,
  type MembershipStatus,
} from '@/utilities/membershipPolicy'
import { isIllakaUser, userTenantId } from '@/access/tenantScoped'
import { ValidationError } from 'payload'

type Any = any

export type MembershipFeeType = 'new-registration' | 'renewal' | 'lifetime' | 'other'
export type MembershipTransactionStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'posted'
  | 'rejected'
  | 'reversed'
  | 'cancelled'

export const MEMBERSHIP_TRANSACTION_STATUSES: { label: string; value: MembershipTransactionStatus }[] = [
  { label: 'Draft', value: 'draft' },
  { label: 'Submitted', value: 'submitted' },
  { label: 'Approved', value: 'approved' },
  { label: 'Posted', value: 'posted' },
  { label: 'Rejected', value: 'rejected' },
  { label: 'Reversed', value: 'reversed' },
  { label: 'Cancelled', value: 'cancelled' },
]

export const MEMBERSHIP_FEE_TYPES: { label: string; value: MembershipFeeType }[] = [
  { label: 'New registration', value: 'new-registration' },
  { label: 'Renewal', value: 'renewal' },
  { label: 'Lifetime', value: 'lifetime' },
  { label: 'Other', value: 'other' },
]

export const MEMBERSHIP_PAYMENT_METHODS = [
  { label: 'Cash', value: 'cash' },
  { label: 'Bank', value: 'bank' },
  { label: 'Cheque', value: 'cheque' },
  { label: 'Mobile wallet', value: 'mobile-wallet' },
  { label: 'Other', value: 'other' },
] as const

/** Allowed status transitions for the server-side lifecycle. */
export const MEMBERSHIP_STATUS_TRANSITIONS: Record<MembershipTransactionStatus, MembershipTransactionStatus[]> = {
  draft: ['submitted', 'posted', 'cancelled', 'rejected'],
  submitted: ['approved', 'posted', 'rejected', 'cancelled', 'draft'],
  approved: ['posted', 'rejected', 'cancelled'],
  posted: ['reversed'],
  rejected: [],
  reversed: [],
  cancelled: [],
}

export function isTerminalStatus(status: string): boolean {
  return ['rejected', 'reversed', 'cancelled'].includes(status)
}

export function isOpenStatus(status: string): boolean {
  return ['draft', 'submitted', 'approved', 'posted'].includes(status)
}

/* ─────────────────────────────── actors ─────────────────────────────── */

export interface MembershipActor {
  email: string
  role: string
  id?: number | string | null
}

export function actorOf(req: Any): MembershipActor {
  const user = req?.user ?? {}
  return {
    email: String(user.email ?? ''),
    role: String(user.role ?? ''),
    id: user.id ?? null,
  }
}

export function actorLabel(actor: MembershipActor): string {
  return actor.email || 'system'
}

const CENTRAL_OVERRIDE_ROLES = new Set(['super-admin', 'admin', 'central-treasurer'])

/** True when a role may authorise a fee/discount override for this schedule. */
export function canAuthoriseOverride(
  role: string | null | undefined,
  schedule?: { overrideRequiresRole?: string[] | null; allowOverride?: boolean | null } | null,
): boolean {
  const r = String(role ?? '')
  if (CENTRAL_OVERRIDE_ROLES.has(r)) return true
  const allowed = Array.isArray(schedule?.overrideRequiresRole) ? schedule!.overrideRequiresRole! : []
  if (allowed.length > 0) return allowed.includes(r)
  // No role list configured anywhere: only the central roles may override.
  return false
}

/* ────────────────────────────── settings ────────────────────────────── */

export interface MembershipPolicySettings {
  membershipApprovalEnabled: boolean
  deferralPolicy: 'recognise-immediately' | 'defer'
  membershipFeeIncomeAccount?: number | string | null
  deferredMembershipIncomeAccount?: number | string | null
  membershipDiscountAccount?: number | string | null
}

export const DEFAULT_MEMBERSHIP_SETTINGS: MembershipPolicySettings = {
  membershipApprovalEnabled: false,
  deferralPolicy: 'recognise-immediately',
}

/** Read the membership policy group defensively (older installs lack it). */
export async function loadMembershipSettings(payload: Any): Promise<MembershipPolicySettings> {
  try {
    const settings = (await (payload as Any).findGlobal({
      slug: 'billing-settings',
      depth: 0,
      overrideAccess: true,
    })) as Any
    const group = settings?.membershipPolicy ?? {}
    return {
      membershipApprovalEnabled: Boolean(group.membershipApprovalEnabled),
      deferralPolicy: group.deferralPolicy === 'defer' ? 'defer' : 'recognise-immediately',
      membershipFeeIncomeAccount: group.membershipFeeIncomeAccount ?? settings?.membershipFeeAccount ?? null,
      deferredMembershipIncomeAccount: group.deferredMembershipIncomeAccount ?? null,
      membershipDiscountAccount: group.membershipDiscountAccount ?? null,
    }
  } catch {
    return { ...DEFAULT_MEMBERSHIP_SETTINGS }
  }
}

async function loadBillingSettings(payload: Any): Promise<Any> {
  try {
    return (await (payload as Any).findGlobal({
      slug: 'billing-settings',
      depth: 0,
      overrideAccess: true,
    })) as Any
  } catch {
    return null
  }
}

/* ─────────────────────────────── errors ─────────────────────────────── */

export function membershipError(message: string, status = 400): Error {
  const error: Any = new Error(message)
  error.statusCode = status
  return error
}

export function membershipValidationError(message: string, path = 'status'): ValidationError {
  return new ValidationError({
    collection: 'membership-transactions',
    errors: [{ message, path }],
  })
}

/* ───────────────────────────── queries/helpers ──────────────────────── */

export async function loadMember(payload: Any, id: number | string): Promise<Any> {
  const member = await (payload as Any).findByID({
    collection: 'members',
    id,
    depth: 0,
    overrideAccess: true,
  })
  if (!member) throw membershipError('Member not found.', 404)
  return member
}

export async function loadMembershipCategory(payload: Any, id: number | string): Promise<Any> {
  const category = await (payload as Any).findByID({
    collection: 'membership-types',
    id,
    depth: 0,
    overrideAccess: true,
  })
  if (!category) throw membershipError('Membership category not found.', 404)
  return category
}

/** Category relationship on a member (new field first, legacy fallback). */
export function memberCategoryId(member: Any): string | number | null {
  return relationIdOf(member?.membershipCategory ?? member?.membershipType)
}

/** First day a renewal may start: the day after the current expiry, else today. */
export function nextRenewalStart(member: Any, today: string): string {
  const validTo = parseAdDateString(member?.validTo ?? member?.renewalDate)
  const start = parseAdDateString(today)
  if (!validTo || !start) return today
  if (validTo.getTime() >= start.getTime()) {
    return toAdDateString(new Date(validTo.getTime() + 86_400_000))
  }
  return today
}

/** True when the member currently holds a live (non-expired) membership. */
export function memberIsCurrent(member: Any, asOfDate?: string): boolean {
  const asOf = parseAdDateString(asOfDate ?? new Date().toISOString())
  const from = parseAdDateString(member?.validFrom)
  if (!asOf || !from) {
    const to = parseAdDateString(member?.validTo ?? member?.renewalDate)
    return Boolean(to && asOf && asOf.getTime() <= to.getTime())
  }
  if (member?.membershipStatus === 'lifetime' || member?.membershipStatus === 'active') {
    const to = parseAdDateString(member?.validTo ?? member?.renewalDate)
    return !to || asOf.getTime() <= to.getTime()
  }
  const to = parseAdDateString(member?.validTo ?? member?.renewalDate)
  return asOf.getTime() >= from.getTime() && (!to || asOf.getTime() <= to.getTime())
}

/**
 * Find (or create) the accounting party that backs a member's receipts. The
 * documents module requires a party on membership receipts; parties are keyed
 * by email/name inside the same company so repeated fees reuse one ledger
 * identity instead of inventing a new party per receipt.
 */
export async function ensureMemberParty(payload: Any, member: Any): Promise<string | number | null> {
  const email = String(member?.email ?? '').trim()
  const name = String(member?.fullName ?? '').trim()
  const tenantId = relationIdOf(member?.tenant)
  if (!email && !name) return null
  try {
    const where: Any = { and: [] }
    if (email) where.and.push({ email: { equals: email } })
    else where.and.push({ name: { equals: name } })
    if (tenantId) where.and.push({ tenant: { equals: tenantId } })
    const found = (await (payload as Any).find({
      collection: 'parties',
      where,
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })) as Any
    const existing = relationIdOf(found?.docs?.[0]?.id)
    if (existing) return existing

    const created = (await (payload as Any).create({
      collection: 'parties',
      data: {
        type: 'customer',
        name: name || email,
        ...(email ? { email } : {}),
        ...(String(member?.phoneNumber ?? '').trim() ? { phone: String(member.phoneNumber).trim() } : {}),
        ...(tenantId ? { tenant: tenantId } : {}),
      },
      overrideAccess: true,
      depth: 0,
    })) as Any
    return relationIdOf(created?.id)
  } catch {
    return null
  }
}

/** Active fee schedule effective on `date`, tenant-specific first. */
export async function findActiveFeeSchedule(
  payload: Any,
  args: { categoryId: number | string | null | undefined; tenantId: number | string | null | undefined; date: string },
): Promise<FeeScheduleLike | null> {
  const categoryId = relationIdOf(args.categoryId)
  if (!categoryId) return null
  const tenantId = relationIdOf(args.tenantId)
  try {
    const tenantClause = tenantId
      ? {
          or: [
            { tenant: { equals: tenantId } },
            { tenant: { exists: false } },
          ],
        }
      : { tenant: { exists: false } }
    const res = (await (payload as Any).find({
      collection: 'membership-fee-schedules',
      where: {
        and: [
          { category: { equals: categoryId } },
          { status: { equals: 'active' } },
          tenantClause,
        ],
      },
      limit: 200,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })) as Any
    return resolveFeeSchedule(res?.docs ?? [], { categoryId, tenantId, date: args.date })
  } catch {
    return null
  }
}

/** Existing approved/posted transactions that conflict with a period. */
export async function findPeriodConflict(
  payload: Any,
  args: {
    memberId: number | string
    validFrom: string
    validTo: string | null
    isLifetime: boolean
    excludeId?: number | string | null
  },
): Promise<{ transaction: Any; message: string } | null> {
  const res = (await (payload as Any).find({
    collection: 'membership-transactions',
    where: {
      and: [
        { member: { equals: args.memberId } },
        { status: { in: ['approved', 'posted'] } },
        ...(args.excludeId ? [{ id: { not_equals: args.excludeId } }] : []),
      ],
    },
    limit: 200,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })) as Any

  for (const row of res?.docs ?? []) {
    const rowIsLifetime = Boolean(row?.isLifetime) || row?.feeType === 'lifetime'
    const rowFrom = parseAdDateString(row?.validFrom)
    const rowTo = parseAdDateString(row?.validTo)
    if (!rowFrom) continue
    const label = row?.receiptNumber || `TX #${row?.id}`
    if (args.isLifetime) {
      return {
        transaction: row,
        message: `Member already has an approved/posted membership transaction (${label}, ${toAdDateString(rowFrom)} to ${rowTo ? toAdDateString(rowTo) : 'lifetime'}). Record a lifetime membership only after reversing or waiting for the current membership to lapse.`,
      }
    }
    if (rowIsLifetime) {
      return {
        transaction: row,
        message: `Member already holds a lifetime membership (${label}). A new membership period cannot be added on top of it.`,
      }
    }
    let overlaps = false
    try {
      overlaps = periodsOverlap(
        args.validFrom,
        args.validTo,
        toAdDateString(rowFrom),
        rowTo ? toAdDateString(rowTo) : null,
      )
    } catch {
      overlaps = false
    }
    if (overlaps) {
      return {
        transaction: row,
        message: `The membership period ${args.validFrom} to ${args.validTo ?? 'open-ended'} overlaps an existing approved/posted transaction (${label}, ${toAdDateString(rowFrom)} to ${rowTo ? toAdDateString(rowTo) : 'open-ended'}). Reverse it or change the new period.`,
      }
    }
  }
  return null
}

export async function findTransactionByIdempotencyKey(
  payload: Any,
  args: { tenantId: number | string | null | undefined; key: string | null | undefined },
): Promise<Any | null> {
  const key = String(args.key ?? '').trim()
  const tenantId = relationIdOf(args.tenantId)
  if (!key || !tenantId) return null
  const res = (await (payload as Any).find({
    collection: 'membership-transactions',
    where: { and: [{ tenant: { equals: tenantId } }, { idempotencyKey: { equals: key } }] },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })) as Any
  return res?.docs?.[0] ?? null
}

/**
 * Ensure the member has a member code, generating one deterministically from
 * the highest existing id. Legacy members predate the field; without a code a
 * receipt cannot be issued, so the renewal/pay-fee flows fill it in first.
 */
export async function ensureMemberCode(payload: Any, member: Any): Promise<string> {
  const existing = String(member?.memberCode ?? '').trim()
  if (existing) return existing
  let next = 1
  try {
    const res = (await (payload as Any).find({
      collection: 'members',
      sort: '-id',
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })) as Any
    next = Number(res?.docs?.[0]?.id ?? 0) + 1
  } catch {
    next = Date.now() % 100000
  }
  const code = `MEM-${String(next).padStart(5, '0')}`
  await (payload as Any).update({
    collection: 'members',
    id: member.id,
    data: { memberCode: code },
    overrideAccess: true,
  })
  return code
}

/* ───────────────────────────── create ───────────────────────────────── */

export interface CreateMembershipTransactionInput {
  member: number | string
  category?: number | string | null
  feeType?: MembershipFeeType
  paymentDate?: string
  paymentDateBs?: string | null
  validFrom?: string | null
  validTo?: string | null
  isLifetime?: boolean
  paymentMethod?: string
  cashOrBank?: number | string | null
  referenceNo?: string | null
  narration?: string | null
  idempotencyKey?: string | null
  /** Explicit gross fee (authorised override path). */
  grossFee?: number | null
  grossFeeOverride?: boolean
  grossFeeOverrideReason?: string | null
  grossFeeOverrideAuthorisedBy?: string | null
  discount?: number
  discountReason?: string | null
  overrideApplied?: boolean
  overrideAuthorisedBy?: string | null
  status?: 'draft' | 'submitted'
  tenant?: number | string | null
  fiscalYear?: number | string | null
}

export interface CreateMembershipTransactionResult {
  transaction: Any
  duplicate: boolean
}

/**
 * Create a membership transaction. Business validation (fee resolution,
 * validity, overlap, discount, idempotency, fiscal year) lives in the
 * collection `beforeValidate` hook so it also protects admin/API writes; this
 * function resolves the caller context and the member-specific defaults.
 */
export async function createMembershipTransaction(
  payload: Any,
  req: Any,
  input: CreateMembershipTransactionInput,
): Promise<CreateMembershipTransactionResult> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'create',
  })

  const member = await loadMember(payload, input.member)
  const categoryId = relationIdOf(input.category) ?? memberCategoryId(member)
  if (!categoryId) {
    throw membershipError(
      'The member has no membership category. Assign a membership type before charging a fee.',
      400,
    )
  }
  const tenantId =
    relationIdOf(input.tenant) ??
    (isIllakaUser(req?.user) ? relationIdOf(userTenantId(req.user)) : null) ??
    relationIdOf(member.tenant)
  if (!tenantId) {
    throw membershipError('A company (illaka) is required for a membership transaction.', 400)
  }

  const idempotencyKey = String(input.idempotencyKey ?? '').trim() || null
  if (idempotencyKey) {
    const existing = await findTransactionByIdempotencyKey(payload, { tenantId, key: idempotencyKey })
    if (existing) return { transaction: existing, duplicate: true }
  }

  const memberCode = await ensureMemberCode(payload, member)
  const today = toAdDateString(parseAdDateString(new Date().toISOString())!)
  const paymentDate = String(input.paymentDate ?? today).slice(0, 10)
  const feeType: MembershipFeeType = input.feeType ?? 'renewal'
  const category = await loadMembershipCategory(payload, categoryId)

  const data: Any = {
    member: relationIdOf(input.member),
    memberCode,
    category: categoryId,
    feeType,
    paymentDate,
    validFrom: input.validFrom ?? today,
    paymentMethod: input.paymentMethod ?? 'bank',
    status: input.status ?? 'draft',
    tenant: tenantId,
  }
  if (input.paymentDateBs) data.paymentDateBs = input.paymentDateBs
  if (input.validTo !== undefined) data.validTo = input.validTo
  if (input.isLifetime !== undefined) data.isLifetime = input.isLifetime
  if (input.cashOrBank) data.cashOrBank = relationIdOf(input.cashOrBank)
  if (input.referenceNo) data.referenceNo = input.referenceNo
  if (input.narration) data.narration = input.narration
  if (idempotencyKey) data.idempotencyKey = idempotencyKey
  if (input.grossFee != null) data.grossFee = round2(toNum(input.grossFee))
  if (input.grossFeeOverride) {
    data.grossFeeOverride = true
    data.grossFeeOverrideReason = input.grossFeeOverrideReason ?? null
    data.grossFeeOverrideAuthorisedBy = input.grossFeeOverrideAuthorisedBy ?? null
  }
  if (input.discount != null) data.discount = round2(toNum(input.discount))
  if (input.discountReason) data.discountReason = input.discountReason
  if (input.overrideApplied) {
    data.overrideApplied = true
    data.overrideAuthorisedBy = input.overrideAuthorisedBy ?? null
  }
  if (input.fiscalYear) data.fiscalYear = relationIdOf(input.fiscalYear)

  // Lifetime categories produce lifetime transactions even when the caller did
  // not say so explicitly.
  if (category?.isLifetime === true || category?.validityRule === 'lifetime') {
    data.isLifetime = true
    data.feeType = 'lifetime'
  }

  const created = (await (payload as Any).create({
    collection: 'membership-transactions',
    data,
    req: { user: req?.user ?? null, context: { membershipCreate: true } },
    overrideAccess: true,
    depth: 0,
  })) as Any

  return { transaction: created, duplicate: false }
}

/* ─────────────────────────── transitions ────────────────────────────── */

export async function loadTransaction(payload: Any, id: number | string): Promise<Any> {
  const tx = (await (payload as Any).findByID({
    collection: 'membership-transactions',
    id,
    depth: 0,
    overrideAccess: true,
  })) as Any
  if (!tx) throw membershipError('Membership transaction not found.', 404)
  return tx
}

async function transition(
  payload: Any,
  req: Any,
  txId: number | string,
  data: Any,
  action: 'submit' | 'approve' | 'reject' | 'post' | 'reverse',
  extraContext?: Any,
): Promise<Any> {
  return (await (payload as Any).update({
    collection: 'membership-transactions',
    id: txId,
    data,
    req: {
      user: req?.user ?? null,
      transactionID: extraContext?.transactionID,
      context: { membershipTransition: action, ...(extraContext ?? {}) },
    },
    overrideAccess: true,
    depth: 0,
  })) as Any
}

export async function submitMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
): Promise<Any> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'submit',
  })
  const tx = await loadTransaction(payload, id)
  if (tx.status === 'submitted') return tx
  if (tx.status !== 'draft') {
    throw membershipError(`Only a draft transaction can be submitted (current status: ${tx.status}).`, 409)
  }
  const actor = actorOf(req)
  return transition(payload, req, id, {
    status: 'submitted',
    submittedBy: actorLabel(actor),
    submittedAt: new Date().toISOString(),
  }, 'submit')
}

export async function approveMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
): Promise<Any> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'approve',
  })
  const tx = await loadTransaction(payload, id)
  if (tx.status === 'approved') return tx
  if (tx.status !== 'submitted') {
    throw membershipError(`Only a submitted transaction can be approved (current status: ${tx.status}).`, 409)
  }
  const actor = actorOf(req)
  return transition(payload, req, id, {
    status: 'approved',
    approvedBy: actorLabel(actor),
    approvedAt: new Date().toISOString(),
  }, 'approve')
}

export async function rejectMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
  reason: string | null | undefined,
): Promise<Any> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'reject',
  })
  const tx = await loadTransaction(payload, id)
  if (tx.status === 'rejected') return tx
  if (['posted', 'reversed', 'cancelled'].includes(tx.status)) {
    throw membershipError(`A ${tx.status} transaction cannot be rejected.`, 409)
  }
  const trimmed = String(reason ?? '').trim()
  if (!trimmed) throw membershipError('A rejection reason is required.', 400)
  const actor = actorOf(req)
  return transition(payload, req, id, {
    status: 'rejected',
    rejectedBy: actorLabel(actor),
    rejectedAt: new Date().toISOString(),
    rejectionReason: trimmed,
  }, 'reject')
}

export async function cancelMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
  reason?: string | null,
): Promise<Any> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'reject',
  })
  const tx = await loadTransaction(payload, id)
  if (['posted', 'reversed', 'cancelled', 'rejected'].includes(tx.status)) {
    throw membershipError(`A ${tx.status} transaction cannot be cancelled.`, 409)
  }
  const actor = actorOf(req)
  return transition(payload, req, id, {
    status: 'cancelled',
    rejectionReason: reason?.trim() || `Cancelled by ${actorLabel(actor)}`,
  }, 'reject')
}

/* ─────────────────────────────── post ───────────────────────────────── */

/** Resolve the settlement account for a cash/bank receipt, mirroring the posting engine. */
function resolveSettlementAccount(tx: Any, settings: Any): number | string | null {
  const explicit = relationIdOf(tx?.cashOrBank)
  if (explicit) return explicit
  const method = String(tx?.paymentMethod ?? '')
  const setting = method === 'cash' ? settings?.cashAccount : settings?.bankAccount
  return relationIdOf(setting)
}

function buildReceiptNarration(tx: Any, category: Any, member: Any): string {
  const parts = [
    `Membership ${tx.feeType === 'renewal' ? 'renewal' : tx.feeType === 'lifetime' ? 'lifetime fee' : 'fee'}`,
    category?.name ? `— ${category.name}` : null,
    member?.fullName ? `— ${member.fullName}` : tx?.memberCode ? `— ${tx.memberCode}` : null,
  ].filter(Boolean)
  if (toNum(tx?.discount) > 0) parts.push(`(discount ${round2(toNum(tx.discount))})`)
  return parts.join(' ')
}

/**
 * Post a membership transaction: create the linked `membership-receipt`
 * document, post it through `postDocument`, then stamp the transaction and the
 * member in the SAME database transaction.
 */
export async function postMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
): Promise<{ transaction: Any; document: Any; receiptNumber: string; journalEntry: Any }> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'post',
  })

  const tx = await loadTransaction(payload, id)
  if (tx.status === 'posted') {
    return {
      transaction: tx,
      document: tx.document ? await (payload as Any).findByID({ collection: 'documents', id: relationIdOf(tx.document)!, depth: 0, overrideAccess: true }) : null,
      receiptNumber: String(tx.receiptNumber ?? ''),
      journalEntry: null,
    }
  }
  if (tx.status === 'reversed' || tx.status === 'cancelled' || tx.status === 'rejected') {
    throw membershipError(`A ${tx.status} transaction cannot be posted.`, 409)
  }

  const settings = await loadMembershipSettings(payload)
  if (settings.membershipApprovalEnabled && tx.status !== 'approved') {
    throw membershipError(
      'This membership transaction must be approved before it can be posted. Ask an authorised approver to approve it first.',
      409,
    )
  }
  if (toNum(tx.netAmount) <= 0) {
    throw membershipError('The transaction net amount must be greater than zero before posting.', 400)
  }
  if (!tx.memberCode) {
    throw membershipError(
      'The member has no member code — assign one before posting a membership receipt.',
      400,
    )
  }

  const member = await loadMember(payload, relationIdOf(tx.member)!)
  const category = await loadMembershipCategory(payload, relationIdOf(tx.category)!)

  const billingSettings = await loadBillingSettings(payload)
  const settlement = resolveSettlementAccount(tx, billingSettings)
  if (!settlement && ['bank', 'cheque', 'mobile-wallet'].includes(String(tx.paymentMethod))) {
    throw membershipError(
      `The transaction is paid by ${tx.paymentMethod} but no settlement account is configured. ` +
        'Set the settlement account on the transaction, or configure a default Bank account in Settings → Billing.',
      400,
    )
  }

  const fiscal = await resolveTransactionFiscalYear(payload, {
    date: tx.paymentDate,
    tenantRef: relationIdOf(tx.tenant),
    willPost: true,
    originalStatus: tx.status,
    originalFiscalYear: tx.fiscalYear,
    requestedFiscalYear: tx.fiscalYear,
  })
  if (fiscal?.error) throw membershipError(fiscal.error, 400)

  const actor = actorOf(req)
  const nowIso = new Date().toISOString()
  const memberName = String(member?.fullName ?? tx.memberCode ?? '')
  const narration = tx.narration || buildReceiptNarration(tx, category, member)
  const net = round2(toNum(tx.netAmount))

  const approvedBy = tx.approvedBy || actorLabel(actor)
  const docData: Any = {
    docType: 'membership-receipt',
    status: 'draft',
    date: String(tx.paymentDate).slice(0, 10),
    narration,
    lines: [
      {
        description: `${category?.name ?? 'Membership'} — ${memberName} (${tx.feeType})`,
        qty: 1,
        rate: net,
        amount: net,
      },
    ],
    netTotal: net,
    taxTotal: 0,
    grossTotal: net,
    tenant: relationIdOf(tx.tenant),
    paymentMethod: tx.paymentMethod,
    membershipTransaction: relationIdOf(tx.id),
    approval: {
      approvalStatus: 'approved',
      submittedBy: tx.submittedBy || actorLabel(actor),
      submittedAt: tx.submittedAt || nowIso,
      approvedBy,
      approvedAt: tx.approvedAt || nowIso,
    },
    idempotencyKey: `membership-tx-${tx.id}`,
    referenceNo: tx.referenceNo || undefined,
    fiscalYear: fiscal?.fiscalYearId ?? (relationIdOf(tx.fiscalYear) || undefined),
  }
  if (settlement) docData.settlementAccount = settlement
  if (tx.paymentDateBs) docData.dateBs = tx.paymentDateBs

  const partyId = await ensureMemberParty(payload, member)
  if (partyId) docData.party = partyId

  // The receipt row is created BEFORE the database transaction because
  // `postDocument` re-reads the document with `payload.findByID` (no request
  // context); an uncommitted row from our own transaction would not be visible
  // to it. The posting itself, the transaction stamp and the member update all
  // run in one transaction, and the draft receipt is removed if that fails.
  const doc = (await (payload as Any).create({
    collection: 'documents',
    data: docData,
    req: { user: req?.user ?? null },
    overrideAccess: true,
    depth: 0,
  })) as Any

  const transactionID = await (payload.db as Any).beginTransaction()
  try {
    const posted = await postDocument(payload, doc.id, {
      request: req,
      transactionID,
    } as Any)

    const updatedTx = (await transition(
      payload,
      req,
      tx.id,
      {
        status: 'posted',
        document: doc.id,
        receiptNumber: posted.number,
        postedAt: nowIso,
        ...(fiscal?.fiscalYearId ? { fiscalYear: fiscal.fiscalYearId } : {}),
      },
      'post',
      { transactionID, membershipStatusOverride: 'post' },
    )) as Any

    await updateMemberAfterPosting(payload, updatedTx, member, doc, { transactionID })

    await (payload.db as Any).commitTransaction(transactionID)

    return {
      transaction: updatedTx,
      document: doc,
      receiptNumber: String(posted.number ?? ''),
      journalEntry: posted.journalEntry,
    }
  } catch (err) {
    try {
      await (payload.db as Any).rollbackTransaction(transactionID)
    } catch {
      /* already ended */
    }
    // Best-effort cleanup: the receipt never posted, so the draft row (and its
    // lines) is safe to drop instead of leaving an orphan document behind.
    try {
      await (payload as Any).delete({
        collection: 'documents',
        id: doc.id,
        overrideAccess: true,
      })
    } catch {
      /* the draft can be reviewed manually */
    }
    throw err
  }
}

/** Stamp the member's paid status and validity window after a receipt posts. */
export async function updateMemberAfterPosting(
  payload: Any,
  tx: Any,
  member: Any,
  doc: Any,
  opts?: { transactionID?: number | string },
): Promise<Any> {
  const isLifetime = Boolean(tx.isLifetime) || tx.feeType === 'lifetime'
  const memberData: Any = {
    paymentStatus: 'paid',
    lastReceipt: doc?.id ?? tx.document ?? null,
    membershipStatus: isLifetime
      ? 'lifetime'
      : deriveMembershipStatus({
          validFrom: tx.validFrom,
          validTo: tx.validTo,
          isLifetime: false,
          currentStatus: (member?.membershipStatus as MembershipStatus) ?? undefined,
        }),
    validFrom: tx.validFrom ?? null,
    validTo: isLifetime ? null : tx.validTo ?? null,
    renewalDate: isLifetime ? null : tx.validTo ?? null,
    membershipCategory: relationIdOf(tx.category) ?? undefined,
    membershipType: relationIdOf(tx.category) ?? undefined,
  }
  if (tx.memberCode && !member?.memberCode) memberData.memberCode = tx.memberCode

  return (await (payload as Any).update({
    collection: 'members',
    id: member.id,
    data: memberData,
    req: {
      user: null,
      transactionID: opts?.transactionID,
      context: { membershipStatusOverride: 'post' },
    },
    overrideAccess: true,
    depth: 0,
  })) as Any
}

/* ────────────────────────────── reverse ─────────────────────────────── */

/**
 * Reverse a posted membership transaction: void the linked receipt through the
 * posting engine's reversal path (never by editing the journal entry), then
 * roll the member's validity back to the previous posted membership, all in
 * one database transaction.
 */
export async function reverseMembershipTransaction(
  payload: Any,
  req: Any,
  id: number | string,
  reason: string | null | undefined,
): Promise<{ transaction: Any; reversal: Any }> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'membership',
    action: 'reverse',
  })
  const trimmed = String(reason ?? '').trim()
  if (!trimmed) throw membershipError('A reversal reason is required.', 400)

  const tx = await loadTransaction(payload, id)
  if (tx.status === 'reversed') return { transaction: tx, reversal: null }
  if (tx.status !== 'posted') {
    throw membershipError(
      `Only a posted transaction can be reversed (current status: ${tx.status}). Reject or cancel it instead.`,
      409,
    )
  }
  const docId = relationIdOf(tx.document)
  if (!docId) throw membershipError('The transaction has no linked receipt document.', 409)

  const actor = actorOf(req)
  const nowIso = new Date().toISOString()
  const transactionID = await (payload.db as Any).beginTransaction()
  try {
    const voidResult = await (voidPostedDocument as Any)(payload, docId, {
      reason: trimmed,
      request: req,
      transactionID,
      skipPermission: true,
    })

    const updatedTx = (await transition(
      payload,
      req,
      tx.id,
      {
        status: 'reversed',
        reversedBy: actorLabel(actor),
        reversedAt: nowIso,
        reversalReason: trimmed,
      },
      'reverse',
      { transactionID, membershipStatusOverride: 'reverse' },
    )) as Any

    await rollbackMemberAfterReversal(payload, updatedTx, { transactionID })

    await (payload.db as Any).commitTransaction(transactionID)
    return { transaction: updatedTx, reversal: voidResult }
  } catch (err) {
    try {
      await (payload.db as Any).rollbackTransaction(transactionID)
    } catch {
      /* already ended */
    }
    throw err
  }
}

/** Restore the member to their latest still-valid posted membership. */
async function rollbackMemberAfterReversal(
  payload: Any,
  reversedTx: Any,
  opts?: { transactionID?: number | string },
): Promise<void> {
  const memberId = relationIdOf(reversedTx.member)
  if (!memberId) return
  const res = (await (payload as Any).find({
    collection: 'membership-transactions',
    where: {
      and: [
        { member: { equals: memberId } },
        { status: { equals: 'posted' } },
        { id: { not_equals: reversedTx.id } },
      ],
    },
    sort: '-validFrom',
    limit: 50,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })) as Any

  const now = toAdDateString(parseAdDateString(new Date().toISOString())!)
  const current = (res?.docs ?? []).find((row: Any) => {
    if (row?.isLifetime || row?.feeType === 'lifetime') return true
    const from = parseAdDateString(row?.validFrom)
    const to = parseAdDateString(row?.validTo)
    if (!from) return false
    const fromOk = now >= toAdDateString(from)
    const toOk = !to || now <= toAdDateString(to)
    return fromOk && toOk
  })

  const data: Any = current
    ? {
        paymentStatus: 'paid',
        lastReceipt: relationIdOf(current.document) ?? null,
        validFrom: current.validFrom ?? null,
        validTo: current.isLifetime || current.feeType === 'lifetime' ? null : current.validTo ?? null,
        renewalDate: current.isLifetime || current.feeType === 'lifetime' ? null : current.validTo ?? null,
        membershipStatus:
          current.isLifetime || current.feeType === 'lifetime' ? 'lifetime' : 'active',
      }
    : {
        paymentStatus: 'unpaid',
        lastReceipt: null,
        validFrom: null,
        validTo: null,
        renewalDate: null,
        membershipStatus: 'inactive',
      }

  await (payload as Any).update({
    collection: 'members',
    id: memberId,
    data,
    req: {
      user: null,
      transactionID: opts?.transactionID,
      context: { membershipStatusOverride: 'reverse' },
    },
    overrideAccess: true,
    depth: 0,
  })
}

/* ─────────────────────────── list helpers ───────────────────────────── */

/** Full membership history for a member, including validity and dues. */
export async function buildMembershipHistory(payload: Any, member: Any): Promise<Any> {
  const memberId = relationIdOf(member.id)!
  const txRes = (await (payload as Any).find({
    collection: 'membership-transactions',
    where: { member: { equals: memberId } },
    sort: '-paymentDate',
    limit: 200,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })) as Any

  const transactions = (txRes?.docs ?? []) as Any[]
  const receiptIds = transactions
    .map((t) => relationIdOf(t.document))
    .filter((v): v is string => Boolean(v))
  const receiptRes = receiptIds.length
    ? ((await (payload as Any).find({
        collection: 'documents',
        where: {
          and: [
            { docType: { equals: 'membership-receipt' } },
            { id: { in: receiptIds } },
          ],
        },
        sort: '-date',
        limit: 200,
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })) as Any)
    : { docs: [] }
  const today = toAdDateString(parseAdDateString(new Date().toISOString())!)
  const latestPosted = transactions.find((t) => t.status === 'posted')
  const validTo = latestPosted?.validTo ?? member?.validTo ?? member?.renewalDate ?? null
  const isLifetime =
    Boolean(latestPosted?.isLifetime) ||
    latestPosted?.feeType === 'lifetime' ||
    member?.membershipStatus === 'lifetime'

  const categoryId = memberCategoryId(member) ?? relationIdOf(latestPosted?.category)
  const schedule = await findActiveFeeSchedule(payload, {
    categoryId,
    tenantId: relationIdOf(member.tenant),
    date: today,
  })
  const outstandingAmount =
    !isLifetime && !memberIsCurrent(member, today) && schedule ? round2(toNum(schedule.fee)) : 0

  return {
    member: {
      id: member.id,
      fullName: member.fullName,
      memberCode: member.memberCode ?? null,
      email: member.email ?? null,
      membershipCategory: categoryId,
      membershipStatus: member.membershipStatus ?? null,
      paymentStatus: member.paymentStatus ?? null,
      tenant: relationIdOf(member.tenant),
    },
    validity: {
      validFrom: latestPosted?.validFrom ?? member?.validFrom ?? null,
      validTo: isLifetime ? null : validTo,
      isLifetime,
      renewalDate: isLifetime ? null : validTo,
      status: isLifetime
        ? 'lifetime'
        : deriveMembershipStatus({
            validFrom: latestPosted?.validFrom ?? member?.validFrom ?? null,
            validTo,
            currentStatus: (member?.membershipStatus as MembershipStatus) ?? undefined,
            asOfDate: today,
          }),
      expiringInDays:
        validTo && !isLifetime
          ? Math.ceil(
              (parseAdDateString(validTo)!.getTime() - parseAdDateString(today)!.getTime()) /
                86_400_000,
            )
          : null,
    },
    outstandingDues: {
      amount: outstandingAmount,
      currency: String((schedule as Any)?.currency ?? 'NPR'),
      reason:
        outstandingAmount > 0
          ? 'Current membership has expired — the next renewal fee is due.'
          : null,
      feeSchedule: schedule ? relationIdOf((schedule as Any).id) : null,
    },
    transactions,
    receipts: receiptRes?.docs ?? [],
    lastReceipt: member?.lastReceipt ?? null,
  }
}
