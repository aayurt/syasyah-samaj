/**
 * Phase 5.3.1 — deterministic statement-section classification and backfill.
 *
 * Precedence (highest wins):
 *   1. a valid explicit statementSection
 *   2. a specific contra-account name pattern (Sales Returns, Purchase Returns,
 *      Accumulated Depreciation, ...) — this runs before group rules so that a
 *      contra account parked in a generic "Other Expenses"/"Current Assets"
 *      group is never silently classified as an ordinary expense/asset
 *   3. account-group hierarchy (name patterns over the group + its ancestors)
 *   4. the account's closing role (equity closing accounts)
 *   5. verified account type (only where the type determines a single section)
 *   6. unresolved — left null and flagged for manual review
 *
 * The engine is read-only: `planStatementSectionBackfill` never writes.
 * `applyStatementSectionBackfill` writes only `statementSection` and never
 * touches protected identity fields (code/type/normalBalance/financialStatement).
 */

import {
  CANONICAL_STATEMENT_TEMPLATES,
  isStatementSection,
  isEquitySection,
  sectionCompatibleWithStatement,
  sectionFinancialStatement,
  type AccountType,
  type FinancialStatement,
  type StatementSection,
} from './statementSections'

export type ClassificationSource =
  | 'explicit'
  | 'contra-inferred'
  | 'group'
  | 'closing-role'
  | 'type'
  | 'unresolved'

export type ClassificationConfidence = 'high' | 'medium' | 'low'

export interface ClassificationInput {
  name: string
  code?: string | null
  type?: string | null
  accountClass?: string | null
  groupName?: string | null
  groupTrail?: string[]
  financialStatement?: string | null
  previousSection?: string | null
  closingRole?: string | null
  isTemplate?: boolean
}

export interface ClassificationDecision {
  section: StatementSection | null
  source: ClassificationSource
  confidence: ClassificationConfidence
  reason: string
  requiresReview: boolean
}

const CONTRA_NAME_RULES: Array<{
  re: RegExp
  section: StatementSection
  reason: string
}> = [
  {
    re: /accumulated\s*depreciation|provision\s*for\s*(depreciation|doubtful|bad)|allowance\s*for\s*(doubtful|bad)/i,
    section: 'contra_asset',
    reason: 'accumulated depreciation / provision is a contra-asset, not a normal asset',
  },
  {
    re: /sales\s*return|returns?\s*inward|sales\s*discount|discount\s*allowed|sales\s*allowance/i,
    section: 'contra_income',
    reason: 'sales returns/discounts allowed reduce income; they are not operating expenses',
  },
  {
    re: /purchase\s*return|returns?\s*outward|purchase\s*discount|discount\s*received/i,
    section: 'contra_cost_of_sales',
    reason: 'purchase returns/discounts reduce cost of sales; they are not ordinary expenses',
  },
]

