import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { Download, Pencil, Plus, Sparkles, Trash2, Upload } from 'lucide-react'
import { api, list, useSyncState } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { parseImportFile } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import { pushToast } from '../lib/toast'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import ActionMenu from '../components/ActionMenu'
import Drawer from '../components/Drawer'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import { TableSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { useSearchParams } from 'react-router-dom'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import { useT } from '../lib/i18n'
import type { Account, Party } from '../lib/types'
import PageGuide from '../components/PageGuide'

const TYPES: Party['type'][] = ['customer', 'vendor', 'both']
const TYPE_LABELS: Record<string, string> = {
  customer: 'Customer',
  vendor: 'Vendor',
  both: 'Customer & Vendor',
}

const emptyForm = {
  type: 'customer' as Party['type'],
  name: '',
  email: '',
  phone: '',
  taxId: '',
  address: '',
  openingBalance: '',
  receivableAccount: '',
  payableAccount: '',
}

export default function Parties() {
  const t = useT()
  const rowSync = useRowSyncStates('parties')
  const { cacheVersion } = useSyncState()
  const { tenantId } = useTenant()
  const { can } = useOptionalCompanyConfiguration()
  const tenantQuery = useTenantQuery()
  const [parties, setParties] = useState<Party[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [globalAr, setGlobalAr] = useState('')
  const [globalAp, setGlobalAp] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const [res, glRes, settingsRes] = await Promise.all([
        list<Party>('parties', { depth: 0, sort: 'name', ...tenantQuery }),
        list<Account>('gl-accounts', {
          depth: 0,
          sort: 'code',
          limit: 1000,
          where: { type: { in: ['asset', 'liability'] } } as unknown as string,
          ...tenantQuery,
        }),
        api<{ receivableAccount?: unknown; payableAccount?: unknown }>('/globals/billing-settings', {
          query: { depth: 0 },
        }).catch(() => null),
      ])
      setParties(res.docs)
      setAccounts(glRes.docs)
      const idOf = (v: unknown) =>
        v && typeof v === 'object' && 'id' in v ? String((v as { id: number }).id) : v ? String(v) : ''
      setGlobalAr(idOf(settingsRes?.receivableAccount))
      setGlobalAp(idOf(settingsRes?.payableAccount))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('parties.loadFailed', 'Failed to load parties'))
    } finally {
      setLoading(false)
    }
  }

  // BUG-04: only show control accounts in AR/AP selectors — never cash, bank
  // or other asset accounts. Prefer accounts named Receivable/Payable (or
  // Debtor/Creditor) when the chart has them.
  const controlAccounts = (kind: 'ar' | 'ap') => {
    const wantedType = kind === 'ar' ? 'asset' : 'liability'
    const pool = accounts.filter(
      (a) => a.type === wantedType && a.class !== 'cash' && a.class !== 'bank',
    )
    const pattern = kind === 'ar' ? /receiv|debtor|\bAR\b/i : /payab|creditor|\bAP\b/i
    const named = pool.filter((a) => pattern.test(a.name))
    return named.length > 0 ? named : pool
  }

  useEffect(() => {
    load()
  }, [tenantId])

  const openNew = () => {
    setForm(emptyForm)
    setEditing(null)
    setShowForm(true)
  }

  const startEdit = (p: Party) => {
    setForm({
      type: p.type,
      name: p.name,
      email: p.email || '',
      phone: p.phone || '',
      taxId: p.taxId || '',
      address: p.address || '',
      openingBalance: p.openingBalance ? String(p.openingBalance) : '',
      receivableAccount: p.receivableAccount
        ? String(typeof p.receivableAccount === 'object' ? (p.receivableAccount as Account).id : p.receivableAccount)
        : '',
      payableAccount: p.payableAccount
        ? String(typeof p.payableAccount === 'object' ? (p.payableAccount as Account).id : p.payableAccount)
        : '',
    })
    setEditing(p.id)
    setShowForm(true)
  }

  const cleanName = (v: string) => v.trim().replace(/\s+/g, ' ')

  const validateForm = (): boolean => {
    const errs: Record<string, string> = {}
    const name = cleanName(form.name)
    if (!name) errs.name = t('parties.nameRequired', 'Name is required')
    else {
      // BUG-04: trim, collapse spaces and block duplicate names / PAN (case-insensitive).
      const pan = form.taxId.trim().toLowerCase()
      const dup = parties.find(
        (p) =>
          p.id !== editing &&
          (cleanName(p.name || '').toLowerCase() === name.toLowerCase() ||
            (!!pan && !!p.taxId && p.taxId.trim().toLowerCase() === pan)),
      )
      if (dup) {
        errs.name = t('parties.duplicate', 'A party with this name or PAN already exists') + ` (${dup.name})`
      }
    }
    if (!form.type) errs.type = t('parties.typeRequired', 'Type is required')
    // Conditional AR/AP mandatory by party type
    if (form.type === 'customer' && !form.receivableAccount)
      errs.receivableAccount = t('parties.arRequired', 'AR account is required for customers')
    if (form.type === 'vendor' && !form.payableAccount)
      errs.payableAccount = t('parties.apRequired', 'AP account is required for vendors')
    if (form.type === 'both' && (!form.receivableAccount || !form.payableAccount))
      errs.receivableAccount = errs.payableAccount = t('parties.bothRequired', 'Both AR and AP accounts are required')
    // Non-zero opening balance needs the matching control account
    const ob = Number(form.openingBalance || 0)
    if (ob !== 0) {
      if (form.type === 'customer' && !form.receivableAccount)
        errs.receivableAccount = t('parties.arRequired', 'AR account required when opening balance is set')
      if (form.type === 'vendor' && !form.payableAccount)
        errs.payableAccount = t('parties.apRequired', 'AP account required when opening balance is set')
      if (form.type === 'both' && (!form.receivableAccount || !form.payableAccount))
        errs.receivableAccount = errs.payableAccount = t('parties.bothRequired', 'Both AR and AP accounts required when opening balance is set')
    }
    setFormErrors(errs)
    return Object.keys(errs).length === 0
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!validateForm()) return
    setSaving(true)
    try {
      const body = {
        type: form.type,
        name: cleanName(form.name),
        email: form.email || undefined,
        phone: form.phone || undefined,
        taxId: form.taxId.trim() || undefined,
        address: form.address || undefined,
        openingBalance: form.openingBalance ? Number(form.openingBalance) : 0,
        receivableAccount: form.receivableAccount || undefined,
        payableAccount: form.payableAccount || undefined,
        ...(tenantId ? { tenant: tenantId } : {}),
      }
      if (editing) {
        await api(`/parties/${editing}`, { method: 'PATCH', body })
      } else {
        await api('/parties', { method: 'POST', body })
      }
      setForm(emptyForm)
      setEditing(null)
      setShowForm(false)
      await load()
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : editing
            ? t('parties.updateFailed', 'Failed to update party')
            : t('parties.createFailed', 'Failed to create party'),
      )
    }
    setSaving(false)
  }

  const remove = async (id: number) => {
    if (!window.confirm(t('parties.deleteConfirm', 'Delete this party?'))) return
    try {
      // Queued to the offline outbox — resolves local ids, and if the row
      // hasn't synced yet the optimistic row is simply dropped. When offline
      // the delete flushes on reconnect (api() toasts "queued").
      await api(`/parties/${id}`, { method: 'DELETE' })
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('parties.deleteFailed', 'Failed to delete party'))
    }
  }

  const filtered = parties.filter(
    (p) => !filter || p.type === filter || (filter === 'both' && p.type === 'both'),
  )

  const [searchParams, setSearchParams] = useSearchParams()
  const urlSortKey = searchParams.get('sort') || 'name'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'asc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback((_q: string, s: SortState) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (_q) params.set('q', _q); else params.delete('q')
      if (s.key && s.key !== 'name') params.set('sort', s.key); else params.delete('sort')
      if (s.key && s.dir !== 'asc') params.set('dir', s.dir); else params.delete('dir')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(filtered, {
    searchable: (p) =>
      [p.name, p.email || '', p.phone || '', p.taxId || '', p.type].join(' '),
    valueOf: (p, key) => {
      switch (key) {
        case 'opening':
          return Number(p.openingBalance) || 0
        default:
          return (p as unknown as Record<string, unknown>)[key] as
            | string
            | number
            | undefined
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
    initialQuery: urlQuery,
    initialSort: { key: urlSortKey, dir: urlSortDir },
    onChange: syncToUrl,
  })

  return (
    <div className="w-full">
    <PageGuide
      storageKey="parties-page"
      title={t('parties.guideTitle', 'Parties Guide')}
      description="Manage customers, vendors and other parties used across vouchers, donations and memberships."
      tips={[
        "Use the filter chips to switch between All, Customer and Vendor.",
        "Click 'New party' to add a party with contact and tax details.",
        "Import/Export CSV for bulk party management.",
      ]}
    />
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">{t('parties.title', 'Parties')}</h1>
        <div className="flex items-center gap-2">
          {can('parties', 'create') && (
            <LiquidButton
              onClick={() => fileInputRef.current?.click()}
              variant="outline"
              size="sm"
            >
              <Upload size={14} /> {t('import.button', 'Import')}
            </LiquidButton>
          )}
          {can('parties', 'create') && (
            <LiquidButton
              onClick={() => setAiImportOpen(true)}
              variant="outline"
              size="sm"
              title={t('parties.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
            >
              <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
            </LiquidButton>
          )}
          {can('parties', 'export') && (
            <LiquidButton
              onClick={() => downloadCsv('parties.csv', ['Name', 'Type', 'Phone', 'Email', 'Opening Balance'],
                visible.map((p) => [p.name, p.type, p.phone || '', p.email || '', p.openingBalance || 0]))
              }
              disabled={visible.length === 0}
              variant="outline"
              size="sm"
            >
              <Download size={14} /> CSV
            </LiquidButton>
          )}
          {can('parties', 'create') && (
            <LiquidButton
              onClick={openNew}
              variant="accent"
              size="sm"
            >
              <Plus size={14} />
              {t('parties.newParty', 'New party')}
            </LiquidButton>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          try {
            const parsed = await parseImportFile<Record<string, unknown>>(file, 'parties')
            setImportData({ collection: parsed.collection, docs: parsed.docs })
          } catch (err) {
            pushToast(
              'error',
              t('coa.parseFailed', 'Parse failed'),
              err instanceof Error ? err.message : String(err),
            )
          }
          e.target.value = ''
        }}
      />

      <div className="mt-2">
        <DataStatus />
      </div>

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <Drawer
        isOpen={showForm}
        onClose={() => { setShowForm(false); setEditing(null) }}
        width="wide"
        title={editing ? t('parties.editParty', 'Edit Party') : t('parties.createParty', 'New Party')}
        subtitle={
          editing
            ? t(
                'parties.editSubtitle',
                t('parties.editDesc', 'Modify party details and AR/AP account assignments.'),
              )
            : t('parties.newSubtitle', 'Create a new customer, vendor, or both.')
        }
      >
        <form onSubmit={save} className="space-y-4">
          {/* Phones get one field per row; the drawer is only ~420px at sm+, so
              two columns is the widest layout these inputs can take. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-700">
              {t('common.name', 'Name')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={`mt-1 w-full rounded border px-3 py-2 text-sm outline-none focus:border-slate-500 ${
                  formErrors.name ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-300 text-slate-700 focus:border-slate-500'
                }`}
              />
              {formErrors.name && <span className="mt-1 text-xs text-red-600">{formErrors.name}</span>}
            </label>
            <label className="text-sm text-slate-700">
              {t('common.type', 'Type')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
              <select
                value={form.type}
                onChange={(e) =>
                  setForm({ ...form, type: e.target.value as Party['type'] })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              >
                {TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {t(`parties.${pt}`, TYPE_LABELS[pt])}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.email', 'Email')}
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.phone', 'Phone')}
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.taxId', 'Tax ID / PAN')}
              <input
                value={form.taxId}
                onChange={(e) => setForm({ ...form, taxId: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.openingBalance', 'Opening balance')}
              <input
                type="number"
                step="0.01"
                value={form.openingBalance}
                onChange={(e) =>
                  setForm({ ...form, openingBalance: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.arAccount', 'AR account')}{' '}
              {(form.type === 'customer' || form.type === 'both') && (
                <span className="text-crimson-600 font-bold ml-0.5">*</span>
              )}
              <select
                value={form.receivableAccount}
                onChange={(e) => setForm({ ...form, receivableAccount: e.target.value })}
                className={`mt-1 w-full rounded border px-3 py-2 text-sm outline-none focus:border-slate-500 ${
                  formErrors.receivableAccount ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-300 text-slate-700 focus:border-slate-500'
                }`}
              >
                {!!globalAr && <option value="">{t('parties.defaultAr', 'Default (global AR)')}</option>}
                {!globalAr && <option value="">{t('parties.selectAr', '— Select receivable control account —')}</option>}
                {controlAccounts('ar').map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code ? `${a.code} — ` : ''}{a.name}
                  </option>
                ))}
              </select>
              {formErrors.receivableAccount && <span className="mt-1 text-xs text-red-600">{formErrors.receivableAccount}</span>}
            </label>
            <label className="text-sm text-slate-700">
              {t('parties.apAccount', 'AP account')}{' '}
              {(form.type === 'vendor' || form.type === 'both') && (
                <span className="text-crimson-600 font-bold ml-0.5">*</span>
              )}
              <select
                value={form.payableAccount}
                onChange={(e) => setForm({ ...form, payableAccount: e.target.value })}
                className={`mt-1 w-full rounded border px-3 py-2 text-sm outline-none focus:border-slate-500 ${
                  formErrors.payableAccount ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-300 text-slate-700 focus:border-slate-500'
                }`}
              >
                {!!globalAp && <option value="">{t('parties.defaultAp', 'Default (global AP)')}</option>}
                {!globalAp && <option value="">{t('parties.selectAp', '— Select payable control account —')}</option>}
                {controlAccounts('ap').map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code ? `${a.code} — ` : ''}{a.name}
                  </option>
                ))}
              </select>
              {formErrors.payableAccount && <span className="mt-1 text-xs text-red-600">{formErrors.payableAccount}</span>}
            </label>
            <label className="col-span-1 text-sm text-slate-700 sm:col-span-2">
              {t('parties.address', 'Address')}
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
            <LiquidButton
              type="submit"
              disabled={saving}
              variant="accent"
              size="sm"
              className="w-full sm:w-auto"
            >
              {saving
                ? t('common.saving', 'Saving…')
                : editing
                  ? t('parties.update', 'Update')
                  : t('common.save', 'Save')}
            </LiquidButton>
            <LiquidButton
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => { setShowForm(false); setEditing(null) }}
            >
              {t('common.cancel', 'Cancel')}
            </LiquidButton>
          </div>
        </form>
      </Drawer>

      {loading && parties.length === 0 ? (
        <TableSkeleton />
      ) : (
        <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-slate-500">
            {t('parties.filterLabel', 'Filter')}
          </span>
          {['', ...TYPES].map((ft) => (
            <button
              key={ft}
              onClick={() => setFilter(ft)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                filter === ft
                  ? 'bg-crimson-600 text-white'
                  : 'border border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {ft === '' ? t('common.all', 'All') : t(`parties.${ft}`, ft.charAt(0).toUpperCase() + ft.slice(1))}
          </button>
          ))}
        </div>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('parties.searchPlaceholder', 'Search name, email, phone…')}
        />
      </div>

      <div className="mt-3 rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
              <SortableTh label={t('parties.colName', 'Name')} sortKey="name" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('parties.colType', 'Type')} sortKey="type" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('parties.colEmail', 'Email')} sortKey="email" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('parties.colPhone', 'Phone')} sortKey="phone" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('parties.colTaxId', 'Tax ID')} sortKey="taxId" sort={sort} onSort={toggleSort} />
              <SortableTh label={t('parties.colOpening', 'Opening')} sortKey="opening" sort={sort} onSort={toggleSort} align="right" />
              <th className="px-4 py-2">{t('parties.colAccounts', 'Accounts')}</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                  {t('parties.noParties', 'No parties yet.')}
                </td>
              </tr>
            )}
            {visible.map((p) => (
              <tr key={p.id} className="border-b border-slate-50">
                <td className="px-4 py-2 font-medium text-slate-800">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span>{p.name}</span>
                    <RowSyncPill state={rowSync(p.id)} collection="parties" rowId={p.id} />
                  </span>
                </td>
                <td className="px-4 py-2 text-slate-500">
                  {t(`parties.${p.type}`, TYPE_LABELS[p.type] || p.type)}
                </td>
                <td className="px-4 py-2 text-slate-600">{p.email || '—'}</td>
                <td className="px-4 py-2 text-slate-600">{p.phone || '—'}</td>
                <td className="px-4 py-2 font-mono text-slate-500">
                  {p.taxId || '—'}
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-700">
                  {Number(p.openingBalance || 0).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                  })}
                </td>
                <td className="px-4 py-2 text-xs text-slate-500">
                  {(() => {
                    const ids = [
                      p.receivableAccount && 'AR',
                      p.payableAccount && 'AP',
                    ].filter(Boolean)
                    return ids.length ? ids.join(' · ') : '—'
                  })()}
                </td>
                <td className="px-4 py-2 text-right">
                  {(can('parties', 'edit') || can('parties', 'delete')) && (
                    <ActionMenu
                    items={[
                      ...(can('parties', 'edit')
                        ? [{
                            label: t('common.edit', 'Edit'),
                            icon: <Pencil size={13} />,
                            onClick: () => startEdit(p),
                          }]
                        : []),
                      ...(can('parties', 'delete')
                        ? [{
                            label: t('common.delete', 'Delete'),
                            icon: <Trash2 size={13} />,
                            danger: true,
                            onClick: () => remove(p.id),
                          }]
                        : []),
                    ]}
                  />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
        </>
      )}

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection="parties"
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
