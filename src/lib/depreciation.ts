/**
 * Fixed-asset and intangible depreciation engine (pure).
 *
 * This module is deliberately Payload/React/Node-free so the same arithmetic is
 * used by:
 *   - the API-MCP validation toolkit,
 *   - root Jest tests,
 *   - the billing SPA preview,
 *   - the server-side depreciation-run endpoints.
 *
 * Accounting rules implemented
 * -----------------------------
 * - Straight-line (SLM): (cost − residual) spread over the useful life.
 * - Declining balance (WDV): opening net book value × annual rate.
 * - Double declining balance (DDB): 2 × straight-line rate on opening NBV,
 *   switching to SLM when that would produce a larger charge so the residual
 *   value is reached by the end of the life.
 * - Units of production: depreciable base × units used in the period ÷ total
 *   estimated units, capped at the depreciable base.
 * - Land / `none`: no charge.
 *
 * Conventions
 * -----------
 * - `next-month`: first charge in the month after available-for-use.
 * - `full-month`: charge in the month of available-for-use.
 * - `pro-rata-days`: first/disposal months charged by calendar days in service.
 *
 * Rounding is to 2 decimals per period; the final period is capped so the
 * carrying amount can never fall below residual value. Month iteration is
 * calendar-based, so leap years, 30/31-day months and fiscal-year boundaries
 * are handled without day-count drift.
 */

import type {
  AssetType,
  DepreciationConvention,
  DepreciationFrequency,
  DepreciationMethod,
} from './accountingFrameworks'
import { rateForLife } from './accountingFrameworks'

export const DEPRECIATION_TOLERANCE = 0.005

export interface DepreciationAssetInput {
  id?: string | number
  name?: string
  assetType?: AssetType
  /** Acquisition / capitalised cost. */
  cost: number
  residualValue?: number | null
  usefulLifeYears?: number | null
  /** Used for assets brought in with opening accumulated depreciation. */
  remainingLifeYears?: number | null
  method: DepreciationMethod
  annualRatePercent?: number | null
  frequency?: DepreciationFrequency | null
  convention?: DepreciationConvention | null
  acquisitionDate?: string | null
  availableForUseDate?: string | null
  depreciationStartDate?: string | null
  openingAccumulatedDepreciation?: number | null
  disposalDate?: string | null
  unitsEstimatedTotal?: number | null
  unitsProduced?: number | null
  unitsAlreadyDepreciated?: number | null
  taxRatePercent?: number | null
}

export interface DepreciationPeriod {
  /** First day of the period (may be mid-month under pro-rata-days). */
  periodStart: string
  /** Last day of the period, clamped to as-of/disposal. */
  periodEnd: string
  /** Posting/report date — the period end. */
  date: string
  amount: number
  openingAccumulated: number
  closingAccumulated: number
  netBookValue: number
  method: DepreciationMethod
  ratePercent: number | null
  units?: number
  partial?: boolean
}

export interface DepreciationScheduleResult {
  periods: DepreciationPeriod[]
  totalAmount: number
  openingAccumulated: number
  closingAccumulated: number
  closingNetBookValue: number
  fullyDepreciated: boolean
  warnings: string[]
}

export interface BuildScheduleOptions {
  /** Required. No charge is computed after this date. */
  asOf: string
  /** Optional start override (used for runs after the last posted row). */
  startDate?: string | null
  /** Accumulated depreciation as of `startDate`. */
  openingAccumulated?: number | null
  /** Only return periods ending on/after this date. */
  from?: string | null
  frequency?: DepreciationFrequency | null
  convention?: DepreciationConvention | null
  /** 1–12; used to align quarterly/annual buckets to the fiscal year. */
  fiscalYearStartMonth?: number | null
  /**
   * Accumulated depreciation at the start of the fiscal year. WDV/DDB rates
   * are annual rates applied to the opening carrying amount of the year, not
   * compounded month by month. Callers that start mid-year supply this so the
   * year's charge is not distorted.
   */
  yearOpeningAccumulated?: number | null
  maxPeriods?: number
}

