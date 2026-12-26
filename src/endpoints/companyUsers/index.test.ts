/**
 * Tests for POST /api/company-users.
 *
 * The endpoint delegates password hashing and credential-account creation to
 * Better Auth, then attaches tenant roles through Payload. These tests pin the
 * security boundary (tenant scoping and role validation) without needing a DB.
 */
jest.mock('payload', () => {
  class APIError extends Error {
    status: number
    data: unknown
    constructor(message: string, status = 500, data?: unknown) {
      super(message)
      this.status = status
      this.data = data
    }
  }
  return { APIError }
})

jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: () => null,
}))

import {
  createCompanyUserEndpoint,
  deleteCompanyUserEndpoint,
  listCompanyUsersEndpoint,
  updateCompanyUserEndpoint,
} from './index'

function makePayload(overrides: Record<string, any> = {}) {
  const linkAccount = jest.fn(async () => ({}))
  const updatePassword = jest.fn(async () => ({}))
  const hash = jest.fn(async () => 'hashed-password')
  const findByID = jest.fn(async ({ id }: any) => ({ id, email: 'target@example.com' }))
  const create = jest.fn(async ({ collection, data }: any) =>
    collection === 'users'
      ? {
          id: 42,
          email: data.email,
          name: data.name,
          role: data.role,
          phoneNumber: data.phoneNumber ?? null,
          tenant: data.tenant,
          tenants: data.tenants,
        }
      : {},
  )
  return {
    find: jest.fn(async () => ({ docs: [] })),
    findByID,
    update: jest.fn(async ({ data }: any) => ({ id: 7, email: 'target@example.com', ...data })),
    delete: jest.fn(async () => ({})),
    create,
    betterAuth: {
      $context: Promise.resolve({
        password: { hash },
        internalAdapter: { linkAccount, updatePassword },
      }),
    },
    _hash: hash,
    _linkAccount: linkAccount,
    _updatePassword: updatePassword,
    _findByID: findByID,
    ...overrides,
  } as any
}

function req(payload: any, body: any, user: any = { id: 1, role: 'super-admin' }) {
  return {
    user,
    payload,
    json: async () => body,
    headers: new Headers(),
    url: 'https://sysyah.local/api/company-users',
  } as any
}

const validBody = {
  tenantId: '10',
  name: 'New User',
  email: 'NEW@example.com',
  phoneNumber: '+9779800000000',
  password: 'secret123',
  roles: ['data-entry', 'auditor'],
}

