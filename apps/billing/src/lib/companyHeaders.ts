/**
 * Company-context headers for company-scoped API calls.
 *
 * The server scopes /api/sync to the active company (and authorises the id
 * against the session), so every sync request must carry it. The active
 * company is the same tenant the rest of the app filters on (`billing.tenant`,
 * written by TenantProvider); `billing.selectedCompany` supplies the parent.
 */

const TENANT_KEY = 'billing.tenant'
const SELECTION_KEY = 'billing.selectedCompany'

export interface StoredCompanySelection {
  companyId: string
  parentCompanyId: string | null
}

/** Read the persisted company selection, or null when absent/invalid. */
export function getStoredCompanySelection(): StoredCompanySelection | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(SELECTION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as {
      companyId?: string
      parentCompanyId?: string | null
    }
    if (!parsed?.companyId) return null
    return {
      companyId: String(parsed.companyId),
      parentCompanyId: parsed.parentCompanyId ? String(parsed.parentCompanyId) : null,
    }
  } catch {
    return null
  }
}

/**
 * Build `x-active-company-id` / `x-parent-company-id` headers.
 * Returns an empty object when no company is active — callers must not issue
 * company-scoped requests in that state.
 */
export function getCompanyContextHeaders(
  activeCompanyIdOverride?: string,
): Record<string, string> {
  if (typeof window === 'undefined') return {}

  const selection = getStoredCompanySelection()
  const activeCompanyId =
    activeCompanyIdOverride ||
    localStorage.getItem(TENANT_KEY) ||
    selection?.companyId ||
    ''

  const headers: Record<string, string> = {}
  if (activeCompanyId) headers['x-active-company-id'] = activeCompanyId
  if (selection?.parentCompanyId) headers['x-parent-company-id'] = selection.parentCompanyId
  return headers
}
