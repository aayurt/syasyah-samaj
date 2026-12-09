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

/**
 * Donation and membership receipts are recorded in the central company's books.
 *
 * The policy configuration is a single global row while GL accounts are
 * company-scoped, so branch (illaka) companies cannot own these postings:
 * recording a receipt there would either use the wrong ledger or fail late
 * with a cross-company account error. Enforce the company topology at write
 * time and return an actionable message instead.
 */
export class CentralCompanyReceiptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CentralCompanyReceiptError'
  }
}

export async function assertCentralCompanyReceipt(
  payload: Payload,
  tenant: unknown,
  docType: string,
): Promise<void> {
  const id = refId(tenant)
  if (!id) throw new Error(TENANT_REQUIRED_MESSAGE)

  const label = docType === 'donation-receipt' ? 'Donation receipts' : 'Membership receipts'
  const tenantDoc = (await payload.findByID({
    collection: 'tenants',
    id: whereId(id),
    depth: 0,
    overrideAccess: true,
  })) as { type?: string; code?: string; name?: string } | null

  if (!tenantDoc) {
    throw new Error(`${label} cannot be recorded: company #${id} no longer exists.`)
  }
  if (tenantDoc.type === 'central') return

  const company = tenantDoc.code ?? tenantDoc.name ?? `#${id}`
  throw new CentralCompanyReceiptError(
    `${label} are recorded in the central company's books only. Company ${company} is a branch (illaka) — switch to the central company before recording this receipt.`,
  )
}

/**
 * Donation/membership policy accounts must belong to the central company:
 * the policy is a single global configuration and the receipts it governs are
 * posted only in the central company's books. A branch account mapped here
 * would make every central receipt fail the cross-company account check.
 */
export class CentralCompanyPolicyAccountError extends Error {
  constructor(
    public readonly field: string,
    public readonly company: string,
    message: string,
  ) {
    super(message)
    this.name = 'CentralCompanyPolicyAccountError'
  }
}

export async function assertCentralCompanyPolicyAccounts(
  payload: Payload,
  refs: Array<{ field: string; id: unknown }>,
): Promise<void> {
  for (const { field, id } of refs) {
    const accountId = refId(id)
    if (!accountId) continue

    const account = (await payload.findByID({
      collection: 'gl-accounts',
      id: whereId(accountId),
      depth: 0,
      overrideAccess: true,
    })) as { code?: string; name?: string; tenant?: unknown } | null
    if (!account) {
      throw new CentralCompanyPolicyAccountError(
        field,
        `#${accountId}`,
        `Policy account #${accountId} no longer exists — pick the central company account again.`,
      )
    }

    const accountTenantId = refId(account.tenant)
    if (!accountTenantId) continue
    const tenant = (await payload.findByID({
      collection: 'tenants',
      id: whereId(accountTenantId),
      depth: 0,
      overrideAccess: true,
    })) as { type?: string; code?: string } | null
    if (tenant?.type === 'central') continue

    const company = tenant?.code ?? `#${accountTenantId}`
    const label = account.code ? `${account.code} — ${account.name}` : `#${accountId}`
    throw new CentralCompanyPolicyAccountError(
      field,
      company,
      `Policy account ${label} belongs to branch company ${company}; donation and membership policy accounts must belong to the central company.`,
    )
  }
}