interface YMD {
  y: number
  m: number
  d: number
}

function parseDate(value: string | null | undefined): YMD | null {
  if (!value) return null
  const raw = String(value).slice(0, 10)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null
  return { y, m, d }
}

function isoOf(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function monthStart(ym: YMD): string {
  return isoOf(ym.y, ym.m, 1)
}

function monthEnd(ym: YMD): string {
  return isoOf(ym.y, ym.m, daysInMonth(ym.y, ym.m))
}

function nextMonth(ym: YMD): YMD {
  return ym.m === 12 ? { y: ym.y + 1, m: 1, d: 1 } : { y: ym.y, m: ym.m + 1, d: 1 }
}

/** Whole calendar months between two dates (floor), never negative. */
export function wholeMonthsBetween(from: string, to: string): number {
  const a = parseDate(from)
  const b = parseDate(to)
  if (!a || !b) return 0
  let months = (b.y - a.y) * 12 + (b.m - a.m)
  if (b.d < a.d) months -= 1
  return Math.max(0, months)
}

/** Inclusive calendar-day difference between two ISO dates. */
export function daysBetweenInclusive(from: string, to: string): number {
  const a = parseDate(from)
  const b = parseDate(to)
  if (!a || !b) return 0
  const start = Date.UTC(a.y, a.m - 1, a.d)
  const end = Date.UTC(b.y, b.m - 1, b.d)
  return Math.max(0, Math.round((end - start) / 86_400_000) + 1)
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function minIso(a: string, b: string): string {
  return a <= b ? a : b
}

function maxIso(a: string, b: string): string {
  return a >= b ? a : b
}

/**
 * First depreciation date for an asset. Explicit `depreciationStartDate`
 * always wins; otherwise the available-for-use date (falling back to the
 * acquisition date) is shifted by the company's convention.
 */
export function resolveDepreciationStart(
  asset: Pick<
    DepreciationAssetInput,
    'depreciationStartDate' | 'availableForUseDate' | 'acquisitionDate' | 'convention'
  >,
): string | null {
  const explicit = parseDate(asset.depreciationStartDate)
  if (explicit) return isoOf(explicit.y, explicit.m, explicit.d)
  const base = parseDate(asset.availableForUseDate) ?? parseDate(asset.acquisitionDate)
  if (!base) return null
  const convention = asset.convention ?? 'next-month'
  if (convention === 'full-month') return monthStart(base)
  if (convention === 'pro-rata-days') return isoOf(base.y, base.m, base.d)
  const following = nextMonth({ y: base.y, m: base.m, d: 1 })
  return monthStart(following)
}

function annualRateFor(asset: DepreciationAssetInput): number {
  const life = Number(asset.usefulLifeYears) || 0
  if (asset.method === 'double-declining-balance') {
    return life > 0 ? 200 / life : 0
  }
  const explicit = Number(asset.annualRatePercent)
  if (Number.isFinite(explicit) && explicit > 0) return explicit
  return rateForLife(life)
}

function depreciableBase(asset: DepreciationAssetInput): number {
  const cost = round2(Number(asset.cost) || 0)
  const residual = Math.max(0, round2(Number(asset.residualValue) || 0))
  return Math.max(0, round2(cost - residual))
}

function frequencyOf(
  asset: DepreciationAssetInput,
  options: BuildScheduleOptions,
): DepreciationFrequency {
  return options.frequency ?? asset.frequency ?? 'annual'
}

/** Key used to aggregate monthly charges into the requested frequency. */
function bucketKey(date: string, frequency: DepreciationFrequency, fiscalStartMonth: number): string {
  const d = parseDate(date)
  if (!d) return date
  if (frequency === 'monthly') return `${d.y}-${String(d.m).padStart(2, '0')}`
  if (frequency === 'quarterly') {
    const offset = (d.m - fiscalStartMonth + 12) % 12
    const quarter = Math.floor(offset / 3)
    const year = d.y + (d.m < fiscalStartMonth ? -1 : 0)
    return `Q${year}-${quarter + 1}`
  }
  const year = d.m >= fiscalStartMonth ? d.y : d.y - 1
  return `Y${year}`
}

function fiscalStartMonthOf(options: BuildScheduleOptions): number {
  const raw = Number(options.fiscalYearStartMonth)
  return Number.isFinite(raw) && raw >= 1 && raw <= 12 ? Math.round(raw) : 1
}

/**
 * Compute the depreciation/amortisation schedule for one asset between
 * `startDate` and `asOf`, aggregated to the requested frequency.
 */
export function buildDepreciationSchedule(
  asset: DepreciationAssetInput,
  options: BuildScheduleOptions,
): DepreciationScheduleResult {
  const warnings: string[] = []
  const asOf = parseDate(options.asOf)
  if (!asOf) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated: 0,
      closingAccumulated: 0,
      closingNetBookValue: round2(Number(asset.cost) || 0),
      fullyDepreciated: false,
      warnings: ['A valid as-of date is required.'],
    }
  }
  const convention = options.convention ?? asset.convention ?? 'next-month'
  const startIso =
    options.startDate ??
    resolveDepreciationStart({ ...asset, convention })
  const start = parseDate(startIso)
  const cost = round2(Number(asset.cost) || 0)
  const base = depreciableBase(asset)
  let accumulated = round2(Number(options.openingAccumulated ?? asset.openingAccumulatedDepreciation ?? 0) || 0)
  const openingAccumulated = accumulated
  const frequency = frequencyOf(asset, options)
  const fiscalStartMonth = fiscalStartMonthOf(options)
  const maxPeriods = Math.max(1, Number(options.maxPeriods) || 1200)
  const method = asset.method ?? 'straight-line'
  const annualRate = annualRateFor(asset)

  if (!start) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated,
      closingAccumulated: openingAccumulated,
      closingNetBookValue: round2(Math.max(0, cost - openingAccumulated)),
      fullyDepreciated: false,
      warnings: ['An available-for-use or acquisition date is required before depreciation can be calculated.'],
    }
  }
  if (method === 'none') {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated,
      closingAccumulated: openingAccumulated,
      closingNetBookValue: round2(Math.max(0, cost - openingAccumulated)),
      fullyDepreciated: false,
      warnings: [],
    }
  }
  if (accumulated >= base - DEPRECIATION_TOLERANCE) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated,
      closingAccumulated: openingAccumulated,
      closingNetBookValue: round2(Math.max(0, cost - openingAccumulated)),
      fullyDepreciated: true,
      warnings: [],
    }
  }
  if (method === 'units-of-production') {
    return buildUnitsOfProduction(asset, {
      asOf: options.asOf,
      startIso: startIso as string,
      base,
      cost,
      openingAccumulated,
      frequency,
      fiscalStartMonth,
      warnings,
    })
  }
  if (annualRate <= 0) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated,
      closingAccumulated: openingAccumulated,
      closingNetBookValue: round2(Math.max(0, cost - openingAccumulated)),
      fullyDepreciated: false,
      warnings: ['No useful life or annual rate is configured, so no depreciation was calculated.'],
    }
  }

  const lifeYears = Math.max(0, Number(asset.usefulLifeYears) || 0)
  const lifeMonths = Math.round(lifeYears * 12)
  const remainingLifeYears = Number(asset.remainingLifeYears)
  let remainingMonthsAtStart =
    Number.isFinite(remainingLifeYears) && remainingLifeYears > 0
      ? Math.round(remainingLifeYears * 12)
      : lifeMonths
  // Opening-balance fallback: if the caller supplied accumulated depreciation
  // but not a remaining life, derive the remaining life from the unexpired
  // depreciable amount so the opening balance is not double counted.
  if (
    openingAccumulated > 0 &&
    !(Number.isFinite(remainingLifeYears) && remainingLifeYears > 0) &&
    lifeMonths > 0
  ) {
    const remainingBase = Math.max(0, base - openingAccumulated)
    remainingMonthsAtStart = Math.max(
      1,
      Math.ceil((remainingBase / base) * lifeMonths - 1e-9),
    )
  }
  if (remainingMonthsAtStart <= 0 && method !== 'declining-balance') {
    warnings.push('The asset is at the end of its useful life; no further charge was calculated.')
  }

  const monthlyRows: {
    periodStart: string
    periodEnd: string
    amount: number
    opening: number
    closing: number
    rate: number
    partial: boolean
  }[] = []
  const disposal = parseDate(asset.disposalDate)
  const lastAllowed = disposal ? minIso(options.asOf, isoOf(disposal.y, disposal.m, disposal.d)) : options.asOf
  let cursor = monthStart(start)
  let firstMonth = true
  let elapsedMonths = 0
  let yearOpeningAccumulated =
    options.yearOpeningAccumulated != null
      ? round2(Number(options.yearOpeningAccumulated) || 0)
      : null
  let yearCharged = 0

  while (monthlyRows.length < maxPeriods) {
    const cursorDate = parseDate(cursor)
    if (!cursorDate) break
    if (cursor > lastAllowed) break
    const rawPeriodStart = firstMonth ? maxIso(cursor, isoOf(start.y, start.m, start.d)) : cursor
    const rawPeriodEnd = monthEnd(cursorDate)
    const periodStart = minIso(rawPeriodStart, lastAllowed)
    const periodEnd = minIso(rawPeriodEnd, lastAllowed)
    if (periodEnd < periodStart) break

    const remainingBefore = round2(base - accumulated)
    if (remainingBefore <= DEPRECIATION_TOLERANCE) break

    // WDV/DDB are annual rates applied to the opening carrying amount of the
    // fiscal year, divided by 12 for monthly allocation. Re-basing on the
    // accumulated balance every month would compound the rate and understate
    // the annual charge.
    if (
      method !== 'straight-line' &&
      (yearOpeningAccumulated == null ||
        (!firstMonth && cursorDate.m === fiscalStartMonth && options.yearOpeningAccumulated == null))
    ) {
      yearOpeningAccumulated = accumulated
      yearCharged = 0
    }
    if (
      method !== 'straight-line' &&
      firstMonth &&
      start.m !== fiscalStartMonth &&
      options.yearOpeningAccumulated == null
    ) {
      warnings.push(
        'WDV/DDB depreciation started mid-fiscal-year without a fiscal-year opening balance; the rate was applied to the run opening balance.',
      )
    }
    const wdvOpening = yearOpeningAccumulated ?? accumulated

    let charge = 0
    let ratePercent: number | null = annualRate
    if (method === 'straight-line') {
      if (remainingMonthsAtStart - elapsedMonths <= 0) break
      const monthsLeft = remainingMonthsAtStart - elapsedMonths
      charge = remainingBefore / monthsLeft
      ratePercent = rateForLife(lifeYears)
    } else if (method === 'double-declining-balance') {
      const monthsLeft = lifeMonths > 0 ? lifeMonths - elapsedMonths : remainingMonthsAtStart - elapsedMonths
      if (monthsLeft <= 0) break
      const annualDdb = Math.max(0, cost - wdvOpening) * (annualRate / 100)
      const ddb = annualDdb / 12
      const sl = remainingBefore / monthsLeft
      charge = monthsLeft <= 1 ? remainingBefore : Math.max(ddb, sl)
      ratePercent = Math.round(annualRate * 10000) / 10000
    } else {
      const monthsLeft = lifeMonths > 0 ? lifeMonths - elapsedMonths : remainingMonthsAtStart - elapsedMonths
      if (lifeMonths > 0 && monthsLeft <= 0) break
      charge = (Math.max(0, cost - wdvOpening) * (annualRate / 100)) / 12
      ratePercent = annualRate
    }

    let partial = false
    if (convention === 'pro-rata-days') {
      const days = daysInMonth(cursorDate.y, cursorDate.m)
      const inService = daysBetweenInclusive(periodStart, periodEnd)
      if (inService < days) {
        charge = (charge * inService) / days
        partial = true
      }
    }
    // Annual WDV rate: make the last month of the fiscal year absorb monthly
    // rounding so the year's charge equals rate × opening carrying amount.
    const nextCursor = nextMonth(cursorDate)
    const isYearEnd = nextCursor.m === fiscalStartMonth
    if (method === 'declining-balance' && isYearEnd && !partial && yearOpeningAccumulated != null) {
      const annualTarget = round2(((cost - yearOpeningAccumulated) * annualRate) / 100)
      charge = round2(annualTarget - yearCharged)
    }
    charge = round2(charge)
    if (charge > remainingBefore) charge = remainingBefore
    if (charge <= 0) break
    yearCharged = round2(yearCharged + charge)

    const opening = accumulated
    accumulated = round2(accumulated + charge)
    monthlyRows.push({
      periodStart,
      periodEnd,
      amount: charge,
      opening,
      closing: accumulated,
      rate: ratePercent ?? 0,
      partial,
    })
    firstMonth = false
    elapsedMonths += 1
    if (accumulated >= base - DEPRECIATION_TOLERANCE) break
    const next = nextMonth(cursorDate)
    cursor = monthStart(next)
  }

  const periods = aggregatePeriods(monthlyRows, frequency, fiscalStartMonth, method, cost)
  const from = options.from ? String(options.from).slice(0, 10) : null
  const filtered = from ? periods.filter((p) => p.periodEnd >= from) : periods
  const totalAmount = round2(filtered.reduce((sum, p) => sum + p.amount, 0))
  const closingAccumulated = filtered.length
    ? filtered[filtered.length - 1]!.closingAccumulated
    : openingAccumulated
  return {
    periods: filtered,
    totalAmount,
    openingAccumulated,
    closingAccumulated,
    closingNetBookValue: round2(Math.max(0, cost - closingAccumulated)),
    fullyDepreciated: closingAccumulated >= base - DEPRECIATION_TOLERANCE,
    warnings,
  }
}

