/**
 * Shared capability registry (Layer 1 + Layer 2).
 *
 * ONE source of truth for:
 *   - organisation types and their module presets
 *   - modules, their dependencies and the transactions they own
 *   - document / transaction types
 *   - default, legacy and configured company capabilities
 *
 * This module is intentionally pure TypeScript with no Payload, React or
 * server imports so it can be used by the CMS config, server hooks, the
 * billing SPA and unit tests alike.
 */

import {
  defaultNavigationLayout,
  normaliseNavigationLayout,
  type NavigationLayout,
} from './navigation'

import {
  DEFAULT_ACCOUNTING_POLICY,
  normaliseAccountingPolicy,
  type AccountingPolicy,
} from './accountingFrameworks'

/* ── Organisation types ─────────────────────────────────────────── */

export const ORGANISATION_TYPES = [
  {
    value: 'general',
    label: 'General / Other',
    description: 'A bit of everything — sales, purchases, expenses and banking.',
  },
  {
    value: 'trading',
    label: 'Trading / Retail',
    description: 'Buy and sell goods, track stock and value inventory.',
  },
  {
    value: 'service',
    label: 'Service Business',
    description: 'Bill clients for services, projects and time.',
  },
  {
    value: 'non-profit',
    label: 'Non-Profit / NGO',
    description: 'Donations, grants and restricted funds with VAT awareness.',
  },
  {
    value: 'membership',
    label: 'Membership Organisation',
    description: 'Members, subscriptions and membership receipts.',
  },
  {
    value: 'other',
    label: 'Other',
    description: 'Start minimal and enable modules as needed.',
  },
] as const

export type OrganisationType = (typeof ORGANISATION_TYPES)[number]['value']

export const ORGANISATION_TYPE_VALUES = ORGANISATION_TYPES.map((o) => o.value)

/* ── Modules ────────────────────────────────────────────────────── */

export type ModuleKey =
  | 'sales'
  | 'purchases'
  | 'inventory'
  | 'fixedAssets'
  | 'expenses'
  | 'bankReconciliation'
  | 'payroll'
  | 'membership'
  | 'donations'
  | 'grants'
  | 'projectAccounting'
  | 'costCentres'
  | 'departments'

export type ModuleCategory =
  | 'sales'
  | 'purchasing'
  | 'inventory'
  | 'finance'
  | 'people'
  | 'organisation'

export interface ModuleDefinition {
  key: ModuleKey
  label: string
  description: string
  category: ModuleCategory
  /** Core accounting cannot be disabled; other modules may. */
  core?: boolean
  /** Modules that must be enabled for this module to work. */
  dependencies: ModuleKey[]
  /** Fallback when a company has no explicit configuration. */
  defaultEnabled: boolean
  /** Global BillingSettings kill-switch field, when one exists. */
  globalToggle?: string
}

