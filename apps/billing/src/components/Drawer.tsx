import { X } from 'lucide-react'
import { type ReactNode } from 'react'

interface DrawerProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  children: ReactNode
  className?: string
}

export default function Drawer({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  className,
}: DrawerProps) {
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end sm:items-center sm:justify-center">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />

      {/* Drawer panel — slides in from right */}
      <div
        className={`
          fixed inset-y-0 right-0 z-50 w-full sm:w-96 max-w-[92vw] h-full
          border-l border-slate-200 bg-white shadow-2xl
          transform transition-transform duration-300 ease-in-out
          sm:flex sm:flex-col
          ${className ?? ''}
        `}
      >
        {/* Header */}
        {(title || subtitle) && (
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 sm:px-8 sm:py-5">
            <div className="flex items-center gap-2.5">
              {title && (
                <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              )}
              {subtitle && (
                <p className="text-xs text-slate-500">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-8">
          {children}
        </div>

        {/* Footer placeholder (empty by default) */}
        <div className="border-t border-slate-100 px-6 py-4 sm:px-8 sm:py-6" />
      </div>
    </div>
  )
}
