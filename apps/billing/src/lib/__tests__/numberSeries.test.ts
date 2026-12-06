/**
 * Number series semantics — series number, incremental flag, status.
 *
 * Series Number is the floor automatic numbering may not go below (continue a
 * physical book at 501 without renumbering history). Incremental off means the
 * number is typed on the voucher; a disabled series stops issuing automatic
 * numbers altogether. The voucher form and Settings table both read these
 * helpers so the UI and the posting endpoint agree.
 */
import { describe, it, expect } from 'vitest'
import {
  nextSeriesNumber,
  pickGoverningSeries,
  seriesFloor,
  seriesNeedsManualNumber,
  seriesTenantKey,
} from '../numberSeries'
import type { DocSequence } from '../types'

function series(overrides: Partial<DocSequence> = {}): DocSequence {
  return {
    id: 1,
    key: 'sales-invoice:1:10',
    name: 'Sales Invoice',
    docType: 'sales-invoice',
    prefix: 'SI-',
    fiscalYearId: 1,
    lastNumber: 0,
    startNumber: 1,
    incremental: true,
    status: 'enabled',
    ...overrides,
  }
}

describe('seriesFloor', () => {
  it('defaults to 1 when the series number is missing or invalid', () => {
    expect(seriesFloor(null)).toBe(1)
    expect(seriesFloor({ startNumber: 0 })).toBe(1)
    expect(seriesFloor({ startNumber: -5 })).toBe(1)
    expect(seriesFloor({ startNumber: Number.NaN })).toBe(1)
  })

  it('returns the configured series number', () => {
    expect(seriesFloor({ startNumber: 501 })).toBe(501)
    expect(seriesFloor({ startNumber: 2.9 })).toBe(2)
  })
})

describe('nextSeriesNumber', () => {
  it('starts at the series number on a fresh series', () => {
    expect(nextSeriesNumber({ startNumber: 1, lastNumber: 0 })).toBe(1)
    expect(nextSeriesNumber({ startNumber: 501, lastNumber: 0 })).toBe(501)
  })

  it('advances one past the last used number', () => {
    expect(nextSeriesNumber({ startNumber: 1, lastNumber: 12 })).toBe(13)
    expect(nextSeriesNumber({ startNumber: 501, lastNumber: 505 })).toBe(506)
  })

  it('jumps forward when the series number is raised above the last used number', () => {
    expect(nextSeriesNumber({ startNumber: 500, lastNumber: 12 })).toBe(500)
    expect(nextSeriesNumber({ startNumber: 900, lastNumber: 505 })).toBe(900)
  })
})

describe('seriesNeedsManualNumber', () => {
  it('is false for a normal auto-numbered series', () => {
    expect(seriesNeedsManualNumber(series())).toBe(false)
    expect(seriesNeedsManualNumber(null)).toBe(false)
  })

  it('is true for a manual (non-incremental) series', () => {
    expect(seriesNeedsManualNumber(series({ incremental: false }))).toBe(true)
  })

  it('is true for a disabled series', () => {
    expect(seriesNeedsManualNumber(series({ status: 'disabled' }))).toBe(true)
    expect(seriesNeedsManualNumber(series({ status: 'disabled', incremental: false }))).toBe(true)
  })
})

describe('seriesTenantKey / pickGoverningSeries', () => {
  it('reads the branch id from either a raw id or a populated relation', () => {
    expect(seriesTenantKey({ tenant: 10 })).toBe('10')
    expect(seriesTenantKey({ tenant: { id: 10 } })).toBe('10')
    expect(seriesTenantKey({ tenant: null })).toBe('')
  })

  it('returns null when no series exists for the document type', () => {
    expect(pickGoverningSeries([series()], 'receipt-voucher', 10)).toBeNull()
    expect(pickGoverningSeries([], 'sales-invoice', 10)).toBeNull()
  })

  it("prefers the active branch's series over a company-wide one", () => {
    const branch = series({ id: 2, tenant: 10, startNumber: 501 })
    const global = series({ id: 3, tenant: null, startNumber: 1 })
    expect(pickGoverningSeries([global, branch], 'sales-invoice', 10)?.id).toBe(2)
    expect(pickGoverningSeries([global, branch], 'sales-invoice', 11)?.id).toBe(3)
  })

  it('falls back to any series for the type when neither branch nor global exist', () => {
    const other = series({ id: 4, tenant: 99 })
    expect(pickGoverningSeries([other], 'sales-invoice', 10)?.id).toBe(4)
  })
})
