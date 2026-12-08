/**
 * Business-operation tools: parties, items, documents (vouchers), journal
 * entries, fixed assets and members. These tools call the application's real
 * endpoints so posting, journal generation, stock valuation and period rules
 * are always applied by the app itself.
 *
 * Every write tool accepts an optional `sessionLabel`: authenticate a test user
 * with `authenticate_test_user` first, then pass that label to act as that user
 * (RBAC / multi-tenant testing).
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { registerCreated } from '../state/registry.js'
import { ok, round2, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { asId, assertWritable, ensureSystemSession, requireId, requireNumber, requireString } from './shared.js'
import { loadAccountGroups, loadAccounts, resolveAccounts, scopeToTenant } from './accountingSetup.js'

const DOC_TYPES = [
  'sales-quote',
  'sales-order',
  'sales-invoice',
  'purchase-order',
  'purchase-invoice',
  'payment-voucher',
  'receipt-voucher',
  'credit-note',
  'debit-note',
  'petty-cash-voucher',
  'grn',
  'delivery-challan',
  'journal-voucher',
  'contra',
  'membership-receipt',
  'donation-receipt',
] as const

const PARTY_TYPES = ['customer', 'vendor', 'both'] as const
const ITEM_TYPES = ['inventory', 'non-inventory'] as const
const TAX_NATURES = ['additive', 'inclusive', 'withholding'] as const

/** Payload relationship fields expect numeric ids, not stringified ids. */
function asNumericId(value: string): string | number {
  return /^\d+$/.test(value) ? Number(value) : value
}

interface DocRecord {
  id: string | number
  docType?: string
  status?: string
  number?: string | null
  netTotal?: number
  taxTotal?: number
  grossTotal?: number
  journalEntry?: unknown
  date?: string
  party?: unknown
}

function asRecord(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>
}

function summarizeDocument(doc: DocRecord): Record<string, unknown> {
  return {
    id: asId(doc.id),
    docType: doc.docType ?? null,
    number: doc.number ?? null,
    status: doc.status ?? null,
    date: doc.date ?? null,
    partyId: asId(doc.party),
    netTotal: doc.netTotal ?? null,
    taxTotal: doc.taxTotal ?? null,
    grossTotal: doc.grossTotal ?? null,
    journalEntryId: asId(doc.journalEntry),
  }
}

/**
 * Resolve the cookie-jar label used for a tool call. `authenticate_test_user`
 * signs a user in under a label; passing it here acts as that user.
 */
function sessionLabelOf(args: { sessionLabel?: string }): string {
  return args.sessionLabel ?? 'system'
}

