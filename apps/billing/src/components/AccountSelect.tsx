import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import type { Account } from '../lib/types'
import { useT } from '../lib/i18n'
import Popover from './Popover'

interface AccountSelectProps {
  accounts: Account[]
  value: string | number
  onChange: (id: string) => void
  placeholder?: string
  disabled?: boolean // ponytail: lock the picker when item pins an account
  /** Restrict choices to these account types (COA unified UI). */
  types?: string[]
  /** Hide heading rows that cannot be posted to. */
  postingOnly?: boolean
}

/**
 * Custom searchable account dropdown.
 * Shows code · name in the trigger, type-ahead search in the panel.
 */
export default function AccountSelect({
  accounts,
  value,
  onChange,
  placeholder,
  disabled,
  types,
  postingOnly = false,
}: AccountSelectProps) {
  const t = useT()
  const resolvedPlaceholder = placeholder || t('accountSelect.selectAccount')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const selected = accounts.find((a) => String(a.id) === String(value))

  // Focus search on open
  useEffect(() => {
    if (open) {
      setQuery('')
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  const selectable = accounts.filter((a) => {
    if (types && types.length > 0 && !types.includes(String(a.type))) return false
    if (
      postingOnly &&
      (a as Account & { postingAllowed?: boolean | null }).postingAllowed === false
    )
      return false
    return true
  })

  const filtered = selectable.filter((a) => {
    if (!query) return true
    const q = query.toLowerCase()
    const code = a.code ? String(a.code).toLowerCase() : ''
    return a.name.toLowerCase().includes(q) || code.includes(q)
  })

  // Start at the first match when the popup opens or the query changes.
  useEffect(() => {
    setHighlight(0)
  }, [open, query])

  // Keep the highlighted row visible inside the scrollable list.
  useEffect(() => {
    if (!open) return
    const el = listRef.current?.children[highlight] as HTMLElement | undefined
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [highlight, open])

  const TYPE_COLORS: Record<string, string> = {
    asset: 'bg-blue-50 text-blue-600',
    liability: 'bg-amber-50 text-amber-600',
    equity: 'bg-purple-50 text-purple-600',
    income: 'bg-emerald-50 text-emerald-600',
    expense: 'bg-red-50 text-red-600',
  }

  return (
    <div ref={wrapRef} className="relative">
      {/* Trigger */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen(!open)
        }}
        className={`flex h-[36px] min-w-[160px] w-full items-center gap-2 rounded border px-3 text-left text-sm transition-colors ${
          open
            ? 'border-crimson-400 ring-1 ring-crimson-200'
            : 'border-slate-300 hover:border-slate-400'
        } ${selected ? 'text-slate-800' : 'text-slate-400'} ${disabled ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
      >
        {selected ? (
          <>
            {selected.code && (
              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-500">
                {selected.code}
              </span>
            )}
            <span className="flex-1 truncate">{selected.name}</span>
          </>
        ) : (
          <span className="flex-1">{resolvedPlaceholder}</span>
        )}
        <ChevronDown
          size={14}
          className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown panel */}
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={wrapRef}
        minWidth={300}
        className="overflow-hidden"
      >
        {/* Search */}
        <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
          <Search size={14} className="shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setHighlight((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setHighlight((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                const pick = filtered[highlight] ?? filtered[0]
                if (pick) {
                  e.preventDefault()
                  onChange(String(pick.id))
                  setOpen(false)
                }
              } else if (e.key === 'Escape') {
                setOpen(false)
              }
            }}
            placeholder={t('accountSelect.searchAccounts')}
            className="flex-1 bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Clear option */}
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('')
              setOpen(false)
            }}
            className="flex w-full items-center px-3 py-2 text-left text-sm text-slate-400 hover:bg-slate-50"
          >
            {t('accountSelect.clearSelection')}
          </button>
        )}

        {/* Options */}
        <div ref={listRef} className="max-h-56 overflow-y-auto overscroll-y-contain">
          {filtered.length === 0 ? (
            <p className="px-3 py-3 text-center text-xs text-slate-400">
              {t('accountSelect.noAccountsMatch')}
            </p>
          ) : (
            filtered.map((a, i) => (
              <button
                key={a.id}
                type="button"
                disabled={disabled}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => {
                  if (!disabled) {
                    onChange(String(a.id))
                    setOpen(false)
                  }
                }}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
                  String(a.id) === String(value)
                    ? 'bg-crimson-50 text-crimson-700'
                    : i === highlight
                      ? 'bg-slate-100 text-slate-700'
                      : 'text-slate-700 hover:bg-slate-50'
                } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                {a.code && (
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-500">
                    {a.code}
                  </span>
                )}
                <span className="flex-1 truncate">{a.name}</span>
                {a.type && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize ${TYPE_COLORS[a.type] || 'bg-slate-50 text-slate-500'}`}
                  >
                    {a.type}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </Popover>
    </div>
  )
}