const GROUP_RULES: Array<{
  re: RegExp
  section: StatementSection
  reason: string
}> = [
  {
    re: /accumulated\s*depreciation|contra\s*asset|provision\s*for\s*(depreciation|doubtful|bad)/i,
    section: 'contra_asset',
    reason: 'group is a contra-asset group',
  },
  {
    re: /current\s*asset/i,
    section: 'current_asset',
    reason: 'group is a current-asset group',
  },
  {
    re: /fixed\s*asset|non[- ]?current\s*asset|property[, ]*plant|capital\s*work|investments?|intangible/i,
    section: 'non_current_asset',
    reason: 'group is a non-current-asset group',
  },
  {
    re: /current\s*liabilit/i,
    section: 'current_liability',
    reason: 'group is a current-liability group',
  },
  {
    re: /long[- ]?term\s*liabilit|non[- ]?current\s*liabilit/i,
    section: 'non_current_liability',
    reason: 'group is a non-current-liability group',
  },
  {
    re: /retained\s*earnings/i,
    section: 'equity_retained_earnings',
    reason: 'group is retained earnings',
  },
  {
    re: /accumulated\s*fund/i,
    section: 'equity_accumulated_fund',
    reason: 'group is accumulated fund',
  },
  {
    re: /capital|share\s*capital/i,
    section: 'equity_capital',
    reason: 'group is capital',
  },
  {
    re: /equity|reserve|fund/i,
    section: 'equity_other',
    reason: 'group is an equity/fund group',
  },
  {
    re: /other\s*income/i,
    section: 'other_income',
    reason: 'group is other income',
  },
  {
    re: /cost\s*of\s*(goods\s*sold|sales)|direct\s*cost/i,
    section: 'cost_of_sales',
    reason: 'group is cost of sales',
  },
  {
    re: /other\s*expense/i,
    section: 'other_expense',
    reason: 'group is other expenses',
  },
  {
    re: /revenue|income|sales|fees?|donation|grant|subscription/i,
    section: 'income',
    reason: 'group is an income group',
  },
  {
    re: /expense|salary|wage|rent|utilit|office|repair|depreciation|insurance|travel|advert|professional|bank\s*charge/i,
    section: 'operating_expense',
    reason: 'group is an operating-expense group',
  },
]

const AMBIGUOUS_NAME_RE =
  /suspense|clearing|adjustment\s*account|unallocated|temporary|contra\b|general\s*expense|miscellaneous|interbranch|due\s*(to|from)/i

function contraFromName(name: string): ClassificationDecision | null {
  for (const rule of CONTRA_NAME_RULES) {
    if (rule.re.test(name)) {
      return {
        section: rule.section,
        source: 'contra-inferred',
        confidence: 'high',
        reason: rule.reason,
        requiresReview: true,
      }
    }
  }
  return null
}

function sectionFromGroup(
  groupName: string | null | undefined,
  trail: string[],
): ClassificationDecision | null {
  const candidates = [...trail].reverse()
  if (groupName) candidates.push(groupName)
  for (const name of candidates) {
    for (const rule of GROUP_RULES) {
      if (rule.re.test(name)) {
        return {
          section: rule.section,
          source: 'group',
          confidence: 'medium',
          reason: `${rule.reason} ('${name}')`,
          requiresReview: false,
        }
      }
    }
  }
  return null
}

function sectionFromType(input: ClassificationInput): ClassificationDecision | null {
  const accountClass = (input.accountClass ?? '').toLowerCase()
  if (input.type === 'asset' && (accountClass === 'cash' || accountClass === 'bank')) {
    return {
      section: 'current_asset',
      source: 'type',
      confidence: 'medium',
      reason: 'cash/bank class asset is a current asset',
      requiresReview: false,
    }
  }
  if (input.type === 'income') {
    return {
      section: 'income',
      source: 'type',
      confidence: 'low',
      reason: 'verified account type income with no stronger signal',
      requiresReview: true,
    }
  }
  if (input.type === 'expense') {
    return {
      section: 'operating_expense',
      source: 'type',
      confidence: 'low',
      reason: 'verified account type expense with no stronger signal',
      requiresReview: true,
    }
  }
  if (input.type === 'equity') {
    const closingRole = input.closingRole
    if (closingRole === 'retained_earnings' || closingRole === 'accumulated_fund') {
      return {
        section:
          closingRole === 'retained_earnings'
            ? 'equity_retained_earnings'
            : 'equity_accumulated_fund',
        source: 'closing-role',
        confidence: 'high',
        reason: `equity account configured with closing role '${closingRole}'`,
        requiresReview: false,
      }
    }
    return {
      section: 'equity_other',
      source: 'type',
      confidence: 'low',
      reason: 'verified account type equity with no stronger signal',
      requiresReview: true,
    }
  }
  // assets/liabilities need current vs non-current information: type alone is
  // not sufficient and guessing would be dangerous.
  return null
}

/**
 * Pure classification decision for one account/template row. Deterministic for
 * a given input — no database access.
 */