function aggregatePeriods(
  rows: {
    periodStart: string
    periodEnd: string
    amount: number
    opening: number
    closing: number
    rate: number
    partial: boolean
  }[],
  frequency: DepreciationFrequency,
  fiscalStartMonth: number,
  method: DepreciationMethod,
  cost: number,
): DepreciationPeriod[] {
  if (frequency === 'monthly') {
    return rows.map((r) => ({
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      date: r.periodEnd,
      amount: round2(r.amount),
      openingAccumulated: r.opening,
      closingAccumulated: r.closing,
      netBookValue: round2(Math.max(0, cost - r.closing)),
      method,
      ratePercent: r.rate,
      partial: r.partial,
    }))
  }
  const buckets = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = bucketKey(row.periodEnd, frequency, fiscalStartMonth)
    const list = buckets.get(key)
    if (list) list.push(row)
    else buckets.set(key, [row])
  }
  return [...buckets.values()].map((list) => {
    const first = list[0]!
    const last = list[list.length - 1]!
    return {
      periodStart: first.periodStart,
      periodEnd: last.periodEnd,
      date: last.periodEnd,
      amount: round2(list.reduce((sum, r) => sum + r.amount, 0)),
      openingAccumulated: first.opening,
      closingAccumulated: last.closing,
      netBookValue: round2(Math.max(0, cost - last.closing)),
      method,
      ratePercent: first.rate,
      partial: list.some((r) => r.partial),
      units: undefined,
    }
  })
}

