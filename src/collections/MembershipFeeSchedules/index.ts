import {
  isCentralUser,
  isIllakaUser,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
  userTenantId,
} from '@/access/tenantScoped'
import type { CollectionConfig, PayloadRequest } from 'payload'
import { ValidationError } from 'payload'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import {
  MembershipPolicyError,
  parseAdDateString,
  relationIdOf,
  resolveFeeSchedule,
  toAdDateString,
  validateFeeSchedule,
} from '@/utilities/membershipPolicy'
import { toNum } from '@/utilities/journalValidation'

/**
 * Effective-dated membership fees per category.
 *
 * A row with `tenant = null` is the org-wide default; a row with a company is
 * that illaka's override. Resolution (used by transactions and the /resolve
 * endpoint) prefers the company row, then the org-wide row, and only active
 * rows whose inclusive effective window covers the transaction date.
 *
 * Non-overlapping rule: two ACTIVE schedules for the same category **and the
 * same tenant scope** may not overlap. Company overrides and the org-wide
 * default intentionally overlap — that is what makes the fallback work.
 */

/** Tenant assignment that allows `null` (org-wide) only for central users. */
async function assignFeeScheduleTenant({ data, req }: any) {
  if (!data) return data
  const d = data as Record<string, any>
  const user = req?.user
  if (!user) return data // system/seed write; tenant is whatever was supplied
  if (isIllakaUser(user)) {
    const assigned = userTenantId(user)
    if (assigned) d.tenant = assigned
    else delete d.tenant
    return data
  }
  if (isCentralUser(user)) {
    // Central users may write a company-specific override or an org-wide row.
    if (d.tenant === '') d.tenant = null
    return data
  }
  return data
}

function feeScheduleValidationError(message: string): ValidationError {
  return new ValidationError({
    collection: 'membership-fee-schedules',
    errors: [{ message, path: 'effectiveFrom' }],
  })
}

