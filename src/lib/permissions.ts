/**
 * Shared permission registry (Layer 3).
 *
 * One pure-TypeScript resolver used by:
 *   - the server (`src/utilities/companyConfiguration.ts`, collection hooks,
 *     posting endpoints) to enforce actions
 *   - the billing SPA to render the matrix and hide actions/nav the user
 *     cannot perform
 *
 * Permission keys are `resource:action` where resource is a module, a
 * transaction type or a special area (users, roles, company, reports, audit).
 * Patterns support `*`, `resource:*` and `*:action`.
 */

import {
  MODULES,
  TRANSACTIONS,
  isModuleAvailable,
  isTransactionAvailable,
  type CompanyConfiguration,
  type ModuleKey,
  type ResolvedCapabilities,
  type TransactionKey,
} from './capabilities'

/* ── Actions and resources ──────────────────────────────────────── */

export const PERMISSION_ACTIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'submit',
  'approve',
  'reject',
  'post',
  'reverse',
  'export',
  'configure',
] as const

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

export const ACTION_LABELS: Record<PermissionAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  submit: 'Submit',
  approve: 'Approve',
  reject: 'Reject',
  post: 'Post',
  reverse: 'Reverse',
  export: 'Export',
  configure: 'Configure',
}

/** Areas that are not modules or document types. */
export const SPECIAL_RESOURCES = [
  'company',
  'users',
  'roles',
  'settings',
  'reports',
  'audit',
  'approvals',
  'expense-claims',
  'fixed-assets',
  'bank-statements',
  'members',
  'items',
  'parties',
  'stock-movements',
  'documents',
  'journal-entries',
] as const

export type SpecialResource = (typeof SPECIAL_RESOURCES)[number]
export type PermissionResource = ModuleKey | TransactionKey | SpecialResource

export const RESOURCE_LABELS: Record<string, string> = {
  ...Object.fromEntries(MODULES.map((m) => [m.key, m.label])),
  ...Object.fromEntries(TRANSACTIONS.map((t) => [t.key, t.label])),
  company: 'Company Profile',
  users: 'Users',
  roles: 'Roles & Permissions',
  settings: 'Settings',
  reports: 'Reports',
  audit: 'Audit Log',
  approvals: 'Approvals',
  'expense-claims': 'Expense Claims',
  'fixed-assets': 'Fixed Assets',
  'bank-statements': 'Bank Statements',
  members: 'Members',
  items: 'Items',
  parties: 'Parties',
  'stock-movements': 'Stock Movements',
  documents: 'Transactions',
  'journal-entries': 'Journal Entries',
}

export const RESOURCES: string[] = Array.from(
  new Set<string>([
    ...MODULES.map((m) => m.key),
    ...TRANSACTIONS.map((t) => t.key),
    ...SPECIAL_RESOURCES,
  ]),
)

/* ── Roles ──────────────────────────────────────────────────────── */

export const GLOBAL_ROLES = [
  'user',
  'admin',
  'super-admin',
  'central-treasurer',
  'central-auditor',
  'central-exec',
  'illaka-chair',
  'illaka-treasurer',
  'illaka-secretary',
  'illaka-accountant',
  'illaka-member-officer',
  'viewer',
] as const

export type GlobalRole = (typeof GLOBAL_ROLES)[number]

export const COMPANY_ROLES = [
  'tenant-admin',
  'tenant-viewer',
  'company-admin',
  'accountant',
  'manager',
  'data-entry',
  'inventory-manager',
  'auditor',
] as const

export type CompanyRole = (typeof COMPANY_ROLES)[number]

export const ROLE_LABELS: Record<string, string> = {
  'super-admin': 'Super Admin',
  admin: 'Administrator',
  'central-exec': 'Central Executive',
  'central-treasurer': 'Central Treasurer',
  'central-auditor': 'Central Auditor',
  'illaka-chair': 'Ilaka Chairperson',
  'illaka-treasurer': 'Ilaka Treasurer',
  'illaka-secretary': 'Ilaka Secretary',
  'illaka-accountant': 'Ilaka Accountant',
  'illaka-member-officer': 'Ilaka Member Officer',
  viewer: 'Viewer',
  user: 'User',
  'tenant-admin': 'Company Administrator (legacy)',
  'tenant-viewer': 'Company Viewer (legacy)',
  'company-admin': 'Company Administrator',
  accountant: 'Accountant',
  manager: 'Manager / Approver',
  'data-entry': 'Data Entry Operator',
  'inventory-manager': 'Inventory Manager',
  auditor: 'Auditor',
}

