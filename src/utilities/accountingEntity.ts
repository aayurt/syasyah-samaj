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