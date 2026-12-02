/**
 * Phase 5.3.1 — closing-account readiness.
 *
 * One reusable rule set used by:
 *   - the read-only readiness endpoint (parent + every selected branch), and
 *   - `ClosingBatches` when it selects the account that receives the year-end
 *     result. This removes the previous first-match (`docs?.[0]`) ambiguity.
 *
 * Readiness performs NO writes: it never creates, selects a default, or
 * reassigns a closing account.
 */

import {
  expectedSectionForClosingRole,
  isStatementSection,
  SECTION_META,
  type ClosingRole,
  type StatementSection,
} from './statementSections'

export type ClosingBlockerCode =
  | 'MISSING_CLOSING_ROLE'
  | 'DUPLICATE_CLOSING_ROLE'
  | 'DUAL_CLOSING_ROLE'
  | 'CLOSING_ACCOUNT_WRONG_TENANT'
  | 'CLOSING_ACCOUNT_NOT_EQUITY'
  | 'CLOSING_ACCOUNT_INACTIVE'
  | 'CLOSING_ACCOUNT_NOT_POSTABLE'
  | 'CLOSING_ROLE_FLAG_MISMATCH'
  | 'MIXED_ORGANISATION_MODEL'

export const CLOSING_BLOCKER_CODES: readonly ClosingBlockerCode[] = [
  'MISSING_CLOSING_ROLE',
  'DUPLICATE_CLOSING_ROLE',
  'DUAL_CLOSING_ROLE',
  'CLOSING_ACCOUNT_WRONG_TENANT',
  'CLOSING_ACCOUNT_NOT_EQUITY',
  'CLOSING_ACCOUNT_INACTIVE',
  'CLOSING_ACCOUNT_NOT_POSTABLE',
  'CLOSING_ROLE_FLAG_MISMATCH',
  'MIXED_ORGANISATION_MODEL',
] as const

export type ExpectedClosingRole = Exclude<ClosingRole, 'none'>

export interface ClosingAccountRef {
  id: number | string
  code: string
  name: string
  type: string
  statementSection: StatementSection | null
  status: string
  postingAllowed: boolean | null
  closingRole: ExpectedClosingRole | null
  tenantId: number | string | null
}

export interface ClosingCheck {
  code: ClosingBlockerCode | 'OK'
  ok: boolean
  detail: string
}

export interface EntityClosingReadiness {
  tenantId: number | string
  tenantCode: string
  tenantName: string
  tenantSlug: string
  role: 'parent' | 'branch'
  parentTenantId: number | string | null
  isNonProfit: boolean
  expectedClosingRole: ExpectedClosingRole
  expectedSection: StatementSection
  closingAccount: ClosingAccountRef | null
  configuredAccounts: ClosingAccountRef[]
  checks: ClosingCheck[]
  blockers: ClosingBlockerCode[]
  warnings: string[]
  ready: boolean
}

export interface EntityRef {
  tenantId: number | string
  code: string
  name: string
  slug: string
  isNonProfit: boolean
  role: 'parent' | 'branch'
  parentTenantId: number | string | null
}

export interface ModelGroup {
  model: 'commercial' | 'non_profit'
  isNonProfit: boolean
  tenantIds: Array<number | string>
}

export interface ClosingReadinessReport {
  generatedAt: string
  ready: boolean
  mixedModel: boolean
  modelGroups: ModelGroup[]
  selectedEntities: EntityRef[]
  entities: EntityClosingReadiness[]
  blockers: ClosingBlockerCode[]
  warnings: string[]
}

