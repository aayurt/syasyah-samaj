/* ================================================================
 * Donation domain helpers (pure — no React, no network).
 *
 * One place for the donation form derivation, dynamic-field visibility,
 * validation, register filtering, KPI math and approval lifecycle actions.
 * Pages stay presentation-only and the API contract
 * (`docs/donation-membership/IMPLEMENTATION_CONTRACT.md`) is encoded here
 * once so the form, register, detail and reports cannot drift apart.
 * ================================================================ */

import type { Document } from './types'

/* ── Contract vocabulary ────────────────────────────────────────── */

export const DONATION_TYPES = ['monetary', 'in-kind'] as const
export type DonationType = (typeof DONATION_TYPES)[number]

export const DONATION_CATEGORIES = [
  'individual',
  'corporate',
  'community',
  'government',
  'other',
] as const
export type DonationCategory = (typeof DONATION_CATEGORIES)[number]

export const DONATION_RESTRICTIONS = [
  'unrestricted',
  'restricted',
  'project',
  'program',
  'purpose',
  'endowment',
] as const
export type DonationRestriction = (typeof DONATION_RESTRICTIONS)[number]

export const DONATION_PAYMENT_METHODS = [
  'cash',
  'bank',
  'cheque',
  'mobile-wallet',
  'other',
] as const
export type DonationPaymentMethod = (typeof DONATION_PAYMENT_METHODS)[number]

export const IN_KIND_CATEGORIES = [
  'fixed-asset',
  'inventory',
  'consumable',
  'service',
  'other',
] as const
export type InKindCategory = (typeof IN_KIND_CATEGORIES)[number]

export const DOC_APPROVAL_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'rejected',
] as const
export type DocApprovalStatus = (typeof DOC_APPROVAL_STATUSES)[number]

export const DONATION_ACTIONS = ['submit', 'approve', 'reject', 'post', 'reverse'] as const
export type DonationAction = (typeof DONATION_ACTIONS)[number]

/* ── API shapes ─────────────────────────────────────────────────── */

export interface DonationInKind {
  category?: InKindCategory | ''
  item?: number | { id: number; name?: string } | null
  description?: string
  qty?: number
  unit?: string
  unitValuation?: number
  totalValuation?: number
  valuationMethod?: string
  evidence?: number | { id: number; url?: string; filename?: string } | null
  warehouse?: string
  location?: string
  assetCategory?: string
  usefulLifeYears?: number
  residualValue?: number
}

export interface DonationInfo {
  type?: DonationType
  category?: DonationCategory
  inKind?: DonationInKind
}

export interface DocApproval {
  approvalStatus?: DocApprovalStatus
  submittedBy?: string
  submittedAt?: string
  approvedBy?: string
  approvedAt?: string
  rejectionReason?: string
}

/** A `documents` row of docType `donation-receipt`, with the extension fields
 *  the donation module adds. Written defensively (`any` on the wire) because
 *  older cached rows predate the migration and must still render. */
export interface DonationDocument extends Omit<Document, 'paymentMethod' | 'party'> {
  party?: number | { id: number; name?: string; donorCode?: string; taxId?: string } | null
  /** BS mirror of `date` (text `YYYY-MM-DD`). */
  dateBs?: string | null
  voidedAt?: string | null
  reversalOf?: number | { id: number; number?: string } | null
  paymentMethod?: DonationPaymentMethod
  settlementAccount?: number | { id: number; code?: string; name?: string } | null
  referenceNo?: string
  fund?: number | { id: number; name?: string; code?: string } | null
  restriction?: DonationRestriction
  projectRef?: string
  programRef?: string
  purpose?: string
  donation?: DonationInfo
  approval?: DocApproval
  idempotencyKey?: string
}

/** Flat, display-ready donation register row. */
export interface DonationRow {
  id: string
  number: string
  date: string
  donorId: string | null
  donorName: string
  type: DonationType
  category: DonationCategory
  restriction: DonationRestriction
  fundId: string | null
  fundName: string
  projectRef: string
  programRef: string
  purpose: string
  paymentMethod: DonationPaymentMethod | ''
  referenceNo: string
  amount: number
  /** documents.status: draft | posted | void */
  status: string
  approvalStatus: DocApprovalStatus
  narration: string
  reviewNote: string
}

