import type { CollectionConfig } from 'payload'
import type { Payload } from 'payload'

/**
 * coa-template-groups — template groups that classify template accounts.
 * Each group sits under a parent tenant and can have a hierarchy.
 * Groups are scoped to a single legal entity (tenant).
 */
export const CoaTemplateGroups: CollectionConfig = {
  slug: 'coa-template-groups',
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    description: 'Template groups classify template accounts. One group per parent tenant.',
  },
  access: {
    create: ({ req }: any) => req.user && req.user.role === 'super-admin',
    read: ({ req }: any) => req.user && (req.user.role === 'super-admin' || req.user.role === 'admin'),
    update: ({ req }: any) => req.user && req.user.role === 'super-admin',
    delete: ({ req }: any) => req.user && req.user.role === 'super-admin',
  },
  hooks: {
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

      // Auto-compute hierarchy level from parent chain.
      if (d.parent && req?.payload) {
        const parentId = typeof d.parent === 'object' ? d.parent?.id : d.parent
        const parent = await req.payload.findByID({
          collection: 'coa-template-groups',
          id: parentId,
          depth: 0,
          overrideAccess: true,
        })
        d.level = Number((parent as any)?.level ?? 0) + 1
      } else if (d.level == null) {
        d.level = 0
      }

      return d
    }],
  },
  fields: [
    { name: 'name', type: 'text', required: true, admin: { description: 'Group name' } },
    { name: 'type', type: 'select', required: true, options: ['asset', 'liability', 'equity', 'income', 'expense'], admin: { description: 'Account type for this group' } },
    { name: 'parent', type: 'relationship', relationTo: 'coa-template-groups' as any, admin: { description: 'Parent group for hierarchical tree' } },
    { name: 'code', type: 'text', required: true, admin: { description: 'Short code for the group (unique per tenant)' } },
    { name: 'level', type: 'number', defaultValue: 0, admin: { description: 'Hierarchy level (0 = root)', position: 'sidebar' } },
    // Optional tenant scoping — metadata only in v1
    { name: 'tenant', type: 'relationship', relationTo: 'tenants' as any, admin: { description: 'Parent tenant this group belongs to' } },
    { name: 'sortOrder', type: 'number', defaultValue: 0, admin: { description: 'Display order within parent group' } },
  ],
}

/** Ensure code is indexed for lookups within a tenant */
export const config = CoaTemplateGroups