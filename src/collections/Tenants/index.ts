import type { CollectionConfig, Access, Where } from 'payload'

import { sendFCMTopicNotification } from '@/utilities/sendFCMNotification'
import { isAdmin } from '@/access/admin'
import { updateAndDeleteAccess } from './access/updateAndDelete'
import { getUserTenantIDs } from '@/utilities/getUserTenantIDs'
import { CENTRAL_ROLES } from '@/access/tenantScoped'
import { MODULES, ORGANISATION_TYPES, TRANSACTIONS, TRANSACTION_FIELD_NAMES } from '@/lib/capabilities'

/**
 * Read access for Tenants collection.
 * Central users see all; other users see only their assigned tenants.
 */
const tenantReadAccess: Access = ({ req }) => {
  // Anonymous readers (the public website, incl. static generation) may only
  // see companies that explicitly opted into public reading.
  if (!req?.user) return { allowPublicRead: { equals: true } } as Where

  const user = req.user
  const userRoles = user?.role ? [user.role] : []
  const isCentralUser = userRoles.some((r) => CENTRAL_ROLES.has(r))

  // Central users (super-admin, admin, central-*) see all tenants
  if (isCentralUser) return true

  // Other users see only their assigned tenants
  const tenantIds = getUserTenantIDs(user)
  if (tenantIds.length > 0) {
    return {
      id: {
        in: tenantIds,
      },
    }
  }

  return false
}