/** Editing/posting actions for the everyday accounting resources. */
const ALL_DATA_ACTIONS: PermissionAction[] = [
  'view',
  'create',
  'edit',
  'delete',
  'submit',
  'approve',
  'reject',
  'post',
  'reverse',
  'export',
]

export interface RolePreset {
  role: string
  label: string
  description: string
  /** Permission patterns (see `matchesPattern`). */
  permissions: string[]
  /** Can open and change company configuration. */
  configure?: boolean
}

const allData = (): string[] => [
  ...RESOURCES.filter((r) => !['users', 'roles', 'settings'].includes(r)).flatMap((r) =>
    ALL_DATA_ACTIONS.map((a) => `${r}:${a}`),
  ),
]

const viewAll = (): string[] => RESOURCES.map((r) => `${r}:view`)

const exportAll = (): string[] => RESOURCES.map((r) => `${r}:export`)

/**
 * Global role presets. These intentionally mirror the access that exists
 * today (`src/access/tenantScoped.ts`) so the migration changes no user's
 * effective capability. Company Administrators can tighten them per company.
 */
export const GLOBAL_ROLE_PRESETS: Record<string, RolePreset> = {
  'super-admin': {
    role: 'super-admin',
    label: ROLE_LABELS['super-admin']!,
    description: 'Unrestricted access to every company and every configuration.',
    permissions: ['*'],
    configure: true,
  },
  admin: {
    role: 'admin',
    label: ROLE_LABELS.admin!,
    description: 'Full access to every company and module.',
    permissions: ['*'],
    configure: true,
  },
  'central-exec': {
    role: 'central-exec',
    label: ROLE_LABELS['central-exec']!,
    description: 'Read and export across companies; manages organisation-wide configuration.',
    permissions: [...viewAll(), ...exportAll(), 'company:edit', 'company:configure', 'roles:configure', 'users:view'],
    configure: true,
  },
  'central-treasurer': {
    role: 'central-treasurer',
    label: ROLE_LABELS['central-treasurer']!,
    description: 'Full accounting and approval access across companies.',
    permissions: [...allData(), 'users:view', 'roles:view', 'approvals:approve', 'approvals:reject'],
    configure: false,
  },
  'central-auditor': {
    role: 'central-auditor',
    label: ROLE_LABELS['central-auditor']!,
    description: 'Read-only access to all companies with export and audit rights.',
    permissions: [...viewAll(), ...exportAll(), 'audit:view'],
    configure: false,
  },
  'illaka-chair': {
    role: 'illaka-chair',
    label: ROLE_LABELS['illaka-chair']!,
    description: 'Company chairperson — full data access and approvals for their company.',
    permissions: [...allData(), 'company:edit'],
    configure: false,
  },
  'illaka-treasurer': {
    role: 'illaka-treasurer',
    label: ROLE_LABELS['illaka-treasurer']!,
    description: 'Company treasurer — full data access, posting and approvals for their company.',
    permissions: [...allData(), 'company:edit'],
    configure: false,
  },
  'illaka-secretary': {
    role: 'illaka-secretary',
    label: ROLE_LABELS['illaka-secretary']!,
    description: 'Company secretary — day-to-day data entry without posting or approvals.',
    permissions: [
      ...RESOURCES.flatMap((r) => ['view', 'create', 'edit', 'delete', 'submit', 'export'].map((a) => `${r}:${a}`)),
      'company:edit',
    ],
    configure: false,
  },
  'illaka-accountant': {
    role: 'illaka-accountant',
    label: ROLE_LABELS['illaka-accountant']!,
    description: 'Company accountant — data entry, posting and export for their company.',
    permissions: [
      ...RESOURCES.flatMap((r) =>
        ['view', 'create', 'edit', 'delete', 'submit', 'post', 'reverse', 'export'].map((a) => `${r}:${a}`),
      ),
    ],
    configure: false,
  },
  'illaka-member-officer': {
    role: 'illaka-member-officer',
    label: ROLE_LABELS['illaka-member-officer']!,
    description: 'Membership officer — member records and membership receipts.',
    permissions: [
      ...RESOURCES.flatMap((r) => ['view', 'create', 'edit', 'submit', 'export'].map((a) => `${r}:${a}`)),
    ],
    configure: false,
  },
  viewer: {
    role: 'viewer',
    label: ROLE_LABELS.viewer!,
    description: 'Read-only access to their assigned company.',
    permissions: [...viewAll(), ...exportAll()],
    configure: false,
  },
  user: {
    role: 'user',
    label: ROLE_LABELS.user!,
    description: 'No billing access.',
    permissions: [],
    configure: false,
  },
}

