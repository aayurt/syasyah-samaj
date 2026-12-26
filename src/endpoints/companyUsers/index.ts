import type { Endpoint, PayloadRequest } from 'payload'

import { COMPANY_ROLES, GLOBAL_ROLES } from '@/lib/permissions'
import {
  assertPermission,
  requestTenantId,
} from '@/utilities/companyConfiguration'
import { getUserTenantIDs } from '@/utilities/getUserTenantIDs'

const COMPANY_ROLE_VALUES = new Set<string>(COMPANY_ROLES)
const GLOBAL_ROLE_VALUES = new Set<string>(GLOBAL_ROLES)

interface CompanyAssignment {
  tenant: number
  roles: string[]
}

type AssignmentResult =
  | { ok: true; assignments: CompanyAssignment[] }
  | { ok: false; error: string }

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

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function authErrorMessage(err: unknown): string {
  const body = (err as any)?.body
  return (
    body?.message ||
    body?.error ||
    (err instanceof Error ? err.message : '') ||
    'Could not create user.'
  )
}

function isSuperAdminUser(user: any): boolean {
  return user?.role === 'super-admin' || user?.role === 'admin'
}

function normaliseRoles(input: unknown): string[] {
  const roles = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : []
  return Array.from(
    new Set(
      roles
        .map((role) => text(role))
        .filter((role) => COMPANY_ROLE_VALUES.has(role)),
    ),
  )
}

/** Validate a `[{ tenant, roles }]` list from the super-admin Users page. */
function normaliseAssignments(input: unknown): AssignmentResult {
  if (!Array.isArray(input)) {
    return { ok: false, error: 'Company access must be a list.' }
  }
  const out: CompanyAssignment[] = []
  const seen = new Set<string>()
  for (const row of input) {
    if (!row || typeof row !== 'object') {
      return { ok: false, error: 'Company access entry is invalid.' }
    }
    const rawTenant = (row as any).tenant ?? (row as any).tenantId
    const tenant = Number(rawTenant)
    if (!Number.isFinite(tenant) || tenant <= 0) {
      return { ok: false, error: 'Choose a valid company.' }
    }
    const rawRoles = Array.isArray((row as any).roles) ? (row as any).roles : []
    const roles = Array.from(
      new Set(
        rawRoles.map((role: unknown) => text(role)).filter((role: string) => role.length > 0),
      ),
    ) as string[]
    if (roles.length === 0) {
      return { ok: false, error: 'Choose at least one company role.' }
    }
    if (roles.some((role) => !COMPANY_ROLE_VALUES.has(role))) {
      return { ok: false, error: 'Unknown company role.' }
    }
    const key = String(tenant)
    if (seen.has(key)) {
      return { ok: false, error: 'A company can appear only once.' }
    }
    seen.add(key)
    out.push({ tenant, roles })
  }
  return { ok: true, assignments: out }
}

function assignmentTenantId(row: any): string {
  const raw = row?.tenant
  if (raw && typeof raw === 'object') return String(raw.id ?? '')
  return raw == null ? '' : String(raw)
}

function summariseUser(user: any, tenantMap?: Map<string, { name?: string | null; code?: string | null }>) {
  const tenants = (Array.isArray(user?.tenants) ? user.tenants : []).map((row: any) => {
    const id = assignmentTenantId(row)
    const embedded = row?.tenant && typeof row.tenant === 'object' ? row.tenant : null
    const info = tenantMap?.get(id)
    return {
      tenantId: id || null,
      tenantName: embedded?.name ?? info?.name ?? null,
      tenantCode: embedded?.code ?? info?.code ?? null,
      roles: Array.isArray(row?.roles) ? row.roles : [],
    }
  })
  return {
    id: user.id,
    name: user.name ?? null,
    email: user.email,
    phoneNumber: user.phoneNumber ?? null,
    role: user.role ?? 'user',
    banned: Boolean(user.banned),
    createdAt: user.createdAt ?? null,
    tenants,
  }
}

function getBetterAuthContext(payload: any): Promise<any> | null {
  const auth = payload?.betterAuth
  if (!auth?.$context) return null
  return auth.$context
}

async function hashPassword(payload: any, password: string): Promise<{ context: any; hashed: string } | null> {
  const context = await getBetterAuthContext(payload)
  if (!context?.password?.hash) return null
  return { context, hashed: await context.password.hash(password) }
}

