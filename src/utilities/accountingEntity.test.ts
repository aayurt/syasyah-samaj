/**
 * Accounting-entity resolution.
 *
 * The account-mappings collection and its `/unmapped` endpoint resolve the
 * active accounting entity per request. Central users seeded without a tenant
 * assignment used to resolve `undefined`, which failed the whole page closed
 * ("No accounting entity"); these tests pin the request-scoped fallbacks.
 */
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn(() => null),
}))

import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities'
import {
  resolveAccountingEntityId,
  resolveRequestAccountingEntityId,
  resolveUserAccountingEntityId,
} from './accountingEntity'

type Docs = Record<string, any>

function fakePayload(docs: Docs = {}) {
  return {
    findByID: jest.fn(async ({ id }: { id: any }) => {
      if (docs[String(id)]) return docs[String(id)]
      throw new Error(`no tenant ${id}`)
    }),
  }
}

function headers(values: Record<string, string> = {}) {
  return new Headers(values)
}

beforeEach(() => {
  ;(getTenantFromCookie as jest.Mock).mockReturnValue(null)
})

describe('resolveAccountingEntityId', () => {
  it('resolves a branch to its parent and a parent to itself', async () => {
    const payload = fakePayload({ 41: { id: 41 }, 42: { id: 42, parent: 41 } })
    expect(await resolveAccountingEntityId(payload, 42)).toBe(41)
    expect(await resolveAccountingEntityId(payload, 41)).toBe(41)
  })

  it('falls back to the supplied tenant when it cannot be loaded', async () => {
    const payload = fakePayload({})
    expect(await resolveAccountingEntityId(payload, 99)).toBe(99)
  })
})

describe('resolveUserAccountingEntityId', () => {
  it('prefers the assigned tenant and returns undefined when unassigned', async () => {
    const payload = fakePayload({ 41: { id: 41 }, 42: { id: 42, parent: 41 } })
    expect(await resolveUserAccountingEntityId(payload, { tenants: [{ tenant: 42 }] })).toBe(41)
    expect(await resolveUserAccountingEntityId(payload, { tenants: [] })).toBeUndefined()
    expect(await resolveUserAccountingEntityId(payload, {})).toBeUndefined()
  })
})

describe('resolveRequestAccountingEntityId', () => {
  const payload = () =>
    fakePayload({ 41: { id: 41 }, 42: { id: 42, parent: 41 }, 44: { id: 44 }, 45: { id: 45, parent: 44 } })

  it('uses the user assignment when one exists', async () => {
    const req = { user: { tenants: [{ tenant: 42 }] }, headers: headers() }
    expect(await resolveRequestAccountingEntityId(payload(), req)).toBe(41)
  })

  it('falls back to an explicit company for a user without a tenant', async () => {
    const req = { user: { tenants: [] }, headers: headers() }
    expect(await resolveRequestAccountingEntityId(payload(), req, '45')).toBe(44)
  })

  it('falls back to the active-company header', async () => {
    const req = {
      user: { role: 'super-admin' },
      headers: headers({ 'x-active-company-id': '45' }),
    }
    expect(await resolveRequestAccountingEntityId(payload(), req)).toBe(44)
  })

  it('falls back to the request context tenant', async () => {
    const req = { user: {}, context: { tenant: 42 }, headers: headers() }
    expect(await resolveRequestAccountingEntityId(payload(), req)).toBe(41)
  })

  it('falls back to the multi-tenant cookie', async () => {
    ;(getTenantFromCookie as jest.Mock).mockReturnValue('42')
    const req = { user: {}, headers: headers() }
    expect(await resolveRequestAccountingEntityId(payload(), req)).toBe(41)
  })

  it('returns undefined when no scope is available at all', async () => {
    const req = { user: {}, headers: headers() }
    expect(await resolveRequestAccountingEntityId(payload(), req)).toBeUndefined()
  })
})