function buildUnitsOfProduction(
  asset: DepreciationAssetInput,
  ctx: {
    asOf: string
    startIso: string
    base: number
    cost: number
    openingAccumulated: number
    frequency: DepreciationFrequency
    fiscalStartMonth: number
    warnings: string[]
  },
): DepreciationScheduleResult {
  const estimated = Number(asset.unitsEstimatedTotal) || 0
  const produced = Number(asset.unitsProduced) || 0
  const already = Math.max(0, Number(asset.unitsAlreadyDepreciated) || 0)
  if (estimated <= 0) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated: ctx.openingAccumulated,
      closingAccumulated: ctx.openingAccumulated,
      closingNetBookValue: round2(Math.max(0, ctx.cost - ctx.openingAccumulated)),
      fullyDepreciated: false,
      warnings: ['Units-of-production requires total estimated units.'],
    }
  }
  const units = Math.max(0, produced - already)
  if (units <= 0) {
    return {
      periods: [],
      totalAmount: 0,
      openingAccumulated: ctx.openingAccumulated,
      closingAccumulated: ctx.openingAccumulated,
      closingNetBookValue: round2(Math.max(0, ctx.cost - ctx.openingAccumulated)),
      fullyDepreciated: false,
      warnings: ['No new production units were reported, so no charge was calculated.'],
    }
  }
  const remainingBefore = round2(ctx.base - ctx.openingAccumulated)
  let charge = round2((ctx.base * units) / estimated)
  // If cumulative production exceeds the estimate, write down the remainder.
  if (produced >= estimated) charge = remainingBefore
  if (charge > remainingBefore) charge = remainingBefore
  const closing = round2(ctx.openingAccumulated + charge)
  return {
    periods: charge > 0
      ? [
          {
            periodStart: ctx.startIso,
            periodEnd: ctx.asOf,
            date: ctx.asOf,
            amount: charge,
            openingAccumulated: ctx.openingAccumulated,
            closingAccumulated: closing,
            netBookValue: round2(Math.max(0, ctx.cost - closing)),
            method: 'units-of-production',
            ratePercent: null,
            units,
          },
        ]
      : [],
    totalAmount: charge > 0 ? charge : 0,
    openingAccumulated: ctx.openingAccumulated,
    closingAccumulated: closing,
    closingNetBookValue: round2(Math.max(0, ctx.cost - closing)),
    fullyDepreciated: closing >= ctx.base - DEPRECIATION_TOLERANCE,
    warnings: ctx.warnings,
  }
}