export interface ReadinessOptions {
  parentId?: number | string
  branchIds?: Array<number | string>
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

export function expectedClosingRoleForEntity(isNonProfit: boolean): ExpectedClosingRole {
  return isNonProfit ? 'accumulated_fund' : 'retained_earnings'
}

export function toClosingAccountRef(doc: any): ClosingAccountRef {
  return {
    id: doc.id,
    code: String(doc.code ?? ''),
    name: String(doc.name ?? ''),
    type: String(doc.type ?? ''),
    statementSection: isStatementSection(doc.statementSection) ? doc.statementSection : null,
    status: String(doc.status ?? 'active'),
    postingAllowed: doc.postingAllowed === undefined || doc.postingAllowed === null
      ? null
      : Boolean(doc.postingAllowed),
    closingRole:
      doc.closingRole === 'retained_earnings' || doc.closingRole === 'accumulated_fund'
        ? doc.closingRole
        : null,
    tenantId: idOf(doc.tenant),
  }
}

/**
 * Evaluate the candidate closing accounts configured for one entity against
 * the readiness rules. Returns ALL applicable blocker codes rather than the
 * first failure. When more than one candidate is eligible (duplicate roles),
 * no account is selected.
 */
export function evaluateClosingCandidates(params: {
  tenant: { id: number | string; isNonProfit?: boolean | null; code?: string | null; name?: string | null }
  expectedRole: ExpectedClosingRole
  accounts: any[]
}): {
  closingAccount: ClosingAccountRef | null
  configuredAccounts: ClosingAccountRef[]
  checks: ClosingCheck[]
  blockers: ClosingBlockerCode[]
  warnings: string[]
  ready: boolean
} {
  const { tenant, expectedRole } = params
  const tenantId = idOf(tenant.id) as number | string
  const accounts = (params.accounts ?? []).map(toClosingAccountRef)
  const configuredAccounts = accounts.filter((a) => a.closingRole != null)
  const expectedSection = expectedSectionForClosingRole(expectedRole)

  const expectedAccounts = configuredAccounts.filter((a) => a.closingRole === expectedRole)
  const otherRoleAccounts = configuredAccounts.filter((a) => a.closingRole !== expectedRole)
  const blockers = new Set<ClosingBlockerCode>()
  const warnings: string[] = []
  const checks: ClosingCheck[] = []

  const add = (code: ClosingBlockerCode | 'OK', ok: boolean, detail: string) => {
    checks.push({ code, ok, detail })
    if (!ok && code !== 'OK') blockers.add(code)
  }

  if (expectedAccounts.length === 0) {
    add(
      'MISSING_CLOSING_ROLE',
      false,
      `no active chart account is configured with closing role '${expectedRole}' for this entity`,
    )
    if (otherRoleAccounts.length > 0) {
      add(
        'CLOSING_ROLE_FLAG_MISMATCH',
        false,
        `entity model requires '${expectedRole}' but only '${otherRoleAccounts[0]?.closingRole}' is configured`,
      )
    }
  } else {
    add('MISSING_CLOSING_ROLE', true, `closing role '${expectedRole}' is configured`)
  }

  if (expectedAccounts.length > 1) {
    add(
      'DUPLICATE_CLOSING_ROLE',
      false,
      `${expectedAccounts.length} accounts are configured with closing role '${expectedRole}' (ids: ${expectedAccounts
        .map((a) => a.id)
        .join(', ')})`,
    )
  } else {
    add('DUPLICATE_CLOSING_ROLE', true, 'at most one account has the expected closing role')
  }

  if (expectedAccounts.length > 0 && otherRoleAccounts.length > 0) {
    add(
      'DUAL_CLOSING_ROLE',
      false,
      `both closing roles are configured for this entity (expected '${expectedRole}', also found '${otherRoleAccounts[0]?.closingRole}')`,
    )
  } else {
    add('DUAL_CLOSING_ROLE', true, 'only one closing role is configured')
  }

  if (expectedAccounts.length === 1) {
    const account = expectedAccounts[0]!

    if (account.tenantId != null && String(account.tenantId) !== String(tenantId)) {
      add(
        'CLOSING_ACCOUNT_WRONG_TENANT',
        false,
        `closing account ${account.code} belongs to tenant ${String(account.tenantId)}, not ${String(tenantId)}`,
      )
    }

    if (account.type !== 'equity') {
      add(
        'CLOSING_ACCOUNT_NOT_EQUITY',
        false,
        `closing account ${account.code} has type '${account.type}'; equity is required`,
      )
    } else if (account.statementSection != null && account.statementSection !== expectedSection) {
      add(
        'CLOSING_ACCOUNT_NOT_EQUITY',
        false,
        `closing account ${account.code} is classified '${account.statementSection}'; expected '${expectedSection}' for role '${expectedRole}'`,
      )
    } else {
      add('CLOSING_ACCOUNT_NOT_EQUITY', true, 'closing account is equity with the expected section')
    }

    if (account.statementSection == null) {
      warnings.push(
        `CLOSING_ACCOUNT_SECTION_UNRESOLVED: closing account ${account.code} has no statementSection; expected '${expectedSection}'. Run the Phase 5.3.1 classification backfill.`,
      )
    }

    if (account.status !== 'active') {
      add(
        'CLOSING_ACCOUNT_INACTIVE',
        false,
        `closing account ${account.code} has status '${account.status}'`,
      )
    } else {
      add('CLOSING_ACCOUNT_INACTIVE', true, 'closing account is active')
    }

    if (account.postingAllowed === false) {
      add(
        'CLOSING_ACCOUNT_NOT_POSTABLE',
        false,
        `closing account ${account.code} is not posting-eligible`,
      )
    } else {
      add('CLOSING_ACCOUNT_NOT_POSTABLE', true, 'closing account is posting-eligible')
    }
  }

  const ready = blockers.size === 0
  return {
    closingAccount:
      ready && expectedAccounts.length === 1 ? (expectedAccounts[0] ?? null) : null,
    configuredAccounts,
    checks,
    blockers: [...blockers],
    warnings,
    ready,
  }
}

async function findEntityTenants(payload: any, parentId: number | string, branchIds?: Array<number | string>) {
  const all = await payload.find({
    collection: 'tenants',
    where: { or: [{ id: { equals: parentId } }, { parent: { equals: parentId } }] },
    limit: 500,
    depth: 0,
    overrideAccess: true,
  })
  const docs: any[] = all?.docs ?? []
  const parent = docs.find((d) => String(d.id) === String(parentId))
  let branches = docs.filter((d) => String(d.id) !== String(parentId))
  if (branchIds?.length) {
    const wanted = new Set(branchIds.map((b) => String(b)))
    branches = branches.filter((b) => wanted.has(String(b.id)))
  }
  branches.sort((a, b) => String(a.code ?? '').localeCompare(String(b.code ?? '')))
  return { parent, branches }
}

function toEntityRef(doc: any, role: 'parent' | 'branch'): EntityRef {
  return {
    tenantId: doc.id,
    code: String(doc.code ?? ''),
    name: String(doc.name ?? ''),
    slug: String(doc.slug ?? ''),
    isNonProfit: Boolean(doc.isNonProfit),
    role,
    parentTenantId: idOf(doc.parent),
  }
}

async function loadConfiguredClosingAccounts(payload: any, tenantId: number | string) {
  const res = await payload.find({
    collection: 'gl-accounts',
    where: {
      and: [
        { tenant: { equals: tenantId } },
        { closingRole: { not_equals: 'none' } },
      ],
    },
    limit: 100,
    depth: 0,
    overrideAccess: true,
  })
  return res?.docs ?? []
}

/** Evaluate one accounting entity (parent or branch) independently. */
export async function evaluateEntityClosingReadiness(
  payload: any,
  tenantDoc: any,
  role: 'parent' | 'branch',
): Promise<EntityClosingReadiness> {
  const isNonProfit = Boolean(tenantDoc.isNonProfit)
  const expectedRole = expectedClosingRoleForEntity(isNonProfit)
  const accounts = await loadConfiguredClosingAccounts(payload, tenantDoc.id)
  const evaluation = evaluateClosingCandidates({
    tenant: tenantDoc,
    expectedRole,
    accounts,
  })
  return {
    tenantId: tenantDoc.id,
    tenantCode: String(tenantDoc.code ?? ''),
    tenantName: String(tenantDoc.name ?? ''),
    tenantSlug: String(tenantDoc.slug ?? ''),
    role,
    parentTenantId: idOf(tenantDoc.parent),
    isNonProfit,
    expectedClosingRole: expectedRole,
    expectedSection: expectedSectionForClosingRole(expectedRole),
    closingAccount: evaluation.closingAccount,
    configuredAccounts: evaluation.configuredAccounts,
    checks: evaluation.checks,
    blockers: evaluation.blockers,
    warnings: evaluation.warnings,
    ready: evaluation.ready,
  }
}

/**
 * Evaluate the parent accounting entity and every selected branch. Returns the
 * full blocker set and warns when the selected group mixes commercial and
 * non-profit entities ("mixed organisation model").
 */
export async function computeClosingReadiness(
  payload: any,
  options: ReadinessOptions,
): Promise<ClosingReadinessReport> {
  if (options.parentId == null) throw new Error('readiness requires a parent accounting entity')

  let parentDoc: any = null
  let parentId = options.parentId

  try {
    parentDoc = await payload.findByID({
      collection: 'tenants',
      id: parentId,
      depth: 0,
      overrideAccess: true,
    })
  } catch {
    parentDoc = null
  }
  if (!parentDoc) throw new Error(`tenant ${String(parentId)} not found`)
  if (parentDoc.parent != null) {
    // The caller selected a branch: evaluate its parent entity scope, but keep
    // only the selected branch (plus the parent) in the report.
    parentId = idOf(parentDoc.parent) as number | string
  }

  const { parent, branches } = await findEntityTenants(payload, parentId, options.branchIds)
  const parentTenant = parent ?? parentDoc
  const selected: EntityRef[] = [toEntityRef(parentTenant, 'parent'), ...branches.map((b) => toEntityRef(b, 'branch'))]

  const entities: EntityClosingReadiness[] = []
  for (const ref of selected) {
    const doc = ref.role === 'parent' ? parentTenant : branches.find((b) => String(b.id) === String(ref.tenantId))
    if (!doc) continue
    entities.push(await evaluateEntityClosingReadiness(payload, doc, ref.role))
  }

  const commercial = entities.filter((e) => !e.isNonProfit).map((e) => e.tenantId)
  const nonProfit = entities.filter((e) => e.isNonProfit).map((e) => e.tenantId)
  const mixedModel = commercial.length > 0 && nonProfit.length > 0
  const modelGroups: ModelGroup[] = []
  if (commercial.length) {
    modelGroups.push({ model: 'commercial', isNonProfit: false, tenantIds: commercial })
  }
  if (nonProfit.length) {
    modelGroups.push({ model: 'non_profit', isNonProfit: true, tenantIds: nonProfit })
  }

  const blockers = new Set<ClosingBlockerCode>()
  const warnings: string[] = []
  for (const entity of entities) {
    for (const blocker of entity.blockers) blockers.add(blocker)
    warnings.push(...entity.warnings)
  }
  if (mixedModel) {
    blockers.add('MIXED_ORGANISATION_MODEL')
    warnings.push(
      'MIXED_ORGANISATION_MODEL: the selected scope mixes commercial and non-profit entities; consolidated statements require an explicit mixed-model opt-in (allowMixedModel) and a reviewer note on the differing reporting bases.',
    )
  }

  return {
    generatedAt: new Date().toISOString(),
    ready: blockers.size === 0,
    mixedModel,
    modelGroups,
    selectedEntities: selected,
    entities,
    blockers: [...blockers],
    warnings,
  }
}

/**
 * Resolve the single, valid closing account for a branch. Used by
 * `ClosingBatches`; throws with every blocker code instead of silently using
 * the first matching row.
 */
export async function resolveClosingAccountForEntity(
  payload: any,
  tenantDoc: any,
): Promise<{ account: any; readiness: EntityClosingReadiness; error: string | null }> {
  const readiness = await evaluateEntityClosingReadiness(payload, tenantDoc, 'branch')
  if (readiness.ready && readiness.closingAccount) {
    const account = await payload.findByID({
      collection: 'gl-accounts',
      id: readiness.closingAccount.id,
      depth: 0,
      overrideAccess: true,
    })
    return { account, readiness, error: null }
  }
  const detail = readiness.checks
    .filter((c) => !c.ok)
    .map((c) => `${c.code}: ${c.detail}`)
    .join('; ')
  return {
    account: null,
    readiness,
    error: `closing account readiness blocked${detail ? ` [${detail}]` : ''}`,
  }
}
