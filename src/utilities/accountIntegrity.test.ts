/**
 * Phase 2 — COA integrity guards.
 *
 * The payload is faked so the rules are tested without a database: reference
 * counts per collection and the global default-account mappings are the only
 * inputs the guards read.
 */

import {
  assertAccountDeletable,
  assertAccountUpdateAllowed,
  collectAccountReferences,
} from './accountIntegrity'

const account = (over: Record<string, unknown> = {}) => ({
  id: 10,
  code: '1001',
  name: 'Cash',
  isSystem: false,
  ...over,
})

const fakePayload = (
  counts: Record<string, number> = {},
  settings: Record<string, unknown> = {},
) =>
  ({
    find: jest.fn(async ({ collection }: any) => ({ totalDocs: counts[collection] ?? 0 })),
    findGlobal: jest.fn(async () => settings),
  }) as any

describe('collectAccountReferences', () => {
  it('reports a count per referencing collection', async () => {
    const payload = fakePayload({ 'journal-entries': 3, documents: 2, 'opening-balances': 1 })
    const refs = await collectAccountReferences(payload, 10)
    const byCollection = Object.fromEntries(refs.map((r) => [r.collection, r.count]))
    expect(byCollection['journal-entries']).toBe(3)
    expect(byCollection.documents).toBe(2)
    expect(byCollection['opening-balances']).toBe(1)
    expect(byCollection['bank-statements']).toBe(0)
  })
})

describe('assertAccountDeletable', () => {
  it('rejects deleting an account with journal entries', async () => {
    const payload = fakePayload({ 'journal-entries': 2 })
    await expect(assertAccountDeletable(payload, account())).rejects.toThrow(
      /referenced by 2 journal entries/i,
    )
  })

  it('rejects deleting an account that has children', async () => {
    const payload = fakePayload({ 'gl-accounts': 1 })
    await expect(assertAccountDeletable(payload, account())).rejects.toThrow(/1 child accounts/i)
  })

  it('rejects deleting an account with opening balances', async () => {
    const payload = fakePayload({ 'opening-balances': 4 })
    await expect(assertAccountDeletable(payload, account())).rejects.toThrow(
      /4 opening balances/i,
    )
  })

  it('rejects deleting an account referenced by documents', async () => {
    const payload = fakePayload({ documents: 1 })
    await expect(assertAccountDeletable(payload, account())).rejects.toThrow(/1 documents/i)
  })

  it('rejects deleting a system default account', async () => {
    const payload = fakePayload({}, { cashAccount: 10 })
    await expect(assertAccountDeletable(payload, account())).rejects.toThrow(
      /system default account \(Cash Account\)/i,
    )
  })

  it('rejects deleting an account flagged isSystem', async () => {
    const payload = fakePayload()
    await expect(assertAccountDeletable(payload, account({ isSystem: true }))).rejects.toThrow(
      /system account/i,
    )
  })

  it('allows deleting an unused, non-system account', async () => {
    const payload = fakePayload()
    await expect(assertAccountDeletable(payload, account())).resolves.toBeUndefined()
  })
})

describe('assertAccountUpdateAllowed', () => {
  const update = (payload: any, data: Record<string, unknown>, original: Record<string, unknown>) =>
    assertAccountUpdateAllowed(payload, {
      id: original.id as number,
      data,
      originalDoc: original,
    })

  it('allows descriptive edits even with activity', async () => {
    const payload = fakePayload({ 'journal-entries': 5 })
    await expect(
      update(payload, { name: 'Cash in hand', description: 'Main till' }, account()),
    ).resolves.toBeUndefined()
  })

  it('rejects a code change once the account has activity', async () => {
    const payload = fakePayload({ 'journal-entries': 1 })
    await expect(update(payload, { code: '1009' }, account())).rejects.toThrow(
      /already has accounting activity.*code/i,
    )
  })

  it('rejects a type change once the account has activity', async () => {
    const payload = fakePayload({ 'opening-balances': 1 })
    await expect(update(payload, { type: 'liability' }, account())).rejects.toThrow(
      /accounting activity.*type/i,
    )
  })

  it('rejects a classification (group) change once the account has activity', async () => {
    const payload = fakePayload({ documents: 1 })
    await expect(update(payload, { group: 7 }, account({ group: 3 }))).rejects.toThrow(
      /accounting activity.*group/i,
    )
  })

  it('allows re-coding an account that has no activity', async () => {
    const payload = fakePayload()
    await expect(update(payload, { code: '1009' }, account())).resolves.toBeUndefined()
  })

  it('ignores an unchanged protected field', async () => {
    const payload = fakePayload({ 'journal-entries': 9 })
    await expect(
      update(payload, { code: '1001', group: { id: 3 } }, account({ group: 3 })),
    ).resolves.toBeUndefined()
  })

  it('blocks re-coding a system account even without activity', async () => {
    const payload = fakePayload()
    await expect(
      update(payload, { code: '9999' }, account({ isSystem: true })),
    ).rejects.toThrow(/system account.*code/i)
  })

  it('blocks deactivating a system account', async () => {
    const payload = fakePayload()
    await expect(
      update(payload, { status: 'inactive' }, account({ isSystem: true, status: 'active' })),
    ).rejects.toThrow(/cannot be deactivated/i)
  })

  it('blocks deactivating an account wired as a default mapping', async () => {
    const payload = fakePayload({}, { bankAccount: 10 })
    await expect(
      update(payload, { status: 'inactive' }, account({ status: 'active' })),
    ).rejects.toThrow(/cannot be deactivated/i)
  })

  it('allows renaming a system account', async () => {
    const payload = fakePayload({}, { bankAccount: 10 })
    await expect(
      update(payload, { name: 'Main Bank' }, account({ isSystem: true })),
    ).resolves.toBeUndefined()
  })
})
