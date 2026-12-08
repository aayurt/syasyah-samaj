/**
 * Number-series rules for document posting.
 *
 * Kept free of Payload imports so it can be unit tested directly.
 *
 * A series (Settings → Number series) carries three controls:
 *   • startNumber — the series number: the floor automatic numbering may not go
 *     below, so a company can continue a physical book at 501.
 *   • incremental — true: each document takes the next number automatically;
 *     false: the number is typed on the voucher (manual series).
 *   • status — 'disabled' retires a series: it stops issuing automatic numbers.
 */

/** Number-series configuration as stored on `doc-sequences`. */
export type SeriesConfig = {
  status: 'enabled' | 'disabled'
  incremental: boolean
  startNumber: number
  /**
   * Prefix configured in Settings → Number series (`SI`, `SI-`, …). When blank
   * the canonical transaction code from `@/lib/transactionCatalog` is used.
   */
  prefix?: string | null
  /** Number template (`{prefix}-{year}-{number}`); blank means the default. */
  format?: string | null
}

/** How the document number is decided when a document is posted. */
export type DocumentNumberDecision =
  | { use: 'auto' }
  | { use: 'manual'; number: string }
  | { use: 'error'; message: string }

/**
 * Decide whether posting assigns the next series number or keeps the number
 * typed on the voucher.
 *
 *   • enabled + incremental (default) → auto number.
 *   • disabled series → no automatic numbers; a typed number is kept, otherwise
 *     posting fails with a message naming the series and where to change it.
 *   • incremental off (manual series) → the number must be typed.
 */
export function decideDocumentNumber(
  series: SeriesConfig | null,
  typedNumber: string,
  label: string,
): DocumentNumberDecision {
  const typed = typedNumber.trim()
  if (series && series.status === 'disabled') {
    if (!typed) {
      return {
        use: 'error',
        message: `The number series for ${label} is disabled — enable it in Settings → Number series, or switch the voucher to Manual and type the document number.`,
      }
    }
    return { use: 'manual', number: typed }
  }
  if (series && series.incremental === false) {
    if (!typed) {
      return {
        use: 'error',
        message: `The number series for ${label} uses manual numbering — switch the voucher number to Manual and type it before posting.`,
      }
    }
    return { use: 'manual', number: typed }
  }
  return { use: 'auto' }
}