const companyAll = (): string[] => [
  ...RESOURCES.flatMap((r) => ALL_DATA_ACTIONS.map((a) => `${r}:${a}`)),
  'company:configure',
  'roles:configure',
  'settings:configure',
  'users:create',
  'users:edit',
  'users:delete',
]

/** Per-company role presets. `tenant-admin`/`tenant-viewer` keep legacy meaning. */
export const COMPANY_ROLE_PRESETS: Record<string, RolePreset> = {
  'tenant-admin': {
    role: 'tenant-admin',
    label: ROLE_LABELS['tenant-admin']!,
    description: 'Legacy company administrator — full access to this company.',
    permissions: companyAll(),
    configure: true,
  },
  'tenant-viewer': {
    role: 'tenant-viewer',
    label: ROLE_LABELS['tenant-viewer']!,
    description: 'Legacy company viewer — read-only.',
    permissions: [...viewAll(), ...exportAll()],
    configure: false,
  },
  'company-admin': {
    role: 'company-admin',
    label: ROLE_LABELS['company-admin']!,
    description: 'Manages this company: features, transactions, roles, users and data.',
    permissions: companyAll(),
    configure: true,
  },
  accountant: {
    role: 'accountant',
    label: ROLE_LABELS.accountant!,
    description: 'Records and posts transactions, reports and exports.',
    permissions: [
      ...RESOURCES.flatMap((r) =>
        ['view', 'create', 'edit', 'delete', 'submit', 'post', 'reverse', 'export'].map((a) => `${r}:${a}`),
      ),
      'company:edit',
    ],
    configure: false,
  },
  manager: {
    role: 'manager',
    label: ROLE_LABELS.manager!,
    description: 'Reviews, approves and rejects, with read/export access.',
    permissions: [
      ...RESOURCES.flatMap((r) => ['view', 'approve', 'reject', 'export'].map((a) => `${r}:${a}`)),
      'company:edit',
    ],
    configure: false,
  },
  'data-entry': {
    role: 'data-entry',
    label: ROLE_LABELS['data-entry']!,
    description: 'Enters and submits transactions; cannot post, approve or delete.',
    permissions: [...RESOURCES.flatMap((r) => ['view', 'create', 'edit', 'submit'].map((a) => `${r}:${a}`))],
    configure: false,
  },
  'inventory-manager': {
    role: 'inventory-manager',
    label: ROLE_LABELS['inventory-manager']!,
    description: 'Items, stock movements, goods received and deliveries.',
    permissions: [
      ...['inventory', 'items', 'stock-movements', 'grn', 'delivery-challan', 'purchase-order', 'purchase-invoice'].flatMap(
        (r) =>
          ['view', 'create', 'edit', 'delete', 'submit', 'post', 'reverse', 'export'].map((a) => `${r}:${a}`),
      ),
      'reports:view',
      'reports:export',
    ],
    configure: false,
  },
  auditor: {
    role: 'auditor',
    label: ROLE_LABELS.auditor!,
    description: 'Read-only across the company, with export and audit rights.',
    permissions: [...viewAll(), ...exportAll(), 'audit:view'],
    configure: false,
  },
}

export const ALL_ROLE_PRESETS: Record<string, RolePreset> = {
  ...GLOBAL_ROLE_PRESETS,
  ...COMPANY_ROLE_PRESETS,
}

export function isCompanyRole(role: string): role is CompanyRole {
  return (COMPANY_ROLES as readonly string[]).includes(role)
}

/* ── Pattern matching ───────────────────────────────────────────── */

/** Match a granted pattern against a concrete permission key. */
export function matchesPattern(granted: string, requested: string): boolean {
  if (!granted) return false
  if (granted === '*' || granted === requested) return true
  const [gRes, gAct] = granted.split(':')
  const [rRes, rAct] = requested.split(':')
  if (gRes === '*' && (gAct === '*' || gAct === rAct)) return true
  if (gRes === rRes && (gAct === '*' || !gAct)) return true
  return false
}

