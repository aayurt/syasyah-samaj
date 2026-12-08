import { isAdmin } from '@/access/admin'
import type { CollectionConfig } from 'payload'
import { ValidationError } from 'payload'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { syncMembersFromGoogleSheet } from '@/utilities/syncSheets'
import {
  isIllakaUser,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
  userTenantId,
} from '@/access/tenantScoped'
import { assignTenant } from '@/utilities/tenantScope'
import {
  deriveMembershipStatus,
  parseAdDateString,
  toAdDateString,
  validateBsDateString,
} from '@/utilities/membershipPolicy'
import {
  buildMembershipHistory,
  createMembershipTransaction,
  findActiveFeeSchedule,
  loadMembershipCategory,
  loadMembershipSettings,
  memberCategoryId,
  nextRenewalStart,
  submitMembershipTransaction,
  approveMembershipTransaction,
  postMembershipTransaction,
  type CreateMembershipTransactionInput,
} from '@/collections/MembershipTransactions/service'
import { DISTRICTS } from '@/lib/districts'

function todayAd(): string {
  return toAdDateString(parseAdDateString(new Date().toISOString())!)
}

async function readBody(req: any): Promise<any> {
  try {
    return (await req.json?.()) ?? {}
  } catch {
    return {}
  }
}

function apiError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status })
}

/** Enforce that an illaka user only touches members inside their company. */
async function assertMemberAccess(payload: any, req: any, member: any): Promise<void> {
  await assertCompanyAccess(payload, req, {
    module: 'membership',
    resource: 'members',
    action: 'view',
  })
  if (isIllakaUser(req.user)) {
    const own = String(userTenantId(req.user) ?? '')
    const memberTenant = member?.tenant && typeof member.tenant === 'object' ? member.tenant.id : member?.tenant
    if (own && String(memberTenant ?? '') !== own) {
      const err: any = new Error('This member belongs to another company.')
      err.statusCode = 403
      throw err
    }
  }
}

/**
 * Create → submit → approve → post, returning as far as the caller's
 * permissions and the company approval policy allow.
 */
async function chargeMembershipFee(
  payload: any,
  req: any,
  input: CreateMembershipTransactionInput,
): Promise<{
  transaction: any
  document?: any
  receiptNumber?: string
  journalEntry?: any
  pending?: 'submit' | 'approval'
  duplicate?: boolean
}> {
  const created = await createMembershipTransaction(payload, req, input)
  let tx = created.transaction

  if (tx.status === 'posted') {
    return {
      transaction: tx,
      document: tx.document,
      receiptNumber: tx.receiptNumber,
      duplicate: created.duplicate,
    }
  }
  if (tx.status === 'reversed' || tx.status === 'rejected' || tx.status === 'cancelled') {
    throw new Error(`This membership transaction was already ${tx.status}; create a new one instead.`)
  }

  if (tx.status === 'draft') {
    try {
      tx = await submitMembershipTransaction(payload, req, tx.id)
    } catch (err: any) {
      if (Number(err?.statusCode) === 403) return { transaction: tx, pending: 'submit' }
      throw err
    }
  }

  const settings = await loadMembershipSettings(payload)
  if (settings.membershipApprovalEnabled && tx.status === 'submitted') {
    try {
      tx = await approveMembershipTransaction(payload, req, tx.id)
    } catch (err: any) {
      if (Number(err?.statusCode) === 403) return { transaction: tx, pending: 'approval' }
      throw err
    }
  }

  // When the policy disables approval an admin may post a submitted transaction
  // directly; the collection hook allows that transition in /post.
  const result = await postMembershipTransaction(payload, req, tx.id)
  return {
    transaction: result.transaction,
    document: result.document,
    receiptNumber: result.receiptNumber,
    journalEntry: result.journalEntry,
    duplicate: created.duplicate,
  }
}

function txErrorMessage(err: any): string {
  const ve = err?.data as { errors?: { message?: string }[] } | undefined
  return ve?.errors?.[0]?.message || err?.message || 'Membership action failed'
}

