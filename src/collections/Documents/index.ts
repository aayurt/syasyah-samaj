import {
  isBillingUser,
  resolveScopedTenant,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import type { CollectionConfig, PayloadRequest } from 'payload'
import { ValidationError } from 'payload'
import { round2, toNum, validateJournalLines } from '@/utilities/journalValidation'
import { getBillingSettingsToggles, getFilteredDocTypeOptions } from '@/utilities/filterTransactionTypes'
import { getPayload } from 'payload'
import { decideDocumentNumber, type SeriesConfig } from './numberSeries'
import {
  formatDocumentNumber,
  resolveDocumentPrefix,
} from './formatDocumentNumber'
import { prefixFor, transactionEntry } from '@/lib/transactionCatalog'
import { currentAvco } from '@/utilities/stockValuation'
import { assignTenant } from '@/utilities/tenantScope'
import { resolveAccountingEntityId } from '@/utilities/accountingEntity'
import { resolveTransactionFiscalYear, resolveReportPeriod } from '@/utilities/fiscalPeriod'
import {
  assertAccountsBelongToTenant,
  assertCentralCompanyReceipt,
  CentralCompanyReceiptError,
} from '@/utilities/tenantIntegrity'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import {
  planDonationPosting,
  planMembershipPosting,
  settlementAccountFor,
  type DonationEffects,
  type PostingLine as PolicyPostingLine,
} from '@/utilities/donationPosting'
import {
  appendFundLedgerEvent,
  appendFundLedgerReversal,
} from '@/utilities/fundLedger'
import { paginate, parsePagination } from '@/utilities/pagination'
import {
  assertPermission,
  assertTransactionEnabled,
  requestTenantId,
} from '@/utilities/companyConfiguration'

import { DOC_TYPE_OPTIONS } from "../DocSequences/index"
const DOC_TYPES = [
  { label: 'Sales Quote', value: 'sales-quote' },
  { label: 'Sales Order', value: 'sales-order' },
  { label: 'Sales Invoice', value: 'sales-invoice' },
  { label: 'Purchase Order', value: 'purchase-order' },
  { label: 'Purchase Invoice', value: 'purchase-invoice' },
  { label: 'Payment Voucher', value: 'payment-voucher' },
  { label: 'Receipt Voucher', value: 'receipt-voucher' },
  { label: 'Credit Note', value: 'credit-note' },
  { label: 'Debit Note', value: 'debit-note' },
  { label: 'Petty Cash Voucher', value: 'petty-cash-voucher' },
  { label: 'Goods Received Note', value: 'grn' },
  { label: 'Delivery Challan', value: 'delivery-challan' },
  { label: 'Journal Voucher', value: 'journal-voucher' },
  { label: 'Contra Voucher', value: 'contra' },
  { label: 'Membership Receipt', value: 'membership-receipt' },
  { label: 'Donation Receipt', value: 'donation-receipt' },
]

// Prefixes come from the canonical catalog (@/lib/transactionCatalog) so the
// server, Settings → Number series and the SPA cannot drift apart again. A
// prefix set on a number series still wins at composition time.
const ITEM_LINE_TYPES = DOC_TYPES.map((t) => t.value).filter(
  (v) => v !== 'journal-voucher',
)

function isOrderType(t: string | null | undefined): boolean {
  return t === 'sales-order' || t === 'purchase-order' || t === 'sales-quote'
}

function vErr(message: string): ValidationError {
  return new ValidationError({
    collection: 'documents',
    errors: [{ message, path: 'lines' }],
  })
}

type DocLine = {
  description?: string | null
  qty?: number | string | null
  rate?: number | string | null
  amount?: number | string | null
  item?: string | null
}

function recomputeTotals(d: any, vatEnabled: boolean) {
  const lines: DocLine[] = d.lines || []
  if (lines.length === 0) {
    // When called from the local API (req.payload.create()), Payload 3.x
    // stores array data in a separate table and does not flatten it into
    // the data object before hooks. Skip if totals are pre-supplied.
    if (d.netTotal != null && d.grossTotal != null) return
    throw vErr('A document needs at least one line.')
  }
  let net = 0
  for (const line of lines) {
    const qty = toNum(line.qty)
    const rate = toNum(line.rate)
    const explicit =
      line.amount !== undefined && line.amount !== null && line.amount !== ''
    const amt = explicit ? toNum(line.amount) : qty * rate
    if (amt <= 0) {
      throw vErr('Every document line needs a positive amount.')
    }
    line.amount = round2(amt)
    net += amt
  }
  const lineSum = round2(net)

  // Non-profit-making organisations that are not VAT-registered do not charge
  // VAT on sales or purchases — skip all tax computation so gross == net and
  // no tax ledger legs post. The profile is resolved per organisation from the
  // document's tenant (see resolveVatEnabled).
  if (!vatEnabled) {
    d.taxLines = []
    d.taxRate = 0
    d.taxTotal = 0
    d.netTotal = lineSum
    d.grossTotal = lineSum
    return
  }

  const taxLines: any[] = d.taxLines || []
  if (taxLines.length === 0) {
    // Legacy single-rate path (additive VAT).
    const taxRate = Math.max(0, toNum(d.taxRate))
    const netTotal = lineSum
    const taxTotal = round2((netTotal * taxRate) / 100)
    d.netTotal = netTotal
    d.taxRate = taxRate
    d.taxTotal = taxTotal
    d.grossTotal = round2(netTotal + taxTotal)
    return
  }

  // Multiple tax system (VAT/GST/TDS). Semantics:
  //  - additive:    amount = base × rate, added on top of the net total.
  //  - inclusive:   the line value already contains the tax; strip it out.
  //  - withholding: amount = base × rate, deducted (TDS) from the payment.
  let inclusiveAmount = 0
  for (const tl of taxLines) {
    const rate = Math.max(0, toNum(tl.rate))
    if (tl.nature === 'inclusive') {
      const amount = lineSum - lineSum / (1 + rate / 100)
      tl.baseAmount = round2(lineSum / (1 + rate / 100))
      tl.amount = round2(amount)
      inclusiveAmount += amount
    }
  }
  const base = round2(lineSum - inclusiveAmount)
  let addInc = inclusiveAmount
  let withheld = 0
  for (const tl of taxLines) {
    const rate = Math.max(0, toNum(tl.rate))
    if (tl.nature === 'inclusive') continue
    tl.baseAmount = base
    tl.amount = round2((base * rate) / 100)
    if (tl.nature === 'withholding') withheld += tl.amount
    else addInc += tl.amount
  }
  const netTotal = base
  const taxTotal = round2(addInc - withheld)
  d.taxLines = taxLines
  d.netTotal = netTotal
  d.taxTotal = taxTotal
  d.grossTotal = round2(netTotal + addInc - withheld)
}

/**
 * Sums a document's tax lines into the aggregate used by the posting engine:
 *  - addInc:  additive + inclusive taxes that are added to (or embedded in)
 *             the gross, credited/debited to the tax ledger on the tax side.
 *  - withheld: withholding taxes (TDS) that are deducted from the payment.
 */
function taxAggregates(doc: any): { addInc: number; withheld: number } {
  let addInc = 0
  let withheld = 0
  for (const tl of doc.taxLines || []) {
    const amount = toNum(tl.amount)
    if (tl.nature === 'withholding') withheld += amount
    else addInc += amount
  }
  return { addInc: round2(addInc), withheld: round2(withheld) }
}

/**
 * Split the value of a voided portion into taxable (net), VAT, and gross
 * components consistent with the source document's own totals, so void-created
 * credit notes reverse the same VAT breakdown and the VAT registers reconcile.
 *
 * The incoming value follows the document's line convention: for documents
 * with inclusive tax lines the entered line value already contains tax, so
 * `value` is treated as gross and the net share is derived from the document's
 * net/gross ratio. Otherwise the value is net and the document's tax is scaled
 * by the voided fraction of the net total.
 */
function splitVoidValue(
  doc: any,
  value: number,
): { net: number; tax: number; gross: number } {
  const v = Math.max(0, toNum(value))
  const netTotal = toNum(doc.netTotal)
  const grossTotal = toNum(doc.grossTotal)
  const taxTotal = toNum(doc.taxTotal)
  const hasInclusive = (doc.taxLines || []).some(
    (tl: any) => tl.nature === 'inclusive',
  )
  if (hasInclusive && grossTotal > 0) {
    // Value is gross (tax already included). Derive the net share.
    const net = round2(v * (netTotal / grossTotal))
    return { net, tax: round2(v - net), gross: round2(v) }
  }
  if (netTotal > 0) {
    // Value is net; scale the document's tax by the voided fraction.
    const net = round2(v)
    const tax = round2(taxTotal * (v / netTotal))
    return { net, tax, gross: round2(net + tax) }
  }
  return { net: round2(v), tax: 0, gross: round2(v) }
}

/**
 * Copy/sanitize a document's tax lines, scaling each amount by the given
 * fraction (metadata only — the credit-note posting leg uses gross, so these
 * never touch the ledger). Rows are rebuilt without sub-document ids so they
 * can be persisted on a newly created credit note.
 */
function scaleTaxLines(doc: any, scale: number): any[] | undefined {
  const tls = doc.taxLines || []
  if (tls.length === 0) return undefined
  return tls.map((tl: any) => ({
    taxType: tl.taxType ?? null,
    nature: tl.nature,
    rate: toNum(tl.rate),
    baseAmount:
      tl.baseAmount != null ? round2(toNum(tl.baseAmount) * scale) : undefined,
    amount: tl.amount != null ? round2(toNum(tl.amount) * scale) : undefined,
  }))
}

async function getSettings(payload: PayloadRequest['payload']) {
  try {
    return (await payload.findGlobal({
      slug: 'billing-settings',
      depth: 0,
    })) as any
  } catch {
    return {}
  }
}

/** Tenant relationship values arrive as an id or a populated doc. */
function relationshipId(value: any): any {
  if (value == null) return null
  if (typeof value === 'object') return value.id ?? null
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) {
    return Number(value)
  }
  return value
}

/**
 * Whether VAT applies to a document's tenant.
 *
 * The non-profit / VAT profile lives on the parent company itself
 * (Tenants.isNonProfit / vatEnabled), not in the global billing settings, so it
 * is resolved per organisation: a branch inherits its parent's profile.
 * Documents with no tenant fall back to the legacy global flags.
 */
async function resolveVatEnabled(
  payload: PayloadRequest['payload'],
  tenantRef: any,
): Promise<boolean> {
  try {
    const tenantId = relationshipId(tenantRef)
    if (tenantId != null) {
      let tenant = (await payload.findByID({
        collection: 'tenants',
        id: tenantId,
        depth: 0,
        overrideAccess: true,
      })) as any
      const parentId = relationshipId(tenant?.parent)
      if (parentId != null) {
        tenant =
          ((await payload.findByID({
            collection: 'tenants',
            id: parentId,
            depth: 0,
            overrideAccess: true,
          })) as any) ?? tenant
      }
      if (tenant) {
        // Profit-making orgs always charge VAT; non-profits only when registered.
        return !(tenant.isNonProfit === true && tenant.vatEnabled === false)
      }
    }
  } catch {
    // Fall through to the legacy global settings.
  }
  const settings = await getSettings(payload)
  return !(settings?.isProfitMaking === false || settings?.taxTypeEnabled === false)
}

/**
 * Resolve the active fiscal year from billing settings. Prefers the
 * activeFiscalYear relationship; falls back to the legacy fiscalYearStart /
 * freezeDate fields for backward compatibility.
 *
 * Returns { startDate?, endDate?, status?, label? } or null when unset.
 */
async function resolveFiscalYear(
  payload: PayloadRequest['payload'],
  settings: any,
): Promise<{ startDate?: string; endDate?: string; status?: string; label?: string } | null> {
  const ref = settings?.activeFiscalYear
  if (ref != null) {
    const id = ref && typeof ref === 'object' ? (ref as { id: unknown }).id : ref
    try {
      const fy = (await payload.findByID({
        collection: 'fiscal-years',
        id: Number(id),
        depth: 0,
      })) as any
      if (fy) {
        return {
          startDate: fy.startDate || undefined,
          endDate: fy.endDate || undefined,
          status: fy.status || 'active',
          label: fy.label || undefined,
        }
      }
    } catch {
      // fall through to legacy fields
    }
  }
  if (settings?.fiscalYearStart) {
    return {
      startDate: settings.fiscalYearStart,
      endDate: settings.freezeDate || undefined,
      status: 'active',
    }
  }
  return null
}

/**
 * Find the fiscal year that contains `dateValue` (scoped to the tenant if
 * provided). Used to enforce closed-period editability (a document dated
 * inside a closed fiscal year cannot be created or edited) and to resolve
 * the fiscal-year segment of voucher numbers.
 */
async function findFiscalYearForDate(
  payload: PayloadRequest['payload'],
  dateValue: string | Date,
  tenant?: number | string | { id: number | string } | null,
): Promise<{ id?: number; startDate?: string; endDate?: string; status?: string; label?: string } | null> {
  const d = new Date(dateValue)
  if (isNaN(d.getTime())) return null
  // Fiscal years are owned by the parent accounting entity.
  const rawTenantId =
    tenant && typeof tenant === 'object' ? (tenant as { id: unknown }).id : tenant || undefined
  const tenantId = await resolveAccountingEntityId(payload, rawTenantId)
  try {
    const where: any = {
      startDate: { less_than_equal: d.toISOString() },
      endDate: { greater_than_equal: d.toISOString() },
    }
    if (tenantId) where.tenant = { equals: tenantId }
    const res = await payload.find({
      collection: 'fiscal-years',
      where,
      limit: 1,
      depth: 0,
    })
    const fy = res.docs?.[0] as any
    if (fy) {
      return {
        id: Number(fy.id),
        startDate: fy.startDate || undefined,
        endDate: fy.endDate || undefined,
        status: fy.status || 'active',
        label: fy.label || undefined,
      }
    }
  } catch {
    // no fiscal years configured — not enforced
  }
  return null
}

/**
 * Normalize a fiscal-year label for embedding in a voucher number
 * (e.g. "2083-84" stays "2083-84"; "FY 2083 / 84" → "FY-2083-84").
 */
function cleanFyLabel(label?: string | null): string {
  if (!label) return ''
  return label
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
}

function resolveAccount(
  settings: any,
  key: string,
  docType: string,
  label: string,
): number {
  const id = settings?.[key]
  if (!id) {
    throw new Error(
      `Posting a "${docType}" requires a "${label}" account. Set it in Billing Settings → Default accounts.`,
    )
  }
  return Number(id)
}

/**
 * Resolve the AR/AP control account for a document: the party's own
 * receivable/payable account when set, otherwise the global default from
 * Billing Settings. doc.party may be an id or a populated object.
 */