/**
 * Nepal income-tax book schedule. Tax depreciation is computed on a separate
 * accumulated balance and is never posted to the financial GL. The caller
 * supplies the tax opening accumulated and rate; no statutory rate is invented
 * here.
 */
export function buildTaxSchedule(
  asset: DepreciationAssetInput,
  options: BuildScheduleOptions & {
    taxRatePercent?: number | null
    taxMethod?: 'declining-balance' | 'straight-line'
    taxOpeningAccumulated?: number | null
  },
): DepreciationScheduleResult {
  const rate = Number(options.taxRatePercent ?? asset.taxRatePercent)
  const method: DepreciationMethod =
    options.taxMethod ?? (rate > 0 ? 'declining-balance' : 'none')
  return buildDepreciationSchedule(
    {
      ...asset,
      method,
      annualRatePercent: rate > 0 ? rate : null,
      residualValue: 0,
      // Tax depreciation starts from the tax book's own opening balance.
      openingAccumulatedDepreciation: options.taxOpeningAccumulated ?? 0,
      remainingLifeYears: null,
    },
    {
      ...options,
      openingAccumulated: options.taxOpeningAccumulated ?? 0,
      frequency: options.frequency ?? 'annual',
      convention: asset.convention ?? 'next-month',
    },
  )
}