export function hasPermissionPattern(patterns: readonly string[], requested: string): boolean {
  return patterns.some((p) => matchesPattern(p, requested))
}

/** Expand patterns into concrete `resource:action` keys for a resource list. */
export function expandPatterns(patterns: readonly string[], resources: readonly string[] = RESOURCES): string[] {
  const out = new Set<string>()
  for (const resource of resources) {
    for (const action of PERMISSION_ACTIONS) {
      const key = `${resource}:${action}`
      if (hasPermissionPattern(patterns, key)) out.add(key)
    }
  }
  return [...out]
}

/* ── Resolution ─────────────────────────────────────────────────── */

export interface EffectivePermissionInput {
  globalRole?: string | null
  /** Roles assigned to the active company (`users.tenants[].roles`). */
  companyRoles?: readonly string[] | null
  configuration?: CompanyConfiguration | null
  capabilities?: ResolvedCapabilities | null
  /** Company-specific overrides: role key → permission patterns. */
  roleOverrides?: Record<string, string[]> | null
}

export interface EffectivePermissions {
  patterns: string[]
  /** Concrete permission keys allowed on currently available resources. */
  permissions: string[]
  /** Role keys that contributed to this resolution. */
  roles: string[]
  isSuperAdmin: boolean
  isCompanyAdmin: boolean
  has: (permission: string) => boolean
  can: (resource: string, action: PermissionAction) => boolean
}

function presetPatterns(role: string, overrides?: Record<string, string[]> | null): string[] {
  const override = overrides?.[role]
  if (Array.isArray(override)) return override
  return ALL_ROLE_PRESETS[role]?.permissions ?? []
}

/**
 * Special areas that live inside a module. When the module is unavailable the
 * area's permissions are not offered, even if a role preset mentions them.
 */
export const RESOURCE_MODULE: Record<string, ModuleKey> = {
  'expense-claims': 'expenses',
  'fixed-assets': 'fixedAssets',
  'bank-statements': 'bankReconciliation',
  members: 'membership',
  items: 'inventory',
  'stock-movements': 'inventory',
}

/** Resources usable in the current capabilities (special areas always count). */
export function availableResources(capabilities?: ResolvedCapabilities | null): string[] {
  if (!capabilities) return RESOURCES
  return RESOURCES.filter((resource) => {
    if (resource in capabilities.modules) {
      return isModuleAvailable(capabilities, resource as ModuleKey)
    }
    if (resource in capabilities.transactions) {
      return isTransactionAvailable(capabilities, resource)
    }
    const owningModule = RESOURCE_MODULE[resource]
    if (owningModule) return isModuleAvailable(capabilities, owningModule)
    return true
  })
}

export function resolveEffectivePermissions({
  globalRole,
  companyRoles,
  capabilities,
  roleOverrides,
}: EffectivePermissionInput): EffectivePermissions {
  const roles = [globalRole, ...(companyRoles ?? [])].filter(
    (r): r is string => typeof r === 'string' && r.length > 0,
  )
  const patterns = new Set<string>()
  let isCompanyAdmin = false
  for (const role of roles) {
    for (const p of presetPatterns(role, roleOverrides)) patterns.add(p)
    if (ALL_ROLE_PRESETS[role]?.configure) isCompanyAdmin = true
    if (role === 'company-admin' || role === 'tenant-admin') isCompanyAdmin = true
  }
  const rolePatterns = [...patterns]
  const resources = availableResources(capabilities)
  const permissions = expandPatterns(rolePatterns, resources)
  const permissionSet = new Set(permissions)
  const isSuperAdmin = globalRole === 'super-admin' || globalRole === 'admin'

  return {
    patterns: rolePatterns,
    permissions,
    roles,
    isSuperAdmin,
    isCompanyAdmin,
    has: (permission: string) => permissionSet.has(permission),
    can: (resource: string, action: PermissionAction) =>
      permissionSet.has(`${resource}:${action}`),
  }
}

/** Anonymous helpers for server checks that only have a user + config. */
export function canConfigureCompany(permissions: EffectivePermissions): boolean {
  return permissions.isSuperAdmin || permissions.isCompanyAdmin
}

export function permissionDescription(role: string): string {
  return ALL_ROLE_PRESETS[role]?.description ?? ''
}
