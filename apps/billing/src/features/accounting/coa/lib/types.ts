import type { AccountClass, AccountType } from '../../../../lib/types'

export type CoaType = AccountType
export type CoaClass = AccountClass
export type CoaNormalBalance = 'debit' | 'credit'
export type CoaClosingRole = 'none' | 'retained_earnings' | 'accumulated_fund'
export type CoaFinancialStatement = 'balance-sheet' | 'income-statement'
export type CoaAccountStatus = 'active' | 'inactive' | 'blocked' | 'archived'

/** Fully classified GL account as returned by /gl-accounts (depth 1). */
export interface CoaAccount {
  id: number | string
  code?: string | null
  name: string
  description?: string | null
  type: CoaType
  class?: CoaClass | null
  group?: number | CoaGroup | null
  parent?: number | CoaAccount | null
  tenant?: number | string | null
  openingBalance?: number | null
  active?: boolean | null
  status?: CoaAccountStatus | null
  normalBalance?: CoaNormalBalance | null
  financialStatement?: CoaFinancialStatement | null
  statementSection?: string | null
  closingRole?: CoaClosingRole | null
  postingAllowed?: boolean | null
  controlAccount?: boolean | null
  isSystem?: boolean | null
  reconciliationRequired?: boolean | null
  allowManualPosting?: boolean | null
  currencyCode?: string | null
  effectiveFrom?: string | null
  effectiveTo?: string | null
  sourceTemplateAccount?: number | CoaAccount | null
}

export interface CoaGroup {
  id: number | string
  code?: string | null
  name: string
  description?: string | null
  type: CoaType
  parent?: number | CoaGroup | null
  level?: number | null
  tenant?: number | string | null
}

export interface SectionMeta {
  label: string
  financialStatement: CoaFinancialStatement
  defaultType: CoaType
  normalBalance: CoaNormalBalance
  isContra: boolean
  isEquity: boolean
  /** Suggested closing authority for accounts classified in this section. */
  closingRole?: CoaClosingRole
}

export interface CoaWarningCode {
  code: string
  message: string
}

/** Stable taxonomy returned by GET /gl-accounts/meta. */
export interface CoaTaxonomy {
  sections: string[]
  sectionMeta: Record<string, SectionMeta>
  types: CoaType[]
  classes: CoaClass[]
  normalBalances: CoaNormalBalance[]
  closingRoles: CoaClosingRole[]
  protectedFields: string[]
  warningCodes: CoaWarningCode[]
}

export interface AccountReference {
  collection: string
  label: string
  count: number
}

export interface AccountMappingRef {
  id: string
  status?: string
  scope?: string
  templateCode?: string
  templateName?: string
}

/** Delete/update eligibility returned by GET /gl-accounts/:id/integrity. */
export interface AccountIntegrity {
  id: string
  tenant?: number | string | null
  hasActivity: boolean
  isSystem: boolean
  references: AccountReference[]
  defaults: string[]
  mappings: AccountMappingRef[]
  protectedFields: string[]
  editableFields: string[]
  canDeactivate: boolean
  canDelete: boolean
  deleteReasons: string[]
}

export interface CoaCapabilities {
  scope: 'central' | 'illaka' | 'none'
  canView: boolean
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
  canDeactivate: boolean
  canInitializeChart: boolean
  canSeeTemplates: boolean
  canManageTemplates: boolean
  canSeeMappings: boolean
  canManageMappings: boolean
  canCreateSharedHeadings: boolean
}
