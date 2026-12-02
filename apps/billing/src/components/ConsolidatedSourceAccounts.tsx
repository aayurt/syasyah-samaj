import { fmt } from '../lib/api'
import type { ConsolidatedSourceAccount } from '../lib/types'

interface Props {
  sources: ConsolidatedSourceAccount[]
  onAccountClick?: (id: string, name: string, tenantId?: string) => void
}

export default function ConsolidatedSourceAccounts({ sources, onAccountClick }: Props) {
  if (!sources || sources.length === 0) return null
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-slate-100 text-left text-[10px] uppercase tracking-wide text-slate-400">
          <th className="px-3 py-1.5">Source account</th>
          <th className="px-3 py-1.5 text-right">Opening Dr</th>
          <th className="px-3 py-1.5 text-right">Opening Cr</th>
          <th className="px-3 py-1.5 text-right">Period Dr</th>
          <th className="px-3 py-1.5 text-right">Period Cr</th>
          <th className="px-3 py-1.5 text-right">Closing Dr</th>
          <th className="px-3 py-1.5 text-right">Closing Cr</th>
        </tr>
      </thead>
      <tbody>
        {sources.map((s) => (
          <tr key={s.id} className="border-b border-slate-50 last:border-0">
            <td className="px-3 py-1.5 text-slate-600">
              {s.code ? `${s.code} · ` : ''}
              {onAccountClick ? (
                <button
                  onClick={() => {
                    const tenantId = s.tenant == null
                      ? undefined
                      : String(typeof s.tenant === 'object' ? s.tenant.id : s.tenant)
                    onAccountClick(
                      String(s.id),
                      `${s.code ? `${s.code} · ` : ''}${s.name ?? s.id}`,
                      tenantId,
                    )
                  }}
                  className="text-left text-slate-600 hover:text-blue-700 hover:underline"
                >
                  {s.name ?? s.id}
                </button>
              ) : (
                <span>{s.name ?? s.id}</span>
              )}
              {s.tenant != null && (
                <span className="ml-1 text-[10px] text-slate-400">
                  (tenant {typeof s.tenant === 'object' ? s.tenant.id : s.tenant})
                </span>
              )}
            </td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.openingDebit)}</td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.openingCredit)}</td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.periodDebit)}</td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.periodCredit)}</td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.closingDebit)}</td>
            <td className="px-3 py-1.5 text-right font-mono text-slate-600">{fmt(s.closingCredit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}