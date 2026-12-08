/* ================================================================
 * Donation detail — receipt header, in-kind details, restriction/fund,
 * document lifecycle (submit → approve → post → reverse) and the
 * accounting preview derived from the posting engine's journal.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  FileText,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import { adToBsString } from '../lib/nepaliDate'
import { useCalendar } from '../lib/calendar'
import type { Account, BillingSettings, Document } from '../lib/types'
import {
  availableDonationActions,
  donationIsEditable,
  relId,
  relName,
  toDonationRow,
  type DonationAction,
  type DonationDocument,
} from '../lib/donations'
import StatusPill from '../components/StatusPill'
import { Sk } from '../components/Skeleton'

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-700">{children || '—'}</dd>
    </div>
  )
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

export default function DonationDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const t = useT()
  const { formatDate } = useCalendar()
  const tenantQuery = useTenantQuery()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')
  const accountsState = useCachedList<Account>('gl-accounts', { sort: 'code', limit: 2000, ...tenantQuery })

  const [doc, setDoc] = useState<DonationDocument | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<DonationAction | ''>('')

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError('')
    try {
      const res = await api<{ doc: DonationDocument }>(`/documents/${id}?depth=2`)
      setDoc(res?.doc ?? null)
      if (!res?.doc) setError(t('donations.notFound', 'Donation not found.'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('donations.loadFailed', 'Could not load donation.'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useEffect(() => {
    void load()
  }, [load])

  const row = useMemo(() => (doc ? toDonationRow(doc) : null), [doc])
  const approvalEnabled = Boolean(
    (settings as unknown as { donationApprovalEnabled?: boolean } | undefined)?.donationApprovalEnabled,
  )
  const actions = useMemo(
    () => (row ? availableDonationActions(row, { approvalEnabled }) : []),
    [row, approvalEnabled],
  )

  const accountName = (value: unknown): string => {
    if (value == null) return ''
    const relIdValue = relId(value)
    const fromList = accountsState.docs.find((a) => String(a.id) === String(relIdValue))
    if (fromList) return `${fromList.code ?? ''} ${fromList.name}`.trim()
    return relName(value, '')
  }

  const runAction = async (action: DonationAction) => {
    if (!doc) return
    let body: Record<string, unknown> = {}
    if (action === 'reject') {
      const reason = window.prompt(t('donations.rejectReasonPrompt', 'Reason for rejection (required):'))
      if (reason == null) return
      if (!reason.trim()) {
        pushToast('error', t('donations.rejectReasonRequired', 'A rejection reason is required.'))
        return
      }
      body = { reason: reason.trim() }
    } else if (action === 'reverse') {
      const reason = window.prompt(t('donations.reverseReasonPrompt', 'Reason for reversal (optional):'))
      if (reason == null) return
      body = reason.trim() ? { reason: reason.trim() } : {}
    } else if (!confirm(t('donations.actionConfirm', 'Perform this action on the donation receipt?'))) {
      return
    }
    const path = action === 'reverse' ? 'void' : action
    setBusy(action)
    try {
      await api(`/documents/${doc.id}/${path}`, { method: 'POST', body })
      pushToast('success', t('donations.actionDone', 'Done'))
      await load()
    } catch (err) {
      pushToast(
        'error',
        t('donations.actionFailed', 'Action failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setBusy('')
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <Sk className="h-6 w-48" />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-3">
            <Sk className="h-48 w-full" />
            <Sk className="h-40 w-full" />
          </div>
          <Sk className="h-72 w-full" />
        </div>
      </div>
    )
  }

  if (error || !doc || !row) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
        <p className="text-sm font-medium text-red-700">{error || t('donations.notFound', 'Donation not found.')}</p>
        <button
          onClick={() => navigate('/donations')}
          className="mt-3 rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-100"
        >
          {t('donations.backToRegister', 'Donations')}
        </button>
      </div>
    )
  }

  const inKind = doc.donation?.inKind
  const approval = doc.approval
  const effectiveStatus = row.status === 'posted' ? 'posted' : row.status === 'void' ? 'void' : row.approvalStatus
  const totalledInKind = Number(inKind?.totalValuation ?? 0)
  const displayAmount = row.amount || totalledInKind

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => navigate('/donations')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {t('donations.backToRegister', 'Donations')}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} /> {t('common.refresh', 'Refresh')}
          </button>
          <Link
            to={`/donations/${doc.id}/receipt`}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Printer size={14} /> {t('donations.receipt', 'Receipt')}
          </Link>
          {actions.includes('submit') ? (
            <button
              onClick={() => void runAction('submit')}
              disabled={busy !== ''}
              className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Send size={14} /> {t('donations.submit', 'Submit')}
            </button>
          ) : null}
          {actions.includes('approve') ? (
            <button
              onClick={() => void runAction('approve')}
              disabled={busy !== ''}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <ShieldCheck size={14} /> {t('donations.approve', 'Approve')}
            </button>
          ) : null}
          {actions.includes('reject') ? (
            <button
              onClick={() => void runAction('reject')}
              disabled={busy !== ''}
              className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <XCircle size={14} /> {t('donations.reject', 'Reject')}
            </button>
          ) : null}
          {actions.includes('post') ? (
            <button
              onClick={() => void runAction('post')}
              disabled={busy !== ''}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              <CheckCircle2 size={14} /> {t('donations.post', 'Post')}
            </button>
          ) : null}
          {actions.includes('reverse') ? (
            <button
              onClick={() => void runAction('reverse')}
              disabled={busy !== ''}
              className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Ban size={14} /> {t('donations.reverse', 'Reverse')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-slate-800">
                {doc.number || t('donations.draftReceipt', 'Draft donation receipt')}
              </h1>
              <StatusPill status={effectiveStatus} />
            </div>
            <p className="mt-0.5 text-sm text-slate-500">
              {formatDate(doc.date)} · BS {doc.dateBs || adToBsString(doc.date)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-400">{t('donations.totalValue', 'Total value')}</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900">{fmt(displayAmount)}</p>
            <p className="text-xs capitalize text-slate-400">{row.type} · {row.restriction}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Section title={t('donations.donorDetails', 'Donor')}>
            <dl className="divide-y divide-slate-100">
              <DetailRow label={t('donations.donor', 'Donor')}>{row.donorName}</DetailRow>
              <DetailRow label={t('donations.donorCategory', 'Category')}>
                <span className="capitalize">{row.category}</span>
              </DetailRow>
              <DetailRow label={t('donations.paymentMethod', 'Payment mode')}>
                <span className="capitalize">{doc.paymentMethod ?? '—'}</span>
              </DetailRow>
              <DetailRow label={t('donations.settlementAccount', 'Settlement account')}>
                {accountName(doc.settlementAccount ?? doc.bankAccount) || '—'}
              </DetailRow>
              <DetailRow label={t('donations.referenceNo', 'Reference')}>{doc.referenceNo}</DetailRow>
              <DetailRow label={t('common.narration', 'Narration')}>{doc.narration}</DetailRow>
            </dl>
          </Section>

          {doc.donation?.type === 'in-kind' ? (
            <Section title={t('donations.inKindSection', 'In-kind contribution')}>
              <dl className="divide-y divide-slate-100">
                <DetailRow label={t('donations.inKindCategory', 'Category')}>
                  <span className="capitalize">{inKind?.category ?? '—'}</span>
                </DetailRow>
                <DetailRow label={t('donations.inKindDescription', 'Description')}>{inKind?.description}</DetailRow>
                <DetailRow label={t('donations.qty', 'Quantity')}>
                  {inKind?.qty ?? '—'} {inKind?.unit ?? ''}
                </DetailRow>
                <DetailRow label={t('donations.unitValuation', 'Unit valuation')}>
                  {inKind?.unitValuation != null ? fmt(Number(inKind.unitValuation)) : '—'}
                </DetailRow>
                <DetailRow label={t('donations.totalValuation', 'Total valuation')}>
                  {inKind?.totalValuation != null ? fmt(Number(inKind.totalValuation)) : '—'}
                </DetailRow>
                <DetailRow label={t('donations.valuationMethod', 'Valuation method')}>
                  <span className="capitalize">{inKind?.valuationMethod ?? '—'}</span>
                </DetailRow>
                {inKind?.assetCategory || inKind?.usefulLifeYears ? (
                  <>
                    <DetailRow label={t('donations.assetCategory', 'Asset category')}>{inKind?.assetCategory}</DetailRow>
                    <DetailRow label={t('donations.usefulLife', 'Useful life')}>
                      {inKind?.usefulLifeYears ? `${inKind.usefulLifeYears} ${t('donations.years', 'years')}` : '—'}
                    </DetailRow>
                    <DetailRow label={t('donations.residualValue', 'Residual value')}>
                      {inKind?.residualValue != null ? fmt(Number(inKind.residualValue)) : '—'}
                    </DetailRow>
                  </>
                ) : null}
                {inKind?.warehouse || inKind?.location ? (
                  <DetailRow label={t('donations.warehouse', 'Warehouse / location')}>
                    {inKind?.warehouse || inKind?.location}
                  </DetailRow>
                ) : null}
                {inKind?.evidence ? (
                  <DetailRow label={t('donations.evidence', 'Evidence')}>
                    {typeof inKind.evidence === 'object' && inKind.evidence?.url ? (
                      <a href={inKind.evidence.url} target="_blank" rel="noreferrer" className="text-sky-600 hover:underline">
                        {inKind.evidence.filename || t('donations.viewEvidence', 'View file')}
                      </a>
                    ) : (
                      t('donations.attached', 'Attached')
                    )}
                  </DetailRow>
                ) : null}
              </dl>
            </Section>
          ) : null}

          <Section title={t('donations.restrictionFund', 'Restriction & fund')}>
            <dl className="divide-y divide-slate-100">
              <DetailRow label={t('donations.restriction', 'Restriction')}>
                <span className="capitalize">{row.restriction}</span>
              </DetailRow>
              <DetailRow label={t('donations.fund', 'Fund')}>
                {row.fundName || t('donations.noFundAssigned', 'General (no fund)')}
              </DetailRow>
              <DetailRow label={t('donations.projectRef', 'Project / program')}>
                {[doc.projectRef, doc.programRef].filter(Boolean).join(' · ')}
              </DetailRow>
              <DetailRow label={t('donations.purpose', 'Purpose')}>{doc.purpose}</DetailRow>
            </dl>
          </Section>

          {(doc.journalLines?.length ?? 0) > 0 ? (
            <Section title={t('donations.accounting', 'Accounting entry')}>
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="pb-2 font-medium">{t('common.account', 'Account')}</th>
                    <th className="pb-2 text-right font-medium">{t('common.debit', 'Debit')}</th>
                    <th className="pb-2 text-right font-medium">{t('common.credit', 'Credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(doc.journalLines ?? []).map((line, index) => {
                    const account = accountsState.docs.find((a) => String(a.id) === String(relId(line.account)))
                    return (
                      <tr key={index} className="border-t border-slate-100">
                        <td className="py-1.5 text-slate-700">
                          {account ? `${account.code ?? ''} ${account.name}`.trim() : accountName(line.account) || '—'}
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-slate-700">
                          {Number(line.debit ?? 0) ? fmt(Number(line.debit)) : ''}
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-slate-700">
                          {Number(line.credit ?? 0) ? fmt(Number(line.credit)) : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {doc.journalEntry ? (
                <p className="mt-2 text-[11px] text-slate-400">
                  {t('donations.journalLinked', 'Journal voucher')} #{relId(doc.journalEntry)}
                </p>
              ) : null}
            </Section>
          ) : (
            <Section title={t('donations.accounting', 'Accounting entry')}>
              <div className="flex items-start gap-2 text-sm text-slate-500">
                <FileText size={15} className="mt-0.5 shrink-0 text-slate-400" />
                <p>
                  {t(
                    'donations.accountingPending',
                    'No journal has been created yet. The accounting entry is generated when the receipt is posted.',
                  )}
                </p>
              </div>
            </Section>
          )}
        </div>

        <aside className="space-y-4">
          <Section title={t('donations.lifecycle', 'Lifecycle')}>
            {approvalEnabled ? (
              <ol className="space-y-2 text-sm">
                {(['draft', 'submitted', 'approved', 'posted'] as const).map((step) => {
                  const order = { draft: 0, submitted: 1, approved: 2, posted: 3 }
                  const current = order[(row.approvalStatus === 'rejected' ? 'draft' : row.approvalStatus) as keyof typeof order] ?? 0
                  const done = row.status === 'posted' || current >= order[step]
                  return (
                    <li key={step} className="flex items-center gap-2">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full border text-[9px] ${
                          done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 text-transparent'
                        }`}
                      >
                        ✓
                      </span>
                      <span className={done ? 'text-slate-700' : 'text-slate-400'}>
                        {t(`donations.step.${step}`, step)}
                      </span>
                    </li>
                  )
                })}
                {row.approvalStatus === 'rejected' ? (
                  <li className="rounded bg-rose-50 p-2 text-xs text-rose-700">
                    {t('donations.rejectedReason', 'Rejected')}: {approval?.rejectionReason || '—'}
                  </li>
                ) : null}
              </ol>
            ) : (
              <p className="text-sm text-slate-500">
                {t(
                  'donations.directPostHint',
                  'Approval is disabled — this receipt can be posted directly.',
                )}
              </p>
            )}
            <div className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
              <p>{t('donations.createdAt', 'Created')}: {doc.createdAt ? formatDate(doc.createdAt) : '—'}</p>
              {approval?.submittedBy ? <p>{t('donations.submittedBy', 'Submitted by')}: {approval.submittedBy}</p> : null}
              {approval?.approvedBy ? <p>{t('donations.approvedBy', 'Approved by')}: {approval.approvedBy}</p> : null}
              {doc.postedAt ? <p>{t('donations.postedAt', 'Posted')}: {formatDate(doc.postedAt)}</p> : null}
              {doc.voidedAt ? <p>{t('donations.voidedAt', 'Reversed')}: {formatDate(doc.voidedAt)}</p> : null}
            </div>
          </Section>

          <Section title={t('donations.quickLinks', 'Related')}>
            <div className="space-y-2 text-sm">
              <Link to="/donations" className="block text-sky-600 hover:underline">
                {t('donations.allDonations', 'All donations')}
              </Link>
              {row.fundId ? (
                <Link to={`/funds/${row.fundId}/ledger`} className="block text-sky-600 hover:underline">
                  {t('donations.fundLedger', 'Fund ledger')}
                </Link>
              ) : null}
              <Link to="/reports/donations" className="block text-sky-600 hover:underline">
                {t('donations.donationReports', 'Donation reports')}
              </Link>
              {doc.reversalOf ? (
                <p className="text-xs text-slate-400">{t('donations.reversalDoc', 'This is a reversal document.')}</p>
              ) : null}
            </div>
          </Section>

          {donationIsEditable(row) ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-700">
              {t(
                'donations.editableHint',
                'This receipt is not posted yet. Reversing or editing is still possible without GL impact.',
              )}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
