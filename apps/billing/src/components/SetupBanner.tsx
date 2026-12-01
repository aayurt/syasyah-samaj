import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AlertTriangle, X } from 'lucide-react'
import { useT } from '../lib/i18n'
import { useTenant } from '../lib/tenant'
import { SETUP_STEPS, useSetupStatus } from '../lib/setup'

/** sessionStorage value = the tenant id it was dismissed for, so switching
 *  company re-shows the banner with the new company's own setup state. */
const DISMISS_KEY = 'setup-banner-dismissed'

/**
 * Sticky, non-blocking setup notice rendered under the header on every page
 * except /setup and /payroll. This replaces the old "Setup incomplete" modal:
 * users see what is left and can jump to the wizard, but nothing interrupts
 * navigation. Posting is still hard-gated in the voucher forms.
 */
export default function SetupBanner() {
  const t = useT()
  const setup = useSetupStatus()
  const { tenantId } = useTenant()
  const location = useLocation()
  const [dismissedFor, setDismissedFor] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY)
    } catch {
      return null
    }
  })

  const missing = SETUP_STEPS.filter((s) => setup[s.key] === false)
  if (
    location.pathname === '/setup' ||
    location.pathname.startsWith('/payroll') ||
    setup.loading ||
    setup.complete ||
    setup.inUse ||
    missing.length === 0 ||
    dismissedFor === String(tenantId ?? '')
  ) {
    return null
  }

  const dismiss = () => {
    const key = String(tenantId ?? '')
    try {
      sessionStorage.setItem(DISMISS_KEY, key)
    } catch {
      /* private mode — dismiss for this render tree only */
    }
    setDismissedFor(key)
  }

  return (
    <div
      role="status"
      className="print:hidden border-b border-amber-200 bg-amber-50 px-3 py-2 md:px-6"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-amber-900">
        <AlertTriangle size={15} className="shrink-0 text-amber-600" />
        <span className="font-semibold">
          {t('setupBanner.title', 'Setup incomplete')}
        </span>
        <span className="rounded-full bg-amber-200/70 px-2 py-0.5 text-[11px] font-semibold">
          {t('setupBanner.stepsLeft', '{n} step(s) left').replace(
            '{n}',
            String(missing.length),
          )}
        </span>
        <span className="hidden text-amber-700 md:inline">
          {t(
            'setupBanner.postingDisabled',
            'Posting stays disabled until this is done — you can still save drafts.',
          )}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {missing.map((s) => (
            <Link
              key={s.key}
              to={s.to}
              className="rounded border border-amber-300 bg-white/70 px-2 py-0.5 font-medium text-amber-900 hover:bg-white"
            >
              {s.label}
            </Link>
          ))}
          <Link
            to="/setup"
            className="rounded bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700"
          >
            {t('setupBanner.finish', 'Finish setup')}
          </Link>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('setupBanner.later', 'Later')}
            title={t('setupBanner.later', 'Later')}
            className="rounded p-1 text-amber-700 hover:bg-amber-100 hover:text-amber-900"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
