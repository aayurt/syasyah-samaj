import {
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import type { CollectionConfig } from 'payload'
import { toNum } from '@/utilities/journalValidation'
import { assignTenant } from '@/utilities/tenantScope'
import { resolveTransactionFiscalYear } from '@/utilities/fiscalPeriod'

export const StockMovements: CollectionConfig = {
  slug: 'stock-movements',
  admin: {
    useAsTitle: 'id',
    group: 'Billing',
    defaultColumns: ['date', 'item', 'doc', 'qtyIn', 'qtyOut', 'unitCost'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  hooks: {
    beforeValidate: [
      assignTenant,
      async ({ data, req, operation, originalDoc }) => {
        const d = data as any
        if (!d) return data
        const resolution = await resolveTransactionFiscalYear(req.payload, {
          date: d.date ?? (operation === 'update' && originalDoc ? originalDoc.date : undefined),
          tenantRef: d.tenant ?? (operation === 'update' && originalDoc ? originalDoc.tenant : null),
          willPost: true,
          originalStatus: operation === 'update' ? originalDoc?.status : undefined,
          originalFiscalYear: operation === 'update' && originalDoc ? originalDoc.fiscalYear : undefined,
          requestedFiscalYear: d.fiscalYear,
        })
        if (resolution.error) throw new Error(resolution.error)
        if (resolution.fiscalYearId != null) d.fiscalYear = resolution.fiscalYearId
        return data
      },
      ({ data }) => {
        const d = data as any
        const qtyIn = toNum(d.qtyIn)
        const qtyOut = toNum(d.qtyOut)
        if (qtyIn < 0 || qtyOut < 0) {
          throw new Error('Quantities cannot be negative.')
        }
        if (qtyIn > 0 && qtyOut > 0) {
          throw new Error('A stock movement is either in or out, not both.')
        }
        if (qtyIn === 0 && qtyOut === 0) {
          throw new Error('A stock movement needs a quantity.')
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'item',
      type: 'relationship',
      relationTo: 'items',
      required: true,
    },
    {
      name: 'doc',
      type: 'relationship',
      relationTo: 'documents',
      admin: {
        description: 'The voucher that caused this movement.',
      },
    },
    {
      name: 'date',
      type: 'date',
      required: true,
      defaultValue: () => new Date(),
    },
    {
      name: 'qtyIn',
      type: 'number',
      admin: {
        description: 'Quantity received into stock.',
      },
    },
    {
      name: 'qtyOut',
      type: 'number',
      admin: {
        description: 'Quantity issued out of stock.',
      },
    },
    {
      name: 'unitCost',
      type: 'number',
      admin: {
        description: 'Unit cost at the time of the movement (AVCO).',
      },
    },
    {
      name: 'location',
      type: 'text',
    },
    {
      name: 'fiscalYear',
      type: 'relationship',
      relationTo: 'fiscal-years',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Illaka scoping — required; auto-assigned from the user's illaka (or C00).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: {
        position: 'sidebar',
      },
    },
  ],
}
