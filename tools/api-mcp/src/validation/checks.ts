/** Small helpers for building `CheckResult`s and summaries consistently. */

import type { CheckResult, Severity } from '../types.js'
import type { CheckSummary } from './contract.js'
import { preview, round2 } from './util.js'

export interface CheckOptions {
  expected?: unknown
  actual?: unknown
  difference?: unknown
  severity?: Severity
  note?: string
}

export function check(name: string, passed: boolean, options: CheckOptions = {}): CheckResult {
  const result: CheckResult = { name, passed }
  if (options.expected !== undefined) result.expected = options.expected
  if (options.actual !== undefined) result.actual = options.actual
  if (options.difference !== undefined) result.difference = options.difference
  if (options.severity !== undefined) result.severity = options.severity
  if (options.note !== undefined) result.note = options.note
  return result
}

/** Monetary equality check with an explicit tolerance. */
export function moneyCheck(
  name: string,
  expected: number,
  actual: number,
  tolerance: number,
  severity: Severity,
  note?: string,
): CheckResult {
  const difference = round2(actual - expected)
  return check(name, Math.abs(difference) <= tolerance, {
    expected: round2(expected),
    actual: round2(actual),
    difference,
    severity,
    ...(note ? { note } : {}),
  })
}

/**
 * Aggregate check: passes when `failures` is empty, otherwise reports the
 * failure count plus a preview of the offending items.
 */
export function aggregateCheck(
  name: string,
  failures: string[],
  options: { severity?: Severity; note?: string; total?: number; failMessage?: string; previewLimit?: number } = {},
): CheckResult {
  const { items, omitted } = preview(failures, options.previewLimit ?? 20)
  const failureText =
    failures.length === 0
      ? undefined
      : `${options.failMessage ?? 'Failures'}: ${failures.length}${omitted > 0 ? ` (first ${items.length} shown)` : ''}`
  const noteParts: string[] = []
  if (options.note) noteParts.push(options.note)
  if (failureText) noteParts.push(failureText)
  return {
    name,
    passed: failures.length === 0,
    ...(failures.length > 0 ? { actual: items } : {}),
    ...(options.total !== undefined ? { expected: options.total } : {}),
    ...(options.severity ? { severity: options.severity } : {}),
    ...(noteParts.length > 0 ? { note: noteParts.join(' — ') } : {}),
  }
}

/** An informational check that always passes but records an observation. */
export function infoCheck(name: string, note: string, actual?: unknown): CheckResult {
  return check(name, true, { severity: 'info', note, ...(actual !== undefined ? { actual } : {}) })
}

/** Topic-specific "empty data" note used by every computer so empty tenants are explicit. */
export function emptyDatasetCheck(topic: string, reason: string): CheckResult {
  return check(`${topic}-EMPTY-DATASET`, true, {
    severity: 'info',
    note: `${topic}: no underlying data available — all figures are zero. ${reason}`,
  })
}

export function summariseChecks(checks: CheckResult[]): CheckSummary {
  const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  let passed = 0
  const failures: CheckResult[] = []
  for (const item of checks) {
    bySeverity[item.severity ?? 'medium'] += 1
    if (item.passed) passed += 1
    else failures.push(item)
  }
  return {
    total: checks.length,
    passed,
    failed: checks.length - passed,
    bySeverity,
    failures,
  }
}
