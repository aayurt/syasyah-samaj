import { useState } from 'react'
import { ChevronDown, ChevronRight, Lock } from 'lucide-react'
import { useT } from '../../../../lib/i18n'
import type { AccountNode } from '../lib/directory'
import AccountStatusBadge from './AccountStatusBadge'

interface Props {
  nodes: AccountNode[]
  selectedId?: string | number | null
  onSelect?: (accountId: string) => void
  /** Hide lifecycle badges in compact pickers. */
  showStatus?: boolean
}

/**
 * Collapsible account hierarchy. Headings with children render as toggle
 * rows; leaf accounts render as selectable rows.
 */
export default function AccountTree({ nodes, selectedId, onSelect, showStatus = true }: Props) {
  const t = useT()
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(nodes.map((node) => String(node.account.id))),
  )

  const toggle = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const renderNode = (node: AccountNode): React.ReactNode => {
    const id = String(node.account.id)
    const isOpen = expanded.has(id)
    const hasChildren = node.children.length > 0
    const selected = selectedId != null && String(selectedId) === id
    return (
      <li key={id} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined}>
        <div
          className={`group flex items-center gap-1.5 rounded px-1.5 py-1 text-sm ${
            selected ? 'bg-crimson-50 text-crimson-800' : 'hover:bg-slate-50'
          }`}
          style={{ paddingLeft: node.depth * 16 + 6 }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggle(id)}
              aria-label={
                isOpen ? t('coa.collapseChildren', 'Collapse children') : t('coa.expandChildren', 'Expand children')
              }
              className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="w-[18px]" aria-hidden />
          )}
          <button
            type="button"
            onClick={() => onSelect?.(id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="w-14 shrink-0 font-mono text-xs text-slate-500">
              {node.account.code ?? '—'}
            </span>
            <span className="truncate">{node.account.name}</span>
            {node.account.postingAllowed === false && (
              <Lock
                size={12}
                className="shrink-0 text-slate-400"
                aria-label={t('coa.postingBlocked', 'Posting blocked')}
              />
            )}
          </button>
          {showStatus && (
            <AccountStatusBadge status={node.account.status} active={node.account.active} />
          )}
        </div>
        {hasChildren && isOpen && (
          <ul role="group" className="space-y-0.5">
            {node.children.map(renderNode)}
          </ul>
        )}
      </li>
    )
  }

  if (nodes.length === 0) {
    return (
      <p className="px-2 py-6 text-sm text-slate-500">
        {t('coa.noAccountsInCompany', 'No accounts in this company yet.')}
      </p>
    )
  }

  return (
    <ul role="tree" aria-label={t('coa.treeLabel', 'Chart of accounts')} className="space-y-0.5">
      {nodes.map(renderNode)}
    </ul>
  )
}
