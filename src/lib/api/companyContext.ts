/**
 * Company Context API Utilities
 *
 * Provides helpers to attach active company context to API requests
 * and validate company access on the server side.
 */

import { useCompanyStore, useActiveCompanyId, useParentCompanyId, useActiveCompanyType } from '@/features/company/store/companyStore'

/**
 * Get the current company context headers for API requests
 * This should be used in all API calls from the accounting application
 */
export function getCompanyContextHeaders(): Record<string, string> {
  // This is a client-side helper - in React components, use the hooks instead
  if (typeof window === 'undefined') {
    return {}
  }

  const activeCompanyId = localStorage.getItem('activeCompanyId') || ''
  const parentCompanyId = localStorage.getItem('parentCompanyId') || ''
  const activeCompanyType = localStorage.getItem('activeCompanyType') || ''

  const headers: Record<string, string> = {}

  if (activeCompanyId) {
    headers['x-active-company-id'] = activeCompanyId
  }
  if (parentCompanyId) {
    headers['x-parent-company-id'] = parentCompanyId
  }
  if (activeCompanyType) {
    headers['x-active-company-type'] = activeCompanyType
  }

  return headers
}

/**
 * React hook to get company context headers for API calls
 * Use this in components that make API requests
 */
export function useCompanyContextHeaders(): Record<string, string> {
  const activeCompanyId = useActiveCompanyId()
  const parentCompanyId = useParentCompanyId()
  const activeCompanyType = useActiveCompanyType()

  const headers: Record<string, string> = {}

  if (activeCompanyId) {
    headers['x-active-company-id'] = activeCompanyId
  }
  if (parentCompanyId) {
    headers['x-parent-company-id'] = parentCompanyId
  }
  if (activeCompanyType) {
    headers['x-active-company-type'] = activeCompanyType
  }

  return headers
}

/**
 * Enhanced fetch wrapper that automatically includes company context headers
 */
export async function fetchWithCompanyContext(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const headers = getCompanyContextHeaders()

  return fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
      ...options.headers,
    },
  })
}

/**
 * Create a typed API client with company context
 */
export function createCompanyAwareApiClient(baseUrl: string = '/api') {
  return {
    async get<T>(endpoint: string): Promise<T> {
      const res = await fetchWithCompanyContext(`${baseUrl}${endpoint}`)
      if (!res.ok) throw new Error(`GET ${endpoint} failed: ${res.status}`)
      return res.json()
    },

    async post<T>(endpoint: string, data: unknown): Promise<T> {
      const res = await fetchWithCompanyContext(`${baseUrl}${endpoint}`, {
        method: 'POST',
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error(`POST ${endpoint} failed: ${res.status}`)
      return res.json()
    },

    async patch<T>(endpoint: string, data: unknown): Promise<T> {
      const res = await fetchWithCompanyContext(`${baseUrl}${endpoint}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error(`PATCH ${endpoint} failed: ${res.status}`)
      return res.json()
    },

    async delete<T>(endpoint: string): Promise<T> {
      const res = await fetchWithCompanyContext(`${baseUrl}${endpoint}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error(`DELETE ${endpoint} failed: ${res.status}`)
      return res.json()
    },
  }
}

/**
 * Server-side validation: Check if user has access to a company
 * This should be used in API route handlers
 */
export async function validateCompanyAccess(
  companyId: string,
  user: { tenants?: Array<{ tenant: { id: string }; roles: string[] }>; role?: string } | null
): Promise<boolean> {
  if (!user) return false

  // Super admin and central roles have access to all companies
  const centralRoles = ['super-admin', 'admin', 'central-admin', 'central-user']
  if (user.role && centralRoles.includes(user.role)) {
    return true
  }

  // Check if user has explicit access to this tenant
  const userTenantIds = user.tenants?.map(t => t.tenant.id) || []
  return userTenantIds.includes(companyId)
}

/**
 * Extract company context from request headers (server-side)
 */
export function extractCompanyContextFromRequest(request: Request): {
  activeCompanyId: string | null
  parentCompanyId: string | null
  activeCompanyType: string | null
} {
  return {
    activeCompanyId: request.headers.get('x-active-company-id'),
    parentCompanyId: request.headers.get('x-parent-company-id'),
    activeCompanyType: request.headers.get('x-active-company-type'),
  }
}

/**
 * Middleware helper to attach company context to request for downstream handlers
 */
export function withCompanyContext(
  request: Request,
  context: { activeCompanyId?: string; parentCompanyId?: string; activeCompanyType?: string }
): Request {
  const headers = new Headers(request.headers)

  if (context.activeCompanyId) {
    headers.set('x-active-company-id', context.activeCompanyId)
  }
  if (context.parentCompanyId) {
    headers.set('x-parent-company-id', context.parentCompanyId)
  }
  if (context.activeCompanyType) {
    headers.set('x-active-company-type', context.activeCompanyType)
  }

  return new Request(request, { headers })
}