describe('POST /api/company-users', () => {
  it('requires authentication', async () => {
    const res = await createCompanyUserEndpoint.handler(req(makePayload(), validBody, null))
    expect(res.status).toBe(401)
  })

  it('rejects invalid email, short password and unknown roles', async () => {
    const payload = makePayload()
    const badEmail = await createCompanyUserEndpoint.handler(
      req(payload, { ...validBody, email: 'not-an-email' }),
    )
    expect(badEmail.status).toBe(400)

    const shortPassword = await createCompanyUserEndpoint.handler(
      req(payload, { ...validBody, password: 'short' }),
    )
    expect(shortPassword.status).toBe(400)

    const noRoles = await createCompanyUserEndpoint.handler(
      req(payload, { ...validBody, roles: ['not-a-role'] }),
    )
    expect(noRoles.status).toBe(400)
  })

  it('rejects duplicate email addresses', async () => {
    const payload = makePayload({
      find: jest.fn(async () => ({ docs: [{ id: 7, email: 'new@example.com' }] })),
    })
    const res = await createCompanyUserEndpoint.handler(req(payload, validBody))
    expect(res.status).toBe(409)
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('creates the credential account and assigns company roles', async () => {
    const payload = makePayload()
    const res = await createCompanyUserEndpoint.handler(req(payload, validBody))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(payload._hash).toHaveBeenCalledWith('secret123')
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        overrideAccess: true,
        data: expect.objectContaining({
          email: 'new@example.com',
          name: 'New User',
          role: 'user',
          tenant: 10,
          phoneNumber: '+9779800000000',
          tenants: [{ tenant: 10, roles: ['data-entry', 'auditor'] }],
        }),
      }),
    )
    expect(payload._linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: '42',
        providerId: 'credential',
        password: 'hashed-password',
        userId: 42,
      }),
    )
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'audit-logs',
        data: expect.objectContaining({
          action: 'create',
          entityType: 'users',
          entityId: '42',
          tenant: '10',
        }),
      }),
    )
    expect(json.user).toMatchObject({
      id: 42,
      email: 'new@example.com',
      tenant: '10',
      roles: ['data-entry', 'auditor'],
    })
  })

  it('stops company administrators adding users to a company they do not belong to', async () => {
    const payload = makePayload()
    const res = await createCompanyUserEndpoint.handler(
      req(payload, validBody, {
        id: 2,
        role: 'user',
        tenants: [{ tenant: { id: 9 }, roles: ['company-admin'] }],
      }),
    )
    expect(res.status).toBe(403)
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('rolls back the user when credential linking fails', async () => {
    const payload = makePayload()
    payload._linkAccount.mockRejectedValueOnce(new Error('link failed'))
    const res = await createCompanyUserEndpoint.handler(req(payload, validBody))
    expect(res.status).toBe(500)
    expect(payload.delete).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users', id: 42 }),
    )
  })

  it('lets a super admin create a user with a global role and several companies', async () => {
    const payload = makePayload()
    const res = await createCompanyUserEndpoint.handler(
      req(payload, {
        ...validBody,
        tenantId: undefined,
        roles: undefined,
        globalRole: 'illaka-accountant',
        tenants: [
          { tenant: 10, roles: ['accountant'] },
          { tenant: 11, roles: ['viewer-legacy', 'auditor'] },
        ],
      }),
    )
    // 'viewer-legacy' is not a company role, so the request must fail cleanly.
    expect(res.status).toBe(400)
    expect(payload.create).not.toHaveBeenCalled()

    const ok = await createCompanyUserEndpoint.handler(
      req(payload, {
        ...validBody,
        tenantId: undefined,
        roles: undefined,
        globalRole: 'illaka-accountant',
        tenants: [
          { tenant: 10, roles: ['accountant'] },
          { tenant: 11, roles: ['auditor'] },
        ],
      }),
    )
    expect(ok.status).toBe(200)
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        data: expect.objectContaining({
          role: 'illaka-accountant',
          tenant: 10,
          tenants: [
            { tenant: 10, roles: ['accountant'] },
            { tenant: 11, roles: ['auditor'] },
          ],
        }),
      }),
    )
  })

  it('rejects an unknown global role', async () => {
    const payload = makePayload()
    const res = await createCompanyUserEndpoint.handler(
      req(payload, { ...validBody, globalRole: 'owner' }),
    )
    expect(res.status).toBe(400)
  })
})

describe('GET /api/company-users', () => {
  it('requires authentication and a super admin', async () => {
    const payload = makePayload()
    const anon = await listCompanyUsersEndpoint.handler(req(payload, {}, null))
    expect(anon.status).toBe(401)

    const branch = await listCompanyUsersEndpoint.handler(
      req(payload, {}, { id: 9, role: 'illaka-accountant' }),
    )
    expect(branch.status).toBe(403)
  })

  it('lists users with their company names and roles', async () => {
    const payload = makePayload({
      find: jest.fn(async ({ collection }: any) =>
        collection === 'users'
          ? {
              docs: [
                {
                  id: 2,
                  name: 'Sita Sharma',
                  email: 'sita@example.com',
                  role: 'illaka-accountant',
                  phoneNumber: null,
                  banned: false,
                  createdAt: '2026-12-01T00:00:00.000Z',
                  tenants: [{ tenant: 10, roles: ['accountant'] }],
                },
              ],
            }
          : { docs: [{ id: 10, name: 'Illaka 8', code: 'SYAS-08' }] },
      ),
    })
    const res = await listCompanyUsersEndpoint.handler(req(payload, {}))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.users).toHaveLength(1)
    expect(json.users[0]).toMatchObject({
      id: 2,
      email: 'sita@example.com',
      role: 'illaka-accountant',
      tenants: [
        { tenantId: '10', tenantName: 'Illaka 8', tenantCode: 'SYAS-08', roles: ['accountant'] },
      ],
    })
    expect(json.companies).toEqual([{ id: '10', name: 'Illaka 8', code: 'SYAS-08' }])
  })
})

