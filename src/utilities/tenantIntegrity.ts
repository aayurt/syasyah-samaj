import type { Payload } from 'payload'

import { TENANT_REQUIRED_MESSAGE } from './tenantScope'

/**
 * Cross-entity referential integrity (Phase 1).
 *
 * A journal entry or document belongs to one legal entity, and every GL
 * account it posts to must belong to that same entity. The database cannot
 * express this as a plain foreign key (both tables carry a tenant), so the
 * check runs in the collection hooks — the authoritative layer, not the UI.
 */

function refId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id === null || id === undefined ? null : String(id)
  }
  return String(value)
}

/** Postgres numeric ids are compared as numbers; non-numeric ids stay strings. */
function whereId(id: string): string | number {
  return /^\d+$/.test(id) ? Number(id) : id
}

/**
 * Throws unless every referenced GL account exists and belongs to `tenant`.
 *
 * @param context human-readable record type used in the error, e.g. "journal entry"
 */
export async function assertAccountsBelongToTenant(
  payload: Payload,
  tenant: unknown,
  accountRefs: unknown[],
  context: string,
): Promise<void> {
  const ids = [
    ...new Set(
      accountRefs.map(refId).filter((v): v is string => Boolean(v)),
    ),
  ]
  if (ids.length === 0) return

  const tenantId = refId(tenant)
  if (!tenantId) throw new Error(TENANT_REQUIRED_MESSAGE)

  const res = await payload.find({
    collection: 'gl-accounts',
    where: { id: { in: ids.map(whereId) } },
    limit: Math.max(ids.length, 1),
    depth: 0,
    overrideAccess: true,
  })
  const byId = new Map((res.docs as { id: unknown }[]).map((a) => [String(a.id), a as any]))

  const missing: string[] = []
  const mismatched: string[] = []

  for (const id of ids) {
    const account = byId.get(id)
    if (!account) {
      missing.push(id)
      continue
    }
    const accountTenant = refId(account.tenant)
    if (accountTenant !== tenantId) {
      const label = account.code ? `${account.code} — ${account.name}` : account.name
      mismatched.push(`${label} (#${id}) belongs to company ${accountTenant ?? 'unknown'}`)
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `The ${context} references GL account(s) that no longer exist: ${missing.join(', ')}.`,
    )
  }

  if (mismatched.length > 0) {
    throw new Error(
      `A ${context} can only use GL accounts that belong to its own company. ${mismatched.join('; ')}.`,
    )
  }
}
