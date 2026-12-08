/**
 * Canonical transaction-code (document-number prefix) catalog.
 *
 * ONE table drives document numbering across the app:
 *
 *   • the server's `nextNumber()` falls back to this prefix when a number
 *     series does not set one (Settings → Number series always wins),
 *   • Settings → Number series lists these document types so a series can be
 *     created for any of them,
 *   • the document number is `<PREFIX>-<BS_FISCAL_YEAR>-<SERIAL>`, e.g.
 *     `SI-2082-83-0001` — the transaction code first, then the fiscal year,
 *     then the incremental serial that restarts each fiscal year.
 *
 * `implemented: false` means the transaction is registered for numbering only:
 * a series can be pre-created, but no document of that type can be posted yet
 * (the `documents.doc_type` enum deliberately does not include it, so a
 * half-built posting path can never be reached).
 *
 * The billing SPA (`apps/billing`) imports this module directly through its
 * `@shared/*` alias (`@shared/transactionCatalog` → `src/lib/*`), so there is
 * no mirrored copy to keep in sync — edit this file and both sides change.
 */

/** Where a transaction surfaces in the voucher picker. */
export type TransactionCategory = 'sales' | 'purchase' | 'cash' | 'journal' | 'stock'

export interface TransactionCatalogEntry {
  /** Document-type slug stored on `documents.doc_type`. */
  slug: string
  /** Human label shown in Settings → Number series. */
  label: string
  /** Document-number prefix, e.g. `SI`, `CV`, `SI-ISS`. No trailing dash. */
  prefix: string
  /** False: registered for numbering only — no posting flow yet. */
  implemented: boolean
  category: TransactionCategory
}

/**
 * The default document-number prefixes, in display order.
 *
 * Codes follow the accounting book: JV, PV, RV, CV, PI, SI, PR, SR, DN, CN, EV,
 * PCV, BP, BR, BT, OB, FAA, AD, DEP, SA, GRN, ST, SI-ISS.
 */
export const TRANSACTION_CATALOG: readonly TransactionCatalogEntry[] = [
  // ── Implemented document types ────────────────────────────────────────────
  { slug: 'journal-voucher', label: 'Journal Voucher', prefix: 'JV', implemented: true, category: 'journal' },
  { slug: 'payment-voucher', label: 'Payment Voucher', prefix: 'PV', implemented: true, category: 'cash' },
  { slug: 'receipt-voucher', label: 'Receipt Voucher', prefix: 'RV', implemented: true, category: 'cash' },
  { slug: 'contra', label: 'Contra Voucher', prefix: 'CV', implemented: true, category: 'cash' },
  { slug: 'purchase-invoice', label: 'Purchase Invoice', prefix: 'PI', implemented: true, category: 'purchase' },
  { slug: 'sales-invoice', label: 'Sales Invoice', prefix: 'SI', implemented: true, category: 'sales' },
  { slug: 'debit-note', label: 'Debit Note', prefix: 'DN', implemented: true, category: 'purchase' },
  { slug: 'credit-note', label: 'Credit Note', prefix: 'CN', implemented: true, category: 'sales' },
  { slug: 'petty-cash-voucher', label: 'Petty Cash Voucher', prefix: 'PCV', implemented: true, category: 'cash' },
  { slug: 'grn', label: 'Goods Receipt Note', prefix: 'GRN', implemented: true, category: 'stock' },
  { slug: 'sales-quote', label: 'Sales Quote', prefix: 'SQ', implemented: true, category: 'sales' },
  { slug: 'sales-order', label: 'Sales Order', prefix: 'SO', implemented: true, category: 'sales' },
  { slug: 'purchase-order', label: 'Purchase Order', prefix: 'PO', implemented: true, category: 'purchase' },
  { slug: 'delivery-challan', label: 'Delivery Challan', prefix: 'DC', implemented: true, category: 'stock' },
  { slug: 'membership-receipt', label: 'Membership Receipt', prefix: 'MR', implemented: true, category: 'sales' },
  { slug: 'donation-receipt', label: 'Donation Receipt', prefix: 'DON', implemented: true, category: 'sales' },

  // ── Registered for numbering only (no posting flow yet) ───────────────────
  { slug: 'purchase-return', label: 'Purchase Return', prefix: 'PR', implemented: false, category: 'purchase' },
  { slug: 'sales-return', label: 'Sales Return', prefix: 'SR', implemented: false, category: 'sales' },
  { slug: 'expense-voucher', label: 'Expense Voucher', prefix: 'EV', implemented: false, category: 'journal' },
  { slug: 'bank-payment', label: 'Bank Payment', prefix: 'BP', implemented: false, category: 'cash' },
  { slug: 'bank-receipt', label: 'Bank Receipt', prefix: 'BR', implemented: false, category: 'cash' },
  { slug: 'bank-transfer', label: 'Bank Transfer', prefix: 'BT', implemented: false, category: 'cash' },
  { slug: 'opening-balance', label: 'Opening Balance', prefix: 'OB', implemented: false, category: 'journal' },
  { slug: 'fixed-asset-acquisition', label: 'Fixed Asset Acquisition', prefix: 'FAA', implemented: false, category: 'journal' },
  { slug: 'asset-disposal', label: 'Asset Disposal', prefix: 'AD', implemented: false, category: 'journal' },
  { slug: 'depreciation-journal', label: 'Depreciation Journal', prefix: 'DEP', implemented: false, category: 'journal' },
  { slug: 'stock-adjustment', label: 'Stock Adjustment', prefix: 'SA', implemented: false, category: 'stock' },
  { slug: 'stock-transfer', label: 'Stock Transfer', prefix: 'ST', implemented: false, category: 'stock' },
  { slug: 'stock-issue', label: 'Stock Issue', prefix: 'SI-ISS', implemented: false, category: 'stock' },
]

