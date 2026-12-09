/**
 * Company Service
 * 
 * Centralized API layer for company/tenant operations.
 * Handles CRUD, hierarchy queries, and data transformation.
 */

import { api } from '../../../lib/api'
import type { 
  Company, 
  CompanyList, 
  CreateCompanyData,
  CompanyType 
} from '../types/company.types'

// Re-export types for consumers
export type { Company, CompanyList }

const TENANTS_ENDPOINT = '/tenants'

/** Transform Payload tenant doc to Company type */
function transformTenant(doc: any): Company {
  const parentId = doc.parent
    ? typeof doc.parent === 'object'
      ? String(doc.parent.id)
      : String(doc.parent)
    : doc.parentId
      ? String(doc.parentId)
      : null

  return {
    id: String(doc.id),
    code: doc.code || '',
    name: doc.name || doc.slug || '',
    type: (doc.type || 'illaka') as CompanyType,
    active: doc.active ?? true,
    slug: doc.slug,
    pan: doc.pan || '',
    parentId,
    parent: doc.parent || null,
    contactInfo: doc.contactInfo || null,
    location: doc.location || null,
    description: doc.description || '',
    coverImage: doc.coverImage?.url || '',
    enabled: doc.enabled ?? true,
    allowSubCompanies: doc.allowSubCompanies ?? true,
    isNonProfit: doc.isNonProfit ?? false,
    vatEnabled: doc.vatEnabled ?? true,
    allowPublicRead: doc.allowPublicRead ?? false,
    domain: doc.domain || '',
    gallery: doc.gallery || [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

/** Fetch all companies from server (paginated — a single 200-row page can be
 * outgrown by test/throwaway organisations, which then hides the real company
 * from the chooser). */
export async function fetchCompanies(): Promise<CompanyList> {
  const companies: Company[] = []
  const limit = 200
  let page = 1
  // Hard stop: 50 pages (10k companies) — far beyond any real deployment.
  while (page <= 50) {
    const res = await api<{ docs: any[]; totalPages?: number }>(TENANTS_ENDPOINT, {
      query: { limit, depth: 1, page },
    })
    companies.push(...res.docs.map(transformTenant))
    const totalPages = res.totalPages ?? 1
    if (res.docs.length < limit || page >= totalPages) break
    page += 1
  }
  return companies
}

/** Fetch a single company by ID */
export async function fetchCompany(id: string): Promise<Company> {
  const res = await api<any>(`${TENANTS_ENDPOINT}/${id}`, {
    query: { depth: 1 },
  })
  return transformTenant(res)
}

/** Create a new company */
export async function createCompany(data: CreateCompanyData): Promise<Company> {
  const slug = data.slug || data.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

  const body = {
    name: data.name.trim(),
    code: data.code.trim().toUpperCase(),
    type: data.type,
    active: data.active ?? true,
    slug: slug || data.code.toLowerCase(),
    pan: data.pan?.trim() || undefined,
    parent: data.parentId ? (Number(data.parentId) || data.parentId) : null,
    contactInfo: data.contactInfo || undefined,
    location: data.location || undefined,
    description: data.description || undefined,
    allowSubCompanies: data.allowSubCompanies ?? true,
    isNonProfit: data.isNonProfit ?? false,
    vatEnabled: data.vatEnabled ?? true,
  }

  const res = await api<{ doc: any }>(TENANTS_ENDPOINT, {
    method: 'POST',
    immediate: true,
    body,
  })

  return transformTenant(res.doc)
}

/** Update an existing company */
export async function updateCompany(id: string, data: Partial<CreateCompanyData>): Promise<Company> {
  const body: any = {}

  if (data.name !== undefined) body.name = data.name.trim()
  if (data.code !== undefined) body.code = data.code.trim().toUpperCase()
  if (data.type !== undefined) body.type = data.type
  if (data.active !== undefined) body.active = data.active
  if (data.pan !== undefined) body.pan = data.pan?.trim() || undefined
  if (data.slug !== undefined) body.slug = data.slug
  if (data.parentId !== undefined) body.parent = data.parentId ? (Number(data.parentId) || data.parentId) : null
  if (data.contactInfo !== undefined) body.contactInfo = data.contactInfo
  if (data.location !== undefined) body.location = data.location
  if (data.description !== undefined) body.description = data.description
  if (data.allowSubCompanies !== undefined) body.allowSubCompanies = data.allowSubCompanies
  if (data.isNonProfit !== undefined) body.isNonProfit = data.isNonProfit
  if (data.vatEnabled !== undefined) body.vatEnabled = data.vatEnabled

  const res = await api<any>(`${TENANTS_ENDPOINT}/${id}`, {
    method: 'PATCH',
    immediate: true,
    body,
  })

  return transformTenant(res)
}

/** Delete a company */
export async function deleteCompany(id: string): Promise<void> {
  await api(`${TENANTS_ENDPOINT}/${id}`, {
    method: 'DELETE',
    immediate: true,
  })
}

/** Get parent companies only */
export async function fetchParentCompanies(): Promise<CompanyList> {
  const companies = await fetchCompanies()
  return companies.filter(isParentCompany)
}

/** Get child companies for a parent */
export async function fetchChildCompanies(parentId: string): Promise<CompanyList> {
  const companies = await fetchCompanies()
  return companies.filter(c => String(c.parentId) === String(parentId))
}

/** Check if a company is a parent company */
export function isParentCompany(company: Company): boolean {
  if (company.type === 'illaka') return false
  return company.type === 'central' || (!company.parentId && company.type !== 'illaka')
}

/** Build hierarchy tree from flat list */
export function buildCompanyTree(companies: CompanyList): Company[] {
  const companyMap = new Map<string, Company>()
  const roots: Company[] = []

  // First pass: create map
  companies.forEach(c => {
    companyMap.set(c.id, { ...c, children: [] })
  })

  // Second pass: build hierarchy
  companies.forEach(c => {
    const company = companyMap.get(c.id)!
    if (c.parentId && companyMap.has(c.parentId)) {
      const parent = companyMap.get(c.parentId)!
      if (!parent.children) parent.children = []
      parent.children.push(company)
    } else {
      roots.push(company)
    }
  })

  return roots
}

/** Get all descendant IDs for a company */
export function getDescendantIds(companies: CompanyList, companyId: string): string[] {
  const descendants: string[] = []
  const children = companies.filter(c => String(c.parentId) === String(companyId))
  
  for (const child of children) {
    descendants.push(child.id)
    descendants.push(...getDescendantIds(companies, child.id))
  }
  
  return descendants
}

/** Get company with full parent chain */
export function getCompanyWithAncestors(companies: CompanyList, companyId: string): Company[] {
  const chain: Company[] = []
  let current = companies.find(c => c.id === companyId)
  
  while (current) {
    chain.unshift(current)
    current = current.parentId ? companies.find(c => c.id === current!.parentId) : undefined
  }
  
  return chain
}

/** Validate company code uniqueness */
export async function validateCompanyCode(code: string, excludeId?: string): Promise<boolean> {
  const companies = await fetchCompanies()
  const normalizedCode = code.trim().toUpperCase()
  return !companies.some(c => 
    c.code.toUpperCase() === normalizedCode && 
    (!excludeId || c.id !== excludeId)
  )
}

/** Validate parent company name uniqueness */
export async function validateParentCompanyName(name: string, excludeId?: string): Promise<boolean> {
  const companies = await fetchCompanies()
  const normalizedName = name.trim().toLowerCase()
  return !companies.some(c => 
    isParentCompany(c) &&
    c.name.trim().toLowerCase() === normalizedName && 
    (!excludeId || c.id !== excludeId)
  )
}

/** Search companies by query */
export function searchCompanies(companies: CompanyList, query: string): CompanyList {
  if (!query.trim()) return companies
  
  const q = query.toLowerCase()
  return companies.filter(c => 
    c.name.toLowerCase().includes(q) ||
    c.code.toLowerCase().includes(q) ||
    c.slug?.toLowerCase().includes(q) ||
    c.type.toLowerCase().includes(q) ||
    c.pan?.toLowerCase().includes(q)
  )
}

/** Sort companies: parents first, then alphabetically */
export function sortCompanies(companies: CompanyList): CompanyList {
  return [...companies].sort((a, b) => {
    const aIsParent = isParentCompany(a)
    const bIsParent = isParentCompany(b)
    
    if (aIsParent && !bIsParent) return -1
    if (!aIsParent && bIsParent) return 1
    
    return a.name.localeCompare(b.name)
  })
}