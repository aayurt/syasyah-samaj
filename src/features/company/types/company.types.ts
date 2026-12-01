/**
 * Company (Tenant) Type Definitions
 * 
 * Reuses the existing Tenants collection from Payload CMS.
 * Extended with accounting-specific fields for the company selection feature.
 */

export type CompanyType = 'central' | 'illaka'

export interface CompanyContactInfo {
  phone?: string
  email?: string
}

export interface CompanyLocation {
  address?: string
  mapUrl?: string
  latitude?: number
  longitude?: number
}

export interface CompanyGalleryImage {
  image: string // Media ID or URL
}

export interface CompanyBase {
  id: string
  name: string | { en: string; ne: string }
  code?: string
  pan?: string
  slug: string
  type: CompanyType
  active: boolean
  enabled: boolean
  description?: string | { en: string; ne: string }
  coverImage?: string
  contactInfo?: CompanyContactInfo
  domain?: string
  gallery?: CompanyGalleryImage[]
  allowPublicRead?: boolean
  location?: CompanyLocation
  createdAt: string
  updatedAt: string
}

/**
 * Parent Company (Central Organization)
 * Can operate independently with its own accounting records
 */
export interface ParentCompany extends CompanyBase {
  type: 'central'
  parent: null
  children?: ChildCompany[]
  childCount?: number
  // Accounting readiness fields
  accountGroupsConfigured?: boolean
  chartOfAccountsConfigured?: boolean
  fiscalYearConfigured?: boolean
  accountingReady?: boolean
}

/**
 * Child Company (Illaka/Branch)
 * Belongs to a parent company
 */
export interface ChildCompany extends CompanyBase {
  type: 'illaka'
  parent: string | ParentCompany
  // Accounting readiness fields (inherited from parent or own)
  accountGroupsConfigured?: boolean
  chartOfAccountsConfigured?: boolean
  fiscalYearConfigured?: boolean
  accountingReady?: boolean
}

/**
 * Union type for any company
 */
export type Company = ParentCompany | ChildCompany

/**
 * Company with hierarchy information for UI display
 */
export type CompanyWithHierarchy = Company & {
  level: 0 | 1 // 0 = parent, 1 = child
  isExpanded?: boolean
  isSelected?: boolean
}

/**
 * Company selection state
 */
export interface CompanySelectionState {
  parentCompanyId: string | null
  activeCompanyId: string | null
  activeCompany: Company | null
  activeCompanyType: 'parent' | 'child' | null
  availableCompanies: ParentCompany[]
  availableChildCompanies: ChildCompany[]
  isLoading: boolean
  error: string | null
}

/**
 * Company selection actions
 */
export interface CompanySelectionActions {
  setParentCompany: (companyId: string) => void
  setActiveCompany: (companyId: string, type: 'parent' | 'child') => void
  switchCompany: (companyId: string, type: 'parent' | 'child') => Promise<void>
  selectCompany: (companyId: string, type: 'parent' | 'child') => Promise<void>
  refreshCompanies: () => Promise<void>
  clearSelection: () => void
  setLastUsedCompany: (companyId: string) => void
  getLastUsedCompany: () => string | null
}

/**
 * Company selector configuration for different presentation modes
 */
export type CompanySelectorMode = 'full-page' | 'embedded' | 'compact'

export interface CompanySelectorConfig {
  mode: CompanySelectorMode
  showCreateButton?: boolean
  showSearch?: boolean
  showHierarchy?: boolean
  allowParentSelection?: boolean
  allowChildSelection?: boolean
  autoSelectSingle?: boolean
  onSelect?: (company: Company, type: 'parent' | 'child') => void
  onCreate?: () => void
}

/**
 * API response types
 */
export interface CompaniesResponse {
  docs: Company[]
  totalDocs: number
  limit: number
  page: number
  totalPages: number
  hasNextPage: boolean
  hasPrevPage: boolean
}

export interface CompanyResponse {
  doc: Company
}

/**
 * Create company request
 */
export interface CreateCompanyRequest {
  name: string
  code?: string
  type: CompanyType
  parent?: string // Parent company ID for child companies
  slug: string
  contactInfo?: CompanyContactInfo
  location?: CompanyLocation
  pan?: string
  description?: string
}

/**
 * User's accessible companies (from session/user data)
 */
export interface UserAccessibleCompanies {
  parentCompanies: ParentCompany[]
  childCompanies: ChildCompany[]
  lastUsedCompanyId?: string
}