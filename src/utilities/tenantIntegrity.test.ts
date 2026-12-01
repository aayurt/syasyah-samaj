/**
 * Phase 1 — a journal line / document line may only reference GL accounts
 * that belong to the same legal entity.
 */

import { assertAccountsBelongToTenant } from './tenantIntegrity'
import { TENANT_REQUIRED_MESSAGE } from './tenantScope'

const fakePayload = (docs: any[]) =>
  ({ find: jest.fn().mockResolvedValue({ docs }) }) as any

const accounts = [
  { id: 1, code: '1001', name: 'Cash', tenant: 10 },
  { id: 2, code: '1002', name: 'Bank', tenant: 10 },
  { id: 3, code: '1001', name: 'Cash', tenant: 20 },
]

describe('assertAccountsBelongToTenant', () => {
  it('accepts accounts owned by the record’s company', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, 10, [1, { id: 2 }], 'journal entry'),
    ).resolves.toBeUndefined()
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'gl-accounts',
        where: { id: { in: [1, 2] } },
        overrideAccess: true,
      }),
    )
  })

  it('rejects an account that belongs to another company', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, 10, [3], 'journal entry'),
    ).rejects.toThrow(/only use GL accounts that belong to its own company/i)
  })

  it('rejects a mixed set when any account is foreign', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, 10, [1, 3], 'document'),
    ).rejects.toThrow(/1001 — Cash \(#3\) belongs to company 20/i)
  })

  it('rejects an account reference that no longer exists', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, 10, [999], 'journal entry'),
    ).rejects.toThrow(/no longer exist: 999/i)
  })

  it('requires company context before checking anything', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, null, [1], 'journal entry'),
    ).rejects.toThrow(TENANT_REQUIRED_MESSAGE)
    expect(payload.find).not.toHaveBeenCalled()
  })

  it('does nothing when there are no account references', async () => {
    const payload = fakePayload(accounts)
    await expect(
      assertAccountsBelongToTenant(payload, 10, [], 'journal entry'),
    ).resolves.toBeUndefined()
    expect(payload.find).not.toHaveBeenCalled()
  })

  it('deduplicates references before querying', async () => {
    const payload = fakePayload(accounts)
    await assertAccountsBelongToTenant(payload, 10, [1, 1, { id: 1 }], 'document')
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [1] } } }),
    )
  })
})
