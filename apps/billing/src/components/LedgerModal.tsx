import { useEffect, useState } from 'react'
import { api, fmt } from '../lib/api'
import { useCalendar } from '../lib/calendar'
import { useT } from '../lib/i18n'
import { useTenant, useTenantQuery } from '../lib/tenant'
import type { Account, Document, LedgerRow } from '../lib/types'
import VoucherViewModal from './VoucherViewModal'

type Props = {
  accountId: string
  accountName: string
  /** Source account's own tenant. Required when the account belongs to a
   * branch while the report is in consolidated (parent) scope. */
  tenantId?: string | number | null
  fiscalYear?: string | number | null
  from?: string
  to?: string
  onClose: () => void
}

export default function LedgerModal({
  accountId,
  accountName,
  tenantId,
  fiscalYear,
  from,
  to,
  onClose,
}: Props) {
  const t = useT()
  const tenantQuery = useTenantQuery()
  // Depend on the query's primitives, not the object identity: a caller that
  // re-creates the object each render must not re-trigger the ledger fetch.
  const fallbackTenant = tenantQuery.tenant
  const { formatDate } = useCalendar()
  const [ledger, setLedger] = useState<LedgerRow[] | null>(null)
  const [voucher, setVoucher] = useState<Document | null>(null)
  const [error, setError] = useState('')

  const openVoucher = async (docId: number | string | null | undefined) => {
    if (!docId) return
    try {
      const d = await api<Document>(`/documents/${docId}`, {
        query: tenantId ? { tenant: tenantId } : { ...tenantQuery },
      })
      setVoucher(d)
    } catch {
      setError(t('ledger.couldNotLoadSource'))
    }
  }

  useEffect(() => {
    let cancelled = false
    setLedger(null)
    setError('')
    ;(async () => {
      try {
        const query: Record<string, string | number | undefined> = { account: accountId }
        // The report's own scope wins over the shell's active tenant: a branch
        // source account must be queried against that branch, and the report
        // period must be carried through so the ledger matches the drill-down.
        if (tenantId != null && tenantId !== '') query.tenant = tenantId
        else if (fallbackTenant != null && fallbackTenant !== '') query.tenant = fallbackTenant
        if (fiscalYear != null && fiscalYear !== '') query.fiscalYear = fiscalYear
        if (from) query.from = from
        if (to) query.to = to
        const res = await api<{ docs: LedgerRow[]; closingBalance: number }>(
          '/journal-entries/ledger',
          { query },
        )
        if (!cancelled) setLedger(res.docs)
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('ledger.failedToLoad'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [accountId, tenantId, fiscalYear, from, to, fallbackTenant])

  return (
    <div className="mt-6 rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="text-sm font-medium text-slate-700">
          {t('ledger.title')} — {accountName}
        </div>
        <button
          onClick={onClose}
          className="text-xs text-slate-400 hover:text-slate-700"
        >
          {t('ledger.close')}
        </button>
      </div>
      {error ? (
        <p className="px-4 py-6 text-center text-sm text-red-600">{error}</p>
      ) : ledger === null ? (
        <p className="px-4 py-6 text-center text-sm text-slate-400">
          {t('ledger.loading')}
        </p>
      ) : ledger.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-slate-400">
          {t('ledger.noPostings')}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2">{t('ledger.number')}</th>
              <th className="px-4 py-2">{t('ledger.date')}</th>
              <th className="px-4 py-2">{t('ledger.narration')}</th>
              <th className="px-4 py-2 text-right">{t('ledger.debit')}</th>
              <th className="px-4 py-2 text-right">{t('ledger.credit')}</th>
              <th className="px-4 py-2 text-right">{t('ledger.running')}</th>
            </tr>
          </thead>
          <tbody>
            {ledger.map((l) => (
              <tr key={l.id} className="border-b border-slate-50">
                <td className="px-4 py-2 font-mono text-xs text-slate-500">
                  {l.docNumber ? (
                    <button
                      type="button"
                      onClick={() => openVoucher(l.docId)}
                      className="text-blue-600 hover:underline"
                      title={t('ledger.openSource')}
                    >
                      {l.docNumber}
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-4 py-2 text-slate-600">
                  {formatDate(l.date)}
                </td>
                <td className="px-4 py-2 text-slate-800">
                  {l.narration || '—'}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-700">
                  {l.debit ? fmt(l.debit) : ''}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-700">
                  {l.credit ? fmt(l.credit) : ''}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-800">
                  {fmt(l.runningBalance)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <VoucherViewModal voucher={voucher} onClose={() => setVoucher(null)} />
    </div>
  )
}