export const Members: CollectionConfig = {
  slug: 'members',
  access: {
    create: scopedCreate,
    delete: scopedDelete,
    read: scopedRead,
    update: scopedUpdate,
  },
  hooks: {
    beforeValidate: [
      assignTenant,
      // Normalise the membership master fields: keep the legacy
      // `membershipType` and the new `membershipCategory` in sync, generate a
      // stable member code for new members, validate the BS mirror, and derive
      // the status from the validity window when the caller supplies one.
      async ({ data, req, operation }) => {
        if (!data) return data
        const d = data as Record<string, any>
        if (d.membershipCategory != null && d.membershipType == null) {
          d.membershipType = d.membershipCategory
        }
        if (d.membershipType != null && d.membershipCategory == null) {
          d.membershipCategory = d.membershipType
        }
        if (d.joinDateBs != null && d.joinDateBs !== '') {
          try {
            d.joinDateBs = validateBsDateString(d.joinDateBs, 'join date (BS)')
          } catch (err) {
            throw new ValidationError({
              collection: 'members',
              errors: [{ message: (err as Error).message, path: 'joinDateBs' }],
            })
          }
        }
        if (operation === 'create' && !String(d.memberCode ?? '').trim()) {
          try {
            const res = (await req.payload.find({
              collection: 'members',
              sort: '-id',
              limit: 1,
              depth: 0,
              pagination: false,
              overrideAccess: true,
            })) as any
            const next = Number(res?.docs?.[0]?.id ?? 0) + 1
            d.memberCode = `MEM-${String(next).padStart(5, '0')}`
          } catch {
            /* memberCode stays empty; membership posting will demand one */
          }
        }
        if (d.validFrom && d.validTo && d.membershipStatus !== 'suspended') {
          d.membershipStatus = deriveMembershipStatus({
            validFrom: d.validFrom,
            validTo: d.validTo,
            currentStatus: d.membershipStatus,
          })
        }
        return data
      },
      async ({ req, operation }) => {
        await assertCompanyAccess(req.payload, req, {
          module: 'membership',
          resource: 'members',
          action: operation === 'create' ? 'create' : 'edit',
        })
      },
    ],
    beforeDelete: [
      async ({ req }) => {
        await assertCompanyAccess(req.payload, req, {
          module: 'membership',
          resource: 'members',
          action: 'delete',
        })
      },
    ],
  },
  admin: {
    useAsTitle: 'fullName',
    group: 'User Management',
    defaultColumns: ['fullName', 'memberCode', 'email', 'membershipStatus', 'renewalDate'],
    components: {
      beforeListTable: ['@/components/admin/SyncSheets/index#SyncSheets'],
    },
  },
  endpoints: [
    {
      path: '/sync-sheets',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isAdmin({ req })) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const { sheetUrl, tenantId, selectedIndices, removeIndices } = (await req.json!()) as {
            sheetUrl: string
            tenantId?: number | string
            selectedIndices?: number[]
            removeIndices?: number[]
          }
          const result = await syncMembersFromGoogleSheet(req.payload, sheetUrl, { tenantId, selectedIndices, removeIndices })
          return Response.json(result)
        } catch (error: any) {
          return Response.json({ error: error.message }, { status: 500 })
        }
      },
    },
    /**
     * Backwards-compatible "pay fee" endpoint.
     *
     * Replaces the old raw-SQL receipt insert with the proper transaction
     * pipeline (create → approve → post). The response shape is unchanged so
     * the existing billing UI keeps working.
     */
    {
      path: '/:id/pay-fee',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isAdmin({ req })) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) return apiError('Missing member id', 400)
        const body = await readBody(req)
        try {
          const member = (await req.payload.findByID({
            collection: 'members',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any
          if (!member) return apiError('Member not found', 404)
          await assertMemberAccess(req.payload, req, member)

          const categoryId = memberCategoryId(member)
          if (!categoryId) return apiError('Member has no membership type assigned.', 400)
          const category = await loadMembershipCategory(req.payload as any, categoryId)
          const tenantId = member.tenant && typeof member.tenant === 'object' ? member.tenant.id : member.tenant
          if (!tenantId) return apiError('Member has no illaka assigned.', 400)

          const today = todayAd()
          const feeType =
            member.lastReceipt || member.validTo || member.renewalDate ? 'renewal' : 'new-registration'
          const validFrom = nextRenewalStart(member, today)

          // Legacy data predates fee schedules: fall back to the category's
          // configured fee with an explicit, attributed override rather than
          // failing the payment outright.
          const schedule = await findActiveFeeSchedule(req.payload as any, {
            categoryId,
            tenantId,
            date: today,
          })
          const legacyFee = Number((category as any)?.fee) || 0
          const input: CreateMembershipTransactionInput = {
            member: id,
            category: categoryId,
            feeType,
            paymentDate: today,
            validFrom,
            paymentMethod: String(body?.paymentMethod ?? 'bank'),
            cashOrBank: body?.cashOrBank ?? null,
            referenceNo: body?.referenceNo ?? null,
            narration: `${(category as any)?.name ?? 'Membership'} membership fee — ${member.fullName}`,
            idempotencyKey: body?.idempotencyKey ?? `member-${id}-${feeType}-${today}`,
            tenant: tenantId,
          }
          if (!schedule && legacyFee > 0) {
            input.grossFee = legacyFee
            input.grossFeeOverride = true
            input.grossFeeOverrideReason =
              'Legacy membership-type fee (no active fee schedule configured for this period).'
            input.grossFeeOverrideAuthorisedBy = String(req.user.email ?? '') || 'system'
          }

          const result = await chargeMembershipFee(req.payload as any, req, input)

          const fresh = (await req.payload.findByID({
            collection: 'members',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any
          const renewalDate = result.transaction?.validTo ?? fresh?.renewalDate ?? null
          if (result.pending) {
            return Response.json(
              {
                message:
                  result.pending === 'approval'
                    ? 'Membership fee recorded and submitted — awaiting approval before the receipt is issued.'
                    : 'Membership fee recorded — awaiting submission permissions.',
                transactionId: result.transaction?.id ?? null,
                status: result.transaction?.status ?? null,
                receiptId: null,
                journalEntry: null,
                receiptNumber: null,
                amount: result.transaction?.netAmount ?? 0,
                renewalDate,
              },
              { status: 202 },
            )
          }

          return Response.json({
            message: 'Fee paid successfully',
            transactionId: result.transaction?.id ?? null,
            receiptId: result.document?.id ?? result.transaction?.document ?? null,
            journalEntry: result.journalEntry ?? null,
            receiptNumber: result.receiptNumber ?? result.transaction?.receiptNumber ?? null,
            amount: result.transaction?.netAmount ?? 0,
            renewalDate,
          })
        } catch (error: any) {
          const status =
            Number(error?.statusCode) || (error instanceof ValidationError ? 400 : 500)
          return Response.json({ error: txErrorMessage(error) }, { status })
        }
      },
    },
    /**
     * Renew a membership: creates a renewal transaction starting the day after
     * the current expiry and runs it through the approved posting pipeline.
     * Never writes a receipt directly.
     */
    {
      path: '/:id/renew',
      method: 'post',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = req.routeParams?.id as string
        if (!id) return apiError('Missing member id', 400)
        const body = await readBody(req)
        try {
          const member = (await req.payload.findByID({
            collection: 'members',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any
          if (!member) return apiError('Member not found', 404)
          await assertMemberAccess(req.payload, req, member)

          const categoryId = memberCategoryId(member) ?? body?.category ?? null
          if (!categoryId) return apiError('Member has no membership type assigned.', 400)
          const category = await loadMembershipCategory(req.payload as any, categoryId)
          const tenantId = member.tenant && typeof member.tenant === 'object' ? member.tenant.id : member.tenant
          if (!tenantId) return apiError('Member has no illaka assigned.', 400)

          const today = todayAd()
          const input: CreateMembershipTransactionInput = {
            member: id,
            category: categoryId,
            feeType: 'renewal',
            paymentDate: String(body?.paymentDate ?? today).slice(0, 10),
            paymentDateBs: body?.paymentDateBs ?? null,
            validFrom: body?.validFrom ?? nextRenewalStart(member, today),
            paymentMethod: String(body?.paymentMethod ?? 'bank'),
            cashOrBank: body?.cashOrBank ?? null,
            referenceNo: body?.referenceNo ?? null,
            discount: Number(body?.discount ?? 0) || 0,
            discountReason: body?.discountReason ?? null,
            overrideApplied: Boolean(body?.overrideApplied),
            narration:
              body?.narration ??
              `${(category as any)?.name ?? 'Membership'} renewal — ${member.fullName}`,
            idempotencyKey: body?.idempotencyKey ?? `member-${id}-renewal-${today}`,
            tenant: tenantId,
          }

          const result = await chargeMembershipFee(req.payload as any, req, input)
          return Response.json(
            {
              message: result.pending
                ? 'Renewal recorded and submitted for approval.'
                : 'Membership renewed successfully',
              transaction: result.transaction,
              receiptId: result.document?.id ?? result.transaction?.document ?? null,
              receiptNumber: result.receiptNumber ?? result.transaction?.receiptNumber ?? null,
              journalEntry: result.journalEntry ?? null,
              renewalDate: result.transaction?.validTo ?? null,
              pending: result.pending ?? null,
            },
            { status: result.pending ? 202 : 200 },
          )
        } catch (error: any) {
          const status =
            Number(error?.statusCode) || (error instanceof ValidationError ? 400 : 500)
          return Response.json({ error: txErrorMessage(error) }, { status })
        }
      },
    },
    /**
     * GET /api/members/:id/membership-history
     * Transactions, receipts, current validity window and outstanding dues.
     */
    {
      path: '/:id/membership-history',
      method: 'get',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const id = req.routeParams?.id as string
        if (!id) return apiError('Missing member id', 400)
        try {
          const member = (await req.payload.findByID({
            collection: 'members',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any
          if (!member) return apiError('Member not found', 404)
          await assertMemberAccess(req.payload, req, member)
          const history = await buildMembershipHistory(req.payload as any, member)
          return Response.json(history)
        } catch (error: any) {
          const status =
            Number(error?.statusCode) || (error instanceof ValidationError ? 400 : 500)
          return Response.json({ error: txErrorMessage(error) }, { status })
        }
      },
    },
    /**
     * GET /api/members/expiring?days=N
     * Members whose current membership expires within N days (default 30).
     */
    {
      path: '/expiring',
      method: 'get',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        try {
          await assertCompanyAccess(req.payload as any, req, {
            module: 'membership',
            resource: 'members',
            action: 'view',
          })
          const url = new URL(req.url ?? 'http://localhost')
          const requested = Number(url.searchParams.get('days') ?? 30)
          const days = Math.min(365, Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 30))
          const today = todayAd()
          const startOfToday = `${today}T00:00:00.000Z`
          const cutoffDate = new Date(parseAdDateString(today)!.getTime() + days * 86_400_000)
          const cutoff = `${toAdDateString(cutoffDate)}T23:59:59.999Z`

          const conditions: any[] = [
            { validTo: { greater_than_equal: startOfToday } },
            { validTo: { less_than_equal: cutoff } },
            { membershipStatus: { not_equals: 'lifetime' } },
          ]
          if (isIllakaUser(req.user)) {
            const own = userTenantId(req.user)
            if (!own) return Response.json({ days, count: 0, members: [] })
            conditions.push({ tenant: { equals: own } })
          } else {
            const tenantParam = url.searchParams.get('tenant')
            if (tenantParam) conditions.push({ tenant: { equals: tenantParam } })
          }

          const res = (await req.payload.find({
            collection: 'members',
            where: { and: conditions },
            sort: 'validTo',
            limit: 500,
            depth: 0,
            pagination: false,
            overrideAccess: false,
            user: req.user,
          })) as any

          const members = (res?.docs ?? []).map((m: any) => {
            const validTo = m.validTo ?? m.renewalDate ?? null
            const validToDate = parseAdDateString(validTo)
            const daysRemaining = validToDate
              ? Math.ceil((validToDate.getTime() - parseAdDateString(today)!.getTime()) / 86_400_000)
              : null
            return {
              id: m.id,
              fullName: m.fullName,
              memberCode: m.memberCode ?? null,
              email: m.email ?? null,
              phoneNumber: m.phoneNumber ?? null,
              membershipCategory: m.membershipCategory ?? m.membershipType ?? null,
              membershipStatus: m.membershipStatus ?? null,
              paymentStatus: m.paymentStatus ?? null,
              validTo,
              renewalDate: m.renewalDate ?? validTo,
              daysRemaining,
              tenant:
                m.tenant && typeof m.tenant === 'object' ? m.tenant.id : m.tenant ?? null,
            }
          })

          return Response.json({ days, count: members.length, members })
        } catch (error: any) {
          const status =
            Number(error?.statusCode) || (error instanceof ValidationError ? 400 : 500)
          return Response.json({ error: txErrorMessage(error) }, { status })
        }
      },
    },
  ],
  fields: [
    {
      name: 'fullName',
      type: 'text',
      required: true,
    },
    {
      name: 'email',
      type: 'email',
      required: true,
      unique: true,
    },
    {
      name: 'profileImage',
      type: 'upload',
      relationTo: 'media',
    },
    {
      name: 'bio',
      type: 'textarea',
      admin: {
        description: 'Short professional biography',
      },
    },
    {
      name: 'role',
      type: 'select',
      defaultValue: 'member',
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'Moderator', value: 'moderator' },
        { label: 'Member', value: 'member' },
        { label: 'VIP', value: 'vip' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'socialLinks',
      type: 'group',
      fields: [
        { name: 'twitter', type: 'text' },
        { name: 'linkedin', type: 'text' },
        { name: 'website', type: 'text' },
      ],
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Inactive', value: 'inactive' },
        { label: 'Suspended', value: 'suspended' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'joinedDate',
      type: 'date',
      defaultValue: () => new Date(),
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'phoneNumber',
      type: 'text',
    },
    {
      name: 'memberId',
      type: 'text',
      admin: {
        description: 'Unique Member ID from community records',
        position: 'sidebar',
      },
      index: true,
    },
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'expiryDate',
      type: 'date',
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'idCardDetails',
      type: 'group',
      fields: [
        {
          name: 'bloodGroup',
          type: 'text',
          admin: {
            description: 'Blood group (A+/A-/B+/B-/AB+/AB-/O+/O-)',
          },
        },
        {
          name: 'emergencyContact',
          type: 'text',
        },
      ],
    },
    // ── P2/P3 membership fields ─────────────────────────────────────────
    {
      name: 'memberCode',
      type: 'text',
      index: true,
      admin: {
        description: 'Membership number printed on receipts (auto-generated for new members).',
        position: 'sidebar',
      },
    },
    {
      name: 'membershipType',
      type: 'relationship',
      relationTo: 'membership-types',
      admin: {
        description: 'Membership category (Basic, Standard, Premium, etc.)',
        position: 'sidebar',
      },
    },
    {
      name: 'membershipCategory',
      type: 'relationship',
      relationTo: 'membership-types',
      admin: {
        description: 'Membership category used for fee schedules and validity (synced with Membership Type).',
        position: 'sidebar',
      },
    },
    {
      name: 'membershipStatus',
      type: 'select',
      defaultValue: 'inactive',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Expired', value: 'expired' },
        { label: 'Suspended', value: 'suspended' },
        { label: 'Inactive', value: 'inactive' },
        { label: 'Lifetime', value: 'lifetime' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'validFrom',
      type: 'date',
      admin: {
        description: 'First day of the current paid membership period (inclusive).',
        position: 'sidebar',
      },
    },
    {
      name: 'validTo',
      type: 'date',
      admin: {
        description: 'Last day of the current paid membership period (inclusive). Empty = lifetime.',
        position: 'sidebar',
      },
    },
    {
      name: 'joinDateBs',
      type: 'text',
      admin: {
        description: 'Join date in Bikram Sambat (YYYY-MM-DD mirror).',
        position: 'sidebar',
      },
    },
    {
      name: 'address',
      type: 'textarea',
      admin: { description: 'Current residential address.' },
    },
    {
      name: 'country',
      type: 'text',
      defaultValue: 'Nepal',
    },
    {
      name: 'renewalDate',
      type: 'date',
      admin: {
        description: 'When the current membership period expires',
        position: 'sidebar',
      },
    },
    {
      name: 'lastReceipt',
      type: 'relationship',
      relationTo: 'documents',
      admin: {
        description: 'Link to the latest membership fee receipt',
        position: 'sidebar',
      },
    },
    {
      name: 'paymentStatus',
      type: 'select',
      defaultValue: 'unpaid',
      options: [
        { label: 'Unpaid', value: 'unpaid' },
        { label: 'Paid', value: 'paid' },
        { label: 'Overdue', value: 'overdue' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    // ── Application group (paper-form parity fields) ──
    {
      name: 'application',
      type: 'group',
      admin: {
        description: 'Membership application form fields (paper-form parity).',
      },
      fields: [
        { name: 'citizenshipNo', type: 'text', admin: { description: 'Citizenship certificate number' } },
        { name: 'citizenshipIssuedDateBs', type: 'text', admin: { description: 'Citizenship issued date (BS, YYYY-MM-DD)' } },
        {
          name: 'citizenshipDistrict',
          type: 'select',
          options: DISTRICTS.map((d) => ({ label: d.label, value: d.value })),
          admin: { description: 'District where citizenship was issued' },
        },
        { name: 'addressPermanent', type: 'textarea', admin: { description: 'Permanent address' } },
        { name: 'addressTemporary', type: 'textarea', admin: { description: 'Temporary address' } },
        { name: 'mobile', type: 'text', admin: { description: 'Mobile number' } },
        { name: 'specialQualification', type: 'text', admin: { description: 'Special qualifications' } },
        { name: 'occupation', type: 'text', admin: { description: 'Occupation' } },
        { name: 'officeName', type: 'text', admin: { description: 'Office/employer name' } },
        { name: 'fatherName', type: 'text', admin: { description: "Father's name" } },
        { name: 'grandfatherName', type: 'text', admin: { description: "Grandfather's name" } },
        { name: 'fatherInLawName', type: 'text', admin: { description: "Father-in-law's name" } },
        { name: 'spouseName', type: 'text', admin: { description: "Spouse's name" } },
        { name: 'sonName', type: 'text', admin: { description: "Son's name" } },
        { name: 'daughterName', type: 'text', admin: { description: "Daughter's name" } },
        { name: 'appliedDateBs', type: 'text', admin: { description: 'Application date (BS, YYYY-MM-DD)' } },
      ],
    },
  ],
}
