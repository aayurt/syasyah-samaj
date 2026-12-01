/** Phase 3 - COA templates system. */
export const up = async (payload: any) => {
  await payload.createCollection({
    collection: 'coa-template-groups',
    slug: 'coa-template-groups',
    auth: false,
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
    fields: [
      { name: 'name', type: 'text', required: true, admin: { description: 'Group name' } },
      { name: 'type', type: 'select', required: true, options: ['asset', 'liability', 'equity', 'income', 'expense'], admin: { description: 'Account type for this group' } },
      { name: 'parent', type: 'relationship', relationTo: 'coa-template-groups', admin: { description: 'Parent group for hierarchy' } },
      { name: 'code', type: 'text', required: true, admin: { description: 'Short code for the group (unique per tenant)' } },
      { name: 'level', type: 'number', defaultValue: 0, admin: { description: 'Hierarchy level (0 = root)', position: 'sidebar' } },
      { name: 'tenant', type: 'relationship', relationTo: 'tenants', required: true, admin: { description: 'Parent tenant this group belongs to' } },
      { name: 'sortOrder', type: 'number', defaultValue: 0, admin: { description: 'Display order within parent group' } },
    ],
  })
}

/** Template accounts belong to a template group and track the source account they clone from. */
export const down = async (payload: any) => {
  await payload.deleteCollection({
    collection: 'coa-template-groups',
  })
}

/** Migration registration. */
export const migrationConfig = {
  name: '20261201_080000_coa_templates',
  version: '1.0.0',
  description: 'Phase 3: COA template groups and template accounts (clone-from-parent).',
}