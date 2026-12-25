import { useCallback, useEffect, useMemo, useState } from 'react'
import { Boxes, Pencil, Plus, RefreshCw, Sparkles, Tag } from 'lucide-react'
import type { Account } from '../../lib/types'
import { useT } from '../../lib/i18n'
import { pushToast } from '../../lib/toast'
import AccountSelect from '../AccountSelect'
import Drawer from '../Drawer'
import { LiquidButton } from '../ui/LiquidButton'
import {
  ASSET_TYPE_LABELS,
  DEFAULT_ASSET_CATEGORIES,
  DEPRECIATION_CONVENTIONS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_METHODS,
  EMPTY_CATEGORY,
  assetTypeLabel,
  createAssetCategory,
  fetchAssetCategories,
  methodLabel,
  rateForLife,
  seedDefaultAssetCategories,
  updateAssetCategory,
  type AssetCategoryInput,
  type AssetCategoryRecord,
  type AssetType,
  type DepreciationConvention,
  type DepreciationFrequency,
  type DepreciationMethod,
} from '../../lib/fixedAssetsApi'

const inputCls =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-300'
const labelCls = 'block text-xs font-medium text-slate-600 mb-1'

function Field({
  label,
  children,
  className,
}: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <span className={labelCls}>{label}</span>
      {children}
    </div>
  )
}

function accountId(value: AssetCategoryRecord['assetAccount']): number | null {
  if (value == null) return null
  return typeof value === 'object' ? value.id : value
}

export interface AssetCategoryManagerProps {
  tenantId: string
  accounts: Account[]
}

/**
 * Categories give the register its default method, life, residual and GL
 * accounts. Seeding is idempotent server-side (matched on `code`), so the
 * button is safe to press again after edits.
 */
