import { resolveAccountingEntityId } from '@/utilities/accountingEntity'

/**
 * Format a Date as an ISO timestamp anchored to Asia/Kathmandu (accounting-local)
 * midnight, so date boundaries are not shifted to the previous UTC day.
 */
export function toAccountingLocalISO(d: Date | string | null | undefined): string | undefined {
  if (d == null) return undefined
  const date = d instanceof Date ? d : new Date(d as any)
  if (isNaN(date.getTime())) return undefined
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const y = parts.find((p) => p.type === 'year')?.value
  const m = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  if (!y || !m || !day) return date.toISOString()
  return `${y}-${m}-${day}T00:00:00.000+05:45`
}

/**
 * Same accounting-local calendar date, but anchored to UTC midnight.
 * Fiscal-year boundaries are persisted as UTC-midnight timestamps (Payload
 * date fields), so range comparisons must not shift back one day the way a
 * `+05:45` local-midnight instant does.
 */
export function toAccountingDateUTCISO(d: Date | string | null | undefined): string | undefined {
  const local = toAccountingLocalISO(d)
  if (!local) return undefined
  return `${local.slice(0, 10)}T00:00:00.000Z`
}

/**
 * Resolve the parent-owned fiscal year containing `dateValue` for a tenant.
 * Returns the fiscal-year document (with id) or null when no configured year
 * contains the date.
 */
