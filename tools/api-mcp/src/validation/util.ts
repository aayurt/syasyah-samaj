/**
 * Pure helpers for the independent validation engine.
 *
 * Nothing in `src/validation/` imports application code: every value the
 * engine reasons about is either raw API data normalised here or a number
 * recomputed from it using accounting definitions.
 */

/** Monetary comparison tolerance used everywhere unless a check states otherwise. */
export const TOLERANCE = 0.01

/** Tolerant numeric coercion: handles nulls, blank strings, "1,234.50", decimal strings. */
export function toNum(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') {
    const cleaned = value.replace(/[\s,]/g, '').replace(/[^\d.eE+-]/g, '')
    if (cleaned === '' || cleaned === '-' || cleaned === '+') return 0
    const parsed = Number(cleaned)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

/** Round for display/comparison. Negative zero is normalised to 0. */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  const sign = value < 0 ? -1 : 1
  const rounded = (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

export function moneyEquals(a: number, b: number, tolerance = TOLERANCE): boolean {
  return Math.abs(a - b) <= tolerance
}

/** Normalise any date-ish value to a full ISO timestamp, or null when invalid. */
export function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (typeof value === 'number') {
    const fromNumber = new Date(value)
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber.toISOString()
  }
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dateOnly) {
    const d = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

/** YYYY-MM-DD prefix of an ISO timestamp (safe for lexicographic date comparison). */
export function dateOnly(iso: string | null | undefined): string {
  return (iso ?? '').slice(0, 10)
}

export interface NormalisedRange {
  from: string | null
  to: string | null
}

/** Normalise a caller-supplied range (date-only strings are accepted). */
export function normaliseRange(range: { from?: string; to?: string } | undefined): NormalisedRange {
  return {
    from: range?.from ? dateOnly(toIsoDate(range.from) ?? range.from) : null,
    to: range?.to ? dateOnly(toIsoDate(range.to) ?? range.to) : null,
  }
}

/** True when the date falls inside the inclusive range (date granularity). */
export function dateInRange(iso: string | null | undefined, range: NormalisedRange): boolean {
  const day = dateOnly(iso)
  if (!day) return false
  if (range.from && day < range.from) return false
  if (range.to && day > range.to) return false
  return true
}

/**
 * Extract an id from a Payload relationship value. Depth-0 responses give ids
 * (number|string); deeper responses give `{ id }` objects.
 */
export function refId(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim()
  if (typeof value === 'object') {
    const id = (value as Record<string, unknown>).id
    if (id !== null && id !== undefined && (typeof id === 'string' || typeof id === 'number')) {
      return String(id)
    }
  }
  return null
}

/** Whole calendar months between two ISO dates (from <= to), never negative. */
export function wholeMonths(fromIso: string | null, toIso: string | null): number {
  if (!fromIso || !toIso) return 0
  const from = new Date(fromIso)
  const to = new Date(toIso)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth())
  if (to.getUTCDate() < from.getUTCDate()) months -= 1
  return Math.max(0, months)
}

/** Inclusive day count between two ISO dates, never negative. */
export function daysBetween(fromIso: string | null, toIso: string | null): number {
  if (!fromIso || !toIso) return 0
  const from = new Date(dateOnly(fromIso) + 'T00:00:00.000Z')
  const to = new Date(dateOnly(toIso) + 'T00:00:00.000Z')
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000))
}

/** Add whole months to an ISO date (UTC, clamped to month end). */
export function addMonths(iso: string, months: number): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const day = d.getUTCDate()
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target.toISOString()
}

export function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a >= b ? a : b
}

export function minIso(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a <= b ? a : b
}

/** Signed balance helper: debit-positive for debit-normal accounts, credit-positive otherwise. */
export function naturalBalance(normalBalance: string | null | undefined, debit: number, credit: number, type?: string): number {
  const normal = (normalBalance ?? defaultNormalForType(type) ?? 'debit').toLowerCase()
  return normal === 'credit' ? round2(credit - debit) : round2(debit - credit)
}

export function defaultNormalForType(type?: string | null): 'debit' | 'credit' | null {
  switch ((type ?? '').toLowerCase()) {
    case 'asset':
    case 'expense':
      return 'debit'
    case 'liability':
    case 'equity':
    case 'income':
      return 'credit'
    default:
      return null
  }
}

/** Stable account-code sort (numeric aware: "1001" < "1010" < "OBI-A1"). */
export function compareCode(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
}

/** Sum a list of numbers, rounded once at the end. */
export function sum(values: Iterable<number>): number {
  let total = 0
  for (const value of values) total += value
  return round2(total)
}

/** First `limit` values of an array plus a marker of how many were omitted. */
export function preview<T>(values: T[], limit = 10): { items: T[]; omitted: number } {
  return { items: values.slice(0, limit), omitted: Math.max(0, values.length - limit) }
}
