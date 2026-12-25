/**
 * Server-side company configuration + permission resolution (Layers 1–3).
 *
 * Every capability decision on the server goes through this module so
 * feature toggles and permissions are enforced in the backend, not only in
 * the UI. It is deliberately dependency-light: callers pass a Payload
 * instance, a user and a tenant id.
 *
 * Backward compatibility: a company with no stored `configuration` resolves
 * to the existing global BillingSettings flags (`source: 'legacy'`).
 */

import { APIError } from 'payload'
import type { Payload, PayloadRequest } from 'payload'
import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities'

import {
  MODULES,
  TRANSACTIONS,
  TRANSACTION_FIELD_NAMES,
  applyPreset,
  defaultCompanyConfiguration,
  isModuleAvailable,
  isTransactionAvailable,
  legacyCompanyConfiguration,
  normaliseCompanyConfiguration,
  resolveCapabilities,
  type CompanyConfiguration,
  type LegacySettingsFlags,
  type ModuleKey,
  type ResolvedCapabilities,
} from '@/lib/capabilities'
import {
  resolveEffectivePermissions,
  type EffectivePermissions,
  type PermissionAction,
} from '@/lib/permissions'
import { extractID } from '@/utilities/extractID'
import { getUserTenantIDs } from '@/utilities/getUserTenantIDs'

export const FEATURE_DISABLED = 'FEATURE_DISABLED'
export const TRANSACTION_DISABLED = 'TRANSACTION_DISABLED'
export const PERMISSION_DENIED = 'PERMISSION_DENIED'

export function featureDisabledError(message: string): APIError {
  return new APIError(message, 403, { code: FEATURE_DISABLED, error: message }, true)
}

export function transactionDisabledError(message: string): APIError {
  return new APIError(message, 403, { code: TRANSACTION_DISABLED, error: message }, true)
}

export function permissionDeniedError(message: string): APIError {
  return new APIError(message, 403, { code: PERMISSION_DENIED, error: message }, true)
}

/** Read the tenant selected for this request (header, cookie, then user). */
export function requestTenantId(
  req: Pick<PayloadRequest, 'headers' | 'user'> & { context?: any },
  explicit?: string | number | null,
): string | undefined {
  if (explicit != null && explicit !== '') return String(extractID(explicit as any))

  const fromContext = (req.context as any)?.tenant
  if (fromContext != null && fromContext !== '') return String(extractID(fromContext))

  const header = req.headers?.get?.('x-tenant')
  if (header) return header

  const cookie = getTenantFromCookie(req.headers as Headers, 'text')
  if (cookie != null) return String(cookie)

  const assigned = getUserTenantIDs(req.user as any)
  return assigned.length > 0 ? String(assigned[0]) : undefined
}

export interface LoadedCompanyConfiguration {
  tenantId?: string
  tenant: any | null
  settings: LegacySettingsFlags | null
  capabilities: ResolvedCapabilities
}

let settingsCache = new WeakMap<Payload, LegacySettingsFlags | null>()

/** Test/seed helper — forget the per-process settings read cache. */
export function clearCompanyConfigurationCache(): void {
  settingsCache = new WeakMap()
}

async function getGlobalSettings(payload: Payload): Promise<LegacySettingsFlags | null> {
  if (settingsCache.has(payload)) return settingsCache.get(payload) ?? null
  let settings: LegacySettingsFlags | null = null
  try {
    settings = (await payload.findGlobal({
      slug: 'billing-settings',
      depth: 0,
      overrideAccess: true,
    })) as any
  } catch {
    settings = null
  }
  settingsCache.set(payload, settings)
  return settings
}

function hasExplicitConfiguration(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false
  if (Number(raw.configVersion) > 0) return true
  if (raw.configUpdatedAt || raw.configPreset) return true
  if (raw.organisationType && raw.organisationType !== 'general') return true

  // Payload fills missing checkbox/group fields with their declared defaults.
  // An untouched company therefore arrives here looking like a complete
  // configuration even though nothing has been saved. Compare against the
  // default snapshot so only real differences count as explicit.
  const defaults = defaultCompanyConfiguration()
  const modules = raw.modules && typeof raw.modules === 'object' ? raw.modules : {}
  for (const mod of MODULES) {
    if (typeof modules[mod.key] === 'boolean' && modules[mod.key] !== defaults.modules[mod.key]) {
      return true
    }
  }
  const transactions = raw.transactions && typeof raw.transactions === 'object' ? raw.transactions : {}
  for (const t of TRANSACTIONS) {
    const value =
      transactions[TRANSACTION_FIELD_NAMES[t.key]] ?? transactions[t.key]
    if (typeof value === 'boolean' && value !== defaults.transactions[t.key]) return true
  }
  if (raw.rolePermissions && typeof raw.rolePermissions === 'object') {
    if (Object.keys(raw.rolePermissions).length > 0) return true
  }
  if (raw.approvalRules && typeof raw.approvalRules === 'object') {
    if (
      typeof raw.approvalRules.expenseClaimsRequireApproval === 'boolean' &&
      raw.approvalRules.expenseClaimsRequireApproval !== defaults.approvalRules.expenseClaimsRequireApproval
    ) {
      return true
    }
    const threshold = Number(raw.approvalRules.expenseClaimsThreshold)
    if (Number.isFinite(threshold) && threshold !== defaults.approvalRules.expenseClaimsThreshold) {
      return true
    }
  }
  return false
}