describe('PATCH /api/company-users/:id', () => {
  function patchReq(payload: any, id: string, body: any, user: any = { id: 1, role: 'super-admin' }) {
    return { ...req(payload, body, user), routeParams: { id } }
  }

  it('requires a super admin', async () => {
    const payload = makePayload()
    const res = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '7', { name: 'New Name' }, { id: 9, role: 'illaka-accountant' }),
    )
    expect(res.status).toBe(403)
    expect(payload.update).not.toHaveBeenCalled()
  })

  it('updates name, global role and company access', async () => {
    const payload = makePayload()
    const res = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '7', {
        name: 'Sita Sharma',
        phoneNumber: '+9779800000000',
        role: 'illaka-accountant',
        tenants: [{ tenant: 10, roles: ['accountant'] }],
      }),
    )
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(payload.update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        id: 7,
        data: expect.objectContaining({
          name: 'Sita Sharma',
          phoneNumber: '+9779800000000',
          role: 'illaka-accountant',
          tenants: [{ tenant: 10, roles: ['accountant'] }],
          tenant: 10,
        }),
      }),
    )
    expect(json.user).toMatchObject({
      id: 7,
      name: 'Sita Sharma',
      role: 'illaka-accountant',
      tenants: [{ tenantId: '10', roles: ['accountant'] }],
    })
  })

  it('rejects an unknown global role or company role', async () => {
    const payload = makePayload()
    const badRole = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '7', { role: 'owner' }),
    )
    expect(badRole.status).toBe(400)

    const badTenantRole = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '7', { tenants: [{ tenant: 10, roles: ['boss'] }] }),
    )
    expect(badTenantRole.status).toBe(400)
    expect(payload.update).not.toHaveBeenCalled()
  })

  it('stops a super admin changing their own global role', async () => {
    const payload = makePayload({
      findByID: jest.fn(async ({ id }: any) => ({
        id,
        email: 'admin@example.com',
        role: 'super-admin',
      })),
    })
    const res = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '1', { role: 'user' }, { id: 1, role: 'super-admin' }),
    )
    expect(res.status).toBe(400)
    expect(payload.update).not.toHaveBeenCalled()
  })

  it('resets the password on the existing credential account', async () => {
    const payload = makePayload({
      find: jest.fn(async ({ collection }: any) =>
        collection === 'accounts' ? { docs: [{ id: 5 }] } : { docs: [] },
      ),
    })
    const res = await updateCompanyUserEndpoint.handler(
      patchReq(payload, '7', { password: 'newpass123' }),
    )
    expect(res.status).toBe(200)
    expect(payload._hash).toHaveBeenCalledWith('newpass123')
    expect(payload._updatePassword).toHaveBeenCalledWith(7, 'hashed-password')
  })
})

describe('DELETE /api/company-users/:id', () => {
  function deleteReq(payload: any, id: string, user: any = { id: 1, role: 'super-admin' }) {
    return { ...req(payload, {}, user), routeParams: { id } }
  }

  it('requires a super admin', async () => {
    const payload = makePayload()
    const res = await deleteCompanyUserEndpoint.handler(
      deleteReq(payload, '7', { id: 9, role: 'illaka-accountant' }),
    )
    expect(res.status).toBe(403)
    expect(payload.delete).not.toHaveBeenCalled()
  })

  it('never lets a super admin delete their own account', async () => {
    const payload = makePayload()
    const res = await deleteCompanyUserEndpoint.handler(
      deleteReq(payload, '1', { id: 1, role: 'super-admin' }),
    )
    expect(res.status).toBe(400)
    expect(payload.delete).not.toHaveBeenCalled()
  })

  it('removes linked sessions, accounts and keys before the user', async () => {
    const payload = makePayload()
    const res = await deleteCompanyUserEndpoint.handler(deleteReq(payload, '7'))
    expect(res.status).toBe(200)
    for (const collection of ['sessions', 'accounts', 'apikeys']) {
      expect(payload.delete).toHaveBeenCalledWith(
        expect.objectContaining({
          collection,
          where: { user: { equals: 7 } },
          overrideAccess: true,
        }),
      )
    }
    expect(payload.delete).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users', id: 7, overrideAccess: true }),
    )
  })
})
