// src/collections/Users/index.ts (vanilla starter uses folder-based collections)
import type { CollectionConfig } from 'payload'
import { betterAuthStrategy } from '@delmaredigital/payload-better-auth'
import { tenantsArrayField } from '@payloadcms/plugin-multi-tenant/fields'
import { isAdmin } from '@/access/admin'
import { isSuperAdminAccess } from '@/access/isSuperAdmin'
import { updateAndDeleteAccess } from './access/updateAndDelete'
import { readAccess } from './access/read'

const defaultTenantArrayField = tenantsArrayField({
  tenantsArrayFieldName: 'tenants',
  tenantsArrayTenantFieldName: 'tenant',
  tenantsCollectionSlug: 'tenants',
  arrayFieldAccess: {},
  tenantFieldAccess: {},
  rowFields: [
    {
      name: 'roles',
      type: 'select',
      defaultValue: ['tenant-viewer'],
      hasMany: true,
      options: [
        { label: 'Company Administrator (legacy)', value: 'tenant-admin' },
        { label: 'Company Viewer (legacy)', value: 'tenant-viewer' },
        { label: 'Company Administrator', value: 'company-admin' },
        { label: 'Accountant', value: 'accountant' },
        { label: 'Manager / Approver', value: 'manager' },
        { label: 'Data Entry Operator', value: 'data-entry' },
        { label: 'Inventory Manager', value: 'inventory-manager' },
        { label: 'Auditor', value: 'auditor' },
      ],
      required: true,
    },
  ],
})
export const Users: CollectionConfig = {
  slug: 'users',
  auth: {
    disableLocalStrategy: true,
    strategies: [betterAuthStrategy()],
    useAPIKey: true,
  },
  access: {
    // read: ({ req }) => {
    //   if (!req.user) return false
    //   if (req.user.role === 'admin') return true
    //   return { id: { equals: req.user.id } }
    // },
    create: () => true,
    delete: updateAndDeleteAccess,
    read: readAccess,
    update: updateAndDeleteAccess,
    // admin: ({ req }) => req.user?.role === 'admin' || req.user?.role === 'super-admin',
  },
  admin: {
    group: 'User Management',
    useAsTitle: 'email',
    defaultColumns: ['email', 'name', 'role'],
    hidden: ({ user }) => {
      if (!user) return true
      if (user.role === 'super-admin') return false
      return true
    },
  },
  fields: [
    { name: 'email', type: 'email', required: true, unique: true },
    { name: 'emailVerified', type: 'checkbox', defaultValue: false },
    { name: 'name', type: 'text' },
    {
      name: 'image',
      type: 'upload',
      relationTo: 'media',
      // required: true,
    },
    {
      name: 'phoneNumber',
      type: 'text',
      // required: true,
    },
    {
      name: 'role',
      type: 'select',
      defaultValue: 'user',
      options: [
        { label: 'User', value: 'user' },
        { label: 'Admin', value: 'admin' },
        { label: 'Super Admin', value: 'super-admin' },
        { label: 'Central Treasurer', value: 'central-treasurer' },
        { label: 'Central Auditor', value: 'central-auditor' },
        { label: 'Central Executive / Admin', value: 'central-exec' },
        { label: 'Illaka Chairperson', value: 'illaka-chair' },
        { label: 'Illaka Treasurer', value: 'illaka-treasurer' },
        { label: 'Illaka Secretary', value: 'illaka-secretary' },
        { label: 'Illaka Accountant', value: 'illaka-accountant' },
        { label: 'Illaka Member Officer', value: 'illaka-member-officer' },
        { label: 'Viewer', value: 'viewer' },
      ],
    },
    {
      name: 'gender',
      type: 'select',
      options: [
        { label: 'Male', value: 'male' },
        { label: 'Female', value: 'female' },
        { label: 'Other', value: 'other' },
        { label: 'Prefer Not to Say', value: 'prefer-not-to-say' },
      ],
      defaultValue: 'prefer-not-to-say',
    },
    {
      ...defaultTenantArrayField,
      label: 'Ilakas',
      admin: {
        ...(defaultTenantArrayField?.admin || {}),
        position: 'sidebar',
      },
    },
    {
      name: 'fcmTokens',
      type: 'array',
      fields: [
        {
          name: 'token',
          type: 'text',
          required: true,
        },
        {
          name: 'device',
          type: 'text',
        },
      ],
      admin: {
        position: 'sidebar',
      },
    },
  ],
  hooks: {
    beforeChange: [
      async ({ data, req, operation }) => {
        // Self-service sign-ups (no authenticated req.user) must never be able
        // to self-assign an elevated role. Trusted local seeding sets
        // SEED_LOCAL in-process so the explicit roles in scripts/seeds/users.json
        // are preserved instead of being flattened to 'user'.
        const isTrustedSeed = process.env.SEED_LOCAL === 'true'
        if (!isTrustedSeed && !req.user) {
          data.role = 'user'
        }
        if (req.user && !(isAdmin({ req }) || isSuperAdminAccess({ req }))) {
          data.role = 'user'
        }
        if (operation === 'create') {
          // Only apply if tenants array is missing or empty. Super-admin
          // creation may explicitly create a global user with no company.
          const skipDefaultTenant = Boolean((req as any)?.context?.skipDefaultTenant)
          if (!skipDefaultTenant && (!data.tenants || data.tenants.length === 0)) {
            const getTenant = await req.payload.find({
              collection: 'tenants',
              where: {
                slug: {
                  equals: 'default',
                },
              },
              limit: 1,
            })

            if (getTenant.docs[0]) {
              data.tenants = [
                {
                  tenant: getTenant.docs[0].id,
                  roles: ['tenant-viewer'],
                },
              ]
              // Also set the singular tenant field added by the multi-tenant plugin
              data.tenant = getTenant.docs[0].id
            } else {
              req.payload.logger.warn(
                'No "default" tenant found. User created without tenant assignment.',
              )
            }
          }
        }
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if (operation === 'create' && doc?.email) {
          const existingMember = await req.payload.find({
            collection: 'members',
            where: { email: { equals: doc.email } },
            limit: 1,
          })
          const member = existingMember.docs[0]
          if (member) {
            await req.payload.update({
              collection: 'members',
              id: member.id,
              data: { user: doc.id },
            })
          }
        }
      },
    ],
  },
}
