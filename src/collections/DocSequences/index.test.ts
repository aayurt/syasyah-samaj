/**
 * Regression tests for the document-type enums.
 *
 * The bug this pins
 * -----------------
 * `nextNumber()` (src/collections/Documents/index.ts) assigns every voucher
 * number by inserting a row into `doc_sequences` with the document's type in
 * the `doc_type` column. That column is the Postgres enum generated from
 * `DOC_TYPE_OPTIONS` in src/collections/DocSequences/index.ts.
 *
 * `DOC_TYPE_OPTIONS` did not list 'sales-order' or 'purchase-order', so the
 * enum did not have those values and confirming any order failed with:
 *
 *   invalid input value for enum enum_doc_sequences_doc_type: "sales-order"
 *
 * The fix has two halves that must stay in sync:
 *   1. DOC_TYPE_OPTIONS must contain every type the Documents collection can
 *      number, and
 *   2. the migration must add the missing values to existing databases.
 *
 * Pure config, no database required.
 */
import { DOC_TYPE_OPTIONS, DocSequences } from '@/collections/DocSequences'
import { SERIES_DOC_TYPE_OPTIONS } from '@/lib/transactionCatalog'

/** Document types the Documents collection supports. */
const DOCUMENT_TYPES = [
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
]

/** The values the enum had before the 2026-11-15 fix. */
const PRE_FIX_ENUM_VALUES = [
  'sales-invoice',
  'purchase-invoice',
  'receipt-voucher',
  'payment-voucher',
  'journal-voucher',
  'contra-voucher',
  'credit-note',
  'debit-note',
  'grn',
  'delivery-challan',
]

const optionValues = DOC_TYPE_OPTIONS.map((o) => o.value)

describe('doc_sequences doc_type enum', () => {
  it('includes every document type that can be numbered', () => {
    // Every doc type in the Documents collection must be assignable a number
    // series, otherwise nextNumber() fails with an enum violation.
    const missing = DOCUMENT_TYPES.filter((t) => !optionValues.includes(t))
    expect(missing).toEqual([])
  })

  it('includes the order types that the p4_orders migration forgot', () => {
    expect(optionValues).toContain('sales-order')
    expect(optionValues).toContain('purchase-order')
  })

  it('keeps every value the pre-fix enum had, so no existing row breaks', () => {
    const missing = PRE_FIX_ENUM_VALUES.filter((v) => !optionValues.includes(v))
    expect(missing).toEqual([])
  })

  it('has no duplicate values', () => {
    const seen = new Set<string>()
    const dupes: string[] = []
    for (const v of optionValues) {
      if (seen.has(v)) dupes.push(v)
      seen.add(v)
    }
    expect(dupes).toEqual([])
  })

  it('gives every option a human-readable label', () => {
    for (const o of DOC_TYPE_OPTIONS) {
      expect(typeof o.label).toBe('string')
      expect(o.label.length).toBeGreaterThan(0)
    }
  })

  it('wires the full catalog into the docType field of the collection', () => {
    const docTypeField = DocSequences.fields.find(
      (f) => (f as { name?: string }).name === 'docType',
    ) as { options?: unknown }
    expect(docTypeField).toBeDefined()
    // The series enum is the canonical catalog, which is a superset of the
    // document types: the transactions registered ahead of their posting flow
    // can own a series too.
    expect(docTypeField.options).toBe(SERIES_DOC_TYPE_OPTIONS)
  })
})

describe('series catalog coverage', () => {
  const seriesValues = SERIES_DOC_TYPE_OPTIONS.map((o) => o.value)

  it('offers every implemented document type', () => {
    const missing = DOC_TYPE_OPTIONS.map((o) => o.value).filter(
      (v) => !seriesValues.includes(v),
    )
    expect(missing).toEqual([])
  })

  it('registers the transactions that were missing from the series list', () => {
    for (const value of [
      'purchase-return',
      'sales-return',
      'expense-voucher',
      'bank-payment',
      'bank-receipt',
      'bank-transfer',
      'opening-balance',
      'fixed-asset-acquisition',
      'asset-disposal',
      'depreciation-journal',
      'stock-adjustment',
      'stock-transfer',
      'stock-issue',
    ]) {
      expect(seriesValues).toContain(value)
    }
  })

  it('has no duplicate series values', () => {
    expect(new Set(seriesValues).size).toBe(seriesValues.length)
  })
})

describe('series write hook', () => {
  const beforeValidate = DocSequences.hooks?.beforeValidate?.[0] as unknown as (args: {
    data: Record<string, unknown>
    operation: 'create' | 'update'
    req?: unknown
  }) => Record<string, unknown>

  it('coerces a numeric-string tenant to a number', () => {
    // POST /api/sync forwards the active company id as a header string, and
    // Payload's relationship validation rejects it with
    // "invalid relationships: 694 0" — which made a series created from
    // Settings silently never persist.
    const out = beforeValidate({
      data: { docType: 'payment-voucher', tenant: '694' },
      operation: 'create',
      req: { user: null },
    })
    expect(out.tenant).toBe(694)
  })

  it('leaves a numeric tenant and a populated relation untouched', () => {
    const numeric = beforeValidate({
      data: { docType: 'payment-voucher', tenant: 694 },
      operation: 'create',
      req: { user: null },
    })
    expect(numeric.tenant).toBe(694)

    const populated = beforeValidate({
      data: { docType: 'payment-voucher', tenant: { id: 694 } },
      operation: 'create',
      req: { user: null },
    })
    expect(populated.tenant).toEqual({ id: 694 })
  })

  it('builds the key from doc type, fiscal year and company', () => {
    const withFy = beforeValidate({
      data: { docType: 'sales-invoice', fiscalYear: 1157, tenant: 694 },
      operation: 'create',
      req: { user: null },
    })
    expect(withFy.key).toBe('sales-invoice:1157:694')

    const companyWide = beforeValidate({
      data: { docType: 'sales-invoice', tenant: 694 },
      operation: 'create',
      req: { user: null },
    })
    expect(companyWide.key).toBe('sales-invoice:default:694')
  })
})
