import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Plus, Pencil, Sparkles, Trash2, Upload } from 'lucide-react'
import { api, useSyncState, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { downloadCsv } from '../lib/csv'
import { normalizeEntityDocs, parseImportFile } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import { pushToast } from '../lib/toast'
import { useSortSearch } from '../lib/useSortSearch'
import Drawer from '../components/Drawer'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'

type MembershipType = {
  id: number
  name: string
  fee: number
  periodMonths: number
  description?: string
  active: boolean
}

type StatusFilter = 'all' | 'active' | 'inactive'

type FormState = { name: string; fee: string; periodMonths: string; description: string; active: boolean }

const emptyForm: FormState = { name: '', fee: '', periodMonths: '12', description: '', active: true }

const COLLECTION = 'membership-types'

export default function MembershipTypes() {
  const t = useT()
  const { cacheVersion } = useSyncState()
  const [types, setTypes] = useState<MembershipType[]>([])
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<number | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [status, setStatus] = useState<StatusFilter>('all')
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const load = () => {
    setLoading(true)
    api<{ docs: MembershipType[] }>('/membership-types', { query: { limit: 100, depth: 0 } })
      .then((res) => setTypes(res.docs || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  // Reload whenever the cache version advances (initial mount + after a background sync)
  useEffect(() => { load() }, [cacheVersion])

  // Search + column sort, then the status filter on top of the sorted rows.
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<MembershipType>(types, {
    searchable: (r) => `${r.name} ${r.description ?? ''}`,
    valueOf: (r, key) => {
      switch (key) {
        case 'name': return r.name
        case 'fee': return r.fee
        case 'periodMonths': return r.periodMonths
        case 'active': return r.active ? 1 : 0
        case 'description': return r.description ?? ''
        default: return ''
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
  })

  const filtered = useMemo(
    () => (status === 'all' ? visible : visible.filter((r) => (status === 'active' ? r.active : !r.active))),
    [visible, status],
  )

  const handleImportFile = async (file: File) => {
    try {
      const parsed = await parseImportFile<Record<string, unknown>>(file, COLLECTION)
      // This page owns one collection — never let a filename guess redirect the
      // import (e.g. "members.csv" would otherwise be posted as members).
      setImportData({ collection: COLLECTION, docs: normalizeEntityDocs(COLLECTION, parsed.docs) })
    } catch (err) {
      pushToast('error', t('membershipTypes.importFailed', 'Could not read that file'), err instanceof Error ? err.message : String(err))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = {
      name: form.name.trim(),
      fee: Number(form.fee),
      periodMonths: Number(form.periodMonths) || 12,
      description: form.description.trim(),
      active: form.active,
    }
    try {
      if (editing !== null) {
        await api(`/membership-types/${editing}`, { method: 'PATCH', body })
        pushToast('success', t('membershipTypes.updated', 'Membership type updated'))
      } else {
        await api('/membership-types', { method: 'POST', body })
        pushToast('success', t('membershipTypes.created', 'Membership type created'))
      }
      setForm(emptyForm)
      setEditing(null)
      setShowForm(false)
      load()
    } catch (err) {
      pushToast('error', t('membershipTypes.saveFailed', 'Could not save'), err instanceof Error ? err.message : String(err))
    }
  }

  const handleEdit = (t: MembershipType) => {
    setForm({
      name: t.name,
      fee: String(t.fee),
      periodMonths: String(t.periodMonths),
      description: t.description || '',
      active: t.active,
    })
    setEditing(t.id)
    setShowForm(true)
  }

  const handleDelete = async (row: MembershipType) => {
    if (!confirm(t('membershipTypes.deleteConfirm', 'Delete "{name}"?').replace('{name}', row.name))) return
    try {
      await api(`/membership-types/${row.id}`, { method: 'DELETE' })
      pushToast('success', t('membershipTypes.deleted', 'Membership type deleted'))
      load()
    } catch (err) {
      pushToast('error', t('membershipTypes.saveFailed', 'Could not save'), err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-800">{t('membershipTypes.title', 'Membership Types')}</h1>
        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (file) await handleImportFile(file)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            title={t('membershipTypes.importHint', 'Import CSV, Excel or JSON')}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Upload size={14} /> {t('import.button', 'Import')}
          </button>
          <button
            onClick={() => setAiImportOpen(true)}
            title={t('membershipTypes.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
          </button>
          <button
            onClick={() => downloadCsv('membership-types.csv',
              [
                t('common.name', 'Name'),
                t('membershipTypes.csvFee', 'Fee (NPR)'),
                t('membershipTypes.csvPeriod', 'Period (Months)'),
                t('common.description', 'Description'),
                t('status.active', 'Active'),
              ],
              filtered.map((mt) => [
                mt.name,
                mt.fee,
                mt.periodMonths,
                mt.description || '',
                mt.active ? t('common.yes', 'Yes') : t('common.no', 'No'),
              ]))
            }
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> CSV
          </button>
          <SearchBox value={query} onChange={setQuery} placeholder={t('membershipTypes.searchPlaceholder', 'Search types…')} />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            aria-label={t('membershipTypes.filterStatus', 'Filter by status')}
            className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-50 focus:border-crimson-500 focus:outline-none"
          >
            <option value="all">{t('membershipTypes.filterAll', 'All statuses')}</option>
            <option value="active">{t('status.active', 'Active')}</option>
            <option value="inactive">{t('membershipTypes.inactive', 'Inactive')}</option>
          </select>
          <button
            onClick={() => { setEditing(null); setForm(emptyForm); setShowForm(true) }}
            className="inline-flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
          >
            <Plus size={14} />
            {t('membershipTypes.addType', 'Add Type')}
          </button>
        </div>
      </div>

      <Drawer
        isOpen={showForm}
        onClose={() => { setShowForm(false); setEditing(null); setForm(emptyForm) }}
        width="wide"
        title={editing !== null ? t('membershipTypes.editType', 'Edit Membership Type') : t('membershipTypes.newType', 'New Membership Type')}
        subtitle={editing !== null
          ? t('membershipTypes.editSubtitle', 'Modify membership type details.')
          : t('membershipTypes.newSubtitle', 'Create a new membership type.')}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t('common.name', 'Name')}</span>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-crimson-500 focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">{t('membershipTypes.fee', 'Fee (NPR)')}</span>
              <input
                type="number"
                value={form.fee}
                onChange={(e) => setForm({ ...form, fee: e.target.value })}
                required
                min={0}
                step="0.01"
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-crimson-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">{t('membershipTypes.period', 'Period (months)')}</span>
              <input
                type="number"
                value={form.periodMonths}
                onChange={(e) => setForm({ ...form, periodMonths: e.target.value })}
                min={1}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-crimson-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">{t('common.description', 'Description')}</span>
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={3}
              placeholder={t('membershipTypes.descriptionPlaceholder', 'Optional notes shown in reports')}
              className="w-full resize-y rounded border border-slate-300 px-3 py-2 text-sm focus:border-crimson-500 focus:outline-none"
            />
          </label>

          <label className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2.5">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="mt-0.5 rounded"
            />
            <span>
              <span className="block text-sm font-medium text-slate-700">{t('status.active', 'Active')}</span>
              <span className="block text-xs text-slate-500">
                {t('membershipTypes.activeHint', 'Inactive types stay in reports and history but should not be assigned to new members.')}
              </span>
            </span>
          </label>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row">
            <button
              type="submit"
              className="w-full rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 sm:w-auto"
            >
              {editing !== null ? t('modal.update', 'Update') : t('modal.create', 'Create')}
            </button>
            <button
              type="button"
              onClick={() => { setShowForm(false); setEditing(null); setForm(emptyForm) }}
              className="w-full rounded border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50 sm:w-auto"
            >
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        </form>
      </Drawer>

      {loading && types.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-400">{t('common.loading', 'Loading…')}</div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-400">
          {query || status !== 'all'
            ? t('membershipTypes.noTypesMatch', 'No types match.')
            : t('membershipTypes.noMembershipTypes', 'No membership types yet.')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <SortableTh label={t('common.name', 'Name')} sortKey="name" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('membershipTypes.fee', 'Fee')} sortKey="fee" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label={t('membershipTypes.period', 'Period')} sortKey="periodMonths" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('common.description', 'Description')} sortKey="description" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('common.status', 'Status')} sortKey="active" sort={sort} onSort={toggleSort} />
                <th className="px-4 py-3 text-right">{t('settings.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((mt) => (
                <tr key={mt.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-800">{mt.name}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{fmt(mt.fee)}</td>
                  <td className="px-4 py-3 text-slate-600">{t('membershipTypes.months', '{n} months').replace('{n}', String(mt.periodMonths))}</td>
                  <td className="px-4 py-3 text-slate-500">{mt.description || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      mt.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}>
                      {mt.active ? t('status.active', 'Active') : t('membershipTypes.inactive', 'Inactive')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => handleEdit(mt)}
                        title={t('common.edit', 'Edit')}
                        className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => handleDelete(mt)}
                        title={t('common.delete', 'Delete')}
                        className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection={COLLECTION}
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            setAiImportOpen(false)
            load()
          }}
        />
      )}

      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          onClose={() => setImportData(null)}
          onImported={() => {
            setImportData(null)
            load()
          }}
        />
      )}
    </div>
  )
}