async function resolveControlAccount(
  payload: PayloadRequest['payload'],
  doc: any,
  side: 'receivableAccount' | 'payableAccount',
  docType: string,
  label: string,
): Promise<number> {
  const partyId = doc?.party ? accId(doc.party) : null
  if (partyId) {
    const party = (await payload.findByID({
      collection: 'parties',
      id: String(partyId),
      depth: 0,
    })) as any
    const override = party?.[side]
    if (override) return accId(override)
  }
  return resolveAccount(await getSettings(payload), side, docType, label)
}

function accId(v: unknown): number {
  if (v && typeof v === 'object') return Number((v as { id: unknown }).id)
  return Number(v)
}

function pickCashOrBank(doc: any, settings: any, docType: string): number {
  // Explicit per-document settlement account wins (donation/membership module).
  if (doc.settlementAccount) {
    const id = accId(doc.settlementAccount)
    if (id) return id
  }
  if (doc.paymentMethod === 'cash') {
    return resolveAccount(settings, 'cashAccount', docType, 'Cash')
  }
  if (doc.bankAccount) {
    return Number(doc.bankAccount)
  }
  return resolveAccount(settings, 'bankAccount', docType, 'Bank')
}

type PostingLine = {
  account: number
  debit?: number
  credit?: number
  memo?: string
}

type StockPlan = {
  movements: {
    itemId: number
    qty: number
    unitCost: number
    isIn: boolean
  }[]
  totalCogs: number
}

/**
 * Computes the stock side-effects for inventory docTypes. For GRN, lines with
 * an item receive stock at the line's purchase rate. For sales invoices and
 * delivery challans, item lines issue stock at the current weighted-average
 * cost, accumulating the COGS amount for the journal posting. Lines without an
 * item (services) have no stock effect.
 */
async function computeStockPlan(
  payload: PayloadRequest['payload'],
  doc: any,
): Promise<StockPlan> {
  const type = doc.docType
  const refType = (doc as any).referenceToDocType || ''
  const isStockIn = type === 'grn' || type === 'purchase-invoice'
  const isStockOut = type === 'delivery-challan' || type === 'sales-invoice'
  // Credit notes return goods at the ORIGINAL movement cost when they
  // reference the source voucher — sales-side returns restock the shelf,
  // purchase-side returns (vs. a purchase-invoice/GRN) send the goods back
  // to the supplier. Manual credit notes with item lines default to a
  // sales-side return.
  const isReturn = type === 'credit-note'
  const returnIsPurchase =
    isReturn && ['purchase-invoice', 'grn'].includes(refType)
  if (
    !isStockIn &&
    !isStockOut &&
    !isReturn
  ) {
    return { movements: [], totalCogs: 0 }
  }
  // A credit note against an order never moved stock — nothing to reverse.
  if (isReturn && refType === 'purchase-order') {
    return { movements: [], totalCogs: 0 }
  }
  const movements: StockPlan['movements'] = []
  let totalCogs = 0

  // Original movement costs for return restocks, fetched once for all lines.
  let refMoves: any[] = []
  if (isReturn && doc.referenceTo) {
    const res = await payload.find({
      collection: 'stock-movements',
      where: { doc: { equals: accId(doc.referenceTo) } },
      limit: 1000,
      depth: 0,
    })
    refMoves = res.docs
  }

  for (const line of doc.lines || []) {
    const itemId = line.item ? accId(line.item) : null
    if (!itemId) continue
    const qty = toNum(line.qty)
    if (qty <= 0) {
      throw new Error('Inventory lines need a positive quantity.')
    }
    const item = (await payload.findByID({
      collection: 'items',
      id: itemId,
      depth: 0,
    })) as any
    if (!item) {
      throw new Error('Linked inventory item not found.')
    }
    if (isStockIn) {
      const rate = toNum(line.rate) || (qty > 0 ? toNum(line.amount) / qty : 0)
      if (rate <= 0) {
        throw new Error('Stock-in lines (GRN / purchase invoice) need a purchase rate (or amount).')
      }
      movements.push({ itemId, qty, unitCost: round2(rate), isIn: true })
      continue
    }

    // Sales issues (and purchase returns) value at the weighted-average cost.
    const { onHand, avgCost } = await currentAvco(payload, item)

    if (isReturn) {
      // Reuse the referenced voucher's original movement cost so returns
      // restock at the exact cost the goods left (or arrived) at; fall back
      // to the current average for manual returns without a reference.
      const refMove = refMoves.find(
        (m: any) =>
          accId(m.item) === itemId &&
          (returnIsPurchase
            ? toNum(m.qtyIn) > 0
            : toNum(m.qtyOut) > 0),
      )
      const unitCost =
        refMove && toNum(refMove.unitCost) > 0
          ? toNum(refMove.unitCost)
          : avgCost
      if (returnIsPurchase) {
        if (qty > onHand + 0.0001) {
          throw new Error(
            `Insufficient stock to return "${item.name}": ${qty} requested, ${round2(onHand)} on hand.`,
          )
        }
        movements.push({ itemId, qty, unitCost: round2(unitCost), isIn: false })
      } else {
        movements.push({ itemId, qty, unitCost: round2(unitCost), isIn: true })
      }
      totalCogs += qty * unitCost
      continue
    }

    if (qty > onHand + 0.0001) {
      throw new Error(
        `Insufficient stock for "${item.name}": ${qty} requested, ${round2(onHand)} on hand.`,
      )
    }
    movements.push({ itemId, qty, unitCost: round2(avgCost), isIn: false })
    totalCogs += qty * avgCost
  }
  return { movements, totalCogs: round2(totalCogs) }
}

/**
 * Builds the journal lines for a document according to its docType's
 * posting rule (from the bookkeeping taxonomy). Always balanced. For
 * inventory docTypes the COGS / Inventory legs use the weighted-average cost
 * from the stock plan (not the line's selling price).
 */
async function buildPostingLines(
  payload: PayloadRequest['payload'],
  doc: any,
  settings: any,
  stockPlan: StockPlan = { movements: [], totalCogs: 0 },
  taxById: Map<number, any> = new Map(),
): Promise<PostingLine[]> {
  // AR/AP legs post to the party's own control account when it has one,
  // else the global defaults.
  //
  // These are resolved lazily: only the document types that actually post an
  // AR or AP leg demand the account. Resolving them unconditionally made a
  // contra voucher (cash <-> bank transfer) and a plain journal voucher
  // impossible to post unless the organisation had configured AR and AP
  // defaults — even though neither uses them.
  let arAccountPromise: Promise<number> | undefined
  let apAccountPromise: Promise<number> | undefined
  const arAccount = (): Promise<number> => {
    arAccountPromise ??= resolveControlAccount(
      payload,
      doc,
      'receivableAccount',
      doc.docType,
      'Accounts Receivable',
    )
    return arAccountPromise
  }
  const apAccount = (): Promise<number> => {
    apAccountPromise ??= resolveControlAccount(
      payload,
      doc,
      'payableAccount',
      doc.docType,
      'Accounts Payable',
    )
    return apAccountPromise
  }
  const type = doc.docType
  const net = toNum(doc.netTotal)
  const tax = toNum(doc.taxTotal)
  const gross = toNum(doc.grossTotal)
  const taxLines: any[] = doc.taxLines || []
  const { addInc, withheld } = taxAggregates(doc)
  const lines: PostingLine[] = []

  // Resolve the ledger account for a tax line on the sales or purchase side.
  const taxAccountFor = (
    tl: any,
    side: 'sales' | 'purchase',
    lineIndex?: number,
  ): number => {
    const typeId = tl.taxType ? accId(tl.taxType) : null
    const taxType = typeId ? taxById.get(Number(typeId)) : null
    if (!taxType) {
      const where = lineIndex === undefined ? '' : ` (tax line ${lineIndex + 1})`
      throw new Error(
        `Tax "${tl.nature}"${where} on this voucher references an unknown tax type` +
          ' — save the voucher again so its tax type relationship is persisted.',
      )
    }
    const account = side === 'sales' ? taxType.salesAccount : taxType.purchaseAccount
    if (!account) {
      throw new Error(
        `Tax type "${taxType.name || taxType.code}" has no ${
          side === 'sales' ? 'sales' : 'purchase'
        } account configured. Configure it in Tax Types before posting.`,
      )
    }
    return Number(accId(account))
  }

  switch (type) {
    case 'sales-invoice':
      // AR (gross) ← Revenue (net) + Output Tax; with item lines also
      // COGS (AVCO) → Inventory (AVCO), keeping the entry balanced.
      lines.push({
        account: await arAccount(),
        debit: gross,
      })
      lines.push({
        account: resolveAccount(settings, 'revenueAccount', type, 'Sales Revenue'),
        credit: net,
      })
      if (taxLines.length > 0) {
        for (const [taxIndex, tl] of taxLines.entries()) {
          const amount = toNum(tl.amount)
          if (amount <= 0) continue
          if (tl.nature === 'withholding') {
            // TDS withheld from a customer's payment: Dr. TDS receivable.
            lines.push({
              account: taxAccountFor(tl, 'sales', taxIndex),
              debit: amount,
              memo: `TDS ${tl.nature}`,
            })
          } else {
            lines.push({
              account: taxAccountFor(tl, 'sales', taxIndex),
              credit: amount,
              memo: `Tax ${tl.nature}`,
            })
          }
        }
      } else if (tax > 0) {
        lines.push({
          account: resolveAccount(settings, 'taxAccount', type, 'Output Tax'),
          credit: tax,
        })
      }
      if (stockPlan.totalCogs > 0) {
        lines.push({
          account: resolveAccount(settings, 'cogsAccount', type, 'COGS'),
          debit: stockPlan.totalCogs,
        })
        lines.push({
          account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
          credit: stockPlan.totalCogs,
        })
      }
      break
    case 'purchase-invoice':
      // Goods lines capitalize into Inventory at their line cost; service
      // lines stay on Purchases/Expense. Input tax and TDS legs unchanged;
      // the full gross stays on Accounts Payable.
      {
        const goodsVal = round2(
          stockPlan.movements
            .filter((m) => m.isIn)
            .reduce((t, m) => t + m.qty * m.unitCost, 0),
        )
        const serviceVal = round2(Math.max(net - goodsVal, 0))
        if (goodsVal > 0) {
          lines.push({
            account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
            debit: goodsVal,
            memo: 'Inventory (goods)',
          })
        }
        if (serviceVal > 0) {
          lines.push({
            account: resolveAccount(settings, 'expenseAccount', type, 'Purchases / Expense'),
            debit: serviceVal,
          })
        }
      }
      if (taxLines.length > 0) {
        for (const [taxIndex, tl] of taxLines.entries()) {
          const amount = toNum(tl.amount)
          if (amount <= 0) continue
          if (tl.nature === 'withholding') {
            lines.push({
              account: taxAccountFor(tl, 'purchase', taxIndex),
              credit: amount,
              memo: `TDS ${tl.nature}`,
            })
          } else {
            lines.push({
              account: taxAccountFor(tl, 'purchase', taxIndex),
              debit: amount,
              memo: `Tax ${tl.nature}`,
            })
          }
        }
      } else if (tax > 0) {
        lines.push({
          account: resolveAccount(settings, 'taxAccount', type, 'Input Tax'),
          debit: tax,
        })
      }
      lines.push({
        account: await apAccount(),
        credit: gross,
      })
      break
    case 'payment-voucher': {
      // Lines that carry an explicit account post to that expense/CoA ledger.
      // Lines without an account settle the party's payable (AP). Without any
      // ledger line the whole voucher posts to AP, as before (BUG-02).
      const cashLines = (doc.lines || []).filter((l: any) => toNum(l.amount) > 0)
      const ledgerLines = cashLines.filter((l: any) => l.account)
      let apTotal = net
      if (ledgerLines.length > 0) {
        let ledgerTotal = 0
        for (const l of ledgerLines) {
          const amt = toNum(l.amount)
          ledgerTotal += amt
          lines.push({
            account: accId(l.account),
            debit: amt,
            memo: l.description || undefined,
          })
        }
        apTotal = round2(Math.max(net - ledgerTotal, 0))
      }
      if (apTotal > 0) {
        lines.push({ account: await apAccount(), debit: apTotal })
      }
      // Additive input tax on the purchase side is debited to its tax ledger.
      for (const [taxIndex, tl] of taxLines.entries()) {
        if (tl.nature === 'withholding') continue
        const amount = toNum(tl.amount)
        if (amount > 0) {
          lines.push({
            account: taxAccountFor(tl, 'purchase', taxIndex),
            debit: amount,
            memo: `Tax ${tl.nature}`,
          })
        }
      }
      if (withheld > 0) {
        const tds = (doc.taxLines || []).find(
          (tl: any) => tl.nature === 'withholding' && toNum(tl.amount) > 0,
        )
        if (tds) {
          lines.push({
            account: taxAccountFor(tds, 'purchase'),
            credit: withheld,
            memo: 'TDS payable',
          })
        }
      }
      // Cash paid = gross total (net + additive tax - TDS withheld).
      lines.push({
        account: pickCashOrBank(doc, settings, type),
        credit: gross,
      })
      break
    }
    case 'receipt-voucher': {
      // Lines that carry an explicit account credit that ledger (income/CoA).
      // Lines without an account settle the party's receivable (AR). Without
      // any ledger line the whole voucher credits AR, as before (BUG-02).
      const cashLines = (doc.lines || []).filter((l: any) => toNum(l.amount) > 0)
      const ledgerLines = cashLines.filter((l: any) => l.account)
      let arTotal = net
      if (ledgerLines.length > 0) {
        let ledgerTotal = 0
        for (const l of ledgerLines) {
          const amt = toNum(l.amount)
          ledgerTotal += amt
          lines.push({
            account: accId(l.account),
            credit: amt,
            memo: l.description || undefined,
          })
        }
        arTotal = round2(Math.max(net - ledgerTotal, 0))
      }
      if (arTotal > 0) {
        lines.push({ account: await arAccount(), credit: arTotal })
      }
      // Additive output tax on the sales side is credited to its tax ledger.
      for (const [taxIndex, tl] of taxLines.entries()) {
        if (tl.nature === 'withholding') continue
        const amount = toNum(tl.amount)
        if (amount > 0) {
          lines.push({
            account: taxAccountFor(tl, 'sales', taxIndex),
            credit: amount,
            memo: `Tax ${tl.nature}`,
          })
        }
      }
      if (withheld > 0) {
        const tds = (doc.taxLines || []).find(
          (tl: any) => tl.nature === 'withholding' && toNum(tl.amount) > 0,
        )
        if (tds) {
          lines.push({
            account: taxAccountFor(tds, 'sales'),
            debit: withheld,
            memo: 'TDS receivable',
          })
        }
      }
      // Cash received = gross total (net + additive tax - TDS withheld).
      lines.push({
        account: pickCashOrBank(doc, settings, type),
        debit: gross,
      })
      break
    }
    case 'membership-receipt': {
      // Cash / Bank ← Membership fees, honouring the deferral policy from
      // Billing Settings → Membership policy.
      const plan = planMembershipPosting(doc, settings)
      lines.push(...(plan.lines as PostingLine[]))
      break
    }
    case 'donation-receipt': {
      // Cash / Bank (or asset/inventory/expense) ← donation income, deferred
      // liability or refundable advance, per the configured donation policy.
      const plan = planDonationPosting(doc, settings)
      lines.push(...(plan.lines as PostingLine[]))
      break
    }
    case 'credit-note':
      // Reduces the amount owed. Direction depends on original doc type:
      //   Sales-side: Dr. Sales Returns, Cr. AR, and returned goods restock
      //               inventory at the original cost (Dr. Inventory, Cr. COGS)
      //   Purchase-side: Dr. AP, Cr. Purchase Returns, and returned goods
      //               leave inventory at the original cost (Cr. Inventory)
      {
        const origType = (doc as any).referenceToDocType || ''
        const isPurchase = ['purchase-invoice', 'purchase-order', 'grn'].includes(origType)
        // Value of the returned goods at cost, from the stock plan.
        const returnedCost = round2(stockPlan.totalCogs || 0)
        if (isPurchase) {
          lines.push({
            account: await apAccount(),
            debit: gross,
          })
          // Goods returned to the supplier reverse Inventory at cost; the
          // remainder reverses Purchases.
          const purchasesVal = round2(Math.max(gross - returnedCost, 0))
          if (purchasesVal > 0) {
            lines.push({
              // Purchase returns reduce the purchase expense (credit an
              // expense account), never an income-typed returns account.
              account: resolveAccount(settings, 'cogsAccount', type, 'Purchase Returns'),
              credit: purchasesVal,
            })
          }
          if (returnedCost > 0) {
            lines.push({
              account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
              credit: returnedCost,
              memo: 'Return goods to supplier',
            })
          }
        } else {
          // Default: sales-side credit note
          lines.push({
            account: resolveAccount(settings, 'returnsAccount', type, 'Sales Returns'),
            debit: gross,
          })
          lines.push({
            account: await arAccount(),
            credit: gross,
          })
          if (returnedCost > 0) {
            lines.push({
              account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
              debit: returnedCost,
              memo: 'Restock returned goods',
            })
            lines.push({
              account: resolveAccount(settings, 'cogsAccount', type, 'Cost of Goods Sold'),
              credit: returnedCost,
              memo: 'Reverse COGS',
            })
          }
        }
      }
      break
    case 'debit-note':
      // A debit note from a supplier INCREASES what we owe.
      // Dr. Expense (we incur more cost)  Cr. AP (we owe more).
      lines.push({
        account: resolveAccount(settings, 'expenseAccount', type, 'Purchases / Expense'),
        debit: gross,
      })
      lines.push({
        account: await apAccount(),
        credit: gross,
      })
      break
    case 'petty-cash-voucher':
      // Expense ← Petty Cash
      lines.push({
        account: resolveAccount(settings, 'expenseAccount', type, 'Expense'),
        debit: gross,
      })
      lines.push({
        account: resolveAccount(settings, 'pettyCashAccount', type, 'Petty Cash'),
        credit: gross,
      })
      break
    case 'grn':
      // Inventory ← Accrued Payables
      lines.push({
        account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
        debit: gross,
      })
      lines.push({
        account: resolveAccount(settings, 'accruedPayableAccount', type, 'Accrued Payables'),
        credit: gross,
      })
      break
    case 'delivery-challan':
      // COGS ← Inventory at weighted-average cost when item lines are
      // present; otherwise fall back to the document total.
      const cogs = stockPlan.totalCogs > 0 ? stockPlan.totalCogs : gross
      lines.push({
        account: resolveAccount(settings, 'cogsAccount', type, 'COGS'),
        debit: cogs,
      })
      lines.push({
        account: resolveAccount(settings, 'inventoryAccount', type, 'Inventory'),
        credit: cogs,
      })
      break
    case 'journal-voucher':
      // Free-form balanced entry.
      for (const l of doc.journalLines || []) {
        lines.push({
          account: accId(l.account),
          debit: toNum(l.debit),
          credit: toNum(l.credit),
          memo: l.memo || undefined,
        })
      }
      break
    case 'contra':
      // Transfer between two cash/bank accounts (cash ↔ bank, bank ↔ bank).
      // The "from" account is credited and the "to" account debited.
      {
        const fromId = doc.fromAccount
          ? accId(doc.fromAccount)
          : resolveAccount(settings, 'bankAccount', type, 'Bank')
        const toId = doc.toAccount
          ? accId(doc.toAccount)
          : resolveAccount(settings, 'cashAccount', type, 'Cash')
        if (!fromId || !toId) {
          throw new Error('Contra vouchers need both a source and target account.')
        }
        lines.push({ account: toId, debit: gross })
        lines.push({ account: fromId, credit: gross })
      }
      break
    default:
      throw new Error(`Unsupported document type: ${type}`)
  }
  return lines
}