export const MODULES: readonly ModuleDefinition[] = [
  {
    key: 'sales',
    label: 'Sales',
    description: 'Quotes, orders, sales invoices, credit notes and customer billing.',
    category: 'sales',
    core: true,
    dependencies: [],
    defaultEnabled: true,
  },
  {
    key: 'purchases',
    label: 'Purchases',
    description: 'Purchase orders and bills from suppliers.',
    category: 'purchasing',
    core: true,
    dependencies: [],
    defaultEnabled: true,
  },
  {
    key: 'inventory',
    label: 'Inventory',
    description: 'Stock movements, goods received notes and delivery challans.',
    category: 'inventory',
    dependencies: ['sales', 'purchases'],
    defaultEnabled: true,
  },
  {
    key: 'fixedAssets',
    label: 'Fixed Assets',
    description: 'Asset register, depreciation schedules and disposals.',
    category: 'inventory',
    dependencies: ['purchases'],
    defaultEnabled: true,
  },
  {
    key: 'expenses',
    label: 'Expenses',
    description: 'Expense claims submitted by staff and reimbursed by the company.',
    category: 'finance',
    dependencies: [],
    defaultEnabled: true,
  },
  {
    key: 'bankReconciliation',
    label: 'Bank Reconciliation',
    description: 'Import bank statements and reconcile them against the ledger.',
    category: 'finance',
    dependencies: [],
    defaultEnabled: false,
    globalToggle: 'bankReconciliationEnabled',
  },
  {
    key: 'payroll',
    label: 'Payroll',
    description: 'Payroll runs, salary structures, tax and statutory registers.',
    category: 'people',
    dependencies: [],
    defaultEnabled: true,
    globalToggle: 'payrollEnabled',
  },
  {
    key: 'membership',
    label: 'Membership',
    description: 'Members, membership types and membership fee receipts.',
    category: 'organisation',
    dependencies: [],
    defaultEnabled: true,
  },
  {
    key: 'donations',
    label: 'Donations',
    description: 'Donation receipts and donor tracking.',
    category: 'organisation',
    dependencies: [],
    defaultEnabled: true,
  },
  {
    key: 'grants',
    label: 'Grants',
    description: 'Grant income, restricted funds and grant reporting.',
    category: 'organisation',
    dependencies: ['donations'],
    defaultEnabled: false,
  },
  {
    key: 'projectAccounting',
    label: 'Project Accounting',
    description: 'Track income and costs by project or job.',
    category: 'finance',
    dependencies: [],
    defaultEnabled: false,
  },
  {
    key: 'costCentres',
    label: 'Cost Centres',
    description: 'Allocate expenditure to cost centres.',
    category: 'finance',
    dependencies: [],
    defaultEnabled: false,
  },
  {
    key: 'departments',
    label: 'Departments',
    description: 'Group people and transactions by department.',
    category: 'organisation',
    dependencies: [],
    defaultEnabled: false,
  },
]

export const MODULE_KEYS = MODULES.map((m) => m.key)

export const MODULE_BY_KEY: Record<ModuleKey, ModuleDefinition> = Object.fromEntries(
  MODULES.map((m) => [m.key, m as ModuleDefinition]),
) as Record<ModuleKey, ModuleDefinition>

export const MODULE_LABELS: Record<ModuleKey, string> = Object.fromEntries(
  MODULES.map((m) => [m.key, m.label]),
) as Record<ModuleKey, string>

/* ── Transactions / document types ──────────────────────────────── */

export type TransactionCategory =
  | 'sales'
  | 'purchases'
  | 'cash'
  | 'journal'
  | 'inventory'
  | 'membership'
  | 'donations'
  | 'approval'

export type TransactionKey =
  | 'sales-quote'
  | 'sales-order'
  | 'sales-invoice'
  | 'credit-note'
  | 'purchase-order'
  | 'purchase-invoice'
  | 'debit-note'
  | 'receipt-voucher'
  | 'payment-voucher'
  | 'journal-voucher'
  | 'contra'
  | 'petty-cash-voucher'
  | 'grn'
  | 'delivery-challan'
  | 'membership-receipt'
  | 'donation-receipt'
  | 'contra-voucher'

export interface TransactionDefinition {
  key: TransactionKey
  label: string
  description: string
  module: ModuleKey
  category: TransactionCategory
  /** Core vouchers cannot be switched off — the ledger needs them. */
  core?: boolean
  defaultEnabled: boolean
  /** Field inside BillingSettings.transactionTypeToggles, when one exists. */
  globalToggle?: string
  /** Legacy values should not appear in the settings UI. */
  hidden?: boolean
}

