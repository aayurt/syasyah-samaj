import type { CollectionConfig } from 'payload'
import type { Payload } from 'payload'
import { revalidateMappingsForTemplate } from '@/utilities/accountMappingValidation'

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
    read: ({ req }: any) => req.user && (req.user.role === 'super-admin' || req.user.role === 'admin'),
    update: ({ req }: any) => req.user && req.user.role === 'super-admin',
    delete: ({ req }: any) => req.user && req.user.role === 'super-admin',
  },
  hooks: {
    afterChange: [
      async ({ doc, req }: any) => {
        try {
          await revalidateMappingsForTemplate(req.payload, doc?.id)
        } catch { /* best effort */ }
        return doc
      },
    ],
    beforeValidate: [async ({ data, req }: any) => {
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

      return d
    }],
  },
  fields: [
    { name: 'name', type: 'text', required: true, admin: { description: 'Template account name' } },
    { name: 'code', type: 'text', required: true, admin: { description: 'Account code (unique per tenant)' } },
    { name: 'type', type: 'select', required: true, options: ['asset', 'liability', 'equity', 'income', 'expense'], admin: { description: 'Account type' } },
    { name: 'class', type: 'select', defaultValue: 'other', options: ['cash', 'bank', 'other'], admin: { description: 'Cash/bank classification' } },
    { name: 'parentTemplateGroup', type: 'relationship', relationTo: 'coa-template-groups' as any, admin: { description: 'Template group this account belongs to' } },
    { name: 'sourceTemplateAccountId', type: 'text', admin: { description: 'Original account id this template was cloned from' } },
    { name: 'level', type: 'number', defaultValue: 0, admin: { description: 'Hierarchy level', position: 'sidebar' } },
    // Optional tenant scoping
    { name: 'tenant', type: 'relationship', relationTo: 'tenants' as any, admin: { description: 'Parent tenant' } },
    { name: 'sortOrder', type: 'number', defaultValue: 0, admin: { description: 'Display order' } },
    // Immutable but tracked
    { name: 'isSystem', type: 'checkbox', defaultValue: false, admin: { description: 'System template — only descriptive edits allowed' } },
    { name: 'active', type: 'checkbox', defaultValue: true },
    { name: 'description', type: 'textarea', admin: { description: 'Optional note or heading context' } },
  ],
}

/** Ensure code is indexed for lookups within a tenant */
export const config = CoaTemplateAccounts