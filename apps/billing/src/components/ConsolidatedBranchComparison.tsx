import { fmt } from '../lib/api'
import type { ConsolidatedTenantTotal } from '../lib/types'

interface Props {
  rows: ConsolidatedTenantTotal[]
}

export default function ConsolidatedBranchComparison({ rows }: Props) {
  if (!rows || rows.length === 0) {
    return <p className="mt-4 text-sm text-slate-400">No branch data available.</p>
  }
  const totals = rows.reduce(
    (acc, r) => ({
      openingDebit: acc.openingDebit + (r.openingDebit || 0),
      openingCredit: acc.openingCredit + (r.openingCredit || 0),
      periodDebit: acc.periodDebit + (r.periodDebit || 0),
      periodCredit: acc.periodCredit + (r.periodCredit || 0),
      closingDebit: acc.closingDebit + (r.closingDebit || 0),
      closingCredit: acc.closingCredit + (r.closingCredit || 0),
    }),
    { openingDebit: 0, openingCredit: 0, periodDebit: 0, periodCredit: 0, closingDebit: 0, closingCredit: 0 },
  )
  return (
    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Branch (tenant)</th>
            <th className="px-3 py-2 text-right">Opening Dr</th>
            <th className="px-3 py-2 text-right">Opening Cr</th>
            <th className="px-3 py-2 text-right">Period Dr</th>
            <th className="px-3 py-2 text-right">Period Cr</th>
            <th className="px-3 py-2 text-right">Closing Dr</th>
            <th className="px-3 py-2 text-right">Closing Cr</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-2 font-medium text-slate-800">Tenant {r.tenant}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.openingDebit)}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.openingCredit)}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.periodDebit)}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.periodCredit)}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.closingDebit)}</td>
              <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(r.closingCredit)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 bg-slate-100">
            <td className="px-3 py-2 font-bold text-slate-900">Consolidated total</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.openingDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.openingCredit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.periodDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.periodCredit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.closingDebit)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{fmt(totals.closingCredit)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}