export const TRANSACTIONS: readonly TransactionDefinition[] = [
  {
    key: 'sales-quote',
    label: 'Sales Quote',
    description: 'A priced offer to a customer, convertible to a sales invoice.',
    module: 'sales',
    category: 'sales',
    defaultEnabled: true,
  },
  {
    key: 'sales-order',
    label: 'Sales Order',
    description: 'A confirmed customer order, fulfilled by a delivery challan or invoice.',
    module: 'sales',
    category: 'sales',
    defaultEnabled: true,
  },
  {
    key: 'sales-invoice',
    label: 'Sales Invoice',
    description: 'A customer bill that posts revenue and receivable.',
    module: 'sales',
    category: 'sales',
    defaultEnabled: true,
    globalToggle: 'salesInvoiceEnabled',
  },
  {
    key: 'credit-note',
    label: 'Credit Note',
    description: 'A sales return or reduction issued to a customer.',
    module: 'sales',
    category: 'sales',
    defaultEnabled: true,
    globalToggle: 'creditNoteEnabled',
  },
  {
    key: 'purchase-order',
    label: 'Purchase Order',
    description: 'An order placed with a supplier.',
    module: 'purchases',
    category: 'purchases',
    defaultEnabled: true,
  },
  {
    key: 'purchase-invoice',
    label: 'Purchase Invoice',
    description: 'A supplier bill that posts expense or inventory and payable.',
    module: 'purchases',
    category: 'purchases',
    defaultEnabled: true,
    globalToggle: 'purchaseInvoiceEnabled',
  },
  {
    key: 'debit-note',
    label: 'Debit Note',
    description: 'A purchase return or reduction from a supplier.',
    module: 'purchases',
    category: 'purchases',
    defaultEnabled: true,
    globalToggle: 'debitNoteEnabled',
  },
  {
    key: 'receipt-voucher',
    label: 'Receipt Voucher',
    description: 'Money received into cash or bank.',
    module: 'sales',
    category: 'cash',
    core: true,
    defaultEnabled: true,
    globalToggle: 'receiptVoucherEnabled',
  },
  {
    key: 'payment-voucher',
    label: 'Payment Voucher',
    description: 'Money paid out of cash or bank.',
    module: 'purchases',
    category: 'cash',
    core: true,
    defaultEnabled: true,
    globalToggle: 'paymentVoucherEnabled',
  },
  {
    key: 'journal-voucher',
    label: 'Journal Voucher',
    description: 'A manual double-entry adjustment.',
    module: 'sales',
    category: 'journal',
    core: true,
    defaultEnabled: true,
    globalToggle: 'journalVoucherEnabled',
  },
  {
    key: 'contra',
    label: 'Contra Voucher',
    description: 'A transfer between cash and bank accounts.',
    module: 'sales',
    category: 'journal',
    core: true,
    defaultEnabled: true,
    globalToggle: 'contraVoucherEnabled',
  },
  {
    key: 'petty-cash-voucher',
    label: 'Petty Cash Voucher',
    description: 'Small cash expenses paid from the petty cash float.',
    module: 'expenses',
    category: 'cash',
    defaultEnabled: true,
  },
  {
    key: 'grn',
    label: 'Goods Received Note',
    description: 'Records goods received against a purchase order.',
    module: 'inventory',
    category: 'inventory',
    defaultEnabled: true,
    globalToggle: 'grnEnabled',
  },
  {
    key: 'delivery-challan',
    label: 'Delivery Challan',
    description: 'Records goods delivered against a sales order.',
    module: 'inventory',
    category: 'inventory',
    defaultEnabled: true,
    globalToggle: 'deliveryChallanEnabled',
  },
  {
    key: 'membership-receipt',
    label: 'Membership Receipt',
    description: 'Membership subscription collected from a member.',
    module: 'membership',
    category: 'membership',
    defaultEnabled: true,
  },
  {
    key: 'donation-receipt',
    label: 'Donation Receipt',
    description: 'A donation received from a donor.',
    module: 'donations',
    category: 'donations',
    defaultEnabled: true,
  },
  {
    key: 'contra-voucher',
    label: 'Contra Voucher (legacy)',
    description: 'Legacy contra document type. Hidden from new entries.',
    module: 'sales',
    category: 'journal',
    core: true,
    defaultEnabled: false,
    hidden: true,
  },
]

export const TRANSACTION_KEYS = TRANSACTIONS.map((t) => t.key)

export const TRANSACTION_BY_KEY: Record<TransactionKey, TransactionDefinition> = Object.fromEntries(
  TRANSACTIONS.map((t) => [t.key, t as TransactionDefinition]),
) as Record<TransactionKey, TransactionDefinition>

export const TRANSACTION_LABELS: Record<TransactionKey, string> = Object.fromEntries(
  TRANSACTIONS.map((t) => [t.key, t.label]),
) as Record<TransactionKey, string>

/** Payload field name for a transaction key (`sales-invoice` → `salesInvoice`). */
export function transactionFieldName(key: TransactionKey): string {
  return key.replace(/-([a-z])/g, (_match, c: string) => c.toUpperCase())
}

export const TRANSACTION_FIELD_NAMES: Record<TransactionKey, string> = Object.fromEntries(
  TRANSACTIONS.map((t) => [t.key, transactionFieldName(t.key)]),
) as Record<TransactionKey, string>