/**
 * Validates a contra voucher: both accounts must be cash/bank (class) and
 * distinct, with a positive transfer amount. Fetches the linked accounts so
 * the posting engine never resolves to a non-cash account.
 */
async function validateContra(
  payload: PayloadRequest['payload'],
  d: any,
): Promise<void> {
  const fromId = d.fromAccount ? Number(accId(d.fromAccount)) : NaN
  const toId = d.toAccount ? Number(accId(d.toAccount)) : NaN
  if (!fromId || !toId) {
    throw vErr('Contra vouchers need both a source (from) and target (to) account.')
  }
  if (fromId === toId) {
    throw vErr('The source and target accounts of a contra voucher must be different.')
  }
  const amount = toNum(d.grossTotal ?? d.netTotal)
  if (amount <= 0) {
    throw vErr('A contra voucher needs a positive transfer amount.')
  }
  const [from, to] = await Promise.all([
    payload.findByID({ collection: 'gl-accounts', id: fromId, depth: 0 }).catch(() => null),
    payload.findByID({ collection: 'gl-accounts', id: toId, depth: 0 }).catch(() => null),
  ])
  for (const [label, acct] of [
    ['source', from],
    ['target', to],
  ] as const) {
    const a = acct as any
    if (!a) throw vErr(`Contra ${label} account not found.`)
    if (!['cash', 'bank'].includes(a.class)) {
      throw vErr(
        `Contra ${label} account "${a.name}" is not a cash or bank account.`,
      )
    }
  }
  d.netTotal = amount
  d.grossTotal = amount
  d.taxTotal = 0
  d.taxRate = 0
}

function fiscalYearOf(dateValue: string | Date, fiscalYearStart?: string): number {
  const d = new Date(dateValue)
  if (fiscalYearStart) {
    const fys = new Date(fiscalYearStart)
    const startThisYear = new Date(d.getFullYear(), fys.getMonth(), fys.getDate())
    return d >= startThisYear ? d.getFullYear() : d.getFullYear() - 1
  }
  return d.getFullYear()
}

/**
 * Read the number series that governs numbering for a doc type + fiscal year +
 * tenant. Returns null when no series row exists (the legacy built-in
 * numbering applies: enabled, incremental, starting at 1).
 *
 * The lookup matches the row `nextNumber()` writes to, so a series edited in
 * Settings → Number series is the same series the posting endpoint consults.
 */
async function loadSeriesConfig(
  payload: PayloadRequest['payload'],
  docType: string,
  fyInfo?: { id?: number } | null,
  tenant?: number | string | { id: number | string } | null,
): Promise<SeriesConfig | null> {
  const pool = (payload.db as any).pool
  if (!pool) return null
  const toDbId = (value: unknown): number | null => {
    const id =
      value && typeof value === 'object' ? (value as { id?: unknown }).id : value
    return id != null && !Number.isNaN(Number(id)) ? Number(id) : null
  }
  const tenantDbId = toDbId(tenant)
  const fyDbId = toDbId(fyInfo?.id)
  try {
    // Prefer the branch's own row, then a company-wide (tenant-less) row, and
    // inside each prefer the row for this fiscal year over the FY-less one —
    // the same precedence the voucher form uses (pickGoverningSeries).
    const { rows } = await pool.query(
      `SELECT status, incremental, start_number, prefix, format
         FROM doc_sequences
        WHERE doc_type = $1
          AND (tenant_id IS NOT DISTINCT FROM $2 OR tenant_id IS NULL)
          AND (fiscal_year_id IS NOT DISTINCT FROM $3 OR fiscal_year_id IS NULL)
        ORDER BY tenant_id NULLS LAST, fiscal_year_id NULLS LAST
        LIMIT 1`,
      [docType, tenantDbId, fyDbId],
    )
    const row = rows?.[0]
    if (!row) return null
    return {
      status: row.status === 'disabled' ? 'disabled' : 'enabled',
      incremental: row.incremental !== false,
      startNumber: Math.max(1, Number(row.start_number ?? 1)),
      // Settings → Number series owns the prefix and template; both are
      // optional and fall back to the canonical transaction code / default
      // format when blank.
      prefix: row.prefix ?? null,
      format: row.format ?? null,
    }
  } catch {
    // A missing column (un-migrated DB) must not break posting.
    return null
  }
}

/**
 * Atomically increments the per-type/per-fiscal-year/per-tenant sequence and
 * returns the formatted voucher number (e.g. SI-2083-84-0003).
 *
 * The fiscal-year segment is the BS label of the year containing the voucher
 * date; sequences restart at 0001 each fiscal year, scoped to the illaka as
 * well as the doc type (per-tenant numbering). When no fiscal-year record
 * matches, the legacy AD-year numbering (SI-2026-0003) is used unchanged.
 *
 * To keep numbering gapless inside the fiscal year that is live when the
 * label format ships, a brand-new per-fiscal-year key is seeded from the
 * legacy AD-year key for the same doc type + tenant instead of starting at 1.
 */
async function nextNumber(
  payload: PayloadRequest['payload'],
  docType: string,
  dateValue: string | Date,
  fyInfo?: { id?: number; label?: string; startDate?: string } | null,
  tenant?: number | string | { id: number | string } | null,
  seriesConfig?: SeriesConfig | null,
): Promise<string> {
  const tenantId =
    tenant && typeof tenant === 'object' ? tenant.id : tenant || 'org'
  const tenantDbId =
    tenant && typeof tenant === 'object'
      ? (tenant.id != null && !Number.isNaN(Number(tenant.id)) ? Number(tenant.id) : null)
      : (tenant != null && !Number.isNaN(Number(tenant)) ? Number(tenant) : null)
  const fyDbId =
    fyInfo?.id != null && !Number.isNaN(Number(fyInfo.id)) ? Number(fyInfo.id) : null
  const fyAdYear = fiscalYearOf(dateValue, fyInfo?.startDate)
  // `<PREFIX>-<BS_FISCAL_YEAR>-<SERIAL>`: the series' own prefix wins, then the
  // canonical transaction code; the template is the series' (or the default).
  const prefix = resolveDocumentPrefix(seriesConfig?.prefix, docType)
  const label = cleanFyLabel(fyInfo?.label) || String(fyAdYear)
  const seqName = DOC_TYPES.find((o) => o.value === docType)?.label || docType
  const startNumber = Math.max(1, seriesConfig?.startNumber ?? 1)
  const key =
    fyInfo?.id != null
      ? `${docType}:${fyInfo.id}:${tenantId}`
      : `${docType}:${fyAdYear}:${tenantId}`
  const pool = (payload.db as any).pool
  let result: { rows: Array<{ last_number: string }> }
  if (fyInfo?.id != null) {
    // New per-fiscal-year key: seed from the legacy AD-year sequence when it
    // exists (atomic, race-safe via the single UPSERT).
    const legacyKey = `${docType}:${fyAdYear}:${tenantId}`
    result = await pool.query(
      `INSERT INTO doc_sequences (key, name, doc_type, last_number, fiscal_year_id, tenant_id, created_at, updated_at)
       SELECT $1, $3, $4,
              GREATEST(COALESCE((SELECT last_number FROM doc_sequences WHERE key = $2), 0) + 1, $7),
              $5, $6, now(), now()
       ON CONFLICT (key)
       DO UPDATE SET last_number = GREATEST(doc_sequences.last_number + 1, COALESCE(doc_sequences.start_number, 1)),
                     fiscal_year_id = COALESCE(doc_sequences.fiscal_year_id, EXCLUDED.fiscal_year_id),
                     tenant_id = COALESCE(doc_sequences.tenant_id, EXCLUDED.tenant_id),
                     updated_at = now()
       RETURNING last_number`,
      [key, legacyKey, seqName, docType, fyDbId, tenantDbId, startNumber],
    )
  } else {
    result = await pool.query(
      `INSERT INTO doc_sequences (key, name, doc_type, last_number, fiscal_year_id, tenant_id, created_at, updated_at)
       VALUES ($1, $2, $3, GREATEST($4, 1), $5, $6, now(), now())
       ON CONFLICT (key)
       DO UPDATE SET last_number = GREATEST(doc_sequences.last_number + 1, COALESCE(doc_sequences.start_number, 1)),
                     fiscal_year_id = COALESCE(doc_sequences.fiscal_year_id, EXCLUDED.fiscal_year_id),
                     tenant_id = COALESCE(doc_sequences.tenant_id, EXCLUDED.tenant_id),
                     updated_at = now()
       RETURNING last_number`,
      [key, seqName, docType, startNumber, fyDbId, tenantDbId],
    )
  }
  const seq = Number(result.rows[0]?.last_number ?? 0)
  return formatDocumentNumber({
    prefix,
    fyLabel: label,
    number: seq,
    format: seriesConfig?.format,
  })
}

function isBillingReq(req: PayloadRequest): boolean {
  return Boolean(req.user && isBillingUser(req.user))
}

/**
 * Post a draft document: builds the journal entry per the docType posting
 * rule, assigns the voucher number, writes stock movements, and marks the
 * document posted. Shared by the `/post` endpoint and the members pay-fee
 * auto-post path. Throws on failure (caller maps to an HTTP response); the
 * transaction is committed here and rolled back on error.
 */
