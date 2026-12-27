/* ================================================================
 * Membership transactions — fee payment register + lifecycle actions.
 *
 * Every money figure here comes from the transaction documents; posting is
 * delegated to the server endpoint that owns the journal entry.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Ban, CheckCircle2, Clock, Download, Plus, Search, ShieldCheck, XCircle } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import type { BillingSettings } from '../lib/types'
import { downloadCsv } from '../lib/csv'
import {
  availableMembershipActions,
  membershipStatusLabel,
  relName,
  toNumber,
  type MembershipTransaction,
} from '../lib/membership'
import ExportFormatBar from '../components/ExportFormatBar'
import StatusPill from '../components/StatusPill'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

const STATUSES = ['all', 'draft', 'submitted', 'approved', 'posted', 'rejected', 'reversed', 'cancelled'] as const
const FEE_TYPES = ['all', 'new-registration', 'renewal', 'lifetime', 'other'] as const

export default function MembershipTransactions() {
  const t = useT()
  const rowSync = useRowSyncStates('membership-transactions')
  const navigate = useNavigate()
  const tenantQuery = useTenantQuery()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')

  const txnsState = useCachedList<MembershipTransaction>('membership-transactions', {
    sort: '-paymentDate',
    limit: 2000,
    depth: 1,
    ...tenantQuery,
  })

  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all')
  const [feeType, setFeeType] = useState<(typeof FEE_TYPES)[number]>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState('')

  const approvalEnabled = Boolean(settings?.membershipPolicy?.membershipApprovalEnabled)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return txnsState.docs.filter((txn) => {
      if (status !== 'all' && txn.status !== status) return false
      if (feeType !== 'all' && txn.feeType !== feeType) return false
      const day = String(txn.paymentDate ?? '').slice(0, 10)
      if (from && day && day < from) return false
      if (to && day && day > to) return false
      if (!q) return true
      return `${txn.memberCode ?? ''} ${txn.receiptNumber ?? ''} ${txn.referenceNo ?? ''} ${relName(txn.member)}`
        .toLowerCase()
        .includes(q)
    })
  }, [txnsState.docs, query, status, feeType, from, to])

  const totals = useMemo(() => {
    let gross = 0
    let discount = 0
    let net = 0
    for (const txn of rows) {
      if (txn.status !== 'posted') continue
      gross += toNumber(txn.grossFee ?? txn.grossAmount)
      discount += toNumber(txn.discount ?? txn.discountAmount)
      net += toNumber(txn.netAmount ?? 0)
    }
    return { gross, discount, net }
  }, [rows])

  const runAction = async (txn: MembershipTransaction, action: string) => {
    let body: Record<string, unknown> = {}
    if (action === 'reject') {
      const reason = window.prompt(t('membership.rejectReasonPrompt', 'Reason for rejection (required):'))
      if (reason == null) return
      if (!reason.trim()) {
        pushToast('error', t('membership.reasonRequired', 'A reason is required.'))
        return
      }
      body = { reason: reason.trim() }
    } else if (action === 'reverse') {
      const reason = window.prompt(t('membership.reverseReasonPrompt', 'Reason for reversal (optional):'))
      if (reason == null) return
      if (reason.trim()) body = { reason: reason.trim() }
    } else if (!confirm(t('membership.actionConfirm', 'Perform this action on the fee payment?'))) {
      return
    }
    setBusy(`${txn.id}:${action}`)
    try {
      await api(`/membership-transactions/${txn.id}/${action}`, { method: 'POST', body })
      pushToast('success', t('membership.actionDone', 'Done'))
      window.setTimeout(() => window.location.reload(), 400)
    } catch (err) {
      pushToast('error', t('membership.actionFailed', 'Action failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  const exportCsv = () => {
    downloadCsv(
      `membership-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Receipt', 'Member', 'Fee type', 'Gross', 'Discount', 'Net', 'Status', 'Reference'],
      rows.map((txn) => [
        txn.paymentDate ?? '',
        txn.receiptNumber ?? '',
        txn.memberCode || relName(txn.member),
        txn.feeType ?? '',
        String(toNumber(txn.grossFee ?? txn.grossAmount)),
        String(toNumber(txn.discount ?? txn.discountAmount)),
        String(toNumber(txn.netAmount)),
        txn.status ?? '',
        txn.referenceNo ?? '',
      ]),
    )
  }

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="membershipTransactions-page"
      title={t('membershipTransactions.guideTitle', 'Membership Payments Guide')}
      description="Every membership fee collection and its lifecycle."
      tips={[
        "Collect fees and issue receipts.",
        "Track pending, paid and overdue memberships.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('membership.transactionsTitle', 'Membership payments')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('membership.transactionsSubtitle', 'Every membership fee collection and its lifecycle.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportFormatBar onCsv={exportCsv} />
          <Link
            to="/membership/new"
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Plus size={14} /> {t('membership.newMember', 'New member')}
          </Link>
          <Link
            to="/members/register"
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            {t('memberRegister.title', 'Member register')}
          </Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: t('membership.grossCollected', 'Gross collected'), value: totals.gross, tone: 'text-slate-800' },
          { label: t('membership.discountGiven', 'Discount given'), value: totals.discount, tone: 'text-rose-600' },
          { label: t('membership.netCollected', 'Net collected'), value: totals.net, tone: 'text-emerald-600' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] uppercase tracking-wide text-slate-400">{kpi.label}</p>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${kpi.tone}`}>{fmt(kpi.value)}</p>
            <p className="text-[10px] text-slate-400">{t('common.postedOnly', 'posted transactions only')}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('membership.searchTransaction', 'Search member, receipt or reference…')}
            className="w-64 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
          />
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === 'all' ? t('common.allStatuses', 'All statuses') : membershipStatusLabel({ status: s })}
            </option>
          ))}
        </select>
        <select value={feeType} onChange={(e) => setFeeType(e.target.value as typeof feeType)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
          {FEE_TYPES.map((f) => (
            <option key={f} value={f}>
              {f === 'all' ? t('common.allTypes', 'All types') : f.replace('-', ' ')}
            </option>
          ))}
        </select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
        <span className="text-slate-400">–</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
        <span className="ml-auto text-xs text-slate-400">
          {rows.length} {t('membership.transactions', 'transactions')}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {txnsState.loading && txnsState.docs.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={6} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('membership.noTransactions', 'No membership fee transactions found.')}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('membership.paymentDate', 'Date')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.receiptNo', 'Receipt')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.member', 'Member')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.feeType', 'Type')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('membership.gross', 'Gross')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('membership.discount', 'Discount')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('membership.net', 'Net')}</th>
                <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((txn) => {
                const actions = availableMembershipActions(txn, { approvalEnabled })
                const memberId = typeof txn.member === 'object' && txn.member ? txn.member.id : txn.member
                return (
                  <tr key={String(txn.id)} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                      {txn.paymentDate ?? '—'}
                      {txn.paymentDateBs ? <div className="text-[10px] text-slate-400">BS {txn.paymentDateBs}</div> : null}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-500">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span>{txn.receiptNumber || '—'}</span>
                        <RowSyncPill state={rowSync(txn.id)} collection="membership-transactions" rowId={txn.id} />
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {memberId ? (
                        <Link to={`/members/${memberId}`} className="text-slate-700 hover:text-sky-700 hover:underline">
                          {txn.memberCode || relName(txn.member)}
                        </Link>
                      ) : (
                        <span className="text-slate-600">{txn.memberCode || '—'}</span>
                      )}
                      {txn.memberCode && relName(txn.member) ? (
                        <div className="text-[10px] text-slate-400">{relName(txn.member)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 capitalize text-slate-600">{(txn.feeType ?? '').replace('-', ' ')}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(toNumber(txn.grossFee ?? txn.grossAmount))}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                      {toNumber(txn.discount) ? fmt(toNumber(txn.discount)) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">{fmt(toNumber(txn.netAmount))}</td>
                    <td className="px-3 py-2">
                      <StatusPill status={txn.status} />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-end gap-1">
                        {actions.includes('submit') ? (
                          <button onClick={() => void runAction(txn, 'submit')} disabled={busy !== ''} className="rounded p-1 text-sky-600 hover:bg-sky-50" title={t('membership.submit', 'Submit')}>
                            <Clock size={13} />
                          </button>
                        ) : null}
                        {actions.includes('approve') ? (
                          <button onClick={() => void runAction(txn, 'approve')} disabled={busy !== ''} className="rounded p-1 text-emerald-600 hover:bg-emerald-50" title={t('membership.approve', 'Approve')}>
                            <ShieldCheck size={13} />
                          </button>
                        ) : null}
                        {actions.includes('reject') ? (
                          <button onClick={() => void runAction(txn, 'reject')} disabled={busy !== ''} className="rounded p-1 text-rose-600 hover:bg-rose-50" title={t('membership.reject', 'Reject')}>
                            <XCircle size={13} />
                          </button>
                        ) : null}
                        {actions.includes('post') ? (
                          <button onClick={() => void runAction(txn, 'post')} disabled={busy !== ''} className="rounded p-1 text-slate-700 hover:bg-slate-100" title={t('membership.post', 'Post')}>
                            <CheckCircle2 size={13} />
                          </button>
                        ) : null}
                        {actions.includes('reverse') ? (
                          <button onClick={() => void runAction(txn, 'reverse')} disabled={busy !== ''} className="rounded p-1 text-rose-500 hover:bg-rose-50" title={t('membership.reverse', 'Reverse')}>
                            <Ban size={13} />
                          </button>
                        ) : null}
                        <button
                          onClick={() => navigate(`/membership/receipts/${txn.id}`)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100"
                          title={t('membership.receipt', 'Receipt')}
                        >
                          <Download size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
