import {
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
  isIllakaUser,
  userTenantId,
} from '@/access/tenantScoped'
import type { CollectionConfig, PayloadRequest } from 'payload'
import { ValidationError } from 'payload'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { resolveTransactionFiscalYear } from '@/utilities/fiscalPeriod'
import { round2, toNum } from '@/utilities/journalValidation'
import {
  computeMembershipValidity,
  computeNet,
  deriveMembershipStatus,
  parseAdDateString,
  relationIdOf,
  toAdDateString,
  validateBsDateString,
} from '@/utilities/membershipPolicy'
import {
  MEMBERSHIP_FEE_TYPES,
  MEMBERSHIP_PAYMENT_METHODS,
  MEMBERSHIP_STATUS_TRANSITIONS,
  MEMBERSHIP_TRANSACTION_STATUSES,
  actorOf,
  actorLabel,
  approveMembershipTransaction,
  canAuthoriseOverride,
  createMembershipTransaction,
  findActiveFeeSchedule,
  findPeriodConflict,
  findTransactionByIdempotencyKey,
  loadMember,
  loadMembershipCategory,
  memberCategoryId,
  postMembershipTransaction,
  rejectMembershipTransaction,
  reverseMembershipTransaction,
  submitMembershipTransaction,
  type MembershipTransactionStatus,
} from './service'

/**
 * Membership fee transactions — the single source of truth for money coming
 * in from members.
 *
 * A transaction is created as a draft (or submitted), approved when policy
 * requires it, and posted exactly once. Posting creates a linked
 * `membership-receipt` document and runs it through `postDocument`, so the
 * general ledger, voucher numbering and fiscal-period rules stay in one place.
 * A posted transaction can only be reversed through `/reverse`, which voids
 * the receipt via the posting engine's reversal path and rolls the member's
 * validity window back to the previous posted membership. Posted rows are
 * immutable, and rejection/reversal history is kept in full.
 */

const DEFAULT_TENANT_MESSAGE =
  'A company (illaka) is required for a membership transaction. Select the company or assign the member to one.'

function txValidationError(message: string, path = 'validFrom'): ValidationError {
  return new ValidationError({
    collection: 'membership-transactions',
    errors: [{ message, path }],
  })
}

const FINANCIAL_KEYS = [
  'member',
  'memberCode',
  'category',
  'feeType',
  'paymentDate',
  'paymentDateBs',
  'validFrom',
  'validTo',
  'isLifetime',
  'grossFee',
  'discount',
  'discountReason',
  'overrideApplied',
  'overrideAuthorisedBy',
  'netAmount',
  'paymentMethod',
  'cashOrBank',
  'referenceNo',
  'narration',
  'fiscalYear',
  'grossFeeOverride',
  'grossFeeOverrideReason',
  'grossFeeOverrideAuthorisedBy',
]

/** UTC today as `YYYY-MM-DD`. */
function todayAd(): string {
  return toAdDateString(parseAdDateString(new Date().toISOString())!)
}

/**
 * Server-side computation and validation of a transaction. Runs for creates
 * and for draft edits, so the same rules apply no matter whether the write
 * comes from the API, the admin UI, or a member endpoint.
 */
