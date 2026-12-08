/**
 * Fiscal year label helpers — server-side BS identity for fiscal years.
 *
 * Once `fiscal_years.bs_year` is populated, the canonical BS label and the
 * fiscal-year's BS identity are derived from `bs_year` instead of being guessed
 * from the AD start date.
 */

export type BsYearLabel = `${number}-${number}`

/**
 * Build the canonical fiscal-year label from the stored BS year.
 *
 * Label form is `YYYY-YY` where the second part is the *next* BS year's last
 * two digits, matching the app's existing label convention (e.g. `2083-84`).
 */
export function labelFromBsYear(bsYear: number): BsYearLabel | '' {
  if (!Number.isFinite(bsYear) || bsYear < 2000 || bsYear > 2090) return ''
  return `${bsYear}-${String((bsYear + 1) % 100).padStart(2, '0')}` as BsYearLabel
}

/**
 * Derive the BS year best-fit from an AD start date.
 *
 * This is a *migration backfill helper* and a *create-path fallback only when
 * the request did not supply `bs_year`*. It is intentionally conservative: it
 * returns the BS year of the start date's BS calendar year, never a year
 * inferred from the label text.
 */
export function bsYearFromAdStart(adStart: string | Date): number {
  // Accept a date-only string, a full ISO timestamp, or a Date. Appending the
  // time suffix unconditionally used to turn full ISO inputs into Invalid Date
  // (and therefore into bs_year 0).
  const d =
    typeof adStart === 'string'
      ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(adStart) ? `${adStart}T00:00:00` : adStart)
      : adStart
  if (isNaN(d.getTime())) return 0
  const yr = d.getFullYear()
  // Nepali fiscal years start in Shrawan: AD start year Y is BS year Y + 57
  // (e.g. 2024-07 → 2081 BS, 2026-07 → 2083 BS).
  return yr + 57
}

// Legacy fallback used only when no bs_year is stored and no usable AD start date.
// Prefer promoting the stored bs_year field in real code over using this.
export function adYearLabel(adDate: string | Date): string {
  const d = typeof adDate === 'string' ? new Date(adDate) : adDate
  if (isNaN(d.getTime())) return ''
  const yr = d.getFullYear()
  return `${yr}-${String((yr + 1) % 100).padStart(2, '0')}`
}