/**
 * Legacy series slug kept so number series a user already created against it
 * keep working. Documents use `contra`.
 */
export const LEGACY_CONTRA_SLUG = 'contra-voucher'

const BY_SLUG = new Map(TRANSACTION_CATALOG.map((entry) => [entry.slug, entry]))

/** Catalog entry for a slug, resolving the legacy contra alias. */
export function transactionEntry(slug: string | null | undefined): TransactionCatalogEntry | undefined {
  if (!slug) return undefined
  const key = slug === LEGACY_CONTRA_SLUG ? 'contra' : slug
  return BY_SLUG.get(key)
}

/**
 * Default prefix for a document type. `'DOC'` is the last-resort fallback so an
 * unknown slug still produces a well-formed number instead of `undefined-…`.
 */
export function prefixFor(slug: string | null | undefined): string {
  return transactionEntry(slug)?.prefix ?? 'DOC'
}

/** True when the type has a posting flow (and may be offered in the voucher form). */
export function isImplementedType(slug: string | null | undefined): boolean {
  return transactionEntry(slug)?.implemented === true
}

/**
 * Normalize a user-supplied prefix: upper-case, trimmed, and with any trailing
 * separators removed. Number composition adds exactly one `-` between segments,
 * so `'SI-'`, `'si '` and `'SI'` must all become `SI` — otherwise the voucher
 * reads `SI--2082-83-0001`.
 */
export function normalizePrefix(prefix: string | null | undefined): string {
  return String(prefix ?? '')
    .trim()
    .toUpperCase()
    .replace(/[-\s]+$/, '')
}

/**
 * Document types a number series may be created for: every catalog entry, plus
 * the legacy contra alias. Order matches the catalog; unknown types are not
 * offered.
 */
export const SERIES_DOC_TYPE_OPTIONS: { label: string; value: string }[] = [
  ...TRANSACTION_CATALOG.map((entry) => ({ label: entry.label, value: entry.slug })),
  { label: 'Contra Voucher (legacy)', value: LEGACY_CONTRA_SLUG },
]