export async function createPostingArtifacts(
  payload: PayloadRequest['payload'],
  doc: any,
  opts?: { transactionID?: number | string },
): Promise<{
  entry: any
  lines: PostingLine[]
  stockPlan: StockPlan
  policyNotes: string[]
  memorandum: boolean
}> {
  const settings = await getSettings(payload)
  // Inventory side-effects (movements + COGS) are computed up front so
  // a stock shortfall aborts the whole posting before any write.
  const stockPlan = await computeStockPlan(payload, doc)
  // Resolve the tax types referenced by the document's tax lines so the
  // posting engine can use each tax's own sales/purchase ledger account.
  const taxById = new Map<number, any>()
  const taxTypeIds = Array.from(
    new Set(
      (doc.taxLines || [])
        .map((tl: any) => (tl.taxType ? accId(tl.taxType) : null))
        .filter((v: number | null) => v !== null),
    ),
  )
  if (taxTypeIds.length) {
    const taxRes = await payload.find({
      collection: 'tax-types',
      where: { id: { in: taxTypeIds } },
      depth: 0,
      limit: 1000,
    })
    for (const t of taxRes.docs as any[]) taxById.set(Number(t.id), t)
  }
  const transactionID = opts?.transactionID

  // Donations and membership receipts follow the configurable accounting policy
  // (income vs deferred, capitalise vs expense, memo-only services) instead of a
  // fixed rule. Every other document type keeps the classic posting rules.
  let lines: PostingLine[]
  let donationEffects: DonationEffects | null = null
  let policyNotes: string[] = []
  let memorandum = false
  if (doc.docType === 'donation-receipt') {
    const plan = planDonationPosting(doc, settings)
    lines = plan.lines as PostingLine[]
    donationEffects = plan.effects
    policyNotes = plan.policyNotes
    memorandum = plan.effects.memorandum
  } else if (doc.docType === 'membership-receipt') {
    // The linked membership transaction is loaded at depth 0, so fetch it to
    // learn whether this is a lifetime fee (lifetime fees are never deferred).
    let feeType: string | undefined
    let isLifetime: boolean | undefined
    const txId = doc.membershipTransaction ? accId(doc.membershipTransaction) : null
    if (txId) {
      try {
        const tx = (await payload.findByID({
          collection: 'membership-transactions',
          id: txId,
          depth: 0,
          overrideAccess: true,
          req: transactionID ? { transactionID } : {},
        })) as any
        feeType = tx?.feeType ? String(tx.feeType) : undefined
        isLifetime = Boolean(tx?.isLifetime)
      } catch {
        // Missing link is caught by the posting policy itself.
      }
    }
    const plan = planMembershipPosting(doc, settings, { feeType, isLifetime })
    lines = plan.lines as PostingLine[]
    policyNotes = plan.policyNotes
  } else {
    lines = await buildPostingLines(payload, doc, settings, stockPlan, taxById)
  }

  const narration =
    doc.narration ||
    (DOC_TYPES.find((t) => t.value === doc.docType)?.label || doc.docType)

  // A memorandum-only document (e.g. a donated service under the default
  // "memo-only" policy) is recorded in the register but deliberately does NOT
  // touch the general ledger.
  if (lines.length === 0) {
    if (!memorandum) {
      throw new Error('Posting produced no journal lines — check the document amounts and policy settings.')
    }
    return { entry: null, lines, stockPlan, policyNotes, memorandum: true }
  }

  const totalDebit = round2(lines.reduce((s, l) => s + toNum(l.debit), 0))
  const totalCredit = round2(lines.reduce((s, l) => s + toNum(l.credit), 0))
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(
      `Posting lines are not balanced (debit ${totalDebit} vs credit ${totalCredit}). Check the amounts.`,
    )
  }

  const entry = await payload.create({
    collection: 'journal-entries',
    data: {
      date: doc.date,
      narration,
      status: 'posted',
      lines: lines.map((l) => ({
        account: l.account,
        debit: l.debit || undefined,
        credit: l.credit || undefined,
        memo: l.memo || undefined,
      })),
      referenceDoc: doc.id,
      // The entry inherits the document's illaka — the beforeValidate
      // hook only fills tenant when missing.
      tenant: doc.tenant,
    },
    req: transactionID ? { transactionID } : {},
  })

  // Stock movements, atomic with the journal entry.
  for (const mv of stockPlan.movements) {
    await payload.create({
      collection: 'stock-movements',
      data: {
        item: mv.itemId,
        doc: doc.id,
        date: doc.date,
        qtyIn: mv.isIn ? mv.qty : undefined,
        qtyOut: mv.isIn ? undefined : mv.qty,
        unitCost: mv.unitCost,
        tenant: doc.tenant,
      },
      req: transactionID ? { transactionID } : {},
    })
  }

  // ── Donation side effects, atomic with the journal entry ──────────
  // A capitalised in-kind donation lands in the fixed-asset register, stocked
  // goods produce a stock movement, and any fund-linked donation appends an
  // immutable fund-ledger contribution. All of it shares the posting
  // transaction so a failure cannot leave a half-recorded donation.
  if (donationEffects) {
    if (donationEffects.fixedAsset) {
      const fa = donationEffects.fixedAsset
      await payload.create({
        collection: 'fixed-assets',
        data: {
          code: `FA-DON-${doc.number || doc.id}`,
          name: fa.name,
          category: fa.category,
          purchaseDate: fa.purchaseDate,
          purchaseCost: fa.purchaseCost,
          salvageValue: fa.salvageValue,
          usefulLifeYears: fa.usefulLifeYears,
          location: fa.location,
          status: 'active',
          tenant: doc.tenant,
        } as any,
        req: { transactionID } as any,
        overrideAccess: true,
      })
    }
    if (donationEffects.stockIn) {
      const si = donationEffects.stockIn
      await payload.create({
        collection: 'stock-movements',
        data: {
          item: si.itemId,
          doc: doc.id,
          date: doc.date,
          qtyIn: si.qty,
          unitCost: si.unitCost,
          tenant: doc.tenant,
        } as any,
        req: { transactionID } as any,
        overrideAccess: true,
      })
    }
    if (donationEffects.fundMovement) {
      await appendFundLedgerEvent(
        payload,
        {
          fund: donationEffects.fundMovement.fundId,
          tenant: doc.tenant,
          date: doc.date,
          dateBs: doc.dateBs || null,
          fiscalYear: doc.fiscalYear || null,
          document: doc.id,
          journalEntry: entry?.id ?? null,
          type: donationEffects.fundMovement.type,
          direction: donationEffects.fundMovement.direction,
          amount: donationEffects.fundMovement.amount,
          narration: donationEffects.fundMovement.narration,
          source: 'donation',
          postedBy: (doc as any).createdByUser || null,
        },
        { transactionID },
      )
    }
  }

  return { entry, lines, stockPlan, policyNotes, memorandum }
}

