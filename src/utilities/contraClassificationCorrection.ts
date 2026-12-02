/**
 * Phase 5.3.1.1 — narrowly scoped contra-classification correction.
 *
 * The generic backfill (`statementClassification.ts`) preserves any valid stored
 * `statementSection` as an explicit administrator choice. That is correct, but it
 * means a historically misclassified contra account (e.g. a purchase-return row
 * written as `operating_expense`) would never be corrected by a re-run.
 *
 * This helper is the targeted correction required by Phase 5.3.1.1:
 *
 *   - only rows whose name matches a *specific* contra pattern are considered;
 *   - a `null` section is corrected to the required contra section (no explicit
 *     choice exists to preserve);
 *   - an already-correct section is a no-op;
 *   - any other explicit section is reported as a conflict and is **never**
 *     overwritten (administrator classifications are preserved);
 *   - contra-like names that do not match a specific pattern are reported as
 *     ambiguous for manual review.
 *
 * It only ever writes `statementSection`. Identity fields (code/type/
 * normalBalance/financialStatement) and mapping references are untouched. The
 * apply is idempotent: a second run has zero eligible changes.
 */

import type { StatementSection } from './statementSections'

export interface ContraCorrectionRule {
  label: string
  re: RegExp
  section: StatementSection
}

/**
 * Specific, high-confidence contra patterns. Order matters only for reporting;
 * the first matching rule wins and the sets are disjoint by construction.
 */
export const CONTRA_CORRECTION_RULES: readonly ContraCorrectionRule[] = [
  {
    label: 'accumulated depreciation / provision',
    re: /accumulated\s*depreciation|provision\s*for\s*(depreciation|doubtful|bad)|allowance\s*for\s*(doubtful|bad)/i,
    section: 'contra_asset',
  },
  {
    label: 'sales returns / discounts allowed',
    re: /sales\s*return|returns?\s*inward|sales\s*discount|discount\s*allowed|sales\s*allowance/i,
    section: 'contra_income',
  },
  {
    label: 'purchase returns / discounts received',
    re: /purchase\s*return|returns?\s*outward|purchase\s*discount|discount\s*received/i,
    section: 'contra_cost_of_sales',
  },
]

/** Names that hint at a contra account but do not match a specific rule. */
const AMBIGUOUS_CONTRA_RE = /contra|return|discount|allowance|provision/i

export type ContraCorrectionAction = 'correct' | 'noop' | 'conflict' | 'ambiguous'

export interface ContraCorrectionRow {
  collection: 'gl-accounts' | 'coa-template-accounts'
  accountId: number | string
  tenantId: number | string | null
  code: string
  name: string
  accountType: string | null
  previousSection: StatementSection | null
  targetSection: StatementSection | null
  action: ContraCorrectionAction
  reason: string
  requiresReview: boolean
}

export interface ContraCorrectionReport {
  generatedAt: string
  dryRun: boolean
  scanned: number
  eligible: number
  corrected: number
  conflicts: number
  ambiguous: number
  rows: ContraCorrectionRow[]
}

export interface ContraCorrectionOptions {
  dryRun?: boolean
  tenantIds?: Array<number | string>
  includeTemplates?: boolean
}

function targetFor(name: string): ContraCorrectionRule | null {
  for (const rule of CONTRA_CORRECTION_RULES) {
    if (rule.re.test(name)) return rule
  }
  return null
}

function idOf(value: unknown): number | string | null {
  if (value == null) return null
  if (typeof value === 'object' && value !== null && 'id' in (value as any)) {
    return idOf((value as any).id)
  }
  if (typeof value === 'number') return value
  if (typeof value === 'string') return /^\d+$/.test(value) ? Number(value) : value
  return null
}

async function fetchAll(
  payload: any,
  collection: string,
  query: Record<string, unknown>,
  pageSize = 500,
): Promise<any[]> {
  const docs: any[] = []
  let page = 1
  for (;;) {
    const res = await payload.find({
      collection,
      where: query,
      depth: 0,
      limit: pageSize,
      page,
      overrideAccess: true,
      pagination: true,
    })
    docs.push(...(res?.docs ?? []))
    if (!res?.hasNextPage || docs.length >= (res?.totalDocs ?? docs.length)) break
    page += 1
    if (page > 200) break
  }
  return docs
}

