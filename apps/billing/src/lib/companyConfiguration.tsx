import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  MODULES,
  TRANSACTIONS,
  defaultCompanyConfiguration,
  normaliseCompanyConfiguration,
  resolveCapabilities,
  type CompanyConfiguration,
  type ConfigurationSource,
  type ModuleKey,
  type OrganisationType,
  type ResolvedCapabilities,
  type ResolvedModule,
  type ResolvedTransaction,
  type TransactionKey,
  type ModuleFlags,
} from '@shared/capabilities'
import {
  resolveEffectivePermissions,
  type EffectivePermissions,
  type PermissionAction,
} from '@shared/permissions'
import { api } from './api'
import { useTenant } from './tenant'
import { defaultNavigationLayout } from '@shared/navigation'
import { DEFAULT_ACCOUNTING_POLICY } from '@shared/accountingFrameworks'

/**
 * Company configuration context (Layers 1–4 on the client).
 *
 * Loads `/api/company-configuration` for the active company, caches it per
 * tenant, and exposes resolved modules, transaction types and the current
 * user's effective permissions. Navigation and Settings use this single
 * source instead of scattering `payrollEnabled`/`bankReconciliationEnabled`
 * checks through the UI.
 */

export const COMPANY_CONFIG_CHANGED_EVENT = 'billing-company-configuration-changed'
const CACHE_KEY = 'billing.companyConfiguration'
/**
 * Bumped whenever the cached payload shape changes. Entries written by an
 * older build are discarded on read instead of being hydrated into the
 * context — a stale payload without `modules`/`transactions` crashed the
 * whole SPA at boot with `Cannot read properties of undefined (reading 'map')`.
 */
const CACHE_VERSION = 2

export interface CompanyConfigurationPayload {
  tenantId: string | null
  source: ConfigurationSource
  configuration: CompanyConfiguration
  organisationType: OrganisationType
  modules: ResolvedModule[]
  transactions: ResolvedTransaction[]
  permissions: {
    patterns: string[]
    permissions: string[]
    roles: string[]
    isSuperAdmin: boolean
    isCompanyAdmin: boolean
  }
  canConfigure: boolean
  organisationTypes?: { value: OrganisationType; label: string; description: string }[]
  rolePresets?: Record<string, any>
  roleLabels?: Record<string, string>
}

interface CompanyConfigurationContextValue {
  loading: boolean
  failed: boolean
  saving: boolean
  error: string | null
  tenantId: string | null
  source: ConfigurationSource
  organisationType: OrganisationType
  configuration: CompanyConfiguration
  capabilities: ResolvedCapabilities
  modules: Record<ModuleKey, ResolvedModule>
  transactions: Record<string, ResolvedTransaction>
  permissions: EffectivePermissions
  canConfigure: boolean
  organisationTypes: { value: OrganisationType; label: string; description: string }[]
  rolePresets: Record<string, any> | null
  roleLabels: Record<string, string>
  isModuleEnabled: (key: ModuleKey) => boolean
  isTransactionEnabled: (key: TransactionKey | string) => boolean
  can: (resource: string, action: PermissionAction) => boolean
  refresh: () => Promise<void>
  saveConfiguration: (next: Partial<CompanyConfiguration> & { preset?: string }) => Promise<CompanyConfigurationPayload>
}

const fallbackConfiguration = defaultCompanyConfiguration()
const fallbackCapabilities = resolveCapabilities({
  ...fallbackConfiguration,
  modules: Object.fromEntries(
    MODULES.map((module) => [module.key, true]),
  ) as ModuleFlags,
})

const CompanyConfigurationContext = createContext<CompanyConfigurationContextValue | null>(null)

