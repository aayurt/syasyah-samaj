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

import { createCompanyUserEndpoint } from './index'

function makePayload(overrides: Record<string, any> = {}) {
  const linkAccount = jest.fn(async () => ({}))
  const hash = jest.fn(async () => 'hashed-password')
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
    update: jest.fn(async () => ({})),
    delete: jest.fn(async () => ({})),
    create,
    betterAuth: {
      $context: Promise.resolve({
        password: { hash },
        internalAdapter: { linkAccount },
      }),
    },
    _hash: hash,
    _linkAccount: linkAccount,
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
})