export async function resolveFiscalYearForDate(
  payload: any,
  dateValue: unknown,
  tenantRef: unknown,
): Promise<{ id: number | string; status?: string; label?: string } | null> {
  const rawTenantId =
    tenantRef && typeof tenantRef === 'object'
      ? (tenantRef as { id?: unknown }).id
      : tenantRef
  const tenantId = await resolveAccountingEntityId(payload, rawTenantId)
  if (tenantId == null || tenantId === '' || !dateValue) return null

  const d = new Date(dateValue as any)
  if (isNaN(d.getTime())) return null

  try {
    const iso = toAccountingDateUTCISO(d)
    const res = await payload.find({
      collection: 'fiscal-years',
      where: {
        and: [
          { tenant: { equals: tenantId } },
          { startDate: { less_than_equal: iso } },
          { endDate: { greater_than_equal: iso } },
        ],
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    const fy = res?.docs?.[0]
    return fy ? { id: fy.id, status: fy.status, label: fy.label } : null
  } catch {
    return null
  }
}

/**
 * Date to stamp on a reversal entry.
 *
 * Normally a reversal is posted with today's date. When the working calendar
 * does not cover today (a back-dated fiscal year, or the year rolled over
 * before new periods were opened) the posting hook rejects the reversal with
 * "Date is outside all configured fiscal years" and the transfer can never be
 * reversed. Fall back to the original entry's date, which by construction sits
 * inside a configured year, so reversal stays possible.
 */
export async function resolveReversalDate(
  payload: any,
  tenantRef: unknown,
  originalDate: unknown,
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10)
  const todayYear = await resolveFiscalYearForDate(payload, today, tenantRef)
  if (todayYear) return today
  if (originalDate) {
    const original = toAccountingDateUTCISO(originalDate as any)
    if (original) {
      const originalYear = await resolveFiscalYearForDate(payload, original, tenantRef)
      if (originalYear) return original
    }
  }
  // No fiscal year matches either date — let the posting hook raise its error.
  return today
}

function idOf(ref: unknown): number | string | null {
  if (ref == null || ref === '') return null
  if (typeof ref === 'object') {
    const id = (ref as { id?: unknown }).id
    return id == null || id === '' ? null : (id as number | string)
  }
  return ref as number | string
}

export type TransactionFiscalYearResult = {
  /** Error message to raise, when the write must be rejected. */
  error?: string
  /** Fiscal year to persist (null = none configured / none matched). */
  fiscalYearId?: number | string | null
  /** True when the association is provisional (draft, recalculated later). */
  provisional: boolean
  /** True when an already-posted association was kept as-is. */
  preserved: boolean
}

/**
 * Single source of truth for transaction fiscal-year assignment.
 *
 * Rules:
 *  - A posted record keeps its fiscal year: it is never silently changed, and
 *    supplying a different one raises an error.
 *  - Otherwise the fiscal year containing the transaction date is resolved
 *    through the tenant's parent accounting entity and persisted.
 *  - Posting into a closed fiscal year is rejected.
 *  - A date outside every configured fiscal year is rejected.
 *  - When the tenant has no fiscal years configured, the association stays
 *    empty (backward-compatible behaviour for fresh installs).
 */
export async function resolveTransactionFiscalYear(
  payload: any,
  args: {
    date: unknown
    tenantRef: unknown
    willPost: boolean
    originalStatus?: string | null
    originalFiscalYear?: unknown
    requestedFiscalYear?: unknown
  },
): Promise<TransactionFiscalYearResult> {
  const storedId = idOf(args.originalFiscalYear)

  if (args.originalStatus === 'posted') {
    const requestedId = idOf(args.requestedFiscalYear)
    if (storedId != null && requestedId != null && String(storedId) !== String(requestedId)) {
      return {
        error: 'Posted fiscal-year association cannot be changed.',
        provisional: false,
        preserved: false,
      }
    }
    return {
      fiscalYearId: storedId ?? requestedId,
      provisional: false,
      preserved: true,
    }
  }

  const fy = await resolveFiscalYearForDate(payload, args.date, args.tenantRef)
  if (fy) {
    if (args.willPost && fy.status === 'closed') {
      return {
        error: 'Cannot post a transaction to a closed fiscal year.',
        provisional: false,
        preserved: false,
      }
    }
    return { fiscalYearId: fy.id, provisional: !args.willPost, preserved: false }
  }

  if (await hasFiscalYearsForTenant(payload, args.tenantRef)) {
    return {
      error: 'Date is outside all configured fiscal years.',
      provisional: false,
      preserved: false,
    }
  }

  return { fiscalYearId: null, provisional: true, preserved: false }
}

export type PeriodRange = { from?: string; to?: string; fiscalYearId?: number | string }

/**
 * Make the fiscal year the authoritative period for a report query.
 *
 * When a `fiscalYear` id is supplied the report's date window is taken from
 * that parent-owned fiscal-year record (not from client-supplied from/to), so
 * `fiscal_year_id` — not date-range inference — decides which period the
 * numbers belong to. Callers keep passing plain from/to when no fiscal year
 * is selected, preserving historical behaviour.
 */
export async function resolveReportPeriod(
  payload: any,
  options: {
    fiscalYear?: number | string | null
    from?: string
    to?: string
  },
): Promise<PeriodRange> {
  const { fiscalYear, from, to } = options
  if (fiscalYear == null || fiscalYear === '') return { from, to }

  try {
    const fy = (await payload.findByID({
      collection: 'fiscal-years',
      id: fiscalYear,
      depth: 0,
      overrideAccess: true,
    })) as any
    if (!fy) return { from, to }
    // The fiscal year owns the period, but a report may narrow inside it
    // (e.g. a mid-year range for interim statements). A client window that
    // falls outside the year is clamped to the year's bounds, so the fiscal
    // year remains authoritative.
    const fyStart = fy.startDate ? new Date(fy.startDate) : null
    const fyEnd = fy.endDate ? new Date(fy.endDate) : null
    // Fiscal-year boundaries and transaction `date` columns are persisted as
    // UTC timestamps (Payload date fields), so the report window reuses those
    // exact bounds. Re-anchoring to accounting-local midnight would shift the
    // comparison by a day and leak the boundary day into the period.
    let resolvedFrom = fyStart ? fyStart.toISOString() : from
    let resolvedTo = fyEnd ? fyEnd.toISOString() : to
    if (fyStart && from) {
      const d = new Date(from)
      if (!Number.isNaN(d.getTime()) && d > fyStart) resolvedFrom = d.toISOString()
    }
    if (fyEnd && to) {
      const d = new Date(to)
      if (!Number.isNaN(d.getTime()) && d < fyEnd) resolvedTo = d.toISOString()
    }
    return {
      from: resolvedFrom,
      to: resolvedTo,
      fiscalYearId: fy.id,
    }
  } catch {
    return { from, to }
  }
}

/**
 * True when at least one fiscal year is configured for the tenant's parent
 * accounting entity. Used to distinguish "outside all years" from "no fiscal
 * years configured yet" during migration/backward-compatible operation.
 */
export async function hasFiscalYearsForTenant(
  payload: any,
  tenantRef: unknown,
): Promise<boolean> {
  const rawTenantId =
    tenantRef && typeof tenantRef === 'object'
      ? (tenantRef as { id?: unknown }).id
      : tenantRef
  const tenantId = await resolveAccountingEntityId(payload, rawTenantId)
  if (tenantId == null || tenantId === '') return false
  try {
    const res = await payload.find({
      collection: 'fiscal-years',
      where: { tenant: { equals: tenantId } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    return (res?.totalDocs ?? res?.docs?.length ?? 0) > 0
  } catch {
    return false
  }
}