interface CachedCompanyConfiguration {
  v: number
  payload: CompanyConfigurationPayload
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/**
 * Coerce a payload — a fresh API response, a cached copy written by an older
 * build, or a partial PATCH result — into the complete shape this context
 * expects.
 *
 * `modules` and `transactions` are resolved data, so they are recomputed from
 * the shared registry rather than trusted from the wire. A stale cached payload
 * without those arrays used to crash the provider at render time
 * (`Cannot read properties of undefined (reading 'map')`), taking the whole SPA
 * down at boot.
 */
function normalisePayload(
  raw: unknown,
  tenantKey: string,
): CompanyConfigurationPayload | null {
  if (!isRecord(raw)) return null
  const configuration = normaliseCompanyConfiguration(
    isRecord(raw.configuration) ? raw.configuration : raw,
    fallbackConfiguration,
  )
  const source: ConfigurationSource =
    raw.source === 'company' || raw.source === 'legacy' ? raw.source : 'defaults'
  const resolved = resolveCapabilities(configuration, source)
  const permissions = isRecord(raw.permissions) ? raw.permissions : {}

  const rolePresets = isRecord(raw.rolePresets) ? (raw.rolePresets as Record<string, any>) : undefined
  const roleLabels: Record<string, string> = {}
  if (isRecord(raw.roleLabels)) {
    for (const [key, value] of Object.entries(raw.roleLabels)) {
      if (typeof value === 'string') roleLabels[key] = value
    }
  }
  const organisationTypes: { value: OrganisationType; label: string; description: string }[] = []
  if (Array.isArray(raw.organisationTypes)) {
    for (const option of raw.organisationTypes) {
      if (!isRecord(option)) continue
      const value = typeof option.value === 'string' ? option.value : ''
      if (!value) continue
      organisationTypes.push({
        value: value as OrganisationType,
        label: typeof option.label === 'string' ? option.label : value,
        description: typeof option.description === 'string' ? option.description : '',
      })
    }
  }

  return {
    tenantId: typeof raw.tenantId === 'string' && raw.tenantId ? raw.tenantId : tenantKey || null,
    source,
    configuration,
    organisationType: configuration.organisationType,
    modules: Object.values(resolved.modules),
    transactions: Object.values(resolved.transactions).filter((t) => {
      const definition = TRANSACTIONS.find((d) => d.key === t.key)
      return !definition?.hidden
    }),
    permissions: {
      patterns: stringsOf(permissions.patterns),
      permissions: stringsOf(permissions.permissions),
      roles: stringsOf(permissions.roles),
      isSuperAdmin: Boolean(permissions.isSuperAdmin),
      isCompanyAdmin: Boolean(permissions.isCompanyAdmin),
    },
    canConfigure: typeof raw.canConfigure === 'boolean' ? raw.canConfigure : false,
    organisationTypes,
    rolePresets,
    roleLabels,
  }
}

function readCache(tenantId: string): CompanyConfigurationPayload | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const entry = parsed?.[tenantId]
    if (!isRecord(entry)) return null
    // Legacy/unknown cache shape: discard it rather than hydrate the context
    // with an incomplete payload — the network refresh will repopulate it.
    if (entry.v !== CACHE_VERSION) {
      delete parsed[tenantId]
      localStorage.setItem(CACHE_KEY, JSON.stringify(parsed))
      return null
    }
    return normalisePayload(entry.payload, tenantId)
  } catch {
    return null
  }
}

function writeCache(payload: CompanyConfigurationPayload) {
  if (!payload.tenantId) return
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, CachedCompanyConfiguration>) : {}
    parsed[payload.tenantId] = { v: CACHE_VERSION, payload }
    localStorage.setItem(CACHE_KEY, JSON.stringify(parsed))
  } catch {
    /* private mode — cache is optional */
  }
}

const EMPTY_CONFIGURATION: CompanyConfiguration = {
  organisationType: 'general',
  modules: fallbackCapabilities.configuration.modules,
  transactions: fallbackCapabilities.configuration.transactions,
  rolePermissions: {},
  approvalRules: { expenseClaimsRequireApproval: false, expenseClaimsThreshold: 0 },
  navigation: defaultNavigationLayout(),
  // Policy defaults mirror the server so a save made before the first GET
  // resolves still round-trips a complete policy instead of clearing it.
  accountingPolicy: DEFAULT_ACCOUNTING_POLICY,
}

