/**
 * Authentication and account tools.
 *
 * All account creation goes through the application's own better-auth flow
 * (`/auth/sign-up/email`) and role assignment through the `users` collection —
 * the MCP never writes credential rows directly and never weakens auth.
 */

import { z } from 'zod'
import { api } from '../http/client.js'
import { config } from '../config.js'
import { registerTool, type ToolRegister } from '../mcp/registry.js'
import { registerCreated, registryEntries } from '../state/registry.js'
import { ok, runTool, ToolFailure } from '../types.js'
import { ensureSystemSession, newRunId, requireArg, requireId, requireString } from './shared.js'

const GLOBAL_ROLES = [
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

const COMPANY_ROLES = [
  'tenant-admin',
  'tenant-viewer',
  'company-admin',
  'accountant',
  'manager',
  'data-entry',
  'inventory-manager',
  'auditor',
] as const

const CENTRAL_ROLES = new Set(['super-admin', 'admin', 'central-exec', 'central-treasurer', 'central-auditor'])

interface UserDoc {
  id: string | number
  email: string
  name?: string | null
  role?: string
  tenants?: Array<{ tenant: string | number; roles?: string[] }>
  [key: string]: unknown
}

async function findUserByEmail(email: string): Promise<UserDoc | null> {
  await ensureSystemSession()
  const { data } = await api.get<{ docs: UserDoc[] }>('/users', {
    omitTenantQuery: true,
    tenantId: null,
    query: { 'where[email][equals]': email.toLowerCase(), limit: 1, depth: 0 },
  })
  return data.docs?.[0] ?? null
}

function summarizeUser(user: UserDoc): Record<string, unknown> {
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? null,
    globalRole: user.role ?? 'user',
    memberships: (user.tenants || []).map((entry) => ({
      tenantId: typeof entry.tenant === 'object' ? (entry.tenant as { id?: unknown }).id : entry.tenant,
      roles: entry.roles || [],
    })),
  }
}

/** Merge one tenant membership into a user's tenants array. */
function mergeMembership(
  existing: Array<{ tenant: string | number; roles?: string[] }> | undefined,
  tenantId: string | number,
  roles: string[],
): Array<{ tenant: string | number; roles: string[] }> {
  const out = (existing || []).map((entry) => ({
    tenant: typeof entry.tenant === 'object' ? (entry.tenant as { id: string | number }).id : entry.tenant,
    roles: entry.roles || [],
  }))
  const index = out.findIndex((entry) => String(entry.tenant) === String(tenantId))
  if (index >= 0) out[index] = { tenant: out[index].tenant, roles }
  else out.push({ tenant: tenantId, roles })
  return out
}

