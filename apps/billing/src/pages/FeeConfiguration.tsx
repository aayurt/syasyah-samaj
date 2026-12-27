/* ================================================================
 * Fee configuration — effective-dated membership fee schedules.
 *
 * A schedule applies from `effectiveFrom` (inclusive) to `effectiveTo`
 * (inclusive) for one category. The resolver preview shows exactly which
 * schedule a payment on a given date would pick up, so staff can verify a
 * rate change before it goes live.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { CalendarClock, Pencil, Plus, Trash2 } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { todayIso } from '../lib/membership'
import {
  computeValidity,
  relId,
  relName,
  resolveFeeSchedule,
  toNumber,
  type MembershipCategory,
  type MembershipFeeSchedule,
} from '../lib/membership'
import Drawer from '../components/Drawer'
import NepaliDateInput from '../components/NepaliDateInput'
import StatusPill from '../components/StatusPill'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

interface FormState {
  category: string
  effectiveFrom: string
  effectiveTo: string
  fee: string
  durationMonths: string
  isLifetime: boolean
  allowDiscount: boolean
  maxDiscountPct: string
  allowOverride: boolean
  overrideRequiresRole: string
  approvalThreshold: string
  status: 'active' | 'inactive'
  notes: string
}

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'

const EMPTY: FormState = {
  category: '',
  effectiveFrom: todayIso(),
  effectiveTo: '',
  fee: '',
  durationMonths: '12',
  isLifetime: false,
  allowDiscount: false,
  maxDiscountPct: '',
  allowOverride: false,
  overrideRequiresRole: '',
  approvalThreshold: '',
  status: 'active',
  notes: '',
}

export default function FeeConfiguration() {
  const t = useT()
  const rowSync = useRowSyncStates('membership-fee-schedules')
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const schedulesState = useCachedList<MembershipFeeSchedule>('membership-fee-schedules', {
    sort: '-effectiveFrom',
    limit: 1000,
    depth: 1,
    ...tenantQuery,
  })
  const categoriesState = useCachedList<MembershipCategory>('membership-types', {
    sort: 'name',
    limit: 200,
    depth: 0,
    ...tenantQuery,
  })

  const [categoryFilter, setCategoryFilter] = useState('all')
  const [showInactive, setShowInactive] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>({ ...EMPTY })
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const [previewCategory, setPreviewCategory] = useState('')
  const [previewDate, setPreviewDate] = useState(todayIso())

  const rows = useMemo(() => {
    const list = schedulesState.docs
    return list
      .filter((s) => (showInactive ? true : (s.status ?? 'active') === 'active'))
      .filter((s) => (categoryFilter === 'all' ? true : relId(s.category) === categoryFilter))
      .sort((a, b) => String(b.effectiveFrom ?? '').localeCompare(String(a.effectiveFrom ?? '')))
  }, [schedulesState.docs, categoryFilter, showInactive])

  const preview = useMemo(() => {
    if (!previewCategory) return null
    const category = categoriesState.docs.find((c) => String(c.id) === previewCategory) ?? null
    return {
      category,
      resolved: resolveFeeSchedule(schedulesState.docs, previewCategory, previewDate, {
        tenantId: tenantId ?? null,
        category,
      }),
    }
  }, [previewCategory, previewDate, schedulesState.docs, categoriesState.docs, tenantId])

  const previewValidity = preview
    ? computeValidity({
        validFrom: previewDate,
        durationMonths: preview.resolved.durationMonths,
        isLifetime: preview.resolved.isLifetime,
        validityRule: preview.category?.validityRule ?? 'fixed-months',
      })
    : null

  const openCreate = () => {
    setForm({ ...EMPTY, category: previewCategory || '' })
    setEditingId(null)
    setFormError('')
    setDrawerOpen(true)
  }

  const openEdit = (s: MembershipFeeSchedule) => {
    setForm({
      category: relId(s.category) ?? '',
      effectiveFrom: String(s.effectiveFrom ?? '').slice(0, 10),
      effectiveTo: String(s.effectiveTo ?? '').slice(0, 10),
      fee: String(toNumber(s.fee)),
      durationMonths: String(toNumber(s.durationMonths)),
      isLifetime: Boolean(s.isLifetime),
      allowDiscount: Boolean(s.allowDiscount),
      maxDiscountPct: s.maxDiscountPct != null ? String(s.maxDiscountPct) : '',
      allowOverride: Boolean(s.allowOverride),
      overrideRequiresRole: s.overrideRequiresRole ?? '',
      approvalThreshold: s.approvalThreshold != null ? String(s.approvalThreshold) : '',
      status: s.status ?? 'active',
      notes: s.notes ?? '',
    })
    setEditingId(String(s.id))
    setFormError('')
    setDrawerOpen(true)
  }

  const overlapFor = (candidate: FormState, ignoreId: string | null) => {
    const from = candidate.effectiveFrom
    const to = candidate.effectiveTo || '9999-12-31'
    return schedulesState.docs.find((s) => {
      if (ignoreId && String(s.id) === ignoreId) return false
      if (relId(s.category) !== candidate.category) return false
      if ((s.status ?? 'active') !== 'active') return false
      const sFrom = String(s.effectiveFrom ?? '').slice(0, 10)
      const sTo = String(s.effectiveTo ?? '9999-12-31').slice(0, 10)
      return from <= sTo && to >= sFrom
    })
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    if (!form.category) return setFormError(t('feeConfig.categoryRequired', 'Select a membership category.'))
    if (!form.effectiveFrom) return setFormError(t('feeConfig.fromRequired', 'Select the effective-from date.'))
    if (!form.isLifetime && !(toNumber(form.fee) > 0)) {
      return setFormError(t('feeConfig.feeRequired', 'Enter a fee greater than zero.'))
    }
    if (form.effectiveTo && form.effectiveTo < form.effectiveFrom) {
      return setFormError(t('feeConfig.toBeforeFrom', 'Effective-to must be on or after effective-from.'))
    }
    if (form.allowDiscount && form.maxDiscountPct && toNumber(form.maxDiscountPct) > 100) {
      return setFormError(t('feeConfig.maxDiscountInvalid', 'Maximum discount cannot exceed 100%.'))
    }
    const overlap = overlapFor(form, editingId)
    if (overlap) {
      return setFormError(
        t('feeConfig.overlap', 'This schedule overlaps an existing active schedule for the same category.'),
      )
    }
    setSaving(true)
    const body: Record<string, unknown> = {
      category: Number(form.category) || form.category,
      effectiveFrom: form.effectiveFrom,
      effectiveTo: form.effectiveTo || null,
      fee: toNumber(form.fee),
      durationMonths: toNumber(form.durationMonths),
      isLifetime: form.isLifetime,
      allowDiscount: form.allowDiscount,
      maxDiscountPct: form.allowDiscount && form.maxDiscountPct ? toNumber(form.maxDiscountPct) : null,
      allowOverride: form.allowOverride,
      overrideRequiresRole: form.overrideRequiresRole || null,
      approvalThreshold: form.approvalThreshold ? toNumber(form.approvalThreshold) : null,
      status: form.status,
      notes: form.notes.trim() || undefined,
    }
    if (tenantId) body.tenant = Number(tenantId) || tenantId
    try {
      // `membership-fee-schedules` is not on the offline sync allow-list, so a
      // queued write would stay in the cache and never reach the server.
      if (editingId) {
        await api(`/membership-fee-schedules/${editingId}`, { method: 'PATCH', body, immediate: true })
        pushToast('success', t('feeConfig.updated', 'Fee schedule updated'))
      } else {
        await api('/membership-fee-schedules', { method: 'POST', body, immediate: true })
        pushToast('success', t('feeConfig.created', 'Fee schedule created'))
      }
      setDrawerOpen(false)
      setEditingId(null)
      schedulesState.setDocs((prev) =>
        editingId
          ? prev.map((s) => (String(s.id) === editingId ? ({ ...s, ...body, id: s.id } as MembershipFeeSchedule) : s))
          : prev,
      )
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('feeConfig.saveFailed', 'Could not save the schedule.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (s: MembershipFeeSchedule) => {
    if (!confirm(t('feeConfig.deleteConfirm', 'Delete this fee schedule? Existing payments keep their rate.'))) return
    try {
      await api(`/membership-fee-schedules/${s.id}`, { method: 'DELETE', immediate: true })
      schedulesState.setDocs((prev) => prev.filter((x) => String(x.id) !== String(s.id)))
      pushToast('success', t('feeConfig.deleted', 'Fee schedule deleted'))
    } catch (err) {
      pushToast('error', t('feeConfig.saveFailed', 'Could not save the schedule.'), err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="feeConfiguration-page"
      title={t('feeConfiguration.guideTitle', 'Fee Configuration Guide')}
      description="Effective-dated fee schedules per membership category."
      tips={[
        "Set fee schedules with effective dates.",
        "Inactive schedules are hidden by default.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('feeConfig.title', 'Fee configuration')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('feeConfig.subtitle', 'Effective-dated fee schedules per membership category.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            {t('feeConfig.showInactive', 'Show inactive')}
          </label>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            <option value="all">{t('feeConfig.allCategories', 'All categories')}</option>
            {categoriesState.docs.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('feeConfig.new', 'New schedule')}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
          <CalendarClock size={14} /> {t('feeConfig.preview', 'Resolve a fee')}
        </h2>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('membership.category', 'Category')}</label>
            <select
              value={previewCategory}
              onChange={(e) => setPreviewCategory(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              <option value="">{t('feeConfig.selectCategory', 'Select…')}</option>
              {categoriesState.docs.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('membership.paymentDate', 'Payment date')}</label>
            <NepaliDateInput value={previewDate} onChange={setPreviewDate} />
          </div>
          {preview ? (
            <div className="flex flex-wrap gap-6 rounded-lg bg-slate-50 px-4 py-2 text-xs">
              <div>
                <p className="text-slate-400">{t('feeConfig.fee', 'Fee')}</p>
                <p className="text-base font-semibold tabular-nums text-slate-800">{fmt(preview.resolved.fee)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('feeConfig.duration', 'Duration')}</p>
                <p className="text-base font-semibold text-slate-800">
                  {preview.resolved.isLifetime
                    ? t('membership.lifetime', 'Lifetime')
                    : `${preview.resolved.durationMonths} ${t('feeConfig.months', 'months')}`}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('membership.validTo', 'Valid to')}</p>
                <p className="text-base font-semibold text-slate-800">
                  {previewValidity?.isLifetime ? '—' : previewValidity?.validTo ?? '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('feeConfig.source', 'Source')}</p>
                <p className="text-base font-semibold text-slate-800">
                  {preview.resolved.fromCategoryFallback
                    ? t('feeConfig.categoryFallback', 'Category default')
                    : t('feeConfig.schedule', 'Schedule')}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {schedulesState.loading && schedulesState.docs.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={5} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">{t('feeConfig.empty', 'No fee schedules configured.')}</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('membership.category', 'Category')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.effective', 'Effective')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('feeConfig.fee', 'Fee')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.duration', 'Duration')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.discountPolicy', 'Discount')}</th>
                <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={String(s.id)} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2 text-slate-700">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span>{relName(s.category, relId(s.category) ?? '')}</span>
                      <RowSyncPill state={rowSync(s.id)} collection="membership-fee-schedules" rowId={s.id} />
                    </span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                    {String(s.effectiveFrom ?? '').slice(0, 10)}
                    {s.effectiveTo ? ` → ${String(s.effectiveTo).slice(0, 10)}` : ` → ${t('feeConfig.openEnded', 'open')}`}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">{fmt(toNumber(s.fee))}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {s.isLifetime ? t('membership.lifetime', 'Lifetime') : `${toNumber(s.durationMonths)}m`}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-500">
                    {s.allowDiscount ? (
                      <span className="text-emerald-600">✓ {s.maxDiscountPct ? `≤${s.maxDiscountPct}%` : ''}</span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                    {s.allowOverride ? <span className="ml-1 text-amber-600">override</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <StatusPill status={s.status === 'inactive' ? 'inactive' : 'active'} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => openEdit(s)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                        <Pencil size={14} />
                      </button>
                      <button onClick={() => void handleDelete(s)} className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Drawer
        isOpen={drawerOpen}
        onClose={() => {
          setDrawerOpen(false)
          setEditingId(null)
        }}
        title={editingId ? t('feeConfig.edit', 'Edit fee schedule') : t('feeConfig.new', 'New fee schedule')}
        width="xl"
      >
        <form onSubmit={handleSave} className="space-y-3 p-4">
          {formError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{formError}</div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('membership.category', 'Category')} *</label>
              <select value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} className={inputClass} required>
                <option value="">{t('feeConfig.selectCategory', 'Select…')}</option>
                {categoriesState.docs.map((c) => (
                  <option key={String(c.id)} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.fee', 'Fee (NPR)')}</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.fee}
                onChange={(e) => setForm((p) => ({ ...p, fee: e.target.value }))}
                className={inputClass}
                disabled={form.isLifetime}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.effectiveFrom', 'Effective from')} *</label>
              <NepaliDateInput value={form.effectiveFrom} onChange={(v) => setForm((p) => ({ ...p, effectiveFrom: v }))} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.effectiveTo', 'Effective to (optional)')}</label>
              <NepaliDateInput value={form.effectiveTo} onChange={(v) => setForm((p) => ({ ...p, effectiveTo: v }))} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.durationMonths', 'Duration (months)')}</label>
              <input
                type="number"
                min="0"
                value={form.durationMonths}
                onChange={(e) => setForm((p) => ({ ...p, durationMonths: e.target.value }))}
                className={inputClass}
                disabled={form.isLifetime}
              />
            </div>
            <div className="flex items-end gap-3 pb-2">
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input type="checkbox" checked={form.isLifetime} onChange={(e) => setForm((p) => ({ ...p, isLifetime: e.target.checked }))} />
                {t('membership.lifetime', 'Lifetime')}
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.allowDiscount}
                  onChange={(e) => setForm((p) => ({ ...p, allowDiscount: e.target.checked }))}
                />
                {t('feeConfig.allowDiscount', 'Allow discount')}
              </label>
            </div>
          </div>
          {form.allowDiscount ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.maxDiscountPct', 'Max discount %')}</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={form.maxDiscountPct}
                  onChange={(e) => setForm((p) => ({ ...p, maxDiscountPct: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.approvalThreshold', 'Override needs approval above')}</label>
                <input
                  type="number"
                  min="0"
                  value={form.approvalThreshold}
                  onChange={(e) => setForm((p) => ({ ...p, approvalThreshold: e.target.value }))}
                  className={inputClass}
                />
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.status', 'Status')}</label>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as 'active' | 'inactive' }))}
                className={inputClass}
              >
                <option value="active">{t('common.active', 'Active')}</option>
                <option value="inactive">{t('common.inactive', 'Inactive')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.notes', 'Notes')}</label>
              <input value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {saving ? t('common.saving', 'Saving…') : t('common.save', 'Save')}
            </button>
          </div>
        </form>
      </Drawer>
    </div>
  )
}
