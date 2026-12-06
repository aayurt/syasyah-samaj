import type { Endpoint, PayloadRequest } from 'payload'

import { COMPANY_ROLES } from '@/lib/permissions'
import {
  assertPermission,
  requestTenantId,
} from '@/utilities/companyConfiguration'
import { getUserTenantIDs } from '@/utilities/getUserTenantIDs'

const COMPANY_ROLE_VALUES = new Set<string>(COMPANY_ROLES)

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

/**
 * POST /api/company-users
 *
 * Creates a company-scoped login through Better Auth's server API so the
 * password is hashed and the credential account is linked correctly, then
 * assigns the selected company roles. The request is authenticated by
 * Payload; the Better Auth call is intentionally made without forwarding
 * the browser session (it must not replace the administrator's session).
 */
export const createCompanyUserEndpoint: Endpoint = {
  path: '/company-users',
  method: 'post',
  handler: async (req) => {
    if (!req.user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await readJson(req)
    const tenantId = requestTenantId(req, body?.tenantId ?? body?.tenant ?? null)
    if (!tenantId) {
      return Response.json({ error: 'A company is required.' }, { status: 400 })
    }

    const globalRole = String((req.user as any)?.role ?? '')
    const isSuperAdmin = globalRole === 'super-admin' || globalRole === 'admin'
    if (!isSuperAdmin) {
      const assigned = getUserTenantIDs(req.user as any).map(String)
      if (!assigned.includes(String(tenantId))) {
        return Response.json(
          { error: 'You can only add users to a company you belong to.' },
          { status: 403 },
        )
      }
    }

    try {
      await assertPermission(req.payload, req.user, tenantId, 'users', 'create')
    } catch (err) {
      return Response.json(
        { error: authErrorMessage(err), code: 'PERMISSION_DENIED' },
        { status: 403 },
      )
    }

    const email = text(body?.email).toLowerCase()
    const name = text(body?.name)
    const password = typeof body?.password === 'string' ? body.password : ''
    const phoneNumber = text(body?.phoneNumber)
    const roles = normaliseRoles(body?.roles ?? body?.role)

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
    if (roles.length === 0) {
      return Response.json(
        { error: 'Choose at least one company role.' },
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

    const auth = (req.payload as any).betterAuth
    if (!auth?.$context) {
      return Response.json({ error: 'Authentication service is unavailable.' }, { status: 500 })
    }

    let user: any
    try {
      const context = await auth.$context
      const hashedPassword = await context.password.hash(password)
      const numericTenantId = Number(tenantId)
      const tenantValue = Number.isFinite(numericTenantId) ? numericTenantId : tenantId
      user = await req.payload.create({
        collection: 'users',
        data: {
          email,
          name,
          phoneNumber: phoneNumber || null,
          role: 'user',
          tenant: tenantValue,
          tenants: [{ tenant: tenantValue, roles }],
        } as any,
        depth: 0,
        overrideAccess: true,
      })
      await context.internalAdapter.linkAccount({
        accountId: String(user.id),
        providerId: 'credential',
        password: hashedPassword,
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

    try {
      await req.payload.create({
        collection: 'audit-logs',
        data: {
          action: 'create',
          entityType: 'users',
          entityId: String(user.id),
          entityLabel: name || email,
          tenant: tenantId as any,
          userName: (req.user as any)?.email || (req.user as any)?.name || 'system',
          userRole: (req.user as any)?.role || '',
          after: { email, name, phoneNumber: phoneNumber || null, roles },
          meta: { setting: 'company-users' },
        } as any,
        overrideAccess: true,
        depth: 0,
      })
    } catch {
      // Audit writes must never block user creation.
    }

    return Response.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber ?? null,
        roles,
        tenant: tenantId,
      },
    })
  },
}

export const companyUsersEndpoints: Endpoint[] = [createCompanyUserEndpoint]
