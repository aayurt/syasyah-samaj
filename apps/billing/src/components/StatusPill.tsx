/* Small status pill shared by the donation & membership screens. Keeps the
 * status→colour mapping consistent across registers, details and receipts. */

const TONES: Record<string, string> = {
  posted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  lifetime: 'bg-violet-50 text-violet-700 border-violet-200',
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  submitted: 'bg-sky-50 text-sky-700 border-sky-200',
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  expiring: 'bg-amber-50 text-amber-700 border-amber-200',
  reversed: 'bg-amber-50 text-amber-700 border-amber-200',
  void: 'bg-rose-50 text-rose-700 border-rose-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  expired: 'bg-rose-50 text-rose-700 border-rose-200',
  blocked: 'bg-rose-50 text-rose-700 border-rose-200',
  inactive: 'bg-slate-100 text-slate-500 border-slate-200',
  suspended: 'bg-amber-50 text-amber-700 border-amber-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
  unpaid: 'bg-amber-50 text-amber-700 border-amber-200',
  overdue: 'bg-rose-50 text-rose-700 border-rose-200',
  closed: 'bg-slate-100 text-slate-500 border-slate-200',
}

export default function StatusPill({
  status,
  label,
  className = '',
}: {
  status: string
  label?: string
  className?: string
}) {
  const tone = TONES[status] ?? 'bg-slate-100 text-slate-600 border-slate-200'
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${tone} ${className}`}
    >
      {label ?? status.replace(/-/g, ' ')}
    </span>
  )
}
