/**
 * Resumable, safe-to-re-run tenant purge.
 *
 * Deleting a company means removing dozens of tenant-scoped tables and then the
 * tenant row itself. That cannot be done as one clean SQL transaction through
 * Payload here: threading a `transactionID` into collection hooks breaks their
 * request context, and the payroll tables cannot go through `payload.delete`
 * at all. So the purge is a sequence of tenant-scoped deletes — and every one
 * of them is filtered by `tenant`, which makes each step idempotent.
 *
 * The sequence alone is not enough: a failure partway through used to leave a
 * half-emptied company, and the tenant row was deleted regardless, which made
 * the leftover rows unreachable by tenant. This module therefore:
 *
 *   1. runs every step even when one fails, collecting counts and failures;
 *   2. verifies afterwards how many rows still belong to the tenant;
 *   3. deletes the tenant row and detaches users only when nothing is left.
 *
 * A partial run is reported (`status: 'partial'`, `remaining`, `failedSteps`,
 * `messages`) and leaves the tenant in place, so the same call can simply be
 * re-run. A re-run skips the work that already succeeded (its deletes match no
 * rows) and a re-run against an already-purged tenant is a no-op.
 */

/** Tenant-owned collections removed by `/purge-tenant`, in dependency order. */
export const PURGE_COLLECTIONS = [
  // Removed with one scoped statement by the adapter: Drizzle cannot build a
  // relational delete for it (two `additionalSalary` relations collide), and
  // its child tables cascade.
  'payroll-slips',
  'journal-entries',
  'documents',
  'stock-movements',
  'bank-statements',
  'expense-claims',
  'recurring-schedules',
  'opening-balances',
  'opening_balance_batches',
  'fixed-assets',
  'payroll-run-employees',
  'payroll-runs',
  'payroll-periods',
  'payroll-component-accounts',
  'additional-salaries',
  'salary-structure-assignments',
  'salary-structure-flexible-benefits',
  'salary-structures',
  'salary-components',
  'pay-groups',
  'loans',
  'loan-types',
  'tax-exemption-declarations',
  'flexible-benefit-returns',
  'employees',
  'account-mappings',
  'gl-accounts',
  'parties',
  'items',
  'members',
  'tax-types',
  'doc-sequences',
  'fiscal-years',
] as const

/** Collections whose tenant link uses a non-`tenant` field name. */
export const PURGE_ALT_FIELDS: Record<string, string> = {
  'closing-batches': 'parent',
}

export type PurgeStep = { slug: string; field: string }

/** Collections are deleted by their tenant field; `account-groups` needs a
 * leaf-first sweep and is handled as its own step. */
export function purgeSteps(): PurgeStep[] {
  return [
    ...PURGE_COLLECTIONS.map((slug) => ({ slug, field: 'tenant' })),
    ...Object.entries(PURGE_ALT_FIELDS).map(([slug, field]) => ({ slug, field })),
  ]
}

/** Everything the sequence needs from Payload. Injected so the failure path is
 * testable without a database. */
export interface TenantPurgeAdapter {
  /** False when the tenant row is already gone, so a re-run is a no-op. */
  tenantExists(tenant: string): Promise<boolean>
  deleteByField(
    slug: string,
    field: string,
    tenant: string,
  ): Promise<{ deleted: number; errors: number }>
  countByField(slug: string, field: string, tenant: string): Promise<number>
  purgeAccountGroups(tenant: string): Promise<{ deleted: number; errors: number }>
  /** Remove the tenant from user scopes. Accounts bound only to it are deleted
   * (they have no valid primary tenant left) and counted separately. */
  detachUsers(tenant: string): Promise<{ detached: number; deleted: number }>
  deleteTenant(tenant: string): Promise<void>
}

export type TenantPurgeResult = {
  /** `complete` — nothing left and the tenant row is gone (or was already). */
  status: 'complete' | 'partial'
  ok: boolean
  counts: Record<string, number>
  failures: Record<string, number>
  /** Rows still scoped to the tenant after the sequence, per collection. */
  remaining: Record<string, number>
  /** Why a step failed, keyed by collection, so a partial run is diagnosable. */
  messages: Record<string, string>
  /** Collections that failed to delete or still hold rows; empty when complete. */
  failedSteps: string[]
  usersDetached: number
  /** User accounts deleted because this company was their only scope. */
  usersDeleted: number
  tenantDeleted: boolean
  /** True when the tenant row was already absent before this run. */
  alreadyAbsent: boolean
}

