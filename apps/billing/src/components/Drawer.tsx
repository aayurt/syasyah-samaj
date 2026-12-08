import { X } from 'lucide-react'
import { type ReactNode } from 'react'
import { useT } from '../lib/i18n'

interface DrawerProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  children: ReactNode
  className?: string
  /**
   * Panel width from the `sm` breakpoint up. The billing app sets a 14px root
   * font-size, so the default `sm:w-96` panel is only 336px wide. Forms that
   * use a 2-column grid should pass `wide`; denser forms/tables can use `xl`.
   */
  width?: 'default' | 'wide' | 'xl'
}

const widthStyles: Record<NonNullable<DrawerProps['width']>, string> = {
  default: 'sm:w-96',
  wide: 'sm:w-[30rem]',
  xl: 'sm:w-[36rem]',
}

export default function Drawer({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  className,
  width = 'default',
}: DrawerProps) {
  const t = useT()
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end sm:items-center sm:justify-center">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />

      {/* Drawer panel — slides in from right */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`
          fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-[92vw] flex-col
          border-l border-slate-200 bg-white shadow-2xl
          ${widthStyles[width]}
          ${className ?? ''}
        `}
      >
        {/* Header */}
        {(title || subtitle) && (
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-8 sm:py-5">
            <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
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
              aria-label={t('common.close', 'Close')}
              className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-8">
          {children}
        </div>

        {/* Footer placeholder (empty by default) */}
        <div className="border-t border-slate-100 px-5 py-4 sm:px-8 sm:py-6" />
      </div>
    </div>
  )
}