/* ── Generic coercion helpers ───────────────────────────────────── */

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Relation id from a Payload relationship value (id or populated doc). */
export function relId(v: unknown): string | null {
  if (v == null || v === '') return null
  if (typeof v === 'object') {
    const id = (v as { id?: unknown }).id
    return id == null ? null : String(id)
  }
  return String(v)
}

/** Relation label from a Payload relationship value. */
export function relName(v: unknown, fallback = ''): string {
  if (v && typeof v === 'object') {
    const obj = v as { name?: unknown; fullName?: unknown; code?: unknown; label?: unknown }
    const label = obj.name ?? obj.fullName ?? obj.label ?? obj.code
    if (label != null && String(label) !== '') return String(label)
  }
  return fallback
}

/** `YYYY-MM-DD` from a date-only string or full ISO timestamp. */
export function dateOnly(v: unknown): string {
  if (v == null || v === '') return ''
  const s = String(v)
  return s.length >= 10 ? s.slice(0, 10) : s
}

function inList<T extends string>(value: unknown, list: readonly T[], fallback: T): T {
  return (list as readonly string[]).includes(String(value)) ? (value as T) : fallback
}

/* ── Derivation from a document ─────────────────────────────────── */

export function donationType(doc: Partial<DonationDocument>): DonationType {
  return inList(doc.donation?.type ?? (doc as { donationType?: unknown }).donationType, DONATION_TYPES, 'monetary')
}

export function donationCategory(doc: Partial<DonationDocument>): DonationCategory {
  return inList(doc.donation?.category ?? (doc as { category?: unknown }).category, DONATION_CATEGORIES, 'individual')
}

export function donationRestriction(doc: Partial<DonationDocument>): DonationRestriction {
  return inList(doc.restriction, DONATION_RESTRICTIONS, 'unrestricted')
}

export function inKindInfo(doc: Partial<DonationDocument>): DonationInKind {
  return doc.donation?.inKind ?? {}
}

/** Monetary amount of a donation document.
 *  Monetary receipts value at gross (received) amount; in-kind receipts value
 *  at the declared in-kind valuation (the GL amount may be memo-only). */
export function donationAmount(doc: Partial<DonationDocument>): number {
  if (donationType(doc) === 'in-kind') {
    const inKind = inKindInfo(doc)
    const declared = toNumber(inKind.totalValuation)
    if (declared > 0) return round2(declared)
    return computeInKindValuation(inKind.qty, inKind.unitValuation)
  }
  const gross = toNumber(doc.grossTotal)
  return round2(gross || toNumber(doc.netTotal))
}

/** qty × unit valuation, 2dp. Used by the form preview and the receipt. */
export function computeInKindValuation(qty: unknown, unitValuation: unknown): number {
  return round2(Math.max(0, toNumber(qty)) * Math.max(0, toNumber(unitValuation)))
}

export function approvalStatusOf(doc: Partial<DonationDocument>): DocApprovalStatus {
  return inList(doc.approval?.approvalStatus, DOC_APPROVAL_STATUSES, 'draft')
}

/** Normalise any API/cached document into the flat register row. */
export function toDonationRow(raw: unknown): DonationRow {
  const doc = (raw ?? {}) as Partial<DonationDocument> & Record<string, unknown>
  const party = doc.party
  const approval = doc.approval
  return {
    id: String(doc.id ?? ''),
    number: String(doc.number ?? ''),
    date: dateOnly(doc.date),
    donorId: relId(party),
    donorName: relName(party, ''),
    type: donationType(doc),
    category: donationCategory(doc),
    restriction: donationRestriction(doc),
    fundId: relId(doc.fund),
    fundName: relName(doc.fund, ''),
    projectRef: String(doc.projectRef ?? ''),
    programRef: String(doc.programRef ?? ''),
    purpose: String(doc.purpose ?? ''),
    paymentMethod: inList(doc.paymentMethod ?? (doc as { donationPaymentMethod?: unknown }).donationPaymentMethod, DONATION_PAYMENT_METHODS, 'bank'),
    referenceNo: String(doc.referenceNo ?? ''),
    amount: donationAmount(doc),
    status: String(doc.status ?? 'draft'),
    approvalStatus: approvalStatusOf(doc),
    narration: String(doc.narration ?? ''),
    reviewNote: String(approval?.rejectionReason ?? ''),
  }
}

