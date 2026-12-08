import type { CollectionConfig } from 'payload'
import { isBillingUser, isCentralUser, resolveScopedTenant, scopedCreate, scopedDelete, scopedRead, scopedUpdate } from '@/access/tenantScoped'
import { assignTenant } from '@/utilities/tenantScope'
import { extractID } from '@/utilities/extractID'
import { round2, toNum } from '@/utilities/journalValidation'
import {
  appendFundLedgerEvent,
  fundBalances,
  fundLedgerRows,
  reconcileFund,
  type FundRestriction,
} from '@/utilities/fundLedger'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'

/**
 * Funds — the designation (restricted / unrestricted / endowment / project)
 * that donations are tagged to and that utilisation is drawn from.
 *
 * A fund is NOT a bank account and NOT a parallel ledger: the accounting itself
 * stays in the chart of accounts and journal entries. The fund simply points at
 * the GL accounts that carry its money, and its balance is derived from the
 * immutable `fund-ledger-entries` event stream.
 */

export const FUND_RESTRICTIONS: { label: string; value: FundRestriction }[] = [
  { label: 'Unrestricted', value: 'unrestricted' },
  { label: 'Restricted', value: 'restricted' },
  { label: 'Endowment', value: 'endowment' },
  { label: 'Project', value: 'project' },
  { label: 'Program', value: 'program' },
  { label: 'Purpose', value: 'purpose' },
]

export const FUND_TYPES = [
  { label: 'General fund', value: 'general' },
  { label: 'Restricted fund', value: 'restricted' },
  { label: 'Endowment', value: 'endowment' },
  { label: 'Project fund', value: 'project' },
  { label: 'Emergency fund', value: 'emergency' },
  { label: 'Building fund', value: 'building' },
  { label: 'Other', value: 'other' },
] as const

/** Derive a stable fund code when the user leaves it blank. */
export function deriveFundCode(name: string | null | undefined): string {
  const slug = String(name ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12)
  return slug || 'FUND'
}

function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status })
}

function flag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