export function classifyAccount(input: ClassificationInput): ClassificationDecision {
  const previous = input.previousSection
  if (isStatementSection(previous)) {
    if (sectionCompatibleWithStatement(previous, input.financialStatement)) {
      return {
        section: previous,
        source: 'explicit',
        confidence: 'high',
        reason: 'existing statementSection is valid',
        requiresReview: false,
      }
    }
    const corrected = classifyWithoutExplicit(input)
    if (corrected.section) {
      return {
        ...corrected,
        reason: `existing statementSection '${previous}' conflicts with financialStatement '${String(
          input.financialStatement,
        )}'; corrected: ${corrected.reason}`,
        requiresReview: true,
      }
    }
    return {
      section: null,
      source: 'unresolved',
      confidence: 'low',
      reason: `existing statementSection '${previous}' conflicts with financialStatement '${String(
        input.financialStatement,
      )}' and no deterministic correction is available`,
      requiresReview: true,
    }
  }

  if (previous != null && previous !== '' && !isStatementSection(previous)) {
    // Unknown stored value: treat it as absent but force review.
    const corrected = classifyWithoutExplicit(input)
    return {
      ...(corrected.section ? corrected : { section: null, source: 'unresolved' as const, confidence: 'low' as const, reason: 'no deterministic match' }),
      reason: `unknown stored statementSection '${String(previous)}' replaced/corrected; ${corrected.reason}`,
      requiresReview: true,
    }
  }

  return classifyWithoutExplicit(input)
}

function classifyWithoutExplicit(input: ClassificationInput): ClassificationDecision {
  const name = String(input.name ?? '')
  const trail = Array.isArray(input.groupTrail) ? input.groupTrail.filter(Boolean) : []

  // 1. Specific contra patterns must beat generic groups/types.
  const contra = contraFromName(name)
  if (contra) return contra

  // 2. Account-group hierarchy.
  const group = sectionFromGroup(input.groupName, trail)
  if (group) return group

  // 3. Explicit closing-role configuration (equity only).
  if (input.type === 'equity' && (input.closingRole === 'retained_earnings' || input.closingRole === 'accumulated_fund')) {
    return {
      section:
        input.closingRole === 'retained_earnings'
          ? 'equity_retained_earnings'
          : 'equity_accumulated_fund',
      source: 'closing-role',
      confidence: 'high',
      reason: `equity account configured with closing role '${input.closingRole}'`,
      requiresReview: false,
    }
  }

  // 4. Ambiguous names stay unresolved (guessing would contaminate reports).
  if (AMBIGUOUS_NAME_RE.test(name)) {
    return {
      section: null,
      source: 'unresolved',
      confidence: 'low',
      reason: 'account name is ambiguous; manual classification required',
      requiresReview: true,
    }
  }

  // 5. Verified account type (single-section types only).
  const byType = sectionFromType(input)
  if (byType) return byType

  return {
    section: null,
    source: 'unresolved',
    confidence: 'low',
    reason: 'no deterministic signal: account group and type do not determine current vs non-current',
    requiresReview: true,
  }
}

export interface BackfillRow {
  collection: 'gl-accounts' | 'coa-template-accounts'
  tenantId: number | string | null
  accountId: number | string
  code: string
  name: string
  accountType: string | null
  accountClass: string | null
  groupName: string | null
  previousSection: StatementSection | null
  proposedSection: StatementSection | null
  source: ClassificationSource
  confidence: ClassificationConfidence
  reason: string
  requiresReview: boolean
  willChange: boolean
}

export interface BackfillReport {
  generatedAt: string
  dryRun: boolean
  includeTemplates: boolean
  tenantIds: Array<number | string> | null
  scanned: number
  changed: number
  unresolved: number
  requiresReview: number
  bySource: Record<ClassificationSource, number>
  rows: BackfillRow[]
}

