import {
  scopedRead,
} from '@/access/tenantScoped'
import { isBillingUser, isCentralUser, isIllakaUser, resolveScopedTenant, userTenantId } from '@/access/tenantScoped'
import type { CollectionConfig } from 'payload'
import { assignTenant } from '@/utilities/tenantScope'
import { extractID } from '@/utilities/extractID'
import { resolveRequestAccountingEntityId } from '@/utilities/accountingEntity'
import {
  computeMappingValidation,
  isMappingActivatable,
  mappingActivationError,
} from '@/utilities/accountMappingValidation'

/**
 * Phase 5.1 — Account mapping foundation.
 *
 * Maps a source GL account (parent or branch) to a parent COA template account.
 * Additive only; does not modify existing accounting data.
 *
 * Spec field names (Payload relationship convention drops the trailing Id):
 * parentTenantId -> parentTenant
 * sourceTenantId -> sourceTenant
 * sourceAccountId -> sourceAccount
 * parentTemplateAccountId -> parentTemplateAccount
 */
export const AccountMappings: CollectionConfig = {
  slug: 'account-mappings',
  labels: { singular: 'Account Mapping', plural: 'Account Mappings' },
  admin: {
    useAsTitle: 'id',
    group: 'Billing',
    defaultColumns: ['sourceTenant', 'sourceAccount', 'parentTemplateAccount', 'scope', 'status', 'updatedAt'],
  },
  access: {
    // Central users manage mappings only for their own parent accounting entity
    // and its children. Branch/illaka users are read-only on their own tenant.
    // Super-admins seeded without a tenant assignment have no single entity:
    // they keep org-wide access and the client scopes the list by company,
    // instead of the whole page failing with "No accounting entity".
    create: async ({ req, data }: any) => {
      if (!isCentralUser(req.user)) return false
      const entity = await resolveRequestAccountingEntityId(req.payload, req)
      const pt = data?.parentTenant ? extractID(data.parentTenant) : undefined
      if (entity == null || entity === '') return pt != null
      return pt != null && String(pt) === String(entity)
    },
    read: async ({ req }: any) => {
      if (!req.user) return false
      if (isCentralUser(req.user)) {
        const entity = await resolveRequestAccountingEntityId(req.payload, req)
        return entity ? { parentTenant: { equals: entity } } : true
      }
      if (isIllakaUser(req.user) || req.user.role === 'viewer') {
        const id = userTenantId(req.user)
        return id ? { tenant: { equals: id } } : false
      }
      return false
    },
    update: async ({ req, id }: any) => {
      if (!isCentralUser(req.user)) return false
      if (!id) return false
      const entity = await resolveRequestAccountingEntityId(req.payload, req)
      if (entity == null || entity === '') return true
      try {
        const doc = await req.payload.findByID({ collection: 'account-mappings', id, depth: 0, overrideAccess: true })
        return String((doc as any)?.parentTenant && (typeof (doc as any).parentTenant === 'object' ? (doc as any).parentTenant.id : (doc as any).parentTenant)) === String(entity)
      } catch {
        return false
      }
    },
    delete: async ({ req, id }: any) => {
      if (!isCentralUser(req.user)) return false
      if (!id) return false
      const entity = await resolveRequestAccountingEntityId(req.payload, req)
      if (entity == null || entity === '') return true
      try {
        const doc = await req.payload.findByID({ collection: 'account-mappings', id, depth: 0, overrideAccess: true })
        return String((doc as any)?.parentTenant && (typeof (doc as any).parentTenant === 'object' ? (doc as any).parentTenant.id : (doc as any).parentTenant)) === String(entity)
      } catch {
        return false
      }
    },
  } as any,
  endpoints: [
    {
      // GET /api/account-mappings/unmapped?tenant=...
      path: '/unmapped',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const requestedTenant = searchParams.get('tenant')
        let allowedTenants: string[] | undefined
        if (isCentralUser(req.user)) {
          // Falls back to the requested company for central users without a
          // tenant assignment (seeded super-admin); otherwise the page 403'd
          // with "No accounting entity" before it could load anything.
          const entity = await resolveRequestAccountingEntityId(req.payload, req, requestedTenant)
          if (entity) {
            // Tenants under this accounting entity (parent + children).
            const tRes = await req.payload.find({ collection: 'tenants', where: { or: [{ id: { equals: entity } }, { parent: { equals: entity } }] }, limit: 2000, depth: 0, overrideAccess: true })
            allowedTenants = (tRes.docs as any[]).map((t) => String(t.id))
            if (requestedTenant && !allowedTenants.includes(String(requestedTenant))) {
              return Response.json({ error: 'Forbidden' }, { status: 403 })
            }
          }
        } else {
          const id = userTenantId(req.user)
          if (!id) return Response.json({ error: 'Forbidden' }, { status: 403 })
          allowedTenants = [String(id)]
          if (requestedTenant && String(requestedTenant) !== String(id)) {
            return Response.json({ error: 'Forbidden' }, { status: 403 })
          }
        }
        const tenant = requestedTenant || (allowedTenants && allowedTenants.length === 1 ? allowedTenants[0] : undefined)
        const acctWhere: any = allowedTenants && allowedTenants.length > 1 && !requestedTenant
          ? { tenant: { in: allowedTenants } }
          : (tenant ? { tenant: { equals: tenant } } : undefined)
        const acctRes = await req.payload.find({
          collection: 'gl-accounts',
          where: acctWhere,
          limit: 2000,
          depth: 0,
          overrideAccess: true,
        })
        const accounts = acctRes.docs as any[]
        // Find active mappings for these accounts.
        const ids = accounts.map((a) => a.id)
        const mappingRes = ids.length
          ? await req.payload.find({
              collection: 'account-mappings',
              where: { sourceAccount: { in: ids }, status: { equals: 'active' } },
              limit: 2000,
              depth: 0,
              overrideAccess: true,
            })
          : { docs: [] }
        const mappedSet = new Set((mappingRes.docs as any[]).map((m) => String(m.sourceAccount)))
        // Only mappable posting accounts are actionable: group/heading rows and
        // inactive accounts cannot be posted to, so they would only clutter the
        // page's "unmapped" list (and the create form).
        const unmapped = accounts.filter(
          (a) =>
            a.postingAllowed !== false &&
            a.active !== false &&
            !mappedSet.has(String(a.id)),
        )
        return Response.json({ docs: unmapped, total: unmapped.length })
      },
    },
  ],
  fields: [
    {
      name: 'parentTenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: { position: 'sidebar' },
    },
    {
      name: 'sourceTenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: { position: 'sidebar' },
    },
    {
      name: 'sourceAccount',
      type: 'relationship',
      relationTo: 'gl-accounts',
      required: true,
    },
    {
      name: 'parentTemplateAccount',
      type: 'relationship',
      relationTo: 'coa-template-accounts',
      required: true,
    },
    {
      name: 'scope',
      type: 'select',
      required: true,
      defaultValue: 'branch',
      options: [
        { label: 'Parent', value: 'parent' },
        { label: 'Branch', value: 'branch' },
      ],
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Unmapped', value: 'unmapped' },
        { label: 'Pending review', value: 'pending-review' },
        { label: 'Rejected', value: 'rejected' },
        { label: 'Inactive', value: 'inactive' },
      ],
    },
    {
      name: 'source',
      type: 'select',
      required: true,
      defaultValue: 'manually-mapped',
      options: [
        { label: 'Template-generated', value: 'template-generated' },
        { label: 'Manually mapped', value: 'manually-mapped' },
        { label: 'Auto-suggested', value: 'auto-suggested' },
        { label: 'Imported', value: 'imported' },
      ],
    },
    {
      name: 'validation',
      type: 'group',
      fields: [
        { name: 'typeCompatible', type: 'checkbox', defaultValue: true },
        { name: 'financialStatementCompatible', type: 'checkbox', defaultValue: true },
        { name: 'normalBalanceCompatible', type: 'checkbox', defaultValue: true },
        { name: 'currencyCompatible', type: 'checkbox', defaultValue: true },
        { name: 'postingEligible', type: 'checkbox', defaultValue: true },
        { name: 'templateActive', type: 'checkbox', defaultValue: true },
        // Phase 5.3.1 — statement-section compatibility.
        { name: 'sectionCompatible', type: 'checkbox', defaultValue: true },
        { name: 'contraCompatible', type: 'checkbox', defaultValue: true },
        { name: 'legacyTypeTolerated', type: 'checkbox', defaultValue: false },
        { name: 'classificationUnresolved', type: 'checkbox', defaultValue: false },
        { name: 'lastValidatedAt', type: 'date' },
      ],
    },
    {
      name: 'auditHistory',
      type: 'array',
      fields: [
        { name: 'actor', type: 'text' },
        { name: 'timestamp', type: 'date' },
        { name: 'previousStatus', type: 'text' },
        { name: 'newStatus', type: 'text' },
        { name: 'reason', type: 'text' },
      ],
    },
    // Illaka scoping — required; auto-assigned from the user's illaka (or C00).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: { position: 'sidebar' },
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      async ({ data, req, operation, originalDoc }) => {
        const d = data as any
        if (!d) return data

        // Tenant consistency: cross-parent mappings rejected.
        const parentTenantId = d.parentTenant ? (typeof d.parentTenant === 'object' ? d.parentTenant.id : d.parentTenant) : null
        const sourceTenantId = d.sourceTenant ? (typeof d.sourceTenant === 'object' ? d.sourceTenant.id : d.sourceTenant) : null
        if (parentTenantId && sourceTenantId) {
          const sourceTenant = await req.payload.findByID({ collection: 'tenants', id: sourceTenantId, depth: 0, overrideAccess: true }).catch(() => null)
          const parentOfSource = sourceTenant ? (typeof (sourceTenant as any).parent === 'object' ? (sourceTenant as any).parent?.id : (sourceTenant as any).parent) : null
          const sourceParent = parentOfSource != null ? String(parentOfSource) : String(sourceTenantId)
          if (String(sourceParent) !== String(parentTenantId)) {
            throw new Error('Cross-parent mapping rejected: source tenant does not belong to the specified parent.')
          }
          // Parent-scope must reference an account belonging to the parent tenant.
          if (d.scope === 'parent' && String(sourceTenantId) !== String(parentTenantId)) {
            throw new Error('Parent-scope mapping must reference an account belonging to the parent tenant.')
          }
        }

        // Reject duplicate active mappings (same parent/source/account/template).
        if (operation === 'create' && d.status === 'active' && parentTenantId && sourceTenantId && d.sourceAccount && d.parentTemplateAccount) {
          const existing = await req.payload.find({
            collection: 'account-mappings',
            where: {
              and: [
                { parentTenant: { equals: parentTenantId } },
                { sourceTenant: { equals: sourceTenantId } },
                { sourceAccount: { equals: typeof d.sourceAccount === 'object' ? d.sourceAccount.id : d.sourceAccount } },
                { parentTemplateAccount: { equals: typeof d.parentTemplateAccount === 'object' ? d.parentTemplateAccount.id : d.parentTemplateAccount } },
                { status: { equals: 'active' } },
              ],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          }).catch(() => ({ docs: [] }))
          if ((existing as any)?.docs?.length) {
            throw new Error('Duplicate active mapping rejected.')
          }
        }

        // Validation: block activation on incompatible mappings. Always recompute
        // (no stale results) when activating.
        if (d.status === 'active') {
          const v = await computeMappingValidation(req.payload, d)
          if (!isMappingActivatable(v)) {
            const reason = mappingActivationError(v)
            throw new Error(
              `Mapping cannot be activated: incompatible account type, financial statement, currency, or inactive template account.${reason ? ` (${reason})` : ''}`,
            )
          }
          d.validation = v
        }
        return data
      },
    ],
  },
}

async function resolveParentId(req: any, tenant: string): Promise<string | undefined> {
  try {
    const t = await req.payload.findByID({ collection: 'tenants', id: tenant, depth: 0, overrideAccess: true })
    const parent = (t as any)?.parent
    return parent ? String(typeof parent === 'object' ? parent.id : parent) : String(tenant)
  } catch {
    return String(tenant)
  }
}
