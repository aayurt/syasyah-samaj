/* ================================================================
 * Donor Management — CRUD on `parties` rows flagged `donor = true`.
 *
 * Only the donor-specific fields live here; the underlying party record stays
 * the single source for the name/contact used by donation receipts.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Pencil, Plus, Search, Trash2, UserRound } from 'lucide-react'
import { api, useSyncState } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useTenant, useTenantQuery } from '../lib/tenant'
import type { Party } from '../lib/types'
import {
  DONOR_STATUSES,
  DONOR_TYPES,
  toDonor,
  type Donor,
  type DonorStatus,
  type DonorType,
} from '../lib/donations'
import Drawer from '../components/Drawer'
import StatusPill from '../components/StatusPill'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

interface DonorForm {
  name: string
  donorCode: string
  donorType: DonorType
  contactPerson: string
  country: string
  email: string
  phone: string
  address: string
  pan: string
  donorStatus: DonorStatus
  notes: string
}

const EMPTY_FORM: DonorForm = {
  name: '',
  donorCode: '',
  donorType: 'individual',
  contactPerson: '',
  country: 'Nepal',
  email: '',
  phone: '',
  address: '',
  pan: '',
  donorStatus: 'active',
  notes: '',
}

function fieldClass(): string {
  return 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'
}

export default function DonorManagement() {
  const navigate = useNavigate()
  const t = useT()
  const rowSync = useRowSyncStates('parties')
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const { cacheVersion } = useSyncState()

  const { docs, setDocs, loading, error } = useCachedList<Party>('parties', {
    where: JSON.stringify({ donor: { equals: true } }),
    sort: 'name',
    limit: 1000,
    depth: 0,
    ...tenantQuery,
  })

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<DonorForm>({ ...EMPTY_FORM })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const donors = useMemo(
    () => docs.map((d) => toDonor({ ...d, donor: true, donorCode: (d as unknown as Donor).donorCode })),
    [docs],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return donors.filter((d) => {
      if (statusFilter !== 'all' && d.donorStatus !== statusFilter) return false
      if (!q) return true
      const hay = `${d.name} ${d.donorCode ?? ''} ${d.contactPerson ?? ''} ${d.email ?? ''} ${d.phone ?? ''} ${d.pan ?? ''}`
      return hay.toLowerCase().includes(q)
    })
  }, [donors, query, statusFilter])

  const resetForm = () => {
    setForm({ ...EMPTY_FORM })
    setEditingId(null)
    setFormError('')
  }

  const openCreate = () => {
    resetForm()
    setDrawerOpen(true)
  }

  const openEdit = (d: Donor) => {
    setEditingId(String(d.id))
    setForm({
      name: d.name,
      donorCode: d.donorCode ?? '',
      donorType: d.donorType ?? 'individual',
      contactPerson: d.contactPerson ?? '',
      country: d.country ?? '',
      email: d.email ?? '',
      phone: d.phone ?? '',
      address: d.address ?? '',
      pan: d.pan ?? '',
      donorStatus: d.donorStatus ?? 'active',
      notes: d.notes ?? '',
    })
    setFormError('')
    setDrawerOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) {
      setFormError(t('donors.nameRequired', 'Name is required.'))
      return
    }
    setSaving(true)
    setFormError('')
    const body = {
      name: form.name.trim(),
      donor: true,
      donorCode: form.donorCode.trim() || undefined,
      donorType: form.donorType,
      contactPerson: form.contactPerson.trim() || undefined,
      country: form.country.trim() || undefined,
      email: form.email.trim() || undefined,
      phone: form.phone.trim() || undefined,
      address: form.address.trim() || undefined,
      pan: form.pan.trim() || undefined,
      donorStatus: form.donorStatus,
      notes: form.notes.trim() || undefined,
    }
    try {
      if (editingId) {
        const res = await api<{ doc: Party }>(`/parties/${editingId}`, { method: 'PATCH', body })
        setDocs((prev) =>
          prev.map((p) => (String(p.id) === editingId ? ({ ...p, ...(res?.doc ?? body) } as Party) : p)),
        )
        pushToast('success', t('donors.updated', 'Donor updated'), form.name.trim())
      } else {
        const payload: Record<string, unknown> = { ...body, type: 'customer' }
        if (tenantId) payload.tenant = tenantId
        const res = await api<{ doc: Party }>('/parties', { method: 'POST', body: payload })
        if (res?.doc) setDocs((prev) => [...prev, res.doc])
        pushToast('success', t('donors.created', 'Donor created'), form.name.trim())
      }
      setDrawerOpen(false)
      resetForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('donors.saveFailed', 'Could not save donor.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (d: Donor) => {
    if (!confirm(t('donors.deleteConfirm', 'Delete donor "{name}"? Existing donations keep their history.').replace('{name}', d.name))) return
    try {
      await api(`/parties/${d.id}`, { method: 'DELETE' })
      setDocs((prev) => prev.filter((p) => String(p.id) !== String(d.id)))
      pushToast('success', t('donors.deleted', 'Donor deleted'), d.name)
    } catch (err) {
      pushToast('error', t('donors.saveFailed', 'Could not save donor.'), err instanceof Error ? err.message : String(err))
    }
  }

  const exportCsv = () => {
    downloadCsv(
      'donors.csv',
      ['Code', 'Name', 'Type', 'Contact', 'Country', 'Email', 'Phone', 'PAN', 'Status', 'Notes'],
      filtered.map((d) => [
        d.donorCode ?? '',
        d.name,
        d.donorType ?? '',
        d.contactPerson ?? '',
        d.country ?? '',
        d.email ?? '',
        d.phone ?? '',
        d.pan ?? '',
        d.donorStatus ?? '',
        d.notes ?? '',
      ]),
    )
  }

  const set = <K extends keyof DonorForm>(key: K, value: DonorForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="donorManagement-page"
      title={t('donorManagement.guideTitle', 'Donor Management Guide')}
      description="Maintain donor records used by donation receipts and reports."
      tips={[
        "Add donors with contact and PAN details.",
        "Donors link to donation receipts for traceability.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('donors.title', 'Donor Management')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('donors.subtitle', 'Maintain donor records used by donation receipts and reports.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <button
            onClick={() => navigate('/donations')}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            {t('donors.backToDonations', 'Donations')}
          </button>
          <button
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> CSV
          </button>
          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('donors.new', 'New donor')}
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('donors.searchPlaceholder', 'Search name, code, contact, PAN…')}
            className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
          />
        </label>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
        >
          <option value="all">{t('donors.allStatuses', 'All statuses')}</option>
          {DONOR_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`donors.status.${s}`, s)}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-400">
          {filtered.length} / {donors.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {loading && donors.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={5} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <UserRound size={28} className="mx-auto text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-600">
              {t('donors.empty', 'No donors found')}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('donors.emptyHint', 'Add a donor before recording their first donation.')}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('donors.code', 'Code')}</th>
                <th className="px-3 py-2 font-medium">{t('common.name', 'Name')}</th>
                <th className="px-3 py-2 font-medium">{t('donors.type', 'Type')}</th>
                <th className="px-3 py-2 font-medium">{t('donors.contact', 'Contact')}</th>
                <th className="px-3 py-2 font-medium">{t('donors.pan', 'PAN')}</th>
                <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={String(d.id)} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{d.donorCode || '—'}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => navigate(`/donations?donorId=${d.id}`)}
                        className="text-left font-medium text-slate-700 hover:text-slate-900"
                      >
                        {d.name}
                      </button>
                      <RowSyncPill state={rowSync(d.id)} collection="parties" rowId={d.id} />
                    </span>
                    <div className="text-[11px] capitalize text-slate-400">{d.donorType}</div>
                  </td>
                  <td className="px-3 py-2 capitalize text-slate-600">{d.donorType ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-600">
                    <div>{d.contactPerson || d.phone || '—'}</div>
                    <div className="text-[11px] text-slate-400">{d.country || d.email || ''}</div>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{d.pan || '—'}</td>
                  <td className="px-3 py-2">
                    <StatusPill status={d.donorStatus ?? 'active'} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => openEdit(d)}
                        title={t('common.edit', 'Edit')}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => handleDelete(d)}
                        title={t('common.delete', 'Delete')}
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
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
          resetForm()
        }}
        title={editingId ? t('donors.edit', 'Edit donor') : t('donors.new', 'New donor')}
        width="wide"
      >
        <form onSubmit={handleSave} className="space-y-3 p-4">
          {formError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{formError}</div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('common.name', 'Name')} *
            </label>
            <input value={form.name} onChange={(e) => set('name', e.target.value)} className={fieldClass()} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('donors.code', 'Donor code')}
              </label>
              <input value={form.donorCode} onChange={(e) => set('donorCode', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('donors.type', 'Donor type')}
              </label>
              <select
                value={form.donorType}
                onChange={(e) => set('donorType', e.target.value as DonorType)}
                className={fieldClass()}
              >
                {DONOR_TYPES.map((d) => (
                  <option key={d} value={d}>
                    {t(`donors.type.${d}`, d)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('donors.contact', 'Contact person')}
              </label>
              <input value={form.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('donors.country', 'Country')}
              </label>
              <input value={form.country} onChange={(e) => set('country', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('common.email', 'Email')}
              </label>
              <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('common.phone', 'Phone')}
              </label>
              <input value={form.phone} onChange={(e) => set('phone', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('donors.pan', 'PAN / Tax ID')}
              </label>
              <input value={form.pan} onChange={(e) => set('pan', e.target.value)} className={fieldClass()} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('common.status', 'Status')}
              </label>
              <select
                value={form.donorStatus}
                onChange={(e) => set('donorStatus', e.target.value as DonorStatus)}
                className={fieldClass()}
              >
                {DONOR_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`donors.status.${s}`, s)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('common.address', 'Address')}
            </label>
            <input value={form.address} onChange={(e) => set('address', e.target.value)} className={fieldClass()} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('common.notes', 'Notes')}
            </label>
            <textarea
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              rows={3}
              className={fieldClass()}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false)
                resetForm()
              }}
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