/** Resolve the stored configuration into a complete, defaulted snapshot. */
export function configurationFromTenant(
  tenant: any | null,
  settings: LegacySettingsFlags | null,
): { configuration: CompanyConfiguration; source: 'company' | 'legacy' } {
  const raw = tenant?.configuration
  if (hasExplicitConfiguration(raw)) {
    const orgType = raw?.organisationType || 'general'
    const base = applyPreset(orgType)
    return { configuration: normaliseCompanyConfiguration(raw, base), source: 'company' }
  }
  return {
    configuration: legacyCompanyConfiguration(settings ?? {}),
    source: 'legacy',
  }
}

/**
 * Load and resolve a company's configuration. `tenantId` omitted resolves to
 * the request's selected tenant by the caller; here it means organisation
 * defaults (used by admin screens that are not company-specific).
 */
export async function getCompanyConfiguration(
  payload: Payload,
  tenantId?: string | number | null,
): Promise<LoadedCompanyConfiguration> {
  const settings = await getGlobalSettings(payload)
  if (tenantId == null || tenantId === '') {
    return {
      tenantId: undefined,
      tenant: null,
      settings,
      capabilities: resolveCapabilities(defaultCompanyConfiguration(), 'defaults'),
    }
  }
  let tenant: any | null = null
  try {
    tenant = await payload.findByID({
      collection: 'tenants',
      id: tenantId as any,
      depth: 0,
      overrideAccess: true,
    })
  } catch {
    tenant = null
  }
  const { configuration, source } = configurationFromTenant(tenant, settings)
  return {
    tenantId: String(tenantId),
    tenant,
    settings,
    capabilities: resolveCapabilities(configuration, source),
  }
}

/** Load the configuration for the request's active company. */
export async function getRequestCompanyConfiguration(
  req: Pick<PayloadRequest, 'headers' | 'user' | 'payload'> & { context?: any },
  explicit?: string | number | null,
): Promise<LoadedCompanyConfiguration> {
  return getCompanyConfiguration(req.payload, requestTenantId(req, explicit))
}

/** Throw a 403 when a module is disabled for the company. */
export async function assertModuleEnabled(
  payload: Payload,
  tenantId: string | number | null | undefined,
  moduleKey: ModuleKey,
): Promise<LoadedCompanyConfiguration> {
  const loaded = await getCompanyConfiguration(payload, tenantId)
  if (!isModuleAvailable(loaded.capabilities, moduleKey)) {
    const resolved = loaded.capabilities.modules[moduleKey]
    throw featureDisabledError(
      `The ${resolved?.label ?? moduleKey} module is turned off for this company. ` +
        `Enable it in Settings → Features & Modules to use this feature.`,
    )
  }
  return loaded
}

/** Throw a 403 when a document/transaction type is disabled for the company. */
export async function assertTransactionEnabled(
  payload: Payload,
  tenantId: string | number | null | undefined,
  transactionKey: string,
): Promise<LoadedCompanyConfiguration> {
  const loaded = await getCompanyConfiguration(payload, tenantId)
  if (!isTransactionAvailable(loaded.capabilities, transactionKey)) {
    const resolved = loaded.capabilities.transactions[transactionKey]
    throw transactionDisabledError(
      `The "${resolved?.label ?? transactionKey}" transaction type is turned off for this company. ` +
        `Enable it in Settings → Transaction Types to create or post it.`,
    )
  }
  return loaded
}

/** Company roles assigned to a user for one tenant. */
export function companyRolesForUser(user: any, tenantId?: string | number | null): string[] {
  if (!user) return []
  if (tenantId == null) return []
  const target = String(tenantId)
  const rows = Array.isArray(user.tenants) ? user.tenants : []
  const matching = rows.find((row: any) => String(extractID(row?.tenant)) === target)
  const roles = Array.isArray(matching?.roles) ? matching.roles : []
  return roles.filter((r: unknown): r is string => typeof r === 'string')
}

/**
 * Effective permissions for a user in a company. Super admins always get
 * everything, even when the company configuration cannot be read.
 */
