import { useCallback, useEffect, useMemo, useState } from 'react'
import { list } from '../../../../lib/api'
import { useSyncState } from '../../../../lib/offline'
import { useTenantQuery } from '../../../../lib/tenant'
import { accountCountsByGroup, buildAccountTree, flattenTree, type AccountNode } from './directory'
import type { CoaAccount, CoaGroup } from './types'

export interface AccountDirectoryState {
  accounts: CoaAccount[]
  groups: CoaGroup[]
  tree: AccountNode[]
  flat: AccountNode[]
  accountsByGroup: Map<string, number>
  loading: boolean
  error: string | null
  reload: () => void
}

/**
 * Load the accounts + headings for the active scope in one pass and derive
 * the tree/index builders used by the Accounts tab.
 *
 * Refreshes on tenant switch and whenever the offline engine reports a new
 * cache version (the same signal the legacy Accounts page uses).
 */
export function useAccountDirectory(): AccountDirectoryState {
  const tenantQuery = useTenantQuery()
  const { cacheVersion } = useSyncState()
  const [accounts, setAccounts] = useState<CoaAccount[]>([])
  const [groups, setGroups] = useState<CoaGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const reload = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const scope = tenantQuery.tenant ? { tenant: tenantQuery.tenant } : {}
    Promise.all([
      list<CoaAccount>('gl-accounts', { depth: 1, limit: 2000, sort: 'code', ...scope }),
      list<CoaGroup>('account-groups', { depth: 1, limit: 1000, sort: 'name', ...scope }),
    ])
      .then(([accountRes, groupRes]) => {
        if (cancelled) return
        setAccounts(accountRes.docs)
        setGroups(groupRes.docs)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Could not load the account directory.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tenantQuery.tenant, cacheVersion, tick])

  const tree = useMemo(() => buildAccountTree(accounts), [accounts])
  const flat = useMemo(() => flattenTree(tree), [tree])
  const accountsByGroup = useMemo(() => accountCountsByGroup(accounts), [accounts])

  return { accounts, groups, tree, flat, accountsByGroup, loading, error, reload }
}