export const Tenants: CollectionConfig = {
  slug: 'tenants',
  access: {
    create: isAdmin,
    delete: updateAndDeleteAccess,
    read: tenantReadAccess,
    update: updateAndDeleteAccess,
  },
  labels: {
    singular: 'Ilaka', // shows when editing a single tenant
    plural: 'Ilakas', // shows in the sidebar and collection list
  },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'slug', 'domain'],
    group: 'Ilakas',
    hidden: ({ user }) => {
      if (!user) return true
      if (user.role === 'super-admin' || user.role === 'admin') return false
      return true
    },
  },
  hooks: {
    beforeValidate: [
      async ({ data, operation, originalDoc, req }) => {
        if (!data?.name || !req?.payload) return data
        const name = typeof data.name === 'string' ? data.name.trim() : (data.name as any)?.en?.trim() || ''
        if (!name) return data

        const currentId = originalDoc?.id || (data as any)?.id || (req as any)?.id || (req as any)?.routeParams?.id || (req as any)?.params?.id

        // Turning the hierarchy off while sub-companies exist would orphan
        // them (they disappear from the picker but keep their data).
        if (operation === 'update' && currentId && data.allowSubCompanies === false) {
          const { totalDocs } = await req.payload.count({
            collection: 'tenants',
            where: { parent: { equals: currentId } },
            overrideAccess: true,
          })
          if (totalDocs > 0) {
            throw new Error(
              `This company still has ${totalDocs} sub-company${totalDocs === 1 ? '' : 'ies'}. Remove or reassign them before turning off sub-companies.`,
            )
          }
        }

        // If updating an existing doc and the name has not changed, skip the
        // uniqueness check — but never skip the hierarchy / permission rules.
        let nameChanged = true
        if (operation === 'update' && originalDoc?.name) {
          const origName = typeof originalDoc.name === 'string' ? originalDoc.name.trim() : (originalDoc.name as any)?.en?.trim() || ''
          nameChanged = origName.toLowerCase() !== name.toLowerCase()
        }

        const type = data.type || originalDoc?.type || 'illaka'
        const parent = data.parent !== undefined ? data.parent : originalDoc?.parent
        const isParent = type === 'central' || (!parent && type !== 'illaka')

        // Parent companies, and the organisation-wide profile on them
        // (non-profit / VAT / sub-companies), are super-admin only for now.
        // Local API calls (seeds, migrations) have no req.user and are exempt.
        if (req.user && (req.user as any).role !== 'super-admin') {
          if (isParent && operation === 'create') {
            throw new Error('Only a super-admin can create a parent company.')
          }
          if (isParent && operation === 'update' && originalDoc) {
            // Compare against each field's default so a partial payload (or an
            // older row with nulls) is not mistaken for a change.
            const nextAllow = data.allowSubCompanies === undefined ? undefined : data.allowSubCompanies !== false
            const nextNonProfit = data.isNonProfit === undefined ? undefined : data.isNonProfit === true
            const nextVat = data.vatEnabled === undefined ? undefined : data.vatEnabled !== false
            const profileChanged =
              (nextAllow !== undefined && nextAllow !== (originalDoc.allowSubCompanies !== false)) ||
              (nextNonProfit !== undefined && nextNonProfit !== (originalDoc.isNonProfit === true)) ||
              (nextVat !== undefined && nextVat !== (originalDoc.vatEnabled !== false))
            if (profileChanged) {
              throw new Error(
                'Only a super-admin can change a parent company’s organisation profile (non-profit / VAT / sub-companies).',
              )
            }
          }
        }

        if (isParent) {
          if (nameChanged) {
            const existing = await req.payload.find({
              collection: 'tenants',
              where: {
                type: { equals: 'central' },
              },
              limit: 100,
              depth: 0,
            })
            const conflict = existing.docs.find((doc) => {
              if (currentId && String(doc.id) === String(currentId)) return false
              const docName = typeof doc.name === 'string' ? doc.name.trim() : (doc.name as any)?.en?.trim() || ''
              return docName.toLowerCase() === name.toLowerCase()
            })
            if (conflict) {
              throw new Error(`A parent company with the name "${name}" already exists. Parent company names must be unique.`)
            }
          }
        } else if (parent) {
          // A parent can opt out of the hierarchy entirely (single-company org).
          const parentId = typeof parent === 'object' ? (parent as any)?.id : parent
          if (parentId) {
            const parentDoc = await req.payload
              .findByID({ collection: 'tenants', id: parentId, depth: 0, overrideAccess: true })
              .catch(() => null)
            if (parentDoc && (parentDoc as any).allowSubCompanies === false) {
              throw new Error(
                'This parent company is set up to work on its own and cannot have sub-companies. Enable "Allow sub-companies" on the parent first.',
              )
            }
            // The hierarchy is two levels deep: parent company → branches
            // (illakas). A branch can never own sub-companies of its own.
            if (parentDoc && (parentDoc as any).type !== 'central') {
              throw new Error(
                'Sub-companies can only belong to a parent company. A branch (illaka) cannot have its own sub-companies.',
              )
            }
          }

          // If creating a child company, ensure the parent company has Account Groups and Chart of Accounts configured
          if (parentId && operation === 'create') {
            const [parentGroups, parentAccounts] = await Promise.all([
              req.payload.find({
                collection: 'account-groups',
                where: { tenant: { equals: parentId } },
                limit: 1,
                depth: 0,
                overrideAccess: true,
              }),
              req.payload.find({
                collection: 'gl-accounts',
                where: { tenant: { equals: parentId } },
                limit: 1,
                depth: 0,
                overrideAccess: true,
              }),
            ])

            if ((parentGroups.totalDocs ?? 0) === 0 || (parentAccounts.totalDocs ?? 0) === 0) {
              throw new Error(
                'Cannot register child companies before the parent company has configured its Account Types and Chart of Accounts. Please complete those setup steps on the parent company first.',
              )
            }
          }
        }
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if ((operation === 'create' || operation === 'update') && req?.payload) {
          // The central C00 row is an accounting unit, not a website ilaka —
          // don't push a notification for it.
          if (doc.code === 'C00' || doc.type === 'central') return doc
          try {
            await sendFCMTopicNotification({
              topic: 'syasyah-samaj-ilaka',
              notification: {
                title: 'Keep an eye on ' + doc.name + ' events.',
                body: doc.description || 'Check out the ' + doc.name + ' events.',
                imageUrl: doc.coverImage?.url,
                id: doc.id,
                link: `/ilaka/${doc.slug}`,
              },
            })
          } catch {
            // FCM failure must not block tenant create/update.
          }
        }
        return doc
      },
    ],
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      localized: true
    },
    {
      name: 'code',
      type: 'text',
      required: false,
      unique: true,
      index: true,
      admin: {
        description:
          'Unique illaka code (e.g. IL01 … IL10). The central organization uses C00.',
        position: 'sidebar',
      },
    },
    {
      name: 'pan',
      type: 'text',
      required: false,
      admin: {
        description: 'Permanent Account Number (PAN) for the sub-company / branch.',
        position: 'sidebar',
      },
    },
    {
      name: 'parent',
      type: 'relationship',
      relationTo: 'tenants',
      required: false,
      admin: {
        description:
          'Parent company for sub-companies / branches. Leave empty for root / parent companies.',
        position: 'sidebar',
      },
    },
    {
      name: 'type',
      type: 'select',
      defaultValue: 'illaka',
      options: [
        { label: 'Central', value: 'central' },
        { label: 'Illaka', value: 'illaka' },
      ],
      admin: {
        description: 'Central is the parent organization (code C00); everything else is an illaka.',
        position: 'sidebar',
      },
    },
    {
      name: 'active',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        description: 'Whether the illaka is active for accounting.',
        position: 'sidebar',
      },
    },
    {
      name: 'allowSubCompanies',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        description:
          'When off, this parent company works alone — no sub-companies can be created under it.',
        position: 'sidebar',
      },
    },
    {
      name: 'isNonProfit',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description:
          'Non-profit organisation. Sets the org profile used for VAT on sales and purchase invoices.',
        position: 'sidebar',
      },
    },
    {
      name: 'vatEnabled',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        condition: (data: any) => data?.isNonProfit === true,
        description:
          'Include VAT on invoices. Only for non-profits registered for VAT; profit-making organisations always charge VAT.',
        position: 'sidebar',
      },
    },
    {
      name: 'configuration',
      type: 'group',
      label: 'Company Configuration',
      admin: {
        description:
          'Company-scoped features, transaction types, role permissions and approval rules. ' +
          'Leave untouched to inherit the organisation-wide defaults (all current capabilities preserved).',
      },
      fields: [
        {
          name: 'organisationType',
          type: 'select',
          defaultValue: 'general',
          options: ORGANISATION_TYPES.map((o) => ({ label: o.label, value: o.value })),
          admin: {
            description:
              'Drives the preset applied to Features & Modules. Changing it does not delete data or postings.',
          },
        },
        {
          name: 'modules',
          type: 'group',
          label: 'Enabled modules',
          fields: MODULES.map((m) => ({
            name: m.key,
            type: 'checkbox' as const,
            defaultValue: m.defaultEnabled,
            admin: {
              description: m.core
                ? `${m.description} Core — always enabled.`
                : m.dependencies.length
                  ? `${m.description} Requires: ${m.dependencies.join(', ')}.`
                  : m.description,
            },
          })),
        },
        {
          name: 'transactions',
          type: 'group',
          label: 'Enabled transaction types',
          fields: TRANSACTIONS.map((t) => ({
            name: TRANSACTION_FIELD_NAMES[t.key],
            type: 'checkbox' as const,
            defaultValue: t.defaultEnabled,
            hidden: t.hidden === true,
            admin: {
              description: t.core
                ? `${t.description} Core — always enabled.`
                : `${t.description} Module: ${t.module}.`,
            },
          })),
        },
        {
          name: 'rolePermissions',
          type: 'json',
          admin: {
            description:
              'Company-specific permission overrides, keyed by company role. Example: { "accountant": ["sales-invoice:view", "sales-invoice:create"] }.',
          },
        },
        {
          name: 'approvalRules',
          type: 'group',
          label: 'Approval rules',
          fields: [
            {
              name: 'expenseClaimsRequireApproval',
              type: 'checkbox',
              defaultValue: false,
              admin: { description: 'Expense claims must be approved before they can be reimbursed.' },
            },
            {
              name: 'expenseClaimsThreshold',
              type: 'number',
              defaultValue: 0,
              min: 0,
              admin: {
                condition: (_: any, siblingData: any) =>
                  siblingData?.expenseClaimsRequireApproval === true,
                description: 'Only claims at or above this amount require approval (0 = all claims).',
              },
            },
          ],
        },
        {
          name: 'navigation',
          type: 'json',
          admin: {
            description:
              'Company-wide sidebar layout: section and item order, which sections are hidden, ' +
              'quick-access pins (max 6) and density. Every saved layout is repaired by the shared ' +
              'resolver in src/lib/navigation.ts — unknown or duplicated ids are dropped and missing ' +
              'sections are re-inserted at their default position. Leave empty for the default layout.',
          },
        },
        {
          name: 'accountingPolicy',
          type: 'group',
          label: 'Accounting framework & fixed-asset policy',
          admin: {
            description:
              'Company-scoped accounting framework and depreciation policy. Reporting under this ' +
              'policy is versioned with the company configuration; changing it never rewrites posted ' +
              'history. Financial depreciation and Nepal income-tax depreciation are separate books.',
          },
          fields: [
            {
              name: 'framework',
                dbName: 'fw',
              type: 'select',
              defaultValue: 'nfrs-smes',
              options: [
                { label: 'Full NFRS (2024)', value: 'full-nfrs-2024' },
                { label: 'NFRS for SMEs', value: 'nfrs-smes' },
                { label: 'Nepal Accounting Standards for NPOs', value: 'nas-npo' },
                { label: 'Other GAAP (configurable)', value: 'other-gaap' },
              ],
              admin: { description: 'Drives goodwill treatment and the framework wording on reports.' },
            },
            {
              name: 'frameworkVersion',
              type: 'text',
              defaultValue: '2024',
              admin: { description: 'Edition/year of the framework applied.' },
            },
            {
              name: 'frameworkName',
              type: 'text',
              admin: {
                condition: (_: any, sibling: any) => sibling?.framework === 'other-gaap',
                description: 'Name of the other framework (required when Other GAAP is selected).',
              },
            },
            {
              name: 'defaultMethod',
                dbName: 'def_method',
              type: 'select',
              defaultValue: 'straight-line',
              options: [
                { label: 'Straight-line (SLM)', value: 'straight-line' },
                { label: 'Declining balance (WDV)', value: 'declining-balance' },
                { label: 'Double declining balance', value: 'double-declining-balance' },
                { label: 'Units of production', value: 'units-of-production' },
                { label: 'No depreciation', value: 'none' },
              ],
            },
            {
              name: 'defaultFrequency',
                dbName: 'def_freq',
              type: 'select',
              defaultValue: 'annual',
              options: [
                { label: 'Monthly', value: 'monthly' },
                { label: 'Quarterly', value: 'quarterly' },
                { label: 'Annual', value: 'annual' },
              ],
            },
            {
              name: 'defaultConvention',
                dbName: 'def_conv',
              type: 'select',
              defaultValue: 'next-month',
              options: [
                { label: 'Next month', value: 'next-month' },
                { label: 'Full month of acquisition', value: 'full-month' },
                { label: 'Pro-rata by days', value: 'pro-rata-days' },
              ],
            },
            {
              name: 'defaultUsefulLifeYears',
              type: 'number',
              defaultValue: 5,
              min: 0,
              max: 100,
            },
            {
              name: 'defaultResidualPercent',
              type: 'number',
              defaultValue: 0,
              min: 0,
              max: 100,
            },
            {
              name: 'goodwillTreatment',
                dbName: 'gw_treat',
              type: 'select',
              defaultValue: 'amortise',
              options: [
                { label: 'Amortise over useful life', value: 'amortise' },
                { label: 'No amortisation — impairment only', value: 'impairment-only' },
              ],
              admin: {
                description:
                  'Usually derived from the framework. Full NFRS is always impairment-only; changes require an explicit override reason.',
              },
            },
            {
              name: 'goodwillUsefulLifeYears',
              type: 'number',
              defaultValue: 10,
              min: 0,
              max: 100,
              admin: {
                condition: (_: any, sibling: any) => sibling?.goodwillTreatment === 'amortise',
              },
            },
            {
              name: 'goodwillTreatmentOverride',
              type: 'checkbox',
              defaultValue: false,
              admin: { description: 'Record an explicit override of the framework treatment.' },
            },
            {
              name: 'goodwillOverrideReason',
              type: 'textarea',
              admin: {
                condition: (_: any, sibling: any) => sibling?.goodwillTreatmentOverride === true,
              },
            },
            {
              name: 'taxDepreciation',
              type: 'group',
              label: 'Nepal income-tax depreciation (separate book)',
              fields: [
                {
                  name: 'enabled',
                  type: 'checkbox',
                  defaultValue: true,
                  admin: {
                    description:
                      'Maintain a tax WDV book alongside financial depreciation. Tax depreciation never posts to the general ledger.',
                  },
                },
                {
                  name: 'method',
                    dbName: 'tax_method',
                  type: 'select',
                  defaultValue: 'declining-balance',
                  options: [
                    { label: 'Declining balance (WDV)', value: 'declining-balance' },
                    { label: 'Straight-line', value: 'straight-line' },
                  ],
                },
                {
                  name: 'classes',
                  type: 'array',
                  dbName: 'tax_dep_classes',
                  fields: [
                    { name: 'code', type: 'text', required: true },
                    { name: 'name', type: 'text', required: true },
                    { name: 'ratePercent', type: 'number', required: true, min: 0, max: 100 },
                    {
                      name: 'basis',
                        dbName: 'tax_basis',
                      type: 'select',
                      defaultValue: 'declining-balance',
                      options: [
                        { label: 'Declining balance', value: 'declining-balance' },
                        { label: 'Straight-line', value: 'straight-line' },
                      ],
                    },
                    { name: 'notes', type: 'text' },
                  ],
                },
              ],
            },
            {
              name: 'assetAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
              admin: { description: 'Optional company default: cost / asset account.' },
            },
            {
              name: 'accumulatedDepreciationAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
              admin: { description: 'Optional company default: accumulated depreciation/amortisation.' },
            },
            {
              name: 'depreciationExpenseAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
              admin: { description: 'Optional company default: depreciation/amortisation expense.' },
            },
            {
              name: 'goodwillCostAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
            {
              name: 'accumulatedAmortisationAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
            {
              name: 'amortisationExpenseAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
            {
              name: 'impairmentLossAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
            {
              name: 'revaluationSurplusAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
            {
              name: 'disposalGainLossAccount',
              type: 'relationship',
              relationTo: 'gl-accounts',
            },
          ],
        },
        {
          name: 'configPreset',
          type: 'text',
          admin: { description: 'Last preset applied (organisation type or custom).' },
        },
        {
          name: 'configVersion',
          type: 'number',
          defaultValue: 0,
          admin: {
            description:
              '0 means the company has never saved a configuration and resolves from global defaults.',
          },
        },
        { name: 'configUpdatedAt', type: 'date' },
        { name: 'configUpdatedBy', type: 'text' },
      ],
    },
    {
      name: 'description',
      type: 'text',
      localized: true
    },
    {
      name: 'coverImage',
      type: 'upload',
      relationTo: 'media',
    },
    {
      name: 'enabled',
      type: 'checkbox',
      defaultValue: true,
      required: false,
      admin: {
        description:
          'If checked, the tenant will be shown on the website. If not checked, the tenant will not be shown on the website.',
        position: 'sidebar',
      },
    },
    {
      name: 'contactInfo',
      type: 'group',
      fields: [
        {
          name: 'phone',
          type: 'text',
          // required: true,
        },
        {
          name: 'email',
          type: 'email',
          // required: true,
        },
      ],
    },

    {
      name: 'domain',
      type: 'text',
      admin: {
        description: 'Used for domain-based tenant handling',
      },
    },
    {
      name: 'gallery',
      type: 'array',
      fields: [
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
        },
      ],
    },
    {
      name: 'slug',
      type: 'text',
      admin: {
        description: 'Used for url paths, example: /tenant-slug/page-slug',
        position: 'sidebar',
      },
      index: true,
      required: true,
    },
    {
      name: 'allowPublicRead',
      type: 'checkbox',
      admin: {
        description:
          'If checked, logging in is not required to read. Useful for building public pages.',
        position: 'sidebar',
      },
      defaultValue: false,
      index: true,
    },
    {
      name: 'accountGroupsConfigured',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Whether account groups (account types) have been configured for this company.',
        position: 'sidebar',
      },
    },
    {
      name: 'chartOfAccountsConfigured',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Whether chart of accounts has been configured for this company.',
        position: 'sidebar',
      },
    },
    {
      name: 'fiscalYearConfigured',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Whether fiscal year has been configured for this company.',
        position: 'sidebar',
      },
    },
    {
      name: 'accountingReady',
      type: 'ui',
      admin: {
        position: 'sidebar',
        components: {
          Field: '@/components/fields/AccountingReadyField',
        },
      },
    },
    {
      name: 'location',
      type: 'group',
      fields: [
        {
          name: 'address',
          type: 'text',
          required: false,
          admin: {
            description: 'Physical address of the Ilaka',
          },
        },
        {
          name: 'mapUrl',
          type: 'text',
          required: false,
          admin: {
            description: 'Google Maps Embed URL or Link',
          },
        },
        {
          name: 'latitude',
          type: 'number',
          required: false,
          admin: {
            description: 'Latitude coordinate',
            step: 0.000001,
          },
        },
        {
          name: 'longitude',
          type: 'number',
          required: false,
          admin: {
            description: 'Longitude coordinate',
            step: 0.000001,
          },
        },
      ],
      admin: {
        description: 'Ilaka location details',
      },
    },
  ],
  // endpoints: [
  //   {
  //     path: '/by-slug/:slug',
  //     method: 'get',

  //     handler: async (req) => {
  //       const slug = req.routeParams?.slug as string

  //       const tenant = await req.payload.find({
  //         collection: 'tenants',
  //         where: {
  //           slug: {
  //             equals: slug,
  //           },
  //         },
  //         limit: 1,
  //       })
  //       if (!tenant.docs.length) {
  //         return Response.json({ message: 'Tenant not found' }, { status: 404 })
  //       }
  //       return Response.json(tenant.docs[0], { status: 200 })
  //     },
  //   },
  // ],
}
