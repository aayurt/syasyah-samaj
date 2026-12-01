/**
 * Company Service
 * 
 * Handles API calls for company (tenant) data fetching and management.
 * Uses the existing Payload CMS REST API endpoints.
 */

import type { Company, ParentCompany, ChildCompany, CompaniesResponse, CreateCompanyRequest, UserAccessibleCompanies } from '../types/company.types'

const API_BASE = '/api'

/**
 * Fetch all accessible parent companies for the current user
 */
export async function fetchParentCompanies(): Promise<ParentCompany[]> {
  const res = await fetch(`${API_BASE}/tenants?where[type][equals]=central&where[active][equals]=true&sort=name&limit=100`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error('Failed to fetch parent companies')
  }

  const data: CompaniesResponse = await res.json()
  return data.docs as ParentCompany[]
}

/**
 * Fetch child companies for a specific parent company
 */
export async function fetchChildCompanies(parentId: string): Promise<ChildCompany[]> {
  const res = await fetch(`${API_BASE}/tenants?where[parent][equals]=${parentId}&where[active][equals]=true&sort=name&limit=100`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error('Failed to fetch child companies')
  }

  const data: CompaniesResponse = await res.json()
  return data.docs as ChildCompany[]
}

/**
 * Fetch a single company by ID
 */
export async function fetchCompanyById(id: string): Promise<Company | null> {
  const res = await fetch(`${API_BASE}/tenants/${id}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    if (res.status === 404) return null
    throw new Error('Failed to fetch company')
  }

  return res.json()
}

/**
 * Fetch all accessible companies for the current user (both parent and child)
 * This respects the user's tenant assignments from Better Auth / Payload
 */
export async function fetchUserAccessibleCompanies(): Promise<UserAccessibleCompanies> {
  // First, get the current user's session to understand their tenant access
  const sessionRes = await fetch('/api/auth/get-session', {
    credentials: 'include',
  })

  let userTenants: string[] = []
  
  if (sessionRes.ok) {
    const session = await sessionRes.json()
    // Extract tenant IDs from user's tenants array
    if (session?.user?.tenants?.length) {
      userTenants = session.user.tenants.map((t: any) => t.tenant?.id || t.tenant).filter(Boolean)
    } else if (session?.user?.tenant) {
      userTenants = [session.user.tenant]
    }
  }

  // Fetch all active parent companies
  const parentCompanies = await fetchParentCompanies()

  // Filter parent companies by user's access if they have specific tenant assignments
  const accessibleParents = userTenants.length > 0
    ? parentCompanies.filter(p => userTenants.includes(p.id))
    : parentCompanies

  // For each accessible parent, fetch their child companies
  const allChildCompanies: ChildCompany[] = []
  for (const parent of accessibleParents) {
    const children = await fetchChildCompanies(parent.id)
    allChildCompanies.push(...children)
  }

  // Filter child companies by user's access
  const accessibleChildren = userTenants.length > 0
    ? allChildCompanies.filter(c => userTenants.includes(c.id))
    : allChildCompanies

  // Get last used company from localStorage
  const lastUsedCompanyId = typeof window !== 'undefined'
    ? localStorage.getItem('lastUsedCompanyId') ?? undefined
    : undefined

  return {
    parentCompanies: accessibleParents,
    childCompanies: accessibleChildren,
    lastUsedCompanyId,
  }
}

/**
 * Create a new company (parent or child)
 */
export async function createCompany(data: CreateCompanyRequest): Promise<Company> {
  const res = await fetch(`${API_BASE}/tenants`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(data),
  })

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Failed to create company' }))
    throw new Error(error.message || 'Failed to create company')
  }

  return res.json()
}

/**
 * Update a company
 */
export async function updateCompany(id: string, data: Partial<CreateCompanyRequest>): Promise<Company> {
  const res = await fetch(`${API_BASE}/tenants/${id}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(data),
  })

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Failed to update company' }))
    throw new Error(error.message || 'Failed to update company')
  }

  return res.json()
}

/**
 * Check if a parent company has accounting configured
 */
export async function checkParentAccountingReady(parentId: string): Promise<{
  accountGroupsConfigured: boolean
  chartOfAccountsConfigured: boolean
  fiscalYearConfigured: boolean
}> {
  const res = await fetch(`${API_BASE}/tenants/${parentId}/accounting-readiness`, {
    credentials: 'include',
  })

  if (!res.ok) {
    return {
      accountGroupsConfigured: false,
      chartOfAccountsConfigured: false,
      fiscalYearConfigured: false,
    }
  }

  return res.json()
}

/**
 * Search companies by name or code
 */
export async function searchCompanies(query: string, parentId?: string): Promise<Company[]> {
  const params = new URLSearchParams({
    where: JSON.stringify({
      or: [
        { name: { contains: query } },
        { code: { contains: query } },
        { slug: { contains: query } },
      ],
    }),
    limit: '50',
  })

  if (parentId) {
    params.append('where', JSON.stringify({
      and: [
        { parent: { equals: parentId } },
        {
          or: [
            { name: { contains: query } },
            { code: { contains: query } },
            { slug: { contains: query } },
          ],
        },
      ],
    }))
  }

  const res = await fetch(`${API_BASE}/tenants?${params.toString()}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error('Failed to search companies')
  }

  const data: CompaniesResponse = await res.json()
  return data.docs
}

/**
 * Save last used company to localStorage
 */
export function saveLastUsedCompany(companyId: string): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem('lastUsedCompanyId', companyId)
  }
}

/**
 * Get last used company from localStorage
 */
export function getLastUsedCompany(): string | null {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('lastUsedCompanyId')
  }
  return null
}

/**
 * Clear last used company
 */
export function clearLastUsedCompany(): void {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('lastUsedCompanyId')
  }
}