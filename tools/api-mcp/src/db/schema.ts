/**
 * Schema resolution and check metadata for the read-only DB inspector.
 *
 * The inspector must never assume the live schema: Payload's Postgres adapter
 * derives table/column names from collection config, and this project has
 * renamed collections before. Everything is resolved from `information_schema`
 * first (cached per inspection); when a table or column cannot be found the
 * check is skipped with a warning instead of crashing the report.
 */

import type { IntegrityIssue, IntegrityReport } from './contract.js'
import type { Severity } from '../types.js'

export type ColumnSet = Set<string>
export type SchemaMap = Map<string, ColumnSet>

export interface CheckMetadata {
  code: string
  name: string
  description: string
  severity: Severity
  remediation: string
}

/**
 * Order matters for reports: structural/critical checks first, informational
 * last. Every check is SELECT-only and tenant-filterable when the tenant column
 * exists.
 */
export const CHECKS: CheckMetadata[] = [
  {
    code: 'FK-JOURNAL-LINE-ACCOUNT',
    name: 'Journal lines reference a live account',
    description: 'Every journal-entry line must reference an existing, non-soft-deleted general-ledger account.',
    severity: 'critical',
    remediation: 'Repoint or remove the orphan line, or restore the soft-deleted account it referenced.',
  },
  {
    code: 'FK-JOURNAL-TENANT',
    name: 'Journal entries reference a live tenant',
    description: 'Every journal entry must belong to an existing organisation (no NULL/dangling tenant_id).',
    severity: 'critical',
    remediation: 'Reassign the entry to the correct organisation via a correction journal, then fix the tenant link.',
  },
  {
    code: 'FK-JOURNAL-FY',
    name: 'Journal entries have a valid fiscal year',
    description: 'Posted entries must reference an existing fiscal year whose date range contains the entry date.',
    severity: 'high',
    remediation: 'Assign the correct fiscal year or correct the entry date; never post outside an open fiscal year.',
  },
  {
    code: 'JE-UNBALANCED',
    name: 'Posted entries are balanced',
    description: 'For every posted journal entry, the sum of debit lines must equal the sum of credit lines.',
    severity: 'critical',
    remediation: 'Reverse and re-post the entry; the accounting equation is broken until it balances.',
  },
  {
    code: 'JE-DUPLICATE-POSTING',
    name: 'No duplicate postings for one source document',
    description: 'A single source document must not be referenced by more than one posted journal entry.',
    severity: 'high',
    remediation: 'Reverse the duplicate entry and investigate the posting idempotency guard.',
  },
  {
    code: 'JE-VOID-REVERSAL',
    name: 'Voided entries have a matching reversal',
    description: 'A voided journal entry must have a posted reversal whose lines net its own lines to zero.',
    severity: 'high',
    remediation: 'Post the missing reversal so the voided entry has no net effect on reports.',
  },
  {
    code: 'JE-DRAFT-LEAK',
    name: 'Entry status matches its posting markers',
    description: 'A draft must not carry posted_at, and a posted entry must carry posted_at.',
    severity: 'medium',
    remediation: 'Repair the status/posted_at pair so reporting can trust the marker.',
  },
  {
    code: 'DOC-POSTED-NO-JE',
    name: 'Posted documents have a journal entry',
    description: 'Every posted document/voucher must reference the journal entry produced by posting.',
    severity: 'critical',
    remediation: 'Re-run posting for the document (idempotent) so its ledger impact exists.',
  },
  {
    code: 'DOC-TENANT-MISMATCH',
    name: 'Document and journal entry share a tenant',
    description: 'A document and the journal entry it references must belong to the same organisation.',
    severity: 'high',
    remediation: 'Repair the tenant link; cross-tenant ledger leakage breaks all tenant-scoped reports.',
  },
  {
    code: 'DOC-DUPLICATE-VOUCHER',
    name: 'Voucher numbers are unique per tenant and type',
    description: 'Two live documents of the same type in the same organisation must not share a voucher number.',
    severity: 'high',
    remediation: 'Renumber one of the documents through the app so the audit trail is unambiguous.',
  },
  {
    code: 'OB-POSTED-NO-JE',
    name: 'Posted opening balances have a journal entry',
    description: 'Every posted opening-balance row must reference the journal entry produced by posting.',
    severity: 'critical',
    remediation: 'Re-run opening-balance posting (idempotent) so the balance reaches the ledger.',
  },
  {
    code: 'STOCK-ORPHAN-ITEM',
    name: 'Stock movements reference an existing item',
    description: 'Every stock movement must reference an item that still exists.',
    severity: 'high',
    remediation: 'Restore the item or reverse the movement; orphan stocks corrupt inventory valuation.',
  },
  {
    code: 'USER-ORPHAN-TENANT',
    name: 'User-tenant links reference a live tenant',
    description: 'Every user↔tenant membership row must reference an existing organisation.',
    severity: 'medium',
    remediation: 'Remove the dangling membership row so login/tenant switching cannot crash.',
  },
  {
    code: 'TENANT-CHILD-ORPHAN',
    name: 'Sub-companies reference a live parent',
    description: 'Every organisation with a parent must reference an existing parent organisation.',
    severity: 'medium',
    remediation: 'Reparent or delete the orphaned sub-company through the app.',
  },
  {
    code: 'AUDIT-MISSING',
    name: 'Posted documents have an audit record',
    description: 'Posted documents should have at least one audit-log row (best-effort heuristic on entity_type/entity_id).',
    severity: 'low',
    remediation: 'Investigate why the audit hook did not record the posting; do not backfill history silently.',
  },
]

