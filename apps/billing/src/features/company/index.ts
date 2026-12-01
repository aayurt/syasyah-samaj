/**
 * Company Feature - Unified Company Selection System
 * 
 * Single company-selection system with multiple entry points:
 * - Setup Wizard (embedded mode)
 * - Post-login (full-page mode)
 * - In-app header switcher (compact mode)
 * 
 * Supports Parent Company → Child Companies hierarchy (2 levels)
 * Reuses existing Tenant collection with type: 'central' | 'illaka'
 */

// Types
export type {
  Company,
  CompanyType,
  CompanyContactInfo,
  CompanyLocation,
  CompanySelectionState,
  CompanySelectionActions,
  UseCompanySelectionReturn,
  CompanySelectorProps,
  CompanySwitcherProps,
  CompanyContextValue,
  CreateCompanyData,
  UseCompaniesReturn,
  UseCompanyContextReturn,
  CompanyEventType,
  CompanyEvent,
} from './types/company.types'

// Services
export {
  fetchCompanies,
  fetchCompany,
  createCompany,
  updateCompany,
  deleteCompany,
  fetchParentCompanies,
  fetchChildCompanies,
  isParentCompany,
  buildCompanyTree,
  getDescendantIds,
  getCompanyWithAncestors,
  validateCompanyCode,
  validateParentCompanyName,
  searchCompanies,
  sortCompanies,
} from './services/companyService'

// Hooks
export { useCompanies } from './hooks/useCompanies'
export { useCompanySelection, useTenantSelection } from './hooks/useCompanySelection'
export { useCompanyContext } from './hooks/useCompanyContext'

// Context
export { CompanyProvider, useCompany } from './context/CompanyProvider'

// Components
export { CompanyCard, CompactCompanyCard } from './components/CompanyCard'
export { CompanyList, FlatCompanyList } from './components/CompanyList'
export { CompanyHierarchy, CompanyBreadcrumb } from './components/CompanyHierarchy'
export { CreateCompanyModal } from './components/CreateCompanyModal'
export { CompanySelector } from './components/CompanySelector'
export { CompanySwitcher } from './components/CompanySwitcher'

// Pages
export { CompanySelectionPage } from './pages/CompanySelectionPage'