export async function effectivePermissionsForUser(
  payload: Payload,
  user: any,
  tenantId?: string | number | null,
  loaded?: LoadedCompanyConfiguration,
): Promise<EffectivePermissions> {
  const globalRole = (user?.role ?? '') as string
  if (globalRole === 'super-admin' || globalRole === 'admin') {
    return resolveEffectivePermissions({
      globalRole,
      companyRoles: [],
      capabilities: loaded?.capabilities,
    })
  }
  const resolved = loaded ?? (await getCompanyConfiguration(payload, tenantId))
  const companyRoles = companyRolesForUser(user, tenantId ?? resolved.tenantId)
  return resolveEffectivePermissions({
    globalRole,
    companyRoles,
    capabilities: resolved.capabilities,
    roleOverrides: resolved.capabilities.configuration.rolePermissions,
  })
}

/** Throw 403 unless the user may perform `action` on `resource`. */
export async function assertPermission(
  payload: Payload,
  user: any,
  tenantId: string | number | null | undefined,
  resource: string,
  action: PermissionAction,
): Promise<EffectivePermissions> {
  if (!user) throw new APIError('Authentication required.', 401)
  if ((user as any)?.role === 'super-admin' || (user as any)?.role === 'admin') {
    return resolveEffectivePermissions({ globalRole: (user as any).role })
  }
  const permissions = await effectivePermissionsForUser(payload, user, tenantId)
  if (!permissions.can(resource, action)) {
    throw permissionDeniedError(
      `You do not have permission to ${action} ${resource.replace(/-/g, ' ')} in this company. ` +
        `Ask a Company Administrator to grant it under Settings → Roles & Permissions.`,
    )
  }
  return permissions
}


/**
 * Enforce module availability and a company permission for a collection write.
 * Auth-less local API calls and seed runs stay exempt so fixtures and
 * migrations can create baseline records.
 */
export async function assertCompanyAccess(
  payload: Payload,
  req: any,
  opts: {
    module?: ModuleKey
    resource?: string
    action?: PermissionAction
    /** Explicit company, for endpoints that resolve it from the body/id. */
    tenant?: string | number | null
  },
): Promise<void> {
  if (!req?.user || process.env.SEED_LOCAL === 'true') return
  const tenantId = requestTenantId(req, opts.tenant ?? req?.data?.tenant ?? null)
  if (opts.module) await assertModuleEnabled(payload, tenantId, opts.module)
  if (opts.resource && opts.action) {
    await assertPermission(payload, req.user, tenantId, opts.resource, opts.action)
  }
}
/** True when the user may configure this company (features, roles, users). */
export async function canConfigureCompany(
  payload: Payload,
  user: any,
  tenantId: string | number | null | undefined,
): Promise<boolean> {
  if (!user) return false
  if ((user as any).role === 'super-admin' || (user as any).role === 'admin') return true
  const permissions = await effectivePermissionsForUser(payload, user, tenantId)
  return permissions.isCompanyAdmin || permissions.can('settings', 'configure')
}

/** Persist a validated company configuration snapshot. */
export async function saveCompanyConfiguration(
  payload: Payload,
  tenantId: string | number,
  configuration: CompanyConfiguration,
  meta?: { preset?: string | null; updatedBy?: string | null; version?: number },
): Promise<any> {
  // The resolved snapshot keys transactions by their public transaction key
  // (e.g. `sales-invoice`) while the `tenants.configuration.transactions`
  // group stores one checkbox per transaction field name (e.g. `salesInvoice`).
  // Payload silently drops group columns that are not schema fields, so
  // writing the raw record left every toggle unchanged on the next read.
  const transactionFlags = Object.fromEntries(
    TRANSACTIONS.map((t) => [TRANSACTION_FIELD_NAMES[t.key], configuration.transactions[t.key] === true]),
  )
  // Likewise `navigation` has no schema default to fall back on: an unlisted
  // key is dropped by Payload, so a saved sidebar order would silently revert
  // to the default layout on the next read. Keep the whitelist explicit.
  return payload.update({
    collection: 'tenants',
    id: tenantId as any,
    data: {
      configuration: {
        organisationType: configuration.organisationType,
        modules: configuration.modules,
        transactions: transactionFlags,
        rolePermissions: configuration.rolePermissions,
        approvalRules: configuration.approvalRules,
        navigation: configuration.navigation,
        accountingPolicy: configuration.accountingPolicy,
        configPreset: meta?.preset ?? configuration.organisationType,
        configVersion: Math.max(1, Number(meta?.version) || 1),
        configUpdatedAt: new Date().toISOString(),
        configUpdatedBy: meta?.updatedBy ?? null,
      } as any,
    },
    overrideAccess: true,
    depth: 0,
  })
}
