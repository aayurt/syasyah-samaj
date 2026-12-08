/**
 * Document-number composition.
 *
 * The default number reads `PREFIX-FISCAL_YEAR-SERIAL`:
 *
 *     JV-2082-83-0001
 *     SI-2082-83-0001
 *     SI-ISS-2082-83-0001   (the transaction code itself may contain a dash)
 *
 * — transaction code first, then the BS fiscal-year label, then the incremental
 * serial (four digits, growing past 9999 without truncation). The serial is
 * scoped per doc type + fiscal year + tenant and restarts each fiscal year.
 *
 * A number series may override the template (`{prefix}`, `{year}`, `{number}`).
 * Kept free of Payload imports so it can be unit tested directly.
 */

import { normalizePrefix, prefixFor } from '@/lib/transactionCatalog'

/** Default template: prefix, fiscal year, serial. */
export const DEFAULT_NUMBER_FORMAT = '{prefix}-{year}-{number}'

/**
 * The template the collection shipped with before numbering honoured it. It has
 * no separator between the prefix and the year, so it would render
 * `SI2082-830001`. A series row still holding it is upgraded on read, which
 * keeps numbering correct even on a database that has not run the migration.
 */
export const LEGACY_NUMBER_FORMAT = '{prefix}{year}-{number}'

/** Serial width; longer numbers are not truncated. */
export const SERIAL_WIDTH = 4

/**
 * Pick the template to render with. A blank template, the legacy template, or
 * one without `{number}` all fall back to the default — a missing serial would
 * make every document in a series share a number.
 */
export function normalizeNumberFormat(format: string | null | undefined): string {
  const value = String(format ?? '').trim()
  if (!value) return DEFAULT_NUMBER_FORMAT
  if (value === LEGACY_NUMBER_FORMAT) return DEFAULT_NUMBER_FORMAT
  if (!value.includes('{number}')) return DEFAULT_NUMBER_FORMAT
  return value
}

/**
 * Prefix to compose with: the series' own prefix wins (Settings → Number
 * series), otherwise the canonical transaction code. Trailing separators are
 * stripped so `'SI-'` and `'SI'` both yield `SI-2082-83-0001`, never
 * `SI--2082-83-0001`.
 */
export function resolveDocumentPrefix(
  seriesPrefix: string | null | undefined,
  docType: string,
): string {
  const fromSeries = normalizePrefix(seriesPrefix)
  if (fromSeries) return fromSeries
  return normalizePrefix(prefixFor(docType)) || 'DOC'
}

/**
 * Render a document number.
 *
 * `fyLabel` is the BS fiscal-year label (`2082-83`), not the AD year: the
 * fiscal year is a first-class segment and sequences restart with it.
 */
export function formatDocumentNumber(opts: {
  prefix: string
  fyLabel: string
  number: number
  format?: string | null
}): string {
  const prefix = normalizePrefix(opts.prefix) || 'DOC'
  const serial = String(Math.max(1, Math.trunc(opts.number))).padStart(SERIAL_WIDTH, '0')
  return normalizeNumberFormat(opts.format)
    .replace(/\{prefix\}/g, prefix)
    .replace(/\{year\}/g, opts.fyLabel)
    .replace(/\{number\}/g, serial)
}