function add(target: Record<string, number>, key: string, value: number): void {
  if (!value) return
  target[key] = (target[key] || 0) + value
}

/** A thrown value as a one-line reason for the operator. */
function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Purge one organisation. Never throws for a per-collection delete failure:
 * failure is data (`failures` / `failedSteps` / `messages`) so the caller can
 * report it and the operator can re-run this same function.
 */
export async function purgeTenant(
  adapter: TenantPurgeAdapter,
  tenant: string,
): Promise<TenantPurgeResult> {
  const counts: Record<string, number> = {}
  const failures: Record<string, number> = {}
  const remaining: Record<string, number> = {}
  const messages: Record<string, string> = {}

  if (!(await adapter.tenantExists(tenant))) {
    return {
      status: 'complete',
      ok: true,
      counts,
      failures,
      remaining,
      messages,
      failedSteps: [],
      usersDetached: 0,
      usersDeleted: 0,
      tenantDeleted: true,
      alreadyAbsent: true,
    }
  }

  const steps = purgeSteps()
  for (const { slug, field } of steps) {
    try {
      const res = await adapter.deleteByField(slug, field, tenant)
      add(counts, slug, res.deleted)
      add(failures, slug, res.errors)
      if (res.errors > 0) messages[slug] = `${res.errors} delete error(s)`
    } catch (err) {
      add(failures, slug, 1)
      messages[slug] = reason(err)
    }
  }

  try {
    const res = await adapter.purgeAccountGroups(tenant)
    add(counts, 'account-groups', res.deleted)
    add(failures, 'account-groups', res.errors)
    if (res.errors > 0) messages['account-groups'] = `${res.errors} delete error(s)`
  } catch (err) {
    add(failures, 'account-groups', 1)
    messages['account-groups'] = reason(err)
  }

  // Verification, not just the delete return values: a delete can report
  // success while leaving rows (hooks skipping, a partially applied batch).
  for (const { slug, field } of steps) {
    try {
      add(remaining, slug, await adapter.countByField(slug, field, tenant))
    } catch (err) {
      // Cannot verify → treat as unfinished rather than risk deleting the
      // tenant row and losing the tenant filter on the leftovers.
      add(failures, slug, 1)
      add(remaining, slug, 1)
      messages[slug] = `count failed: ${reason(err)}`
    }
  }
  try {
    add(remaining, 'account-groups', await adapter.countByField('account-groups', 'tenant', tenant))
  } catch (err) {
    add(failures, 'account-groups', 1)
    add(remaining, 'account-groups', 1)
    messages['account-groups'] = `count failed: ${reason(err)}`
  }

  const failedSteps = [...new Set([...Object.keys(failures), ...Object.keys(remaining)])]
    .filter((slug) => (failures[slug] || 0) > 0 || (remaining[slug] || 0) > 0)
    .sort()

  if (failedSteps.length > 0) {
    return {
      status: 'partial',
      ok: false,
      counts,
      failures,
      remaining,
      messages,
      failedSteps,
      usersDetached: 0,
      usersDeleted: 0,
      tenantDeleted: false,
      alreadyAbsent: false,
    }
  }

  // Only now is the tenant row itself safe to remove.
  let usersDetached = 0
  let usersDeleted = 0
  try {
    const users = await adapter.detachUsers(tenant)
    usersDetached = users.detached
    usersDeleted = users.deleted
  } catch (err) {
    add(failures, 'users', 1)
    messages.users = reason(err)
    return {
      status: 'partial',
      ok: false,
      counts,
      failures,
      remaining,
      messages,
      failedSteps: ['users'],
      usersDetached: 0,
      usersDeleted: 0,
      tenantDeleted: false,
      alreadyAbsent: false,
    }
  }

  try {
    await adapter.deleteTenant(tenant)
  } catch (err) {
    add(failures, 'tenants', 1)
    messages.tenants = reason(err)
    return {
      status: 'partial',
      ok: false,
      counts,
      failures,
      remaining,
      messages,
      failedSteps: ['tenants'],
      usersDetached,
      usersDeleted,
      tenantDeleted: false,
      alreadyAbsent: false,
    }
  }

  return {
    status: 'complete',
    ok: true,
    counts,
    failures,
    remaining,
    messages,
    failedSteps: [],
    usersDetached,
    usersDeleted,
    tenantDeleted: true,
    alreadyAbsent: false,
  }
}