async function computeTransactionFields(payload: any, req: any, d: Record<string, any>, original: any) {
  const actor = actorOf(req)

  const memberId = relationIdOf(d.member ?? original?.member)
  if (!memberId) throw txValidationError('A member is required.', 'member')
  const member = await loadMember(payload, memberId)
  d.member = memberId
  if (!d.memberCode) d.memberCode = member.memberCode ?? ''

  const categoryId = relationIdOf(d.category ?? original?.category) ?? memberCategoryId(member)
  if (!categoryId) {
    throw txValidationError(
      'A membership category is required. Assign a membership type to the member or select one on the transaction.',
      'category',
    )
  }
  const category = await loadMembershipCategory(payload, categoryId)
  d.category = categoryId

  const tenantId = relationIdOf(d.tenant) ?? relationIdOf(original?.tenant) ?? relationIdOf(member.tenant)
  if (!tenantId) throw txValidationError(DEFAULT_TENANT_MESSAGE, 'tenant')
  d.tenant = tenantId

  const paymentDate = String(d.paymentDate ?? original?.paymentDate ?? todayAd()).slice(0, 10)
  if (!parseAdDateString(paymentDate)) {
    throw txValidationError('Payment date is required and must be a valid calendar date.', 'paymentDate')
  }
  d.paymentDate = paymentDate
  if (d.paymentDateBs) {
    try {
      d.paymentDateBs = validateBsDateString(d.paymentDateBs, 'payment date (BS)')
    } catch (err) {
      throw txValidationError((err as Error).message, 'paymentDateBs')
    }
  }

  const isLifetime =
    Boolean(d.isLifetime) ||
    d.feeType === 'lifetime' ||
    category?.isLifetime === true ||
    category?.validityRule === 'lifetime'
  d.isLifetime = isLifetime
  if (isLifetime) d.feeType = 'lifetime'
  if (!d.feeType) d.feeType = 'renewal'
  if (!MEMBERSHIP_FEE_TYPES.some((t) => t.value === d.feeType)) {
    throw txValidationError(
      `Invalid fee type "${d.feeType}". Use new-registration, renewal, lifetime or other.`,
      'feeType',
    )
  }

  const schedule = await findActiveFeeSchedule(payload, {
    categoryId,
    tenantId,
    date: paymentDate,
  })
  const canOverride = canAuthoriseOverride(actor.role, schedule as any)
  const scheduleFee = schedule ? round2(toNum((schedule as any).fee)) : null
  const scheduleMonths = Number(
    (schedule as any)?.durationMonths ?? (category as any)?.durationMonths ?? (category as any)?.periodMonths ?? 12,
  )

  // ── Gross fee: schedule unless an authorised override was recorded ──
  let grossFee: number
  const providedGross = d.grossFee != null && d.grossFee !== '' ? round2(toNum(d.grossFee)) : null
  if (scheduleFee != null) {
    if (providedGross != null && Math.abs(providedGross - scheduleFee) > 0.005) {
      if (!d.grossFeeOverride || !canOverride) {
        throw txValidationError(
          `The gross fee ${providedGross} differs from the active fee schedule (${scheduleFee}). ` +
            'Change the amount, or record an authorised fee override (admin / central treasurer).',
          'grossFee',
        )
      }
      if (!d.grossFeeOverrideAuthorisedBy) {
        throw txValidationError(
          'A fee override must record who authorised it (override authoriser).',
          'grossFeeOverrideAuthorisedBy',
        )
      }
      grossFee = providedGross
    } else {
      grossFee = scheduleFee
      d.grossFeeOverride = false
      d.grossFeeOverrideReason = null
      d.grossFeeOverrideAuthorisedBy = null
    }
  } else {
    if (providedGross == null || providedGross <= 0) {
      throw txValidationError(
        `No active membership fee schedule for "${category?.name ?? categoryId}" effective on ${paymentDate}. ` +
          'Add a fee schedule for that period (Membership → Fee Schedules), or record an authorised fee override.',
        'grossFee',
      )
    }
    if (!d.grossFeeOverride || !canOverride) {
      throw txValidationError(
        `No active fee schedule for "${category?.name ?? categoryId}" on ${paymentDate}. ` +
          'An authorised fee override is required to charge a custom fee.',
        'grossFee',
      )
    }
    if (!d.grossFeeOverrideAuthorisedBy) {
      throw txValidationError(
        'A fee override must record who authorised it (override authoriser).',
        'grossFeeOverrideAuthorisedBy',
      )
    }
    grossFee = providedGross
  }
  d.grossFee = grossFee
  if (d.grossFeeOverride) d.grossFeeOverrideAuthorisedBy = d.grossFeeOverrideAuthorisedBy || actorLabel(actor)

  // ── Validity window (inclusive; lifetime never expires) ──
  const validFrom = String(d.validFrom ?? original?.validFrom ?? paymentDate).slice(0, 10)
  const validity = computeMembershipValidity({
    startDate: validFrom,
    months: scheduleMonths,
    isLifetime,
    validityRule: isLifetime ? 'lifetime' : String(category?.validityRule ?? 'fixed-months'),
  })
  d.validFrom = validity.validFrom
  d.validTo = validity.validTo

  // ── Discount and net ──
  const discount = round2(toNum(d.discount))
  const maxDiscountPct = toNum((schedule as any)?.maxDiscountPct)
  const scheduleAllowsDiscount = Boolean((schedule as any)?.allowDiscount)
  const overrideRequested = Boolean(d.overrideApplied)
  if (overrideRequested && !canOverride) {
    throw txValidationError(
      'You do not have permission to override the membership discount limit for this company.',
      'overrideApplied',
    )
  }
  if (overrideRequested) d.overrideAuthorisedBy = d.overrideAuthorisedBy || actorLabel(actor)

  const net = computeNet({
    gross: grossFee,
    discount,
    maxDiscountPct,
    allowDiscount: scheduleAllowsDiscount,
    override: overrideRequested && canOverride,
    overrideAuthorisedBy: d.overrideAuthorisedBy,
  })
  if (net.errors.length > 0) throw txValidationError(net.errors[0] as string, 'discount')
  d.discount = net.discount
  d.netAmount = net.net
  d.overrideApplied = net.overrideApplied
  if (net.overrideApplied && !d.overrideAuthorisedBy) d.overrideAuthorisedBy = actorLabel(actor)

  // ── No overlapping approved/posted period for the same member ──
  const conflict = await findPeriodConflict(payload, {
    memberId,
    validFrom: d.validFrom,
    validTo: d.validTo,
    isLifetime,
    excludeId: relationIdOf(d.id ?? original?.id),
  })
  if (conflict) throw txValidationError(conflict.message, 'validFrom')

  // ── Idempotency: one transaction per key per tenant ──
  const idempotencyKey = typeof d.idempotencyKey === 'string' ? d.idempotencyKey.trim() : ''
  if (idempotencyKey) {
    const existing = await findTransactionByIdempotencyKey(payload, { tenantId, key: idempotencyKey })
    if (existing && String(existing.id) !== String(original?.id ?? '')) {
      throw txValidationError(
        `A membership transaction with idempotency key "${idempotencyKey}" already exists (id ${existing.id}). ` +
          'Use that transaction instead of creating a duplicate.',
        'idempotencyKey',
      )
    }
  }

  // ── Fiscal year (resolved now; re-resolved at posting) ──
  if (!d.fiscalYear) {
    const fiscal = await resolveTransactionFiscalYear(payload, {
      date: paymentDate,
      tenantRef: tenantId,
      willPost: d.status === 'posted',
      originalStatus: original?.status,
      originalFiscalYear: original?.fiscalYear,
      requestedFiscalYear: d.fiscalYear,
    })
    if (fiscal?.error) throw txValidationError(fiscal.error, 'fiscalYear')
    if (fiscal?.fiscalYearId != null) d.fiscalYear = fiscal.fiscalYearId
  }

  if (!d.status) d.status = 'draft'
}

