/* ================================================================
 * Donation entry form — monetary vs in-kind, restricted funds and the
 * fixed-asset / inventory / service branches, with a live accounting
 * preview. Creates a `donation-receipt` document; posting is done from the
 * detail page through the documented document lifecycle.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, ImagePlus, Info, Paperclip } from 'lucide-react'
import { API_BASE } from '../lib/base'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { adToBsString, todayAD } from '../lib/nepaliDate'
import type { Account, BillingSettings, Item, Party } from '../lib/types'
import {
  type FundRecord,
  DONATION_CATEGORIES,
  DONATION_PAYMENT_METHODS,
  DONATION_RESTRICTIONS,
  IN_KIND_CATEGORIES,
  buildDonationBody,
  donationFieldVisibility,
  draftTotal,
  relId,
  toDonor,
  validateDonationDraft,
  type DonationCategory,
  type DonationDraft,
  type DonationPaymentMethod,
  type DonationRestriction,
  type DonationType,
  type InKindCategory,
} from '../lib/donations'
import NepaliDateInput from '../components/NepaliDateInput'
import SearchSelect from '../components/SearchSelect'
import AccountSelect from '../components/AccountSelect'

function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="mb-1 block text-xs font-medium text-slate-600">
      {children}
      {required ? <span className="ml-0.5 text-rose-500">*</span> : null}
    </label>
  )
}

const inputClass =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none'
function errorClass(hasError: boolean): string {
  return hasError ? 'border-rose-400 focus:border-rose-500' : ''
}

export default function DonationForm() {
  const navigate = useNavigate()
  const t = useT()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')

  const donorsState = useCachedList<Party>('parties', {
    where: JSON.stringify({ donor: { equals: true } }),
    sort: 'name',
    limit: 1000,
    ...tenantQuery,
  })
  const fundsState = useCachedList<FundRecord>('funds', {
    sort: 'name',
    limit: 500,
    ...tenantQuery,
  })
  const accountsState = useCachedList<Account>('gl-accounts', {
    sort: 'code',
    limit: 2000,
    ...tenantQuery,
  })
  const itemsState = useCachedList<Item>('items', {
    sort: 'name',
    limit: 2000,
    ...tenantQuery,
  })

  const [draft, setDraft] = useState<DonationDraft>(() => ({
    donorId: '',
    date: todayAD(),
    dateBs: adToBsString(todayAD()),
    type: 'monetary',
    category: 'individual',
    restriction: 'unrestricted',
    fundId: '',
    projectRef: '',
    programRef: '',
    purpose: '',
    narration: '',
    paymentMethod: 'cash',
    settlementAccount: '',
    amount: '',
    referenceNo: '',
    inKindCategory: '',
    inKindItemId: '',
    inKindDescription: '',
    inKindQty: '1',
    inKindUnit: '',
    inKindUnitValuation: '',
    inKindValuationMethod: '',
    inKindEvidenceId: '',
    inKindWarehouse: '',
    assetCategory: '',
    usefulLifeYears: '',
    residualValue: '',
  }))
  const [errors, setErrors] = useState<ReturnType<typeof validateDonationDraft>>({})
  const [submitError, setSubmitError] = useState('')
  const [saving, setSaving] = useState(false)
  const [evidence, setEvidence] = useState<{ id: number; url: string; name: string } | null>(null)
  const [uploading, setUploading] = useState(false)

  const set = <K extends keyof DonationDraft>(key: K, value: DonationDraft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }))

  const visibility = useMemo(
    () => donationFieldVisibility(draft.type, draft.inKindCategory, draft.restriction),
    [draft.type, draft.inKindCategory, draft.restriction],
  )
  const total = draftTotal(draft)

  const donorOptions = useMemo(
    () =>
      donorsState.docs.map((p) => {
        const donor = toDonor(p)
        return {
          value: String(p.id),
          label: donor.name,
          sublabel: donor.donorCode,
          badge: donor.donorType,
        }
      }),
    [donorsState.docs],
  )
  const fundOptions = useMemo(
    () => fundsState.docs.map((f) => ({ value: String(f.id), label: f.name, sublabel: f.code })),
    [fundsState.docs],
  )
  const itemOptions = useMemo(
    () =>
      itemsState.docs.map((i) => ({
        value: String(i.id),
        label: i.name,
        sublabel: i.code,
      })),
    [itemsState.docs],
  )
  const settlementAccounts = useMemo(
    () => accountsState.docs.filter((a) => a.class === 'cash' || a.class === 'bank'),
    [accountsState.docs],
  )

  const cashAccountId = useMemo(() => {
    if (draft.settlementAccount) return draft.settlementAccount
    const cash = relId(settings?.cashAccount)
    return cash ?? ''
  }, [draft.settlementAccount, settings?.cashAccount])

  const donationAccountId = useMemo(() => relId(settings?.donationAccount) ?? '', [settings?.donationAccount])
  const donationAccountName = useMemo(() => {
    const holder = accountsState.docs.find((a) => String(a.id) === donationAccountId)
    return holder ? `${holder.code ?? ''} ${holder.name}`.trim() : t('donations.donationIncome', 'Donation income')
  }, [accountsState.docs, donationAccountId, t])
  const settlementName = useMemo(() => {
    const holder = accountsState.docs.find((a) => String(a.id) === cashAccountId)
    return holder ? `${holder.code ?? ''} ${holder.name}`.trim() : t('donations.cashBank', 'Cash / Bank')
  }, [accountsState.docs, cashAccountId, t])

  const uploadEvidence = async (file: File) => {
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('alt', file.name || 'Donation valuation evidence')
      const res = await fetch(`${API_BASE}/api/media`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
      const data = (await res.json()) as { doc: { id: number; url: string } }
      setEvidence({ id: data.doc.id, url: data.doc.url, name: file.name })
      set('inKindEvidenceId', String(data.doc.id))
      pushToast('success', t('donations.evidenceUploaded', 'Valuation evidence uploaded'))
    } catch (err) {
      pushToast(
        'error',
        t('donations.uploadFailed', 'Upload failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setUploading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const nextErrors = validateDonationDraft(draft)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      setSubmitError(t('donations.fixErrors', 'Please fix the highlighted fields.'))
      return
    }
    setSaving(true)
    setSubmitError('')
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `don-${Date.now()}-${Math.random().toString(16).slice(2)}`
      const body = buildDonationBody(draft, {
        idempotencyKey,
        tenantId: tenantId ?? undefined,
        dateBs: draft.date ? adToBsString(draft.date) : undefined,
      })
      const res = await api<{ doc: { id: number } }>('/documents', { method: 'POST', body })
      const id = res?.doc?.id
      pushToast('success', t('donations.created', 'Donation receipt created'))
      navigate(id != null ? `/donations/${id}` : '/donations')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t('donations.saveFailed', 'Could not save donation.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => navigate('/donations')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {t('donations.backToRegister', 'Donations')}
        </button>
        <h1 className="text-lg font-semibold text-slate-800">{t('donations.newDonation', 'New donation')}</h1>
        <div className="w-24" />
      </div>

      {submitError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {submitError}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {/* Donor + date */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">
              {t('donations.donorSection', 'Donor & receipt')}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label required>{t('donations.donor', 'Donor')}</Label>
                <SearchSelect
                  options={donorOptions}
                  value={draft.donorId}
                  onChange={(v) => set('donorId', v)}
                  placeholder={t('donations.selectDonor', 'Select donor…')}
                  emptyLabel={t('donations.noDonor', 'No donor found')}
                />
                {errors.donorId ? (
                  <p className="mt-1 text-[11px] text-rose-600">{t('validation.required', 'Required')}</p>
                ) : null}
                <button
                  type="button"
                  onClick={() => navigate('/donors')}
                  className="mt-1 text-[11px] font-medium text-sky-600 hover:underline"
                >
                  {t('donations.manageDonors', 'Manage donors')}
                </button>
              </div>
              <div>
                <Label required>{t('common.date', 'Date (AD)')}</Label>
                <NepaliDateInput
                  value={draft.date}
                  onChange={(v) => {
                    set('date', v)
                    set('dateBs', v ? adToBsString(v) : '')
                  }}
                  required
                />
                {draft.date ? (
                  <p className="mt-1 text-[11px] text-slate-400">
                    BS {draft.dateBs || adToBsString(draft.date)}
                  </p>
                ) : null}
              </div>
              <div>
                <Label>{t('donations.donationType', 'Donation type')}</Label>
                <div className="flex gap-2">
                  {(['monetary', 'in-kind'] as DonationType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => set('type', type)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-sm ${
                        draft.type === type
                          ? 'border-slate-800 bg-slate-800 text-white'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {t(`donations.type.${type}`, type)}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label>{t('donations.donorCategory', 'Donor category')}</Label>
                <select
                  value={draft.category}
                  onChange={(e) => set('category', e.target.value as DonationCategory)}
                  className={inputClass}
                >
                  {DONATION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`donations.category.${c}`, c)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-3">
              <Label>{t('common.narration', 'Narration / remarks')}</Label>
              <textarea
                value={draft.narration}
                onChange={(e) => set('narration', e.target.value)}
                rows={2}
                className={inputClass}
                placeholder={t('donations.narrationPlaceholder', 'Purpose or notes for the receipt…')}
              />
            </div>
          </section>

          {/* Monetary */}
          {visibility.showPayment ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-700">
                {t('donations.paymentSection', 'Receipt amounts')}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label required>{t('donations.amount', 'Amount (NPR)')}</Label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.amount}
                    onChange={(e) => set('amount', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.amount))}`}
                    placeholder="0.00"
                  />
                  {errors.amount ? (
                    <p className="mt-1 text-[11px] text-rose-600">{t('validation.positive', 'Must be greater than zero')}</p>
                  ) : null}
                </div>
                <div>
                  <Label required>{t('donations.paymentMethod', 'Payment mode')}</Label>
                  <select
                    value={draft.paymentMethod}
                    onChange={(e) => set('paymentMethod', e.target.value as DonationPaymentMethod)}
                    className={`${inputClass} ${errorClass(Boolean(errors.paymentMethod))}`}
                  >
                    <option value="">{t('donations.selectMode', 'Select…')}</option>
                    {DONATION_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`donations.payment.${m}`, m)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label required={draft.paymentMethod !== 'cash'}>
                    {t('donations.settlementAccount', 'Cash / Bank account')}
                  </Label>
                  <AccountSelect
                    accounts={settlementAccounts}
                    value={draft.settlementAccount || cashAccountId}
                    onChange={(v) => set('settlementAccount', v)}
                    placeholder={t('donations.selectAccount', 'Select account…')}
                  />
                  {errors.settlementAccount ? (
                    <p className="mt-1 text-[11px] text-rose-600">{t('validation.required', 'Required')}</p>
                  ) : null}
                </div>
                <div>
                  <Label required={draft.paymentMethod === 'cheque'}>
                    {t('donations.referenceNo', 'Reference / cheque no.')}
                  </Label>
                  <input
                    value={draft.referenceNo}
                    onChange={(e) => set('referenceNo', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.referenceNo))}`}
                    placeholder={t('donations.referencePlaceholder', 'Transaction or cheque reference')}
                  />
                </div>
              </div>
            </section>
          ) : null}

          {/* In-kind */}
          {visibility.showInKind ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-700">
                {t('donations.inKindSection', 'In-kind contribution')}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label required>{t('donations.inKindCategory', 'Contribution category')}</Label>
                  <select
                    value={draft.inKindCategory}
                    onChange={(e) => set('inKindCategory', e.target.value as InKindCategory)}
                    className={`${inputClass} ${errorClass(Boolean(errors.inKindCategory))}`}
                  >
                    <option value="">{t('donations.selectCategory', 'Select…')}</option>
                    {IN_KIND_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`donations.inKind.${c}`, c)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label required>{t('donations.inKindDescription', 'Description')}</Label>
                  <input
                    value={draft.inKindDescription}
                    onChange={(e) => set('inKindDescription', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.inKindDescription))}`}
                    placeholder={t('donations.inKindDescriptionPlaceholder', 'e.g. Ultrasound machine, 500 notebooks')}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <Label required>{t('donations.qty', 'Qty')}</Label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={draft.inKindQty}
                      onChange={(e) => set('inKindQty', e.target.value)}
                      className={`${inputClass} ${errorClass(Boolean(errors.inKindQty))}`}
                    />
                  </div>
                  <div>
                    <Label>{t('donations.unit', 'Unit')}</Label>
                    <input
                      value={draft.inKindUnit}
                      onChange={(e) => set('inKindUnit', e.target.value)}
                      className={inputClass}
                      placeholder="pcs"
                    />
                  </div>
                  <div>
                    <Label required>{t('donations.unitValuation', 'Unit value')}</Label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={draft.inKindUnitValuation}
                      onChange={(e) => set('inKindUnitValuation', e.target.value)}
                      className={`${inputClass} ${errorClass(Boolean(errors.inKindUnitValuation))}`}
                    />
                  </div>
                </div>
                <div>
                  <Label required>{t('donations.valuationMethod', 'Valuation method')}</Label>
                  <select
                    value={draft.inKindValuationMethod}
                    onChange={(e) => set('inKindValuationMethod', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.inKindValuationMethod))}`}
                  >
                    <option value="">{t('donations.selectMethod', 'Select method…')}</option>
                    <option value="market">{t('donations.method.market', 'Market value')}</option>
                    <option value="invoice">{t('donations.method.invoice', 'Invoice value')}</option>
                    <option value="declared">{t('donations.method.declared', 'Donor declared')}</option>
                    <option value="independent">{t('donations.method.independent', 'Independent valuation')}</option>
                    <option value="na">{t('donations.method.na', 'Not applicable (service)')}</option>
                  </select>
                </div>

                {visibility.showInKindItem ? (
                  <>
                    <div>
                      <Label required>{t('donations.inventoryItem', 'Inventory item')}</Label>
                      <SearchSelect
                        options={itemOptions}
                        value={draft.inKindItemId}
                        onChange={(v) => set('inKindItemId', v)}
                        placeholder={t('donations.selectItem', 'Select item…')}
                        emptyLabel={t('donations.noItem', 'No item found')}
                      />
                    </div>
                    <div>
                      <Label>{t('donations.warehouse', 'Warehouse / location')}</Label>
                      <input
                        value={draft.inKindWarehouse}
                        onChange={(e) => set('inKindWarehouse', e.target.value)}
                        className={inputClass}
                      />
                    </div>
                  </>
                ) : null}

                {visibility.showFixedAsset ? (
                  <>
                    <div>
                      <Label required>{t('donations.assetCategory', 'Asset category')}</Label>
                      <input
                        value={draft.assetCategory}
                        onChange={(e) => set('assetCategory', e.target.value)}
                        className={`${inputClass} ${errorClass(Boolean(errors.assetCategory))}`}
                        placeholder={t('donations.assetCategoryPlaceholder', 'e.g. medical-equipment')}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label required>{t('donations.usefulLife', 'Useful life (years)')}</Label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={draft.usefulLifeYears}
                          onChange={(e) => set('usefulLifeYears', e.target.value)}
                          className={`${inputClass} ${errorClass(Boolean(errors.usefulLifeYears))}`}
                        />
                      </div>
                      <div>
                        <Label>{t('donations.residualValue', 'Residual value')}</Label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={draft.residualValue}
                          onChange={(e) => set('residualValue', e.target.value)}
                          className={`${inputClass} ${errorClass(Boolean(errors.residualValue))}`}
                        />
                      </div>
                    </div>
                  </>
                ) : null}

                <div className="sm:col-span-2">
                  <Label>{t('donations.evidence', 'Valuation evidence / document')}</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">
                      {uploading ? <Paperclip size={14} className="animate-pulse" /> : <ImagePlus size={14} />}
                      {evidence ? t('donations.replaceEvidence', 'Replace file') : t('donations.uploadEvidence', 'Upload file')}
                      <input
                        type="file"
                        className="hidden"
                        accept="image/*,application/pdf"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) void uploadEvidence(file)
                          e.target.value = ''
                        }}
                      />
                    </label>
                    {evidence ? (
                      <a
                        href={evidence.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-sky-600 hover:underline"
                      >
                        {evidence.name}
                      </a>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {t('donations.evidenceHint', 'Photo or appraisal PDF supporting the valuation.')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {/* Restriction */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">
              {t('donations.restrictionSection', 'Restriction & fund')}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>{t('donations.restriction', 'Restriction')}</Label>
                <select
                  value={draft.restriction}
                  onChange={(e) => set('restriction', e.target.value as DonationRestriction)}
                  className={inputClass}
                >
                  {DONATION_RESTRICTIONS.map((r) => (
                    <option key={r} value={r}>
                      {t(`donations.restriction.${r}`, r)}
                    </option>
                  ))}
                </select>
              </div>
              {visibility.showRestriction ? (
                <div>
                  <Label required>{t('donations.fund', 'Restricted fund')}</Label>
                  <SearchSelect
                    options={fundOptions}
                    value={draft.fundId}
                    onChange={(v) => set('fundId', v)}
                    placeholder={t('donations.selectFund', 'Select fund…')}
                    emptyLabel={t('donations.noFund', 'No fund found')}
                  />
                  {errors.fundId ? (
                    <p className="mt-1 text-[11px] text-rose-600">{t('validation.required', 'Required')}</p>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 p-3 text-[11px] text-slate-500">
                  {t(
                    'donations.unrestrictedHint',
                    'Unrestricted gifts post straight to donation income. Choose a restriction to route them through a fund.',
                  )}
                </div>
              )}
              {visibility.showProject ? (
                <div>
                  <Label required>{t('donations.projectRef', 'Project reference')}</Label>
                  <input
                    value={draft.projectRef}
                    onChange={(e) => set('projectRef', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.projectRef))}`}
                  />
                </div>
              ) : null}
              {visibility.showProgram ? (
                <div>
                  <Label required>{t('donations.programRef', 'Program reference')}</Label>
                  <input
                    value={draft.programRef}
                    onChange={(e) => set('programRef', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.programRef))}`}
                  />
                </div>
              ) : null}
              {visibility.showPurpose ? (
                <div className="sm:col-span-2">
                  <Label required={draft.restriction !== 'endowment'}>
                    {t('donations.purpose', 'Restricted purpose')}
                  </Label>
                  <input
                    value={draft.purpose}
                    onChange={(e) => set('purpose', e.target.value)}
                    className={`${inputClass} ${errorClass(Boolean(errors.purpose))}`}
                    placeholder={t('donations.purposePlaceholder', 'e.g. Scholarship fund for girls')}
                  />
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {/* Summary */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('donations.summary', 'Summary')}</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('donations.donor', 'Donor')}</dt>
                <dd className="max-w-[60%] truncate text-right font-medium text-slate-700">
                  {donorOptions.find((o) => o.value === draft.donorId)?.label || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('common.date', 'Date')}</dt>
                <dd className="text-slate-700">{draft.date || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('donations.donationType', 'Type')}</dt>
                <dd className="capitalize text-slate-700">{draft.type}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('donations.restriction', 'Restriction')}</dt>
                <dd className="capitalize text-slate-700">{draft.restriction}</dd>
              </div>
              <div className="flex justify-between gap-2 border-t border-slate-100 pt-2">
                <dt className="font-medium text-slate-600">{t('donations.total', 'Total value')}</dt>
                <dd className="text-base font-semibold tabular-nums text-slate-900">{fmt(total)}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
              <Info size={14} className="text-slate-400" />
              {t('donations.accountingPreview', 'Accounting preview')}
            </h2>
            <p className="mt-1 text-[11px] text-slate-400">
              {t(
                'donations.accountingPreviewHint',
                'Draft only — the journal is created when the receipt is posted.',
              )}
            </p>
            <div className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">
                  Dr · {settlementName}
                </span>
                <span className="tabular-nums text-slate-700">{fmt(total)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">
                  Cr · {draft.restriction !== 'unrestricted' && draft.fundId
                    ? fundOptions.find((f) => f.value === draft.fundId)?.label || t('donations.fundLiability', 'Fund liability')
                    : donationAccountName}
                </span>
                <span className="tabular-nums text-slate-700">{fmt(total)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 font-medium">
                <span className="flex items-center gap-1 text-slate-500">
                  <Check size={12} className="text-emerald-500" />
                  {t('donations.balanced', 'Balanced')}
                </span>
                <span className="tabular-nums text-slate-700">{fmt(total - total)}</span>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => navigate('/donations')}
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-lg bg-slate-800 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {saving ? t('common.saving', 'Saving…') : t('donations.create', 'Create receipt')}
            </button>
          </div>
        </aside>
      </form>
    </div>
  )
}
