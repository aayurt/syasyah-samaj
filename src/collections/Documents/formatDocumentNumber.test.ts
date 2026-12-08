/**
 * Document-number composition: `<PREFIX>-<BS_FISCAL_YEAR>-<SERIAL>`.
 *
 * The user-facing contract: the transaction code comes first, then the fiscal
 * year, then the incremental serial — `JV-2082-83-0001`, `SI-ISS-2082-83-0001`.
 */
import {
  DEFAULT_NUMBER_FORMAT,
  LEGACY_NUMBER_FORMAT,
  formatDocumentNumber,
  normalizeNumberFormat,
  resolveDocumentPrefix,
} from '@/collections/Documents/formatDocumentNumber'
import {
  TRANSACTION_CATALOG,
  normalizePrefix,
  prefixFor,
} from '@/lib/transactionCatalog'

describe('formatDocumentNumber', () => {
  it('renders prefix, fiscal year and a 4-digit serial', () => {
    expect(
      formatDocumentNumber({ prefix: 'JV', fyLabel: '2082-83', number: 1 }),
    ).toBe('JV-2082-83-0001')
  })

  it('keeps a prefix that itself contains a dash', () => {
    expect(
      formatDocumentNumber({ prefix: 'SI-ISS', fyLabel: '2082-83', number: 1 }),
    ).toBe('SI-ISS-2082-83-0001')
  })

  it('never double-dashes a prefix that ends in a separator', () => {
    expect(
      formatDocumentNumber({ prefix: 'SI-', fyLabel: '2082-83', number: 7 }),
    ).toBe('SI-2082-83-0007')
    expect(
      formatDocumentNumber({ prefix: ' si ', fyLabel: '2082-83', number: 7 }),
    ).toBe('SI-2082-83-0007')
  })

  it('pads to four digits and keeps growing past 9999', () => {
    expect(formatDocumentNumber({ prefix: 'RV', fyLabel: '2082-83', number: 42 })).toBe(
      'RV-2082-83-0042',
    )
    expect(
      formatDocumentNumber({ prefix: 'RV', fyLabel: '2082-83', number: 9999 }),
    ).toBe('RV-2082-83-9999')
    expect(
      formatDocumentNumber({ prefix: 'RV', fyLabel: '2082-83', number: 10000 }),
    ).toBe('RV-2082-83-10000')
  })

  it('honours a custom template from Settings → Number series', () => {
    expect(
      formatDocumentNumber({
        prefix: 'SI',
        fyLabel: '2082-83',
        number: 3,
        format: 'INV/{year}/{number}',
      }),
    ).toBe('INV/2082-83/0003')
  })

  it('upgrades the legacy template that omitted the separator dash', () => {
    // The column default used to be `{prefix}{year}-{number}`, which would have
    // rendered `SI2082-830001` now that the template is honoured.
    expect(
      formatDocumentNumber({
        prefix: 'SI',
        fyLabel: '2082-83',
        number: 1,
        format: LEGACY_NUMBER_FORMAT,
      }),
    ).toBe('SI-2082-83-0001')
  })

  it('falls back to the default when the template has no serial', () => {
    expect(
      formatDocumentNumber({
        prefix: 'SI',
        fyLabel: '2082-83',
        number: 1,
        format: '{prefix}-{year}',
      }),
    ).toBe('SI-2082-83-0001')
  })

  it('normalises a blank or missing template', () => {
    expect(normalizeNumberFormat(null)).toBe(DEFAULT_NUMBER_FORMAT)
    expect(normalizeNumberFormat('   ')).toBe(DEFAULT_NUMBER_FORMAT)
    expect(normalizeNumberFormat('{number}')).toBe('{number}')
  })
})

describe('resolveDocumentPrefix', () => {
  it('lets the number series prefix win over the catalog', () => {
    expect(resolveDocumentPrefix('SINV', 'sales-invoice')).toBe('SINV')
    expect(resolveDocumentPrefix('SINV-', 'sales-invoice')).toBe('SINV')
  })

  it('falls back to the canonical transaction code when the series is blank', () => {
    expect(resolveDocumentPrefix(null, 'sales-invoice')).toBe('SI')
    expect(resolveDocumentPrefix('', 'journal-voucher')).toBe('JV')
    expect(resolveDocumentPrefix('  ', 'petty-cash-voucher')).toBe('PCV')
  })

  it('resolves the legacy contra slug to the contra prefix', () => {
    expect(resolveDocumentPrefix(null, 'contra-voucher')).toBe('CV')
    expect(resolveDocumentPrefix(null, 'contra')).toBe('CV')
  })

  it('never returns an empty prefix for an unknown type', () => {
    expect(resolveDocumentPrefix(null, 'not-a-real-type')).toBe('DOC')
    expect(resolveDocumentPrefix('   ', 'not-a-real-type')).toBe('DOC')
  })
})

describe('transaction catalog', () => {
  it('carries the transaction codes the books use', () => {
    const expected: Record<string, string> = {
      'journal-voucher': 'JV',
      'payment-voucher': 'PV',
      'receipt-voucher': 'RV',
      contra: 'CV',
      'purchase-invoice': 'PI',
      'sales-invoice': 'SI',
      'purchase-return': 'PR',
      'sales-return': 'SR',
      'debit-note': 'DN',
      'credit-note': 'CN',
      'expense-voucher': 'EV',
      'petty-cash-voucher': 'PCV',
      'bank-payment': 'BP',
      'bank-receipt': 'BR',
      'bank-transfer': 'BT',
      'opening-balance': 'OB',
      'fixed-asset-acquisition': 'FAA',
      'asset-disposal': 'AD',
      'depreciation-journal': 'DEP',
      'stock-adjustment': 'SA',
      grn: 'GRN',
      'stock-transfer': 'ST',
      'stock-issue': 'SI-ISS',
    }
    for (const [slug, prefix] of Object.entries(expected)) {
      expect(prefixFor(slug)).toBe(prefix)
    }
  })

  it('has unique slugs and unique prefixes', () => {
    const slugs = TRANSACTION_CATALOG.map((e) => e.slug)
    const prefixes = TRANSACTION_CATALOG.map((e) => e.prefix)
    expect(new Set(slugs).size).toBe(slugs.length)
    expect(new Set(prefixes).size).toBe(prefixes.length)
  })

  it('stores prefixes without a trailing separator', () => {
    for (const entry of TRANSACTION_CATALOG) {
      expect(normalizePrefix(entry.prefix)).toBe(entry.prefix)
      expect(entry.prefix).not.toMatch(/[- ]$/)
    }
  })

  it('keeps the previously shipped prefixes for non-requested types', () => {
    // These types predate the numbering request; their codes must not change.
    expect(prefixFor('sales-quote')).toBe('SQ')
    expect(prefixFor('sales-order')).toBe('SO')
    expect(prefixFor('purchase-order')).toBe('PO')
    expect(prefixFor('delivery-challan')).toBe('DC')
    expect(prefixFor('membership-receipt')).toBe('MR')
    expect(prefixFor('donation-receipt')).toBe('DON')
  })
})
