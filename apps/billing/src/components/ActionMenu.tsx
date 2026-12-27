import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MoreVertical } from 'lucide-react'
import { useT } from '../lib/i18n'

export interface ActionMenuItem {
  label: string
  icon?: ReactNode
  onClick: () => void
  /** Renders the item in red (destructive action). */
  danger?: boolean
}

/**
 * Row-actions dropdown (⋯ button) — the same pattern used on the Vouchers
 * page: opens on click, closes on outside click or after an action runs.
 *
 * The menu renders in a portal with fixed positioning, so it is never clipped
 * by a table wrapper that has `overflow-x-auto`.
 */
export default function ActionMenu({ items }: { items: ActionMenuItem[] }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const el = btnRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const menuHeight = items.length * 32 + 8
      const openUp = window.innerHeight - r.bottom < menuHeight && r.top > menuHeight
      const width = 176
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
      setPos({ top: openUp ? r.top - menuHeight - 4 : r.bottom + 4, left })
    }
    update()
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [open, items.length])

  return (
    <div className="relative inline-block">
      <button
        ref={btnRef}
        onClick={() => setOpen((o) => !o)}
        className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
        aria-label={t('common.actions', 'Actions')}
        aria-expanded={open}
      >
        <MoreVertical size={14} />
      </button>
      {open && pos && createPortal(
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
            style={{ top: pos.top, left: pos.left }}
          >
            {items.map((it) => (
              <button
                key={it.label}
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-50 ${
                  it.danger ? 'text-red-600 hover:bg-red-50' : 'text-slate-700'
                }`}
              >
                {it.icon}
                {it.label}
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}
    </div>
  )
}
