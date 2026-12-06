import {
  isIllakaUser,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
  userTenantId,
} from '@/access/tenantScoped'
import type { CollectionConfig } from 'payload'

/**
 * Chart of Accounts groups — the top-level classification of GL accounts.
 *
 * Supports a tree hierarchy via the `parent` field. Each group has a type
 * (asset, liability, equity, income, expense) that determines the normal
 * balance direction.
 *
 * Defect fixes:
 * - [BUG-5] Hierarchical account groups with parent relationships
 * - [NEW]   Pre-seeded default account groups via seed endpoint
 * - [NEW]   Group code for sorting and display
 */

export const accountTypeOptions = [
  { label: 'Asset', value: 'asset' },
  { label: 'Liability', value: 'liability' },
  { label: 'Equity', value: 'equity' },
  { label: 'Income', value: 'income' },
  { label: 'Expense', value: 'expense' },
]

/** Trimmed, non-empty string or undefined (keeps "" out of required fields). */
const trimText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Stable id string for a relationship value (number, id string or populated doc). */
const idOf = (value: unknown): string | undefined => {
  if (value == null) return undefined
  if (typeof value === 'object') return idOf((value as any).id)
  const id = String(value).trim()
  return id.length > 0 ? id : undefined
}

/** Case/whitespace-insensitive comparison key for heading names. */
const normalisedName = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : ''