/* ── Validation ─────────────────────────────────────────────────── */

export interface AssetValidationResult {
  errors: string[]
  warnings: string[]
}

export function validateAssetForDepreciation(
  asset: DepreciationAssetInput,
  opts?: { frameworkRequiresImpairmentOnlyGoodwill?: boolean },
): AssetValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  const cost = Number(asset.cost)
  const residual = Number(asset.residualValue) || 0
  const life = Number(asset.usefulLifeYears) || 0
  const method = asset.method

  if (!Number.isFinite(cost) || cost <= 0) errors.push('Cost must be greater than zero.')
  if (residual < 0) errors.push('Residual value cannot be negative.')
  if (residual > cost) errors.push('Residual value cannot exceed cost.')
  if (!resolveDepreciationStart(asset)) {
    errors.push('An acquisition or available-for-use date is required.')
  }
  if (method !== 'none' && method !== 'units-of-production' && life <= 0) {
    errors.push('A useful life greater than zero is required for this method.')
  }
  if (method === 'declining-balance') {
    const rate = Number(asset.annualRatePercent)
    if (!(rate > 0 && rate <= 100)) errors.push('Declining balance requires an annual rate between 0 and 100.')
  }
  if (method === 'units-of-production') {
    if (!(Number(asset.unitsEstimatedTotal) > 0)) {
      errors.push('Units of production requires total estimated units greater than zero.')
    }
  }
  if (asset.assetType === 'goodwill') {
    if (opts?.frameworkRequiresImpairmentOnlyGoodwill && method !== 'none') {
      errors.push('The company framework requires goodwill to be impairment-only; no amortisation charge may be posted.')
    }
    if (method === 'none') {
      warnings.push('Goodwill is carried at cost and tested for impairment; no amortisation will be posted.')
    }
  }
  if (asset.assetType === 'intangible' && method === 'none') {
    warnings.push('This intangible has no amortisation method; confirm that an indefinite life is intended.')
  }
  if (method === 'double-declining-balance' && life <= 0) {
    errors.push('Double declining balance requires a useful life.')
  }
  if (method === 'declining-balance' && life <= 0 && !(Number(asset.annualRatePercent) > 0)) {
    errors.push('Declining balance requires a useful life or an explicit rate.')
  }
  if (residual === cost && cost > 0 && method !== 'none') {
    warnings.push('Residual value equals cost, so the depreciable amount is zero.')
  }
  return { errors, warnings }
}