/**
 * Set a new password on an existing login. Updates the credential account when
 * one exists, otherwise links a new credential account (e.g. a user created
 * through an OAuth provider).
 */
async function setUserPassword(
  payload: any,
  user: any,
  context: any,
  hashed: string,
): Promise<void> {
  const accounts = await payload.find({
    collection: 'accounts',
    where: {
      and: [{ user: { equals: user.id } }, { providerId: { equals: 'credential' } }],
    },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  if (accounts?.docs?.length) {
    if (context?.internalAdapter?.updatePassword) {
      await context.internalAdapter.updatePassword(user.id, hashed)
    } else {
      await payload.update({
        collection: 'accounts',
        id: accounts.docs[0].id,
        data: { password: hashed },
        overrideAccess: true,
      })
    }
    return
  }
  await context.internalAdapter.linkAccount({
    accountId: String(user.id),
    providerId: 'credential',
    password: hashed,
    userId: user.id,
  })
}

async function writeAudit(
  payload: any,
  actor: any,
  action: 'create' | 'update' | 'delete',
  user: any,
  tenantId: string | number | null,
  after: Record<string, unknown>,
): Promise<void> {
  try {
    await payload.create({
      collection: 'audit-logs',
      data: {
        action,
        entityType: 'users',
        entityId: String(user.id ?? ''),
        entityLabel: user.name || user.email || 'user',
        tenant: tenantId as any,
        userName: actor?.email || actor?.name || 'system',
        userRole: actor?.role || '',
        after,
        meta: { setting: 'company-users' },
      } as any,
      overrideAccess: true,
      depth: 0,
    })
  } catch {
    // Audit writes must never block user management.
  }
}

/**
 * GET /api/company-users
 *
 * Super-admin directory of every login: global role plus company access.
 */
export const listCompanyUsersEndpoint: Endpoint = {
  path: '/company-users',
  method: 'get',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isSuperAdminUser(req.user)) {
      return Response.json(
        { error: 'Only a super admin can manage users.' },
        { status: 403 },
      )
    }

    const [users, tenants] = await Promise.all([
      req.payload.find({
        collection: 'users',
        limit: 1000,
        depth: 0,
        sort: 'email',
        overrideAccess: true,
      }),
      req.payload.find({
        collection: 'tenants',
        limit: 1000,
        depth: 0,
        sort: 'name',
        overrideAccess: true,
      }),
    ])

    const tenantMap = new Map<string, { name?: string | null; code?: string | null }>()
    for (const tenant of tenants.docs as any[]) {
      tenantMap.set(String(tenant.id), { name: tenant.name ?? null, code: tenant.code ?? null })
    }

    return Response.json({
      users: users.docs.map((user) => summariseUser(user, tenantMap)),
      companies: (tenants.docs as any[]).map((tenant) => ({
        id: String(tenant.id),
        name: tenant.name ?? '',
        code: tenant.code ?? null,
      })),
    })
  },
}

/**
 * POST /api/company-users
 *
 * Creates a company-scoped login through Better Auth's server API so the
 * password is hashed and the credential account is linked correctly, then
 * assigns the selected company roles. A super admin may also set the global
 * role and assign several companies (or none) in one request.
 */
