/* ================================================================
 * Membership fee collection form — shared by new registration, renewal and
 * lifetime upgrades.
 *
 * The form resolves the effective fee schedule locally (mirroring the
 * server), previews validity, blocks overlapping periods and discount-policy
 * violations, then creates a membership transaction. Posting happens through
 * the transaction lifecycle endpoint; the frontend never writes GL entries.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, ReceiptText } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useCachedList } from '../lib/useCachedList'
import { useTenant, useTenantQuery } from '../lib/tenant'
import type { Account, BillingSettings } from '../lib/types'
import { adToBsString, todayAD } from '../lib/nepaliDate'
import {
  EFFECTIVE_TXN_STATUSES,
  computeNetAmount,
  computeValidity,
  findOverlapError,
  isLifetimeCategory,
  relId,
  relName,
  renewalStart,
  resolveFeeSchedule,
  toNumber,
  validateDiscount,
  type MemberRecord,
  type MembershipCategory,
  type MembershipFeeSchedule,
  type MembershipTransaction,
} from '../lib/membership'
import AccountSelect from '../components/AccountSelect'
import NepaliDateInput from '../components/NepaliDateInput'
import Drawer from '../components/Drawer'
import SearchSelect from '../components/SearchSelect'
import { Sk } from '../components/Skeleton'

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'

const PAYMENT_METHODS = ['cash', 'bank', 'cheque', 'mobile-wallet', 'other'] as const
type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export type MembershipFormMode = 'new' | 'renewal' | 'lifetime'

export interface MembershipFormProps {
  mode: MembershipFormMode
}

export default function MembershipForm({ mode }: MembershipFormProps) {
  const { id } = useParams()
  const navigate = useNavigate()
  const t = useT()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')

  const categoriesState = useCachedList<MembershipCategory>('membership-types', {
    sort: 'name',
    limit: 500,
    depth: 0,
    ...tenantQuery,
  })
  const schedulesState = useCachedList<MembershipFeeSchedule>('membership-fee-schedules', {
    sort: '-effectiveFrom',
    limit: 1000,
    depth: 1,
    ...tenantQuery,
  })
  const membersState = useCachedList<MemberRecord>('members', { limit: 5000, depth: 0, ...tenantQuery })
  const accountsState = useCachedList<Account>('gl-accounts', { sort: 'code', limit: 2000, ...tenantQuery })
  const txnsState = useCachedList<MembershipTransaction>('membership-transactions', {
    where: id ? JSON.stringify({ member: { equals: id } }) : JSON.stringify({ id: { equals: -1 } }),
    limit: 500,
    depth: 0,
    ...tenantQuery,
  })

  const [member, setMember] = useState<MemberRecord | null>(null)
  const [memberLoading, setMemberLoading] = useState(mode !== 'new')

  /* New-member fields (only used when mode === 'new' and no member is picked). */
  const [existingMemberId, setExistingMemberId] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')

  const [categoryId, setCategoryId] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayAD())
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [settlementAccount, setSettlementAccount] = useState('')
  const [referenceNo, setReferenceNo] = useState('')
  const [narration, setNarration] = useState('')
  const [grossOverride, setGrossOverride] = useState('')
  const [discount, setDiscount] = useState('')
  const [discountReason, setDiscountReason] = useState('')
  const [overrideReason, setOverrideReason] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<{ txnId: string; receipt?: string } | null>(null)

  const loadMember = useCallback(async () => {
    if (!id) return
    setMemberLoading(true)
    try {
      const res = await api<{ doc: MemberRecord }>(`/members/${id}?depth=1`)
      setMember(res?.doc ?? null)
    } catch {
      setMember(null)
    } finally {
      setMemberLoading(false)
    }
  }, [id])

  useEffect(() => {
    void loadMember()
  }, [loadMember])

  useEffect(() => {
    if (member) {
      const catId = relId(member.membershipCategory) ?? relId(member.membershipType)
      if (catId) setCategoryId((prev) => prev || catId)
    }
  }, [member])

  const category = useMemo(
    () => categoriesState.docs.find((c) => String(c.id) === categoryId) ?? null,
    [categoriesState.docs, categoryId],
  )

  const resolved = useMemo(
    () =>
      categoryId
        ? resolveFeeSchedule(schedulesState.docs, categoryId, paymentDate, {
            tenantId: tenantId ?? null,
            category,
          })
        : null,
    [categoryId, paymentDate, schedulesState.docs, tenantId, category],
  )

  const lifetime = mode === 'lifetime' || Boolean(resolved?.isLifetime) || isLifetimeCategory(category)

  const validFrom = useMemo(() => {
    if (mode === 'new') return paymentDate
    if (mode === 'renewal' && member) return renewalStart(member, paymentDate)
    return paymentDate
  }, [mode, member, paymentDate])

  const validity = useMemo(
    () =>
      computeValidity({
        validFrom,
        durationMonths: resolved?.durationMonths ?? category?.durationMonths ?? category?.periodMonths ?? 12,
        isLifetime: lifetime,
        validityRule: category?.validityRule ?? 'fixed-months',
      }),
    [validFrom, resolved, category, lifetime],
  )

  const grossFee = grossOverride !== '' ? toNumber(grossOverride) : (resolved?.fee ?? 0)
  const discountValue = toNumber(discount)
  const netAmount = computeNetAmount(grossFee, discountValue)

  const discountError = validateDiscount({
    gross: grossFee,
    discount: discountValue,
    schedule: resolved?.schedule ?? null,
    role: null,
  })

  const overlapError = useMemo(() => {
    if (lifetime) return null
    const existing = txnsState.docs
      .filter((txn) => EFFECTIVE_TXN_STATUSES.includes(txn.status))
      .map((txn) => ({
        validFrom: txn.validFrom,
        validTo: txn.validTo,
        isLifetime: txn.isLifetime,
        status: txn.status,
      }))
    return findOverlapError(existing, {
      validFrom: validity.validFrom,
      validTo: validity.validTo,
      isLifetime: validity.isLifetime,
    })
  }, [txnsState.docs, validity, lifetime])

  const needsApproval = Boolean(settings?.membershipPolicy?.membershipApprovalEnabled)

  const categoryOptions = categoriesState.docs
    .filter((c) => c.active !== false)
    .map((c) => ({ value: String(c.id), label: c.name, sublabel: c.code, badge: c.isLifetime ? 'lifetime' : undefined }))

  const memberOptions = membersState.docs
    .filter((m) => m.membershipStatus !== 'inactive')
    .map((m) => ({
      value: String(m.id),
      label: m.fullName,
      sublabel: m.memberCode || m.memberId,
    }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const targetMember = mode === 'new' ? existingMemberId || null : member
    if (mode === 'new') {
      if (!existingMemberId && !fullName.trim()) {
        setError(t('membership.nameRequired', 'Enter the member name.'))
        return
      }
    } else if (!member) {
      setError(t('membership.memberNotFound', 'Member not found.'))
      return
    }
    if (!categoryId) {
      setError(t('membership.categoryRequired', 'Select a membership category.'))
      return
    }
    if (!(grossFee > 0) && !lifetime) {
      setError(t('membership.feeRequired', 'Enter the fee amount.'))
      return
    }
    if (discountError) {
      const messages: Record<string, string> = {
        'discount-negative': t('membership.discountNegative', 'Discount cannot be negative.'),
        'discount-exceeds-fee': t('membership.discountExceeds', 'Discount cannot exceed the fee.'),
        'discount-not-allowed': t('membership.discountNotAllowed', 'This schedule does not allow discounts.'),
        'discount-exceeds-max': t('membership.discountExceedsMax', 'Discount exceeds the schedule limit.'),
        'override-role-required': t('membership.overrideRoleRequired', 'Your role cannot authorise this discount.'),
        'override-not-allowed': t('membership.overrideNotAllowed', 'This discount needs an authorised override.'),
      }
      setError(messages[discountError] ?? discountError)
      return
    }
    if (overlapError) {
      setError(t('membership.overlapError', 'This membership period overlaps an existing effective period.'))
      return
    }
    if (!paymentMethod) {
      setError(t('membership.paymentMethodRequired', 'Select a payment method.'))
      return
    }
    if (paymentMethod !== 'cash' && !settlementAccount) {
      setError(t('membership.accountRequired', 'Select the bank account for this payment.'))
      return
    }
    setSaving(true)
    try {
      /* 1. Resolve or create the member record. */
      let memberId = targetMember ? String((targetMember as { id: number | string }).id) : ''
      if (mode === 'new' && !existingMemberId) {
        const body: Record<string, unknown> = {
          fullName: fullName.trim(),
          email: email.trim() || undefined,
          phoneNumber: phone.trim() || undefined,
          address: address.trim() || undefined,
          membershipCategory: Number(categoryId) || categoryId,
          membershipType: Number(categoryId) || categoryId,
          membershipStatus: lifetime ? 'lifetime' : 'active',
          joinedDate: paymentDate,
          validFrom: validity.validFrom,
          validTo: validity.validTo,
          isLifetime: validity.isLifetime,
          status: 'active',
        }
        if (tenantId) body.tenant = Number(tenantId) || tenantId
        // Immediate so the fee transaction below gets the real member id
        // instead of an unsynced local id.
        const createdMember = await api<{ doc: MemberRecord }>('/members', { method: 'POST', body, immediate: true })
        memberId = String(createdMember.doc.id)
      }

      /* 2. Create the fee transaction (server resolves nothing twice: we send
       *    the resolved amounts and the server re-validates them). */
      const body: Record<string, unknown> = {
        member: Number(memberId) || memberId,
        category: Number(categoryId) || categoryId,
        feeType: mode === 'new' ? 'new-registration' : mode === 'lifetime' ? 'lifetime' : 'renewal',
        paymentDate,
        paymentDateBs: adToBsString(paymentDate),
        validFrom: validity.validFrom,
        validTo: validity.isLifetime ? null : validity.validTo,
        isLifetime: validity.isLifetime,
        grossFee: grossFee,
        discount: discountValue,
        discountReason: discountReason.trim() || undefined,
        netAmount,
        paymentMethod,
        cashOrBank: settlementAccount ? Number(settlementAccount) || settlementAccount : undefined,
        referenceNo: referenceNo.trim() || undefined,
        narration: narration.trim() || undefined,
        idempotencyKey:
          typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `mt-${Date.now()}`,
      }
      if (tenantId) body.tenant = Number(tenantId) || tenantId
      if (grossOverride !== '' && grossOverride !== String(resolved?.fee ?? '')) {
        body.grossFeeOverride = true
        body.grossFeeOverrideReason = overrideReason.trim() || 'Manual fee override'
      }
      // Immediate: membership-transactions is not on the offline sync
      // allow-list, and the post/submit call needs the real server id.
      const txRes = await api<{ doc: MembershipTransaction }>('/membership-transactions', {
        method: 'POST',
        body,
        immediate: true,
      })
      const txnId = String(txRes.doc.id)

      /* 3. Advance the lifecycle: post directly or submit for approval. */
      let receipt = txRes.doc.receiptNumber
      if (needsApproval) {
        await api(`/membership-transactions/${txnId}/submit`, { method: 'POST', body: {}, immediate: true })
      } else {
        const posted = await api<{ receiptNumber?: string }>(`/membership-transactions/${txnId}/post`, {
          method: 'POST',
          body: {},
          immediate: true,
        })
        receipt = posted?.receiptNumber ?? receipt
      }
      setCreated({ txnId, receipt })
      pushToast(
        'success',
        needsApproval
          ? t('membership.submitted', 'Fee payment submitted for approval')
          : t('membership.feeCollected', 'Membership fee collected'),
        fullName || member?.fullName,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : t('membership.saveFailed', 'Could not record the fee payment.'))
    } finally {
      setSaving(false)
    }
  }

  if (mode !== 'new' && memberLoading) {
    return <Sk className="h-96 w-full" />
  }

  const title =
    mode === 'new'
      ? t('membership.newMember', 'New member')
      : mode === 'lifetime'
        ? t('membership.lifetimeUpgrade', 'Lifetime membership')
        : t('membership.renewMembership', 'Renew membership')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => navigate(member ? `/members/${member.id}` : '/members/register')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {member ? t('membership.member', 'Member') : t('memberRegister.title', 'Member register')}
        </button>
        <h1 className="text-lg font-semibold text-slate-800">{title}</h1>
        <div className="w-24" />
      </div>

      {created ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <p className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 size={16} /> {t('membership.feeCollected', 'Membership fee collected')}
          </p>
          <p className="mt-1 text-emerald-700">
            {t('membership.feeCollectedHint', 'The transaction was created and the member validity updated.')}
            {created.receipt ? ` ${t('membership.receiptNo', 'Receipt no.')}: ${created.receipt}` : ''}
          </p>
          <div className="mt-3 flex flex-wrap gap-3 text-xs">
            <Link to={`/membership/receipts/${created.txnId}`} className="text-sky-700 underline">
              {t('membership.printReceipt', 'Print receipt')}
            </Link>
            <Link to="/members/register" className="text-sky-700 underline">
              {t('memberRegister.title', 'Member register')}
            </Link>
            <Link to="/membership" className="text-sky-700 underline">
              {t('membership.dashboard', 'Membership')}
            </Link>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form onSubmit={handleSubmit} className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">{t('membership.member', 'Member')}</h2>
            {error ? (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</div>
            ) : null}
            {mode === 'new' ? (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('membership.existingMember', 'Existing member (optional)')}
                  </label>
                  <SearchSelect
                    options={memberOptions}
                    value={existingMemberId}
                    onChange={setExistingMemberId}
                    placeholder={t('membership.searchMember', 'Search a member…')}
                    emptyLabel={t('membership.noMemberFound', 'No member found')}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t('membership.existingMemberHint', 'Leave empty to register a new member below.')}
                  </p>
                </div>
                {!existingMemberId ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.fullName', 'Full name')} *</label>
                      <input value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputClass} />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.phone', 'Phone')}</label>
                      <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.email', 'Email')}</label>
                      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.address', 'Address')}</label>
                      <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-medium text-slate-800">{member?.fullName ?? '—'}</p>
                <p className="text-xs text-slate-500">
                  {member?.memberCode || member?.memberId || '—'} ·{' '}
                  {relName(member?.membershipCategory) || relName(member?.membershipType) || t('membership.noCategory', 'No category')}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('membership.currentValidity', 'Current validity')}:{' '}
                  {member?.isLifetime ? t('membership.lifetime', 'Lifetime') : member?.validTo ?? '—'}
                </p>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">{t('membership.feeDetails', 'Fee')}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.category', 'Category')} *</label>
                <SearchSelect
                  options={categoryOptions}
                  value={categoryId}
                  onChange={setCategoryId}
                  placeholder={t('membership.selectCategory', 'Select a category…')}
                  emptyLabel={t('membership.noCategory', 'No category')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.paymentDate', 'Payment date')} *</label>
                <NepaliDateInput value={paymentDate} onChange={setPaymentDate} required />
                <p className="mt-1 text-[11px] text-slate-400">BS {adToBsString(paymentDate)}</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.grossFee', 'Fee amount')} *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={grossOverride !== '' ? grossOverride : resolved ? String(resolved.fee) : ''}
                  onChange={(e) => setGrossOverride(e.target.value)}
                  className={inputClass}
                  disabled={lifetime && !resolved?.fee}
                />
                {resolved && !resolved.fromCategoryFallback ? (
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t('membership.fromSchedule', 'From fee schedule effective')} {String(resolved.schedule?.effectiveFrom ?? '').slice(0, 10)}
                  </p>
                ) : resolved ? (
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t('membership.fromCategory', 'From the category default fee')}
                  </p>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.discount', 'Discount')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className={inputClass}
                />
                {discountError ? (
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-600">
                    <AlertTriangle size={11} /> {discountError}
                  </p>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.discountReason', 'Discount reason')}</label>
                <input
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  className={inputClass}
                  disabled={!discountValue}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.paymentMethod', 'Payment mode')} *</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className={inputClass}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`membership.payment.${m}`, m)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.settlementAccount', 'Cash / bank account')}</label>
                <AccountSelect
                  accounts={accountsState.docs.filter((a) => a.class === 'cash' || a.class === 'bank')}
                  value={settlementAccount}
                  onChange={setSettlementAccount}
                  placeholder={t('membership.selectAccount', 'Select account…')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.referenceNo', 'Reference no.')}</label>
                <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} className={inputClass} />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.narration', 'Narration')}</label>
                <input value={narration} onChange={(e) => setNarration(e.target.value)} className={inputClass} />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAdvancedOpen(true)}
              className="mt-3 text-xs text-sky-600 hover:underline"
            >
              {t('membership.advanced', 'Advanced: override fee / validity')}
            </button>
          </section>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || Boolean(overlapError) || Boolean(discountError)}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              <ReceiptText size={14} />
              {saving
                ? t('common.saving', 'Saving…')
                : needsApproval
                  ? t('membership.submitForApproval', 'Submit fee payment')
                  : t('membership.collectFee', 'Collect fee')}
            </button>
          </div>
        </form>

        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('membership.summary', 'Summary')}</h2>
            <dl className="mt-2 space-y-1.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('membership.grossFee', 'Fee')}</dt>
                <dd className="tabular-nums text-slate-700">{fmt(grossFee)}</dd>
              </div>
              {discountValue ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t('membership.discount', 'Discount')}</dt>
                  <dd className="tabular-nums text-rose-600">− {fmt(discountValue)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-2 border-t border-slate-100 pt-1.5">
                <dt className="font-medium text-slate-700">{t('membership.net', 'Net payable')}</dt>
                <dd className="text-base font-semibold tabular-nums text-slate-900">{fmt(netAmount)}</dd>
              </div>
            </dl>
            <div className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t('membership.validFrom', 'Valid from')}</span>
                <span className="text-slate-700">{validity.validFrom || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t('membership.validTo', 'Valid to')}</span>
                <span className="text-slate-700">
                  {validity.isLifetime ? t('membership.lifetime', 'Lifetime') : validity.validTo || '—'}
                </span>
              </div>
              {validity.isLifetime ? (
                <p className="mt-1 text-[11px] text-sky-600">{t('membership.lifetimeHint', 'No expiry; never needs renewal.')}</p>
              ) : null}
            </div>
          </div>

          {overlapError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              <p className="flex items-center gap-1 font-medium">
                <AlertTriangle size={12} /> {t('membership.overlapTitle', 'Period overlaps')}
              </p>
              <p className="mt-1">
                {t('membership.overlapHint', 'The proposed validity overlaps an approved or posted membership period.')}
              </p>
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('membership.accountingPreview', 'Accounting preview')}</h2>
            <div className="mt-2 space-y-1 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Dr · {t('membership.settlementAccount', 'Cash / bank')}</span>
                <span className="tabular-nums text-slate-700">{fmt(netAmount)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Cr · {t('membership.feeIncome', 'Membership fee income')}</span>
                <span className="tabular-nums text-slate-700">{fmt(netAmount)}</span>
              </div>
            </div>
            <p className="mt-2 flex items-start gap-1 text-[11px] text-slate-400">
              <Info size={11} className="mt-0.5 shrink-0" />
              {t(
                'membership.accountingHint',
                'The journal voucher is generated by the server when this payment is posted.',
              )}
            </p>
          </div>

          {needsApproval ? (
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-800">
              {t('membership.approvalEnabledHint', 'Approval is enabled: this payment is submitted for approval first.')}
            </div>
          ) : null}
        </aside>
      </div>

      <Drawer isOpen={advancedOpen} onClose={() => setAdvancedOpen(false)} title={t('membership.advanced', 'Advanced')}>
        <div className="space-y-3 p-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.grossFee', 'Fee amount')}</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={grossOverride}
              onChange={(e) => setGrossOverride(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.overrideReason', 'Override reason')}</label>
            <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className={inputClass} />
          </div>
          <div className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-500">
            {t('membership.overrideHint', 'Fee overrides are recorded on the transaction for the auditor.')}
          </div>
        </div>
      </Drawer>
    </div>
  )
}