export function CompanyConfigurationProvider({ children }: { children: React.ReactNode }) {
  const { tenantId, role } = useTenant()
  const tenantKey = tenantId == null ? '' : String(tenantId)
  const [payload, setPayload] = useState<CompanyConfigurationPayload | null>(() =>
    tenantKey ? readCache(tenantKey) : null,
  )
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!tenantKey) {
      setPayload(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const response = await api<CompanyConfigurationPayload>('/company-configuration', {
        query: { tenant: tenantKey, depth: 0 },
      })
      const next = normalisePayload(response, tenantKey)
      if (!next) throw new Error('Unexpected company configuration response.')
      setPayload(next)
      writeCache(next)
      setFailed(false)
    } catch (err) {
      setFailed(true)
      setError(err instanceof Error ? err.message : 'Could not load company configuration.')
    } finally {
      setLoading(false)
    }
  }, [tenantKey])

  useEffect(() => {
    const cached = tenantKey ? readCache(tenantKey) : null
    setPayload(cached)
    void refresh()
  }, [tenantKey, refresh])

  // Settings dispatches `billing-settings-changed`; configuration saves
  // dispatch our own event. Both invalidate the resolved snapshot.
  useEffect(() => {
    const handler = () => {
      void refresh()
    }
    window.addEventListener('billing-settings-changed', handler)
    window.addEventListener(COMPANY_CONFIG_CHANGED_EVENT, handler)
    return () => {
      window.removeEventListener('billing-settings-changed', handler)
      window.removeEventListener(COMPANY_CONFIG_CHANGED_EVENT, handler)
    }
  }, [refresh])

  const saveConfiguration = useCallback(
    async (next: Partial<CompanyConfiguration> & { preset?: string }) => {
      if (!tenantKey) throw new Error('Select a company first.')
      setSaving(true)
      setError(null)
      try {
        const merged: CompanyConfiguration = {
          ...(payload?.configuration ?? EMPTY_CONFIGURATION),
          ...next,
          modules: { ...(payload?.configuration?.modules ?? EMPTY_CONFIGURATION.modules), ...(next.modules ?? {}) },
          transactions: {
            ...(payload?.configuration?.transactions ?? EMPTY_CONFIGURATION.transactions),
            ...(next.transactions ?? {}),
          },
          rolePermissions: next.rolePermissions ?? payload?.configuration?.rolePermissions ?? {},
          approvalRules: next.approvalRules ?? payload?.configuration?.approvalRules ?? EMPTY_CONFIGURATION.approvalRules,
        }
        // `/company-configuration` is a custom Payload endpoint, not a
        // collection — it must bypass the offline outbox. Queuing it there
        // turned the PATCH into a `create` on a non-existent collection
        // (`offlineWrite` maps "PATCH without an id" to create), and the
        // batch sync endpoint rejects unknown collections, so every save
        // was toasting success while persisting nothing.
        const response = await api<CompanyConfigurationPayload>('/company-configuration', {
          method: 'PATCH',
          immediate: true,
          body: {
            tenant: tenantKey,
            preset: next.preset,
            configuration: {
              organisationType: merged.organisationType,
              modules: merged.modules,
              transactions: merged.transactions,
              rolePermissions: merged.rolePermissions,
              approvalRules: merged.approvalRules,
              // The sidebar layout rides along with every save: the server
              // normalises a payload without `navigation` back to the stored
              // layout, so omitting it here made the customizer look like it
              // saved while nothing changed.
              navigation: merged.navigation,
              // Fixed-asset / intangible / goodwill policy lives on the company
              // configuration; omit it and a Settings save silently resets the
              // framework to the server default.
              accountingPolicy: merged.accountingPolicy,
            },
          },
        })
        const updated = normalisePayload(response, tenantKey) ?? response
        setPayload(updated)
        writeCache(updated)
        window.dispatchEvent(new CustomEvent(COMPANY_CONFIG_CHANGED_EVENT))
        return updated
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not save company configuration.'
        setError(message)
        throw err
      } finally {
        setSaving(false)
      }
    },
    [tenantKey, payload],
  )

  const capabilities = useMemo(
    () =>
      payload?.configuration
        ? resolveCapabilities(payload.configuration, payload.source)
        : fallbackCapabilities,
    [payload],
  )
  // Derived once from the resolved snapshot — never read straight off the raw
  // payload, whose shape may predate the resolved arrays.
  const { modules, transactions } = capabilities

  const permissions = useMemo<EffectivePermissions>(() => {
    if (payload) {
      return resolveEffectivePermissions({
        globalRole: role,
        companyRoles: (payload.permissions?.roles ?? []).filter((r) => r !== role),
        capabilities,
        roleOverrides: payload.configuration?.rolePermissions ?? {},
      })
    }
    return resolveEffectivePermissions({ globalRole: role })
  }, [payload, role, capabilities])

  const configuration = payload?.configuration ?? EMPTY_CONFIGURATION

  const value = useMemo<CompanyConfigurationContextValue>(
    () => ({
      loading,
      failed,
      saving,
      error,
      tenantId: payload?.tenantId ?? (tenantKey || null),
      source: payload?.source ?? 'defaults',
      organisationType: configuration.organisationType,
      configuration,
      capabilities,
      modules,
      transactions,
      permissions,
      canConfigure: payload?.canConfigure ?? permissions.isSuperAdmin,
      organisationTypes: payload?.organisationTypes ?? [],
      rolePresets: payload?.rolePresets ?? null,
      roleLabels: payload?.roleLabels ?? {},
      isModuleEnabled: (key: ModuleKey) => Boolean(modules[key]?.available),
      isTransactionEnabled: (key: string) => Boolean(transactions[key]?.available),
      can: (resource: string, action: PermissionAction) => permissions.can(resource, action),
      refresh,
      saveConfiguration,
    }),
    [
      loading,
      failed,
      saving,
      error,
      payload,
      tenantKey,
      configuration,
      capabilities,
      modules,
      transactions,
      permissions,
      refresh,
      saveConfiguration,
    ],
  )

  return (
    <CompanyConfigurationContext.Provider value={value}>
      {children}
    </CompanyConfigurationContext.Provider>
  )
}