export interface BackfillOptions {
  dryRun?: boolean
  tenantIds?: Array<number | string>
  includeTemplates?: boolean
  /** Only report/apply rows that would change. */
  changesOnly?: boolean
  limit?: number
}

function emptyBySource(): Record<ClassificationSource, number> {
  return {
    explicit: 0,
    'contra-inferred': 0,
    group: 0,
    'closing-role': 0,
    type: 0,
    unresolved: 0,
  }
}

function idOf(value: unknown): number | string | null {
  if (value == null) return null
  if (typeof value === 'object' && value !== null && 'id' in (value as any)) {
    return idOf((value as any).id)
  }
  return numberOrString(value)
}

function numberOrString(value: unknown): number | string | null {
  if (typeof value === 'number' || typeof value === 'string') {
    if (typeof value === 'string' && !/^\d+$/.test(value)) return value
    return typeof value === 'string' ? Number(value) : value
  }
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
      depth: 1,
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

async function buildGroupIndex(payload: any): Promise<Map<number | string, { name: string; parentId: number | string | null }>> {
  const groups = await fetchAll(payload, 'account-groups', {}, 500)
  const index = new Map<number | string, { name: string; parentId: number | string | null }>()
  for (const g of groups) {
    index.set(g.id, { name: String(g.name ?? ''), parentId: idOf(g.parent) })
  }
  return index
}

function groupTrail(
  groupId: number | string | null,
  index: Map<number | string, { name: string; parentId: number | string | null }>,
): string[] {
  const trail: string[] = []
  let current = groupId
  let guard = 0
  while (current != null) {
    const entry = index.get(current)
    if (!entry) break
    trail.push(entry.name)
    current = entry.parentId
    if (++guard > 20) break
  }
  return trail
}

function toRow(
  collection: BackfillRow['collection'],
  doc: any,
  decision: ClassificationDecision,
  groupName: string | null,
  tenantId: number | string | null,
): BackfillRow {
  const previous = isStatementSection(doc.statementSection) ? doc.statementSection : null
  const proposed = decision.section
  return {
    collection,
    tenantId,
    accountId: doc.id,
    code: String(doc.code ?? ''),
    name: String(doc.name ?? ''),
    accountType: doc.type ? String(doc.type) : null,
    accountClass: doc.class ? String(doc.class) : null,
    groupName,
    previousSection: previous,
    proposedSection: proposed,
    source: decision.source,
    confidence: decision.confidence,
    reason: decision.reason,
    requiresReview: decision.requiresReview,
    willChange: previous !== proposed,
  }
}

export async function planStatementSectionBackfill(
  payload: any,
  options: BackfillOptions = {},
): Promise<BackfillReport> {
  const includeTemplates = options.includeTemplates !== false
  const tenantIds = options.tenantIds?.length ? options.tenantIds : null
  const groupIndex = await buildGroupIndex(payload)

  const rows: BackfillRow[] = []
  const bySource = emptyBySource()

  const tenantFilter = tenantIds
    ? { tenant: { in: tenantIds } }
    : undefined

  const accountQuery: Record<string, unknown> = tenantFilter ? { ...tenantFilter } : {}
  const accounts = await fetchAll(payload, 'gl-accounts', accountQuery)

  for (const doc of accounts) {
    const groupId = idOf(doc.group)
    const groupName = idOf(doc.group) != null ? groupIndex.get(idOf(doc.group) as any)?.name ?? null : null
    const trail = groupTrail(groupId, groupIndex)
    const decision = classifyAccount({
      name: doc.name,
      code: doc.code,
      type: doc.type,
      accountClass: doc.class,
      groupName,
      groupTrail: trail,
      financialStatement: doc.financialStatement,
      previousSection: doc.statementSection,
      closingRole: doc.closingRole,
    })
    const row = toRow('gl-accounts', doc, decision, groupName, idOf(doc.tenant))
    bySource[decision.source] += 1
    rows.push(row)
  }

  if (includeTemplates) {
    const templateQuery: Record<string, unknown> = tenantFilter ? { ...tenantFilter } : {}
    const templates = await fetchAll(payload, 'coa-template-accounts', templateQuery)
    for (const doc of templates) {
      const groupId = idOf(doc.parentTemplateGroup)
      const groupName =
        groupId != null ? groupIndex.get(groupId as any)?.name ?? null : null
      const trail = groupTrail(groupId, groupIndex)
      const decision = classifyAccount({
        name: doc.name,
        code: doc.code,
        type: doc.type,
        accountClass: doc.class,
        groupName,
        groupTrail: trail,
        financialStatement: doc.financialStatement,
        previousSection: doc.statementSection,
        closingRole: doc.closingRole,
        isTemplate: true,
      })
      const row = toRow('coa-template-accounts', doc, decision, groupName, idOf(doc.tenant))
      bySource[decision.source] += 1
      rows.push(row)
    }
  }

  const changedRows = rows.filter((r) => r.willChange)
  const reportRows = options.changesOnly ? changedRows : rows

  return {
    generatedAt: new Date().toISOString(),
    dryRun: options.dryRun !== false,
    includeTemplates,
    tenantIds,
    scanned: rows.length,
    changed: changedRows.length,
    unresolved: rows.filter((r) => r.proposedSection == null).length,
    requiresReview: rows.filter((r) => r.requiresReview).length,
    bySource,
    rows: options.limit ? reportRows.slice(0, options.limit) : reportRows,
  }
}

export interface BackfillApplyResult extends BackfillReport {
  applied: number
  failed: Array<{ collection: string; accountId: number | string; error: string }>
  changedRows: BackfillRow[]
}

/**
 * Apply the deterministic classification. Idempotent: re-running against the
 * same data writes nothing (every proposal then equals the stored section).
 */
export async function applyStatementSectionBackfill(
  payload: any,
  options: BackfillOptions = {},
): Promise<BackfillApplyResult> {
  const plan = await planStatementSectionBackfill(payload, { ...options, dryRun: true })
  const changes = plan.rows.filter((r) => r.willChange)
  const failed: BackfillApplyResult['failed'] = []
  let applied = 0

  const rawId = (value: any) =>
    value == null ? null : typeof value === 'object' ? (value.id ?? null) : value

  for (const row of changes) {
    try {
      // Re-send the unchanged tenant/parent so account validation hooks see the
      // same values they would on a normal edit (partial updates otherwise
      // compare a populated tenant object against a numeric parent tenant).
      const data: Record<string, unknown> = { statementSection: row.proposedSection }
      if (row.collection === 'gl-accounts') {
        const current: any = await payload.findByID({
          collection: 'gl-accounts',
          id: row.accountId,
          depth: 0,
          overrideAccess: true,
        })
        const tenantId = rawId(current?.tenant)
        if (tenantId != null) data.tenant = tenantId
        const parentId = rawId(current?.parent)
        if (parentId != null) data.parent = parentId
      }
      await payload.update({
        collection: row.collection,
        id: row.accountId,
        data,
        overrideAccess: true,
        // Only the nullable presentation field is being written; skip
        // unrelated legacy account validation.
        context: { phase531ClassificationBackfill: true },
      })
      applied += 1
    } catch (error: any) {
      failed.push({
        collection: row.collection,
        accountId: row.accountId,
        error: error?.message ? String(error.message) : String(error),
      })
    }
  }

  return {
    ...plan,
    dryRun: false,
    applied,
    failed,
    changedRows: changes,
  }
}

/** Sanity helper used by tests/scripts: the canonical template section map. */
export function canonicalTemplateSections(): Map<string, StatementSection> {
  const map = new Map<string, StatementSection>()
  for (const t of CANONICAL_STATEMENT_TEMPLATES) map.set(t.code, t.statementSection)
  return map
}

export function templateSectionStatement(section: StatementSection): FinancialStatement {
  return sectionFinancialStatement(section)
}
