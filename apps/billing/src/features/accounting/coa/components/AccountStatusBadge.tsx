import { useT } from '../../../../lib/i18n'
import type { CoaAccountStatus } from '../lib/types'

const STYLES: Record<string, string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  inactive: 'border-slate-200 bg-slate-100 text-slate-600',
  blocked: 'border-red-200 bg-red-50 text-red-700',
  archived: 'border-amber-200 bg-amber-50 text-amber-700',
}

const STATUS_KEYS: Record<string, string> = {
  active: 'coa.statusActive',
  inactive: 'coa.statusInactive',
  blocked: 'coa.statusBlocked',
  archived: 'coa.statusArchived',
}

interface Props {
  status?: CoaAccountStatus | null
  active?: boolean | null
  className?: string
}

/** Effective lifecycle label: explicit status wins, legacy `active` fallback. */
export function effectiveStatus(
  status?: CoaAccountStatus | null,
  active?: boolean | null,
): CoaAccountStatus {
  if (status) return status
  if (active === false) return 'inactive'
  return 'active'
}

const labelFor = (status: CoaAccountStatus): string =>
  status.charAt(0).toUpperCase() + status.slice(1)

export default function AccountStatusBadge({ status, active, className = '' }: Props) {
  const t = useT()
  const effective = effectiveStatus(status, active)
  const label = t(STATUS_KEYS[effective] ?? 'coa.statusActive', labelFor(effective))
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${STYLES[effective]} ${className}`}
    >
      {label}
    </span>
  )
}
