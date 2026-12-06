/**
 * Contract between the MCP tool layer and the test-data toolkit.
 *
 * The toolkit creates isolated, deterministic baselines for the six required
 * organization profiles and provides org-scoped cleanup. Implementations live
 * in `src/testkit/`.
 */

import type { AppClient } from '../http/client.js'

export type BaselineKind =
  | 'normal-business'
  | 'non-profit'
  | 'vat-registered'
  | 'non-vat'
  | 'inventory-enabled'
  | 'inventory-disabled'

export interface BaselineRequest {
  kind: BaselineKind
  /** Test run identifier used as a traceability marker. */
  runId?: string
  /** Extra suffix for names to avoid collisions between runs. */
  suffix?: string
  /** Skip opening balances (faster smoke baselines). */
  skipOpeningBalances?: boolean
  /** Skip chart-of-accounts seeding when the org already has accounts. */
  skipChartOfAccounts?: boolean
  /** Fiscal year start; defaults to a deterministic test year. */
  fiscalYear?: { bsYear?: number; startDate?: string; endDate?: string }
}

export interface BaselineKeys {
  cash: string
  bank: string
  accountsReceivable: string
  accountsPayable: string
  salesRevenue: string
  serviceRevenue: string
  purchaseExpense: string
  salaryExpense: string
  rentExpense: string
  vatOutput: string
  vatInput: string
  inventory: string
  costOfGoodsSold: string
  capital: string
  accumulatedSurplus: string
  membershipIncome: string
  donationIncome: string
}

export interface BaselineResult {
  runId: string
  kind: BaselineKind
  tenantId: string
  organization: { id: string; name: string; code: string | null; type: string | null; isNonProfit: boolean; vatEnabled: boolean }
  fiscalYearId: string | null
  /** Account ids by semantic key (resolved by code/name after seeding). */
  accounts: Partial<Record<keyof BaselineKeys, string>>
  accountGroups: string[]
  taxTypes: Array<{ id: string; name: string; rate: number; isVat: boolean }>
  parties: { customerId: string | null; supplierId: string | null }
  items: { trackedItemId: string | null; serviceItemId: string | null }
  users: { adminEmail: string | null; adminId: string | null }
  seeded: { accountCount: number; openingBalancesPosted: boolean }
  warnings: string[]
}

export interface CleanupCollectionCount {
  collection: string
  docs: number
  /** Deleted in execute mode, null in dry-run mode. */
  deleted?: number
}

export interface CleanupPlan {
  tenantId: string
  organizationName: string | null
  dryRun: boolean
  eligible: boolean
  blockedReasons: string[]
  counts: CleanupCollectionCount[]
  totalRecords: number
  organizations: string[]
  usersToDetach: string[]
  notes: string[]
}

export interface TestkitApi {
  createBaseline(client: AppClient, request: BaselineRequest): Promise<BaselineResult>
  previewCleanup(client: AppClient, request: { tenantId: string | number; runId?: string }): Promise<CleanupPlan>
  cleanupOrganization(
    client: AppClient,
    request: { tenantId: string | number; runId?: string; execute?: boolean; maxOrgs?: number },
  ): Promise<CleanupPlan>
  listBaselines(): BaselineResult[]
  baselineSpec(kind: BaselineKind): {
    name: string
    organisationType: string
    isNonProfit: boolean
    vatEnabled: boolean
    modules: Record<string, boolean>
  }
}
