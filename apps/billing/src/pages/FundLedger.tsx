/* ================================================================
 * Fund ledger — running balance over the immutable fund event stream.
 * Server totals are authoritative; the table recomputes a running balance
 * from the returned rows so cached and fresh payloads render identically.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Download, Lock, RefreshCw } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { useT } from '../lib/i18n'
import { useFiscalYear } from '../lib/fiscalYear'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import { normaliseFundLedger, type FundRecord, type FundLedgerRow } from '../lib/donations'
import StatusPill from '../components/StatusPill'
import { Sk } from '../components/Skeleton'

export default function FundLedger() {
  const { id } = useParams()
  const t = useT()
  const tenantQuery = useTenantQuery()
  const { years, selectedYear, selectYear } = useFiscalYear()
  const fundsState = useCachedList<FundRecord>('funds', { sort: 'code', limit: 500, ...tenantQuery })

  const [fund, setFund] = useState<FundRecord | null>(null)
  const [rows, setRows] = useState<FundLedgerRow[]>([])
  const [totals, setTotals] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [fiscalYearId, setFiscalYearId] = useState('')

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError('')
    try {
      const query: Record<string, string> = {}
      if (from) query.from = from
      if (to) query.to = to
      if (fiscalYearId) query.fiscalYear = fiscalYearId
      const res = await api<{
        fund: FundRecord
        rows: unknown[]
        totals: Record<string, number>
      }>(`/funds/${id}/ledger`, { query })
      setFund(res?.fund ?? null)
      const normalised = normaliseFundLedger(res)
      setRows(normalised.rows)
      setTotals((res?.totals ?? {}) as Record<string, number>)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('funds.ledgerLoadFailed', 'Could not load the fund ledger.'))
    } finally {
      setLoading(false)
    }
  }, [id, from, to, fiscalYearId, t])

  useEffect(() => {
    void load()
  }, [load])

  const previous = useMemo(
    () => (fundsState.docs.find((f) => String(f.id) === String(id)) ?? fund),
    [fundsState.docs, fund, id],
  )

  const closing = rows.length
    ? rows[rows.length - 1].runningBalance
    : 0

  const exportCsv = () => {
    downloadCsv(
      `fund-ledger-${previous?.code || id}.csv`,
      [
        t('common.date', 'Date'),
        t('funds.bsDate', 'BS date'),
        t('funds.eventType', 'Type'),
        t('funds.direction', 'Direction'),
        t('common.amount', 'Amount'),
        t('funds.runningBalance', 'Running balance'),
        t('common.narration', 'Narration'),
        t('funds.source', 'Source'),
      ],
      rows.map((r) => [
        r.date,
        r.dateBs ?? '',
        r.type,
        r.direction,
        r.amount,
        r.runningBalance,
        r.narration ?? '',
        r.source ?? '',
      ]),
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/funds" className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700">
            <ArrowLeft size={13} /> {t('funds.title', 'Funds')}
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-lg font-semibold text-slate-800">
            {previous?.name || t('funds.ledger', 'Fund ledger')}
            {previous?.restriction ? (
              <StatusPill
                status={previous.restriction === 'unrestricted' ? 'active' : 'pending'}
                label={previous.restriction}
              />
            ) : null}
          </h1>
          <p className="text-sm text-slate-500">
            {t('funds.ledgerSubtitle', 'Every contribution and utilisation, with a running balance.')}
            {previous?.code ? ` · ${previous.code}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {id ? (
            <Link
              to={`/funds/${id}/utilization`}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
            >
              {t('funds.utilise', 'Record utilisation')}
            </Link>
          ) : null}
          <button
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} /> {t('common.refresh', 'Refresh')}
          </button>
          <button
            onClick={exportCsv}
            disabled={rows.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> CSV
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      ) : null}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('reports.from', 'From')}</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('reports.to', 'To')}</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('reports.fiscalYear', 'Fiscal year')}</label>
          <select
            value={fiscalYearId}
            onChange={(e) => {
              setFiscalYearId(e.target.value)
              if (e.target.value) selectYear(Number(e.target.value) || null)
            }}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            <option value="">{t('reports.allYears', 'All years')}</option>
            {years.map((y) => (
              <option key={y.id} value={String(y.id)}>
                {y.label || `${y.startDate ?? ''} – ${y.endDate ?? ''}`}
              </option>
            ))}
          </select>
        </div>
        {selectedYear?.label ? (
          <span className="text-[11px] text-slate-400">{selectedYear.label}</span>
        ) : null}
        <div className="ml-auto flex gap-4 text-right text-xs">
          <div>
            <p className="text-slate-400">{t('funds.contributed', 'Contributed')}</p>
            <p className="font-medium tabular-nums text-emerald-600">{fmt(Number(totals.contributed ?? 0))}</p>
          </div>
          <div>
            <p className="text-slate-400">{t('funds.utilised', 'Utilised')}</p>
            <p className="font-medium tabular-nums text-rose-600">{fmt(Number(totals.utilised ?? 0))}</p>
          </div>
          <div>
            <p className="text-slate-400">{t('funds.closingBalance', 'Closing balance')}</p>
            <p className="font-semibold tabular-nums text-slate-800">{fmt(closing)}</p>
          </div>
        </div>
      </div>

      {loading ? (
        <Sk className="h-64 w-full" />
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <Lock size={28} className="mx-auto text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-600">{t('funds.ledgerEmpty', 'No fund activity yet')}</p>
          <p className="mt-1 text-xs text-slate-400">
            {t('funds.ledgerEmptyHint', 'Contributions appear here once donations are posted against this fund.')}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
                <th className="px-3 py-2 font-medium">{t('funds.eventType', 'Type')}</th>
                <th className="px-3 py-2 font-medium">{t('common.narration', 'Narration')}</th>
                <th className="px-3 py-2 font-medium">{t('funds.source', 'Source')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.in', 'In')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.out', 'Out')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.runningBalance', 'Balance')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {r.date}
                    {r.dateBs ? <div className="text-[11px] text-slate-400">BS {r.dateBs}</div> : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className="capitalize text-slate-700">{r.type}</span>
                  </td>
                  <td className="max-w-[280px] truncate px-3 py-2 text-slate-600" title={r.narration ?? ''}>
                    {r.narration || '—'}
                  </td>
                  <td className="px-3 py-2 text-[11px] capitalize text-slate-400">{r.source ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-600">
                    {r.direction === 'in' ? fmt(r.amount) : ''}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-rose-600">
                    {r.direction === 'out' ? fmt(r.amount) : ''}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                    {fmt(r.runningBalance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-400">
        {t(
          'funds.ledgerFooter',
          'Balances are derived from posted fund events. Utilisations post a journal voucher through the fund endpoint.',
        )}
      </p>
    </div>
  )
}