export function transactionKeyFromField(field: string): TransactionKey | undefined {
  return TRANSACTIONS.find((t) => TRANSACTION_FIELD_NAMES[t.key] === field)?.key
}

/** Transactions owned by a module (including core ones assigned to it). */
export function transactionsForModule(moduleKey: ModuleKey): TransactionDefinition[] {
  return TRANSACTIONS.filter((t) => t.module === moduleKey && !t.hidden) as TransactionDefinition[]
}

export function modulesForTransaction(transactionKey: TransactionKey): ModuleKey[] {
  const def = TRANSACTION_BY_KEY[transactionKey]
  return def ? [def.module] : []
}

/* ── Configuration shape ────────────────────────────────────────── */

export type ModuleFlags = Record<ModuleKey, boolean>
export type TransactionFlags = Record<TransactionKey, boolean>

export interface ApprovalRules {
  expenseClaimsRequireApproval: boolean
  expenseClaimsThreshold: number
}

export interface CompanyConfiguration {
  organisationType: OrganisationType
  modules: ModuleFlags
  transactions: TransactionFlags
  /** Company-level permission overrides keyed by company role key. */
  rolePermissions: Record<string, string[]>
  approvalRules: ApprovalRules
  /**
   * Company-wide sidebar layout (section/item order, visibility, pins,
   * density). Cosmetics only — `resolveNavigationLayout` still filters every
   * item by entitlement, so a layout can hide a page but never reveal one.
   */
  navigation: NavigationLayout
  /**
   * Company-scoped fixed-asset / intangible / goodwill accounting policy.
   * Kept on the company configuration so two companies can report under
   * different frameworks and a config version records what was used.
   */
  accountingPolicy: AccountingPolicy
}

export type ConfigurationSource = 'company' | 'legacy' | 'defaults'

export interface ResolvedModule {
  key: ModuleKey
  label: string
  enabled: boolean
  /** False when the module itself is on but a dependency is off. */
  available: boolean
  reason: 'core' | 'disabled' | 'dependency' | 'enabled'
  missingDependencies: ModuleKey[]
}

export interface ResolvedTransaction {
  key: TransactionKey
  label: string
  module: ModuleKey
  enabled: boolean
  available: boolean
  reason: 'core' | 'enabled' | 'disabled' | 'module-disabled' | 'module-unavailable'
}

export interface ResolvedCapabilities {
  configuration: CompanyConfiguration
  source: ConfigurationSource
  modules: Record<ModuleKey, ResolvedModule>
  transactions: Record<string, ResolvedTransaction>
}

/* ── Defaults, presets, legacy ──────────────────────────────────── */

export const BASE_MODULE_FLAGS: ModuleFlags = Object.fromEntries(
  MODULES.map((m) => [m.key, m.defaultEnabled]),
) as ModuleFlags

export function defaultModuleFlags(): ModuleFlags {
  return { ...BASE_MODULE_FLAGS }
}

export function defaultTransactionFlags(modules: ModuleFlags = defaultModuleFlags()): TransactionFlags {
  const out = {} as TransactionFlags
  for (const t of TRANSACTIONS) {
    out[t.key] = t.core ? true : Boolean(modules[t.module] && t.defaultEnabled)
  }
  return out
}

export const DEFAULT_APPROVAL_RULES: ApprovalRules = {
  expenseClaimsRequireApproval: false,
  expenseClaimsThreshold: 0,
}

export function defaultCompanyConfiguration(): CompanyConfiguration {
  const modules = defaultModuleFlags()
  return {
    organisationType: 'general',
    modules,
    transactions: defaultTransactionFlags(modules),
    rolePermissions: {},
    approvalRules: { ...DEFAULT_APPROVAL_RULES },
    navigation: defaultNavigationLayout(),
    accountingPolicy: normaliseAccountingPolicy(DEFAULT_ACCOUNTING_POLICY),
  }
}

/**
 * Presets per organisation type.
 *
 * `sales` and `purchases` are core and always on. Each preset starts from a
 * minimal base and opts modules in — applying a preset must be explicit in
 * the UI and must never delete data.
 */