export const AccountGroups: CollectionConfig = {
  slug: 'account-groups',
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    defaultColumns: ['code', 'name', 'type', 'parent', 'tenant'],
    description: 'Classify GL accounts into groups. Supports a parent–child tree.',
  },
  access: {
    create: scopedCreate,
    // Read is tenant-scoped: central roles see everything, illaka/viewer see
    // their own groups plus shared (legacy `tenant = null`) groups.
    read: scopedRead,
    // Update/delete must be row-scoped. They previously used scopedCreate,
    // which returns a boolean and let any illaka user edit any group
    // (COA-005).
    update: scopedUpdate,
    delete: scopedDelete,
  },
  hooks: {
    // A heading that still owns child headings or accounts cannot be deleted:
    // that would orphan them. The server decides, not the UI.
    beforeDelete: [
      async ({ id, req }) => {
        const [childGroups, childAccounts] = await Promise.all([
          req.payload.count({
            collection: 'account-groups',
            where: { parent: { equals: id } },
            overrideAccess: true,
          }),
          req.payload.count({
            collection: 'gl-accounts',
            where: { group: { equals: id } },
            overrideAccess: true,
          }),
        ])
        const blockers: string[] = []
        if (childGroups.totalDocs > 0) blockers.push(`${childGroups.totalDocs} child heading(s)`)
        if (childAccounts.totalDocs > 0) blockers.push(`${childAccounts.totalDocs} account(s)`)
        if (blockers.length > 0) {
          throw new Error(
            `Cannot delete this account heading: it still contains ${blockers.join(' and ')}. ` +
              'Move or delete them first.',
          )
        }
      },
    ],
    beforeValidate: [
      // COA group integrity (Phase 1.x):
      //  - a heading always belongs to exactly one company (tenant); shared
      //    tenant-null rows are legacy read-only data, never created through
      //    the API;
      //  - ownership is immutable after creation (a dedicated migration, not an
      //    ordinary update, is the only way to reassign);
      //  - parents must belong to the same company and the tree cannot cycle;
      //  - codes are unique within a company and names are unique among
      //    siblings, so repeated "Current Assets"/"G" headings cannot be
      //    created by retries or concurrent requests.
      async ({ data, req, originalDoc, operation }) => {
        const d = data as any
        if (!d) return data
        const payload = req?.payload
        const currentId = operation === 'update' ? idOf(originalDoc?.id ?? d.id) : undefined

        // Normalise text so "" and "  " are not treated as a valid code/name.
        const trimmedName = trimText(d.name)
        if (trimmedName !== undefined) d.name = trimmedName
        const trimmedCode = trimText(d.code)
        if ('code' in d) d.code = trimmedCode

        // Ownership is server-assigned. Illaka users may only create groups
        // for their own tenant; no client-supplied tenant can override it.
        if (isIllakaUser(req?.user)) {
          const forced = userTenantId(req.user)
          if (forced === undefined) {
            throw new Error('Your user is not linked to a company, so headings cannot be created.')
          }
          d.tenant = forced
        }

        const originalTenant = idOf((originalDoc as any)?.tenant)
        const requestedTenant = idOf(d.tenant)

        if (operation === 'create' && requestedTenant === undefined) {
          throw new Error(
            'An account heading must belong to a company. Select the active company and try again.',
          )
        }

        // Shared legacy groups (tenant = null) are administrative data; only a
        // super-admin may change them until an explicit ownership migration is
        // approved. Reassigning ownership through an ordinary update is never
        // allowed.
        if (operation === 'update') {
          if (originalTenant == null && req?.user?.role !== 'super-admin') {
            throw new Error('Shared account headings can only be changed by a super-admin.')
          }
          if (requestedTenant !== undefined && requestedTenant !== originalTenant) {
            throw new Error(
              'The company ownership of an account heading cannot be changed. Create a new heading instead.',
            )
          }
        }

        // Effective company: create must supply one; update inherits the
        // existing owner unless the caller is (illegally) changing it.
        const effectiveTenant = requestedTenant ?? originalTenant

        // Prevent self-referential parent
        if (currentId && idOf(d.parent) === currentId) {
          throw new Error('An account group cannot be its own parent.')
        }

        // Auto-generate code if not provided
        if (!d.code && d.name) {
          d.code = d.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 20)
        }

        // Resolve the parent once: same-company ownership, no cycles, level.
        let parent: any = null
        const parentRef = d.parent
        if (parentRef != null) {
          if (!payload) throw new Error('Parent account heading could not be validated.')
          const parentId = idOf(parentRef)
          parent = await payload
            .findByID({
              collection: 'account-groups',
              id: parentId as any,
              depth: 0,
              overrideAccess: true,
            })
            .catch(() => null)
          if (!parent) throw new Error('The selected parent heading no longer exists.')
          if (idOf(parent.tenant) !== effectiveTenant) {
            throw new Error('A parent heading must belong to the same company.')
          }

          // Walk the parent chain (bounded) so moving a heading cannot create a
          // loop in the hierarchy.
          let cursor: any = parent
          for (let depth = 0; cursor && depth < 32; depth += 1) {
            if (currentId && idOf(cursor.id) === currentId) {
              throw new Error('A heading cannot be moved underneath one of its own children.')
            }
            const nextRef = cursor.parent
            cursor =
              nextRef != null
                ? await payload
                    .findByID({
                      collection: 'account-groups',
                      id: idOf(nextRef) as any,
                      depth: 0,
                      overrideAccess: true,
                    })
                    .catch(() => null)
                : null
          }
          d.parent = parent.id
          d.level = Number(parent.level ?? 0) + 1
        } else if ('parent' in d) {
          d.level = 0
        } else if (d.level == null) {
          d.level = 0
        }

        // Uniqueness policy: code unique per company; name unique among
        // siblings. Cross-company repeats are legitimate and left untouched.
        if (payload && effectiveTenant !== undefined) {
          const idClause = currentId ? [{ id: { not_equals: currentId } }] : []
          if (operation === 'create' || 'code' in d) {
            const codeClash = await payload.find({
              collection: 'account-groups',
              where: {
                and: [
                  { tenant: { equals: effectiveTenant } },
                  { code: { equals: d.code } },
                  ...idClause,
                ],
              },
              limit: 1,
              depth: 0,
              overrideAccess: true,
            })
            if (codeClash.docs.length > 0) {
              throw new Error(`A heading with the code "${d.code}" already exists in this company.`)
            }
          }

          if (operation === 'create' || 'name' in d) {
            const siblings = await payload.find({
              collection: 'account-groups',
              where: {
                and: [
                  { tenant: { equals: effectiveTenant } },
                  { parent: { equals: parent ? parent.id : null } },
                ],
              },
              limit: 1000,
              depth: 0,
              overrideAccess: true,
            })
            const wanted = normalisedName(d.name)
            const nameClash = (siblings.docs as any[]).find(
              (doc) => idOf(doc.id) !== currentId && normalisedName(doc.name) === wanted,
            )
            if (nameClash) {
              throw new Error(
                parent
                  ? `A heading named "${d.name}" already exists under that parent heading.`
                  : `A heading named "${d.name}" already exists in this company.`,
              )
            }
          }
        }

        return data
      },
    ],
  },
  fields: [
    {
      name: 'code',
      type: 'text',
      index: true,
      admin: {
        description: 'Short code for the group (auto-generated from name if empty).',
      },
    },
    {
      name: 'name',
      type: 'text',
      required: true,
    },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: accountTypeOptions,
    },
    {
      name: 'parent',
      type: 'relationship',
      relationTo: 'account-groups',
      admin: {
        description: 'Parent group for hierarchical tree structure.',
      },
    },
    {
      name: 'description',
      type: 'text',
      admin: {
        description: 'Optional description of what this group contains.',
      },
    },
    {
      name: 'sortOrder',
      type: 'number',
      defaultValue: 0,
      admin: {
        description: 'Display order within the parent group.',
      },
    },
    {
      name: 'level',
      type: 'number',
      defaultValue: 0,
      admin: {
        description: 'Hierarchy level (0 = root). Auto-computed from parent chain.',
        position: 'sidebar',
      },
    },
    // Company ownership — required for every new heading; enforced in the
    // beforeValidate hook (tenant-null rows are legacy shared data only).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
    },
  ],
  endpoints: [
    {
      // Seed default account groups
      path: '/seed-defaults',
      method: 'post',
      handler: async (req) => {
        if (!req.user || req.user.role !== 'super-admin') {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const defaultGroups = [
          // Assets
          { code: 'assets', name: 'Assets', type: 'asset', sortOrder: 1 },
          {
            code: 'current-assets',
            name: 'Current Assets',
            type: 'asset',
            sortOrder: 10,
            parentCode: 'assets',
          },
          {
            code: 'cash',
            name: 'Cash & Cash Equivalents',
            type: 'asset',
            sortOrder: 11,
            parentCode: 'current-assets',
          },
          {
            code: 'bank',
            name: 'Bank Accounts',
            type: 'asset',
            sortOrder: 12,
            parentCode: 'current-assets',
          },
          {
            code: 'receivables',
            name: 'Accounts Receivable',
            type: 'asset',
            sortOrder: 13,
            parentCode: 'current-assets',
          },
          {
            code: 'inventory',
            name: 'Inventory',
            type: 'asset',
            sortOrder: 14,
            parentCode: 'current-assets',
          },
          {
            code: 'prepaid',
            name: 'Prepaid Expenses',
            type: 'asset',
            sortOrder: 15,
            parentCode: 'current-assets',
          },
          {
            code: 'fixed-assets',
            name: 'Fixed Assets',
            type: 'asset',
            sortOrder: 20,
            parentCode: 'assets',
          },
          {
            code: 'fixed-asset-cost',
            name: 'Fixed Asset Cost',
            type: 'asset',
            sortOrder: 21,
            parentCode: 'fixed-assets',
          },
          {
            code: 'accum-depr',
            name: 'Accumulated Depreciation',
            type: 'asset',
            sortOrder: 22,
            parentCode: 'fixed-assets',
          },

          // Liabilities
          { code: 'liabilities', name: 'Liabilities', type: 'liability', sortOrder: 30 },
          {
            code: 'current-liab',
            name: 'Current Liabilities',
            type: 'liability',
            sortOrder: 31,
            parentCode: 'liabilities',
          },
          {
            code: 'payables',
            name: 'Accounts Payable',
            type: 'liability',
            sortOrder: 32,
            parentCode: 'current-liab',
          },
          {
            code: 'tax-liab',
            name: 'Tax Liabilities',
            type: 'liability',
            sortOrder: 33,
            parentCode: 'current-liab',
          },
          {
            code: 'accrued',
            name: 'Accrued Expenses',
            type: 'liability',
            sortOrder: 34,
            parentCode: 'current-liab',
          },
          {
            code: 'long-term-liab',
            name: 'Long-term Liabilities',
            type: 'liability',
            sortOrder: 35,
            parentCode: 'liabilities',
          },

          // Equity
          { code: 'equity', name: 'Equity', type: 'equity', sortOrder: 40 },
          { code: 'capital', name: 'Capital', type: 'equity', sortOrder: 41, parentCode: 'equity' },
          {
            code: 'retained',
            name: 'Retained Earnings',
            type: 'equity',
            sortOrder: 42,
            parentCode: 'equity',
          },

          // Income
          { code: 'income', name: 'Income', type: 'income', sortOrder: 50 },
          {
            code: 'sales',
            name: 'Sales Revenue',
            type: 'income',
            sortOrder: 51,
            parentCode: 'income',
          },
          {
            code: 'service-income',
            name: 'Service Income',
            type: 'income',
            sortOrder: 52,
            parentCode: 'income',
          },
          {
            code: 'other-income',
            name: 'Other Income',
            type: 'income',
            sortOrder: 53,
            parentCode: 'income',
          },
          {
            code: 'membership-fee',
            name: 'Membership Fee Income',
            type: 'income',
            sortOrder: 54,
            parentCode: 'income',
          },
          {
            code: 'donation-income',
            name: 'Donation Income',
            type: 'income',
            sortOrder: 55,
            parentCode: 'income',
          },

          // Expenses
          { code: 'expenses', name: 'Expenses', type: 'expense', sortOrder: 60 },
          {
            code: 'cogs',
            name: 'Cost of Goods Sold',
            type: 'expense',
            sortOrder: 61,
            parentCode: 'expenses',
          },
          {
            code: 'salary',
            name: 'Salary & Wages',
            type: 'expense',
            sortOrder: 62,
            parentCode: 'expenses',
          },
          { code: 'rent', name: 'Rent', type: 'expense', sortOrder: 63, parentCode: 'expenses' },
          {
            code: 'utilities',
            name: 'Utilities',
            type: 'expense',
            sortOrder: 64,
            parentCode: 'expenses',
          },
          {
            code: 'office',
            name: 'Office Supplies',
            type: 'expense',
            sortOrder: 65,
            parentCode: 'expenses',
          },
          {
            code: 'depreciation',
            name: 'Depreciation',
            type: 'expense',
            sortOrder: 66,
            parentCode: 'expenses',
          },
          {
            code: 'other-expense',
            name: 'Other Expenses',
            type: 'expense',
            sortOrder: 67,
            parentCode: 'expenses',
          },
        ]

        // Headings are company-owned. The old implementation created global
        // (tenant = null) headings shared by every company and matched existing
        // rows by code alone — a second seed for another company silently
        // reused the first company's headings and repeated codes. Resolve the
        // target company server-side and reuse only headings of that company.
        const body = ((await req.json?.()) as { tenant?: number | string } | undefined) ?? {}
        const rawTenant = body.tenant != null ? String(body.tenant).trim() : undefined
        const tenant =
          rawTenant && Number.isFinite(Number(rawTenant)) ? Number(rawTenant) : rawTenant
        if (!tenant) {
          return Response.json(
            { error: 'A company (tenant) is required to seed account headings.' },
            { status: 400 },
          )
        }
        const tenantDoc = await req.payload
          .findByID({ collection: 'tenants', id: tenant as any, depth: 0, overrideAccess: true })
          .catch(() => null)
        if (!tenantDoc) {
          return Response.json({ error: 'Unknown company (tenant).' }, { status: 400 })
        }

        const createdByCode = new Map<string, any>()
        let created = 0
        let skipped = 0
        for (const g of defaultGroups) {
          const existing = await req.payload.find({
            collection: 'account-groups',
            where: { and: [{ code: { equals: g.code } }, { tenant: { equals: tenant } }] },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          if (existing.docs.length > 0) {
            // Keep resolved parents in the map so children of already-existing
            // headings still get their parent relationship on a retry.
            createdByCode.set(g.code, existing.docs[0])
            skipped++
            continue
          }

          let parentId: number | null = null
          let level = 0
          if (g.parentCode) {
            const p = createdByCode.get(g.parentCode)
            if (p) {
              parentId = Number(p.id)
              level = Number((p as any).level ?? 0) + 1
            }
          }

          const createdGrp = await req.payload.create({
            collection: 'account-groups',
            data: { ...g, tenant, parent: parentId, level } as any,
            overrideAccess: true,
          })
          createdByCode.set(g.code, createdGrp)
          created++
        }

        return Response.json({
          message: `Seeded ${created} default account headings for company ${tenant} (${skipped} already existed).`,
          created,
          skipped,
          tenant,
        })
      },
    },
  ],
}
