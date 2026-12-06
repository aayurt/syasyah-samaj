/**
 * Number-series posting rules.
 *
 * Series Number (start_number) is a floor applied in SQL — the next number is
 * `GREATEST(last_number + 1, start_number)` — while the incremental flag and
 * the enabled/disabled status decide *whether* posting may auto-number at all.
 * This file pins the decision half, which is pure and needs no database.
 */
import { decideDocumentNumber, type SeriesConfig } from './numberSeries'

const label = 'Payment Voucher'

function series(overrides: Partial<SeriesConfig> = {}): SeriesConfig {
  return { status: 'enabled', incremental: true, startNumber: 1, ...overrides }
}

describe('decideDocumentNumber', () => {
  it('auto-numbers when the series is enabled and incremental', () => {
    expect(decideDocumentNumber(series(), '', label)).toEqual({ use: 'auto' })
    // A stale number on the document must not win over automatic numbering.
    expect(decideDocumentNumber(series(), 'PV-2083-84-0009', label)).toEqual({ use: 'auto' })
  })

  it('auto-numbers when no series row exists (legacy behaviour)', () => {
    expect(decideDocumentNumber(null, '', label)).toEqual({ use: 'auto' })
  })

  it('keeps a typed number for a manual (non-incremental) series', () => {
    const manual = series({ incremental: false })
    expect(decideDocumentNumber(manual, '  PV-BOOK-101  ', label)).toEqual({
      use: 'manual',
      number: 'PV-BOOK-101',
    })
  })

  it('refuses to post a manual series without a typed number', () => {
    const decision = decideDocumentNumber(series({ incremental: false }), '', label)
    expect(decision.use).toBe('error')
    if (decision.use === 'error') {
      expect(decision.message).toContain('manual numbering')
      expect(decision.message).toContain(label)
    }
  })

  it('keeps a typed number for a disabled series', () => {
    const decision = decideDocumentNumber(series({ status: 'disabled' }), 'PV-501', label)
    expect(decision).toEqual({ use: 'manual', number: 'PV-501' })
  })

  it('refuses to auto-number a disabled series', () => {
    const decision = decideDocumentNumber(series({ status: 'disabled' }), '   ', label)
    expect(decision.use).toBe('error')
    if (decision.use === 'error') {
      expect(decision.message).toContain('disabled')
      expect(decision.message).toContain('Settings → Number series')
    }
  })

  it('treats a disabled series as disabled even when it is incremental', () => {
    const decision = decideDocumentNumber(series({ status: 'disabled', incremental: true }), '', label)
    expect(decision.use).toBe('error')
  })
})