export function presetModuleFlags(type: OrganisationType): ModuleFlags {
  const flags = defaultModuleFlags()
  // Start from "minimal but safe": the ledger works, optional modules are off.
  for (const key of MODULE_KEYS) flags[key] = false
  flags.sales = true
  flags.purchases = true
  flags.expenses = true

  switch (type) {
    case 'trading':
      flags.inventory = true
      flags.fixedAssets = true
      flags.bankReconciliation = true
      break
    case 'service':
      flags.fixedAssets = true
      flags.bankReconciliation = true
      flags.projectAccounting = true
      break
    case 'non-profit':
      flags.donations = true
      flags.grants = true
      flags.membership = true
      flags.bankReconciliation = true
      flags.payroll = false
      break
    case 'membership':
      flags.membership = true
      flags.donations = true
      flags.bankReconciliation = true
      flags.payroll = true
      break
    case 'general':
    default:
      flags.bankReconciliation = true
      break
  }
  return flags
}

export function applyPreset(type: OrganisationType): CompanyConfiguration {
  const modules = presetModuleFlags(type)
  return {
    organisationType: type,
    modules,
    transactions: defaultTransactionFlags(modules),
    rolePermissions: {},
    approvalRules: { ...DEFAULT_APPROVAL_RULES },
    navigation: defaultNavigationLayout(),
    accountingPolicy: normaliseAccountingPolicy(DEFAULT_ACCOUNTING_POLICY),
  }
}

/** Flags read from the legacy organisation-wide BillingSettings globe. */
export interface LegacySettingsFlags {
  payrollEnabled?: boolean | null
  bankReconciliationEnabled?: boolean | null
  transactionTypeToggles?: Record<string, boolean | null | undefined> | null
}

/**
 * Legacy companies (created before per-company configuration existed) must
 * keep exactly the capabilities they have today. This is the fallback used
 * whenever `Tenants.configuration` is absent.
 */
export function legacyCompanyConfiguration(settings?: LegacySettingsFlags | null): CompanyConfiguration {
  const config = defaultCompanyConfiguration()
  if (settings) {
    config.modules.payroll = settings.payrollEnabled !== false
    config.modules.bankReconciliation = Boolean(settings.bankReconciliationEnabled)
    const toggles = settings.transactionTypeToggles
    if (toggles) {
      for (const t of TRANSACTIONS) {
        if (!t.globalToggle) continue
        const value = toggles[t.globalToggle]
        if (typeof value === 'boolean') config.transactions[t.key] = value
      }
    }
  }
  // Core vouchers are always available to the ledger.
  for (const t of TRANSACTIONS) if (t.core) config.transactions[t.key] = true
  return config
}

/* ── Normalisation ──────────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * Merge a stored (possibly partial / older) configuration into a complete one.
 * Missing module flags fall back to the organisation preset; missing
 * transaction flags follow their module and their product default.
 * Core modules and core vouchers are always enabled.
 *
 * `navigation` is resolved by the shared navigation normaliser rather than the
 * loops below: a configuration cached before layouts existed has no
 * `navigation` key at all, and must still resolve to a renderable layout
 * instead of `undefined`.
 */