/* ── Dynamic form derivation ────────────────────────────────────── */

export interface DonationFieldVisibility {
  /** Payment mode / settlement account / amount / reference. */
  showPayment: boolean
  /** In-kind contribution category picker. */
  showInKind: boolean
  showInKindItem: boolean
  showFixedAsset: boolean
  showInventory: boolean
  showService: boolean
  showEvidence: boolean
  /** Fund / project / program / purpose block (restricted donations). */
  showRestriction: boolean
  showProject: boolean
  showProgram: boolean
  showPurpose: boolean
}

export function donationFieldVisibility(
  type: DonationType,
  inKindCategory: InKindCategory | '' = '',
  restriction: DonationRestriction = 'unrestricted',
): DonationFieldVisibility {
  const kind = type === 'in-kind'
  const inventory = kind && (inKindCategory === 'inventory' || inKindCategory === 'consumable')
  return {
    showPayment: !kind,
    showInKind: kind,
    showInKindItem: inventory,
    showFixedAsset: kind && inKindCategory === 'fixed-asset',
    showInventory: inventory,
    showService: kind && inKindCategory === 'service',
    showEvidence: kind,
    showRestriction: restriction !== 'unrestricted',
    showProject: restriction === 'project',
    showProgram: restriction === 'program',
    showPurpose: restriction === 'purpose' || restriction === 'restricted' || restriction === 'endowment',
  }
}

/* ── Form draft validation + payload builder ────────────────────── */

export interface DonationDraft {
  donorId: string
  date: string
  dateBs?: string
  type: DonationType
  category: DonationCategory
  restriction: DonationRestriction
  fundId: string
  projectRef: string
  programRef: string
  purpose: string
  narration: string
  // monetary
  paymentMethod: DonationPaymentMethod | ''
  settlementAccount: string
  amount: string
  referenceNo: string
  // in-kind
  inKindCategory: InKindCategory | ''
  inKindItemId: string
  inKindDescription: string
  inKindQty: string
  inKindUnit: string
  inKindUnitValuation: string
  inKindValuationMethod: string
  inKindEvidenceId: string
  inKindWarehouse: string
  assetCategory: string
  usefulLifeYears: string
  residualValue: string
}

export type DonationFieldErrors = Partial<Record<keyof DonationDraft | 'fundId' | 'total', string>>

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Field-level validation, mirroring the server rules that the UX can check
 *  up front. The server remains authoritative. */
export function validateDonationDraft(draft: DonationDraft): DonationFieldErrors {
  const errors: DonationFieldErrors = {}
  if (!draft.donorId) errors.donorId = 'required'
  if (!ISO_DATE.test(draft.date)) errors.date = 'required'

  if (draft.type === 'monetary') {
    if (!(toNumber(draft.amount) > 0)) errors.amount = 'positive'
    if (!draft.paymentMethod) errors.paymentMethod = 'required'
    if (draft.paymentMethod && draft.paymentMethod !== 'cash' && !draft.settlementAccount) {
      errors.settlementAccount = 'required'
    }
    if (draft.paymentMethod === 'cheque' && !draft.referenceNo.trim()) {
      errors.referenceNo = 'required'
    }
  } else {
    if (!draft.inKindCategory) {
      errors.inKindCategory = 'required'
    } else {
      if (!draft.inKindDescription.trim()) errors.inKindDescription = 'required'
      if (!(toNumber(draft.inKindQty) > 0)) errors.inKindQty = 'positive'
      if (toNumber(draft.inKindUnitValuation) <= 0) errors.inKindUnitValuation = 'positive'
      if (!draft.inKindValuationMethod.trim()) errors.inKindValuationMethod = 'required'
      if (draft.inKindCategory === 'fixed-asset') {
        if (!draft.assetCategory.trim()) errors.assetCategory = 'required'
        if (!(toNumber(draft.usefulLifeYears) > 0)) errors.usefulLifeYears = 'positive'
        if (toNumber(draft.residualValue) < 0) errors.residualValue = 'invalid'
      }
      if (
        (draft.inKindCategory === 'inventory' || draft.inKindCategory === 'consumable') &&
        !draft.inKindItemId
      ) {
        errors.inKindItemId = 'required'
      }
    }
  }

  if (draft.restriction !== 'unrestricted') {
    if (!draft.fundId) errors.fundId = 'required'
    if (draft.restriction === 'project' && !draft.projectRef.trim()) errors.projectRef = 'required'
    if (draft.restriction === 'program' && !draft.programRef.trim()) errors.programRef = 'required'
    if (
      (draft.restriction === 'purpose' || draft.restriction === 'restricted') &&
      !draft.purpose.trim()
    ) {
      errors.purpose = 'required'
    }
  }
  return errors
}