export const createCompanyUserEndpoint: Endpoint = {
  path: '/company-users',
  method: 'post',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await readJson(req)
    const isSuperAdmin = isSuperAdminUser(req.user)

    // Legacy company form: tenantId + roles. Super-admin form: tenants[].
    let assignments: CompanyAssignment[]
    let tenantId: string | undefined
    const usesTenantsList = body?.tenants !== undefined

    if (usesTenantsList) {
      if (!isSuperAdmin) {
        return Response.json(
          { error: 'Only a super admin can assign several companies.' },
          { status: 403 },
        )
      }
      const parsed = normaliseAssignments(body?.tenants)
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 })
      }
      assignments = parsed.assignments
      tenantId = assignments[0] ? String(assignments[0].tenant) : undefined
    } else {
      tenantId = requestTenantId(req, body?.tenantId ?? body?.tenant ?? null)
      if (!tenantId) {
        if (!isSuperAdmin) {
          return Response.json({ error: 'A company is required.' }, { status: 400 })
        }
        assignments = []
      } else {
        if (!isSuperAdmin) {
          const assigned = getUserTenantIDs(req.user as any).map(String)
          if (!assigned.includes(String(tenantId))) {
            return Response.json(
              { error: 'You can only add users to a company you belong to.' },
              { status: 403 },
            )
          }
        }
        const roles = normaliseRoles(body?.roles ?? body?.role)
        if (roles.length === 0) {
          return Response.json(
            { error: 'Choose at least one company role.' },
            { status: 400 },
          )
        }
        assignments = [{ tenant: Number(tenantId), roles }]
      }
    }

    const requestedRole = isSuperAdmin ? text(body?.globalRole) : ''
    if (requestedRole && !GLOBAL_ROLE_VALUES.has(requestedRole)) {
      return Response.json({ error: 'Choose a valid global role.' }, { status: 400 })
    }
    const accountRole = requestedRole || 'user'

    if (tenantId && !usesTenantsList) {
      try {
        await assertPermission(req.payload, req.user, tenantId, 'users', 'create')
      } catch (err) {
        return Response.json(
          { error: authErrorMessage(err), code: 'PERMISSION_DENIED' },
          { status: 403 },
        )
      }
    }

    const email = text(body?.email).toLowerCase()
    const name = text(body?.name)
    const password = typeof body?.password === 'string' ? body.password : ''
    const phoneNumber = text(body?.phoneNumber)

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: 'Enter a valid email address.' }, { status: 400 })
    }
    if (name.length < 2) {
      return Response.json({ error: 'Enter the user’s full name.' }, { status: 400 })
    }
    if (password.length < 8) {
      return Response.json(
        { error: 'Use a temporary password of at least 8 characters.' },
        { status: 400 },
      )
    }

    const existing = await req.payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (existing.docs.length > 0) {
      return Response.json(
        { error: 'A user with this email already exists.' },
        { status: 409 },
      )
    }

    const hashed = await hashPassword(req.payload, password)
    if (!hashed) {
      return Response.json({ error: 'Authentication service is unavailable.' }, { status: 500 })
    }

    let user: any
    try {
      const { context, hashed: passwordHash } = hashed
      user = await req.payload.create({
        collection: 'users',
        data: {
          email,
          name,
          phoneNumber: phoneNumber || null,
          role: accountRole,
          tenant: assignments[0]?.tenant ?? null,
          tenants: assignments,
        } as any,
        req,
        context: { skipDefaultTenant: assignments.length === 0 },
        depth: 0,
        overrideAccess: true,
      })
      await context.internalAdapter.linkAccount({
        accountId: String(user.id),
        providerId: 'credential',
        password: passwordHash,
        userId: user.id,
      } as any)
    } catch (err) {
      if (user?.id) {
        try {
          await req.payload.delete({
            collection: 'users',
            id: user.id,
            overrideAccess: true,
          })
        } catch {
          // Best effort only; the original error is more useful to the caller.
        }
      }
      req.payload.logger?.error?.(
        { err, email, details: (err as any)?.data },
        'company-users: user creation failed',
      )
      return Response.json({ error: authErrorMessage(err) }, { status: 500 })
    }

    await writeAudit(req.payload, req.user, 'create', user, tenantId ?? assignments[0]?.tenant ?? null, {
      email,
      name,
      phoneNumber: phoneNumber || null,
      role: accountRole,
      tenants: assignments,
    })

    return Response.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber ?? null,
        role: accountRole,
        roles: assignments[0]?.roles ?? [],
        tenants: assignments.map((row) => ({
          tenantId: String(row.tenant),
          roles: row.roles,
        })),
        tenant: tenantId ?? null,
      },
    })
  },
}

/**
 * PATCH /api/company-users/:id
 *
 * Super-admin edit: name, phone, global role, company access and an optional
 * password reset. A user cannot change their own global role (lockout guard).
 */
