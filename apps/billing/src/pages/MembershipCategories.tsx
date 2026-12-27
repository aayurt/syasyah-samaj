/* ================================================================
 * Membership categories — the category master (validity rule, default
 * duration and lifetime flag) used by fee schedules and member registration.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useTenant, useTenantQuery } from '../lib/tenant'
import {
  VALIDITY_RULES,
  toNumber,
  type MembershipCategory,
  type ValidityRule,
} from '../lib/membership'
import Drawer from '../components/Drawer'
import StatusPill from '../components/StatusPill'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

interface FormState {
  name: string
  code: string
  description: string
  fee: string
  durationMonths: string
  isLifetime: boolean
  validityRule: ValidityRule
  active: boolean
}

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'
const EMPTY: FormState = {
  name: '',
  code: '',
  description: '',
  fee: '',
  durationMonths: '12',
  isLifetime: false,
  validityRule: 'fixed-months',
  active: true,
}

export default function MembershipCategories() {
  const t = useT()
  const rowSync = useRowSyncStates('membership-types')
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const categoriesState = useCachedList<MembershipCategory>('membership-types', {
    sort: 'name',
    limit: 500,
    depth: 0,
    ...tenantQuery,
  })

  const [query, setQuery] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>({ ...EMPTY })
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return categoriesState.docs.filter((c) =>
      q ? `${c.name} ${c.code ?? ''} ${c.description ?? ''}`.toLowerCase().includes(q) : true,
    )
  }, [categoriesState.docs, query])

  const openCreate = () => {
    setForm({ ...EMPTY })
    setEditingId(null)
    setFormError('')
    setDrawerOpen(true)
  }

  const openEdit = (c: MembershipCategory) => {
    setForm({
      name: c.name,
      code: c.code ?? '',
      description: c.description ?? '',
      fee: c.fee != null ? String(c.fee) : '',
      durationMonths: String(c.durationMonths ?? c.periodMonths ?? 12),
      isLifetime: Boolean(c.isLifetime),
      validityRule: c.validityRule ?? (c.isLifetime ? 'lifetime' : 'fixed-months'),
      active: c.active !== false,
    })
    setEditingId(String(c.id))
    setFormError('')
    setDrawerOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    if (!form.name.trim()) return setFormError(t('feeConfig.nameRequired', 'Category name is required.'))
    const duplicate = categoriesState.docs.find(
      (c) => c.name.trim().toLowerCase() === form.name.trim().toLowerCase() && String(c.id) !== editingId,
    )
    if (duplicate) return setFormError(t('feeConfig.duplicateCategory', 'A category with this name already exists.'))
    setSaving(true)
    const body: Record<string, unknown> = {
      name: form.name.trim(),
      code: form.code.trim() || undefined,
      description: form.description.trim() || undefined,
      fee: toNumber(form.fee),
      durationMonths: toNumber(form.durationMonths),
      periodMonths: toNumber(form.durationMonths),
      isLifetime: form.isLifetime,
      validityRule: form.isLifetime ? 'lifetime' : form.validityRule,
      active: form.active,
    }
    if (tenantId) body.tenant = tenantId
    try {
      if (editingId) {
        await api(`/membership-types/${editingId}`, { method: 'PATCH', body })
        pushToast('success', t('membership.categoryUpdated', 'Category updated'))
        categoriesState.setDocs((prev) =>
          prev.map((c) => (String(c.id) === editingId ? ({ ...c, ...body, id: c.id } as MembershipCategory) : c)),
        )
      } else {
        await api('/membership-types', { method: 'POST', body })
        pushToast('success', t('membership.categoryCreated', 'Category created'))
      }
      setDrawerOpen(false)
      setEditingId(null)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('feeConfig.saveFailed', 'Could not save the category.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (c: MembershipCategory) => {
    if (!confirm(t('feeConfig.deleteCategoryConfirm', 'Delete category "{name}"?').replace('{name}', c.name))) return
    try {
      await api(`/membership-types/${c.id}`, { method: 'DELETE' })
      categoriesState.setDocs((prev) => prev.filter((x) => String(x.id) !== String(c.id)))
      pushToast('success', t('feeConfig.deleted', 'Category deleted'))
    } catch (err) {
      pushToast('error', t('feeConfig.saveFailed', 'Could not save the category.'), err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="membershipCategories-page"
      title={t('membershipCategories.guideTitle', 'Membership Categories Guide')}
      description="Categories define validity rules and the default fee."
      tips={[
        "Define categories with validity period and default fee.",
        "Assign categories to members during registration.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('membership.categoriesTitle', 'Membership categories')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('membership.categoriesSubtitle', 'Categories define validity rules and the default fee.')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('common.search', 'Search…')}
              className="w-56 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
            />
          </label>
          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('feeConfig.newCategory', 'New category')}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {categoriesState.loading && categoriesState.docs.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={4} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">{t('membership.noCategories', 'No categories defined yet.')}</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('common.name', 'Name')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.code', 'Code')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.validityRule', 'Validity rule')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('feeConfig.defaultFee', 'Default fee')}</th>
                <th className="px-3 py-2 font-medium">{t('feeConfig.duration', 'Duration')}</th>
                <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={String(c.id)} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <p className="font-medium text-slate-700">{c.name}</p>
                      <RowSyncPill state={rowSync(c.id)} collection="membership-types" rowId={c.id} />
                    </span>
                    {c.description ? <p className="text-[11px] text-slate-400">{c.description}</p> : null}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{c.code || '—'}</td>
                  <td className="px-3 py-2 capitalize text-slate-600">
                    {c.isLifetime ? t('membership.lifetime', 'lifetime') : (c.validityRule ?? 'fixed-months').replace('-', ' ')}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-800">{fmt(toNumber(c.fee))}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {c.isLifetime ? '—' : `${toNumber(c.durationMonths ?? c.periodMonths)} ${t('feeConfig.months', 'months')}`}
                  </td>
                  <td className="px-3 py-2">
                    <StatusPill status={c.active === false ? 'inactive' : 'active'} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => openEdit(c)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                        <Pencil size={14} />
                      </button>
                      <button onClick={() => void handleDelete(c)} className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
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
        title={editingId ? t('feeConfig.editCategory', 'Edit category') : t('feeConfig.newCategory', 'New category')}
      >
        <form onSubmit={handleSave} className="space-y-3 p-4">
          {formError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{formError}</div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.name', 'Name')} *</label>
              <input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className={inputClass} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.code', 'Code')}</label>
              <input value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.defaultFee', 'Default fee (NPR)')}</label>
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
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('feeConfig.validityRule', 'Validity rule')}</label>
              <select
                value={form.isLifetime ? 'lifetime' : form.validityRule}
                onChange={(e) => setForm((p) => ({ ...p, validityRule: e.target.value as ValidityRule }))}
                className={inputClass}
                disabled={form.isLifetime}
              >
                {VALIDITY_RULES.map((r) => (
                  <option key={r} value={r}>
                    {t(`feeConfig.rule.${r}`, r.replace('-', ' '))}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-4 pb-2">
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.isLifetime}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, isLifetime: e.target.checked, validityRule: e.target.checked ? 'lifetime' : p.validityRule }))
                  }
                />
                {t('membership.lifetime', 'Lifetime')}
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))} />
                {t('common.active', 'Active')}
              </label>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.description', 'Description')}</label>
            <textarea
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              rows={2}
              className={inputClass}
            />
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