async function prepareMembershipTransaction({ data, req, operation, originalDoc }: any) {
  if (!data) return data
  const d = data as Record<string, any>
  const payload = req.payload
  const user = req?.user
  const context = (req?.context ?? {}) as Record<string, any>
  const transition = context.membershipTransition as string | undefined
  const original = originalDoc as any
  const originalStatus = original?.status as MembershipTransactionStatus | undefined
  const actor = actorOf(req)

  // Payload merges the stored document into `data` before update hooks run, so
  // "key present" is not the same as "caller changed it". Immutability and
  // recompute detection must compare values against the original row.
  const normaliseValue = (v: unknown): unknown => {
    if (v === null || v === undefined || v === '') return null
    if (typeof v === 'object') return (v as { id?: unknown }).id ?? null
    return v
  }
  const changedKeys = new Set(
    Object.keys(d).filter(
      (k) => operation === 'create' || JSON.stringify(normaliseValue(d[k])) !== JSON.stringify(normaliseValue(original?.[k])),
    ),
  )

  // ── Tenant: always required; illaka users are pinned to their company ──
  if (isIllakaUser(user)) {
    const t = relationIdOf(userTenantId(user))
    if (t) d.tenant = t
  }
  if (!d.tenant && !original?.tenant) {
    const memberId = relationIdOf(d.member ?? original?.member)
    if (memberId) {
      try {
        const member = await payload.findByID({ collection: 'members', id: memberId, depth: 0, overrideAccess: true })
        if (member?.tenant) d.tenant = relationIdOf(member.tenant)
      } catch {
        /* member validation surfaces the real error */
      }
    }
  }
  if (!d.tenant && !original?.tenant) {
    throw txValidationError(DEFAULT_TENANT_MESSAGE, 'tenant')
  }

  // ── Immutability and lifecycle transitions ──
  if (operation === 'update' && originalStatus) {
    if (originalStatus === 'posted') {
      if (transition !== 'reverse') {
        throw txValidationError(
          'Posted membership transactions are immutable. Use /reverse to void the receipt and roll the membership back — never edit a posted row.',
          'status',
        )
      }
      const allowed = new Set(['status', 'reversedBy', 'reversedAt', 'reversalReason'])
      const illegal = [...changedKeys].filter((k) => !allowed.has(k) && k !== 'updatedAt')
      if (illegal.length > 0) {
        throw txValidationError(
          `Reversal may only change the status and reversal audit fields (attempted: ${illegal.join(', ')}).`,
          'status',
        )
      }
    } else if (['reversed', 'cancelled', 'rejected'].includes(originalStatus)) {
      throw txValidationError(
        `A ${originalStatus} membership transaction is final and cannot be edited.`,
        'status',
      )
    }

    if (d.status && d.status !== originalStatus) {
      const allowedNext = MEMBERSHIP_STATUS_TRANSITIONS[originalStatus] ?? []
      if (!allowedNext.includes(d.status)) {
        throw txValidationError(
          `Invalid status change ${originalStatus} → ${d.status}. Allowed next statuses: ${
            allowedNext.length > 0 ? allowedNext.join(', ') : 'none (final state)'
          }.`,
          'status',
        )
      }
      const actionByStatus: Record<string, 'submit' | 'approve' | 'reject' | 'post' | 'reverse'> = {
        submitted: 'submit',
        approved: 'approve',
        rejected: 'reject',
        posted: 'post',
        reversed: 'reverse',
      }
      const action = actionByStatus[d.status]
      if (action) {
        await assertCompanyAccess(payload, req, { module: 'membership', resource: 'membership', action })
      }
      if (d.status === 'approved') {
        d.approvedBy = d.approvedBy || actorLabel(actor)
        d.approvedAt = d.approvedAt || new Date().toISOString()
      }
      if (d.status === 'rejected' && !String(d.rejectionReason ?? '').trim()) {
        throw txValidationError('A rejection reason is required.', 'rejectionReason')
      }
      if (d.status === 'reversed' && !String(d.reversalReason ?? '').trim()) {
        throw txValidationError('A reversal reason is required.', 'reversalReason')
      }
    }
  }

  if (operation === 'create') {
    if (!['draft', 'submitted'].includes(String(d.status ?? 'draft'))) {
      throw txValidationError(
        'Membership transactions must be created as draft or submitted, then submitted/approved/posted through their endpoints.',
        'status',
      )
    }
    d.status = d.status ?? 'draft'
  }

  const shouldCompute =
    operation === 'create' ||
    (operation === 'update' &&
      originalStatus === 'draft' &&
      FINANCIAL_KEYS.some((k) => changedKeys.has(k)))

  if (shouldCompute) {
    await computeTransactionFields(payload, req, d, original)
    d.member = relationIdOf(d.member)
    d.category = relationIdOf(d.category)
    d.tenant = relationIdOf(d.tenant)
  }

  if (operation === 'create') {
    await assertCompanyAccess(payload, req, { module: 'membership', resource: 'membership', action: 'create' })
  } else if (shouldCompute) {
    await assertCompanyAccess(payload, req, { module: 'membership', resource: 'membership', action: 'edit' })
  }

  return data
}