/** Draft total shown in the live preview (2dp). */
export function draftTotal(draft: DonationDraft): number {
  if (draft.type === 'monetary') return round2(Math.max(0, toNumber(draft.amount)))
  return computeInKindValuation(draft.inKindQty, draft.inKindUnitValuation)
}

/**
 * Build the `POST /api/documents` body for a donation receipt.
 *
 * Field placement follows the Lead-confirmed contract: donor/date/payment/
 * restriction fields are top-level on the document, while type/category and
 * the in-kind block live under `donation`. Totals are supplied equal so a
 * draft can preview before posting; the server recomputes/validates on post.
 * `paymentMethod` is only sent for monetary donations (otherwise the server's
 * cash/bank resolution would be meaningless for a memo-only in-kind receipt).
 */
export function buildDonationBody(
  draft: DonationDraft,
  opts: { idempotencyKey: string; tenantId?: string | number | null; dateBs?: string },
): Record<string, unknown> {
  const monetary = draft.type === 'monetary'
  const restricted = draft.restriction !== 'unrestricted'
  const total = draftTotal(draft)
  const inKind: Record<string, unknown> | undefined = monetary
    ? undefined
    : {
        category: draft.inKindCategory || undefined,
        item: draft.inKindItemId ? Number(draft.inKindItemId) : undefined,
        description: draft.inKindDescription.trim(),
        qty: toNumber(draft.inKindQty),
        unit: draft.inKindUnit.trim() || undefined,
        unitValuation: toNumber(draft.inKindUnitValuation),
        totalValuation: total,
        valuationMethod: draft.inKindValuationMethod.trim(),
        evidence: draft.inKindEvidenceId ? Number(draft.inKindEvidenceId) : undefined,
        warehouse: draft.inKindWarehouse.trim() || undefined,
        assetCategory: draft.assetCategory.trim() || undefined,
        usefulLifeYears: draft.assetCategory ? toNumber(draft.usefulLifeYears) : undefined,
        residualValue: draft.assetCategory ? toNumber(draft.residualValue) : undefined,
      }

  const body: Record<string, unknown> = {
    docType: 'donation-receipt',
    date: draft.date,
    ...(draft.dateBs || opts.dateBs ? { dateBs: draft.dateBs || opts.dateBs } : {}),
    party: Number(draft.donorId),
    narration: draft.narration.trim() || undefined,
    restriction: draft.restriction,
    fund: restricted && draft.fundId ? Number(draft.fundId) : null,
    projectRef: restricted && draft.projectRef.trim() ? draft.projectRef.trim() : null,
    programRef: restricted && draft.programRef.trim() ? draft.programRef.trim() : null,
    purpose: restricted && draft.purpose.trim() ? draft.purpose.trim() : null,
    donation: {
      type: draft.type,
      category: draft.category,
      ...(inKind ? { inKind } : {}),
    },
    idempotencyKey: opts.idempotencyKey,
    netTotal: total,
    grossTotal: total,
  }

  if (monetary) {
    body.paymentMethod = draft.paymentMethod
    body.referenceNo = draft.referenceNo.trim() || undefined
    if (draft.settlementAccount) body.settlementAccount = Number(draft.settlementAccount)
  }
  if (opts.tenantId != null) body.tenant = opts.tenantId
  return body
}

