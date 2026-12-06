import type { DocSequence } from './types'

/**
 * Number-series helpers shared by Settings and the voucher form.
 *
 * A series (Settings → Number series) carries three controls:
 *   • startNumber — the series number: the floor automatic numbering may not
 *     go below, so a company can continue a physical book at 501.
 *   • incremental — true: each document takes the next number automatically;
 *     false: the number is typed on the voucher (manual series).
 *   • status — 'disabled' retires a series: it stops issuing automatic numbers.
 *
 * The posting endpoint enforces the same rules; these helpers only decide what
 * the UI shows and defaults to.
 */

/** Owning branch id of a series, '' for a company-wide series. */
export function seriesTenantKey(series: Pick<DocSequence, 'tenant'>): string {
  const tenant = series.tenant
  if (tenant == null) return ''
  if (typeof tenant === 'object') return String(tenant.id ?? '')
  return String(tenant)
}

/**
 * The series that governs numbering for a document type.
 *
 * Prefers the row for the active branch, falls back to the company-wide series
 * (no tenant), then to any series for the type.
 */
export function pickGoverningSeries(
  series: DocSequence[],
  docType: string,
  tenantId?: number | string | null,
): DocSequence | null {
  const forType = series.filter((s) => s.docType === docType)
  if (forType.length === 0) return null
  const tenantKey = tenantId == null ? '' : String(tenantId)
  return (
    forType.find((s) => seriesTenantKey(s) === tenantKey) ??
    forType.find((s) => seriesTenantKey(s) === '') ??
    forType[0] ??
    null
  )
}

/**
 * True when the user must type the document number: a disabled series issues
 * no automatic numbers, and a non-incremental series is manual by definition.
 */
export function seriesNeedsManualNumber(
  series: Pick<DocSequence, 'incremental' | 'status'> | null | undefined,
): boolean {
  if (!series) return false
  return series.status === 'disabled' || series.incremental === false
}

/** Series floor — the lowest number the series may issue. */
export function seriesFloor(series: Pick<DocSequence, 'startNumber'> | null | undefined): number {
  const start = Number(series?.startNumber ?? 1)
  return Number.isFinite(start) && start >= 1 ? Math.floor(start) : 1
}

/**
 * The next number this series would issue: one past the last used number, but
 * never below the series number (a series moved forward to 501 skips ahead).
 */
export function nextSeriesNumber(
  series: Pick<DocSequence, 'startNumber' | 'lastNumber'> | null | undefined,
): number {
  const last = Number(series?.lastNumber ?? 0)
  const lastPlusOne = Number.isFinite(last) && last > 0 ? Math.floor(last) + 1 : 1
  return Math.max(lastPlusOne, seriesFloor(series))
}