export const Funds: CollectionConfig = {
  slug: 'funds',
  admin: {
    useAsTitle: 'name',
    group: 'Donations',
    defaultColumns: ['code', 'name', 'restriction', 'status'],
    description:
      'Designated funds that donations are tagged to. Balances are derived from the fund ledger — no manual balance entry.',
  },
  access: {
    read: scopedRead,
    create: scopedCreate,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  hooks: {
    beforeValidate: [assignTenant],
    beforeChange: [
      ({ data }) => {
        if (!data.code && data.name) data.code = deriveFundCode(data.name)
        if (data.code) data.code = String(data.code).toUpperCase()
        return data
      },
    ],
  },
  fields: [
    {
      name: 'code',
      type: 'text',
      required: true,
      index: true,
      admin: { description: 'Short unique code, e.g. BLDG-01. Generated from the name when blank.' },
    },
    { name: 'name', type: 'text', required: true, index: true },
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      index: true,
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      name: 'restriction',
      type: 'select',
      required: true,
      defaultValue: 'unrestricted',
      options: FUND_RESTRICTIONS,
      admin: {
        description:
          'Restricted funds must be spent only on their stated purpose; unrestricted funds may be used for general operations.',
      },
    },
    {
      name: 'fundType',
      type: 'select',
      defaultValue: 'general',
      options: [...FUND_TYPES],
      admin: { position: 'sidebar' },
    },
    { name: 'description', type: 'textarea' },
    {
      name: 'purpose',
      type: 'text',
      admin: { description: 'The donor-imposed purpose / restriction wording.' },
    },
    {
      name: 'startDate',
      type: 'date',
      admin: { position: 'sidebar', description: 'Fund opens (optional).' },
    },
    {
      name: 'endDate',
      type: 'date',
      admin: { position: 'sidebar', description: 'Fund closes (optional).' },
    },
    {
      type: 'collapsible',
      label: 'GL account mapping',
      admin: { description: 'Accounts that carry this fund’s money. Used for reconciliation and posting.' },
      fields: [
        {
          name: 'incomeAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Income account this fund’s contributions are credited to (overrides the global donation income account).' },
        },
        {
          name: 'liabilityAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Deferred / refundable liability used when the fund receives restricted contributions.' },
        },
        {
          name: 'utilizationAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Default expense account for utilisation from this fund.' },
        },
        {
          name: 'releaseAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Account used when restricted funds are released to income.' },
        },
        {
          name: 'bankAccount',
          type: 'relationship',
          relationTo: 'gl-accounts',
          admin: { description: 'Default cash/bank account utilisation is paid from.' },
        },
      ],
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Closed', value: 'closed' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'notes',
      type: 'textarea',
      admin: { position: 'sidebar' },
    },
  ],
  endpoints: [
    {
      // Derived balance for one fund (optionally as of a date / fiscal year).
      path: '/:id/balance',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) return jsonError('Unauthorized', 401)
        const id = req.routeParams?.id as string
        if (!id) return jsonError('Missing fund id')
        try {
          const fund = (await req.payload.findByID({
            collection: 'funds',
            id,
            depth: 0,
          })) as any
          if (!fund) return jsonError('Fund not found', 404)
          await assertCompanyAccess(req.payload, req, {
            module: 'donations',
            resource: 'funds',
            action: 'view',
          })
          const balance = await fundBalances(req.payload, fund.id, {
            from: req.query?.from ? String(req.query.from) : null,
            to: req.query?.to ? String(req.query.to) : null,
            fiscalYear: req.query?.fiscalYear ? String(req.query.fiscalYear) : null,
          })
          return Response.json({ fund: { id: fund.id, code: fund.code, name: fund.name }, ...balance })
        } catch (err) {
          return jsonError(err instanceof Error ? err.message : 'Failed to compute fund balance', 400)
        }
      },
    },
    {
      // Immutable fund ledger with running balance.
      path: '/:id/ledger',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) return jsonError('Unauthorized', 401)
        const id = req.routeParams?.id as string
        if (!id) return jsonError('Missing fund id')
        try {
          const fund = (await req.payload.findByID({
            collection: 'funds',
            id,
            depth: 0,
          })) as any
          if (!fund) return jsonError('Fund not found', 404)
          await assertCompanyAccess(req.payload, req, {
            module: 'donations',
            resource: 'funds',
            action: 'view',
          })
          const ledger = await fundLedgerRows(req.payload, fund.id, {
            from: req.query?.from ? String(req.query.from) : null,
            to: req.query?.to ? String(req.query.to) : null,
            fiscalYear: req.query?.fiscalYear ? String(req.query.fiscalYear) : null,
          })
          return Response.json({
            fund: { id: fund.id, code: fund.code, name: fund.name, restriction: fund.restriction },
            ...ledger,
          })
        } catch (err) {
          return jsonError(err instanceof Error ? err.message : 'Failed to load fund ledger', 400)
        }
      },
    },
    {
      // Spend from a fund. This is the ONLY way to move money out of a fund:
      // it creates a posted journal voucher (Dr expense / Cr cash-bank) and an
      // immutable fund-ledger utilisation event in the same transaction.
      path: '/:id/utilize',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) return jsonError('Unauthorized', 401)
        const id = req.routeParams?.id as string
        if (!id) return jsonError('Missing fund id')

        let body: any = {}
        try {
          body = (await (req as any).json?.()) || {}
        } catch {
          return jsonError('Invalid JSON body')
        }

        const amount = round2(toNum(body.amount))
        if (!(amount > 0)) return jsonError('Utilisation amount must be positive.')
        const date = String(body.date || '').slice(0, 10)
        if (!date) return jsonError('A utilisation date is required.')
        const narration = String(body.narration || '').trim()
        if (!narration) return jsonError('A narration / purpose for the utilisation is required.')

        const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
        try {
          const fund = (await req.payload.findByID({
            collection: 'funds',
            id,
            depth: 0,
            req: { transactionID },
          })) as any
          if (!fund) {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            return jsonError('Fund not found', 404)
          }
          if (fund.status === 'closed') {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            return jsonError('This fund is closed — no further utilisation is allowed.')
          }
          await assertCompanyAccess(req.payload, req, {
            module: 'donations',
            resource: 'funds',
            action: 'create',
          })

          const idempotencyKey = String(body.idempotencyKey || '').trim()
          if (idempotencyKey) {
            const existing = (await req.payload.find({
              collection: 'documents',
              where: { and: [{ idempotencyKey: { equals: idempotencyKey } }, { fund: { equals: fund.id } }] },
              limit: 1,
              depth: 0,
              overrideAccess: true,
            })) as any
            if (existing.docs?.length) {
              if (transactionID) await req.payload.db.commitTransaction(transactionID)
              return Response.json({
                document: existing.docs[0],
                idempotent: true,
                message: 'This utilisation was already recorded (idempotency key matched).',
              })
            }
          }

          const expenseAccount = extractID(body.expenseAccount) || extractID(fund.utilizationAccount)
          if (!expenseAccount) {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            return jsonError(
              'A utilisation expense account is required — map a default on the fund or pass expenseAccount.',
            )
          }
          const settlementAccount =
            extractID(body.settlementAccount) ||
            extractID(body.cashOrBank) ||
            extractID(body.bankAccount) ||
            extractID(fund.bankAccount)
          if (!settlementAccount) {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            return jsonError(
              'A cash/bank account is required — map a default on the fund or pass settlementAccount (or cashOrBank).',
            )
          }

          const balance = await fundBalances(req.payload, fund.id)
          const allowOverdraw = flag(body.allowOverdraw) || flag(body.allowNegative)
          if (balance.balance < amount && !allowOverdraw) {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            return jsonError(
              `Insufficient fund balance: available ${balance.balance.toFixed(2)}, requested ${amount.toFixed(
                2,
              )}. Pass allowOverdraw only with documented approval.`,
              409,
            )
          }

          const draft = await req.payload.create({
            collection: 'documents',
            data: {
              docType: 'journal-voucher',
              date,
              narration,
              tenant: fund.tenant,
              fund: fund.id,
              paymentMethod: body.paymentMethod || undefined,
              settlementAccount: settlementAccount || undefined,
              referenceNo: body.referenceNo || idempotencyKey || undefined,
              idempotencyKey: idempotencyKey || undefined,
              grossTotal: amount,
              netTotal: amount,
              netAmount: amount,
              taxTotal: 0,
              journalLines: [
                { account: expenseAccount, debit: amount, memo: narration },
                { account: settlementAccount, credit: amount, memo: `Fund utilisation — ${fund.name}` },
              ],
            } as any,
            req: { transactionID } as any,
            overrideAccess: true,
          })

          const posted = await postPostedDocument(req, draft.id, transactionID)
          const fundEvent = await appendFundLedgerEvent(
            req.payload,
            {
              fund: fund.id,
              tenant: fund.tenant,
              date,
              document: draft.id,
              journalEntry: posted.journalEntry,
              type: 'utilisation',
              direction: 'out',
              amount,
              narration,
              source: 'manual',
              postedBy: (req.user as any)?.email || null,
            },
            { transactionID },
          )

          if (transactionID) await req.payload.db.commitTransaction(transactionID)

          return Response.json({
            document: posted.doc,
            fundEvent,
            fundBalance: await fundBalances(req.payload, fund.id),
            message: 'Fund utilisation recorded',
          })
        } catch (err) {
          try {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
          } catch {
            // already ended
          }
          return jsonError(err instanceof Error ? err.message : 'Fund utilisation failed', 400)
        }
      },
    },
    {
      // Reconciliation: derived fund balance vs the GL balance of the fund's
      // mapped accounts. One fund (`?fund=`) or every fund in the company.
      path: '/reconciliation',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) return jsonError('Unauthorized', 401)
        try {
          const tenant = resolveScopedTenant(req, req.query?.tenant ? String(req.query.tenant) : undefined)
          const fundId = req.query?.fund ? String(req.query.fund) : undefined
          const where: Record<string, any> = {}
          if (fundId) where.id = { equals: fundId }
          if (tenant) where.tenant = { equals: tenant }
          if (!tenant && !isCentralUser(req.user)) {
            return jsonError('No company scope available for this user.', 403)
          }
          const funds = (await req.payload.find({
            collection: 'funds',
            where: Object.keys(where).length ? where : undefined,
            limit: 500,
            depth: 0,
            overrideAccess: true,
          })) as any
          const results = []
          for (const fundDoc of funds.docs as any[]) {
            results.push(
              await reconcileFund(req.payload, fundDoc, {
                dateFrom: req.query?.from ? String(req.query.from) : undefined,
                dateTo: req.query?.to ? String(req.query.to) : undefined,
              }),
            )
          }
          return Response.json({
            funds: results,
            mismatched: results.filter((r) => Math.abs(r.difference) > 0.005).length,
          })
        } catch (err) {
          return jsonError(err instanceof Error ? err.message : 'Fund reconciliation failed', 400)
        }
      },
    },
  ],
}

// Imported lazily at the bottom to avoid a circular import at module init:
// `documents` imports the fund ledger, and the fund endpoint needs postDocument.
// A dynamic import keeps both module graphs happy without duplicating posting logic.
async function postPostedDocument(req: any, docId: number | string, transactionID?: number | string) {
  const { postDocument } = await import('@/collections/Documents')
  return postDocument(req.payload, docId, {
    request: req,
    transactionID,
    skipPermission: true,
  })
}