export default function AssetCategoryManager({ tenantId, accounts }: AssetCategoryManagerProps) {
  const t = useT()
  const [categories, setCategories] = useState<AssetCategoryRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [seedBusy, setSeedBusy] = useState(false)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<AssetCategoryRecord | null>(null)
  const [form, setForm] = useState<AssetCategoryInput>(EMPTY_CATEGORY)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    if (!tenantId) return
    setLoading(true)
    setError('')
    try {
      setCategories(await fetchAssetCategories(tenantId))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    void load()
  }, [load])

  const seed = async () => {
    setSeedBusy(true)
    setError('')
    try {
      const res = await seedDefaultAssetCategories(tenantId)
      pushToast(
        'success',
        t('fa.categoriesSeeded', 'Default categories seeded'),
        t('fa.categoriesSeededDetail', '{created} created · {total} total').replace(
          '{created}',
          String(res.created ?? 0),
        ).replace('{total}', String(res.total ?? 0)),
      )
      await load()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      pushToast('error', t('common.error', 'Error'), message)
    } finally {
      setSeedBusy(false)
    }
  }

  const openCreate = () => {
    setEditing(null)
    setForm({ ...EMPTY_CATEGORY })
    setFormError('')
    setDrawerOpen(true)
  }

  const openEdit = (category: AssetCategoryRecord) => {
    setEditing(category)
    setForm({
      code: category.code,
      name: category.name,
      assetType: category.assetType,
      method: category.method,
      usefulLifeYears: category.usefulLifeYears,
      annualRatePercent: category.annualRatePercent,
      residualPercent: category.residualPercent,
      frequency: category.frequency,
      convention: category.convention ?? 'next-month',
      taxClass: category.taxClass ?? null,
      taxRatePercent: category.taxRatePercent ?? null,
      description: category.description ?? '',
      active: category.active !== false,
      assetAccount: accountId(category.assetAccount),
      accumulatedAccount: accountId(category.accumulatedAccount),
      expenseAccount: accountId(category.expenseAccount),
    })
    setFormError('')
    setDrawerOpen(true)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.code.trim()) {
      setFormError(t('fa.categoryNameCodeRequired', 'Name and code are required.'))
      return
    }
    setSaving(true)
    setFormError('')
    try {
      if (editing) {
        await updateAssetCategory(editing.id, form)
        pushToast('success', t('fa.categoryUpdated', 'Category updated'), form.name)
      } else {
        await createAssetCategory(tenantId, form)
        pushToast('success', t('fa.categoryCreated', 'Category created'), form.name)
      }
      setDrawerOpen(false)
      await load()
      window.dispatchEvent(new Event('fixed-assets-categories-changed'))
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      setFormError(message)
      pushToast('error', t('common.error', 'Error'), message)
    } finally {
      setSaving(false)
    }
  }

  const categoriesByType = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of categories) counts[c.assetType] = (counts[c.assetType] ?? 0) + 1
    return counts
  }, [categories])

  return (
    <div className="space-y-3" data-testid="asset-category-manager">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Boxes size={16} />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-800">
              {t('fa.categoriesTitle', 'Asset categories')}
            </h3>
            <p className="text-xs text-slate-500">
              {t(
                'fa.categoriesSubtitle',
                'Defaults applied when an asset is created from a category: method, useful life, residual value, frequency and GL accounts.',
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh', 'Refresh')}
          </button>
          {categories.length === 0 && !loading && (
            <LiquidButton
              variant="secondary"
              size="sm"
              onClick={() => void seed()}
              disabled={seedBusy}
              data-testid="seed-categories"
            >
              <Sparkles size={13} />
              {seedBusy
                ? t('fa.seeding', 'Seeding…')
                : t('fa.seedDefaults', 'Seed default categories')}
            </LiquidButton>
          )}
          <LiquidButton variant="outline" size="sm" onClick={openCreate}>
            <Plus size={13} />
            {t('fa.newCategory', 'New category')}
          </LiquidButton>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {loading && categories.length === 0 ? (
        <p className="rounded-md border border-slate-200 bg-white px-3 py-6 text-center text-xs text-slate-500">
          {t('common.loading', 'Loading…')}
        </p>
      ) : categories.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-4 py-8 text-center">
          <Tag size={22} className="mx-auto mb-2 text-slate-400" />
          <p className="text-sm font-medium text-slate-700">
            {t('fa.categoriesEmpty', 'No asset categories yet')}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
            {t(
              'fa.categoriesEmptyHint',
              'Seed the standard categories (land, buildings, plant, office equipment, computers, vehicles, intangibles and goodwill) or create your own.',
            )}
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <LiquidButton
              variant="secondary"
              size="sm"
              onClick={() => void seed()}
              disabled={seedBusy}
            >
              <Sparkles size={13} />
              {seedBusy
                ? t('fa.seeding', 'Seeding…')
                : t('fa.seedDefaults', 'Seed default categories')}
            </LiquidButton>
            <LiquidButton variant="outline" size="sm" onClick={openCreate}>
              <Plus size={13} />
              {t('fa.newCategory', 'New category')}
            </LiquidButton>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('fa.colCode', 'Code')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.colName', 'Name')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.colAssetType', 'Type')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.colMethod', 'Method')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('fa.colLife', 'Life (yrs)')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('fa.colRate', 'Rate %')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('fa.colResidual', 'Residual %')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.colFrequency', 'Frequency')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.colTaxClass', 'Tax class')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={String(c.id)} className="border-t border-slate-100 hover:bg-slate-50/60">
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{c.code}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">{c.name}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {t(`fa.assetType_${c.assetType}`, ASSET_TYPE_LABELS[c.assetType] ?? c.assetType)}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{methodLabel(c.method)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">{c.usefulLifeYears || '—'}</td>
                  <td className="px-3 py-2 text-right text-slate-600">
                    {c.annualRatePercent == null ? '—' : c.annualRatePercent}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-600">{c.residualPercent}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {DEPRECIATION_FREQUENCIES.find((f) => f.value === c.frequency)?.label ?? c.frequency}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {c.taxClass ? `${c.taxClass}${c.taxRatePercent != null ? ` · ${c.taxRatePercent}%` : ''}` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                    >
                      <Pencil size={12} />
                      {t('common.edit', 'Edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
            {t('fa.categoryCounts', '{total} categories · {tangible} tangible · {intangible} intangible · {goodwill} goodwill')
              .replace('{total}', String(categories.length))
              .replace('{tangible}', String(categoriesByType.tangible ?? 0))
              .replace('{intangible}', String(categoriesByType.intangible ?? 0))
              .replace('{goodwill}', String(categoriesByType.goodwill ?? 0))}
          </p>
        </div>
      )}

      <Drawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={
          editing
            ? t('fa.editCategory', 'Edit category')
            : t('fa.newCategory', 'New category')
        }
        subtitle={t('fa.categoryDrawerHint', 'Defaults for assets filed under this category.')}
        width="wide"
      >
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('fa.colName', 'Name')}>
              <input
                className={inputCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field label={t('fa.colCode', 'Code')}>
              <input
                className={inputCls}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. office-equipment"
                required
              />
            </Field>
            <Field label={t('fa.colAssetType', 'Asset type')}>
              <select
                className={inputCls}
                value={form.assetType}
                onChange={(e) => setForm({ ...form, assetType: e.target.value as AssetType })}
              >
                {(Object.keys(ASSET_TYPE_LABELS) as AssetType[]).map((key) => (
                  <option key={key} value={key}>
                    {t(`fa.assetType_${key}`, ASSET_TYPE_LABELS[key])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('fa.colMethod', 'Method')}>
              <select
                className={inputCls}
                value={form.method}
                onChange={(e) => {
                  const method = e.target.value as DepreciationMethod
                  setForm((prev) => {
                    const life = prev.usefulLifeYears
                    return {
                      ...prev,
                      method,
                      annualRatePercent:
                        method === 'straight-line' && life > 0 ? rateForLife(life) : prev.annualRatePercent,
                    }
                  })
                }}
              >
                {DEPRECIATION_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {t(`fa.method_${m.value}`, m.label)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('fa.colLife', 'Useful life (years)')}>
              <input
                type="number"
                min={0}
                max={100}
                className={inputCls}
                value={form.usefulLifeYears}
                onChange={(e) => {
                  const life = Number(e.target.value)
                  setForm({
                    ...form,
                    usefulLifeYears: life,
                    annualRatePercent:
                      form.method === 'straight-line' && life > 0
                        ? rateForLife(life)
                        : form.annualRatePercent,
                  })
                }}
              />
            </Field>
            <Field label={t('fa.colRate', 'Annual rate (%)')}>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                className={inputCls}
                value={form.annualRatePercent ?? ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    annualRatePercent: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              />
            </Field>
            <Field label={t('fa.colResidual', 'Residual value (%)')}>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                className={inputCls}
                value={form.residualPercent}
                onChange={(e) => setForm({ ...form, residualPercent: Number(e.target.value) })}
              />
            </Field>
            <Field label={t('fa.colFrequency', 'Frequency')}>
              <select
                className={inputCls}
                value={form.frequency}
                onChange={(e) =>
                  setForm({ ...form, frequency: e.target.value as DepreciationFrequency })
                }
              >
                {DEPRECIATION_FREQUENCIES.map((f) => (
                  <option key={f.value} value={f.value}>
                    {t(`fa.frequency_${f.value}`, f.label)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('fa.convention', 'Start convention')}>
              <select
                className={inputCls}
                value={form.convention ?? 'next-month'}
                onChange={(e) =>
                  setForm({ ...form, convention: e.target.value as DepreciationConvention })
                }
              >
                {DEPRECIATION_CONVENTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {t(`fa.convention_${c.value}`, c.label)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('fa.colTaxClass', 'Tax class')}>
              <select
                className={inputCls}
                value={form.taxClass ?? ''}
                onChange={(e) => setForm({ ...form, taxClass: e.target.value || null })}
              >
                <option value="">{t('fa.taxClassNone', '— none —')}</option>
                {DEFAULT_ASSET_CATEGORIES.length > 0 &&
                  ['A', 'B', 'C', 'D', 'E'].map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t('fa.taxRate', 'Tax rate (%)')}>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                className={inputCls}
                value={form.taxRatePercent ?? ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    taxRatePercent: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              />
            </Field>
            <Field label={t('fa.categoryDescription', 'Description')} className="sm:col-span-2">
              <input
                className={inputCls}
                value={form.description ?? ''}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </Field>
          </div>

          <details className="rounded-md border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-slate-600">
              {t('fa.categoryGlAccounts', 'GL account overrides')}
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t('fa.accountAsset', 'Asset cost account')}>
                <AccountSelect
                  accounts={accounts}
                  value={form.assetAccount ?? ''}
                  onChange={(v) => setForm({ ...form, assetAccount: v ? Number(v) : null })}
                  types={['asset']}
                  postingOnly
                />
              </Field>
              <Field label={t('fa.accountAccumulated', 'Accumulated depreciation account')}>
                <AccountSelect
                  accounts={accounts}
                  value={form.accumulatedAccount ?? ''}
                  onChange={(v) =>
                    setForm({ ...form, accumulatedAccount: v ? Number(v) : null })
                  }
                  types={['asset']}
                  postingOnly
                />
              </Field>
              <Field label={t('fa.accountExpense', 'Depreciation expense account')}>
                <AccountSelect
                  accounts={accounts}
                  value={form.expenseAccount ?? ''}
                  onChange={(v) =>
                    setForm({ ...form, expenseAccount: v ? Number(v) : null })
                  }
                  types={['expense']}
                  postingOnly
                />
              </Field>
            </div>
          </details>

          {formError && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-md px-3 py-2 text-sm text-slate-500 hover:bg-slate-100"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <LiquidButton variant="accent" size="sm" type="submit" disabled={saving}>
              {saving ? t('common.saving', 'Saving…') : t('common.save', 'Save')}
            </LiquidButton>
          </div>
        </form>
      </Drawer>
    </div>
  )
}

export { assetTypeLabel }