/** Wait briefly for a freshly signed-up user to become visible through Payload. */
async function waitForUser(email: string, attempts = 5): Promise<UserDoc> {
  for (let i = 0; i < attempts; i += 1) {
    const user = await findUserByEmail(email)
    if (user) return user
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new ToolFailure('USER_VISIBILITY_TIMEOUT', `User ${email} was created but is not yet readable through the API`, {
    hint: 'Retry the call; better-auth and Payload writes can be briefly out of step.',
  })
}

export function registerAuthTools(server: ToolRegister): void {
  server(
    {
      name: 'create_test_user',
      title: 'Create a test user',
      description:
        'Create a login for a test organization through the application auth flow, then assign a global role and optional company roles. Idempotent on email: an existing user is reused and its roles updated.',
      inputSchema: {
        email: z.string().email().describe('Unique login email for the test user'),
        password: z.string().min(8).describe('Password at least 8 characters'),
        name: z.string().min(2).describe('Display name'),
        role: z.enum(GLOBAL_ROLES).default('user').describe('Global role (central roles see all companies)'),
        tenantId: z.union([z.string(), z.number()]).optional().describe('Organization to grant a company role in'),
        tenantRoles: z.array(z.enum(COMPANY_ROLES)).optional().describe('Company roles within tenantId'),
        runId: z.string().optional().describe('Test run id for traceability (auto-generated when omitted)'),
      },
      readOnly: false,
    },
    async (args) =>
      runTool('create_test_user', async () => {
        const email = requireString(args.email, 'email').toLowerCase()
        const password = requireArg(args.password as string, 'password')
        const name = requireString(args.name, 'name')
        const role = (args.role as string) || 'user'
        let tenantId = args.tenantId as string | number | undefined
        const tenantRoles = (args.tenantRoles as string[] | undefined) ?? (tenantId ? ['tenant-viewer'] : ['tenant-viewer'])
        const runId = (args.runId as string) || newRunId('users')
        await ensureSystemSession()
        // The app's users table requires a tenant for every account, including
        // central roles. When the caller does not name one, attach the first
        // central tenant so global-role principals can still be exercised.
        if (tenantId === undefined) {
          const tenants = await api.listAll<Record<string, unknown>>('tenants', { limit: 20 })
          const central = tenants.find((tenant) => String(tenant.type ?? '') === 'central' && tenant.active !== false)
          const fallback = central ?? tenants[0]
          if (fallback) tenantId = String(fallback.id)
        }

        let user = await findUserByEmail(email)
        let created = false

        if (!user) {
          // Anonymous better-auth sign-up cannot assign the mandatory tenant
          // relation, so tenant-scoped accounts are created through the app's
          // own company-users endpoint (it hashes the password and links the
          // credential account canonically).
          if (tenantId !== undefined) {
            try {
              await api.post(
                '/company-users',
                {
                  tenantId: requireId(tenantId, 'tenantId'),
                  email,
                  name,
                  password,
                  roles: tenantRoles.length > 0 ? tenantRoles : ['tenant-viewer'],
                },
                { tenantId },
              )
              created = true
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              if (!message.includes('409') && !message.toLowerCase().includes('exists')) {
                throw new ToolFailure('USER_CREATE_FAILED', `Could not create user ${email}: ${message}`, {
                  hint: 'Pass the organization (tenantId) that should own the user and check the role list.',
                })
              }
            }
          } else {
            throw new ToolFailure(
              'MISSING_ARGUMENT',
              'Creating a user requires tenantId in this application (tenant assignment is mandatory).',
              { hint: 'Pass the test organization id, or authenticate an existing user instead.' },
            )
          }
          user = await waitForUser(email)
        }

        const data: Record<string, unknown> = {}
        if (role !== user.role) data.role = role
        if (tenantId !== undefined && tenantRoles.length > 0) {
          data.tenants = mergeMembership(user.tenants, tenantId, tenantRoles)
        }
        if (Object.keys(data).length > 0) {
          const updated = await api.patch<{ doc: UserDoc } & UserDoc>(`/users/${user.id}`, data, {
            omitTenantQuery: true,
            tenantId: null,
          })
          user = (updated.data.doc ?? updated.data) as UserDoc
        }

        registerCreated({
          kind: 'user',
          id: String(user.id),
          runId,
          label: email,
          tenantId: tenantId ?? null,
          meta: { role, tenantRoles },
        })

        return {
          data: {
            ...summarizeUser(user),
            created,
            reused: !created,
            runId,
            credentialNote: 'Password is stored by better-auth; the MCP does not return it.',
          },
          meta: { login: 'POST /api/auth/sign-in/email with email + password' },
        }
      }),
  )

  server(
    {
      name: 'authenticate_test_user',
      title: 'Authenticate a test user',
      description:
        'Sign in as a test user and keep an isolated session for later calls (pass sessionLabel as "actor" on other tools). Returns identity and memberships; never returns credentials or cookies.',
      inputSchema: {
        email: z.string().email(),
        password: z.string().min(1),
        sessionLabel: z.string().optional().describe('Label for this actor session; defaults to actor:<email>'),
        tenantId: z.union([z.string(), z.number()]).optional().describe('Initial active company context'),
      },
      readOnly: false,
    },
    async (args) =>
      runTool('authenticate_test_user', async () => {
        const email = requireString(args.email, 'email').toLowerCase()
        const password = requireArg(args.password as string, 'password')
        const label = (args.sessionLabel as string) || `actor:${email}`
        const session = await api.signIn(email, password, label)
        if (args.tenantId !== undefined) api.setTenant(label, args.tenantId as string | number)
        const me = (await api.me(label)) as unknown as UserDoc
        const memberships = summarizeUser(me).memberships as Array<{ tenantId: unknown; roles: string[] }>
        const activeTenant = args.tenantId ?? memberships[0]?.tenantId ?? null
        if (activeTenant !== null && args.tenantId === undefined) api.setTenant(label, activeTenant as string | number)
        return {
          data: {
            sessionLabel: label,
            ...summarizeUser(me),
            activeTenantId: activeTenant,
            isCentralUser: CENTRAL_ROLES.has(String(me.role || '')),
            sessionCreatedAt: session.createdAt,
          },
          meta: {
            usage: 'Pass this sessionLabel as "actor" to other tools to run them as this user (RBAC/negative tests).',
          },
        }
      }),
  )

  server(
    {
      name: 'assign_roles',
      title: 'Assign roles to a user',
      description:
        'Change a user global role and/or company roles (existing memberships are preserved). Company role changes are applied to the active company membership.',
      inputSchema: {
        userId: z.union([z.string(), z.number()]).optional(),
        email: z.string().email().optional(),
        role: z.enum(GLOBAL_ROLES).optional().describe('New global role'),
        tenantId: z.union([z.string(), z.number()]).optional().describe('Company for companyRoles'),
        companyRoles: z.array(z.enum(COMPANY_ROLES)).optional(),
        replaceMemberships: z.boolean().optional().describe('Replace all company memberships with tenantId/companyRoles'),
      },
      readOnly: false,
    },
    async (args) =>
      runTool('assign_roles', async () => {
        await ensureSystemSession()
        if (!args.userId && !args.email) {
          throw new ToolFailure('MISSING_ARGUMENT', 'Provide userId or email')
        }
        let user: UserDoc | null = null
        if (args.userId !== undefined) {
          const { data } = await api.get<Record<string, unknown> & UserDoc>(`/users/${args.userId}`, {
            omitTenantQuery: true,
            tenantId: null,
          })
          user = (data.doc ?? data) as UserDoc
        } else {
          user = await findUserByEmail(String(args.email))
        }
        if (!user) throw new ToolFailure('USER_NOT_FOUND', 'No user matches the given identifier')

        const patch: Record<string, unknown> = {}
        if (args.role) patch.role = args.role
        if (args.tenantId !== undefined && args.companyRoles) {
          patch.tenants = args.replaceMemberships
            ? [{ tenant: args.tenantId, roles: args.companyRoles }]
            : mergeMembership(user.tenants, args.tenantId as string | number, args.companyRoles as string[])
        }
        if (Object.keys(patch).length === 0) {
          throw new ToolFailure('NO_CHANGES', 'Nothing to assign: provide role and/or tenantId+companyRoles')
        }
        const updated = await api.patch<{ doc?: UserDoc } & UserDoc>(`/users/${user.id}`, patch, {
          omitTenantQuery: true,
          tenantId: null,
        })
        user = (updated.data.doc ?? updated.data) as UserDoc
        return { data: summarizeUser(user) }
      }),
  )

  server(
    {
      name: 'switch_organization',
      title: 'Switch active organization',
      description:
        'Set the active company (x-active-company-id) for a session after verifying membership. Central roles may switch to any company; other users only to companies they belong to.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]).describe('Organization/tenant id'),
        sessionLabel: z.string().optional().describe('Actor session label (default: system service session)'),
      },
      readOnly: false,
    },
    async (args) =>
      runTool('switch_organization', async () => {
        const tenantId = requireArg(args.tenantId as string | number, 'tenantId')
        const label = (args.sessionLabel as string) || 'system'
        if (label === 'system') await ensureSystemSession()
        let me: UserDoc
        try {
          me = (await api.me(label)) as unknown as UserDoc
        } catch {
          throw new ToolFailure('SESSION_REQUIRED', `No authenticated session "${label}"`, {
            hint: 'Call authenticate_test_user (or configure API_MCP_USER_EMAIL) first.',
          })
        }
        const memberships = (me.tenants || []).map((entry) =>
          String(typeof entry.tenant === 'object' ? (entry.tenant as { id?: unknown }).id : entry.tenant),
        )
        const central = CENTRAL_ROLES.has(String(me.role || ''))
        if (!central && !memberships.includes(String(tenantId))) {
          throw new ToolFailure('ORG_ACCESS_DENIED', `User ${me.email} is not a member of organization ${tenantId}`, {
            hint: 'Cross-tenant switching is expected to fail; this is a security assertion, not a bug.',
          })
        }
        const { data } = await api.get<Record<string, unknown>>(`/tenants/${tenantId}`, {
          tenantId: null,
          omitTenantQuery: true,
        })
        const tenant = (data.doc ?? data) as Record<string, unknown>
        api.setTenant(label, tenantId)
        return {
          data: {
            sessionLabel: label,
            activeTenantId: tenantId,
            organization: {
              id: tenant.id,
              name: tenant.name,
              code: tenant.code ?? null,
              type: tenant.type ?? null,
              active: tenant.active ?? null,
            },
            isCentralUser: central,
          },
        }
      }),
  )

  server(
    {
      name: 'get_effective_permissions',
      title: 'Get effective permissions',
      description:
        'Describe the roles, memberships and company configuration that determine a user\'s permissions, plus live read probes (allowed/denied) against company-scoped endpoints. Permission presets live in src/lib/permissions.ts and are enforced by the API; the MCP does not re-implement evaluation.',
      inputSchema: {
        sessionLabel: z.string().optional().describe('Actor session label (default: system)'),
        tenantId: z.union([z.string(), z.number()]).optional().describe('Company context to probe'),
      },
      readOnly: true,
    },
    async (args) =>
      runTool('get_effective_permissions', async () => {
        const label = (args.sessionLabel as string) || 'system'
        if (label === 'system') await ensureSystemSession()
        const me = (await api.me(label)) as unknown as UserDoc
        const tenantId = (args.tenantId ?? api.session(label).tenantId ?? null) as string | number | null
        const probes: Array<Record<string, unknown>> = []
        const endpoints = ['/company-configuration', '/journal-entries?limit=1', '/gl-accounts?limit=1', '/documents?limit=1']
        for (const endpoint of endpoints) {
          try {
            const response = await api.get(endpoint, { sessionLabel: label, tenantId })
            probes.push({ endpoint, allowed: true, status: response.status })
          } catch (error) {
            const status = (error as { status?: number }).status ?? 0
            probes.push({ endpoint, allowed: false, status })
          }
        }
        let configuration: unknown = null
        try {
          const response = await api.get('/company-configuration', { sessionLabel: label, tenantId })
          configuration = response.data
        } catch {
          configuration = { error: 'company-configuration unavailable with this session' }
        }
        return {
          data: {
            identity: summarizeUser(me),
            isCentralUser: CENTRAL_ROLES.has(String(me.role || '')),
            activeTenantId: tenantId,
            companyConfiguration: configuration,
            observedAccess: probes,
            note: 'Effective permissions = global role preset + per-company overrides resolved by GET /api/company-configuration; the API enforces them server-side.',
          },
        }
      }),
  )

  server(
    {
      name: 'revoke_session',
      title: 'Revoke an actor session',
      description: 'Sign out an MCP-held session (default: all actor sessions; the service session is preserved unless explicitly requested).',
      inputSchema: {
        sessionLabel: z.string().optional().describe('Actor session to revoke; omit to revoke every non-system session'),
        includeSystem: z.boolean().optional().describe('Also revoke the service session'),
      },
      readOnly: false,
    },
    async (args) =>
      runTool('revoke_session', async () => {
        const labels = api.listSessions().map((session) => session.label)
        const targets = args.sessionLabel
          ? [String(args.sessionLabel)]
          : labels.filter((label) => label !== 'system' || args.includeSystem === true)
        const revoked: string[] = []
        for (const label of targets) {
          await api.signOut(label).catch(() => api.dropSession(label))
          revoked.push(label)
        }
        return { data: { revoked, remaining: api.listSessions().map((session) => session.label) } }
      }),
  )

  server(
    {
      name: 'list_test_users',
      title: 'List MCP-created test users',
      description: 'List users recorded in the MCP state registry (created during test runs), optionally filtered by run.',
      inputSchema: {
        runId: z.string().optional(),
        tenantId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args) =>
      runTool('list_test_users', async () => {
        const entries = registryEntries({
          kind: 'user',
          runId: args.runId as string | undefined,
          tenantId: args.tenantId as string | number | undefined,
        })
        return { data: { total: entries.length, users: entries } }
      }),
  )
}
