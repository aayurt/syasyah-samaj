/**
 * Organization (tenant) management tools.
 *
 * All writes go through the application's own REST API so hooks, validation
 * and audit logging behave exactly as they do for a real user.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { config } from '../config.js'
import { registerCreated } from '../state/registry.js'
import { ok, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { ORGANISATION_TYPES, MODULES } from '../discovery/catalog.js'
import {
  asId,
  assertTestOrganizationName,
  assertWritable,
  ensureSystemSession,
  newRunId,
  requireId,
  requireString,
} from './shared.js'

const ORGANISATION_TYPE_VALUES = ORGANISATION_TYPES.map((o) => o.value) as [string, ...string[]]

const MODULE_KEYS = MODULES.map((m) => m.key) as [string, ...string[]]

interface TenantDoc {
  id: string | number
  name?: string | Record<string, string>
  code?: string | null
  type?: string
  parent?: string | number | Record<string, unknown> | null
  active?: boolean
  enabled?: boolean
  isNonProfit?: boolean
  vatEnabled?: boolean
  allowSubCompanies?: boolean
  slug?: string | null
  configuration?: Record<string, unknown>
  createdAt?: string
}

export interface OrganizationSummary {
  id: string
  name: string
  code: string | null
  type: string | null
  parentId: string | null
  active: boolean
  isNonProfit: boolean
  vatEnabled: boolean
  allowSubCompanies: boolean
  organisationType: string | null
  slug: string | null
  testOrg: boolean
  createdAt: string | null
}

function displayName(name: TenantDoc['name']): string {
  if (typeof name === 'string') return name
  if (name && typeof name === 'object') {
    const value = name.en ?? Object.values(name)[0]
    if (typeof value === 'string') return value
  }
  return ''
}

function relationId(value: unknown): string | null {
  return asId(value)
}

export function summarizeTenant(doc: TenantDoc): OrganizationSummary {
  const name = displayName(doc.name)
  const configuration = (doc.configuration ?? {}) as Record<string, unknown>
  return {
    id: asId(doc.id) ?? '',
    name,
    code: doc.code ?? null,
    type: doc.type ?? null,
    parentId: relationId(doc.parent),
    active: doc.active !== false,
    isNonProfit: doc.isNonProfit === true,
    vatEnabled: doc.vatEnabled !== false,
    allowSubCompanies: doc.allowSubCompanies !== false,
    organisationType:
      typeof configuration.organisationType === 'string' ? configuration.organisationType : null,
    slug: doc.slug ?? null,
    testOrg: name.includes(config.safety.testOrgPrefix) || String(doc.code ?? '').includes(config.safety.testOrgPrefix),
    createdAt: doc.createdAt ?? null,
  }
}

/** Count documents of a tenant-scoped collection without pulling them. */
async function countCollection(collection: string, tenantId: string | number): Promise<number | null> {
  try {
    const { data } = await api.get<{ totalDocs?: number }>(`/${collection}`, {
      query: { limit: 1, depth: 0, [`where[tenant][equals]`]: asId(tenantId) },
      tenantId,
    })
    return typeof data.totalDocs === 'number' ? data.totalDocs : null
  } catch {
    return null
  }
}

/** Count users whose `tenants` memberships include this organization. */
async function countMemberUsers(tenantId: string | number): Promise<number | null> {
  try {
    const { data } = await api.get<{ totalDocs?: number }>('/users', {
      query: { limit: 1, depth: 0, [`where[tenants.tenant][equals]`]: asId(tenantId) },
      tenantId: null,
      omitTenantQuery: true,
    })
    return typeof data.totalDocs === 'number' ? data.totalDocs : null
  } catch {
    return null
  }
}

const ORG_COUNT_COLLECTIONS = [
  'fiscal-years',
  'account-groups',
  'gl-accounts',
  'parties',
  'items',
  'tax-types',
  'documents',
  'journal-entries',
  'opening-balances',
  'stock-movements',
  'fixed-assets',
  'members',
  'doc-sequences',
] as const

async function organizationCounts(tenantId: string | number): Promise<Record<string, number | null>> {
  const entries = await Promise.all(
    ORG_COUNT_COLLECTIONS.map(async (collection) => [collection, await countCollection(collection, tenantId)] as const),
  )
  const counts: Record<string, number | null> = Object.fromEntries(entries)
  counts.users = await countMemberUsers(tenantId)
  const children = await api
    .get<{ totalDocs?: number }>('/tenants', {
      query: { limit: 1, depth: 0, [`where[parent][equals]`]: asId(tenantId) },
      tenantId: null,
      omitTenantQuery: true,
    })
    .then((r) => (typeof r.data.totalDocs === 'number' ? r.data.totalDocs : null))
    .catch(() => null)
  counts['sub-companies'] = children
  return counts
}

function sanitizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40)
}

interface CreatedAdmin {
  id: string | null
  email: string
  password: string
  roles: string[]
}

/** Create a company-scoped admin via the app's dedicated endpoint. */
async function createOrganizationAdmin(
  tenantId: string | number,
  input: { email?: string; password?: string; name?: string; roles?: string[]; runId: string },
): Promise<CreatedAdmin> {
  const email = input.email ?? `mcp-test+${input.runId.toLowerCase()}-admin@example.test`
  const password = input.password ?? 'MCP-Test-Passw0rd!'
  const name = input.name ?? `MCP Test Admin ${input.runId}`
  const roles = input.roles && input.roles.length > 0 ? input.roles : ['company-admin']

  const { data } = await api.post<{ user?: { id?: string | number }; id?: string | number }>(
    '/company-users',
    {
      tenantId: asId(tenantId),
      email,
      name,
      password,
      roles,
    },
    { tenantId },
  )

  const created = data.user ?? data
  const id = asId((created as { id?: unknown }).id ?? data.id)
  registerCreated({
    kind: 'user',
    id: id ?? '',
    runId: input.runId,
    label: email,
    tenantId: asId(tenantId),
    meta: { roles, purpose: 'organization-admin' },
  })
  return { id, email, password, roles }
}

