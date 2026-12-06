import { describe, it, expect } from 'vitest'
import { isServerSynchronousPath, partitionStrandedDataOps } from './syncEngine'

describe('isServerSynchronousPath', () => {
  it('flags every data-ops action', () => {
    expect(isServerSynchronousPath('/data-ops/seed-demo')).toBe(true)
    expect(isServerSynchronousPath('/data-ops/reset')).toBe(true)
    expect(isServerSynchronousPath('/data-ops/cleanup')).toBe(true)
    expect(isServerSynchronousPath('/data-ops/seed-demo?tenant=1')).toBe(true)
    expect(isServerSynchronousPath('data-ops')).toBe(true)
  })

  it('leaves ordinary collection paths alone', () => {
    expect(isServerSynchronousPath('/gl-accounts')).toBe(false)
    expect(isServerSynchronousPath('/account-groups/seed-defaults')).toBe(false)
    expect(isServerSynchronousPath('/gl-accounts/meta')).toBe(false)
    expect(isServerSynchronousPath('/data-opsx/seed-demo')).toBe(false)
  })
})

describe('partitionStrandedDataOps', () => {
  it('drops legacy queued data-ops rows and keeps real work in order', () => {
    const entries = [
      { seq: 1, collection: 'data-ops' },
      { seq: 2, collection: 'gl-accounts' },
      { seq: 3, collection: 'data-ops' },
      { seq: 4, collection: 'journal-entries' },
    ]
    const { stale, pending } = partitionStrandedDataOps(entries)
    expect(stale.map((e) => e.seq)).toEqual([1, 3])
    expect(pending.map((e) => e.seq)).toEqual([2, 4])
  })

  it('returns the original batch untouched when nothing is stranded', () => {
    const entries = [{ seq: 1, collection: 'parties' }]
    const { stale, pending } = partitionStrandedDataOps(entries)
    expect(stale).toEqual([])
    expect(pending).toBe(entries)
  })
})
