import type { CollectionConfig } from 'payload'
import type { Payload } from 'payload'
import { revalidateMappingsForTemplate } from '@/utilities/accountMappingValidation'
import { statementSectionOptions, validateSectionForStatement } from '@/utilities/statementSections'
import {
  seedStatementTemplatesForAllParents,
  seedStatementTemplatesForParent,
} from '@/utilities/statementTemplateSeeding'
import { resolveUserAccountingEntityId } from '@/utilities/accountingEntity'

/**
 * coa-template-accounts — individual account templates that can be
 * cloned into new GL accounts. Each template tracks the source account
 * for auditability.
 *
 * When a user clicks "Clone from parent", a new account is created with
 * data copied from this template, and source_template_account_id is set
 * so the lineage can be traced.
 *
 * Templates are scoped to a parent tenant via their template group.
 */
export const CoaTemplateAccounts: CollectionConfig = {
  slug: 'coa-template-accounts',
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    description: 'Individual account templates. Clone from parent to create new GL accounts.',
  },
  access: {
    create: ({ req }: any) => req.user && req.user.role === 'super-admin',
    // Super-admin sees all; admin sees all; other central roles see the
    // templates of their accounting entity plus legacy shared templates.
    // Illaka/viewer roles do not read the template registry directly.
    read: async ({ req }: any) => {
      if (!req.user) return false
      if (req.user.role === 'super-admin' || req.user.role === 'admin') return true
      if (!String(req.user.role || '').startsWith('central-')) return false
      const entity = await resolveUserAccountingEntityId(req.payload, req.user)
      if (entity == null) return false
      return {
        or: [{ tenant: { equals: entity } }, { tenant: { equals: null } }],
      }
    },
    update: ({ req }: any) => req.user && req.user.role === 'super-admin',
    delete: ({ req }: any) => req.user && req.user.role === 'super-admin',
  },
  endpoints: [
    {
      // Phase 5.3.1 — idempotent seeding of the canonical statement templates
      // for a parent accounting entity (or every parent when no tenant given).
      path: '/seed-statement-templates',
      method: 'post',
      handler: async (req: any) => {
        if (!req.user || req.user.role !== 'super-admin') {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = ((await req.json?.()) ?? {}) as { tenant?: number | string }
          const summary = body.tenant
            ? await seedStatementTemplatesForParent(req.payload, body.tenant)
            : await seedStatementTemplatesForAllParents(req.payload)
          return Response.json({ success: true, summary })
        } catch (error: any) {
          return Response.json(
            { error: error?.message ? String(error.message) : 'Seeding failed.' },
            { status: 400 },
          )
        }
      },
    },
  ],
  hooks: {
    afterChange: [
      async ({ doc, req }: any) => {
        try {
          await revalidateMappingsForTemplate(req.payload, doc?.id)
        } catch {
          /* best effort */
        }
        return doc
      },
    ],
    beforeValidate: [
      async ({ data, req }: any) => {
        const d = data as any
        if (!d) return data

        // Auto-generate code if not provided
        if (!d.code && d.name) {
          d.code = d.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 20)
        }

        // Auto-compute hierarchy level if there's a parent template group
        if (d.parentTemplateGroup && req?.payload) {
          const group = await req.payload.findByID({
            collection: 'coa-template-groups',
            id: d.parentTemplateGroup,
            depth: 0,
            overrideAccess: true,
          })
          d.level = Number((group as any)?.level ?? 0) + 1
        } else if (d.level == null) {
          d.level = 0
        }

        // Phase 5.3.1 — a statement section must agree with its statement.
        const sectionError = validateSectionForStatement(d.statementSection, d.financialStatement)
        if (sectionError) throw new Error(sectionError)

        return d
      },
    ],
  },
  fields: [
    { name: 'name', type: 'text', required: true, admin: { description: 'Template account name' } },
    {
      name: 'code',
      type: 'text',
      required: true,
      admin: { description: 'Account code (unique per tenant)' },
    },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: ['asset', 'liability', 'equity', 'income', 'expense'],
      admin: { description: 'Account type' },
    },
    {
      name: 'class',
      type: 'select',
      defaultValue: 'other',
      options: ['cash', 'bank', 'other'],
      admin: { description: 'Cash/bank classification' },
    },
    {
      name: 'parentTemplateGroup',
      type: 'relationship',
      relationTo: 'coa-template-groups' as any,
      admin: { description: 'Template group this account belongs to' },
    },
    {
      name: 'sourceTemplateAccountId',
      type: 'text',
      admin: { description: 'Original account id this template was cloned from' },
    },
    {
      name: 'level',
      type: 'number',
      defaultValue: 0,
      admin: { description: 'Hierarchy level', position: 'sidebar' },
    },
    // Optional tenant scoping
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants' as any,
      admin: { description: 'Parent tenant' },
    },
    { name: 'sortOrder', type: 'number', defaultValue: 0, admin: { description: 'Display order' } },
    // Immutable but tracked
    {
      name: 'isSystem',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'System template — only descriptive edits allowed' },
    },
    { name: 'active', type: 'checkbox', defaultValue: true },
    {
      name: 'financialStatement',
      type: 'select',
      options: [
        { label: 'Balance Sheet', value: 'balance-sheet' },
        { label: 'Income Statement', value: 'income-statement' },
      ],
      admin: { description: 'Financial statement classification (mirrors gl-accounts).' },
    },
    // Phase 5.3.1 — presentation section. Nullable: legacy templates remain
    // unclassified until the deterministic backfill runs.
    {
      name: 'statementSection',
      type: 'select',
      options: statementSectionOptions,
      admin: { description: 'Balance-sheet / P&L presentation section (mirrors gl-accounts).' },
    },
    {
      name: 'normalBalance',
      type: 'select',
      defaultValue: 'debit',
      options: [
        { label: 'Debit', value: 'debit' },
        { label: 'Credit', value: 'credit' },
      ],
      admin: { description: 'Normal balance direction (mirrors gl-accounts).' },
    },
    {
      name: 'currencyCode',
      type: 'text',
      defaultValue: 'NPR',
      admin: { description: 'Currency code (mirrors gl-accounts).' },
    },
    {
      name: 'description',
      type: 'textarea',
      admin: { description: 'Optional note or heading context' },
    },
  ],
}

/** Ensure code is indexed for lookups within a tenant */
export const config = CoaTemplateAccounts
