import type { CollectionBeforeValidateHook } from 'payload'

/**
 * P1 illaka scoping — tenant assignment on write.
 *
 * The illaka field keeps its wire name `tenant`. This hook runs on every
 * scoped collection (accounts, documents, journal-entries, parties, items,
 * stock-movements, …) so the field can be `required` without breaking callers
 * that don't send it.
 *
 * Policy (Phase 1 — strict tenant isolation):
 *   - Illaka-scoped users are hard-scoped: their own illaka always wins.
 *   - Every create must carry an explicit `tenant`. There is **no** silent
 *     fallback to C00 / the first central tenant: an unscoped write is a bug
 *     (or an attack surface), so it fails with a clear message instead of
 *     landing in somebody else's books.
 *   - Updates keep the record's existing company. Moving a record between
 *     legal entities is a migration, never an ordinary write.
 *
 * System jobs (seeds, migrations, the posting engine) are plain Payload local
 * API calls and are no weaker for this: they already know which entity they
 * are writing to, and must pass that entity explicitly.
 */

export const TENANT_REQUIRED_MESSAGE =
  'A company (tenant) is required for every accounting record. ' +
  'Select the company that owns this record, or pass it explicitly from the system job that writes it.'

/** Normalise a relationship value (id, populated doc, or empty) to a string id. */
function tenantIdOf(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id === null || id === undefined ? null : String(id)
  }
  return String(value)
}

/** Assign the tenant on create/update, or reject the write without one. */
export const assignTenant: CollectionBeforeValidateHook = async ({
  data,
  req,
  operation,
  originalDoc,
}) => {
  if (operation !== 'create' && operation !== 'update') return data
  if (!data) return data
  const d = data as Record<string, unknown>

  const user = req.user as
    | {
        role?: string
        tenants?: { tenant?: number | string | { id?: number | string } }[]
      }
    | null
    | undefined

  // Illaka-scoped users are hard-scoped: their writes always carry their own
  // illaka, even if the request tries to pass a different one. The collection
  // access hooks additionally block reads/updates across illakas.
  if (user && user.role && isIllakaRole(user.role)) {
    const assigned = user.tenants?.[0]?.tenant
    if (assigned) {
      d.tenant = assigned
      return data
    }
    // Illaka role without an assignment can't write anywhere — let required
    // validation fail rather than silently scoping the row to anybody.
    delete d.tenant
    return data
  }

  const provided = tenantIdOf(d.tenant)
  const current = tenantIdOf((originalDoc as { tenant?: unknown } | undefined)?.tenant)

  if (operation === 'create') {
    if (!provided) throw new Error(TENANT_REQUIRED_MESSAGE)
    return data
  }

  if (provided) {
    if (current && provided !== current) {
      throw new Error(
        'A record cannot be moved to another company. Void or reverse it and record a new entry in the correct company.',
      )
    }
    return data
  }

  // Update without an explicit tenant: the row keeps the company it already
  // had. Normalise it onto `data` so later validation hooks (account
  // ownership, required-field checks) see the row's company too.
  if (!current) throw new Error(TENANT_REQUIRED_MESSAGE)
  d.tenant = current
  return data
}

function isIllakaRole(role: string): boolean {
  return [
    'illaka-chair',
    'illaka-treasurer',
    'illaka-secretary',
    'illaka-accountant',
    'illaka-member-officer',
  ].includes(role)
}
