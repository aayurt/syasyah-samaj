/**
 * Voucher number preview + type switcher filter.
 *
 * The Auto number field used to render `SI-...` because the preview state was
 * never populated. It now composes the number the server would assign:
 * `<prefix>-<BS fiscal year>-<serial>` (e.g. `SI-2081-82-0007`), where the
 * prefix comes from the canonical `@shared/transactionCatalog` and the serial
 * from the governing number series.
 *
 * The switcher must also only offer document types that have a posting flow:
 * the 13 registered-but-not-implemented types are number-series only.
 */
import { describe, it, expect } from 'vitest'
import { formatVoucherNumberPreview, isSelectableVoucherType } from './VoucherForm'
import { DOC_TYPE_LABELS, normalizeDocType } from '../lib/types'
import { SERIES_DOC_TYPE_OPTIONS, TRANSACTION_CATALOG } from '@shared/transactionCatalog'

const series = (overrides: { startNumber?: number; lastNumber?: number } = {}) => ({
  startNumber: 1,
  lastNumber: 0,
  ...overrides,
})

const implemented = TRANSACTION_CATALOG.filter((e) => e.implemented)
const planned = TRANSACTION_CATALOG.filter((e) => !e.implemented)

describe('formatVoucherNumberPreview', () => {
  it('composes prefix, BS fiscal year and a 4-digit serial', () => {
    expect(formatVoucherNumberPreview('sales-invoice', series(), '2081-82')).toBe('SI-2081-82-0001')
    expect(formatVoucherNumberPreview('journal-voucher', series(), '2081-82')).toBe('JV-2081-82-0001')
  })

  it('advances one past the last number the governing series issued', () => {
    expect(formatVoucherNumberPreview('sales-invoice', series({ lastNumber: 6 }), '2081-82')).toBe('SI-2081-82-0007')
    expect(formatVoucherNumberPreview('sales-invoice', series({ lastNumber: 999 }), '2081-82')).toBe('SI-2081-82-1000')
  })

  it('never goes below the series number', () => {
    expect(formatVoucherNumberPreview('sales-invoice', series({ startNumber: 501 }), '2081-82')).toBe('SI-2081-82-0501')
  })

  it('falls back to a fresh series when none is configured', () => {
    expect(formatVoucherNumberPreview('sales-invoice', null, '2081-82')).toBe('SI-2081-82-0001')
    expect(formatVoucherNumberPreview('sales-invoice', undefined, '2081-82')).toBe('SI-2081-82-0001')
  })

  it('uses the canonical catalog prefix for every registered type', () => {
    for (const entry of TRANSACTION_CATALOG) {
      expect(formatVoucherNumberPreview(entry.slug, series(), '2081-82')).toBe(
        `${entry.prefix}-2081-82-0001`,
      )
    }
  })

  it('resolves the legacy contra alias to the CV prefix', () => {
    expect(formatVoucherNumberPreview('contra-voucher', series(), '2081-82')).toBe('CV-2081-82-0001')
  })

  it('falls back to DOC for unknown types instead of rendering undefined', () => {
    expect(formatVoucherNumberPreview('not-a-doc-type', series(), '2081-82')).toBe('DOC-2081-82-0001')
  })

  it('sanitizes the fiscal-year label like the server does', () => {
    expect(formatVoucherNumberPreview('sales-invoice', series(), 'FY 2081/82')).toBe('SI-FY-2081-82-0001')
  })

  it('falls back to the AD year when the fiscal year has not loaded yet', () => {
    const adYear = String(new Date().getFullYear())
    expect(formatVoucherNumberPreview('sales-invoice', series(), null)).toBe(`SI-${adYear}-0001`)
  })
})

describe('isSelectableVoucherType', () => {
  it('offers implemented types the company enabled', () => {
    expect(isSelectableVoucherType('sales-invoice', () => true)).toBe(true)
    expect(isSelectableVoucherType('journal-voucher', () => true)).toBe(true)
  })

  it('respects the company transaction toggle', () => {
    expect(isSelectableVoucherType('sales-invoice', () => false)).toBe(false)
    expect(isSelectableVoucherType('sales-invoice', (dt) => dt === 'receipt-voucher')).toBe(false)
    expect(isSelectableVoucherType('receipt-voucher', (dt) => dt === 'receipt-voucher')).toBe(true)
  })

  it('never offers the 13 registered-but-unimplemented types, even when enabled', () => {
    expect(planned).toHaveLength(13)
    for (const entry of planned) {
      expect(isSelectableVoucherType(entry.slug, () => true)).toBe(false)
    }
  })

  it('agrees with the catalog for every entry', () => {
    for (const entry of TRANSACTION_CATALOG) {
      expect(isSelectableVoucherType(entry.slug, () => true)).toBe(entry.implemented)
    }
  })
})

describe('number-series document type options', () => {
  it('offers every registered type plus the legacy contra alias in Settings', () => {
    const values = SERIES_DOC_TYPE_OPTIONS.map((o) => o.value)
    for (const entry of TRANSACTION_CATALOG) {
      expect(values).toContain(entry.slug)
    }
    expect(values).toContain('contra-voucher')
    expect(values).toHaveLength(TRANSACTION_CATALOG.length + 1)
  })

  it('labels every catalog slug so the series table can name planned types', () => {
    for (const entry of TRANSACTION_CATALOG) {
      expect(DOC_TYPE_LABELS[entry.slug]).toBeTruthy()
    }
  })
})

describe('normalizeDocType', () => {
  it('accepts implemented types and legacy aliases', () => {
    expect(normalizeDocType('sales-invoice')).toBe('sales-invoice')
    expect(normalizeDocType('receipt')).toBe('receipt-voucher')
    expect(normalizeDocType('journal')).toBe('journal-voucher')
  })

  it('rejects planned types so a typed URL cannot open an unpostable form', () => {
    for (const entry of planned) {
      expect(normalizeDocType(entry.slug)).toBeNull()
    }
  })

  it('keeps rejecting unknown values', () => {
    expect(normalizeDocType('nope')).toBeNull()
    expect(normalizeDocType('')).toBeNull()
    expect(normalizeDocType(null)).toBeNull()
  })
})