export function useCompanyConfiguration(): CompanyConfigurationContextValue {
  const context = useContext(CompanyConfigurationContext)
  if (!context) {
    throw new Error('useCompanyConfiguration must be used within a CompanyConfigurationProvider')
  }
  return context
}

/**
 * Safe variant for components that render outside the provider (login, setup).
 * Returns the permissive fallback so nothing is hidden before configuration
 * has loaded.
 */
export function useOptionalCompanyConfiguration(): CompanyConfigurationContextValue {
  const context = useContext(CompanyConfigurationContext)
  if (context) return context
  return {
    loading: false,
    failed: false,
    saving: false,
    error: null,
    tenantId: null,
    source: 'defaults',
    organisationType: 'general',
    configuration: EMPTY_CONFIGURATION,
    capabilities: fallbackCapabilities,
    modules: fallbackCapabilities.modules,
    transactions: fallbackCapabilities.transactions,
    permissions: resolveEffectivePermissions({ globalRole: 'super-admin' }),
    canConfigure: true,
    organisationTypes: [],
    rolePresets: null,
    roleLabels: {},
    isModuleEnabled: () => true,
    isTransactionEnabled: () => true,
    can: () => true,
    refresh: async () => {},
    saveConfiguration: async () => {
      throw new Error('Company configuration is not available here.')
    },
  }
}