export function annualRatePercentFor(
  method: DepreciationMethod,
  usefulLifeYears: number,
): number | null {
  if (method === 'double-declining-balance') {
    return usefulLifeYears > 0 ? round2(200 / usefulLifeYears) : null
  }
  if (method === 'straight-line' || method === 'declining-balance') {
    return usefulLifeYears > 0 ? rateForLife(usefulLifeYears) : null
  }
  return null
}

/* ── Book reconciliation ────────────────────────────────────────── */

export interface BookReconciliationRow {
  assetId: string
  name: string
  cost: number
  financialAccumulated: number
  financialNetBookValue: number
  taxAccumulated: number
  taxWrittenDownValue: number
  /** Positive = tax WDV exceeds book NBV (a deductible temporary difference). */
  difference: number
}

export function reconcileFinancialAndTax(
  rows: {
    assetId: string
    name: string
    cost: number
    financialAccumulated: number
    taxAccumulated: number
  }[],
): BookReconciliationRow[] {
  return rows.map((row) => {
    const financialAccumulated = round2(row.financialAccumulated)
    const taxAccumulated = round2(row.taxAccumulated)
    const financialNetBookValue = round2(Math.max(0, row.cost - financialAccumulated))
    const taxWrittenDownValue = round2(Math.max(0, row.cost - taxAccumulated))
    return {
      assetId: row.assetId,
      name: row.name,
      cost: round2(row.cost),
      financialAccumulated,
      financialNetBookValue,
      taxAccumulated,
      taxWrittenDownValue,
      difference: round2(taxWrittenDownValue - financialNetBookValue),
    }
  })
}