export const MembershipFeeSchedules: CollectionConfig = {
  slug: 'membership-fee-schedules',
  labels: { singular: 'Membership Fee Schedule', plural: 'Membership Fee Schedules' },
  admin: {
    useAsTitle: 'category',
    group: 'Billing',
    defaultColumns: ['category', 'tenant', 'effectiveFrom', 'effectiveTo', 'fee', 'status'],
    description:
      'Effective-dated membership fees. Tenant-specific rows override the org-wide default for their effective window.',
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  hooks: {
    beforeValidate: [
      assignFeeScheduleTenant,
      async ({ data, req, operation, originalDoc }) => {
        if (!data) return data
        const d = data as Record<string, any>
        await assertCompanyAccess(req.payload as any, req, {
          module: 'membership',
          resource: 'membership',
          action: operation === 'create' ? 'create' : 'edit',
        })

        if (d.status == null) d.status = 'active'
        if (d.currency == null || d.currency === '') d.currency = 'NPR'
        if (d.fee != null) d.fee = Math.max(0, Math.round(toNum(d.fee) * 100) / 100)
        if (d.maxDiscountPct != null) {
          d.maxDiscountPct = Math.min(100, Math.max(0, Math.round(toNum(d.maxDiscountPct) * 100) / 100))
        } else if (d.allowDiscount === true) {
          d.maxDiscountPct = 0
        }

        // Default the duration from the category (legacy rows carry periodMonths).
        const categoryId = relationIdOf(d.category ?? (originalDoc as any)?.category)
        if (categoryId && (d.durationMonths == null || Number(d.durationMonths) <= 0)) {
          try {
            const category = (await req.payload.findByID({
              collection: 'membership-types',
              id: categoryId,
              depth: 0,
            })) as any
            const duration =
              Number(category?.durationMonths) || Number(category?.periodMonths) || 12
            d.durationMonths = duration
          } catch {
            /* category validation surfaces the real problem */
          }
        }

        // Overlap check against the other active rows in the same tenant scope.
        const effectiveFrom = parseAdDateString(d.effectiveFrom ?? (originalDoc as any)?.effectiveFrom)
        if (effectiveFrom) {
          const tenantId = relationIdOf(d.tenant)
          const existing = (await (req.payload as any).find({
            collection: 'membership-fee-schedules',
            where: {
              and: [
                { category: { equals: categoryId } },
                { status: { equals: 'active' } },
                ...(tenantId
                  ? [{ tenant: { equals: tenantId } }]
                  : [{ tenant: { exists: false } }]),
              ],
            },
            limit: 200,
            depth: 0,
            pagination: false,
            overrideAccess: true,
          })) as any
          const rows = (existing?.docs ?? []).filter(
            (row: any) => String(row.id) !== String(originalDoc?.id ?? ''),
          )
          const errors = validateFeeSchedule(
            {
              id: (originalDoc as any)?.id,
              category: categoryId,
              tenant: d.tenant ?? null,
              effectiveFrom: toAdDateString(effectiveFrom),
              effectiveTo: d.effectiveTo ?? null,
              fee: toNum(d.fee),
              durationMonths: Number(d.durationMonths ?? 12),
              allowDiscount: Boolean(d.allowDiscount),
              maxDiscountPct: toNum(d.maxDiscountPct),
              status: d.status,
            } as any,
            rows,
          )
          if (errors.length > 0) throw feeScheduleValidationError(errors[0] as string)
        }
        return data
      },
    ],
    beforeDelete: [
      async ({ req }) => {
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
      // GET /api/membership-fee-schedules/resolve?category=&date=&tenant=
      path: '/resolve',
      method: 'get',
      handler: async (req: PayloadRequest) => {
        if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        const url = new URL(req.url ?? 'http://localhost')
        const categoryParam = url.searchParams.get('category')
        const dateParam = url.searchParams.get('date')
        const tenantParam = url.searchParams.get('tenant')

        if (!categoryParam) {
          return Response.json(
            { error: 'A membership category is required (?category=<membership-type-id>).' },
            { status: 400 },
          )
        }
        let date: string
        try {
          const parsed = parseAdDateString(dateParam || new Date().toISOString())
          if (!parsed) throw new MembershipPolicyError('Invalid date.')
          date = toAdDateString(parsed)
        } catch {
          return Response.json(
            { error: `Invalid effective date "${dateParam}": expected YYYY-MM-DD.` },
            { status: 400 },
          )
        }

        // Illaka users are forced to their own company; central users may pass
        // an explicit tenant or omit it (org-wide only).
        let tenantId: string | null = tenantParam
        if (isIllakaUser(req.user)) tenantId = (userTenantId(req.user) as string) ?? null
        else if (!isCentralUser(req.user)) {
          return Response.json({ error: 'Forbidden' }, { status: 403 })
        }

        try {
          await assertCompanyAccess(req.payload as any, req, {
            module: 'membership',
            resource: 'membership',
            action: 'view',
          })
        } catch (err) {
          return Response.json({ error: (err as Error).message }, { status: 403 })
        }

        const query: any[] = [
          { category: { equals: categoryParam } },
          { status: { equals: 'active' } },
        ]
        if (tenantId) {
          query.push({
            or: [{ tenant: { equals: tenantId } }, { tenant: { exists: false } }],
          })
        } else {
          query.push({ tenant: { exists: false } })
        }

        const result = (await (req.payload as any).find({
          collection: 'membership-fee-schedules',
          where: { and: query },
          limit: 200,
          depth: 1,
          pagination: false,
          overrideAccess: true,
        })) as any
        const resolved = resolveFeeSchedule(result?.docs ?? [], {
          categoryId: categoryParam,
          tenantId,
          date,
        })
        if (!resolved) {
          return Response.json(
            {
              error: `No active fee schedule for category ${categoryParam} effective on ${date} for ${
                tenantId ? `company ${tenantId}` : 'the org-wide default'
              }. Add a fee schedule for that period.`,
              category: categoryParam,
              date,
              tenant: tenantId,
            },
            { status: 404 },
          )
        }
        return Response.json({ schedule: resolved, resolvedFor: { category: categoryParam, tenant: tenantId, date } })
      },
    },
  ],
  fields: [
    {
      name: 'category',
      type: 'relationship',
      relationTo: 'membership-types',
      required: true,
      index: true,
    },
    {
      name: 'effectiveFrom',
      type: 'date',
      required: true,
      admin: { description: 'First day this fee applies (inclusive).' },
    },
    {
      name: 'effectiveTo',
      type: 'date',
      admin: { description: 'Last day this fee applies (inclusive). Leave empty for open-ended.' },
    },
    {
      name: 'fee',
      type: 'number',
      required: true,
      min: 0,
      admin: { description: 'Membership fee in NPR.' },
    },
    {
      name: 'currency',
      type: 'text',
      defaultValue: 'NPR',
    },
    {
      name: 'durationMonths',
      type: 'number',
      min: 1,
      admin: { description: 'Months of validity granted by paying this fee.' },
    },
    {
      name: 'allowDiscount',
      type: 'checkbox',
      defaultValue: false,
    },
    {
      name: 'maxDiscountPct',
      type: 'number',
      min: 0,
      max: 100,
      defaultValue: 0,
      admin: { description: 'Maximum discount as a percentage of the fee (0-100).' },
    },
    {
      name: 'allowOverride',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'Allow an authorised role to override the fee or discount limit.' },
    },
    {
      name: 'overrideRequiresRole',
      type: 'select',
      hasMany: true,
      options: [
        { label: 'Super Admin', value: 'super-admin' },
        { label: 'Admin', value: 'admin' },
        { label: 'Central Executive', value: 'central-exec' },
        { label: 'Central Treasurer', value: 'central-treasurer' },
        { label: 'Illaka Chair', value: 'illaka-chair' },
        { label: 'Illaka Treasurer', value: 'illaka-treasurer' },
      ],
      admin: { description: 'Roles allowed to authorise a fee/discount override.' },
    },
    {
      name: 'approvalThreshold',
      type: 'number',
      min: 0,
      admin: { description: 'Amount above which approval is required (0 = settings default).' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Superseded', value: 'superseded' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      index: true,
      admin: {
        position: 'sidebar',
        description: 'Leave empty for the org-wide default. Central users only.',
      },
    },
    {
      name: 'notes',
      type: 'textarea',
    },
  ],
}
