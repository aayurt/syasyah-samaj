/**
 * Pure policy for organisation-scoped cleanup.
 *
 * Cleanup is the most dangerous operation in the toolkit, so the decision logic
 * lives here as pure functions and is covered by unit tests. The IO layer
 * (`src/testkit/index.ts`) only gathers facts and executes the plan this module
 * approves.
 *
 * Safety model — ALL of the following must hold before anything is deleted:
 *   1. dry-run is the default; `execute: true` is required to delete;
 *   2. `config.safety.allowDestructive` AND `config.safety.allowCleanupExecute`
 *      must both be enabled;
 *   3. the environment must not be `production`;
 *   4. the organisation must be registered as test data created by this tool;
 *   5. its name or code must carry the configured test marker (e.g. MCP-TEST);
 *   6. when a runId is supplied it must match the registration;
 *   7. every sub-company must itself be an eligible registered test organisation;
 *   8. the organisation count must not exceed the configured cap.
 */

export const TEST_ORG_MARKER_DEFAULT = 'MCP-TEST'

/**
 * Collections that hold organisation-scoped rows, in the order used for both
 * preview counting and deletion. Dependency-safe order:
 *   documents → journal entries (documents reference them)
 *   → stock movements → opening balances (reference journal entries / accounts)
 *   → fixed assets → members → membership types → items → parties → tax types
 *   → gl accounts → account groups (accounts reference groups)
 *   → fiscal years → doc sequences → audit logs.
 */
export const TENANT_COLLECTIONS = [
  'documents',
  'journal-entries',
  'stock-movements',
  'opening-balances',
  'fixed-assets',
  'members',
  'membership-types',
  'items',
  'parties',
  'tax-types',
  'gl-accounts',
  'account-groups',
  'fiscal-years',
  'doc-sequences',
  'audit-logs',
] as const

export type TenantCollection = (typeof TENANT_COLLECTIONS)[number]

/** Dependency-safe deletion order (same as the preview order). */
export const CLEANUP_DELETE_ORDER: readonly string[] = TENANT_COLLECTIONS

/**
 * Collections that are global rather than tenant-scoped. They are reported as
 * zero/not-applicable instead of being deleted automatically, because deleting
 * them would be cross-tenant unsafe.
 */
export const GLOBAL_COLLECTIONS: ReadonlySet<string> = new Set(['membership-types'])

/** Collection used to own the organisation itself (deleted last). */
export const TENANT_COLLECTION = 'tenants'

export interface OrgRegistration {
  tenantId: string
  runId?: string | null
}

export interface ChildOrgInfo {
  id: string
  name?: unknown
  code?: unknown
  /** True when the registry has an organisation entry for this child. */
  registered: boolean
  /** True when the child's name/code carries the test marker. */
  marked?: boolean
}

export interface EligibilityInput {
  tenantId: string | number
  tenantFound: boolean
  tenantName?: unknown
  tenantCode?: unknown
  prefix?: string
  requestedRunId?: string | null
  registryOrgs: OrgRegistration[]
  children?: ChildOrgInfo[]
}

/**
 * @returns an empty array when cleanup is allowed, otherwise the exact reasons
 *          it is blocked (each a complete sentence).
 */
export function evaluateCleanupEligibility(input: EligibilityInput): string[] {
  const blocked: string[] = []
  const tenantId = String(input.tenantId)
  const prefix = (input.prefix || TEST_ORG_MARKER_DEFAULT).toUpperCase()

  if (!input.tenantFound) {
    blocked.push(`Organisation ${tenantId} was not found via GET /api/tenants/${tenantId}.`)
    return blocked
  }

  const registration = input.registryOrgs.find((entry) => String(entry.tenantId) === tenantId)
  if (!registration) {
    blocked.push(
      `Organisation ${tenantId} is not registered as test data created by this toolkit (.state/registry.json).`,
    )
  }

  const matches = (value: unknown): boolean =>
    typeof value === 'string' && value.toUpperCase().includes(prefix)
  if (!matches(input.tenantName) && !matches(input.tenantCode)) {
    blocked.push(
      `Organisation ${tenantId} name/code does not contain the test marker "${prefix}", so it is not provably disposable.`,
    )
  }

  if (input.requestedRunId) {
    if (!registration) {
      blocked.push(`Cannot verify runId "${input.requestedRunId}" without a registration entry.`)
    } else if (String(registration.runId ?? '') !== String(input.requestedRunId)) {
      blocked.push(
        `Organisation ${tenantId} was created by run "${String(registration.runId ?? 'unknown')}", not the requested run "${input.requestedRunId}".`,
      )
    }
  }

  for (const child of input.children ?? []) {
    if (!child.registered) {
      blocked.push(
        `Organisation ${tenantId} has sub-company ${child.id} that is not registered test data; refusing to orphan it.`,
      )
      continue
    }
    const childMatches = (value: unknown): boolean =>
      typeof value === 'string' && value.toUpperCase().includes(prefix)
    if (!child.marked && !childMatches(child.name) && !childMatches(child.code)) {
      blocked.push(
        `Organisation ${tenantId} has sub-company ${child.id} without the test marker "${prefix}"; refusing to orphan it.`,
      )
    }
  }

  return blocked
}

export interface ExecutionGuardInput {
  execute?: boolean
  environment: string
  allowDestructive: boolean
  allowCleanupExecute: boolean
  organizationCount: number
  maxOrgs: number
}

export interface ExecutionGuardResult {
  allowed: boolean
  dryRun: boolean
  reasons: string[]
}

/** Applies the destructive-operation gates. Dry-run is always allowed. */
export function evaluateExecutionGuards(input: ExecutionGuardInput): ExecutionGuardResult {
  const reasons: string[] = []
  const wantsExecute = input.execute === true

  if (!wantsExecute) {
    return { allowed: true, dryRun: true, reasons }
  }

  if (String(input.environment).toLowerCase() === 'production') {
    reasons.push('Refusing to execute cleanup against the production environment.')
  }
  if (!input.allowDestructive) {
    reasons.push('API_MCP_ALLOW_DESTRUCTIVE is not enabled; destructive operations are blocked.')
  }
  if (!input.allowCleanupExecute) {
    reasons.push('API_MCP_CLEANUP_EXECUTE is not enabled; cleanup execution is blocked.')
  }
  const cap = Math.max(0, Math.floor(input.maxOrgs))
  if (input.organizationCount > cap) {
    reasons.push(
      `Cleanup would affect ${input.organizationCount} organisation(s), exceeding the cap of ${cap} (maxOrgs).`,
    )
  }

  return { allowed: reasons.length === 0, dryRun: false, reasons }
}

export interface CollectionCountLike {
  docs?: unknown
  collection?: unknown
}

/** Sum the per-collection doc counts of a preview plan. */
export function totalRecords(counts: Array<Pick<CollectionCountLike, 'docs'>>): number {
  return counts.reduce((sum, entry) => {
    const value = Number(entry.docs ?? 0)
    return sum + (Number.isFinite(value) && value > 0 ? value : 0)
  }, 0)
}

/** Return only counts with at least one row (for readable summaries/logs). */
export function nonEmptyCounts<T extends { docs: number; collection: string }>(counts: T[]): T[] {
  return counts.filter((entry) => entry.docs > 0)
}
