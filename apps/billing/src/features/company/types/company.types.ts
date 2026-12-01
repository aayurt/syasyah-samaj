/**
 * Unified Company Types
 * 
 * Replaces TenantOption with a more complete company model that supports
 * hierarchy, selection state, and accounting context.
 */

export type CompanyType = 'central' | 'illaka'

export interface CompanyContactInfo {
  phone?: string
  email?: string
}

export interface CompanyLocation {
  address?: string
  city?: string
  state?: string
  latitude?: number
  longitude?: number
  mapUrl?: string
}

export interface Company {
  id: string
  code: string
  name: string
  type: CompanyType
  parentId: string | null
  parent?: Company | null
  children?: Company[]
  active: boolean
  pan?: string
  slug?: string
  contactInfo?: CompanyContactInfo
  location?: CompanyLocation
  description?: string
  coverImage?: string
  enabled?: boolean
  allowSubCompanies?: boolean
  isNonProfit?: boolean
  vatEnabled?: boolean
  allowPublicRead?: boolean
  domain?: string
  gallery?: Array<{ image: string }>
  createdAt?: string
  updatedAt?: string
}

/** Flat list of companies (as returned from API) */
export type CompanyList = Company[]

/** Company with resolved parent reference */
export interface CompanyWithParent extends Company {
  parent: Company | null
}

/** Selection state managed by useCompanySelection */
export interface CompanySelectionState {
  /** Currently selected company (parent or child) */
  selectedCompanyId: string | null
  /** Selected parent company (for hierarchy navigation) */
  selectedParentId: string | null
  /** Last selected company for convenience (30-day persistence) */
  lastSelectedCompanyId: string | null
  /** Whether explicit selection is required (central users) */
  isSelectionRequired: boolean
  /** Whether selection is implicit (illaka users locked to their company) */
  isImplicit: boolean
  /** Loading state during initialization */
  isLoading: boolean
}

/** Actions returned by useCompanySelection */
export interface CompanySelectionActions {
  /** Select a company (parent or child) */
  selectCompany: (companyId: string) => void
  /** Select a parent company (shows its children) */
  selectParentCompany: (parentId: string | null) => void
  /** Clear selection (logout/switch user) */
  clearSelection: () => void
  /** Open/close selection modal */
  setModalOpen: (open: boolean) => void
  /** Modal open state */
  isModalOpen: boolean
  /** Close modal (with validation) */
  closeModal: () => void
}

/** Full return type for useCompanySelection */
export interface UseCompanySelectionReturn extends CompanySelectionState, CompanySelectionActions {
  handleSelect: (companyId: string) => void
  handleSelectParent: (parentId: string | null) => void
  clearSelection: () => void
  closeModal: () => void
  setModalOpen: (open: boolean) => void
  isModalOpen: boolean
  selectedCompanyId: string | null
  selectedParentId: string | null
  lastSelectedCompanyId: string | null
  isSelectionRequired: boolean
  isLoading: boolean
  isImplicit: boolean
}

/** Configuration for CompanySelector component */
export type SelectorMode = 'full-page' | 'embedded' | 'compact'

/** Props for CompanyList component */
export interface CompanyListProps {
  companies: Company[]
  selectedId?: string
  selectedParentId?: string
  mode?: 'flat' | 'hierarchy'
  onSelect: (company: Company) => void
  onSelectParent?: (parentId: string | null) => void
  searchPlaceholder?: string
  showSearch?: boolean
  showFilter?: boolean
  emptyMessage?: string
  className?: string
}

export interface CompanySelectorProps {
  mode: SelectorMode
  /** Called when a company is selected */
  onSelect: (company: Company) => void
  /** Called when a parent company is selected (for hierarchy) */
  onSelectParent?: (parentId: string | null) => void
  /** Called when modal should close */
  onClose?: () => void
  /** Pre-selected company ID */
  selectedCompanyId?: string | null
  /** Selected parent company ID (for hierarchy) */
  selectedParentId?: string | null
  /** Called when user wants to create a new company */
  onCreate?: () => void
  /** Show search input */
  showSearch?: boolean
  /** Show create button */
  showCreateButton?: boolean
  /** Allow creating parent companies (super-admin) */
  allowCreateParent?: boolean
  /** Additional CSS classes */
  className?: string
  /** Disable selection (view-only) */
  disabled?: boolean
  /** Custom empty state message */
  emptyMessage?: string
  /** Custom loading message */
  loadingMessage?: string
  /** Custom title */
  title?: string
  /** Custom subtitle */
  subtitle?: string
}

