/**
 * Company Feature - Barrel Exports
 *
 * Unified company selection feature for Syasyah Accounting.
 * Provides types, services, store, hooks, context, components, and pages.
 */

// Types
export * from './types/company.types'

// Services
export * from './services/companyService'

// Store (Zustand)
export {
  useCompanyStore,
  useParentCompanyId,
  useActiveCompanyId,
  useActiveCompanyType,
  useActiveCompany,
  useAvailableCompanies,
  useAvailableChildCompanies,
  useCompanyLoading,
  useCompanyError,
  useSetParentCompany,
  useSetActiveCompany,
  useSwitchCompany,
  useSelectCompany,
  useRefreshCompanies,
  useClearSelection,
} from './store/companyStore'

// Context
export { CompanyProvider, useCompanyContext } from './context/CompanyProvider'

// Hooks
export {
  useCompanies,
  useCompanySelection,
  useActiveCompanyContext,
  useCompanySelectorData as useCompanySelectorDataHook,
} from './hooks/useCompanies'
export { useCompanySearch } from './components/CompanySearch'

// Components
export { CompanyCard, CompactCompanyCard } from './components/CompanyCard'
export { CompanySearch, useCompanySearch as useCompanySearchComponent } from './components/CompanySearch'
export { CompanyList, CompactCompanyList } from './components/CompanyList'
export { CompanyHierarchy } from './components/CompanyHierarchy'
export { CompanySwitcher, CompactCompanySwitcher } from './components/CompanySwitcher'
export { CreateCompanyForm, CreateCompanyModal } from './components/CreateCompanyForm'
export { AccountingLayout } from './components/AccountingLayout'
export {
  CompanySelectionStep,
  ConfigurationStep,
  CompleteStep,
} from './components/SetupWizardSteps'

// Pages
export { CompanySelectionPage } from './pages/CompanySelectionPage'
export { CreateCompanyPage, CreateCompanyPageFromParams } from './pages/CreateCompanyPage'
export { SetupWizardPage, type SetupWizardStep } from './pages/SetupWizardPage'

// Re-export commonly used type combinations
export type {
  Company,
  ParentCompany,
  ChildCompany,
  CompanyType,
  CompanySelectorConfig,
  CompanySelectorMode,
  CompanySelectionState,
  CreateCompanyRequest,
  CompaniesResponse,
  CompanyResponse,
  UserAccessibleCompanies,
} from './types/company.types'

export type {
} from './store/companyStore'