export function normaliseCompanyConfiguration(
  raw: unknown,
  fallback?: CompanyConfiguration,
): CompanyConfiguration {
  const base = fallback
    ? {
        ...fallback,
        modules: { ...fallback.modules },
        transactions: { ...fallback.transactions },
        rolePermissions: { ...fallback.rolePermissions },
        approvalRules: { ...fallback.approvalRules },
        // Re-normalising the fallback gives us a deep copy (sections, items,
        // pins) that no caller can mutate behind the resolver's back.
        navigation: normaliseNavigationLayout(fallback.navigation),
        accountingPolicy: normaliseAccountingPolicy(fallback.accountingPolicy),
      }
    : defaultCompanyConfiguration()
  if (!isRecord(raw)) return base

  const organisationType = (ORGANISATION_TYPE_VALUES as readonly string[]).includes(String(raw.organisationType))
    ? (raw.organisationType as OrganisationType)
    : base.organisationType

  const modules = { ...base.modules }
  if (isRecord(raw.modules)) {
    for (const mod of MODULES) {
      const v = raw.modules[mod.key]
      if (typeof v === 'boolean') modules[mod.key] = v
    }
  }
  for (const mod of MODULES) if (mod.core) modules[mod.key] = true

  const transactions = { ...base.transactions }
  if (isRecord(raw.transactions)) {
    for (const t of TRANSACTIONS) {
      const v =
        raw.transactions[TRANSACTION_FIELD_NAMES[t.key]] ??
        raw.transactions[t.key]
      if (typeof v === 'boolean') transactions[t.key] = v
    }
  }
  for (const t of TRANSACTIONS) {
    if (t.core) transactions[t.key] = true
    else if (!modules[t.module]) transactions[t.key] = false
  }

  const rolePermissions: Record<string, string[]> = {}
  if (isRecord(raw.rolePermissions)) {
    for (const [key, value] of Object.entries(raw.rolePermissions)) {
      if (Array.isArray(value)) rolePermissions[key] = value.filter((v): v is string => typeof v === 'string')
    }
  }

  const approvalRules: ApprovalRules = { ...base.approvalRules }
  if (isRecord(raw.approvalRules)) {
    approvalRules.expenseClaimsRequireApproval = boolOr(
      raw.approvalRules.expenseClaimsRequireApproval,
      approvalRules.expenseClaimsRequireApproval,
    )
    const threshold = Number(raw.approvalRules.expenseClaimsThreshold)
    if (Number.isFinite(threshold) && threshold >= 0) approvalRules.expenseClaimsThreshold = threshold
  }

  return {
    organisationType,
    modules,
    transactions,
    rolePermissions,
    approvalRules,
    navigation: normaliseNavigationLayout(raw.navigation, base.navigation),
    accountingPolicy: normaliseAccountingPolicy(raw.accountingPolicy, base.accountingPolicy),
  }
}

/* ── Dependency resolution ──────────────────────────────────────── */

/**
 * Resolve module availability. A module with a disabled dependency is not
 * available even if its own flag is on; the caller can surface the reason.
 */
export function resolveModules(config: CompanyConfiguration): Record<ModuleKey, ResolvedModule> {
  const out = {} as Record<ModuleKey, ResolvedModule>
  for (const mod of MODULES) {
    const enabled = Boolean(config.modules[mod.key])
    const missingDependencies = mod.dependencies.filter((d) => !config.modules[d])
    out[mod.key] = {
      key: mod.key,
      label: mod.label,
      enabled,
      available: enabled && missingDependencies.length === 0,
      reason: mod.core ? 'core' : !enabled ? 'disabled' : missingDependencies.length ? 'dependency' : 'enabled',
      missingDependencies,
    }
  }
  return out
}

export function resolveTransactions(
  config: CompanyConfiguration,
  modules: Record<ModuleKey, ResolvedModule> = resolveModules(config),
): Record<string, ResolvedTransaction> {
  const out: Record<string, ResolvedTransaction> = {}
  for (const t of TRANSACTIONS) {
    const moduleResolved = modules[t.module]
    const moduleAvailable = Boolean(moduleResolved?.available)
    const enabled = Boolean(config.transactions[t.key])
    out[t.key] = {
      key: t.key,
      label: t.label,
      module: t.module,
      enabled,
      available: enabled && moduleAvailable,
      reason: t.core
        ? 'core'
        : !enabled
          ? 'disabled'
          : !moduleResolved?.enabled
            ? 'module-disabled'
            : !moduleAvailable
              ? 'module-unavailable'
              : 'enabled',
    }
  }
  return out
}

export function resolveCapabilities(
  config: CompanyConfiguration,
  source: ConfigurationSource = 'company',
): ResolvedCapabilities {
  const modules = resolveModules(config)
  return {
    configuration: config,
    source,
    modules,
    transactions: resolveTransactions(config, modules),
  }
}

export function isModuleAvailable(
  capabilities: Pick<ResolvedCapabilities, 'modules'>,
  key: ModuleKey,
): boolean {
  return Boolean(capabilities.modules[key]?.available)
}

export function isTransactionAvailable(
  capabilities: Pick<ResolvedCapabilities, 'transactions'>,
  key: string,
): boolean {
  return Boolean(capabilities.transactions[key]?.available)
}

/* ── Validation ─────────────────────────────────────────────────── */

export interface ConfigurationIssue {
  code: string
  message: string
  module?: ModuleKey
}

