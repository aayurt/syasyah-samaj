import type { CoaAccount, CoaGroup } from './types'

export interface AccountNode {
  account: CoaAccount
  children: AccountNode[]
  depth: number
}

/** Normalise an id-like field (number, string, or populated relation). */
export function refId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'object' && 'id' in (value as Record<string, unknown>)) {
    return refId((value as Record<string, unknown>).id)
  }
  return String(value)
}

const codeSort = (a: CoaAccount, b: CoaAccount): number => {
  const codeA = String(a.code ?? '')
  const codeB = String(b.code ?? '')
  const numA = Number(codeA.replace(/[^0-9.-]/g, ''))
  const numB = Number(codeB.replace(/[^0-9.-]/g, ''))
  if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) return numA - numB
  if (codeA !== codeB) return codeA.localeCompare(codeB)
  return a.name.localeCompare(b.name)
}

/** Root→children tree. Orphans and self-parented rows become roots. */
export function buildAccountTree(accounts: CoaAccount[]): AccountNode[] {
  const byId = new Map<string, AccountNode>()
  for (const account of accounts) {
    byId.set(String(account.id), { account, children: [], depth: 0 })
  }
  const roots: AccountNode[] = []
  for (const node of byId.values()) {
    const parentId = refId(node.account.parent)
    const parent = parentId ? byId.get(parentId) : undefined
    if (!parent || parent === node) {
      roots.push(node)
      continue
    }
    parent.children.push(node)
  }
  const setDepth = (nodes: AccountNode[], depth: number) => {
    for (const node of nodes) {
      node.depth = depth
      setDepth(node.children, depth + 1)
    }
  }
  setDepth(roots, 0)
  for (const node of byId.values()) node.children.sort((a, b) => codeSort(a.account, b.account))
  return roots.sort((a, b) => codeSort(a.account, b.account))
}

/** Depth-first flatten of a tree (drives the table's tree rows). */
export function flattenTree(nodes: AccountNode[]): AccountNode[] {
  const out: AccountNode[] = []
  const walk = (list: AccountNode[]) => {
    for (const node of list) {
      out.push(node)
      if (node.children.length > 0) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

/** All descendant account ids of `rootId`, cycle-safe. */
export function descendantIds(accounts: CoaAccount[], rootId: number | string): Set<string> {
  const childrenByParent = new Map<string, string[]>()
  for (const account of accounts) {
    const parentId = refId(account.parent)
    if (!parentId) continue
    const list = childrenByParent.get(parentId) ?? []
    list.push(String(account.id))
    childrenByParent.set(parentId, list)
  }
  const out = new Set<string>()
  const stack = [String(rootId)]
  while (stack.length > 0) {
    const current = stack.pop()!
    for (const childId of childrenByParent.get(current) ?? []) {
      if (out.has(childId) || childId === String(rootId)) continue
      out.add(childId)
      stack.push(childId)
    }
  }
  return out
}

/** Human-readable "Current Assets › Bank Accounts" path for a heading id. */
export function groupPath(groupId: number | string | null | undefined, groups: CoaGroup[]): string {
  const id = refId(groupId)
  if (!id) return ''
  const byId = new Map<string, CoaGroup>()
  for (const group of groups) byId.set(String(group.id), group)
  const parts: string[] = []
  const seen = new Set<string>()
  let cursor = byId.get(id)
  while (cursor && !seen.has(String(cursor.id))) {
    seen.add(String(cursor.id))
    parts.unshift(cursor.name)
    cursor = byId.get(refId(cursor.parent) ?? '')
  }
  return parts.join(' › ')
}

/** Sorted group list for pickers, annotated with depth for indentation. */
export function sortedGroups(
  groups: CoaGroup[],
): { group: CoaGroup; depth: number; path: string }[] {
  const byId = new Map<string, CoaGroup>()
  for (const group of groups) byId.set(String(group.id), group)
  const depthOf = (group: CoaGroup): number => {
    let depth = 0
    let cursor = byId.get(refId(group.parent) ?? '')
    const seen = new Set<string>([String(group.id)])
    while (cursor && !seen.has(String(cursor.id))) {
      seen.add(String(cursor.id))
      depth++
      cursor = byId.get(refId(cursor.parent) ?? '')
    }
    return depth
  }
  return groups
    .map((group) => ({ group, depth: depthOf(group), path: groupPath(group.id, groups) }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

/** Count accounts per heading (direct membership only). */
export function accountCountsByGroup(accounts: CoaAccount[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const account of accounts) {
    const id = refId(account.group)
    if (!id) continue
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/**
 * Filter a tree, keeping any ancestor of a matching node so the hierarchy
 * stays navigable while searching. Matches on the account itself only.
 */
export function filterTree(
  nodes: AccountNode[],
  predicate: (account: CoaAccount) => boolean,
): AccountNode[] {
  return nodes.reduce<AccountNode[]>((out, node) => {
    const children = filterTree(node.children, predicate)
    if (predicate(node.account) || children.length > 0) {
      out.push({ ...node, children })
    }
    return out
  }, [])
}
