import type { CollectionConfig } from 'payload'
import { scopedRead } from '@/access/tenantScoped'

/**
 * Immutable fund ledger — the single source of truth for restricted and
 * unrestricted fund balances.
 *
 * Rows are only ever written by the server (posting engine, fund utilisation
 * endpoint, membership/donation reversal) through the local API with
 * `overrideAccess: true`. There is deliberately NO create/update/delete over
 * HTTP so a balance can never be edited or deleted by hand; corrections are
 * new `adjustment` / `reversal` events.
 */
export const FundLedgerEntries: CollectionConfig = {
  slug: 'fund-ledger-entries',
  admin: {
    useAsTitle: 'id',
    group: 'Billing',
    defaultColumns: ['date', 'fund', 'type', 'direction', 'amount', 'document'],
    description:
      'Append-only fund movements. Balances are derived from these rows; corrections are new adjustment/reversal entries.',
  },
  access: {
    // Read follows normal tenant scoping so an illaka only sees its own funds.
    read: scopedRead,
    // No hand-written ledger rows, ever. The server writes these with local API.
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  hooks: {
    beforeValidate: [
      async ({ data }) => {
        if (!data) return data
        const d = data as Record<string, unknown>
        // Defensive server-side normalisation: the ledger only accepts
        // positive amounts with the sign carried by `direction`.
        const amount = Math.round((Number(d.amount) || 0) * 100) / 100
        if (amount <= 0) {
          throw new Error('Fund ledger amount must be a positive number.')
        }
        d.amount = amount
        return d
      },
    ],
    beforeChange: [
      async ({ data, operation }) => {
        if (operation === 'update') {
          throw new Error(
            'Fund ledger entries are immutable — post an adjustment or reversal event instead.',
          )
        }
        return data
      },
    ],
    beforeDelete: [
      async () => {
        throw new Error('Fund ledger entries are immutable and cannot be deleted.')
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if (operation !== 'create') return
        try {
          await req.payload.create({
            collection: 'audit-logs',
            overrideAccess: true,
            data: {
              action: 'create',
              entityType: 'fund-ledger-entries',
              entityId: String(doc.id),
              entityLabel: `${doc.type} ${doc.direction} ${doc.amount}`,
              tenant: typeof doc.tenant === 'object' ? doc.tenant?.id : doc.tenant,
              userName: (req.user as any)?.email || 'system',
              userRole: (req.user as any)?.role || '',
              after: {
                fund: typeof doc.fund === 'object' ? doc.fund?.id : doc.fund,
                type: doc.type,
                direction: doc.direction,
                amount: doc.amount,
              },
            },
          } as any)
        } catch {
          /* audit logging is best-effort */
        }
      },
    ],
  },
  fields: [
    {
      name: 'fund',
      type: 'relationship',
      relationTo: 'funds',
      required: true,
      index: true,
    },
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      index: true,
    },
    {
      name: 'date',
      type: 'date',
      required: true,
      index: true,
    },
    {
      name: 'dateBs',
      type: 'text',
      admin: { description: 'Bikram Sambat mirror (YYYY-MM-DD).' },
    },
    {
      name: 'fiscalYear',
      type: 'relationship',
      relationTo: 'fiscal-years',
    },
    {
      name: 'document',
      type: 'relationship',
      relationTo: 'documents',
    },
    {
      name: 'journalEntry',
      type: 'relationship',
      relationTo: 'journal-entries',
    },
    {
      name: 'membershipTransaction',
      type: 'relationship',
      relationTo: 'membership-transactions',
    },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: [
        { label: 'Contribution', value: 'contribution' },
        { label: 'Utilisation', value: 'utilisation' },
        { label: 'Restriction release', value: 'release' },
        { label: 'Adjustment', value: 'adjustment' },
        { label: 'Reversal', value: 'reversal' },
      ],
    },
    {
      name: 'direction',
      type: 'select',
      required: true,
      options: [
        { label: 'In (increase fund)', value: 'in' },
        { label: 'Out (decrease fund)', value: 'out' },
      ],
    },
    {
      name: 'amount',
      type: 'number',
      required: true,
      min: 0,
      admin: { description: 'Always positive — the direction carries the sign.' },
    },
    {
      name: 'narration',
      type: 'text',
    },
    {
      name: 'source',
      type: 'select',
      options: [
        { label: 'Donation', value: 'donation' },
        { label: 'Membership', value: 'membership' },
        { label: 'Manual', value: 'manual' },
        { label: 'Restriction release', value: 'release' },
      ],
    },
    {
      name: 'postedBy',
      type: 'text',
    },
  ],
}