export async function postDocument(
  payload: PayloadRequest['payload'],
  docId: number | string,
  opts?: {
    request?: PayloadRequest
    /** Join an existing transaction instead of opening/committing a new one. */
    transactionID?: number | string
    /** Skip the company module/permission gate (server-to-server calls only). */
    skipPermission?: boolean
  },
): Promise<{
  doc: any
  journalEntry: number | string | null
  number: string
  stockMovements: number
}> {
  const ownsTransaction = !opts?.transactionID
  const transactionID =
    opts?.transactionID ?? ((await payload.db.beginTransaction()) ?? undefined)
  try {
    const doc = (await payload.findByID({
      collection: 'documents',
      id: docId,
      depth: 0,
      req: transactionID ? { transactionID } : {},
    })) as any
    if (!doc) throw new Error('Document not found.')
    if (opts?.request?.user && process.env.SEED_LOCAL !== 'true' && !opts?.skipPermission) {
      const tenantId = requestTenantId(opts.request, doc.tenant)
      await assertTransactionEnabled(payload, tenantId, String(doc.docType))
      await assertPermission(payload, opts.request.user, tenantId, String(doc.docType), 'post')
    }
    if (doc.status !== 'draft') {
      throw new Error('Only draft documents can be posted.')
    }
    // Approval gate — only enforced when the company has switched the policy on,
    // so existing installations keep posting exactly as before.
    const approvalStatus = doc.approval?.approvalStatus || 'draft'
    if (['donation-receipt', 'membership-receipt'].includes(String(doc.docType))) {
      const settings = await getSettings(payload)
      const policy = settings?.donationPolicy || {}
      const membershipPolicy = settings?.membershipPolicy || {}
      const approvalRequired =
        doc.docType === 'donation-receipt'
          ? Boolean(policy.donationApprovalEnabled)
          : Boolean(membershipPolicy.membershipApprovalEnabled)
      if (approvalRequired && approvalStatus !== 'approved') {
        throw new Error(
          `This ${doc.docType === 'donation-receipt' ? 'donation' : 'membership receipt'} must be approved before it can be posted (approval status: ${approvalStatus}).`,
        )
      }
    }
    if (isOrderType(doc.docType)) {
      throw new Error(
        'Orders are status-only documents (confirmed, not posted). Confirm the order to lock it, then raise the challan/invoice against it.',
      )
    }
    const { entry, stockPlan, memorandum } = await createPostingArtifacts(
      payload,
      doc,
      { transactionID },
    )
    const narration =
      doc.narration ||
      (DOC_TYPES.find((t) => t.value === doc.docType)?.label || doc.docType)

    const fiscalYear = await findFiscalYearForDate(payload, doc.date, doc.tenant)
    if (fiscalYear && fiscalYear.status === 'closed') {
      throw new Error(
        `The fiscal year ${fiscalYear.label || ''} is closed — entries in this period cannot be posted. Reopen it in Settings → Fiscal Years to post.`,
      )
    }
    // Series rules from Settings → Number series: a disabled series issues no
    // automatic numbers, and a non-incremental (manual) series expects the
    // number typed on the voucher. In both cases a manual number is kept
    // as-is instead of being overwritten by nextNumber().
    const seriesConfig = await loadSeriesConfig(payload, String(doc.docType), fiscalYear, doc.tenant)
    const seriesLabel = DOC_TYPES.find((t) => t.value === doc.docType)?.label || String(doc.docType)
    const typedNumber = typeof doc.number === 'string' ? doc.number : ''
    const decision = decideDocumentNumber(seriesConfig, typedNumber, seriesLabel)
    if (decision.use === 'error') throw new Error(decision.message)
    const manualNumber = decision.use === 'manual' ? decision.number : ''
    const number =
      decision.use === 'manual'
        ? decision.number
        : await nextNumber(
            payload,
            doc.docType,
            doc.date,
            fiscalYear,
            doc.tenant,
            seriesConfig,
          )
    if (decision.use === 'manual') {
      // A typed number must not collide with one already issued for this
      // doc type in this company.
      const clash = await payload.find({
        collection: 'documents',
        where: {
          and: [
            { docType: { equals: doc.docType } },
            { number: { equals: number } },
            ...(doc.tenant ? [{ tenant: { equals: typeof doc.tenant === 'object' ? doc.tenant.id : doc.tenant } }] : []),
            { id: { not_equals: doc.id } },
          ],
        },
        limit: 1,
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
      if (clash.docs.length > 0) {
        throw new Error(
          `Document number ${number} is already used for ${seriesLabel} — choose another number.`,
        )
      }
    }

    const updated = await payload.update({
      collection: 'documents',
      id: doc.id,
      data: {
        status: 'posted',
        number,
        journalEntry: entry?.id ?? null,
        narration,
        memorandum: memorandum || Boolean(doc.memorandum),
        ...(doc.approval
          ? {
              approval: {
                ...doc.approval,
                approvalStatus:
                  doc.approval.approvalStatus === 'approved' ? 'approved' : doc.approval.approvalStatus,
              },
            }
          : {}),
      } as any,
      req: {
        transactionID,
        context: { docStatusTransition: 'posted' },
      },
    })

    if (transactionID && ownsTransaction) {
      await payload.db.commitTransaction(transactionID)
    }

    return {
      doc: updated,
      journalEntry: entry?.id ?? null,
      number,
      stockMovements: stockPlan.movements.length,
    }
  } catch (err) {
    try {
      if (transactionID && ownsTransaction) {
        await payload.db.rollbackTransaction(transactionID)
      }
    } catch {
      // transaction already ended
    }
    throw err
  }
}

/**
 * Void a posted document: writes the line-for-line reversal entry, reverses any
 * fund-ledger movements it produced, and marks the document void — all inside
 * one transaction. Shared by the `/void` endpoint and by module endpoints
 * (e.g. membership transaction reversal) so there is exactly one reversal path.
 *
 * Memorandum documents (recorded without a GL entry) are voided directly.
 */
export async function voidPostedDocument(
  payload: PayloadRequest['payload'],
  docId: number | string,
  opts?: {
    reason?: string
    request?: PayloadRequest
    transactionID?: number | string
    skipPermission?: boolean
  },
): Promise<{
  doc: any
  reversal: { id: number | string; amount: number } | null
  reversedLines: number
  fundEventsReversed: number
}> {
  const ownsTransaction = !opts?.transactionID
  const transactionID = opts?.transactionID ?? ((await payload.db.beginTransaction()) ?? undefined)
  const reason = opts?.reason || 'Full void'
  try {
    const doc = (await payload.findByID({
      collection: 'documents',
      id: docId,
      depth: 0,
      overrideAccess: true,
      req: transactionID ? { transactionID } : {},
    })) as any
    if (!doc) {
      const err: any = new Error('Document not found')
      err.statusCode = 404
      throw err
    }
    if (opts?.request?.user && process.env.SEED_LOCAL !== 'true' && !opts?.skipPermission) {
      const tenantId = requestTenantId(opts.request, doc.tenant)
      await assertPermission(payload, opts.request.user, tenantId, String(doc.docType), 'reverse')
    }
    if (doc.status !== 'posted') {
      const err: any = new Error('Only posted documents can be voided.')
      err.statusCode = 409
      throw err
    }
    const fy = await findFiscalYearForDate(payload, doc.date, doc.tenant)
    if (fy && fy.status === 'closed') {
      const err: any = new Error(
        `The fiscal year ${fy.label || ''} is closed — transactions in this period cannot be voided. Reopen it in Settings → Fiscal Years first.`,
      )
      err.statusCode = 400
      throw err
    }

    let reversal: any = null
    let reversalLines: any[] = []
    if (doc.journalEntry == null) {
      if (!doc.memorandum) {
        const err: any = new Error('Document has no journal entry — cannot void.')
        err.statusCode = 409
        throw err
      }
      // Memorandum document: nothing in the ledger to reverse.
    } else {
      const entry = (await payload.findByID({
        collection: 'journal-entries',
        id: doc.journalEntry,
        depth: 0,
        overrideAccess: true,
      })) as any
      if (!entry) {
        const err: any = new Error('Document has no journal entry — cannot void.')
        err.statusCode = 409
        throw err
      }
      reversalLines = (entry.lines || []).map((l: any) => ({
        account: l.account,
        debit: toNum(l.credit) || undefined,
        credit: toNum(l.debit) || undefined,
        memo: l.memo || `Reversal of ${doc.number || doc.id}`,
      }))
      reversal = await payload.create({
        collection: 'journal-entries',
        data: {
          date: new Date().toISOString().slice(0, 10),
          narration: `Void reversal of ${doc.number || doc.id} — ${reason}`,
          status: 'posted',
          tenant: doc.tenant,
          // Link the reversal back to the voided document so the audit trail
          // can be followed from the journal entry alone (pre-existing
          // entries only carried the link on documents.voidedItems).
          referenceDoc: doc.id,
          lines: reversalLines,
        } as any,
        req: { transactionID } as any,
        overrideAccess: true,
      })
    }

    // Reverse fund movements produced by this document (donations, utilisation).
    let fundEventsReversed = 0
    const fundEvents = (await payload.find({
      collection: 'fund-ledger-entries',
      where: { document: { equals: doc.id } },
      limit: 200,
      depth: 0,
      overrideAccess: true,
    })) as any
    for (const event of fundEvents.docs || []) {
      if (event.type === 'reversal') continue
      await appendFundLedgerReversal(payload, event.id, {
        transactionID,
        narration: `Reversal of ${event.type} on void of ${doc.number || doc.id} — ${reason}`,
      })
      fundEventsReversed += 1
    }

    const voidedItems = (doc.lines || []).map((l: any, idx: number) => ({
      itemIndex: idx,
      quantity: toNum(l.qty) || 1,
      reason,
      reversalEntryId: reversal ? String(reversal.id) : undefined,
      voidedAt: new Date().toISOString(),
      voidedBy: (opts?.request?.user as any)?.email || 'system',
    }))

    const updated = await payload.update({
      collection: 'documents',
      id: doc.id,
      data: {
        status: 'void',
        voidedItems,
        voidedAmount: toNum(doc.grossTotal) || 0,
      },
      req: {
        transactionID,
        context: { docStatusTransition: 'void' },
      },
    })

    if (transactionID && ownsTransaction) {
      await payload.db.commitTransaction(transactionID)
    }

    return {
      doc: updated,
      reversal: reversal ? { id: reversal.id, amount: toNum(doc.grossTotal) || 0 } : null,
      reversedLines: reversalLines.length,
      fundEventsReversed,
    }
  } catch (err) {
    try {
      if (transactionID && ownsTransaction) {
        await payload.db.rollbackTransaction(transactionID)
      }
    } catch {
      // transaction already ended
    }
    throw err
  }
}

export const Documents: CollectionConfig = {
  slug: 'documents',
  admin: {
    useAsTitle: 'docType',
    group: 'Billing',
    defaultColumns: ['number', 'docType', 'date', 'party', 'status', 'grossTotal', 'updatedAt'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      // Post a draft: builds the journal entry per the docType posting rule,
      // assigns the voucher number, and marks the document posted.
      path: '/:id/post',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        try {
          const result = await postDocument(req.payload, id, { request: req })
          return Response.json({
            doc: result.doc,
            journalEntry: result.journalEntry,
            number: result.number,
            stockMovements: result.stockMovements,
          })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as
            | { errors?: { message?: string }[] }
            | undefined
          const message =
            ve?.errors?.[0]?.message || raw?.message || 'Posting failed'
          const status =
            raw?.message?.includes('not found') ? 404 : 400
          return Response.json({ error: message }, { status })
        }
      },
    },
    {
      // Submit a donation / membership document for approval. Approval is
      // policy-gated: posting only requires it when the company enables
      // donationApprovalEnabled / membershipApprovalEnabled.
      path: '/:id/submit',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) return Response.json({ error: 'Missing document id' }, { status: 400 })
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
          })) as any
          if (!doc) return Response.json({ error: 'Document not found' }, { status: 404 })
          if (!['donation-receipt', 'membership-receipt'].includes(String(doc.docType))) {
            return Response.json(
              { error: 'Only donation and membership receipts use the approval workflow.' },
              { status: 400 },
            )
          }
          if (doc.status !== 'draft') {
            return Response.json({ error: 'Only draft documents can be submitted.' }, { status: 409 })
          }
          const current = doc.approval?.approvalStatus || 'draft'
          if (current === 'submitted') {
            return Response.json({ error: 'This document is already submitted for approval.' }, { status: 409 })
          }
          if (current === 'approved') {
            return Response.json({ error: 'This document is already approved.' }, { status: 409 })
          }
          await assertCompanyAccess(req.payload, req, {
            module: doc.docType === 'donation-receipt' ? 'donations' : 'membership',
            resource: doc.docType,
            action: 'submit',
          })
          const updated = await req.payload.update({
            collection: 'documents',
            id,
            data: {
              approval: {
                ...(doc.approval || {}),
                approvalStatus: 'submitted',
                submittedBy: (req.user as any)?.email || 'system',
                submittedAt: new Date().toISOString(),
                rejectionReason: null,
              },
            } as any,
          })
          return Response.json({ doc: updated, message: 'Submitted for approval' })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as { errors?: { message?: string }[] } | undefined
          const message = ve?.errors?.[0]?.message || raw?.message || 'Submit failed'
          const status = Number((raw as any)?.status) || Number((raw as any)?.statusCode) || 400
          return Response.json({ error: message }, { status })
        }
      },
    },
    {
      // Approve a submitted donation / membership document.
      path: '/:id/approve',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) return Response.json({ error: 'Missing document id' }, { status: 400 })
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
          })) as any
          if (!doc) return Response.json({ error: 'Document not found' }, { status: 404 })
          if (!['donation-receipt', 'membership-receipt'].includes(String(doc.docType))) {
            return Response.json(
              { error: 'Only donation and membership receipts use the approval workflow.' },
              { status: 400 },
            )
          }
          if (doc.status !== 'draft') {
            return Response.json({ error: 'Only draft documents can be approved.' }, { status: 409 })
          }
          const current = doc.approval?.approvalStatus || 'draft'
          if (current === 'approved') {
            return Response.json({ error: 'This document is already approved.' }, { status: 409 })
          }
          if (current !== 'submitted') {
            return Response.json(
              { error: 'Submit this document for approval before approving it.' },
              { status: 409 },
            )
          }
          await assertCompanyAccess(req.payload, req, {
            module: doc.docType === 'donation-receipt' ? 'donations' : 'membership',
            resource: doc.docType,
            action: 'approve',
          })
          const updated = await req.payload.update({
            collection: 'documents',
            id,
            data: {
              approval: {
                ...(doc.approval || {}),
                approvalStatus: 'approved',
                approvedBy: (req.user as any)?.email || 'system',
                approvedAt: new Date().toISOString(),
                rejectionReason: null,
              },
            } as any,
          })
          return Response.json({ doc: updated, message: 'Approved' })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as { errors?: { message?: string }[] } | undefined
          const message = ve?.errors?.[0]?.message || raw?.message || 'Approval failed'
          const status = Number((raw as any)?.status) || Number((raw as any)?.statusCode) || 400
          return Response.json({ error: message }, { status })
        }
      },
    },
    {
      // Reject a submitted donation / membership document (reason required).
      path: '/:id/reject',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) return Response.json({ error: 'Missing document id' }, { status: 400 })
        let reason = ''
        try {
          const body = await (req as any).json?.()
          if (body?.reason) reason = String(body.reason).trim()
        } catch {
          // no body
        }
        if (!reason) {
          return Response.json({ error: 'A rejection reason is required.' }, { status: 400 })
        }
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
          })) as any
          if (!doc) return Response.json({ error: 'Document not found' }, { status: 404 })
          if (!['donation-receipt', 'membership-receipt'].includes(String(doc.docType))) {
            return Response.json(
              { error: 'Only donation and membership receipts use the approval workflow.' },
              { status: 400 },
            )
          }
          if (doc.status !== 'draft') {
            return Response.json({ error: 'Only draft documents can be rejected.' }, { status: 409 })
          }
          await assertCompanyAccess(req.payload, req, {
            module: doc.docType === 'donation-receipt' ? 'donations' : 'membership',
            resource: doc.docType,
            action: 'reject',
          })
          const updated = await req.payload.update({
            collection: 'documents',
            id,
            data: {
              approval: {
                ...(doc.approval || {}),
                approvalStatus: 'rejected',
                rejectionReason: reason,
                approvedBy: (req.user as any)?.email || 'system',
                approvedAt: new Date().toISOString(),
              },
            } as any,
          })
          return Response.json({ doc: updated, message: 'Rejected' })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as { errors?: { message?: string }[] } | undefined
          const message = ve?.errors?.[0]?.message || raw?.message || 'Rejection failed'
          const status = Number((raw as any)?.status) || Number((raw as any)?.statusCode) || 400
          return Response.json({ error: message }, { status })
        }
      },
    },
    {
      // Copy a sales quote to a new draft sales invoice (Manager.io
      // "Copy to → New Sales Invoice"). The quote remains as its own record;
      // the invoice gets sourceQuote for traceability so you can see which
      // quotes converted. Lines are copied verbatim via raw SQL because the
      // Payload local API cannot flatten array fields before hooks.
      path: '/:id/copy-to-invoice',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        try {
          const quote = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 1,
          })) as any
          if (!quote) {
            return Response.json({ error: 'Document not found' }, { status: 404 })
          }
          if (quote.docType !== 'sales-quote') {
            return Response.json(
              { error: 'Only sales quotes can be copied to an invoice.' },
              { status: 409 },
            )
          }
          if (quote.orderStatus === 'cancelled') {
            return Response.json(
              { error: 'This quote was cancelled — it cannot be invoiced.' },
              { status: 409 },
            )
          }
          const lines = Array.isArray(quote.lines) ? quote.lines : []
          if (lines.length === 0) {
            return Response.json(
              { error: 'The quote has no line items to invoice.' },
              { status: 400 },
            )
          }
          const partyId = accId(quote.party)
          const taxRate = toNum(quote.taxRate)
          const netTotal = round2(lines.reduce((s: number, l: any) => s + toNum(l.amount), 0))
          const taxTotal = round2((netTotal * taxRate) / 100)
          const grossTotal = round2(netTotal + taxTotal)

          const pool = (req.payload.db as any).pool
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            const inserted = await pool.query(
              `INSERT INTO documents
                 (doc_type, date, party_id, narration, status, tax_rate,
                  net_total, tax_total, gross_total, tenant_id, source_quote_id,
                  created_at, updated_at)
               VALUES ('sales-invoice', $1, $2, $3, 'draft', $4, $5, $6, $7, $8, $9, now(), now())
               RETURNING id`,
              [
                new Date().toISOString().slice(0, 10),
                partyId,
                quote.narration || null,
                taxRate,
                netTotal,
                taxTotal,
                grossTotal,
                typeof quote.tenant === 'object' ? quote.tenant?.id : quote.tenant,
                Number(id),
              ],
            )
            const docId: number = inserted.rows[0].id
            let order = 0
            for (const l of lines) {
              await pool.query(
                `INSERT INTO documents_lines
                   (_order, _parent_id, id, description, qty, rate, amount, item_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                  order++,
                  docId,
                  `line-${docId}-${order}`,
                  l.description || null,
                  toNum(l.qty),
                  toNum(l.rate),
                  toNum(l.amount),
                  l.item ? accId(l.item) : null,
                ],
              )
            }
            if (txId) await req.payload.db.commitTransaction(txId)
            // Best-effort audit trail
            try {
              await req.payload.create({
                collection: 'audit-logs',
                overrideAccess: true,
                data: {
                  action: 'create',
                  entityType: 'documents',
                  entityId: String(docId),
                  entityLabel: `Invoice from ${prefixFor('sales-quote')}-${id}`,
                  tenant: typeof quote.tenant === 'object' ? quote.tenant?.id : quote.tenant,
                  userName: (req.user as any)?.email || 'system',
                  userRole: (req.user as any)?.role || '',
                  after: { sourceQuote: Number(id), netTotal, grossTotal },
                },
              } as any)
            } catch { /* best-effort */ }
            return Response.json({
              message: 'Draft invoice created from quote',
              invoiceId: docId,
              netTotal,
              taxTotal,
              grossTotal,
            })
          } catch (err) {
            try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }
            throw err
          }
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Copy failed' }, { status: 400 })
        }
      },
    },
    {
      // Confirm an order (sales-order / purchase-order): assigns the order
      // number and locks the order. Orders are status-only documents — they
      // never touch the ledger. Fulfilment happens through the linked
      // challan / GRN / invoice (see the /orders report).
      path: '/:id/confirm',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
          })) as any
          if (!doc) {
            return Response.json({ error: 'Document not found' }, { status: 404 })
          }
          if (!isOrderType(doc.docType)) {
            return Response.json(
              { error: 'Only sales orders and purchase orders can be confirmed.' },
              { status: 409 },
            )
          }
          // Orders are created with no orderStatus at all (the UI treats a
          // missing value as draft), so only an explicit past-draft state
          // blocks confirmation.
          if (doc.orderStatus && doc.orderStatus !== 'draft') {
            return Response.json(
              { error: 'Only draft orders can be confirmed.' },
              { status: 409 },
            )
          }
          const fiscalYear = await findFiscalYearForDate(req.payload, doc.date, doc.tenant)
          // Same series rules as posting: honour the series number floor, skip
          // auto-numbering for a disabled or manual series when a number was
          // typed on the order.
          const orderSeries = await loadSeriesConfig(req.payload, String(doc.docType), fiscalYear, doc.tenant)
          const typedOrderNumber =
            typeof doc.number === 'string' && doc.number.trim() !== '' ? doc.number.trim() : ''
          const number =
            orderSeries && (orderSeries.status === 'disabled' || orderSeries.incremental === false) && typedOrderNumber
              ? typedOrderNumber
              : await nextNumber(
                  req.payload,
                  doc.docType,
                  doc.date,
                  fiscalYear,
                  doc.tenant,
                  orderSeries,
                )
          const updated = await req.payload.update({
            collection: 'documents',
            id: doc.id,
            data: {
              orderStatus: 'confirmed',
              number,
              confirmedAt: new Date().toISOString(),
            },
            req: {
              context: { docOrderTransition: 'confirmed' },
            },
          })
          return Response.json({ doc: updated, number })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as
            | { errors?: { message?: string }[] }
            | undefined
          const message =
            ve?.errors?.[0]?.message || raw?.message || 'Confirming failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
    {
      // Cancel an order: marks it cancelled. Draft orders can be cancelled
      // freely; confirmed orders can still be cancelled before fulfilment
      // is locked in. Cancelled orders are final.
      path: '/:id/cancel',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
          })) as any
          if (!doc) {
            return Response.json({ error: 'Document not found' }, { status: 404 })
          }
          if (!isOrderType(doc.docType)) {
            return Response.json(
              { error: 'Only sales orders and purchase orders can be cancelled.' },
              { status: 409 },
            )
          }
          if (doc.orderStatus === 'cancelled') {
            return Response.json(
              { error: 'Order is already cancelled.' },
              { status: 409 },
            )
          }
          const updated = await req.payload.update({
            collection: 'documents',
            id: doc.id,
            data: {
              orderStatus: 'cancelled',
              cancelledAt: new Date().toISOString(),
            },
            req: {
              context: { docOrderTransition: 'cancelled' },
            },
          })
          return Response.json({ doc: updated })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as
            | { errors?: { message?: string }[] }
            | undefined
          const message =
            ve?.errors?.[0]?.message || raw?.message || 'Cancelling failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
    {
      // Open orders register: confirmed (and optionally draft) orders with
      // their fulfilment status — how much has been delivered / billed /
      // received through linked documents. side=sell|buy selects the order
      // type; linked fulfilment docs are found via referenceTo.
      path: '/orders',
      method: 'get',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const side = searchParams.get('side') || 'sell'
        if (side !== 'sell' && side !== 'buy') {
          return Response.json(
            { error: 'side must be "sell" or "buy"' },
            { status: 400 },
          )
        }
        const orderType = side === 'sell' ? 'sales-order' : 'purchase-order'
        const fulfilTypes =
          side === 'sell'
            ? ['delivery-challan', 'sales-invoice']
            : ['grn', 'purchase-invoice']
        const from = searchParams.get('from') || undefined
        const to = searchParams.get('to') || undefined
        const status = searchParams.get('status') || 'confirmed'
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))

        const where: any = {
          docType: { equals: orderType },
          orderStatus: { equals: status },
        }
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }

        const res = await req.payload.find({
          collection: 'documents',
          where,
          limit: 1000,
          depth: 1,
          sort: 'date',
        })
        const orders = res.docs as any[]

        // Fulfilment: sum gross of posted linked docs per order.
        const orderIds = orders.map((o) => o.id)
        let linked: any[] = []
        if (orderIds.length) {
          const linkedRes = await req.payload.find({
            collection: 'documents',
            where: {
              status: { equals: 'posted' },
              docType: { in: fulfilTypes },
              referenceTo: { in: orderIds },
            },
            limit: 1000,
            depth: 0,
          })
          linked = linkedRes.docs as any[]
        }
        const fulfilledByOrder = new Map<number, number>()
        const linkedByOrder = new Map<number, any[]>()
        for (const l of linked) {
          const ref = l.referenceTo && typeof l.referenceTo === 'object'
            ? l.referenceTo.id
            : l.referenceTo
          const key = Number(ref)
          if (!key) continue
          fulfilledByOrder.set(
            key,
            round2((fulfilledByOrder.get(key) || 0) + toNum(l.grossTotal)),
          )
          const arr = linkedByOrder.get(key) || []
          arr.push({
            id: l.id,
            docType: l.docType,
            number: l.number || '',
            date: l.date,
            grossTotal: round2(toNum(l.grossTotal)),
          })
          linkedByOrder.set(key, arr)
        }

        const rows = orders.map((o) => {
          const fulfilled = fulfilledByOrder.get(o.id) || 0
          const gross = round2(toNum(o.grossTotal))
          return {
            id: o.id,
            number: o.number || '',
            date: o.date,
            orderStatus: o.orderStatus,
            party:
              o.party && typeof o.party === 'object'
                ? { id: o.party.id, name: o.party.name }
                : null,
            grossTotal: gross,
            fulfilled,
            remaining: round2(Math.max(0, gross - fulfilled)),
            fulfilledPct:
              gross > 0 ? round2((fulfilled / gross) * 100) : 0,
            linked: linkedByOrder.get(o.id) || [],
          }
        })

        return Response.json({
          side,
          status,
          count: rows.length,
          totalValue: round2(rows.reduce((t, r) => t + r.grossTotal, 0)),
          totalFulfilled: round2(rows.reduce((t, r) => t + r.fulfilled, 0)),
          rows,
        })
      },
    },
    {
      // Void a posted document: creates a full reversal journal entry and
      // marks the document void. Voided documents are final.
      path: '/:id/void',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        // Parse optional request body for the reason
        let reason = 'Full void'
        try {
          const chunks: Buffer[] = []
          const reader = (req as any).body?.getReader?.()
          if (reader) {
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              chunks.push(value)
            }
            const parsed = JSON.parse(Buffer.concat(chunks).toString())
            if (parsed.reason) reason = parsed.reason
          } else if ((req as any).json) {
            const parsed = await (req as any).json()
            if (parsed.reason) reason = parsed.reason
          }
        } catch {
          // No body or invalid JSON — use default reason
        }
        try {
          const result = await voidPostedDocument(req.payload, id, {
            reason,
            request: req,
          })
          return Response.json({
            doc: result.doc,
            reversal: result.reversal,
            reversedLines: result.reversedLines,
            fundEventsReversed: result.fundEventsReversed,
          })
        } catch (err) {
          const raw = err instanceof Error ? err : null
          const ve = (raw as any)?.data as
            | { errors?: { message?: string }[] }
            | undefined
          console.error('[VOID-ERROR]', err)
          const message = ve?.errors?.[0]?.message || raw?.message || 'Voiding failed'
          const status = Number((raw as any)?.statusCode) || 400
          return Response.json({ error: message }, { status })
        }
      },
    },
    {
      // Partial void: void specific line items by creating a credit/debit note
      // for the voided amounts and recording which items were voided.
      path: '/:id/partial-void',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }

        // Parse request body
        let body: any = {}
        try {
          const chunks: Buffer[] = []
          const reader = (req as any).body?.getReader?.()
          if (reader) {
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              chunks.push(value)
            }
            body = JSON.parse(Buffer.concat(chunks).toString())
          } else if ((req as any).json) {
            body = await (req as any).json()
          }
        } catch {
          return Response.json({ error: 'Invalid request body' }, { status: 400 })
        }

        const items: Array<{ itemIndex: number; quantity: number; reason?: string }> = body.items
        if (!items || !Array.isArray(items) || items.length === 0) {
          return Response.json({ error: 'items array is required' }, { status: 400 })
        }

        const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any

          if (!doc) {
            return Response.json({ error: 'Document not found' }, { status: 404 })
          }
          if (doc.status !== 'posted') {
            return Response.json({ error: 'Only posted documents can be partially voided.' }, { status: 409 })
          }
          const fy = await findFiscalYearForDate(req.payload, doc.date, doc.tenant)
          if (fy && fy.status === 'closed') {
            return Response.json(
              {
                error: `The fiscal year ${fy.label || ''} is closed — transactions in this period cannot be voided. Reopen it in Settings → Fiscal Years first.`,
              },
              { status: 400 },
            )
          }

          const lines: any[] = doc.lines || []
          let totalVoidedAmount = 0
          const voidedItems: any[] = []

          for (const item of items) {
            const line = lines[item.itemIndex]
            if (!line) {
              return Response.json({ error: `Invalid itemIndex: ${item.itemIndex}` }, { status: 400 })
            }
            const lineQty = toNum(line.qty) || 1
            if (item.quantity <= 0 || item.quantity > lineQty) {
              return Response.json({ error: `Invalid quantity for item ${item.itemIndex}: must be 1-${lineQty}` }, { status: 400 })
            }
            const lineRate = toNum(line.rate) || 0
            const voidedAmt = round2(item.quantity * lineRate)
            totalVoidedAmount += voidedAmt
            voidedItems.push({
              itemIndex: item.itemIndex,
              quantity: item.quantity,
              reason: item.reason || '',
              voidedAt: new Date().toISOString(),
              voidedBy: req.user?.email || 'system',
            })
          }

          // `totalVoidedAmount` follows the document's line convention: net
          // for additive/no-tax lines, gross for inclusive-tax lines. Split it
          // into taxable / VAT / gross so the credit note reverses the same
          // tax breakdown and the VAT registers reconcile.
          const voidSplit = splitVoidValue(doc, totalVoidedAmount)
          const voidScale =
            (doc.taxLines || []).some((tl: any) => tl.nature === 'inclusive') &&
            toNum(doc.grossTotal) > 0
              ? totalVoidedAmount / toNum(doc.grossTotal)
              : toNum(doc.netTotal) > 0
                ? totalVoidedAmount / toNum(doc.netTotal)
                : 0
          const voidTaxLines = scaleTaxLines(doc, Math.min(1, Math.max(0, voidScale)))

          // Partial void always creates a credit note
          const creditNoteType = 'credit-note'

          // Generate a number for the credit/debit note
          const cnFy = await findFiscalYearForDate(req.payload, new Date(), doc.tenant)
          const cnNumber = await nextNumber(req.payload, creditNoteType, new Date().toISOString().slice(0, 10), cnFy, doc.tenant)

          // Create credit/debit note
          const noteLines = items.map((item) => {
            const line = lines[item.itemIndex]
            const rate = toNum(line.rate) || 0
            return {
              description: `${item.reason || 'Void'} - ${line.description || 'Item'}`,
              item: line.item ? accId(line.item) : undefined,
              qty: item.quantity,
              rate: rate,
              amount: round2(item.quantity * rate),
            }
          })

          const creditNote = await req.payload.create({
            collection: 'documents',
            data: {
              docType: creditNoteType,
              number: cnNumber,
              date: new Date().toISOString().slice(0, 10),
              party: doc.party,
              status: 'posted',
              narration: `Partial void of ${doc.number || doc.id}: ${items.map(i => i.reason || `item ${i.itemIndex + 1}`).join(', ')}`,
              lines: noteLines,
              netTotal: voidSplit.net,
              taxTotal: voidSplit.tax,
              taxRate: Math.max(0, toNum(doc.taxRate)) || undefined,
              taxLines: voidTaxLines || [],
              grossTotal: voidSplit.gross,
              tenant: doc.tenant,
              referenceTo: doc.id,
              referenceToDocType: doc.docType,
            },
            overrideAccess: true,
            req: {
              transactionID,
              context: { docStatusTransition: 'post' },
            },
          }) as any

          // Post the partial-void credit note — restock the returned items /
          // reverse COGS at the original cost (sales) or issue goods back to
          // the supplier (purchases), atomic with the partial void.
          const { stockPlan } = await createPostingArtifacts(
            req.payload,
            creditNote as any,
            { transactionID },
          )

          // Link credit note back to the original doc's voided items
          for (let i = 0; i < voidedItems.length; i++) {
            voidedItems[i].creditNoteId = creditNote.id
            voidedItems[i].noteNumber = cnNumber
          }

          // Update original document with voided items
          const existingVoided = doc.voidedItems || []
          const updated = await req.payload.update({
            collection: 'documents',
            id: doc.id,
            data: {
              voidedItems: [...existingVoided, ...voidedItems],
              voidedAmount: round2((doc.voidedAmount || 0) + voidSplit.gross),
              // If the whole gross value is now voided, mark as full void
              status:
                round2((doc.voidedAmount || 0) + voidSplit.gross) >=
                round2(toNum(doc.grossTotal) || 0)
                  ? 'void'
                  : doc.status,
            },
            req: {
              transactionID,
              context: { docStatusTransition: 'partial-void' },
            },
          })

          if (transactionID) {
            await req.payload.db.commitTransaction(transactionID)
          }

          return Response.json({
            doc: updated,
            creditNote: { id: creditNote.id, number: creditNote.number, amount: voidSplit.gross },
            voidedItems,
          })
        } catch (err) {
          try {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
          } catch {}
          const raw = err instanceof Error ? err : null
          return Response.json({ error: raw?.message || 'Partial void failed' }, { status: 400 })
        }
      },
    },
    {
      // Reopen a posted document: deletes the associated journal entry and
      // stock movements, then sets status back to draft. The document can
      // then be edited and re-posted. Only posted (not void) docs can be
      // reopened.
      path: '/:id/reopen',
      method: 'post',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing document id' }, { status: 400 })
        }
        const transactionID =
          (await req.payload.db.beginTransaction()) ?? undefined
        try {
          const doc = (await req.payload.findByID({
            collection: 'documents',
            id,
            depth: 0,
            overrideAccess: true,
          })) as any
          if (!doc) {
            return Response.json({ error: 'Document not found' }, { status: 404 })
          }
          if (doc.status !== 'posted') {
            return Response.json(
              { error: 'Only posted documents can be reopened.' },
              { status: 409 },
            )
          }
          const fy = await findFiscalYearForDate(req.payload, doc.date, doc.tenant)
          if (fy && fy.status === 'closed') {
            return Response.json(
              {
                error: `The fiscal year ${fy.label || ''} is closed — transactions in this period cannot be reopened. Reopen it in Settings → Fiscal Years first.`,
              },
              { status: 400 },
            )
          }

          // 1. Delete the associated journal entry
          if (doc.journalEntry) {
            await req.payload.delete({
              collection: 'journal-entries',
              id: doc.journalEntry,
              overrideAccess: true,
              req: { transactionID },
            })
          }

          // 2. Reverse stock movements (delete them)
          const moves = await req.payload.find({
            collection: 'stock-movements',
            where: { doc: { equals: doc.id } },
            limit: 1000,
            depth: 0,
          })
          for (const m of moves.docs as any[]) {
            await req.payload.delete({
              collection: 'stock-movements',
              id: m.id,
              overrideAccess: true,
              req: { transactionID },
            })
          }

          // 3. Set status back to draft, clear posting artifacts
          const updated = await req.payload.update({
            collection: 'documents',
            id: doc.id,
            data: {
              status: 'draft',
              journalEntry: null,
              number: '',
              postedAt: null,
              voidedItems: [],
              voidedAmount: 0,
            },
            overrideAccess: true,
            req: {
              transactionID,
              context: { docStatusTransition: 'draft' },
            },
          })

          if (transactionID) {
            await req.payload.db.commitTransaction(transactionID)
          }

          return Response.json({ doc: updated })
        } catch (err) {
          try {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
          } catch {}
          const raw = err instanceof Error ? err : null
          return Response.json({ error: raw?.message || 'Reopen failed' }, { status: 400 })
        }
      },
    },

    {
      // AR / AP aging: open positions from posted documents, bucketed by age.
      // AR side: sales invoices (+) reduced by credit notes & receipts (−).
      // AP side: purchase invoices (+) reduced by debit notes & payments (−).
      path: '/aging',
      method: 'get',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const side = searchParams.get('side') || 'ar'
        if (side !== 'ar' && side !== 'ap') {
          return Response.json(
            { error: 'side must be "ar" or "ap"' },
            { status: 400 },
          )
        }
        const asOf = searchParams.get('asOf')
          ? new Date(searchParams.get('asOf')!)
          : new Date()
        const posTypes =
          side === 'ar'
            ? ['sales-invoice']
            : ['purchase-invoice', 'debit-note']
        const negTypes =
          side === 'ar'
            ? ['credit-note', 'receipt-voucher']
            : ['credit-note', 'payment-voucher']

        // Scope to the caller's illaka (forced for illaka users) or the
        // explicit tenant filter.
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const res = await req.payload.find({
          collection: 'documents',
          where: {
            status: { equals: 'posted' },
            docType: { in: [...posTypes, ...negTypes] },
            ...(tenant ? { tenant: { equals: tenant } } : {}),
          },
          limit: 1000,
          depth: 1,
          sort: 'date',
        })

        const bucket = (days: number) =>
          days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+'

        const rows: any[] = []
        const byParty = new Map<number, any>()

        for (const doc of res.docs as any[]) {
          const party = doc.party
          if (!party || typeof party !== 'object') continue
          // Credit notes are shared across AR and AP negTypes. Only count
          // a credit note on the side its original invoice belongs to.
          if (doc.docType === 'credit-note') {
            const refType = doc.referenceToDocType || ''
            const isPurchaseRef = ['purchase-invoice', 'purchase-order', 'grn'].includes(refType)
            if (side === 'ar' && isPurchaseRef) continue
            if (side === 'ap' && !isPurchaseRef) continue
          }
          const sign = posTypes.includes(doc.docType) ? 1 : -1
          // Subtract voided amount so partially-voided documents show the
          // remaining open balance, not the original gross.
          const effective = round2(toNum(doc.grossTotal) - toNum(doc.voidedAmount || 0))
          const amount = round2(sign * effective)
          if (amount === 0) continue
          const days = Math.max(
            0,
            Math.floor(
              (asOf.getTime() - new Date(doc.date).getTime()) / 86_400_000,
            ),
          )
          const b = bucket(days)
          rows.push({
            party: { id: party.id, name: party.name },
            docId: doc.id,
            docType: doc.docType,
            number: doc.number || '',
            date: doc.date,
            amount,
            days,
            bucket: b,
          })
          let g = byParty.get(party.id)
          if (!g) {
            g = {
              party: { id: party.id, name: party.name },
              total: 0,
              buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 },
            }
            byParty.set(party.id, g)
          }
          g.total = round2(g.total + amount)
          g.buckets[b] = round2(g.buckets[b] + amount)
        }

        const parties = [...byParty.values()].sort(
          (a, b) => Math.abs(b.total) - Math.abs(a.total),
        )
        const totals = parties.reduce(
          (acc, p) => {
            acc.total = round2(acc.total + p.total)
            for (const b of Object.keys(p.buckets)) {
              acc.buckets[b] = round2(acc.buckets[b] + p.buckets[b])
            }
            return acc
          },
          { total: 0, buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 } },
        )

        const page = paginate(rows, parsePagination(searchParams))

        return Response.json({
          side,
          asOf: asOf.toISOString(),
          rows: page.docs,
          total: page.total,
          hasMore: page.hasMore,
          limit: parsePagination(searchParams).limit,
          offset: parsePagination(searchParams).offset,
          parties,
          totals,
        })
      },
    },
    {
      // Donations register & summary: posted donation receipts in a date
      // range, with totals by purpose, method, and donor. This is the
      // annual-report view for the income/fundraising taxonomy (§6).
      path: '/donations',
      method: 'get',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        // Phase 2: the selected fiscal year is the authoritative period; its
        // stored dates replace any client-supplied from/to window.
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: searchParams.get('fiscalYear') || undefined,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period

        const where: any = {
          status: { equals: 'posted' },
          docType: { equals: 'donation-receipt' },
        }
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const res = await req.payload.find({
          collection: 'documents',
          where,
          limit: 1000,
          depth: 1,
          sort: 'date',
        })

        const rows: any[] = []
        const byPurpose = new Map<string, number>()
        const byMethod = new Map<string, number>()
        const byDonor = new Map<number, { donor: any; total: number; count: number }>()
        let total = 0

        for (const doc of res.docs as any[]) {
          const amount = round2(toNum(doc.grossTotal))
          const purpose = doc.donationPurpose || 'other'
          const method = doc.paymentMethod || 'bank'
          const donor = doc.party && typeof doc.party === 'object'
            ? { id: doc.party.id, name: doc.party.name }
            : null

          rows.push({
            id: doc.id,
            number: doc.number || '',
            date: doc.date,
            donor,
            purpose,
            method,
            amount,
          })

          total = round2(total + amount)
          byPurpose.set(purpose, round2((byPurpose.get(purpose) || 0) + amount))
          byMethod.set(method, round2((byMethod.get(method) || 0) + amount))

          if (donor) {
            const g = byDonor.get(donor.id)
            if (g) {
              g.total = round2(g.total + amount)
              g.count += 1
            } else {
              byDonor.set(donor.id, { donor, total: amount, count: 1 })
            }
          }
        }

        const donors = [...byDonor.values()].sort((a, b) => b.total - a.total)
        const toKv = (m: Map<string, number>) =>
          [...m.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value)

        return Response.json({
          from: from || null,
          to: to || null,
          total,
          count: rows.length,
          byPurpose: toKv(byPurpose),
          byMethod: toKv(byMethod),
          donors,
          rows,
        })
      },
    },
    {
      // Peek at the next voucher number without consuming it (UI preview).
      path: '/number/next',
      method: 'get',
      handler: async (req) => {
        if (!isBillingReq(req)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const type = searchParams.get('type') || ''
        if (!transactionEntry(type)) {
          return Response.json(
            { error: 'Unknown document type. Pass ?type=…' },
            { status: 400 },
          )
        }
        const dateValue = searchParams.get('date') || undefined
        const date = dateValue ? new Date(dateValue) : new Date()
        const tenantParam = searchParams.get('tenant')
        const tenantId = tenantParam ? tenantParam : 'org'
        const tenantRef =
          tenantParam && !isNaN(Number(tenantParam))
            ? Number(tenantParam)
            : undefined
        const fiscalYear = await findFiscalYearForDate(
          req.payload,
          date,
          tenantRef,
        )
        const fyAdYear = fiscalYearOf(date, fiscalYear?.startDate)
        // Preview with the same series rules and template that posting uses, so
        // the number shown on the voucher is the one the server would issue.
        const series = await loadSeriesConfig(req.payload, type, fiscalYear, tenantRef)
        const prefix = resolveDocumentPrefix(series?.prefix, type)
        const label = cleanFyLabel(fiscalYear?.label) || String(fyAdYear)
        const key =
          fiscalYear?.id != null
            ? `${type}:${fiscalYear.id}:${tenantId}`
            : `${type}:${fyAdYear}:${tenantId}`
        const legacyKey =
          fiscalYear?.id != null
            ? `${type}:${fyAdYear}:${tenantId}`
            : key
        const pool = (req.payload.db as any).pool
        const result = await pool.query(
          `SELECT COALESCE(
             (SELECT last_number FROM doc_sequences WHERE key = $1),
             (SELECT last_number FROM doc_sequences WHERE key = $2),
             0) + 1 AS next_number`,
          [key, legacyKey],
        )
        const next = Math.max(
          Number(result.rows[0]?.next_number || 0),
          series?.startNumber ?? 1,
        )
        return Response.json({
          number: formatDocumentNumber({
            prefix,
            fyLabel: label,
            number: next,
            format: series?.format,
          }),
        })
      },
    },
  ],
  hooks: {
    beforeDelete: [
      // NB: Payload calls beforeDelete with { id, req } — the doc is fetched
      // AFTER hooks run, so we fetch it ourselves to enforce the rule.
      async ({ id, req }) => {
        // System-level tenant wipes (`POST /api/data-ops/cleanup|reset`) delete
        // whole companies' books in one transaction-like sweep; posted/voided
        // documents must not block the wipe or the company is left with
        // dangling posted rows (and JEs with SET NULL links).
        if ((req as any)?.context?.dataOpCleanup) return
        const doc = (await req.payload.findByID({
          collection: 'documents',
          id: String(id),
          depth: 0,
        })) as any
        // Drafts are plain forms and safe to delete; anything that touched
        // the ledger is final and may only be reversed by voiding.
        if (doc?.status === 'posted' || doc?.status === 'void') {
          throw new ValidationError({
            collection: 'documents',
            errors: [
              {
                message:
                  doc.status === 'posted'
                    ? 'Posted documents cannot be deleted. Void the document to reverse it.'
                    : 'Voided documents are final and cannot be deleted.',
                path: 'id',
              },
            ],
          })
        }
        if (doc?.date) {
          const fy = await findFiscalYearForDate(req.payload, doc.date, doc.tenant)
          if (fy && fy.status === 'closed') {
            throw new ValidationError({
              collection: 'documents',
              errors: [
                {
                  message: `The fiscal year ${fy.label || ''} is closed — entries in this period cannot be deleted.`,
                  path: 'id',
                },
              ],
            })
          }
        }
      },
    ],
    beforeValidate: [
      assignTenant,
      // Company capability + permission enforcement (Layers 2–3). Seeding and
      // migrations run through the local API without a user and are exempt;
      // every authenticated write is checked server-side, not only in the UI.
      async ({ data, req, operation, originalDoc }) => {
        if (!req.user || process.env.SEED_LOCAL === 'true') return data
        const d = data as any
        const docType = d?.docType ?? (originalDoc as any)?.docType
        if (!docType) return data
        const tenantId = requestTenantId(req, d?.tenant ?? (originalDoc as any)?.tenant)
        await assertTransactionEnabled(req.payload, tenantId, String(docType))
        await assertPermission(
          req.payload,
          req.user,
          tenantId,
          String(docType),
          operation === 'create' ? 'create' : 'edit',
        )
        return data
      },
      // Cross-entity isolation: every account a document posts to (line items
      // or journal lines) must belong to the document's own legal entity.
      async ({ data, req }) => {
        const d = data as any
        const lines = Array.isArray(d?.lines) ? d.lines : []
        const journalLines = Array.isArray(d?.journalLines) ? d.journalLines : []
        const refs = [
          ...lines.map((line: any) => line?.account),
          ...journalLines.map((line: any) => line?.account),
        ]
        if (refs.length === 0) return data
        await assertAccountsBelongToTenant(req.payload, d.tenant, refs, 'document')
        return data
      },
      // Phase 2: persist the parent-owned fiscal year for the document. Drafts
      // are provisional and are recalculated when the date changes; posted
      // documents keep their original period.
      async ({ data, req, operation, originalDoc }) => {
        const d = data as any
        if (!d) return data
        const original = originalDoc as any
        const storedStatus = operation === 'update' ? original?.status : undefined
        const resolution = await resolveTransactionFiscalYear(req.payload, {
          date: d.date ?? original?.date,
          tenantRef: d.tenant ?? original?.tenant,
          willPost: (d.status ?? storedStatus) === 'posted',
          originalStatus: storedStatus,
          originalFiscalYear: original?.fiscalYear,
          requestedFiscalYear: d.fiscalYear,
        })
        if (resolution.error) throw new Error(resolution.error)
        if (resolution.fiscalYearId != null) d.fiscalYear = resolution.fiscalYearId
        return data
      },
      // Closed fiscal year enforcement: a document dated inside a closed
      // year cannot be created or edited. The active (working) year and any
      // other open year remain editable.
      async ({ data, operation, req }) => {
        if (operation !== 'create' && operation !== 'update') return data
        const d = data as any
        if (!d.date) return data
        const fy = await findFiscalYearForDate(req.payload, d.date, d.tenant)
        if (fy && fy.status === 'closed') {
          throw new ValidationError({
            collection: 'documents',
            errors: [
              {
                message: `The fiscal year ${fy.label || ''} is closed — entries in this period are read-only. Reopen it in Settings → Fiscal Years to edit.`,
                path: 'date',
              },
            ],
          })
        }
        return data
      },
      // Company topology: donations and membership fees are central-company
      // books. A branch (illaka) company must record them in the central
      // company instead — the policy configuration is global and its accounts
      // are company-scoped, so a branch receipt would fail on account integrity
      // or, worse, land in the wrong ledger.
      async ({ data, operation, originalDoc, req }) => {
        if (operation !== 'create') return data
        const d = data as any
        const docType = String(d?.docType ?? '')
        if (!['donation-receipt', 'membership-receipt'].includes(docType)) return data
        try {
          await assertCentralCompanyReceipt(
            req.payload,
            d.tenant ?? (originalDoc as any)?.tenant,
            docType,
          )
        } catch (error) {
          if (error instanceof CentralCompanyReceiptError) {
            throw new ValidationError({
              collection: 'documents',
              errors: [{ message: error.message, path: 'tenant' }],
            })
          }
          throw error
        }
        return data
      },
      // Donation / membership receipt validation + idempotency. These rules
      // run before any posting so a malformed receipt can never reach the
      // ledger, and a retried submission is rejected instead of double-posted.
      async ({ data, operation, originalDoc, req }) => {
        if (operation !== 'create' && operation !== 'update') return data
        const d = data as any
        if (!d) return data
        const docType = String(d.docType ?? (originalDoc as any)?.docType ?? '')
        if (!['donation-receipt', 'membership-receipt'].includes(docType)) return data
        const errors: string[] = []
        const isDonation = docType === 'donation-receipt'

        // Derive the header totals from the lines BEFORE validating the amount:
        // on create, `grossTotal`/`netTotal` are only computed by the later
        // totals hook, so a UI/REST receipt that sends lines only would
        // otherwise be rejected here with "needs a positive amount".
        if (Array.isArray(d.lines) && d.lines.length > 0) {
          const vatEnabled = await resolveVatEnabled(
            req.payload,
            d.tenant ?? (originalDoc as any)?.tenant,
          )
          recomputeTotals(d, vatEnabled)
        }

        if (isDonation) {
          const donationType = String(d.donation?.type || 'monetary')
          if (donationType !== 'in-kind') {
            const amount = round2(toNum(d.grossTotal ?? d.netTotal))
            if (!(amount > 0)) errors.push('A monetary donation needs a positive amount.')
            if (!d.party) errors.push('A donor (party) is required for a donation receipt.')
          } else {
            const ik = d.donation?.inKind || {}
            const category = String(ik.category || 'other')
            const qty = toNum(ik.qty)
            const unit = toNum(ik.unitValuation)
            const stated = toNum(ik.totalValuation)
            const valuation = stated > 0 ? stated : round2(qty * unit)
            if (category !== 'service' && !(valuation > 0)) {
              errors.push(
                'An in-kind donation needs a positive valuation (total valuation or quantity × unit valuation).',
              )
            }
            if (category !== 'service' && !ik.valuationMethod) {
              errors.push('An in-kind donation must record how it was valued (valuation method).')
            }
            const holdsInventory =
              category === 'inventory' || category === 'consumable' || category === 'medical-supplies'
            if (holdsInventory && category === 'inventory' && !ik.item) {
              errors.push('In-kind goods held as inventory must reference an inventory item.')
            }
            if (category === 'inventory' && !(qty > 0)) {
              errors.push('In-kind inventory donations need a positive quantity.')
            }
          }
          const method = String(d.paymentMethod || '')
          if (['bank', 'cheque', 'mobile-wallet'].includes(method) && !d.settlementAccount) {
            const settings = await getSettings(req.payload)
            if (!settings?.bankAccount) {
              errors.push(
                'A bank / cheque donation needs a settlement (bank) account — set it on the receipt or in Billing Settings → Default accounts.',
              )
            }
          }
        } else {
          const amount = round2(toNum(d.grossTotal ?? d.netTotal))
          if (!(amount > 0)) errors.push('A membership receipt needs a positive amount.')
          if (!d.membershipTransaction) {
            errors.push('A membership receipt must reference its membership transaction.')
          }
          if (!d.party) errors.push('A member (party) is required for a membership receipt.')
        }

        const key = String(d.idempotencyKey || '').trim()
        if (key) {
          const tenantId = d.tenant ?? (originalDoc as any)?.tenant
          const where: any = {
            and: [
              { idempotencyKey: { equals: key } },
              ...(tenantId ? [{ tenant: { equals: tenantId } }] : []),
              ...(operation === 'update' && (originalDoc as any)?.id
                ? [{ id: { not_equals: (originalDoc as any).id } }]
                : []),
            ],
          }
          const existing = (await req.payload.find({
            collection: 'documents',
            where,
            limit: 1,
            depth: 0,
            pagination: false,
            overrideAccess: true,
          })) as any
          if (existing.docs?.length) {
            errors.push(
              'This submission was already recorded (idempotency key already used). Open the existing document instead of creating a duplicate.',
            )
          }
        }

        if (errors.length) {
          throw new ValidationError({
            collection: 'documents',
            errors: errors.map((message) => ({ message, path: 'id' })),
          })
        }
        return data
      },
      async ({ data, operation, originalDoc, req }) => {
        if (operation !== 'create' && operation !== 'update') return data
        const d = data as any
        if (d.docType === 'journal-voucher') {
          const errors = validateJournalLines(d.journalLines)
          if (errors.length) {
            throw vErr(errors[0] ?? 'Invalid journal lines.')
          }
          // Journals carry no `lines`, so recomputeTotals never runs — derive
          // the document amount from the balanced journal lines when the
          // caller did not pre-supply it. Without this, UI-created journal
          // vouchers store no grossTotal and show 0.00 everywhere.
          if (
            d.netTotal == null &&
            d.grossTotal == null &&
            Array.isArray(d.journalLines) &&
            d.journalLines.length > 0
          ) {
            const debitSum = round2(
              d.journalLines.reduce((s: number, l: any) => s + toNum(l.debit), 0),
            )
            d.netTotal = debitSum
            d.taxTotal = 0
            d.grossTotal = debitSum
          }
        }
        if (d.docType === 'contra') {
          await validateContra(req.payload, d)
        }
        // Skip recomputeTotals for local API calls where arrays aren't flattened;
        // totals must be pre-supplied by the caller (see Members pay-fee endpoint).
        if (d.lines && d.lines.length > 0) {
          const vatEnabled = await resolveVatEnabled(
            req.payload,
            d.tenant ?? (originalDoc as any)?.tenant,
          )
          recomputeTotals(d, vatEnabled)
        }
        return data
      },
    ],
    beforeChange: [
      ({ data, operation, originalDoc, req }) => {
        const doc = originalDoc as any
        const nextStatus = (data as any)?.status
        const engineFlag = (req as any)?.context?.docStatusTransition
        const orderFlag = (req as any)?.context?.docOrderTransition
        const orderStatus = (data as any)?.orderStatus

        // Posted documents are immutable except voiding or reopening;
        // voided are final. A partial void keeps the voucher posted while it
        // records the voided lines (allowed via the partial-void endpoint).
        if (operation === 'update' && (doc?.status === 'posted' || doc?.status === 'void')) {
          const allowed =
            doc.status === 'posted'
              ? nextStatus === 'void' ||
                nextStatus === 'draft' ||
                (engineFlag === 'partial-void' && nextStatus === 'posted')
              : false
          if (!allowed) {
            throw vErr(
              doc.status === 'posted'
                ? 'Posted documents cannot be edited. Void or reopen the document to change it.'
                : 'Voided documents are final and cannot be modified.',
            )
          }
        }

        // Orders: confirmed orders are immutable except cancellation;
        // cancelled orders are final. orderStatus may only change through
        // the confirm/cancel endpoints.
        if (operation === 'update' && isOrderType(doc?.docType)) {
          if (doc?.orderStatus === 'cancelled' || doc?.orderStatus === 'confirmed') {
            const allowed = doc.orderStatus === 'confirmed'
              ? orderStatus === 'cancelled'
              : false
            if (!allowed) {
              throw vErr(
                doc.orderStatus === 'confirmed'
                  ? 'Confirmed orders cannot be edited. Cancel the order to modify it.'
                  : 'Cancelled orders are final and cannot be modified.',
              )
            }
          }
          if (orderStatus && orderStatus !== doc?.orderStatus) {
            if (orderFlag !== orderStatus) {
              throw vErr(
                'Order status can only be changed by confirming or cancelling.',
              )
            }
          }
        }

        // Status may only change through the post/void endpoints.
        if (operation === 'update' && nextStatus && nextStatus !== doc?.status) {
          if (engineFlag !== nextStatus) {
            throw vErr(
              'Document status can only be changed by posting or voiding.',
            )
          }
        }

        // Stamp postedAt when the document is posted.
        if ((data as any)?.status === 'posted' && (operation === 'create' || doc?.status !== 'posted')) {
          ;(data as any).postedAt = new Date().toISOString()
        }
        return data
      },
    ],
    // Audit trail: log every create/update/delete to audit-logs.
    afterChange: [
      async ({ doc, operation, req, previousDoc }) => {
        try {
          const d = doc as any
          const user = req.user as any
          await req.payload.create({
            collection: 'audit-logs',
            overrideAccess: true,
            data: {
              action: operation === 'create' ? 'create' : 'update',
              entityType: 'documents',
              entityId: String(d.id),
              entityLabel: d.number || d.docType || String(d.id),
              tenant: d.tenant,
              userName: user?.email || user?.name || 'system',
              userRole: user?.role || '',
              before: previousDoc ? { status: previousDoc.status, grossTotal: previousDoc.grossTotal } : null,
              after: { status: d.status, grossTotal: d.grossTotal, docType: d.docType },
            },
          } as any)
        } catch {
          // Audit writes must never block the main operation.
        }
      },
    ],
  },
  fields: [
    {
      name: 'docType',
      type: 'select',
      required: true,
      admin: {
        position: 'sidebar',
        condition: (_) => true,  // Always show, options will be filtered
      },
      options: DOC_TYPE_OPTIONS
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'draft',
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Posted', value: 'posted' },
        { label: 'Void', value: 'void' },
      ],
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'number',
      type: 'text',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'journalEntry',
      type: 'relationship',
      relationTo: 'journal-entries',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'narration',
      type: 'textarea',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'orderStatus',
      type: 'select',
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Confirmed', value: 'confirmed' },
        { label: 'Cancelled', value: 'cancelled' },
        { label: 'Partial', value: 'partial' },
      ],
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'confirmedAt',
      type: 'date',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'cancelledAt',
      type: 'date',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'postedAt',
      type: 'date',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'voidedItems',
      type: 'array',
      fields: [
        { name: 'itemIndex', type: 'number' },
        { name: 'quantity', type: 'number' },
        { name: 'reason', type: 'text' },
        { name: 'reversalEntryId', type: 'text' },
        { name: 'voidedAt', type: 'date' },
        { name: 'voidedBy', type: 'text' },
      ],
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'voidedAmount',
      type: 'number',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'referenceTo',
      type: 'relationship',
      relationTo: 'documents',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'referenceToDocType',
      type: 'select',
      options: DOC_TYPE_OPTIONS,
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'netTotal',
      type: 'number',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'taxTotal',
      type: 'number',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'taxRate',
      type: 'number',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'taxLines',
      type: 'array',
      fields: [
        // The tax type is the link the posting engine needs to route each tax
        // to its own sales/purchase ledger account. Without it Payload drops
        // the value on write and multi-tax vouchers cannot be posted.
        {
          name: 'taxType',
          type: 'relationship',
          relationTo: 'tax-types',
          admin: { readOnly: true },
        },
        { name: 'name', type: 'text' },
        { name: 'rate', type: 'number' },
        { name: 'amount', type: 'number' },
        { name: 'baseAmount', type: 'number' },
        { name: 'nature', type: 'select', options: [{ label: 'Additive', value: 'additive' }, { label: 'Inclusive', value: 'inclusive' }, { label: 'Withholding', value: 'withholding' }] },
      ],
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'grossTotal',
      type: 'number',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // ── Donation / membership module wiring ────────────────────────────
    // Doc-level settlement fields: the posting engine routes donations and
    // membership receipts through an explicit cash/bank account when given,
    // then falls back to the configured defaults + payment method.
    {
      name: 'paymentMethod',
      type: 'select',
      options: [
        { label: 'Cash', value: 'cash' },
        { label: 'Bank', value: 'bank' },
        { label: 'Cheque', value: 'cheque' },
        { label: 'Mobile wallet', value: 'mobile-wallet' },
        { label: 'Other', value: 'other' },
      ],
      admin: {
        position: 'sidebar',
        description: 'How the money was received (donations and membership receipts).',
        condition: (data: any) =>
          ['donation-receipt', 'membership-receipt'].includes(data?.docType),
      },
    },
    {
      name: 'settlementAccount',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: {
        position: 'sidebar',
        description:
          'Cash/bank account that received the money. Falls back to Settings → Default accounts.',
        condition: (data: any) =>
          ['donation-receipt', 'membership-receipt'].includes(data?.docType),
      },
    },
    {
      name: 'referenceNo',
      type: 'text',
      admin: {
        position: 'sidebar',
        description: 'Cheque number / transaction reference supplied by the payer.',
        condition: (data: any) =>
          ['donation-receipt', 'membership-receipt'].includes(data?.docType),
      },
    },
    {
      name: 'fund',
      type: 'relationship',
      relationTo: 'funds',
      admin: {
        position: 'sidebar',
        description: 'Restricted/unrestricted fund this receipt belongs to.',
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
    },
    {
      name: 'restriction',
      type: 'select',
      options: [
        { label: 'Unrestricted', value: 'unrestricted' },
        { label: 'Restricted', value: 'restricted' },
        { label: 'Project', value: 'project' },
        { label: 'Program', value: 'program' },
        { label: 'Purpose', value: 'purpose' },
        { label: 'Endowment', value: 'endowment' },
      ],
      admin: {
        position: 'sidebar',
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
    },
    {
      name: 'projectRef',
      type: 'text',
      admin: {
        position: 'sidebar',
        description: 'Optional project identifier for project-wise donation reporting.',
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
    },
    {
      name: 'programRef',
      type: 'text',
      admin: {
        position: 'sidebar',
        description: 'Optional program identifier for program-wise reporting.',
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
    },
    {
      name: 'purpose',
      type: 'textarea',
      admin: {
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
    },
    {
      name: 'donation',
      type: 'group',
      admin: {
        condition: (data: any) => data?.docType === 'donation-receipt',
      },
      fields: [
        {
          name: 'type',
          type: 'select',
          defaultValue: 'monetary',
          options: [
            { label: 'Monetary', value: 'monetary' },
            { label: 'In-kind', value: 'in-kind' },
          ],
        },
        {
          name: 'category',
          type: 'select',
          options: [
            { label: 'Individual', value: 'individual' },
            { label: 'Corporate', value: 'corporate' },
            { label: 'Community', value: 'community' },
            { label: 'Government', value: 'government' },
            { label: 'Other', value: 'other' },
          ],
        },
        {
          name: 'inKind',
          type: 'group',
          admin: {
            condition: (data: any) => data?.donation?.type === 'in-kind',
          },
          fields: [
            {
              name: 'category',
              type: 'select',
              options: [
                { label: 'Fixed asset', value: 'fixed-asset' },
                { label: 'Inventory', value: 'inventory' },
                { label: 'Consumable', value: 'consumable' },
                { label: 'Service (donated)', value: 'service' },
                { label: 'Other', value: 'other' },
              ],
            },
            { name: 'item', type: 'relationship', relationTo: 'items' },
            { name: 'description', type: 'text' },
            { name: 'qty', type: 'number' },
            { name: 'unit', type: 'text' },
            { name: 'unitValuation', type: 'number' },
            { name: 'totalValuation', type: 'number' },
            {
              name: 'valuationMethod',
              type: 'select',
              options: [
                { label: 'Market value', value: 'market' },
                { label: 'Invoice value', value: 'invoice' },
                { label: 'Donor declared', value: 'declared' },
                { label: 'Independent valuation', value: 'independent' },
                { label: 'Not applicable (service)', value: 'na' },
              ],
            },
            { name: 'evidence', type: 'relationship', relationTo: 'media' },
            { name: 'warehouse', type: 'text' },
            { name: 'assetCategory', type: 'text' },
            { name: 'usefulLifeYears', type: 'number' },
            { name: 'residualValue', type: 'number' },
            { name: 'location', type: 'text' },
          ],
        },
      ],
    },
    {
      name: 'membershipTransaction',
      type: 'relationship',
      relationTo: 'membership-transactions',
      admin: {
        position: 'sidebar',
        readOnly: true,
        condition: (data: any) => data?.docType === 'membership-receipt',
      },
    },
    // Approval lifecycle — separate from `status` so the existing
    // draft → posted → void pipeline (and every posting hook) is untouched.
    // Enforcement is policy-gated: see BillingSettings.donationApprovalEnabled
    // / membershipApprovalEnabled.
    {
      name: 'approval',
      type: 'group',
      admin: {
        condition: (data: any) =>
          ['donation-receipt', 'membership-receipt'].includes(data?.docType),
      },
      fields: [
        {
          name: 'approvalStatus',
          type: 'select',
          defaultValue: 'draft',
          options: [
            { label: 'Draft', value: 'draft' },
            { label: 'Submitted', value: 'submitted' },
            { label: 'Approved', value: 'approved' },
            { label: 'Rejected', value: 'rejected' },
          ],
        },
        { name: 'submittedBy', type: 'text' },
        { name: 'submittedAt', type: 'date' },
        { name: 'approvedBy', type: 'text' },
        { name: 'approvedAt', type: 'date' },
        { name: 'rejectionReason', type: 'textarea' },
      ],
    },
    {
      name: 'idempotencyKey',
      type: 'text',
      index: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'Client-supplied key that prevents duplicate donations/receipts.',
      },
    },
    {
      name: 'reversalOf',
      type: 'relationship',
      relationTo: 'documents',
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'Set on a document created to reverse another one.',
      },
    },
    {
      name: 'memorandum',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description:
          'Recorded for the register without a general-ledger entry (e.g. a donated service under the memo-only policy).',
      },
    },
    {
      name: 'bankAccount',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: {
        position: 'sidebar',
        description: 'Optional cash/bank account override for vouchers that move money.',
      },
    },
    // Free-form balanced entry — used by the journal voucher and by the fund
    // utilisation endpoint (expense/asset debit against the cash/bank credit).
    {
      name: 'journalLines',
      type: 'array',
      admin: {
        condition: (data: any) => data?.docType === 'journal-voucher',
      },
      fields: [
        { name: 'account', type: 'relationship', relationTo: 'gl-accounts', required: true },
        { name: 'debit', type: 'number' },
        { name: 'credit', type: 'number' },
        { name: 'memo', type: 'text' },
      ],
    },
    // Contra voucher legs (cash ↔ bank transfers).
    {
      name: 'fromAccount',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: {
        position: 'sidebar',
        condition: (data: any) => data?.docType === 'contra',
      },
    },
    {
      name: 'toAccount',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: {
        position: 'sidebar',
        condition: (data: any) => data?.docType === 'contra',
      },
    },
    {
      name: 'lines',
      type: 'array',
      fields: [
        { name: 'description', type: 'text' },
        { name: 'qty', type: 'number' },
        { name: 'rate', type: 'number' },
        { name: 'amount', type: 'number' },
        { name: 'item', type: 'relationship', relationTo: 'items' },
        { name: 'taxRate', type: 'number' },
        { name: 'taxAmount', type: 'number' },
        { name: 'account', type: 'relationship', relationTo: 'gl-accounts' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'party',
      type: 'relationship',
      relationTo: 'parties',
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'date',
      type: 'date',
      required: true,
      admin: {
        position: 'sidebar',
      },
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
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
  ]
}
