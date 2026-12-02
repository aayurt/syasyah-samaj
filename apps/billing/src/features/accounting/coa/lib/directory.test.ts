import { describe, expect, it } from 'vitest'
import {
  accountCountsByGroup,
  buildAccountTree,
  descendantIds,
  flattenTree,
  groupPath,
  refId,
  sortedGroups,
} from './directory'
import type { CoaAccount, CoaGroup } from './types'

const account = (id: number, code: string, parent?: number | null): CoaAccount => ({
  id,
  code,
  name: `Account ${code}`,
  type: 'asset',
  parent: parent ?? null,
})

const groups: CoaGroup[] = [
  { id: 1, name: 'Assets', type: 'asset', parent: null },
  { id: 2, name: 'Current Assets', type: 'asset', parent: 1 },
  { id: 3, name: 'Fixed Assets', type: 'asset', parent: 1 },
]

describe('directory builders', () => {
  it('normalises relationship ids', () => {
    expect(refId(5)).toBe('5')
    expect(refId('5')).toBe('5')
    expect(refId({ id: 5 } as any)).toBe('5')
    expect(refId(null)).toBeNull()
  })

  it('builds a sorted root/child tree with depths', () => {
    const tree = buildAccountTree([
      account(1, '1000'),
      account(3, '1100', 1),
      account(2, '1050'),
      account(4, '1110', 3),
    ])
    expect(tree.map((n) => n.account.code)).toEqual(['1000', '1050'])
    expect(tree[0].children.map((n) => n.account.code)).toEqual(['1100'])
    expect(tree[0].children[0].depth).toBe(1)
    expect(tree[0].children[0].children[0].depth).toBe(2)
  })

  it('treats orphans and self-parented rows as roots', () => {
    const tree = buildAccountTree([account(1, '1000', 99), { ...account(2, '1001'), parent: 2 }])
    expect(tree).toHaveLength(2)
  })

  it('flattens depth-first in tree order', () => {
    const tree = buildAccountTree([account(1, '1000'), account(2, '1100', 1), account(3, '1050')])
    expect(flattenTree(tree).map((n) => n.account.code)).toEqual(['1000', '1100', '1050'])
  })

  it('collects descendants without looping on cycles', () => {
    const ids = descendantIds(
      [{ ...account(1, '1'), parent: 2 }, { ...account(2, '2'), parent: 1 }, account(3, '3', 1)],
      1,
    )
    expect([...ids].sort()).toEqual(['2', '3'])
  })

  it('resolves group paths and sorts groups', () => {
    expect(groupPath(2, groups)).toBe('Assets › Current Assets')
    const sorted = sortedGroups(groups)
    expect(sorted[0].path).toBe('Assets')
    expect(sorted[1].path).toBe('Assets › Current Assets')
    expect(sorted[1].depth).toBe(1)
  })

  it('counts direct accounts per group', () => {
    const counts = accountCountsByGroup([
      { ...account(1, '1000'), group: 2 },
      { ...account(2, '1001'), group: 2 },
      { ...account(3, '1002'), group: { id: 3, name: 'Fixed', type: 'asset' } },
    ])
    expect(counts.get('2')).toBe(2)
    expect(counts.get('3')).toBe(1)
  })
})

describe('filterTree', () => {
  it('keeps ancestors of matching descendants', async () => {
    const { filterTree } = await import('./directory')
    const tree = buildAccountTree([account(1, '1000'), account(2, '1100', 1)])
    const filtered = filterTree(tree, (row) => row.code === '1100')
    expect(filtered).toHaveLength(1)
    expect(filtered[0].account.code).toBe('1000')
    expect(filtered[0].children).toHaveLength(1)
  })

  it('drops non-matching branches', async () => {
    const { filterTree } = await import('./directory')
    const tree = buildAccountTree([account(1, '1000'), account(2, '1100', 1), account(3, '1200')])
    const filtered = filterTree(tree, (row) => row.code === '1200')
    expect(filtered.map((node) => node.account.code)).toEqual(['1200'])
  })
})