export function evaluateContraCorrectionDoc(
  collection: ContraCorrectionRow['collection'],
  doc: any,
): ContraCorrectionRow | null {
  const name = String(doc.name ?? '')
  const rule = targetFor(name)
  if (!rule) {
    if (!AMBIGUOUS_CONTRA_RE.test(name)) return null
    return {
      collection,
      accountId: doc.id,
      tenantId: idOf(doc.tenant),
      code: String(doc.code ?? ''),
      name,
      accountType: doc.type ? String(doc.type) : null,
      previousSection: null,
      targetSection: null,
      action: 'ambiguous',
      reason:
        'name suggests a contra account but does not match a specific classification rule; manual review required',
      requiresReview: true,
    }
  }

  const previous = doc.statementSection ?? null
  if (previous === rule.section) {
    return {
      collection,
      accountId: doc.id,
      tenantId: idOf(doc.tenant),
      code: String(doc.code ?? ''),
      name,
      accountType: doc.type ? String(doc.type) : null,
      previousSection: previous,
      targetSection: rule.section,
      action: 'noop',
      reason: `already classified as ${rule.section} (${rule.label})`,
      requiresReview: false,
    }
  }
  if (previous == null) {
    return {
      collection,
      accountId: doc.id,
      tenantId: idOf(doc.tenant),
      code: String(doc.code ?? ''),
      name,
      accountType: doc.type ? String(doc.type) : null,
      previousSection: null,
      targetSection: rule.section,
      action: 'correct',
      reason: `unclassified ${rule.label} account corrected to ${rule.section}`,
      requiresReview: true,
    }
  }
  return {
    collection,
    accountId: doc.id,
    tenantId: idOf(doc.tenant),
    code: String(doc.code ?? ''),
    name,
    accountType: doc.type ? String(doc.type) : null,
    previousSection: previous as StatementSection,
    targetSection: rule.section,
    action: 'conflict',
    reason: `explicit section '${previous}' conflicts with required ${rule.section} (${rule.label}); preserved for review`,
    requiresReview: true,
  }
}

function summarise(
  rows: ContraCorrectionRow[],
  scanned: number,
  dryRun: boolean,
): ContraCorrectionReport {
  return {
    generatedAt: new Date().toISOString(),
    dryRun,
    scanned,
    eligible: rows.filter((r) => r.action === 'correct').length,
    corrected: 0,
    conflicts: rows.filter((r) => r.action === 'conflict').length,
    ambiguous: rows.filter((r) => r.action === 'ambiguous').length,
    rows,
  }
}

/** Read-only plan. Never writes. */
export async function planContraClassificationCorrection(
  payload: any,
  options: ContraCorrectionOptions = {},
): Promise<ContraCorrectionReport> {
  const includeTemplates = options.includeTemplates !== false
  const tenantFilter = options.tenantIds?.length
    ? { tenant: { in: options.tenantIds } }
    : {}

  const rows: ContraCorrectionRow[] = []
  const accounts = await fetchAll(payload, 'gl-accounts', { ...tenantFilter })
  for (const doc of accounts) {
    const row = evaluateContraCorrectionDoc('gl-accounts', doc)
    if (row) rows.push(row)
  }
  let scanned = accounts.length
  if (includeTemplates) {
    const templates = await fetchAll(payload, 'coa-template-accounts', { ...tenantFilter })
    scanned += templates.length
    for (const doc of templates) {
      const row = evaluateContraCorrectionDoc('coa-template-accounts', doc)
      if (row) rows.push(row)
    }
  }
  return summarise(rows, scanned, true)
}

/**
 * Apply the correction. Only `action === 'correct'` rows are written; conflicts
 * and ambiguous rows are reported untouched.
 */
export async function applyContraClassificationCorrection(
  payload: any,
  options: ContraCorrectionOptions = {},
): Promise<ContraCorrectionReport & { applied: number; failed: Array<{ collection: string; accountId: number | string; error: string }> }> {
  const plan = await planContraClassificationCorrection(payload, { ...options, dryRun: true })
  const failures: Array<{ collection: string; accountId: number | string; error: string }> = []
  let applied = 0

  for (const row of plan.rows) {
    if (row.action !== 'correct' || row.targetSection == null) continue
    try {
      const data: Record<string, unknown> = { statementSection: row.targetSection }
      if (row.collection === 'gl-accounts') {
        const current: any = await payload.findByID({
          collection: 'gl-accounts',
          id: row.accountId,
          depth: 0,
          overrideAccess: true,
        })
        const tenantId = idOf(current?.tenant)
        if (tenantId != null) data.tenant = tenantId
        const parentId = idOf(current?.parent)
        if (parentId != null) data.parent = parentId
      }
      await payload.update({
        collection: row.collection,
        id: row.accountId,
        data,
        overrideAccess: true,
        context: { phase531ClassificationBackfill: true },
      })
      applied += 1
    } catch (error: any) {
      failures.push({
        collection: row.collection,
        accountId: row.accountId,
        error: error?.message ? String(error.message) : String(error),
      })
    }
  }

  return { ...plan, dryRun: false, corrected: applied, applied, failed: failures }
}
