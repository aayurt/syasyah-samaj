import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities'
import { extractID } from '@/utilities/extractID'

/**
 * Resolve the parent accounting entity for a tenant.
 *
 * Branches (illakas) share their parent's fiscal calendar, chart of accounts
 * and reporting entity. Parent/central tenants resolve to themselves.
 */
export async function resolveAccountingEntityId(
  payload: any,
  tenantRef: unknown,
): Promise<number | string | undefined> {
  const id = extractID(tenantRef as any)
  if (id == null || id === '') return undefined

  try {
    const tenant = await payload.findByID({
      collection: 'tenants',
      id,
      depth: 0,
      overrideAccess: true,
    })
    const parent = (tenant as any)?.parent
    if (parent != null) {
      const parentId = extractID(parent as any)
      if (parentId != null && parentId !== '') return parentId
    }
  } catch {
    // Fall back to the supplied tenant when it cannot be loaded.
  }
  return id
}

/**
 * Resolve the parent accounting entity from a user's assigned tenant.
 */
export async function resolveUserAccountingEntityId(
  payload: any,
  user: any,
): Promise<number | string | undefined> {
  const tenantRef =
    user?.tenants?.[0]?.tenant ?? user?.tenant ?? undefined
  if (tenantRef == null) return undefined
  return resolveAccountingEntityId(payload, tenantRef)
}

/**
 * Resolve the accounting entity for an authenticated request.
 *
 * Prefers the user's assigned tenant (illakas resolve to their parent). Central
 * users created without a `tenants` assignment — e.g. the seeded super-admin —
 * would otherwise resolve `undefined`, which made every entity-scoped access
 * check (account mappings) fail closed with "No accounting entity". For those
 * users fall back to the request's active company: an explicit value (query
 * param / body), the `x-active-company-id` header the billing SPA sends for
 * company-scoped calls, or the multi-tenant cookie.
 */
export async function resolveRequestAccountingEntityId(
  payload: any,
  req: any,
  explicit?: unknown,
): Promise<number | string | undefined> {
  const fromUser = await resolveUserAccountingEntityId(payload, req?.user)
  if (fromUser != null && fromUser !== '') return fromUser

  let tenantRef: unknown = explicit
  if (tenantRef == null || tenantRef === '') tenantRef = req?.context?.tenant
  if (tenantRef == null || tenantRef === '') {
    tenantRef = req?.headers?.get?.('x-active-company-id') ?? undefined
  }
  if (tenantRef == null || tenantRef === '') {
    try {
      const cookie = getTenantFromCookie(req?.headers as Headers, 'text')
      if (cookie != null && cookie !== '') tenantRef = cookie
    } catch {
      // Cookie helper unavailable (non-HTTP call) — stay unresolved.
    }
  }
  if (tenantRef == null || tenantRef === '') return undefined
  return resolveAccountingEntityId(payload, tenantRef)
}