export function registerTransactionTools(server: ToolRegister): void {
  /* ── create_party ────────────────────────────────────────────────── */
  server(
    {
      name: 'create_party',
      title: 'Create party (customer/vendor)',
      description:
        'Create a customer, vendor or donor record for an organization. Optionally link the receivable/payable control accounts by code. Party names for test data should carry the test prefix.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        type: z.enum(PARTY_TYPES),
        name: z.string(),
        email: z.string().optional(),
        phone: z.string().optional(),
        taxId: z.string().optional(),
        address: z.string().optional(),
        openingBalance: z.number().optional(),
        receivableAccountCode: z.string().optional(),
        payableAccountCode: z.string().optional(),
        donor: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      const sessionLabel = sessionLabelOf(args)
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const accounts = await loadAccounts(tenantId)
      const refs = [args.receivableAccountCode, args.payableAccountCode].filter(
        (value): value is string => typeof value === 'string' && value.length > 0,
      )
      const { resolved, missing } = await resolveAccounts(tenantId, refs, accounts)
      if (missing.length) {
        throw new Error(`Unknown account reference(s): ${missing.join(', ')}`)
      }
      const receivable = args.receivableAccountCode ? resolved.get(args.receivableAccountCode) : undefined
      const payable = args.payableAccountCode ? resolved.get(args.payableAccountCode) : undefined

      const { data } = await api.post<Record<string, unknown>>(
        '/parties',
        {
          tenant: asNumericId(tenantId),
          type: args.type,
          name: requireString(args.name, 'name'),
          ...(args.email ? { email: args.email } : {}),
          ...(args.phone ? { phone: args.phone } : {}),
          ...(args.taxId ? { taxId: args.taxId } : {}),
          ...(args.address ? { address: args.address } : {}),
          ...(args.openingBalance !== undefined ? { openingBalance: args.openingBalance } : {}),
          ...(args.donor !== undefined ? { donor: args.donor } : {}),
          ...(receivable ? { receivableAccount: asNumericId(asId(receivable.id) ?? '') } : {}),
          ...(payable ? { payableAccount: asNumericId(asId(payable.id) ?? '') } : {}),
        },
        { tenantId, sessionLabel },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'party', id, label: String(args.name), tenantId })
      return ok('create_party', {
        id,
        type: data.type ?? args.type,
        name: data.name ?? args.name,
        receivableAccountId: asId(receivable?.id),
        payableAccountId: asId(payable?.id),
      })
    },
  )

  /* ── create_item ─────────────────────────────────────────────────── */
  server(
    {
      name: 'create_item',
      title: 'Create item (product/service)',
      description:
        'Create an inventory or non-inventory item. Inventory items participate in stock movements and COGS valuation on posting; non-inventory items post straight to the expense/income accounts.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        code: z.string(),
        name: z.string(),
        unit: z.string().optional(),
        itemType: z.enum(ITEM_TYPES).optional(),
        valuationMethod: z.enum(['fifo', 'avco']).optional(),
        reorderLevel: z.number().optional(),
        openingStock: z.number().optional(),
        salePrice: z.number().optional(),
        purchasePrice: z.number().optional(),
        salesAccountCode: z.string().optional(),
        purchaseAccountCode: z.string().optional(),
        active: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const refs = [args.salesAccountCode, args.purchaseAccountCode].filter(
        (value): value is string => typeof value === 'string' && value.length > 0,
      )
      const { resolved } = await resolveAccounts(tenantId, refs)
      const sales = args.salesAccountCode ? resolved.get(args.salesAccountCode) : undefined
      const purchase = args.purchaseAccountCode ? resolved.get(args.purchaseAccountCode) : undefined

      const { data } = await api.post<Record<string, unknown>>(
        '/items',
        {
          tenant: asNumericId(tenantId),
          code: requireString(args.code, 'code'),
          name: requireString(args.name, 'name'),
          itemType: args.itemType ?? 'non-inventory',
          ...(args.unit ? { unit: args.unit } : {}),
          ...(args.valuationMethod ? { valuationMethod: args.valuationMethod } : {}),
          ...(args.reorderLevel !== undefined ? { reorderLevel: args.reorderLevel } : {}),
          ...(args.openingStock !== undefined ? { openingStock: args.openingStock } : {}),
          ...(args.salePrice !== undefined ? { salePrice: args.salePrice } : {}),
          ...(args.purchasePrice !== undefined ? { purchasePrice: args.purchasePrice } : {}),
          ...(args.active !== undefined ? { active: args.active } : {}),
          ...(sales ? { salesAccount: asNumericId(asId(sales.id) ?? '') } : {}),
          ...(purchase ? { purchaseAccount: asNumericId(asId(purchase.id) ?? '') } : {}),
        },
        { tenantId, sessionLabel: sessionLabelOf(args) },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'item', id, label: String(args.code), tenantId })
      return ok('create_item', {
        id,
        code: data.code ?? args.code,
        name: data.name ?? args.name,
        itemType: data.itemType ?? args.itemType ?? 'non-inventory',
      })
    },
  )

  /* ── create_document ─────────────────────────────────────────────── */
  server(
    {
      name: 'create_document',
      title: 'Create business document (voucher)',
      description:
        'Create a sales/purchase invoice, receipt/payment voucher, journal/contra voucher, credit/debit note, GRN, membership or donation receipt. Line accounts/parents resolve by code; totals are computed by the app. Set autoPost=true to post immediately (creates the journal entry).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        docType: z.enum(DOC_TYPES),
        date: z.string().describe('AD date YYYY-MM-DD'),
        partyId: z.union([z.string(), z.number()]).optional(),
        lines: z
          .array(
            z.object({
              description: z.string().optional(),
              accountCode: z.string().optional(),
              accountId: z.union([z.string(), z.number()]).optional(),
              itemId: z.union([z.string(), z.number()]).optional(),
              itemCode: z.string().optional(),
              qty: z.number().optional(),
              rate: z.number().optional(),
              amount: z.number().optional(),
              taxRate: z.number().optional(),
            }),
          )
          .describe('Positive amounts; qty × rate is used when amount is omitted'),
        taxRate: z.number().optional().describe('Legacy single additive VAT rate %'),
        taxes: z
          .array(
            z.object({
              name: z.string(),
              code: z.string().optional().describe('Tax type code; resolved to the taxType relation'),
              rate: z.number(),
              nature: z.enum(TAX_NATURES).optional(),
            }),
          )
          .optional()
          .describe('Multi-tax breakdown (VAT/GST/TDS) applied to the net total'),
        narration: z.string().optional(),
        dateBs: z.string().optional(),
        /* ── donation / membership fields (new posting paths) ── */
        fundId: z.union([z.string(), z.number()]).optional(),
        restriction: z
          .enum(['unrestricted', 'restricted', 'project', 'program', 'purpose', 'endowment'])
          .optional(),
        purpose: z.string().optional(),
        projectRef: z.string().optional(),
        programRef: z.string().optional(),
        paymentMethod: z.enum(['cash', 'bank', 'cheque', 'mobile-wallet', 'other']).optional(),
        settlementAccountCode: z.string().optional().describe('Explicit settlement (cash/bank) account code'),
        referenceNo: z.string().optional(),
        idempotencyKey: z.string().optional(),
        membershipTransactionId: z.union([z.string(), z.number()]).optional(),
        donationType: z.enum(['monetary', 'in-kind']).optional(),
        donationCategory: z.enum(['individual', 'corporate', 'community', 'government', 'other']).optional(),
        inKind: z
          .object({
            category: z.enum(['fixed-asset', 'inventory', 'consumable', 'service', 'other']).optional(),
            itemId: z.union([z.string(), z.number()]).optional(),
            description: z.string().optional(),
            qty: z.number().optional(),
            unit: z.string().optional(),
            unitValuation: z.number().optional(),
            totalValuation: z.number().optional(),
            valuationMethod: z.enum(['market', 'invoice', 'declared', 'independent', 'na']).optional(),
            warehouse: z.string().optional(),
            assetCategory: z.string().optional(),
            usefulLifeYears: z.number().optional(),
            residualValue: z.number().optional(),
            location: z.string().optional(),
          })
          .optional()
          .describe('In-kind donation valuation/details (required for in-kind donations)'),
        approvalStatus: z.enum(['draft', 'submitted', 'approved', 'rejected']).optional(),
        referenceToId: z.union([z.string(), z.number()]).optional(),
        referenceToDocType: z.enum(DOC_TYPES).optional(),
        autoPost: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const sessionLabel = sessionLabelOf(args)
      const accounts = await loadAccounts(tenantId)
      type LineSpec = {
        description?: string
        accountCode?: string
        accountId?: string | number
        itemId?: string | number
        itemCode?: string
        qty?: number
        rate?: number
        amount?: number
        taxRate?: number
      }
      const inputLines: LineSpec[] = Array.isArray(args.lines) ? args.lines : []
      const inputTaxes: Array<{ name: string; rate: number; nature?: (typeof TAX_NATURES)[number] }> = Array.isArray(args.taxes)
        ? args.taxes
        : []
      const accountRefs = inputLines
        .map((line) => line.accountCode)
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
      const { resolved, missing } = await resolveAccounts(tenantId, accountRefs, accounts)
      if (missing.length) throw new Error(`Unknown line account code(s): ${missing.join(', ')}`)

      let itemByCode: Map<string, Record<string, unknown>> | undefined
      let taxTypes: Array<Record<string, unknown>> = []
      if (inputTaxes.length) {
        // `/tax-types` is not reliably tenant-scoped for super-admin sessions,
        // so filter client-side; otherwise a voucher can reference another
        // company's tax type and posting fails.
        taxTypes = scopeToTenant(
          await api.listAll<Record<string, unknown>>('tax-types', { tenantId, limit: 200 }),
          tenantId,
        )
      }
      const resolveTaxType = (tax: { name: string; code?: string }): string | null => {
        const code = (tax.code ?? '').toUpperCase()
        const name = tax.name.toUpperCase()
        const match =
          taxTypes.find((type) => code && String(type.code ?? '').toUpperCase() === code) ??
          taxTypes.find((type) => String(type.name ?? '').toUpperCase() === name)
        return match ? asId(match.id) : null
      }
      const lines = inputLines.map((line) => {
        const amount = line.amount ?? (line.qty !== undefined && line.rate !== undefined ? round2(line.qty * line.rate) : undefined)
        if (amount === undefined || amount <= 0) {
          throw new Error('Every document line needs a positive amount or qty × rate.')
        }
        const account = line.accountCode ? resolved.get(line.accountCode) : undefined
        return {
          description: line.description ?? '',
          qty: line.qty ?? 1,
          rate: line.rate ?? amount,
          amount,
          ...(line.itemId !== undefined ? { item: asNumericId(requireId(line.itemId, 'itemId')) } : {}),
          ...(account ? { account: asNumericId(asId(account.id) ?? '') } : {}),
          ...(line.taxRate !== undefined ? { taxRate: line.taxRate } : {}),
        }
      })
      void itemByCode

      const settlementAccount = await (async () => {
        if (!args.settlementAccountCode) return undefined
        const match = accounts.find(
          (account) => String(account.code ?? '').toUpperCase() === args.settlementAccountCode.toUpperCase(),
        )
        if (!match) throw new Error(`Unknown settlement account code: ${args.settlementAccountCode}`)
        return asNumericId(asId(match.id) ?? '')
      })()
      const inKindItem = (() => {
        if (args.inKind?.itemId === undefined) return undefined
        return asNumericId(requireId(args.inKind.itemId, 'inKind.itemId'))
      })()

      const { data } = await api.post<Record<string, unknown>>(
        '/documents',
        {
          tenant: asNumericId(tenantId),
          docType: args.docType,
          date: requireString(args.date, 'date'),
          ...(args.dateBs ? { dateBs: args.dateBs } : {}),
          lines,
          ...(args.partyId !== undefined ? { party: asNumericId(requireId(args.partyId, 'partyId')) } : {}),
          ...(args.narration ? { narration: args.narration } : {}),
          ...(args.taxRate !== undefined ? { taxRate: args.taxRate } : {}),
          ...(inputTaxes.length
            ? {
                taxLines: inputTaxes.map((tax) => {
                  const taxTypeId = resolveTaxType(tax)
                  return {
                    name: tax.name,
                    rate: tax.rate,
                    nature: tax.nature ?? 'additive',
                    ...(taxTypeId ? { taxType: asNumericId(taxTypeId) } : {}),
                  }
                }),
              }
            : {}),
          ...(args.referenceToId !== undefined ? { referenceTo: asNumericId(requireId(args.referenceToId, 'referenceToId')) } : {}),
          ...(args.referenceToDocType ? { referenceToDocType: args.referenceToDocType } : {}),
          ...(args.fundId !== undefined ? { fund: asNumericId(requireId(args.fundId, 'fundId')) } : {}),
          ...(args.restriction ? { restriction: args.restriction } : {}),
          ...(args.purpose ? { purpose: args.purpose } : {}),
          ...(args.projectRef ? { projectRef: args.projectRef } : {}),
          ...(args.programRef ? { programRef: args.programRef } : {}),
          ...(args.paymentMethod ? { paymentMethod: args.paymentMethod } : {}),
          ...(settlementAccount ? { settlementAccount } : {}),
          ...(args.referenceNo ? { referenceNo: args.referenceNo } : {}),
          ...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
          ...(args.membershipTransactionId !== undefined
            ? { membershipTransaction: asNumericId(requireId(args.membershipTransactionId, 'membershipTransactionId')) }
            : {}),
          ...(args.approvalStatus ? { approval: { approvalStatus: args.approvalStatus } } : {}),
          ...(args.donationType || args.donationCategory || args.inKind
            ? {
                donation: {
                  ...(args.donationType ? { type: args.donationType } : {}),
                  ...(args.donationCategory ? { category: args.donationCategory } : {}),
                  ...(args.inKind
                    ? {
                        inKind: {
                          ...(args.inKind.category ? { category: args.inKind.category } : {}),
                          ...(inKindItem !== undefined ? { item: inKindItem } : {}),
                          ...(args.inKind.description ? { description: args.inKind.description } : {}),
                          ...(args.inKind.qty !== undefined ? { qty: args.inKind.qty } : {}),
                          ...(args.inKind.unit ? { unit: args.inKind.unit } : {}),
                          ...(args.inKind.unitValuation !== undefined
                            ? { unitValuation: args.inKind.unitValuation }
                            : {}),
                          ...(args.inKind.totalValuation !== undefined
                            ? { totalValuation: args.inKind.totalValuation }
                            : {}),
                          ...(args.inKind.valuationMethod
                            ? { valuationMethod: args.inKind.valuationMethod }
                            : {}),
                          ...(args.inKind.warehouse ? { warehouse: args.inKind.warehouse } : {}),
                          ...(args.inKind.assetCategory ? { assetCategory: args.inKind.assetCategory } : {}),
                          ...(args.inKind.usefulLifeYears !== undefined
                            ? { usefulLifeYears: args.inKind.usefulLifeYears }
                            : {}),
                          ...(args.inKind.residualValue !== undefined
                            ? { residualValue: args.inKind.residualValue }
                            : {}),
                          ...(args.inKind.location ? { location: args.inKind.location } : {}),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        },
        { tenantId, sessionLabel },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'document', id, label: `${args.docType} ${String(data.number ?? '')}`, tenantId })

      let posted: Record<string, unknown> | null = null
      let postError: string | null = null
      if (args.autoPost) {
        try {
          const response = await api.post<Record<string, unknown>>(
            `/documents/${id}/post`,
            {},
            { tenantId, sessionLabel },
          )
          posted = response.data
        } catch (error) {
          postError = String((error as Error)?.message ?? error)
        }
      }

      const document = summarizeDocument(data as unknown as DocRecord)
      const journalEntry = posted ? asRecord(posted.journalEntry) : null
      const persisted: Record<string, unknown> = posted ? asRecord(posted.doc) : data
      return ok(
        'create_document',
        {
          ...document,
          persisted: summarizeDocument(persisted as unknown as DocRecord),
          posted: posted ? true : false,
          postError,
          journalEntry: journalEntry
            ? { id: asId(journalEntry.id), number: journalEntry.number ?? null, status: journalEntry.status ?? null }
            : null,
          stockMovements: posted?.stockMovements ?? null,
        },
        {
          checks: [
            {
              name: 'DOC-CREATED',
              passed: Boolean(id),
              expected: 'document id',
              actual: id,
              severity: id ? 'info' : 'high',
            },
            {
              name: 'DOC-TOTALS',
              passed: Number(persisted.grossTotal ?? 0) > 0,
              expected: '> 0 gross total',
              actual: persisted.grossTotal ?? null,
              severity: Number(persisted.grossTotal ?? 0) > 0 ? 'info' : 'high',
              note: 'Net + tax totals are computed by the app from the submitted lines.',
            },
            {
              name: 'DOC-AUTOPOST',
              passed: args.autoPost ? Boolean(posted) : true,
              expected: args.autoPost ? 'posted with journal entry' : 'draft',
              actual: args.autoPost ? (posted ? `posted JE ${asId(journalEntry?.id) ?? ''}` : postError) : 'no autopost requested',
              severity: args.autoPost && !posted ? 'high' : 'info',
            },
          ],
        },
      )
    },
  )

  /* ── post_document ───────────────────────────────────────────────── */
  server(
    {
      name: 'post_document',
      title: 'Post a business document',
      description:
        'Post a draft document. The app generates the journal entry (and stock movements for inventory lines) and enforces period/permission rules. Safe to use in tests to verify posting logic.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        documentId: z.union([z.string(), z.number()]),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const documentId = requireId(args.documentId, 'documentId')
      const sessionLabel = sessionLabelOf(args)
      const { data } = await api.post<Record<string, unknown>>(
        `/documents/${documentId}/post`,
        {},
        { tenantId, sessionLabel },
      )
      const document = asRecord(data.doc) as unknown as DocRecord
      const journalEntry = asRecord(data.journalEntry)
      return ok(
        'post_document',
        {
          documentId,
          document: summarizeDocument(document),
          number: data.number ?? document.number ?? null,
          journalEntry: journalEntry.id
            ? { id: asId(journalEntry.id), status: journalEntry.status ?? null, lines: journalEntry.lines ?? null }
            : null,
          stockMovements: data.stockMovements ?? null,
        },
        {
          checks: [
            {
              name: 'DOC-POSTED',
              passed: document.status === 'posted' || Boolean(journalEntry.id),
              expected: 'posted',
              actual: document.status ?? null,
              severity: 'critical',
            },
            {
              name: 'DOC-JOURNAL-CREATED',
              passed: Boolean(journalEntry.id),
              expected: 'journal entry id',
              actual: asId(journalEntry.id),
              severity: 'critical',
            },
          ],
        },
      )
    },
  )

  /* ── void_document ───────────────────────────────────────────────── */
  server(
    {
      name: 'void_document',
      title: 'Void a business document',
      description:
        'Void a posted document. The app creates a reversing journal entry and (for inventory) reversing stock movements. A reason is recorded in the audit trail.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        documentId: z.union([z.string(), z.number()]),
        reason: z.string(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const documentId = requireId(args.documentId, 'documentId')
      const { data } = await api.post<Record<string, unknown>>(
        `/documents/${documentId}/void`,
        { reason: requireString(args.reason, 'reason') },
        { tenantId, sessionLabel: sessionLabelOf(args) },
      )
      const document = (data.doc as Record<string, unknown> | undefined) ?? data
      return ok('void_document', {
        documentId,
        document,
        reversal: data.reversal ?? null,
        reversedLines: data.reversedLines ?? null,
        fundEventsReversed: data.fundEventsReversed ?? null,
      })
    },
  )

  /* ── get_document ────────────────────────────────────────────────── */
  server(
    {
      name: 'get_document',
      title: 'Get a business document',
      description: 'Fetch one document with its lines, totals, status and linked journal entry.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        documentId: z.union([z.string(), z.number()]),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const documentId = requireId(args.documentId, 'documentId')
      const { data } = await api.get<Record<string, unknown>>(`/documents/${documentId}`, {
        tenantId,
        query: { depth: 1 },
        sessionLabel: sessionLabelOf(args),
      })
      return ok('get_document', { document: data, summary: summarizeDocument(data as unknown as DocRecord) })
    },
  )

  /* ── list_documents ──────────────────────────────────────────────── */
  server(
    {
      name: 'list_documents',
      title: 'List business documents',
      description: 'List documents for an organization filtered by type/status/date range (paginated).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        docType: z.enum(DOC_TYPES).optional(),
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.docType) where.docType = { equals: args.docType }
      if (args.status) where.status = { equals: args.status }
      if (args.from || args.to) {
        where.date = {
          ...(args.from ? { greater_than_equal: args.from } : {}),
          ...(args.to ? { less_than_equal: args.to } : {}),
        }
      }
      const docs = await api.find<DocRecord>('documents', where, {
        tenantId,
        limit: args.limit ?? 50,
        query: { sort: '-date' },
        sessionLabel: sessionLabelOf(args),
      })
      return ok('list_documents', {
        documents: docs.map((doc) => summarizeDocument(doc)),
        count: docs.length,
      })
    },
  )

  /* ── create_journal_entry ────────────────────────────────────────── */
  server(
    {
      name: 'create_journal_entry',
      title: 'Create journal entry',
      description:
        'Create a balanced journal entry. The app validates that total debits equal total credits and enforces period/tenant rules. status=posted (default) posts immediately, which is what accounting validation tests need.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        date: z.string().describe('AD date YYYY-MM-DD'),
        narration: z.string(),
        lines: z.array(
          z.object({
            accountCode: z.string().optional(),
            accountId: z.union([z.string(), z.number()]).optional(),
            debit: z.number().optional(),
            credit: z.number().optional(),
            memo: z.string().optional(),
          }),
        ),
        status: z.enum(['draft', 'posted']).optional(),
        isOpenBalanceEntry: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const sessionLabel = sessionLabelOf(args)
      const accounts = await loadAccounts(tenantId)
      const byId = new Map(accounts.map((a) => [asId(a.id) ?? '', a]))
      const byCode = new Map(accounts.map((a) => [String(a.code ?? '').toUpperCase(), a]))
      const lines: Array<Record<string, unknown>> = []
      const unresolved: string[] = []
      let debitTotal = 0
      let creditTotal = 0
      for (const line of args.lines ?? []) {
        let accountId = line.accountId !== undefined ? requireId(line.accountId, 'accountId') : undefined
        if (!accountId && line.accountCode) accountId = asId(byCode.get(line.accountCode.toUpperCase())?.id) ?? undefined
        if (!accountId || !byId.has(accountId)) {
          unresolved.push(line.accountCode ?? String(line.accountId ?? 'unknown'))
          continue
        }
        const debit = round2(line.debit ?? 0)
        const credit = round2(line.credit ?? 0)
        debitTotal += debit
        creditTotal += credit
        lines.push({
          account: asNumericId(accountId),
          debit,
          credit,
          ...(line.memo ? { memo: line.memo } : {}),
        })
      }
      if (unresolved.length) throw new Error(`Unknown account reference(s): ${unresolved.join(', ')}`)
      if (lines.length < 2) throw new Error('A journal entry needs at least two lines.')

      const { data } = await api.post<Record<string, unknown>>(
        '/journal-entries',
        {
          tenant: asNumericId(tenantId),
          date: requireString(args.date, 'date'),
          narration: requireString(args.narration, 'narration'),
          status: args.status ?? 'posted',
          lines,
          ...(args.isOpenBalanceEntry ? { isOpenBalanceEntry: true } : {}),
        },
        { tenantId, sessionLabel },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'journal-entry', id, label: String(args.narration), tenantId })

      return ok(
        'create_journal_entry',
        {
          id,
          status: data.status ?? null,
          date: data.date ?? args.date,
          debitTotal: round2(debitTotal),
          creditTotal: round2(creditTotal),
          lines: data.lines ?? lines,
        },
        {
          checks: [
            {
              name: 'JE-BALANCED-INPUT',
              passed: Math.abs(debitTotal - creditTotal) <= 0.01,
              expected: round2(debitTotal),
              actual: round2(creditTotal),
              difference: round2(debitTotal - creditTotal),
              severity: 'critical',
            },
            {
              name: 'JE-POSTED',
              passed: (args.status ?? 'posted') === 'draft' || data.status === 'posted',
              expected: args.status ?? 'posted',
              actual: data.status ?? null,
              severity: 'high',
            },
          ],
        },
      )
    },
  )

  /* ── void_journal_entry ──────────────────────────────────────────── */
  server(
    {
      name: 'void_journal_entry',
      title: 'Void journal entry',
      description: 'Void a posted journal entry; the app creates a reversing entry. A remark is required.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        entryId: z.union([z.string(), z.number()]),
        remark: z.string(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const entryId = requireId(args.entryId, 'entryId')
      const { data } = await api.post<Record<string, unknown>>(
        `/journal-entries/${entryId}/void`,
        { remark: requireString(args.remark, 'remark') },
        { tenantId, sessionLabel: sessionLabelOf(args) },
      )
      return ok('void_journal_entry', { entryId, result: data })
    },
  )

  /* ── list_journal_entries ────────────────────────────────────────── */
  server(
    {
      name: 'list_journal_entries',
      title: 'List journal entries',
      description: 'List journal entries for an organization filtered by status/date range (paginated).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.status) where.status = { equals: args.status }
      if (args.from || args.to) {
        where.date = {
          ...(args.from ? { greater_than_equal: args.from } : {}),
          ...(args.to ? { less_than_equal: args.to } : {}),
        }
      }
      const docs = await api.find<Record<string, unknown>>('journal-entries', where, {
        tenantId,
        limit: args.limit ?? 100,
        query: { sort: 'date' },
        sessionLabel: sessionLabelOf(args),
      })
      return ok('list_journal_entries', {
        journalEntries: docs.map((doc) => ({
          id: asId(doc.id),
          number: doc.number ?? null,
          date: doc.date ?? null,
          narration: doc.narration ?? null,
          status: doc.status ?? null,
          isOpenBalanceEntry: doc.isOpenBalanceEntry ?? false,
          referenceDocId: asId(doc.referenceDoc),
          debit: round2(((doc.lines as Array<Record<string, unknown>>) ?? []).reduce((s, l) => s + Number(l.debit ?? 0), 0)),
        })),
        count: docs.length,
      })
    },
  )

  /* ── create_fixed_asset ──────────────────────────────────────────── */
  server(
    {
      name: 'create_fixed_asset',
      title: 'Create fixed asset',
      description: 'Register a fixed asset (cost, salvage value, useful life) for depreciation runs.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        code: z.string().optional(),
        name: z.string(),
        category: z.string().optional(),
        purchaseDate: z.string(),
        purchaseCost: z.number(),
        salvageValue: z.number().optional(),
        usefulLifeYears: z.number().optional(),
        location: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.post<Record<string, unknown>>(
        '/fixed-assets',
        {
          tenant: asNumericId(tenantId),
          name: requireString(args.name, 'name'),
          purchaseDate: requireString(args.purchaseDate, 'purchaseDate'),
          purchaseCost: requireNumber(args.purchaseCost, 'purchaseCost'),
          ...(args.code ? { code: args.code } : {}),
          ...(args.category ? { category: args.category } : {}),
          ...(args.salvageValue !== undefined ? { salvageValue: args.salvageValue } : {}),
          ...(args.usefulLifeYears !== undefined ? { usefulLifeYears: args.usefulLifeYears } : {}),
          ...(args.location ? { location: args.location } : {}),
        },
        { tenantId, sessionLabel: sessionLabelOf(args) },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'fixed-asset', id, label: String(args.name), tenantId })
      return ok('create_fixed_asset', {
        id,
        code: data.code ?? null,
        name: data.name ?? args.name,
        purchaseCost: data.purchaseCost ?? args.purchaseCost,
        usefulLifeYears: data.usefulLifeYears ?? null,
        status: data.status ?? null,
      })
    },
  )

  /* ── run_depreciation ────────────────────────────────────────────── */
  server(
    {
      name: 'run_depreciation',
      title: 'Run depreciation',
      description:
        'Run the depreciation engine as of a date. dryRun=true previews without posting; the app creates the depreciation journal entries. Useful to validate fixed-asset calculations independently.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        asOf: z.string().optional(),
        dryRun: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.post<Record<string, unknown>>(
        '/fixed-assets/depreciation-run',
        { asOf: args.asOf, dryRun: args.dryRun ?? false },
        { tenantId, query: { tenant: tenantId }, sessionLabel: sessionLabelOf(args) },
      )
      return ok('run_depreciation', { tenantId, asOf: args.asOf ?? null, result: data })
    },
  )

  /* ── create_member ───────────────────────────────────────────────── */
  server(
    {
      name: 'create_member',
      title: 'Create member',
      description: 'Create a member record (membership organisations) for membership receipts and donations.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fullName: z.string(),
        email: z.string(),
        phoneNumber: z.string().optional(),
        status: z.enum(['active', 'inactive', 'suspended']).optional(),
        membershipTypeId: z.union([z.string(), z.number()]).optional(),
        joinedDate: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.post<Record<string, unknown>>(
        '/members',
        {
          tenant: asNumericId(tenantId),
          fullName: requireString(args.fullName, 'fullName'),
          email: requireString(args.email, 'email'),
          ...(args.phoneNumber ? { phoneNumber: args.phoneNumber } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.membershipTypeId !== undefined
            ? {
                // Payload relationship ids must be numeric on write; the
                // sync hook mirrors membershipType into membershipCategory.
                membershipType: asNumericId(requireId(args.membershipTypeId, 'membershipTypeId')),
              }
            : {}),
          ...(args.joinedDate ? { joinedDate: args.joinedDate } : {}),
        },
        { tenantId, sessionLabel: sessionLabelOf(args) },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'member', id, label: args.fullName, tenantId })
      return ok('create_member', {
        id,
        memberId: data.memberId ?? null,
        fullName: data.fullName ?? args.fullName,
        email: data.email ?? args.email,
        status: data.status ?? null,
      })
    },
  )

  /* ── list_parties / list_items helpers for test setup ────────────── */
  server(
    {
      name: 'list_parties',
      title: 'List parties',
      description: 'List customers/vendors for an organization.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        type: z.enum(PARTY_TYPES).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.type) where.type = { equals: args.type }
      const docs = await api.find<Record<string, unknown>>('parties', where, { tenantId, limit: args.limit ?? 100 })
      return ok('list_parties', {
        parties: docs.map((doc) => ({
          id: asId(doc.id),
          type: doc.type ?? null,
          name: doc.name ?? null,
          email: doc.email ?? null,
          openingBalance: doc.openingBalance ?? 0,
        })),
        count: docs.length,
      })
    },
  )

  server(
    {
      name: 'list_items',
      title: 'List items',
      description: 'List inventory/non-inventory items for an organization.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        itemType: z.enum(ITEM_TYPES).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.itemType) where.itemType = { equals: args.itemType }
      const docs = await api.find<Record<string, unknown>>('items', where, { tenantId, limit: args.limit ?? 100 })
      return ok('list_items', {
        items: docs.map((doc) => ({
          id: asId(doc.id),
          code: doc.code ?? null,
          name: doc.name ?? null,
          itemType: doc.itemType ?? null,
          salePrice: doc.salePrice ?? 0,
          purchasePrice: doc.purchasePrice ?? 0,
          openingStock: doc.openingStock ?? 0,
        })),
        count: docs.length,
      })
    },
  )

  void loadAccountGroups
}
