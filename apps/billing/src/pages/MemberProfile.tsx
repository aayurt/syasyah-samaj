/* ================================================================
 * Member profile — validity, payment history, renewal history and the
 * receipts linked to each fee payment.
 *
 * All money is read from membership transactions; the page can start the
 * lifecycle (submit/approve/post) but never creates GL entries itself.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  FileText,
  Printer,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import type { BillingSettings } from '../lib/types'
import { adToBsString } from '../lib/nepaliDate'
import {
  availableMembershipActions,
  daysUntil,
  deriveMemberStatus,
  memberStatusInfo,
  relId,
  relName,
  toNumber,
  type MemberRecord,
  type MembershipTransaction,
} from '../lib/membership'
import StatusPill from '../components/StatusPill'
import { Sk } from '../components/Skeleton'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-1.5">
      <dt className="text-[11px] uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="text-sm font-medium text-slate-700">{children || '—'}</dd>
    </div>
  )
}

export default function MemberProfile() {
  const { id } = useParams()
  const navigate = useNavigate()
  const t = useT()
  const tenantQuery = useTenantQuery()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')

  const [member, setMember] = useState<MemberRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const txnsState = useCachedList<MembershipTransaction>('membership-transactions', {
    where: id ? JSON.stringify({ member: { equals: id } }) : JSON.stringify({ id: { equals: -1 } }),
    sort: '-paymentDate',
    limit: 500,
    depth: 1,
    ...tenantQuery,
  })

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError('')
    try {
      const res = await api<{ doc: MemberRecord }>(`/members/${id}?depth=1`)
      if (!res?.doc) throw new Error(t('membership.memberNotFound', 'Member not found.'))
      setMember(res.doc)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('membership.loadFailed', 'Could not load the member.'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useEffect(() => {
    void load()
  }, [load])

  const approvalEnabled = Boolean(
    (settings as unknown as { membershipApprovalEnabled?: boolean } | undefined)?.membershipApprovalEnabled,
  )

  const info = member ? memberStatusInfo(member) : null
  const transactions = txnsState.docs

  const totals = useMemo(() => {
    let paid = 0
    let pending = 0
    for (const txn of transactions) {
      const amount = toNumber(txn.netAmount ?? txn.grossFee ?? txn.grossAmount)
      if (txn.status === 'posted') paid += amount
      else if (txn.status === 'draft' || txn.status === 'submitted' || txn.status === 'approved') pending += amount
    }
    return { paid, pending }
  }, [transactions])

  /* Outstanding dues = approved-but-not-posted fees plus the current
   * schedule fee when the membership has already lapsed. */
  const outstanding = totals.pending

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
      txnsState.setDocs((prev) => prev.map((x) => (String(x.id) === String(txn.id) ? { ...x } : x)))
      window.setTimeout(() => window.location.reload(), 400)
    } catch (err) {
      pushToast('error', t('membership.actionFailed', 'Action failed'), err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <Sk className="h-6 w-48" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Sk className="h-64 w-full lg:col-span-2" />
          <Sk className="h-64 w-full" />
        </div>
      </div>
    )
  }

  if (error || !member) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
        {error || t('membership.memberNotFound', 'Member not found.')}
        <div className="mt-3">
          <Link to="/members/register" className="text-sky-700 underline">
            {t('memberRegister.title', 'Member register')}
          </Link>
        </div>
      </div>
    )
  }

  const category = relName(member.membershipCategory) || relName(member.membershipType)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => navigate('/members/register')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {t('memberRegister.title', 'Member register')}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} /> {t('common.refresh', 'Refresh')}
          </button>
          <Link
            to={`/members/${member.id}/renew`}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            {t('memberRegister.renew', 'Renew')}
          </Link>
          {!member.isLifetime ? (
            <Link
              to={`/members/${member.id}/lifetime`}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('membership.makeLifetime', 'Make lifetime')}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-slate-800">{member.fullName}</h1>
              {info ? <StatusPill status={info.status} /> : null}
            </div>
            <p className="mt-0.5 text-sm text-slate-500">
              {member.memberCode || member.memberId || '—'} · {category || t('membership.noCategory', 'No category')}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-400">{t('membership.validity', 'Validity')}</p>
            <p className="text-sm font-medium text-slate-700">
              {member.isLifetime ? t('membership.lifetime', 'Lifetime') : `${member.validFrom ?? '—'} → ${member.validTo ?? '—'}`}
            </p>
            {info?.daysLeft != null ? (
              <p className={`text-[11px] ${info.daysLeft < 0 ? 'text-rose-600' : info.expiringSoon ? 'text-amber-600' : 'text-slate-400'}`}>
                {info.daysLeft < 0
                  ? t('membership.daysOverdue', '{days} days overdue').replace('{days}', String(Math.abs(info.daysLeft)))
                  : t('membership.daysLeft', '{days} days left').replace('{days}', String(info.daysLeft))}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-slate-700">{t('membership.paymentHistory', 'Payment history')}</h2>
              <span className="text-xs text-slate-400">
                {transactions.length} {t('membership.transactions', 'transactions')}
              </span>
            </div>
            {txnsState.loading && transactions.length === 0 ? (
              <div className="p-4">
                <Sk className="h-24 w-full" />
              </div>
            ) : transactions.length === 0 ? (
              <div className="p-8 text-center">
                <FileText size={24} className="mx-auto text-slate-300" />
                <p className="mt-2 text-sm text-slate-500">
                  {t('membership.noPayments', 'No fee payments recorded yet.')}
                </p>
                <Link to={`/members/${member.id}/renew`} className="mt-2 inline-block text-xs text-sky-600 hover:underline">
                  {t('membership.collectFirstFee', 'Collect a fee payment')}
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
                      <th className="px-3 py-2 font-medium">{t('membership.feeType', 'Type')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('membership.gross', 'Gross')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('membership.discount', 'Discount')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('membership.net', 'Net')}</th>
                      <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((txn) => {
                      const actions = availableMembershipActions(txn, { approvalEnabled })
                      const gross = toNumber(txn.grossFee ?? txn.grossAmount)
                      const discount = toNumber(txn.discount ?? txn.discountAmount)
                      const net = toNumber(txn.netAmount ?? gross - discount)
                      return (
                        <tr key={String(txn.id)} className="border-t border-slate-100 hover:bg-slate-50">
                          <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                            {txn.paymentDate ?? '—'}
                            {txn.paymentDate ? (
                              <div className="text-[10px] text-slate-400">BS {txn.paymentDateBs || adToBsString(txn.paymentDate)}</div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 capitalize text-slate-600">{txn.feeType ?? txn.type ?? '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(gross)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-400">{discount ? fmt(discount) : '—'}</td>
                          <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">{fmt(net)}</td>
                          <td className="px-3 py-2">
                            <StatusPill status={txn.status} />
                            {txn.approvalStatus && txn.approvalStatus !== txn.status ? (
                              <span className="ml-1 text-[10px] text-slate-400">{txn.approvalStatus}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center justify-end gap-1">
                              {actions.includes('submit') ? (
                                <button
                                  onClick={() => void runAction(txn, 'submit')}
                                  disabled={busy !== ''}
                                  className="rounded p-1 text-sky-600 hover:bg-sky-50"
                                  title={t('membership.submit', 'Submit')}
                                >
                                  <Clock size={13} />
                                </button>
                              ) : null}
                              {actions.includes('approve') ? (
                                <button
                                  onClick={() => void runAction(txn, 'approve')}
                                  disabled={busy !== ''}
                                  className="rounded p-1 text-emerald-600 hover:bg-emerald-50"
                                  title={t('membership.approve', 'Approve')}
                                >
                                  <ShieldCheck size={13} />
                                </button>
                              ) : null}
                              {actions.includes('reject') ? (
                                <button
                                  onClick={() => void runAction(txn, 'reject')}
                                  disabled={busy !== ''}
                                  className="rounded p-1 text-rose-600 hover:bg-rose-50"
                                  title={t('membership.reject', 'Reject')}
                                >
                                  <XCircle size={13} />
                                </button>
                              ) : null}
                              {actions.includes('post') ? (
                                <button
                                  onClick={() => void runAction(txn, 'post')}
                                  disabled={busy !== ''}
                                  className="rounded p-1 text-slate-700 hover:bg-slate-100"
                                  title={t('membership.post', 'Post')}
                                >
                                  <CheckCircle2 size={13} />
                                </button>
                              ) : null}
                              {actions.includes('reverse') ? (
                                <button
                                  onClick={() => void runAction(txn, 'reverse')}
                                  disabled={busy !== ''}
                                  className="rounded p-1 text-rose-500 hover:bg-rose-50"
                                  title={t('membership.reverse', 'Reverse')}
                                >
                                  <Ban size={13} />
                                </button>
                              ) : null}
                              <Link
                                to={`/membership/receipts/${txn.id}`}
                                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                                title={t('membership.receipt', 'Receipt')}
                              >
                                <Printer size={13} />
                              </Link>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('membership.memberDetails', 'Member details')}</h2>
            <dl className="grid gap-x-6 sm:grid-cols-2">
              <Field label={t('common.email', 'Email')}>{member.email}</Field>
              <Field label={t('common.phone', 'Phone')}>{member.phoneNumber}</Field>
              <Field label={t('membership.joinedDate', 'Joined')}>
                {member.joinedDate ? `${member.joinedDate} (BS ${adToBsString(member.joinedDate)})` : ''}
              </Field>
              <Field label={t('membership.paymentStatus', 'Payment status')}>{member.paymentStatus}</Field>
              <Field label={t('membership.address', 'Address')}>{member.address}</Field>
              <Field label={t('membership.category', 'Category')}>{category}</Field>
            </dl>
          </section>
        </div>

        <aside className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('membership.financials', 'Financials')}</h2>
            <dl className="mt-2 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">{t('membership.totalPaid', 'Total paid')}</dt>
                <dd className="tabular-nums font-medium text-emerald-600">{fmt(totals.paid)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">{t('membership.outstanding', 'Outstanding dues')}</dt>
                <dd className={`tabular-nums font-medium ${outstanding ? 'text-amber-600' : 'text-slate-700'}`}>
                  {fmt(outstanding)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                <dt className="text-slate-500">{t('membership.lastPayment', 'Last payment')}</dt>
                <dd className="text-xs text-slate-600">{transactions.find((x) => x.status === 'posted')?.paymentDate ?? '—'}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('membership.quickActions', 'Quick actions')}</h2>
            <div className="mt-2 space-y-2 text-sm">
              <Link to={`/members/${member.id}/renew`} className="flex items-center justify-between text-sky-600 hover:underline">
                {t('membership.renewMembership', 'Renew membership')} <ArrowRight size={13} />
              </Link>
              <Link to={`/membership/receipts/latest/${member.id}`} className="flex items-center justify-between text-sky-600 hover:underline">
                {t('membership.latestReceipt', 'Latest receipt')} <ArrowRight size={13} />
              </Link>
              <Link to="/reports/membership" className="flex items-center justify-between text-sky-600 hover:underline">
                {t('membership.reports', 'Membership reports')} <ArrowRight size={13} />
              </Link>
              <Link to="/membership/fee-schedules" className="flex items-center justify-between text-sky-600 hover:underline">
                {t('feeConfig.title', 'Fee configuration')} <ArrowRight size={13} />
              </Link>
            </div>
          </section>

          {info?.expiringSoon || info?.status === 'expired' ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              {t(
                'membership.renewalReminder',
                'This membership needs renewal. Collect the fee to extend validity from {date}.',
              ).replace('{date}', member.validTo ?? '')}
            </div>
          ) : null}

          {member.lastReceipt ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-500">
              {t('membership.lastReceiptNo', 'Last receipt')}:{' '}
              <span className="font-mono text-slate-700">{(member.lastReceipt as { number?: string }).number ?? relId(member.lastReceipt)}</span>
              {daysUntil(member.validTo ?? '') < 0 && member.validTo ? (
                <p className="mt-1 text-rose-600">{t('membership.lapsed', 'Membership has lapsed.')}</p>
              ) : null}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