export function registerOrganizationTools(server: ToolRegister): void {
  /* ── get_organization ─────────────────────────────────────────────── */
  server(
    {
      name: 'get_organization',
      title: 'Get organization',
      description:
        'Fetch one organization (tenant) with its configuration-derived profile and record counts (accounts, fiscal years, documents, journal entries, users, sub-companies). Use this before/after setup to verify state.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]).describe('Organization (tenant) id'),
      },
      readOnly: true,
    },
    async ({ tenantId }): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const id = requireId(tenantId, 'tenantId')
      const { data } = await api.get<TenantDoc>(`/tenants/${id}`, { tenantId: null, omitTenantQuery: true })
      const organization = summarizeTenant(data)
      const counts = await organizationCounts(id)
      const configuration = await api
        .get<Record<string, unknown>>('/company-configuration', { tenantId: id })
        .then((r) => r.data)
        .catch(() => null)
      return ok('get_organization', {
        organization,
        counts,
        configuration: configuration
          ? {
              source: configuration.source,
              organisationType: configuration.organisationType,
              modules: configuration.modules,
              transactions: configuration.transactions,
              canConfigure: configuration.canConfigure,
            }
          : null,
      })
    },
  )

  /* ── list_organizations ───────────────────────────────────────────── */
  server(
    {
      name: 'list_organizations',
      title: 'List organizations',
      description:
        'List organizations visible to the service account. Filter by name/code substring and/or test-only marker to find disposable MCP test organizations.',
      inputSchema: {
        search: z.string().optional().describe('Case-insensitive substring match on name or code'),
        testOnly: z.boolean().optional().describe('Only return organizations carrying the MCP test marker'),
        limit: z.number().int().min(1).max(200).optional(),
      },
      readOnly: true,
    },
    async ({ search, testOnly, limit }): Promise<ToolResponse<{ organizations: OrganizationSummary[]; total: number }>> => {
      await ensureSystemSession()
      const pageSize = Math.min(limit ?? 50, 200)
      const { data } = await api.get<{ docs: TenantDoc[]; totalDocs: number }>('/tenants', {
        query: { limit: pageSize, depth: 0, sort: '-createdAt' },
        tenantId: null,
        omitTenantQuery: true,
      })
      let organizations = data.docs.map(summarizeTenant)
      if (search) {
        const needle = search.toLowerCase()
        organizations = organizations.filter(
          (o) => o.name.toLowerCase().includes(needle) || (o.code ?? '').toLowerCase().includes(needle),
        )
      }
      if (testOnly) organizations = organizations.filter((o) => o.testOrg)
      return ok('list_organizations', { organizations, total: data.totalDocs })
    },
  )

  /* ── create_test_organization ─────────────────────────────────────── */
  server(
    {
      name: 'create_test_organization',
      title: 'Create test organization',
      description:
        'Create an isolated, clearly-marked MCP test organization (name/code must carry the configured test prefix, default MCP-TEST). Optionally creates a company-admin login, seeds chart of accounts (needed before child companies can be registered) and applies an org type preset. Records every created id for safe cleanup.',
      inputSchema: {
        name: z.string().min(3).describe('Organization name; must include the test prefix'),
        runId: z.string().optional().describe('Test run id used for traceability and cleanup'),
        code: z.string().optional(),
        type: z.enum(['central', 'illaka']).optional().describe('central = parent company, illaka = branch'),
        parentId: z.union([z.string(), z.number()]).optional().describe('Parent company id for a branch'),
        organisationType: z.enum(ORGANISATION_TYPE_VALUES).optional(),
        modules: z.record(z.enum(MODULE_KEYS), z.boolean()).optional().describe('Module enable/disable overrides'),
        isNonProfit: z.boolean().optional(),
        vatEnabled: z.boolean().optional().describe('Only meaningful for non-profits'),
        allowSubCompanies: z.boolean().optional(),
        createAdmin: z.boolean().optional().describe('Create a company-admin login (default true)'),
        adminEmail: z.string().email().optional(),
        adminPassword: z.string().min(8).optional(),
        seedChartOfAccounts: z.boolean().optional().describe('Seed the default chart of accounts (default true)'),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()

      const runId = args.runId ?? newRunId('org')
      const type = args.type ?? (args.parentId ? 'illaka' : 'central')
      const code = sanitizeCode(args.code ?? `${config.safety.testOrgPrefix}-${runId}`)
      const name = requireString(args.name, 'name')
      assertTestOrganizationName(name, code)

      const slug = args.slug
        ? sanitizeCode(args.slug).toLowerCase()
        : code.toLowerCase()
      const body: Record<string, unknown> = {
        name,
        code,
        slug,
        type,
        active: true,
        enabled: true,
        isNonProfit: args.isNonProfit === true,
        allowSubCompanies: args.allowSubCompanies !== false,
      }
      if (args.isNonProfit === true && args.vatEnabled !== undefined) body.vatEnabled = args.vatEnabled
      if (args.parentId !== undefined) {
        const parentId = asId(args.parentId) ?? ''
        body.parent = /^\d+$/.test(parentId) ? Number(parentId) : parentId
      }

      const { data: created } = await api.post<TenantDoc>('/tenants', body, {
        tenantId: null,
        omitTenantQuery: true,
      })
      // The app's create endpoint wraps the created document: { doc }.
      const createdDoc = ((created as unknown as { doc?: TenantDoc }).doc ?? created) as TenantDoc
      const organization = summarizeTenant(createdDoc)
      registerCreated({
        kind: 'organization',
        id: organization.id,
        runId,
        label: organization.name,
        tenantId: organization.id,
        meta: { code, slug, type, parentId: organization.parentId },
      })

      const checks: Array<Record<string, unknown>> = []
      checks.push({
        name: 'ORG-CREATED',
        passed: Boolean(organization.id),
        expected: 'organization exists with test marker',
        actual: `${organization.name} (${organization.id})`,
        severity: 'critical',
      })
      checks.push({
        name: 'ORG-TEST-MARKER',
        passed: organization.testOrg,
        expected: true,
        actual: organization.testOrg,
        severity: 'high',
        note: 'Cleanup refuses organizations without the test marker.',
      })

      // Configure modules/org type through the canonical configuration endpoint.
      let configuration: Record<string, unknown> | null = null
      if (args.organisationType || args.modules) {
        const patchBody: Record<string, unknown> = { tenant: organization.id }
        const configurationPatch: Record<string, unknown> = {}
        if (args.organisationType) configurationPatch.organisationType = args.organisationType
        if (args.modules) configurationPatch.modules = args.modules
        patchBody.configuration = configurationPatch
        configuration = await api
          .patch<Record<string, unknown>>('/company-configuration', patchBody, { tenantId: organization.id })
          .then((r) => r.data)
          .catch((error) => ({ error: String(error?.message ?? error) }))
        checks.push({
          name: 'ORG-CONFIGURED',
          passed: !configuration.error,
          expected: 'company configuration saved',
          actual: configuration.error ?? 'saved',
          severity: 'high',
        })
      }

      // Seed chart of accounts if asked (or if this is a parent company that
      // may later need child companies).
      let seededAccounts: number | null = null
      if (args.seedChartOfAccounts !== false) {
        // The seed endpoints validate the tenant relationship strictly, so send
        // the numeric id (a string id is rejected as an invalid field).
        const tenantValue = /^\d+$/.test(organization.id) ? Number(organization.id) : organization.id
        let seedError: string | null = null
        for (const endpoint of ['/gl-accounts/seed-defaults', '/gl-accounts/initialize-chart']) {
          try {
            await api.post(endpoint, { tenant: tenantValue }, { tenantId: organization.id })
          } catch (error) {
            seedError = String((error as Error)?.message ?? error)
          }
        }
        const chart = await api
          .listAll<Record<string, unknown>>('gl-accounts', { tenantId: organization.id, limit: 200 })
          .catch(() => [] as Array<Record<string, unknown>>)
        seededAccounts = chart.filter(
          (account) =>
            String(
              typeof account.tenant === 'object'
                ? (account.tenant as { id?: unknown } | null)?.id
                : account.tenant,
            ) === organization.id,
        ).length
        if (seededAccounts === 0 && seedError) {
          checks.push({
            name: 'ORG-COA-SEED-ERROR',
            passed: false,
            expected: 'default chart seeded',
            actual: seedError,
            severity: 'medium',
          })
        }
      }

      let admin: CreatedAdmin | null = null
      if (args.createAdmin !== false) {
        try {
          admin = await createOrganizationAdmin(organization.id, {
            email: args.adminEmail,
            password: args.adminPassword,
            runId,
          })
        } catch (error) {
          checks.push({
            name: 'ORG-ADMIN-CREATED',
            passed: false,
            expected: 'company admin user',
            actual: String((error as Error)?.message ?? error),
            severity: 'high',
          })
        }
      }

      if (admin) {
        checks.push({
          name: 'ORG-ADMIN-CREATED',
          passed: true,
          expected: 'company admin user',
          actual: admin.email,
          severity: 'high',
        })
      }
      if (seededAccounts !== null) {
        checks.push({
          name: 'ORG-COA-SEEDED',
          passed: seededAccounts > 0,
          expected: 'chart of accounts with at least one account',
          actual: seededAccounts,
          severity: 'medium',
          note: seededAccounts === 0 ? 'Seed endpoints did not create accounts; call setup_chart_of_accounts manually.' : undefined,
        })
      }

      return ok('create_test_organization', {
        runId,
        organization,
        counts: await organizationCounts(organization.id),
        configuration: configuration
          ? { source: configuration.source, organisationType: configuration.organisationType, modules: configuration.modules }
          : null,
        admin: admin ? { id: admin.id, email: admin.email, password: admin.password, roles: admin.roles } : null,
        seededAccounts,
      }, { checks: checks as never })
    },
  )

  /* ── configure_organization ───────────────────────────────────────── */
  server(
    {
      name: 'configure_organization',
      title: 'Configure organization',
      description:
        'Apply organisation type / module / transaction configuration through the canonical company-configuration endpoint, which validates module dependencies. Use this to switch a test org between normal, non-profit, VAT and inventory profiles.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        organisationType: z.enum(ORGANISATION_TYPE_VALUES).optional(),
        modules: z.record(z.enum(MODULE_KEYS), z.boolean()).optional(),
        transactions: z.record(z.string(), z.boolean()).optional(),
      },
      destructive: true,
      idempotent: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')

      const current = await api.get<Record<string, any>>('/company-configuration', { tenantId })
      const currentConfig = (current.data.configuration ?? {}) as Record<string, any>
      const mergedModules = { ...(currentConfig.modules ?? {}) }
      if (args.modules) Object.assign(mergedModules, args.modules)
      const mergedTransactions = { ...(currentConfig.transactions ?? {}) }
      if (args.transactions) Object.assign(mergedTransactions, args.transactions)

      const patchBody = {
        tenant: tenantId,
        preset: args.organisationType ?? current.data.organisationType,
        configuration: {
          ...currentConfig,
          organisationType: args.organisationType ?? currentConfig.organisationType ?? 'general',
          modules: mergedModules,
          transactions: mergedTransactions,
        },
      }

      const { data } = await api.patch<Record<string, any>>('/company-configuration', patchBody, { tenantId })
      const checks = [
        {
          name: 'ORG-CONFIG-VALID',
          passed: true,
          expected: 'server accepted configuration',
          actual: `source=${data.source ?? 'unknown'} type=${data.organisationType ?? 'unknown'}`,
          severity: 'high',
        },
        {
          name: 'ORG-CONFIG-APPLIED',
          passed: !args.organisationType || data.organisationType === args.organisationType,
          expected: args.organisationType ?? 'unchanged',
          actual: data.organisationType,
          severity: 'medium',
        },
      ]
      return ok(
        'configure_organization',
        {
          tenantId,
          organisationType: data.organisationType,
          source: data.source,
          modules: data.modules,
          transactions: data.transactions,
          canConfigure: data.canConfigure,
        },
        { checks: checks as never },
      )
    },
  )

  /* ── set_organization_active ─────────────────────────────────────── */
  server(
    {
      name: 'set_organization_active',
      title: 'Activate / deactivate organization',
      description:
        'Toggle the accounting-active flag on a test organization. Reversible and non-destructive; useful for negative tests around inactive companies.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        active: z.boolean(),
      },
      destructive: true,
      idempotent: true,
    },
    async ({ tenantId, active }): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const id = requireId(tenantId, 'tenantId')
      const { data } = await api.patch<TenantDoc>(`/tenants/${id}`, { active }, { tenantId: null, omitTenantQuery: true })
      const organization = summarizeTenant(data)
      return ok(
        'set_organization_active',
        { organization },
        {
          checks: [
            {
              name: 'ORG-ACTIVE-FLAG',
              passed: organization.active === active,
              expected: active,
              actual: organization.active,
              severity: 'medium',
            },
          ],
        },
      )
    },
  )
}