/** Props for CompanySwitcher (header compact mode) */
export interface CompanySwitcherProps {
  /** Currently selected company ID */
  selectedCompanyId?: string
  /** Callback when company is selected */
  onSelect: (companyId: string) => void
  /** Callback to close dropdown */
  onClose: () => void
  /** Show create button for central users */
  showCreateButton?: boolean
  /** Allow creating parent companies (super-admin) */
  allowCreateParent?: boolean
  /** Custom className */
  className?: string
  /** Show company code */
  showCode?: boolean
  /** Trigger button variant */
  variant?: 'default' | 'ghost' | 'outline'
}

/** Context value for CompanyProvider */
export interface CompanyContextValue {
  /** All companies (flat list) */
  companies: Company[]
  /** Companies grouped by parent */
  companiesByParent: Map<string, Company[]>
  /** Parent companies only */
  parentCompanies: Company[]
  /** Child companies of current parent */
  childCompanies: Company[]
  /** Currently active company */
  activeCompany: Company | null
  /** Currently selected parent company */
  selectedParent: Company | null
  /** Loading state */
  loading: boolean
  /** Error state */
  error: string | null
  /** Refresh companies from server */
  refreshCompanies: () => Promise<void>
  /** Select a company (sets as active) */
  selectCompany: (companyId: string) => void
  /** Select parent company (for hierarchy) */
  selectParentCompany: (parentId: string | null) => void
  /** Create a new company */
  createCompany: (data: CreateCompanyData) => Promise<Company>
  /** Update a company */
  updateCompany: (id: string, data: Partial<CreateCompanyData>) => Promise<Company>
  /** Delete a company */
  deleteCompany: (id: string) => Promise<void>
  /** Get child companies for a parent */
  getChildCompanies: (parentId: string) => Company[]
  /** Get parent company */
  getParentCompany: (companyId: string) => Company | undefined
  /** Get full ancestor chain for a company */
  getAncestors: (companyId: string) => Company[]
  /** Get all descendant IDs for a company */
  getDescendants: (companyId: string) => Company[]
  /** Check if company is a parent (central) */
  isParent: (companyId: string) => boolean
}

/** Data for creating/updating a company */
export interface CreateCompanyData {
  name: string
  code: string
  type: CompanyType
  parentId?: string | null
  pan?: string
  slug?: string
  active?: boolean
  contactInfo?: CompanyContactInfo
  location?: CompanyLocation
  description?: string
  allowSubCompanies?: boolean
  isNonProfit?: boolean
  vatEnabled?: boolean
}

/** Hook return for useCompanies */
export interface UseCompaniesReturn {
  companies: Company[]
  parentCompanies: Company[]
  childCompanies: Company[]
  companiesByParent: Map<string, Company[]>
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  getCompany: (id: string) => Company | undefined
  getChildren: (parentId: string) => Company[]
  getParent: (companyId: string) => Company | undefined
  search: (query: string) => Company[]
  tree: Company[]
  createCompany: (data: CreateCompanyData) => Promise<Company>
  updateCompany: (id: string, data: Partial<CreateCompanyData>) => Promise<Company>
  deleteCompany: (id: string) => Promise<void>
}

/** Hook return for useCompanyContext (accounting context) */
export interface UseCompanyContextReturn {
  /** Active company for accounting operations */
  activeCompany: Company | null
  /** Active company ID (for API calls) */
  activeCompanyId: string | null
  /** Parent company ID (for consolidated views) */
  parentCompanyId: string | null
  /** Whether we're viewing a child company */
  isChildCompany: boolean
  /** Fiscal year scoped to active company */
  fiscalYearId: string | null
  /** Chart of accounts scoped to active company */
  chartOfAccounts: any[] // Will be typed properly when integrated
  /** Loading state */
  loading: boolean
  /** Error state */
  error: string | null
  /** Switch active company */
  switchCompany: (companyId: string) => Promise<void>
  /** Refresh company-scoped data */
  refreshCompanyData: () => Promise<void>
}

/** Event types for company changes */
export type CompanyEventType = 
  | 'company-selected' 
  | 'company-created' 
  | 'company-updated' 
  | 'company-deleted'
  | 'parent-changed'

export interface CompanyEvent {
  type: CompanyEventType
  companyId: string
  parentId?: string
  timestamp: number
}