function endpointError(err: any): Response {
  const ve = err?.data as { errors?: { message?: string }[] } | undefined
  const message = ve?.errors?.[0]?.message || err?.message || 'Membership transaction action failed'
  const status = Number(err?.statusCode) || (err instanceof ValidationError ? 400 : 500)
  return Response.json({ error: message }, { status })
}

function readId(req: PayloadRequest): string | null {
  const id = req.routeParams?.id
  return id == null || id === '' ? null : String(id)
}

async function readBody(req: PayloadRequest): Promise<any> {
  try {
    return (await req.json?.()) ?? {}
  } catch {
    return {}
  }
}

async function requireUser(req: PayloadRequest): Promise<boolean> {
  return Boolean(req.user)
}

export const MembershipTransactions: CollectionConfig = {
  slug: 'membership-transactions',
  labels: { singular: 'Membership Transaction', plural: 'Membership Transactions' },
  admin: {
    useAsTitle: 'receiptNumber',
    group: 'Billing',
    defaultColumns: [
      'receiptNumber',
      'member',
      'category',
      'feeType',
      'paymentDate',
      'netAmount',
      'status',
    ],
    description:
      'Membership fees. Posting creates a membership receipt through the posting engine; posted rows are immutable and reversed, never edited.',
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  hooks: {
    beforeValidate: [prepareMembershipTransaction],
    beforeDelete: [
      async ({ req, id }) => {
        const original = (await (req.payload as any).findByID({
          collection: 'membership-transactions',
          id,
          depth: 0,
          overrideAccess: true,
        })) as any
        const status = String(original?.status ?? '')
        if (['posted', 'reversed', 'approved', 'submitted'].includes(status)) {
          throw txValidationError(
            `A ${status} membership transaction cannot be deleted — keep the audit history (reverse or cancel it instead).`,
            'status',
          )
        }
        await assertCompanyAccess(req.payload as any, req, {
          module: 'membership',
          resource: 'membership',
          action: 'delete',
        })
      },
    ],
  },
  endpoints: [
    {
      path: '/:id/submit',
      method: 'post',
      handler: async (req) => {
        if (!(await requireUser(req))) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = readId(req)
        if (!id) return Response.json({ error: 'Missing transaction id' }, { status: 400 })
        try {
          const transaction = await submitMembershipTransaction(req.payload as any, req, id)
          return Response.json({ message: 'Membership transaction submitted', transaction })
        } catch (err) {
          return endpointError(err)
        }
      },
    },
    {
      path: '/:id/approve',
      method: 'post',
      handler: async (req) => {
        if (!(await requireUser(req))) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = readId(req)
        if (!id) return Response.json({ error: 'Missing transaction id' }, { status: 400 })
        try {
          const transaction = await approveMembershipTransaction(req.payload as any, req, id)
          return Response.json({ message: 'Membership transaction approved', transaction })
        } catch (err) {
          return endpointError(err)
        }
      },
    },
    {
      path: '/:id/reject',
      method: 'post',
      handler: async (req) => {
        if (!(await requireUser(req))) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = readId(req)
        if (!id) return Response.json({ error: 'Missing transaction id' }, { status: 400 })
        const body = await readBody(req)
        try {
          const transaction = await rejectMembershipTransaction(
            req.payload as any,
            req,
            id,
            body?.reason ?? body?.rejectionReason,
          )
          return Response.json({ message: 'Membership transaction rejected', transaction })
        } catch (err) {
          return endpointError(err)
        }
      },
    },
    {
      path: '/:id/post',
      method: 'post',
      handler: async (req) => {
        if (!(await requireUser(req))) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = readId(req)
        if (!id) return Response.json({ error: 'Missing transaction id' }, { status: 400 })
        try {
          const result = await postMembershipTransaction(req.payload as any, req, id)
          return Response.json({
            message: 'Membership fee posted',
            transaction: result.transaction,
            document: result.document,
            receiptId: result.document?.id ?? null,
            receiptNumber: result.receiptNumber,
            journalEntry: result.journalEntry,
          })
        } catch (err) {
          return endpointError(err)
        }
      },
    },
    {
      path: '/:id/reverse',
      method: 'post',
      handler: async (req) => {
        if (!(await requireUser(req))) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = readId(req)
        if (!id) return Response.json({ error: 'Missing transaction id' }, { status: 400 })
        const body = await readBody(req)
        try {
          const result = await reverseMembershipTransaction(
            req.payload as any,
            req,
            id,
            body?.reason ?? body?.reversalReason,
          )
          return Response.json({
            message: 'Membership transaction reversed',
            transaction: result.transaction,
            reversal: result.reversal,
          })
        } catch (err) {
          return endpointError(err)
        }
      },
    },
  ],
  fields: [
    {
      name: 'member',
      type: 'relationship',
      relationTo: 'members',
      required: true,
      index: true,
    },
    {
      name: 'memberCode',
      type: 'text',
      admin: { description: 'Snapshot of the member code at the time of the transaction.' },
    },
    {
      name: 'category',
      type: 'relationship',
      relationTo: 'membership-types',
      required: true,
      index: true,
    },
    {
      name: 'feeType',
      type: 'select',
      required: true,
      defaultValue: 'renewal',
      options: [...MEMBERSHIP_FEE_TYPES],
    },
    {
      name: 'paymentDate',
      type: 'date',
      required: true,
      defaultValue: () => new Date(),
    },
    {
      name: 'paymentDateBs',
      type: 'text',
      admin: { description: 'Payment date in Bikram Sambat (YYYY-MM-DD mirror).' },
    },
    {
      name: 'fiscalYear',
      type: 'relationship',
      relationTo: 'fiscal-years',
      admin: { position: 'sidebar' },
    },
    {
      name: 'validFrom',
      type: 'date',
      required: true,
      admin: { description: 'First day the membership is valid (inclusive).' },
    },
    {
      name: 'validTo',
      type: 'date',
      admin: {
        description: 'Last day the membership is valid (inclusive). Empty = lifetime (never expires).',
      },
    },
    {
      name: 'isLifetime',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
    {
      name: 'grossFee',
      type: 'number',
      required: true,
      min: 0,
    },
    {
      name: 'discount',
      type: 'number',
      defaultValue: 0,
      min: 0,
    },
    {
      name: 'discountReason',
      type: 'text',
    },
    {
      name: 'overrideApplied',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'A discount above the fee-schedule limit was authorised.' },
    },
    {
      name: 'overrideAuthorisedBy',
      type: 'text',
      admin: { description: 'Actor (email) who authorised the discount override.' },
    },
    {
      name: 'grossFeeOverride',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'The gross fee differs from the active fee schedule (authorised override).' },
    },
    {
      name: 'grossFeeOverrideReason',
      type: 'text',
    },
    {
      name: 'grossFeeOverrideAuthorisedBy',
      type: 'text',
    },
    {
      name: 'netAmount',
      type: 'number',
      required: true,
      min: 0,
      admin: { description: 'Gross fee less discount — the amount receipted.' },
    },
    {
      name: 'paymentMethod',
      type: 'select',
      required: true,
      defaultValue: 'bank',
      options: [...MEMBERSHIP_PAYMENT_METHODS],
    },
    {
      name: 'cashOrBank',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: { description: 'Cash/bank account credited with the fee.' },
    },
    {
      name: 'referenceNo',
      type: 'text',
      admin: { description: 'Cheque number / transaction reference supplied by the payer.' },
    },
    {
      name: 'receiptNumber',
      type: 'text',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'document',
      type: 'relationship',
      relationTo: 'documents',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: [...MEMBERSHIP_TRANSACTION_STATUSES],
      admin: { position: 'sidebar' },
    },
    {
      name: 'submittedBy',
      type: 'text',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'submittedAt',
      type: 'date',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'approvedBy',
      type: 'text',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'approvedAt',
      type: 'date',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'rejectedBy',
      type: 'text',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'rejectedAt',
      type: 'date',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'rejectionReason',
      type: 'textarea',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'postedAt',
      type: 'date',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'reversedBy',
      type: 'text',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'reversedAt',
      type: 'date',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'reversalReason',
      type: 'textarea',
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      index: true,
      admin: { position: 'sidebar' },
    },
    {
      name: 'narration',
      type: 'textarea',
    },
    {
      name: 'idempotencyKey',
      type: 'text',
      index: true,
      admin: {
        position: 'sidebar',
        description:
          'Client-supplied key that prevents duplicate submissions. Unique per company (enforced by a partial unique index).',
      },
    },
  ],
}
