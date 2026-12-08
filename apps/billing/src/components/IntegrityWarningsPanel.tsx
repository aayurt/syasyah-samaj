import { AlertTriangle } from 'lucide-react'
import { useT } from '../lib/i18n'

interface Props {
  warnings: string[]
  reconciled: boolean
}

export default function IntegrityWarningsPanel({ warnings, reconciled }: Props) {
  const t = useT()
  if (!warnings || warnings.length === 0) {
    return reconciled ? (
      <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
        {t('integrity.reconciled', '✓ Reconciled — no integrity warnings.')}
      </div>
    ) : null
  }
  return (
    <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="flex items-center gap-2 font-semibold">
        <AlertTriangle size={16} />
        {t('integrity.title', 'Integrity warnings')} ({warnings.length})
      </div>
      <ul className="mt-2 list-disc pl-6 space-y-1">
        {warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-amber-800">
        {t(
          'integrity.hint',
          t('integrity.warningsNote', 'These warnings indicate unresolved opening balances or missing linked journal entries. Review before relying on totals.'),
        )}
      </p>
    </div>
  )
}