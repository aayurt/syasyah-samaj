import type { Endpoint, PayloadRequest } from 'payload'

import {
  ORGANISATION_TYPES,
  TRANSACTIONS,
  normaliseCompanyConfiguration,
  resolveCapabilities,
  validateCompanyConfiguration,
  type CompanyConfiguration,
} from '@/lib/capabilities'
import {
  COMPANY_ROLE_PRESETS,
  GLOBAL_ROLE_PRESETS,
  ROLE_LABELS,
} from '@/lib/permissions'
import {
  canConfigureCompany,
  effectivePermissionsForUser,
  getCompanyConfiguration,
  requestTenantId,
  saveCompanyConfiguration,
} from '@/utilities/companyConfiguration'

async function readJson(req: PayloadRequest): Promise<any> {
  try {
    if (typeof (req as any).json === 'function') return await (req as any).json()
    const raw = (req as any).data
    if (raw && typeof raw === 'object') return raw
    return {}
  } catch {
    return {}
  }
}

function serialiseConfiguration(config: CompanyConfiguration) {
  return {
    organisationType: config.organisationType,
    modules: config.modules,
    transactions: Object.fromEntries(
      TRANSACTIONS.filter((t) => !t.hidden).map((t) => [t.key, config.transactions[t.key] ?? false]),
    ),
    rolePermissions: config.rolePermissions,
    approvalRules: config.approvalRules,
    // Feeds GET, PATCH and the audit before/after snapshot; the customizer
    // needs the stored layout back to render the current arrangement.
    navigation: config.navigation,
  }
}

/**
 * GET /api/company-configuration?tenant=<id>
 *
 * Resolves the active company's capabilities and the caller's effective
 * permissions. `source` is `company` when the company has an explicit
 * configuration, `legacy` when it inherits the organisation-wide settings.
 */
export const getCompanyConfigurationEndpoint: Endpoint = {
  path: '/company-configuration',
  method: 'get',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    const { searchParams } = new URL(req.url || '/')
    const explicit = searchParams.get('tenant')
    const loaded = await getCompanyConfiguration(req.payload, requestTenantId(req, explicit))
    const permissions = await effectivePermissionsForUser(
      req.payload,
      req.user,
      loaded.tenantId,
      loaded,
    )
    const canConfigure = await canConfigureCompany(req.payload, req.user, loaded.tenantId)

    return Response.json({
      tenantId: loaded.tenantId ?? null,
      source: loaded.capabilities.source,
      configuration: serialiseConfiguration(loaded.capabilities.configuration),
      organisationType: loaded.capabilities.configuration.organisationType,
      modules: Object.values(loaded.capabilities.modules),
      transactions: Object.values(loaded.capabilities.transactions).filter((t) => {
        const def = TRANSACTIONS.find((d) => d.key === t.key)
        return !def?.hidden
      }),
      permissions: {
        patterns: permissions.patterns,
        permissions: permissions.permissions,
        roles: permissions.roles,
        isSuperAdmin: permissions.isSuperAdmin,
        isCompanyAdmin: permissions.isCompanyAdmin,
      },
      canConfigure,
      organisationTypes: ORGANISATION_TYPES,
      rolePresets: {
        global: Object.values(GLOBAL_ROLE_PRESETS),
        company: Object.values(COMPANY_ROLE_PRESETS),
      },
      roleLabels: ROLE_LABELS,
    })
  },
}

/**
 * PATCH /api/company-configuration
 *
 * Persists a company configuration snapshot after validating module
 * dependencies and transaction ownership. Requires `configure` permission on
 * the company (super-admin, admin, central-exec, Company Administrator).
 */
export const updateCompanyConfigurationEndpoint: Endpoint = {
  path: '/company-configuration',
  method: 'patch',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    const body = await readJson(req)
    const tenantId = requestTenantId(req, body?.tenant ?? null)
    if (!tenantId) {
      return Response.json({ error: 'A company is required.' }, { status: 400 })
    }

    const allowed = await canConfigureCompany(req.payload, req.user, tenantId)
    if (!allowed) {
      return Response.json(
        {
          error: 'You do not have permission to configure this company.',
          code: 'PERMISSION_DENIED',
        },
        { status: 403 },
      )
    }

    const before = await getCompanyConfiguration(req.payload, tenantId)
    const candidate = normaliseCompanyConfiguration(
      body?.configuration ?? body,
      before.capabilities.configuration,
    )
    const validation = validateCompanyConfiguration(candidate)
    if (!validation.ok) {
      return Response.json(
        {
          error: validation.errors[0]?.message ?? 'Invalid company configuration.',
          code: 'INVALID_CONFIGURATION',
          errors: validation.errors,
          warnings: validation.warnings,
        },
        { status: 400 },
      )
    }

    try {
      await saveCompanyConfiguration(req.payload, tenantId, candidate, {
        preset: body?.preset ?? candidate.organisationType,
        updatedBy: (req.user as any)?.email || (req.user as any)?.name || null,
        version: Number((before.tenant as any)?.configuration?.configVersion ?? 0) + 1,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save configuration.'
      return Response.json({ error: message }, { status: 500 })
    }

    // Audit every configuration change (best-effort; never blocks the save).
    try {
      await req.payload.create({
        collection: 'audit-logs',
        data: {
          action: 'update',
          entityType: 'tenants',
          entityId: tenantId,
          entityLabel: (before.tenant as any)?.name || `Company ${tenantId}`,
          tenant: tenantId as any,
          userName: (req.user as any)?.email || (req.user as any)?.name || 'system',
          userRole: (req.user as any)?.role || '',
          before: serialiseConfiguration(before.capabilities.configuration),
          after: serialiseConfiguration(candidate),
          meta: { setting: 'company-configuration', source: before.capabilities.source },
        } as any,
        overrideAccess: true,
        depth: 0,
      })
    } catch {
      // Audit writes must never block the main operation.
    }

    const after = await getCompanyConfiguration(req.payload, tenantId)
    const permissions = await effectivePermissionsForUser(
      req.payload,
      req.user,
      tenantId,
      after,
    )
    return Response.json({
      tenantId,
      source: after.capabilities.source,
      configuration: serialiseConfiguration(after.capabilities.configuration),
      organisationType: after.capabilities.configuration.organisationType,
      modules: Object.values(after.capabilities.modules),
      transactions: Object.values(after.capabilities.transactions).filter((t) => {
        const def = TRANSACTIONS.find((d) => d.key === t.key)
        return !def?.hidden
      }),
      permissions: {
        patterns: permissions.patterns,
        permissions: permissions.permissions,
        roles: permissions.roles,
        isSuperAdmin: permissions.isSuperAdmin,
        isCompanyAdmin: permissions.isCompanyAdmin,
      },
      canConfigure: true,
      validation,
    })
  },
}

/** Exported for the payload config and tests. */
export const companyConfigurationEndpoints: Endpoint[] = [
  getCompanyConfigurationEndpoint,
  updateCompanyConfigurationEndpoint,
]

/** Re-export so the config only imports one module. */
export { resolveCapabilities }
