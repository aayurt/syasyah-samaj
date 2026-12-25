import { useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Account } from '../../lib/types'
import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { pushToast } from '../../lib/toast'
import AccountSelect from '../AccountSelect'
import Drawer from '../Drawer'
import { LiquidButton } from '../ui/LiquidButton'
import {
  ASSET_TYPE_LABELS,
  DEPRECIATION_CONVENTIONS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_METHODS,
  EMPTY_CATEGORY,
  NEPAL_TAX_CLASSES,
  rateForLife,
  type AssetCategoryRecord,
  type AssetType,
} from '../../lib/fixedAssetsApi'

const inputCls =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-300'
const labelCls = 'block text-xs font-medium text-slate-600 mb-1'

export interface AssetDrawerSeed {
  name?: string
  code?: string
  category?: string
  location?: string
  status?: string
  purchaseDate?: string
  purchaseCost?: number | string
  salvageValue?: number | string
  usefulLifeYears?: number | string
  assetType?: AssetType
}

interface AssetFormState {
  name: string
  code: string
  description: string
  categoryRef: string
  assetType: AssetType
  status: string
  location: string
  branch: string
  supplier: string
  invoiceNumber: string
  serialNumber: string
  purchaseDate: string
  purchaseCost: string
  salvageValue: string
  availableForUseDate: string
  depreciationStartDate: string
  openingAccumulatedDepreciation: string
  openingAsOfDate: string
  method: string
  annualRatePercent: string
  frequency: string
  convention: string
  residualPercent: string
  usefulLifeYears: string
  remainingLifeYears: string
  unitsEstimatedTotal: string
  unitsProduced: string
  unitsAlreadyDepreciated: string
  taxClass: string
  taxMethod: string
  taxRatePercent: string
  taxOpeningAccumulated: string
  assetAccount: string
  accumulatedDepreciationAccount: string
  depreciationExpenseAccount: string
  goodwillCashGeneratingUnit: string
  impairmentLoss: string
  lastImpairmentDate: string
}

const today = () => new Date().toISOString().slice(0, 10)

function emptyForm(assetType: AssetType = 'tangible'): AssetFormState {
  return {
    name: '',
    code: '',
    description: '',
    categoryRef: '',
    assetType,
    status: 'active',
    location: '',
    branch: '',
    supplier: '',
    invoiceNumber: '',
    serialNumber: '',
    purchaseDate: today(),
    purchaseCost: '',
    salvageValue: '0',
    availableForUseDate: '',
    depreciationStartDate: '',
    openingAccumulatedDepreciation: '',
    openingAsOfDate: '',
    method: 'straight-line',
    annualRatePercent: '',
    frequency: 'annual',
    convention: 'next-month',
    residualPercent: '0',
    usefulLifeYears: '5',
    remainingLifeYears: '',
    unitsEstimatedTotal: '',
    unitsProduced: '',
    unitsAlreadyDepreciated: '',
    taxClass: '',
    taxMethod: '',
    taxRatePercent: '',
    taxOpeningAccumulated: '',
    assetAccount: '',
    accumulatedDepreciationAccount: '',
    depreciationExpenseAccount: '',
    goodwillCashGeneratingUnit: '',
    impairmentLoss: '',
    lastImpairmentDate: '',
  }
}

function num(value: string): number | undefined {
  if (value.trim() === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function dateStr(value: unknown): string {
  return value ? String(value).slice(0, 10) : ''
}

function idStr(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'object') return String((value as { id?: unknown }).id ?? '')
  return String(value)
}

function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string
  hint?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint && <p className="mt-1 text-[11px] leading-snug text-slate-400">{hint}</p>}
    </div>
  )
}

