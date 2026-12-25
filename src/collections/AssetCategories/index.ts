import type { CollectionConfig } from 'payload'

import {
  isBillingUser,
  resolveScopedTenant,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import {
  DEFAULT_ASSET_CATEGORIES,
  DEPRECIATION_CONVENTIONS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_METHODS,
  NEPAL_TAX_CLASSES,
  type AssetType,
} from '@/lib/accountingFrameworks'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { assignTenant } from '@/utilities/tenantScope'

const ASSET_TYPE_OPTIONS = [
  { label: 'Fixed asset (tangible)', value: 'tangible' },
  { label: 'Intangible asset', value: 'intangible' },
  { label: 'Goodwill', value: 'goodwill' },
]

/**
 * Company-scoped asset categories.
 *
 * Each category carries the default depreciation method, life, rate, residual
 * %, frequency and GL mapping. An asset may override any of these; the
 * category is the accounting policy normal case. Categories are data, not code:
 * the same collection serves tangible assets, intangibles and goodwill.
 */
export const AssetCategories: CollectionConfig = {
  slug: 'asset-categories',
  labels: { singular: 'Asset Category', plural: 'Asset Categories' },
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    defaultColumns: ['code', 'name', 'assetType', 'method', 'usefulLifeYears', 'active'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      /**
       * POST /api/asset-categories/seed-defaults
       * Idempotently create the built-in categories for the active company.
       * Existing codes are never overwritten, so local policy edits survive.
       */
      path: '/seed-defaults',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
        let body: any = {}
        try {
          body = await req.json?.()
        } catch {
          body = {}
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(
          req,
          body?.tenant ?? searchParams.get('tenant') ?? (req as any)?.data?.tenant ?? null,
        )
        if (!tenant) {
          return Response.json({ error: 'A company is required.' }, { status: 400 })
        }
        await assertCompanyAccess(req.payload, req, {
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'edit',
        })
        const existing = await req.payload.find({
          collection: 'asset-categories',
          where: { tenant: { equals: tenant } },
          limit: 500,
          depth: 0,
          overrideAccess: true,
        })
        const codes = new Set(existing.docs.map((d: any) => String(d.code)))
        const created: number[] = []
        for (const category of DEFAULT_ASSET_CATEGORIES) {
          if (codes.has(category.code)) continue
          const doc = await req.payload.create({
            collection: 'asset-categories',
            data: {
              ...category,
              // resolveScopedTenant returns the canonical string id for where
              // clauses; relationship writes need the numeric id.
              tenant: (/^\d+$/.test(String(tenant)) ? Number(tenant) : tenant) as any,
              active: true,
              isDefault: true,
            } as any,
            overrideAccess: true,
            depth: 0,
          })
          created.push((doc as any).id)
        }
        return Response.json({
          tenant,
          created: created.length,
          total: existing.totalDocs + created.length,
          docs: created,
        })
      },
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      async ({ data, req, operation, originalDoc }) => {
        if (!data) return data
        await assertCompanyAccess(req.payload, req, {
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: operation === 'create' ? 'create' : 'edit',
        })
        const tenantId = (data as any).tenant && typeof (data as any).tenant === 'object'
          ? (data as any).tenant.id
          : (data as any).tenant
        const code = String((data as any).code ?? '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '')
        if (!code) throw new Error('A category code is required.')
        ;(data as any).code = code
        if (!String((data as any).name ?? '').trim()) {
          throw new Error('A category name is required.')
        }
        if (tenantId) {
          const dup = await req.payload.find({
            collection: 'asset-categories',
            where: {
              and: [
                { tenant: { equals: tenantId } },
                { code: { equals: code } },
              ],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          const other = dup.docs?.[0] as any
          if (other && String(other.id) !== String((originalDoc as any)?.id)) {
            throw new Error(`Category code "${code}" already exists for this company.`)
          }
        }
        const method = (data as any).method
        const life = Number((data as any).usefulLifeYears) || 0
        if (method === 'none') {
          ;(data as any).usefulLifeYears = 0
          ;(data as any).annualRatePercent = null
        } else if ((data as any).annualRatePercent == null && life > 0) {
          ;(data as any).annualRatePercent =
            method === 'double-declining-balance'
              ? Math.round((200 / life) * 100) / 100
              : Math.round((100 / life) * 100) / 100
        }
        if ((data as any).residualPercent == null) (data as any).residualPercent = 0
        if (!(data as any).frequency) (data as any).frequency = 'annual'
        if (!(data as any).convention) (data as any).convention = 'next-month'
        return data
      },
    ],
  },
  fields: [
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      index: true,
      admin: { position: 'sidebar' },
    },
    {
      name: 'code',
      type: 'text',
      required: true,
      index: true,
      admin: { description: 'Stable short code, unique per company.' },
    },
    { name: 'name', type: 'text', required: true },
    {
      name: 'description',
      type: 'textarea',
    },
    {
      name: 'assetType',
      type: 'select',
      required: true,
      defaultValue: 'tangible',
      options: ASSET_TYPE_OPTIONS,
      admin: { description: 'Drives whether the register reports a fixed asset, an intangible or goodwill.' },
    },
    {
      name: 'method',
      type: 'select',
      required: true,
      defaultValue: 'straight-line',
      options: DEPRECIATION_METHODS.map((m) => ({ label: m.label, value: m.value })),
    },
    {
      name: 'usefulLifeYears',
      type: 'number',
      required: true,
      defaultValue: 5,
      min: 0,
      max: 100,
      admin: { description: '0 for land / non-depreciable assets.' },
    },
    {
      name: 'annualRatePercent',
      type: 'number',
      min: 0,
      max: 100,
      admin: {
        description:
          'Annual WDV/DDB rate. Left blank for straight-line, where it is 100 ÷ useful life.',
      },
    },
    {
      name: 'residualPercent',
      type: 'number',
      defaultValue: 0,
      min: 0,
      max: 100,
      admin: { description: 'Residual value as a percentage of cost.' },
    },
    {
      name: 'frequency',
      type: 'select',
      defaultValue: 'annual',
      options: DEPRECIATION_FREQUENCIES.map((f) => ({ label: f.label, value: f.value })),
    },
    {
      name: 'convention',
      type: 'select',
      defaultValue: 'next-month',
      options: DEPRECIATION_CONVENTIONS.map((c) => ({ label: c.label, value: c.value })),
    },
    {
      name: 'taxClass',
      type: 'select',
      options: NEPAL_TAX_CLASSES.map((c) => ({ label: `${c.code} — ${c.ratePercent}%`, value: c.code })),
      admin: { description: 'Nepal Income Tax Act Schedule 2 block for the tax book (optional).' },
    },
    {
      name: 'taxRatePercent',
      type: 'number',
      min: 0,
      max: 100,
    },
    {
      type: 'collapsible',
      label: 'GL accounts (category overrides)',
      fields: [
        {
          name: 'assetAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Asset / cost control account for this category.' },
        },
        {
          name: 'accumulatedAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Accumulated depreciation / amortisation contra-asset.' },
        },
        {
          name: 'expenseAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Depreciation / amortisation expense account.' },
        },
      ],
    },
    {
      name: 'active',
      type: 'checkbox',
      defaultValue: true,
    },
    {
      name: 'isDefault',
      type: 'checkbox',
      defaultValue: false,
      admin: { readOnly: true, description: 'Created by the built-in category seed.' },
    },
  ],
}