export const CHECK_CODES = CHECKS.map((check) => check.code)

export function checkMetadata(code: string): CheckMetadata | null {
  return CHECKS.find((check) => check.code === code) ?? null
}

/** Validate a caller-supplied check filter; unknown codes are returned separately. */
export function selectChecks(codes?: string[]): { selected: CheckMetadata[]; unknown: string[] } {
  if (!codes || codes.length === 0) return { selected: CHECKS.slice(), unknown: [] }
  const unique = Array.from(new Set(codes.map((code) => code.trim().toUpperCase()).filter(Boolean)))
  const selected: CheckMetadata[] = []
  const unknown: string[] = []
  for (const code of unique) {
    const meta = checkMetadata(code)
    if (meta) selected.push(meta)
    else unknown.push(code)
  }
  return { selected, unknown }
}

/** Only identifiers that are plain lower-case snake_case may be interpolated. */
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

export function isSafeIdentifier(identifier: string): boolean {
  return SAFE_IDENTIFIER.test(identifier)
}

/** Quote an identifier for Postgres. Throws on anything unexpected (SQL-injection guard). */
export function quoteIdent(identifier: string): string {
  if (!isSafeIdentifier(identifier)) {
    throw new Error(`Refusing to quote unsafe SQL identifier: ${JSON.stringify(identifier)}`)
  }
  return `"${identifier}"`
}

/**
 * Resolve a logical table from ordered candidates against the introspected
 * schema. Returns the first candidate present, or any single match when only a
 * pattern fallback is supplied.
 */
export function resolveTable(schema: SchemaMap, candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (schema.has(candidate)) return candidate
  }
  return null
}

export function resolveColumn(schema: SchemaMap, table: string | null, candidates: string[]): string | null {
  if (!table) return null
  const columns = schema.get(table)
  if (!columns) return null
  for (const candidate of candidates) {
    if (columns.has(candidate)) return candidate
  }
  return null
}

/** True when a table exists and has every requested column. */
export function hasColumns(schema: SchemaMap, table: string | null, columns: string[]): boolean {
  if (!table) return false
  const set = schema.get(table)
  if (!set) return false
  return columns.every((column) => set.has(column))
}

/** Severity ordering helper: critical → info. */
export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
}

export function summarizeChecks(checks: IntegrityIssue[]): IntegrityReport['summary'] {
  const summary: IntegrityReport['summary'] = {
    total: checks.length,
    failed: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  }
  for (const check of checks) {
    if (check.passed) continue
    summary.failed += 1
    if (check.severity === 'critical') summary.critical += 1
    else if (check.severity === 'high') summary.high += 1
    else if (check.severity === 'medium') summary.medium += 1
    else if (check.severity === 'low') summary.low += 1
  }
  return summary
}

/** Convert a resolved table name back to its Payload collection slug. */
export function tableToCollection(table: string): string {
  return table.replace(/_/g, '-')
}

/** Ordered candidates for a collection slug (Payload's snake_case table naming). */
export function tableCandidates(collection: string): string[] {
  const snake = collection.replace(/-/g, '_')
  return Array.from(new Set([snake, collection]))
}