function FormSection({
  title,
  subtitle,
  defaultOpen = true,
  children,
}: {
  title: string
  subtitle?: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  return (
    <details open={defaultOpen} className="rounded-lg border border-slate-200">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5">
        <div>
          <span className="text-sm font-semibold text-slate-800">{title}</span>
          {subtitle && <span className="ml-2 text-[11px] text-slate-400">{subtitle}</span>}
        </div>
        <ChevronDown size={14} className="text-slate-400" />
      </summary>
      <div className="grid grid-cols-1 gap-3 border-t border-slate-100 p-3 sm:grid-cols-2">
        {children}
      </div>
    </details>
  )
}

export interface AssetFormDrawerProps {
  open: boolean
  editingId: number | null
  seed?: AssetDrawerSeed | null
  tenantId: string
  categories: AssetCategoryRecord[]
  accounts: Account[]
  onClose: () => void
  onSaved: () => void
}

/**
 * Create/edit drawer covering the full asset policy surface: identity, dates,
 * depreciation overrides, units-of-production, tax book, GL overrides and the
 * goodwill impairment fields. Grouped into collapsible sections so the form
 * stays usable on a phone.
 */
export default function AssetFormDrawer({
  open,
  editingId,
  seed,
  tenantId,
  categories,
  accounts,
  onClose,
  onSaved,
}: AssetFormDrawerProps) {
  const t = useT()
  const [form, setForm] = useState<AssetFormState>(() => emptyForm(seed?.assetType ?? 'tangible'))
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const set = <K extends keyof AssetFormState>(key: K, value: AssetFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  // Hydrate on open. New assets take the seed/prefill; edits load the full doc
  // so fields the register response does not carry (opening balances, tax
  // class, goodwill CGU …) are not silently blanked on save.
  useEffect(() => {
    if (!open) return
    let alive = true
    setError('')
    if (editingId == null) {
      const base = emptyForm(seed?.assetType ?? 'tangible')
      setForm({
        ...base,
        name: seed?.name ?? '',
        code: seed?.code ?? '',
        category: undefined as never,
        purchaseCost: seed?.purchaseCost != null ? String(seed.purchaseCost) : '',
        salvageValue: seed?.salvageValue != null ? String(seed.salvageValue) : '0',
        usefulLifeYears:
          seed?.usefulLifeYears != null ? String(seed.usefulLifeYears) : base.usefulLifeYears,
        location: seed?.location ?? '',
        status: seed?.status ?? 'active',
        purchaseDate: seed?.purchaseDate ? dateStr(seed.purchaseDate) : today(),
      } as AssetFormState)
      return () => {
        alive = false
      }
    }
    setLoading(true)
    api<{ doc: Record<string, unknown> }>(`/fixed-assets/${editingId}`, { query: { depth: 0 } })
      .then((res) => {
        if (!alive) return
        const doc = (res.doc ?? {}) as Record<string, unknown>
        const base = emptyForm((doc.assetType as AssetType) || 'tangible')
        setForm({
          ...base,
          name: String(doc.name ?? ''),
          code: String(doc.code ?? ''),
          description: String(doc.description ?? ''),
          categoryRef: idStr(doc.categoryRef),
          assetType: (doc.assetType as AssetType) || 'tangible',
          status: String(doc.status ?? 'active'),
          location: String(doc.location ?? ''),
          branch: String(doc.branch ?? ''),
          supplier: String(doc.supplier ?? ''),
          invoiceNumber: String(doc.invoiceNumber ?? ''),
          serialNumber: String(doc.serialNumber ?? ''),
          purchaseDate: dateStr(doc.purchaseDate),
          purchaseCost: doc.purchaseCost != null ? String(doc.purchaseCost) : '',
          salvageValue: doc.salvageValue != null ? String(doc.salvageValue) : '0',
          availableForUseDate: dateStr(doc.availableForUseDate),
          depreciationStartDate: dateStr(doc.depreciationStartDate),
          openingAccumulatedDepreciation:
            doc.openingAccumulatedDepreciation != null
              ? String(doc.openingAccumulatedDepreciation)
              : '',
          openingAsOfDate: dateStr(doc.openingAsOfDate),
          method: String(doc.method ?? 'straight-line'),
          annualRatePercent: doc.annualRatePercent != null ? String(doc.annualRatePercent) : '',
          frequency: String(doc.frequency ?? 'annual'),
          convention: String(doc.convention ?? 'next-month'),
          residualPercent: doc.residualPercent != null ? String(doc.residualPercent) : '0',
          usefulLifeYears: doc.usefulLifeYears != null ? String(doc.usefulLifeYears) : '5',
          remainingLifeYears: doc.remainingLifeYears != null ? String(doc.remainingLifeYears) : '',
          unitsEstimatedTotal:
            doc.unitsEstimatedTotal != null ? String(doc.unitsEstimatedTotal) : '',
          unitsProduced: doc.unitsProduced != null ? String(doc.unitsProduced) : '',
          unitsAlreadyDepreciated:
            doc.unitsAlreadyDepreciated != null ? String(doc.unitsAlreadyDepreciated) : '',
          taxClass: String(doc.taxClass ?? ''),
          taxMethod: String(doc.taxMethod ?? ''),
          taxRatePercent: doc.taxRatePercent != null ? String(doc.taxRatePercent) : '',
          taxOpeningAccumulated:
            doc.taxOpeningAccumulated != null ? String(doc.taxOpeningAccumulated) : '',
          assetAccount: idStr(doc.assetAccount),
          accumulatedDepreciationAccount: idStr(doc.accumulatedDepreciationAccount),
          depreciationExpenseAccount: idStr(doc.depreciationExpenseAccount),
          goodwillCashGeneratingUnit: String(doc.goodwillCashGeneratingUnit ?? ''),
          impairmentLoss: doc.impairmentLoss != null ? String(doc.impairmentLoss) : '',
          lastImpairmentDate: dateStr(doc.lastImpairmentDate),
        })
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Could not load the asset.'),
      )
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [open, editingId, seed?.assetType]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedCategory = useMemo(
    () => categories.find((c) => String(c.id) === form.categoryRef),
    [categories, form.categoryRef],
  )

  const applyCategoryDefaults = (category: AssetCategoryRecord) => {
    setForm((prev) => ({
      ...prev,
      categoryRef: String(category.id),
      assetType: category.assetType,
      method: category.method,
      usefulLifeYears: String(category.usefulLifeYears || ''),
      annualRatePercent:
        category.annualRatePercent != null
          ? String(category.annualRatePercent)
          : category.usefulLifeYears > 0
            ? String(rateForLife(category.usefulLifeYears))
            : '',
      residualPercent: String(category.residualPercent ?? 0),
      frequency: category.frequency,
      convention: category.convention ?? prev.convention,
      taxClass: category.taxClass ?? prev.taxClass,
      taxRatePercent:
        category.taxRatePercent != null ? String(category.taxRatePercent) : prev.taxRatePercent,
      assetAccount: idStr(category.assetAccount) || prev.assetAccount,
      accumulatedDepreciationAccount:
        idStr(category.accumulatedAccount) || prev.accumulatedDepreciationAccount,
      depreciationExpenseAccount:
        idStr(category.expenseAccount) || prev.depreciationExpenseAccount,
    }))
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) {
      setError(t('fa.assetNameRequired', 'Asset name is required.'))
      return
    }
    setSaving(true)
    setError('')
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      code: form.code.trim() || undefined,
      description: form.description.trim() || undefined,
      assetType: form.assetType,
      status: form.status,
      location: form.location.trim() || undefined,
      branch: form.branch.trim() || undefined,
      supplier: form.supplier.trim() || undefined,
      invoiceNumber: form.invoiceNumber.trim() || undefined,
      serialNumber: form.serialNumber.trim() || undefined,
      purchaseDate: form.purchaseDate || undefined,
      purchaseCost: num(form.purchaseCost),
      salvageValue: num(form.salvageValue),
      categoryRef: form.categoryRef ? Number(form.categoryRef) : null,
      // Legacy `category` enum — the register still lists it; keep it in step
      // with the category when one is selected.
      category: selectedCategory ? selectedCategory.code : undefined,
      availableForUseDate: form.availableForUseDate || undefined,
      depreciationStartDate: form.depreciationStartDate || undefined,
      openingAccumulatedDepreciation: num(form.openingAccumulatedDepreciation),
      openingAsOfDate: form.openingAsOfDate || undefined,
      method: form.method,
      annualRatePercent: num(form.annualRatePercent),
      frequency: form.frequency,
      convention: form.convention,
      residualPercent: num(form.residualPercent),
      usefulLifeYears: num(form.usefulLifeYears),
      remainingLifeYears: num(form.remainingLifeYears),
      unitsEstimatedTotal: num(form.unitsEstimatedTotal),
      unitsProduced: num(form.unitsProduced),
      unitsAlreadyDepreciated: num(form.unitsAlreadyDepreciated),
      taxClass: form.taxClass || null,
      taxMethod: form.taxMethod || null,
      taxRatePercent: num(form.taxRatePercent),
      taxOpeningAccumulated: num(form.taxOpeningAccumulated),
      assetAccount: form.assetAccount ? Number(form.assetAccount) : null,
      accumulatedDepreciationAccount: form.accumulatedDepreciationAccount
        ? Number(form.accumulatedDepreciationAccount)
        : null,
      depreciationExpenseAccount: form.depreciationExpenseAccount
        ? Number(form.depreciationExpenseAccount)
        : null,
      goodwillCashGeneratingUnit: form.goodwillCashGeneratingUnit.trim() || undefined,
      impairmentLoss: num(form.impairmentLoss),
      lastImpairmentDate: form.lastImpairmentDate || undefined,
    }
    // Strip undefined so a PATCH never clears a field the user did not touch.
    for (const key of Object.keys(payload)) {
      if (payload[key] === undefined) delete payload[key]
    }
    try {
      if (editingId != null) {
        await api(`/fixed-assets/${editingId}`, {
          method: 'PATCH',
          body: payload,
          immediate: true,
        })
        pushToast('success', t('common.saved', 'Saved'), form.name.trim())
      } else {
        await api('/fixed-assets', {
          method: 'POST',
          body: { ...payload, ...(tenantId ? { tenant: Number(tenantId) || tenantId } : {}) },
          immediate: true,
        })
        pushToast('success', t('common.created', 'Created'), form.name.trim())
      }
      onSaved()
      onClose()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      pushToast('error', t('common.error', 'Error'), message)
    } finally {
      setSaving(false)
    }
  }

  const isGoodwill = form.assetType === 'goodwill'
  const isUnits = form.method === 'units-of-production'
  const estimatedAnnual =
    (num(form.purchaseCost) ?? 0) * ((num(form.annualRatePercent) ?? 0) / 100)

  return (
    <Drawer
      isOpen={open}
      onClose={onClose}
      title={editingId != null ? t('fixedAssets.editAsset', 'Edit asset') : t('fixedAssets.newAsset', 'New asset')}
      subtitle={t('fa.assetDrawerHint', 'Register details, depreciation policy overrides and tax book settings.')}
      width="xl"
    >
      <form onSubmit={submit} className="space-y-3" data-testid="asset-form">
        <FormSection title={t('fa.sectionIdentity', 'Asset details')}>
          <Field label={`${t('fixedAssets.name', 'Name')} *`}>
            <input
              className={inputCls}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              required
              data-testid="asset-name"
            />
          </Field>
          <Field label={t('fixedAssets.code', 'Code')}>
            <input className={inputCls} value={form.code} onChange={(e) => set('code', e.target.value)} />
          </Field>
          <Field label={t('fa.colAssetType', 'Asset type')}>
            <select
              className={inputCls}
              value={form.assetType}
              onChange={(e) => set('assetType', e.target.value as AssetType)}
            >
              {(Object.keys(ASSET_TYPE_LABELS) as AssetType[]).map((key) => (
                <option key={key} value={key}>
                  {t(`fa.assetType_${key}`, ASSET_TYPE_LABELS[key])}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('fa.category', 'Category')}
            hint={t('fa.categoryHint', 'Applies the category’s method, life, residual and accounts.')}
          >
            <select
              className={inputCls}
              value={form.categoryRef}
              onChange={(e) => {
                const category = categories.find((c) => String(c.id) === e.target.value)
                if (category) applyCategoryDefaults(category)
                else set('categoryRef', e.target.value)
              }}
            >
              <option value="">{t('fa.noCategory', '— no category —')}</option>
              {categories.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {c.name} · {ASSET_TYPE_LABELS[c.assetType] ?? c.assetType}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fixedAssets.location', 'Location')}>
            <input
              className={inputCls}
              value={form.location}
              onChange={(e) => set('location', e.target.value)}
            />
          </Field>
          <Field label={t('fa.branch', 'Branch')}>
            <input className={inputCls} value={form.branch} onChange={(e) => set('branch', e.target.value)} />
          </Field>
          <Field label={t('fa.description', 'Description')} className="sm:col-span-2">
            <input
              className={inputCls}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
            />
          </Field>
          <Field label={t('fa.status', 'Status')}>
            <select className={inputCls} value={form.status} onChange={(e) => set('status', e.target.value)}>
              <option value="active">{t('fa.statusActive', 'Active')}</option>
              <option value="disposed">{t('fixedAssets.disposed', 'Disposed')}</option>
            </select>
          </Field>
        </FormSection>

        <FormSection title={t('fa.sectionPurchase', 'Purchase & in-service dates')}>
          <Field label={t('fixedAssets.purchaseDate', 'Purchase date')}>
            <input
              type="date"
              className={inputCls}
              value={form.purchaseDate}
              onChange={(e) => set('purchaseDate', e.target.value)}
            />
          </Field>
          <Field label={t('fixedAssets.purchaseCost', 'Purchase cost')}>
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputCls}
              value={form.purchaseCost}
              onChange={(e) => set('purchaseCost', e.target.value)}
              required
            />
          </Field>
          <Field label={t('fixedAssets.salvageValue', 'Salvage value')}>
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputCls}
              value={form.salvageValue}
              onChange={(e) => set('salvageValue', e.target.value)}
            />
          </Field>
          <Field
            label={t('fa.availableForUse', 'Available for use date')}
            hint={t('fa.availableForUseHint', 'Depreciation starts on the first of the following month by default.')}
          >
            <input
              type="date"
              className={inputCls}
              value={form.availableForUseDate}
              onChange={(e) => set('availableForUseDate', e.target.value)}
            />
          </Field>
          <Field label={t('fa.depreciationStart', 'Depreciation start date')}>
            <input
              type="date"
              className={inputCls}
              value={form.depreciationStartDate}
              onChange={(e) => set('depreciationStartDate', e.target.value)}
            />
          </Field>
          <Field
            label={t('fa.openingAccumulated', 'Opening accumulated depreciation')}
            hint={t('fa.openingAccumulatedHint', 'For assets migrated mid-life; the engine continues from here.')}
          >
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputCls}
              value={form.openingAccumulatedDepreciation}
              onChange={(e) => set('openingAccumulatedDepreciation', e.target.value)}
            />
          </Field>
          <Field label={t('fa.openingAsOf', 'Opening accumulated as of')}>
            <input
              type="date"
              className={inputCls}
              value={form.openingAsOfDate}
              onChange={(e) => set('openingAsOfDate', e.target.value)}
            />
          </Field>
        </FormSection>

        <FormSection
          title={t('fa.sectionDepreciation', 'Depreciation policy (overrides)')}
          subtitle={t('fa.sectionDepreciationHint', 'Blank fields fall back to the category / company policy.')}
        >
          <Field label={t('fa.method', 'Method')}>
            <select className={inputCls} value={form.method} onChange={(e) => set('method', e.target.value)}>
              {DEPRECIATION_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(`fa.method_${m.value}`, m.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('fa.annualRate', 'Annual rate (%)')}
            hint={estimatedAnnual > 0 ? `≈ ${estimatedAnnual.toFixed(2)} / year` : undefined}
          >
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              className={inputCls}
              value={form.annualRatePercent}
              onChange={(e) => set('annualRatePercent', e.target.value)}
            />
          </Field>
          <Field label={t('fixedAssets.usefulLife', 'Useful life (years)')}>
            <input
              type="number"
              min={0}
              max={100}
              className={inputCls}
              value={form.usefulLifeYears}
              onChange={(e) => {
                const life = Number(e.target.value)
                setForm((prev) => ({
                  ...prev,
                  usefulLifeYears: e.target.value,
                  annualRatePercent:
                    prev.method === 'straight-line' && life > 0
                      ? String(rateForLife(life))
                      : prev.annualRatePercent,
                }))
              }}
            />
          </Field>
          <Field label={t('fa.residualPercent', 'Residual value (%)')}>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              className={inputCls}
              value={form.residualPercent}
              onChange={(e) => set('residualPercent', e.target.value)}
            />
          </Field>
          <Field label={t('fa.frequency', 'Frequency')}>
            <select className={inputCls} value={form.frequency} onChange={(e) => set('frequency', e.target.value)}>
              {DEPRECIATION_FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {t(`fa.frequency_${f.value}`, f.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fa.convention', 'Start convention')}>
            <select className={inputCls} value={form.convention} onChange={(e) => set('convention', e.target.value)}>
              {DEPRECIATION_CONVENTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {t(`fa.convention_${c.value}`, c.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fa.remainingLife', 'Remaining life (years)')}>
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputCls}
              value={form.remainingLifeYears}
              onChange={(e) => set('remainingLifeYears', e.target.value)}
            />
          </Field>
          {isUnits && (
            <>
              <Field label={t('fa.unitsEstimatedTotal', 'Estimated total units')}>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  value={form.unitsEstimatedTotal}
                  onChange={(e) => set('unitsEstimatedTotal', e.target.value)}
                />
              </Field>
              <Field label={t('fa.unitsProduced', 'Units produced')}>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  value={form.unitsProduced}
                  onChange={(e) => set('unitsProduced', e.target.value)}
                />
              </Field>
              <Field label={t('fa.unitsAlreadyDepreciated', 'Units already depreciated')}>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  value={form.unitsAlreadyDepreciated}
                  onChange={(e) => set('unitsAlreadyDepreciated', e.target.value)}
                />
              </Field>
            </>
          )}
        </FormSection>

        <FormSection
          title={t('fa.sectionTax', 'Tax depreciation (separate book)')}
          defaultOpen={false}
        >
          <Field label={t('fa.taxClass', 'Tax class')}>
            <select className={inputCls} value={form.taxClass} onChange={(e) => set('taxClass', e.target.value)}>
              <option value="">{t('fa.taxClassNone', '— none —')}</option>
              {NEPAL_TAX_CLASSES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} · {c.ratePercent}%
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fa.taxMethod', 'Tax method')}>
            <select className={inputCls} value={form.taxMethod} onChange={(e) => set('taxMethod', e.target.value)}>
              <option value="">{t('fa.useCompanyDefault', '— use company default —')}</option>
              <option value="declining-balance">{t('fa.taxMethodDeclining', 'Declining balance (WDV)')}</option>
              <option value="straight-line">{t('fa.taxMethodStraight', 'Straight line')}</option>
            </select>
          </Field>
          <Field label={t('fa.taxRate', 'Tax rate (%)')}>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              className={inputCls}
              value={form.taxRatePercent}
              onChange={(e) => set('taxRatePercent', e.target.value)}
            />
          </Field>
          <Field label={t('fa.taxOpeningAccumulated', 'Tax opening accumulated')}>
            <input
              type="number"
              min={0}
              step="0.01"
              className={inputCls}
              value={form.taxOpeningAccumulated}
              onChange={(e) => set('taxOpeningAccumulated', e.target.value)}
            />
          </Field>
        </FormSection>

        <FormSection title={t('fa.sectionGl', 'GL account overrides')} defaultOpen={false}>
          <Field label={t('fa.accountAsset', 'Asset cost account')}>
            <AccountSelect
              accounts={accounts}
              value={form.assetAccount}
              onChange={(v) => set('assetAccount', v)}
              types={['asset']}
              postingOnly
            />
          </Field>
          <Field label={t('fa.accountAccumulated', 'Accumulated depreciation account')}>
            <AccountSelect
              accounts={accounts}
              value={form.accumulatedDepreciationAccount}
              onChange={(v) => set('accumulatedDepreciationAccount', v)}
              types={['asset']}
              postingOnly
            />
          </Field>
          <Field label={t('fa.accountExpense', 'Depreciation expense account')}>
            <AccountSelect
              accounts={accounts}
              value={form.depreciationExpenseAccount}
              onChange={(v) => set('depreciationExpenseAccount', v)}
              types={['expense']}
              postingOnly
            />
          </Field>
        </FormSection>

        <FormSection title={t('fa.sectionVendor', 'Supplier & document')} defaultOpen={false}>
          <Field label={t('fa.supplier', 'Supplier')}>
            <input className={inputCls} value={form.supplier} onChange={(e) => set('supplier', e.target.value)} />
          </Field>
          <Field label={t('fa.invoiceNumber', 'Invoice number')}>
            <input
              className={inputCls}
              value={form.invoiceNumber}
              onChange={(e) => set('invoiceNumber', e.target.value)}
            />
          </Field>
          <Field label={t('fa.serialNumber', 'Serial number')}>
            <input
              className={inputCls}
              value={form.serialNumber}
              onChange={(e) => set('serialNumber', e.target.value)}
            />
          </Field>
        </FormSection>

        {isGoodwill && (
          <FormSection title={t('fa.sectionGoodwill', 'Goodwill impairment')} defaultOpen>
            <Field
              label={t('fa.cashGeneratingUnit', 'Cash-generating unit')}
              hint={t('fa.cashGeneratingUnitHint', 'The CGU goodwill is tested against.')}
            >
              <input
                className={inputCls}
                value={form.goodwillCashGeneratingUnit}
                onChange={(e) => set('goodwillCashGeneratingUnit', e.target.value)}
              />
            </Field>
            <Field label={t('fa.impairmentLoss', 'Impairment loss to date')}>
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputCls}
                value={form.impairmentLoss}
                onChange={(e) => set('impairmentLoss', e.target.value)}
              />
            </Field>
            <Field label={t('fa.lastImpairmentDate', 'Last impairment test date')}>
              <input
                type="date"
                className={inputCls}
                value={form.lastImpairmentDate}
                onChange={(e) => set('lastImpairmentDate', e.target.value)}
              />
            </Field>
          </FormSection>
        )}

        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}
        {loading && <p className="text-xs text-slate-400">{t('common.loading', 'Loading…')}</p>}

        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 bg-white pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-2 text-sm text-slate-500 hover:bg-slate-100"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <LiquidButton
            variant="accent"
            size="sm"
            type="submit"
            disabled={saving || loading}
            data-testid="asset-form-submit"
          >
            {saving
              ? t('common.saving', 'Saving…')
              : editingId != null
                ? t('common.save', 'Save')
                : t('common.create', 'Create')}
          </LiquidButton>
        </div>
      </form>
    </Drawer>
  )
}

export { EMPTY_CATEGORY }