/* ── Register filters + KPI math ───────────────────────────────── */

export interface DonationFilters {
  from?: string
  to?: string
  type?: DonationType | 'all'
  category?: DonationCategory | 'all'
  fundId?: string | 'all'
  restriction?: DonationRestriction | 'all'
  donorId?: string | 'all'
  /** documents.status filter (draft | posted | void). */
  status?: string
  approvalStatus?: DocApprovalStatus | 'all'
  query?: string
}

export function filterDonations(rows: DonationRow[], filters: DonationFilters): DonationRow[] {
  const q = (filters.query ?? '').trim().toLowerCase()
  return rows.filter((r) => {
    if (filters.from && r.date && r.date < filters.from) return false
    if (filters.to && r.date && r.date > filters.to) return false
    if (filters.type && filters.type !== 'all' && r.type !== filters.type) return false
    if (filters.category && filters.category !== 'all' && r.category !== filters.category) return false
    if (filters.fundId && filters.fundId !== 'all' && r.fundId !== filters.fundId) return false
    if (filters.restriction && filters.restriction !== 'all' && r.restriction !== filters.restriction) return false
    if (filters.donorId && filters.donorId !== 'all' && r.donorId !== filters.donorId) return false
    if (filters.status && filters.status !== 'all' && r.status !== filters.status) return false
    if (
      filters.approvalStatus &&
      filters.approvalStatus !== 'all' &&
      r.approvalStatus !== filters.approvalStatus
    ) {
      return false
    }
    if (q) {
      const hay = `${r.number} ${r.donorName} ${r.narration} ${r.referenceNo} ${r.fundName} ${r.projectRef ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export interface DonationKpis {
  /** Posted receipts only — the accounting view. */
  postedCount: number
  postedTotal: number
  monetary: number
  inKind: number
  restricted: number
  unrestricted: number
  donors: number
  /** Draft/submitted/approved pipeline (not yet posted). */
  pendingCount: number
  pendingTotal: number
  voidCount: number
}

export function donationKpis(rows: DonationRow[]): DonationKpis {
  const posted = rows.filter((r) => r.status === 'posted')
  const pending = rows.filter((r) => r.status !== 'posted' && r.status !== 'void')
  const sum = (list: DonationRow[], pred: (r: DonationRow) => boolean) =>
    round2(list.filter(pred).reduce((s, r) => s + r.amount, 0))
  return {
    postedCount: posted.length,
    postedTotal: sum(posted, () => true),
    monetary: sum(posted, (r) => r.type === 'monetary'),
    inKind: sum(posted, (r) => r.type === 'in-kind'),
    restricted: sum(posted, (r) => r.restriction !== 'unrestricted'),
    unrestricted: sum(posted, (r) => r.restriction === 'unrestricted'),
    donors: new Set(posted.map((r) => r.donorId).filter(Boolean)).size,
    pendingCount: pending.length,
    pendingTotal: sum(pending, () => true),
    voidCount: rows.filter((r) => r.status === 'void').length,
  }
}

export interface DonationGroup {
  key: string
  label: string
  count: number
  amount: number
}

/** Group posted rows by an arbitrary dimension (fund, restriction, type…).
 *  Returns entries sorted by amount desc, with the requested label lookup. */
export function groupDonationTotals(
  rows: DonationRow[],
  pick: (r: DonationRow) => string,
  labelOf: (key: string) => string = (k) => k,
  opts: { postedOnly?: boolean } = { postedOnly: true },
): DonationGroup[] {
  const map = new Map<string, DonationGroup>()
  for (const r of rows) {
    if (opts.postedOnly && r.status !== 'posted') continue
    const key = pick(r) || 'unspecified'
    const entry = map.get(key) ?? { key, label: labelOf(key), count: 0, amount: 0 }
    entry.count += 1
    entry.amount = round2(entry.amount + r.amount)
    map.set(key, entry)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
}

/* ── Approval lifecycle ────────────────────────────────────────── */

export interface ApprovalActionContext {
  /** BillingSettings.donationPolicy.donationApprovalEnabled — when off, drafts post directly. */
  approvalEnabled?: boolean
  canSubmit?: boolean
  canApprove?: boolean
  canPost?: boolean
  canReverse?: boolean
}

/** Actions the detail page may offer for the current document state.
 *  Mirrors the server state machine: only post/void change GL; the approval
 *  group is metadata that the server re-checks. */
export function availableDonationActions(
  row: Pick<DonationRow, 'status' | 'approvalStatus'>,
  ctx: ApprovalActionContext = {},
): DonationAction[] {
  const {
    approvalEnabled = false,
    canSubmit = true,
    canApprove = true,
    canPost = true,
    canReverse = true,
  } = ctx
  if (row.status === 'posted') return canReverse ? ['reverse'] : []
  if (row.status === 'void') return []
  if (!approvalEnabled) return canPost ? ['post'] : []

  switch (row.approvalStatus) {
    case 'draft':
      return canSubmit ? ['submit'] : []
    case 'submitted':
      return [
        ...(canApprove ? (['approve', 'reject'] as DonationAction[]) : []),
      ]
    case 'approved':
      return canPost ? ['post'] : []
    case 'rejected':
      return canSubmit ? ['submit'] : []
    default:
      return []
  }
}

/** Editable only while no GL exists yet (draft/rejected and not posted). */
export function donationIsEditable(row: Pick<DonationRow, 'status' | 'approvalStatus'>): boolean {
  if (row.status === 'posted' || row.status === 'void') return false
  return row.approvalStatus === 'draft' || row.approvalStatus === 'rejected'
}

/** Human status used by badges/tables: documents.status wins once posted. */
export function donationStatusLabel(row: Pick<DonationRow, 'status' | 'approvalStatus'>): string {
  if (row.status === 'posted') return 'posted'
  if (row.status === 'void') return 'void'
  return row.approvalStatus
}

/* ── Fund helpers (shared by Funds / FundLedger / FundUtilization) ── */

export interface FundRecord {
  id: number | string
  name: string
  code?: string
  restriction?: DonationRestriction
  fundType?: string
  description?: string
  purpose?: string
  startDate?: string | null
  endDate?: string | null
  incomeAccount?: number | { id: number; code?: string; name?: string } | null
  liabilityAccount?: number | { id: number; code?: string; name?: string } | null
  utilizationAccount?: number | { id: number; code?: string; name?: string } | null
  releaseAccount?: number | { id: number; code?: string; name?: string } | null
  bankAccount?: number | { id: number; code?: string; name?: string } | null
  status?: 'active' | 'closed'
  notes?: string
  tenant?: number | null
}

export interface FundBalance {
  fund?: FundRecord | null
  contributed: number
  utilised: number
  released: number
  adjustmentsIn?: number
  adjustmentsOut?: number
  balance: number
  asOf?: string
}

/** Normalise the `GET /api/funds/:id/balance` payload defensively. */
export function normaliseFundBalance(raw: unknown): FundBalance {
  const r = (raw ?? {}) as Record<string, unknown>
  const contributed = round2(toNumber(r.contributed))
  const utilised = round2(toNumber(r.utilised))
  const released = round2(toNumber(r.released))
  const balance = r.balance != null ? round2(toNumber(r.balance)) : round2(contributed - utilised - released)
  return {
    fund: (r.fund as FundRecord | null) ?? null,
    contributed,
    utilised,
    released,
    adjustmentsIn: round2(toNumber(r.adjustmentsIn)),
    adjustmentsOut: round2(toNumber(r.adjustmentsOut)),
    balance,
    asOf: r.asOf ? String(r.asOf) : undefined,
  }
}

/** Remaining amount available for utilisation (never negative). */
export function availableForUtilisation(balance: FundBalance): number {
  return round2(Math.max(0, balance.balance))
}

/** Client-side guard mirroring the server's over-utilisation rejection. */
export function validateUtilisation(amount: unknown, balance: FundBalance): string | null {
  const value = round2(toNumber(amount))
  if (!(value > 0)) return 'amount-positive'
  if (value > availableForUtilisation(balance)) return 'exceeds-balance'
  return null
}

export interface FundLedgerRow {
  id: string
  date: string
  dateBs?: string
  type: 'contribution' | 'utilisation' | 'release' | 'adjustment' | 'reversal'
  direction: 'in' | 'out'
  amount: number
  narration?: string
  source?: string
  runningBalance: number
}

/** Recompute running balances over a fund ledger response (server totals are
 *  authoritative; this keeps the table self-consistent when rows are cached). */
export function withRunningBalance(
  rows: Array<Omit<FundLedgerRow, 'runningBalance'>>,
  opening = 0,
): FundLedgerRow[] {
  let running = opening
  return rows.map((r) => {
    running = round2(running + (r.direction === 'in' ? r.amount : -r.amount))
    return { ...r, runningBalance: running }
  })
}

/** Normalise the fund ledger endpoint payload into typed rows. */
export function normaliseFundLedger(raw: unknown): { rows: FundLedgerRow[]; totals: Record<string, number> } {
  const r = (raw ?? {}) as Record<string, unknown>
  const list = Array.isArray(r.rows) ? r.rows : Array.isArray(raw) ? raw : []
  const rows = list.map((item) => {
    const row = item as Record<string, unknown>
    const direction = String(row.direction) === 'out' ? 'out' : 'in'
    return {
      id: String(row.id ?? ''),
      date: dateOnly(row.date),
      dateBs: row.dateBs ? String(row.dateBs) : undefined,
      type: inList(row.type, ['contribution', 'utilisation', 'release', 'adjustment', 'reversal'] as const, 'adjustment'),
      direction: direction as 'in' | 'out',
      amount: round2(toNumber(row.amount)),
      narration: row.narration ? String(row.narration) : undefined,
      source: row.source ? String(row.source) : undefined,
    }
  })
  const totals = (r.totals ?? {}) as Record<string, number>
  return { rows: withRunningBalance(rows), totals }
}

/* ── Donor master (parties filtered `donor = true`) ─────────────── */

export const DONOR_TYPES = ['individual', 'corporate', 'community', 'government', 'other'] as const
export type DonorType = (typeof DONOR_TYPES)[number]

export const DONOR_STATUSES = ['active', 'inactive', 'blocked'] as const
export type DonorStatus = (typeof DONOR_STATUSES)[number]

export interface Donor {
  id: number | string
  name: string
  donorCode?: string
  donorType?: DonorType
  contactPerson?: string
  country?: string
  pan?: string
  registrationNo?: string
  email?: string
  phone?: string
  address?: string
  donorSince?: string
  donorStatus?: DonorStatus
  notes?: string
  tenant?: number | null
}

/** Normalise a `parties` row (donor flag on) into the donor master shape. */
export function toDonor(raw: unknown): Donor {
  const p = (raw ?? {}) as Record<string, unknown>
  return {
    id: (p.id as number | string) ?? '',
    name: String(p.name ?? ''),
    donorCode: p.donorCode ? String(p.donorCode) : undefined,
    donorType: inList(p.donorType, DONOR_TYPES, 'individual'),
    contactPerson: p.contactPerson ? String(p.contactPerson) : undefined,
    country: p.country ? String(p.country) : undefined,
    pan: p.pan ? String(p.pan) : p.registrationNo ? String(p.registrationNo) : p.taxId ? String(p.taxId) : undefined,
    registrationNo: p.registrationNo ? String(p.registrationNo) : undefined,
    donorSince: p.donorSince ? String(p.donorSince) : undefined,
    email: p.email ? String(p.email) : undefined,
    phone: p.phone ? String(p.phone) : undefined,
    address: p.address ? String(p.address) : undefined,
    donorStatus: inList(p.donorStatus, DONOR_STATUSES, 'active'),
    notes: p.notes ? String(p.notes) : p.donorNotes ? String(p.donorNotes) : undefined,
    tenant: (p.tenant as number | null) ?? null,
  }
}