export const updateCompanyUserEndpoint: Endpoint = {
  path: '/company-users/:id',
  method: 'patch',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isSuperAdminUser(req.user)) {
      return Response.json(
        { error: 'Only a super admin can manage users.' },
        { status: 403 },
      )
    }

    const rawId = req.routeParams?.id
    const id = Number(rawId)
    if (!Number.isFinite(id) || id <= 0) {
      return Response.json({ error: 'User not found.' }, { status: 404 })
    }

    let target: any
    try {
      target = await req.payload.findByID({
        collection: 'users',
        id,
        depth: 0,
        overrideAccess: true,
      })
    } catch {
      target = null
    }
    if (!target) {
      return Response.json({ error: 'User not found.' }, { status: 404 })
    }

    const body = await readJson(req)
    const isSelf = String((req.user as any).id) === String(target.id)
    const data: Record<string, unknown> = {}

    if (body?.name !== undefined) {
      const name = text(body.name)
      if (name.length < 2) {
        return Response.json({ error: 'Enter the user’s full name.' }, { status: 400 })
      }
      data.name = name
    }

    if (body?.phoneNumber !== undefined) {
      data.phoneNumber = text(body.phoneNumber) || null
    }

    if (body?.role !== undefined) {
      const role = text(body.role)
      if (!GLOBAL_ROLE_VALUES.has(role)) {
        return Response.json({ error: 'Choose a valid global role.' }, { status: 400 })
      }
      if (isSelf && role !== (target.role ?? 'user')) {
        return Response.json(
          { error: 'You cannot change your own global role.' },
          { status: 400 },
        )
      }
      data.role = role
    }

    if (body?.tenants !== undefined) {
      const parsed = normaliseAssignments(body.tenants)
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 })
      }
      data.tenants = parsed.assignments
      data.tenant = parsed.assignments[0]?.tenant ?? null
    }

    const password = typeof body?.password === 'string' ? body.password : ''
    if (password && password.length < 8) {
      return Response.json(
        { error: 'Use a password of at least 8 characters.' },
        { status: 400 },
      )
    }

    let updated: any
    try {
      updated = await req.payload.update({
        collection: 'users',
        id,
        data: data as any,
        req,
        depth: 0,
        overrideAccess: true,
      })
      if (password) {
        const hashed = await hashPassword(req.payload, password)
        if (!hashed) {
          return Response.json(
            { error: 'Authentication service is unavailable.' },
            { status: 500 },
          )
        }
        await setUserPassword(req.payload, updated, hashed.context, hashed.hashed)
      }
    } catch (err) {
      req.payload.logger?.error?.({ err, id }, 'company-users: user update failed')
      return Response.json({ error: authErrorMessage(err) }, { status: 500 })
    }

    const summary = summariseUser(updated)
    await writeAudit(req.payload, req.user, 'update', updated, summary.tenants[0]?.tenantId ?? null, {
      name: summary.name,
      email: summary.email,
      phoneNumber: summary.phoneNumber,
      role: summary.role,
      tenants: summary.tenants,
      passwordReset: Boolean(password),
    })

    return Response.json({ user: summary })
  },
}

/**
 * DELETE /api/company-users/:id
 *
 * Super-admin delete. Removes the linked sessions, credential accounts and API
 * keys before the user row so the email can be used again. Never deletes self.
 */
export const deleteCompanyUserEndpoint: Endpoint = {
  path: '/company-users/:id',
  method: 'delete',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isSuperAdminUser(req.user)) {
      return Response.json(
        { error: 'Only a super admin can manage users.' },
        { status: 403 },
      )
    }

    const rawId = req.routeParams?.id
    const id = Number(rawId)
    if (!Number.isFinite(id) || id <= 0) {
      return Response.json({ error: 'User not found.' }, { status: 404 })
    }
    if (String((req.user as any).id) === String(id)) {
      return Response.json(
        { error: 'You cannot delete your own account.' },
        { status: 400 },
      )
    }

    let target: any
    try {
      target = await req.payload.findByID({
        collection: 'users',
        id,
        depth: 0,
        overrideAccess: true,
      })
    } catch {
      target = null
    }
    if (!target) {
      return Response.json({ error: 'User not found.' }, { status: 404 })
    }

    try {
      const related: Array<'sessions' | 'accounts' | 'apikeys'> = [
        'sessions',
        'accounts',
        'apikeys',
      ]
      for (const collection of related) {
        try {
          await req.payload.delete({
            collection,
            where: { user: { equals: id } },
            overrideAccess: true,
          })
        } catch {
          // A missing related collection or cleanup error must not stop the delete.
        }
      }
      await req.payload.delete({
        collection: 'users',
        id,
        overrideAccess: true,
      })
    } catch (err) {
      req.payload.logger?.error?.({ err, id }, 'company-users: user delete failed')
      return Response.json({ error: authErrorMessage(err) }, { status: 500 })
    }

    await writeAudit(req.payload, req.user, 'delete', target, null, {
      email: target.email,
      name: target.name ?? null,
    })

    return Response.json({ deleted: true, id: target.id })
  },
}

export const companyUsersEndpoints: Endpoint[] = [
  listCompanyUsersEndpoint,
  createCompanyUserEndpoint,
  updateCompanyUserEndpoint,
  deleteCompanyUserEndpoint,
]