export interface ConfigurationValidation {
  ok: boolean
  errors: ConfigurationIssue[]
  warnings: ConfigurationIssue[]
}

/** Detect dependency cycles in the module graph (safe for future modules). */
function findModuleCycles(): ModuleKey[][] {
  const cycles: ModuleKey[][] = []
  const visiting = new Set<ModuleKey>()
  const visited = new Set<ModuleKey>()
  const path: ModuleKey[] = []

  const visit = (key: ModuleKey) => {
    if (visited.has(key)) return
    if (visiting.has(key)) {
      const start = path.indexOf(key)
      if (start >= 0) cycles.push([...path.slice(start), key])
      return
    }
    visiting.add(key)
    path.push(key)
    for (const dep of MODULE_BY_KEY[key]?.dependencies ?? []) visit(dep)
    path.pop()
    visiting.delete(key)
    visited.add(key)
  }
  for (const mod of MODULES) visit(mod.key)
  return cycles
}

export function validateCompanyConfiguration(config: CompanyConfiguration): ConfigurationValidation {
  const errors: ConfigurationIssue[] = []
  const warnings: ConfigurationIssue[] = []

  for (const cycle of findModuleCycles()) {
    errors.push({
      code: 'MODULE_CYCLE',
      message: `Module dependencies form a cycle: ${cycle.join(' → ')}.`,
    })
  }

  for (const mod of MODULES) {
    if (!config.modules[mod.key]) continue
    for (const dep of mod.dependencies) {
      if (config.modules[dep]) continue
      errors.push({
        code: 'DEPENDENCY_DISABLED',
        module: mod.key,
        message: `${mod.label} requires ${MODULE_LABELS[dep]}. Enable ${MODULE_LABELS[dep]} first or turn ${mod.label} off.`,
      })
    }
  }

  for (const t of TRANSACTIONS) {
    if (!config.transactions[t.key]) continue
    if (!config.modules[t.module]) {
      errors.push({
        code: 'TRANSACTION_MODULE_DISABLED',
        module: t.module,
        message: `${t.label} belongs to ${MODULE_LABELS[t.module]}, which is turned off.`,
      })
    }
  }

  if (config.approvalRules.expenseClaimsRequireApproval && config.approvalRules.expenseClaimsThreshold < 0) {
    errors.push({
      code: 'INVALID_APPROVAL_THRESHOLD',
      message: 'The expense approval threshold cannot be negative.',
    })
  }

  // Warnings: a module on but with no usable transactions is legal (it may
  // still have its own screens), but it is worth surfacing in the UI.
  for (const mod of MODULES) {
    if (mod.core || !config.modules[mod.key]) continue
    const owned = TRANSACTIONS.filter((t) => t.module === mod.key && !t.hidden)
    if (owned.length > 0 && owned.every((t) => !config.transactions[t.key])) {
      warnings.push({
        code: 'MODULE_WITHOUT_TRANSACTIONS',
        module: mod.key,
        message: `${mod.label} is enabled but all of its transaction types are off.`,
      })
    }
  }

  return { ok: errors.length === 0, errors, warnings }
}

/** Modules that would become invalid if `key` were turned off. */
export function dependentModules(key: ModuleKey): ModuleKey[] {
  return MODULES.filter((m) => m.dependencies.includes(key)).map((m) => m.key)
}

/**
 * Apply a module toggle the way the UI (and PATCH validation) expects:
 * turning a module off also turns its transactions off; turning one on
 * re-enables its non-core transactions that default to on.
 */
export function withModuleEnabled(
  config: CompanyConfiguration,
  key: ModuleKey,
  enabled: boolean,
): CompanyConfiguration {
  const modules = { ...config.modules, [key]: enabled }
  const transactions = { ...config.transactions }
  if (!enabled) {
    for (const t of TRANSACTIONS) if (t.module === key && !t.core) transactions[t.key] = false
  } else {
    for (const t of TRANSACTIONS) {
      if (t.module === key && !t.core && t.defaultEnabled && !config.transactions[t.key]) {
        transactions[t.key] = true
      }
    }
  }
  return { ...config, modules, transactions }
}

/** Merge a stored configuration snapshot read from Payload into our shape. */
export function readStoredConfiguration(tenant: unknown): unknown {
  if (!isRecord(tenant)) return undefined
  return tenant.configuration
}
