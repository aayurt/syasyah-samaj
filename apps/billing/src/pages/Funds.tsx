/* ================================================================
 * Funds — designated-fund master with derived balances.
 *
 * Balances come from the server fund ledger (never typed in by hand); the
 * reconciliation column compares that derived balance with the GL balance of
 * the fund's mapped accounts so unrecorded postings surface immediately.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Banknote, Lock, Pencil, Plus, RefreshCw, Search, Trash2, AlertTriangle } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useTenant, useTenantQuery } from '../lib/tenant'
import type { Account } from '../lib/types'
import {
  DONATION_RESTRICTIONS,
  type DonationRestriction,
  type FundRecord,
} from '../lib/donations'
import Drawer from '../components/Drawer'
import StatusPill from '../components/StatusPill'
import AccountSelect from '../components/AccountSelect'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

interface FundReconciliation {
  fundId: number | string
  code: string
  name: string
  ledgerBalance: number
  glBalance: number
  difference: number
  accounts: Array<{ accountId: number; role: string; debit: number; credit: number; signed: number }>
}

const FUND_TYPES = ['general', 'restricted', 'endowment', 'project', 'emergency', 'building', 'other'] as const

interface FundForm {
  code: string
  name: string
  restriction: DonationRestriction
  fundType: string
  purpose: string
  description: string
  startDate: string
  endDate: string
  incomeAccount: string
  liabilityAccount: string
  utilizationAccount: string
  releaseAccount: string
  bankAccount: string
  status: 'active' | 'closed'
  notes: string
}

const EMPTY_FORM: FundForm = {
  code: '',
  name: '',
  restriction: 'unrestricted',
  fundType: 'general',
  purpose: '',
  description: '',
  startDate: '',
  endDate: '',
  incomeAccount: '',
  liabilityAccount: '',
  utilizationAccount: '',
  releaseAccount: '',
  bankAccount: '',
  status: 'active',
  notes: '',
}

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'

export default function Funds() {
  const navigate = useNavigate()
  const t = useT()
  const rowSync = useRowSyncStates('funds')
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const fundsState = useCachedList<FundRecord>('funds', { sort: 'code', limit: 500, ...tenantQuery })
  const accountsState = useCachedList<Account>('gl-accounts', { sort: 'code', limit: 2000, ...tenantQuery })
  const ledgerState = useCachedList<Record<string, unknown>>('fund-ledger-entries', {
    limit: 10000,
    depth: 0,
    ...tenantQuery,
  })

  const [reconciliation, setReconciliation] = useState<FundReconciliation[]>([])
  const [reconLoading, setReconLoading] = useState(true)
  const [reconError, setReconError] = useState('')
  const [query, setQuery] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FundForm>({ ...EMPTY_FORM })
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const loadReconciliation = useCallback(async () => {
    setReconLoading(true)
    setReconError('')
    try {
      const res = await api<{ funds: FundReconciliation[]; mismatched: number }>('/funds/reconciliation', {
        query: { ...(tenantId ? { tenant: String(tenantId) } : {}) },
      })
      setReconciliation(res?.funds ?? [])
    } catch (err) {
      setReconError(err instanceof Error ? err.message : t('funds.reconFailed', 'Could not load fund balances.'))
    } finally {
      setReconLoading(false)
    }
  }, [tenantId, t])

  useEffect(() => {
    void loadReconciliation()
  }, [loadReconciliation])

  /* Contributed / utilised totals are derived from the immutable fund ledger
   * event stream; the server remains authoritative for the closing balance. */
  const fundTotals = useMemo(() => {
    const map = new Map<string, { contributed: number; utilised: number }>()
    for (const entry of ledgerState.docs) {
      const fundId = String((entry.fund as { id?: number } | number | null) && typeof entry.fund === 'object'
        ? (entry.fund as { id: number }).id
        : (entry.fund as number))
      const bucket = map.get(fundId) ?? { contributed: 0, utilised: 0 }
      const amount = Number(entry.amount ?? 0)
      const type = String(entry.type ?? '')
      if (type === 'contribution') bucket.contributed += amount
      else if (type === 'utilisation') bucket.utilised += amount
      map.set(fundId, bucket)
    }
    return map
  }, [ledgerState.docs])

  const reconById = useMemo(() => {
    const map = new Map<string, FundReconciliation>()
    for (const r of reconciliation) map.set(String(r.fundId), r)
    return map
  }, [reconciliation])

  const funds = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = fundsState.docs
    if (!q) return list
    return list.filter((f) =>
      `${f.name} ${f.code ?? ''} ${f.restriction ?? ''} ${f.purpose ?? ''}`.toLowerCase().includes(q),
    )
  }, [fundsState.docs, query])

  const mismatched = reconciliation.filter((r) => Math.abs(r.difference) > 0.005).length
  const totalBalance = reconciliation.reduce((s, r) => s + r.ledgerBalance, 0)
  const restrictedBalance = reconciliation
    .filter((r) => {
      const fund = fundsState.docs.find((f) => String(f.id) === String(r.fundId))
      return fund && fund.restriction !== 'unrestricted'
    })
    .reduce((s, r) => s + r.ledgerBalance, 0)

  const openCreate = () => {
    setForm({ ...EMPTY_FORM })
    setEditingId(null)
    setFormError('')
    setDrawerOpen(true)
  }

  const openEdit = (f: FundRecord) => {
    setForm({
      code: f.code ?? '',
      name: f.name,
      restriction: (f.restriction ?? 'unrestricted') as DonationRestriction,
      fundType: f.fundType ?? 'general',
      purpose: f.purpose ?? '',
      description: f.description ?? '',
      startDate: f.startDate ? String(f.startDate).slice(0, 10) : '',
      endDate: f.endDate ? String(f.endDate).slice(0, 10) : '',
      incomeAccount: f.incomeAccount ? String((f.incomeAccount as { id: number }).id ?? f.incomeAccount) : '',
      liabilityAccount: f.liabilityAccount ? String((f.liabilityAccount as { id: number }).id ?? f.liabilityAccount) : '',
      utilizationAccount: f.utilizationAccount
        ? String((f.utilizationAccount as { id: number }).id ?? f.utilizationAccount)
        : '',
      releaseAccount: f.releaseAccount ? String((f.releaseAccount as { id: number }).id ?? f.releaseAccount) : '',
      bankAccount: f.bankAccount ? String((f.bankAccount as { id: number }).id ?? f.bankAccount) : '',
      status: (f.status ?? 'active') as 'active' | 'closed',
      notes: f.notes ?? '',
    })
    setEditingId(String(f.id))
    setFormError('')
    setDrawerOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) {
      setFormError(t('funds.nameRequired', 'Fund name is required.'))
      return
    }
    setSaving(true)
    setFormError('')
    const body: Record<string, unknown> = {
      name: form.name.trim(),
      code: form.code.trim() || undefined,
      restriction: form.restriction,
      fundType: form.fundType,
      purpose: form.purpose.trim() || undefined,
      description: form.description.trim() || undefined,
      startDate: form.startDate || undefined,
      endDate: form.endDate || undefined,
      incomeAccount: form.incomeAccount ? Number(form.incomeAccount) : undefined,
      liabilityAccount: form.liabilityAccount ? Number(form.liabilityAccount) : undefined,
      utilizationAccount: form.utilizationAccount ? Number(form.utilizationAccount) : undefined,
      releaseAccount: form.releaseAccount ? Number(form.releaseAccount) : undefined,
      bankAccount: form.bankAccount ? Number(form.bankAccount) : undefined,
      status: form.status,
      notes: form.notes.trim() || undefined,
    }
    if (tenantId) body.tenant = Number(tenantId) || tenantId
    try {
      // `funds` is not on the offline sync allow-list, so a queued write would
      // stay in the cache and never reach the server.
      if (editingId) {
        await api(`/funds/${editingId}`, { method: 'PATCH', body, immediate: true })
        pushToast('success', t('funds.updated', 'Fund updated'), form.name.trim())
      } else {
        await api('/funds', { method: 'POST', body, immediate: true })
        pushToast('success', t('funds.created', 'Fund created'), form.name.trim())
      }
      fundsState.setDocs((prev) =>
        editingId
          ? prev.map((f) => (String(f.id) === editingId ? ({ ...f, ...body, id: f.id } as FundRecord) : f))
          : prev,
      )
      setDrawerOpen(false)
      setForm({ ...EMPTY_FORM })
      setEditingId(null)
      void loadReconciliation()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('funds.saveFailed', 'Could not save fund.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (f: FundRecord) => {
    if (!confirm(t('funds.deleteConfirm', 'Delete fund "{name}"? Its ledger history is kept.').replace('{name}', f.name))) return
    try {
      await api(`/funds/${f.id}`, { method: 'DELETE', immediate: true })
      fundsState.setDocs((prev) => prev.filter((x) => String(x.id) !== String(f.id)))
      pushToast('success', t('funds.deleted', 'Fund deleted'), f.name)
    } catch (err) {
      pushToast('error', t('funds.saveFailed', 'Could not save fund.'), err instanceof Error ? err.message : String(err))
    }
  }

  const set = <K extends keyof FundForm>(key: K, value: FundForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="funds-page"
      title={t('funds.guideTitle', 'Funds Guide')}
      description="Restricted and unrestricted designations, their derived balances and reconciliation."
      tips={[
        "Create funds for restricted/unrestricted money.",
        "Reconcile fund balances against donations and expenses.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('funds.title', 'Funds')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('funds.subtitle', 'Restricted and unrestricted designations, their derived balances and reconciliation.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <button
            onClick={() => void loadReconciliation()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} /> {t('common.refresh', 'Refresh')}
          </button>
          <Link
            to="/reports/donations"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            {t('funds.reports', 'Donation reports')}
          </Link>
          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('funds.new', 'New fund')}
          </button>
        </div>
      </div>

      {reconError ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700">{reconError}</div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('funds.kpiBalance', 'Total fund balance')}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-800">{fmt(totalBalance)}</p>
          <p className="text-[11px] text-slate-400">
            {fundsState.docs.length} {t('funds.fundsCount', 'funds')}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('funds.kpiRestricted', 'Restricted balance')}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-800">{fmt(restrictedBalance)}</p>
          <p className="text-[11px] text-slate-400">{t('funds.restrictedHint', 'Must be spent on fund purpose')}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('funds.kpiRecon', 'Reconciliation')}</p>
          <p className={`mt-1 flex items-center gap-1.5 text-xl font-semibold tabular-nums ${mismatched ? 'text-amber-600' : 'text-emerald-600'}`}>
            {mismatched ? <AlertTriangle size={16} /> : null}
            {mismatched ? mismatched : t('funds.clean', 'Clean')}
          </p>
          <p className="text-[11px] text-slate-400">
            {mismatched
              ? t('funds.mismatchedHint', 'Fund ledger differs from GL on mapped accounts')
              : t('funds.cleanHint', 'Fund ledger agrees with GL')}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('funds.searchPlaceholder', 'Search fund name, code, purpose…')}
            className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
          />
        </label>
        <span className="text-xs text-slate-400">
          {funds.length} / {fundsState.docs.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {fundsState.loading && funds.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={5} />
          </div>
        ) : funds.length === 0 ? (
          <div className="p-10 text-center">
            <Lock size={28} className="mx-auto text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-600">{t('funds.empty', 'No funds yet')}</p>
            <p className="mt-1 text-xs text-slate-400">
              {t('funds.emptyHint', 'Create a fund to ring-fence restricted donations.')}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('funds.code', 'Code')}</th>
                <th className="px-3 py-2 font-medium">{t('common.name', 'Name')}</th>
                <th className="px-3 py-2 font-medium">{t('funds.restriction', 'Restriction')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.contributed', 'Contributed')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.utilised', 'Utilised')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.balance', 'Balance')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('funds.variance', 'GL variance')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {funds.map((f) => {
                const recon = reconById.get(String(f.id))
                const variance = recon?.difference ?? 0
                return (
                  <tr key={String(f.id)} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono text-xs text-slate-500">{f.code || '—'}</td>
                    <td className="px-3 py-2">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Link to={`/funds/${f.id}/ledger`} className="font-medium text-slate-700 hover:text-slate-900">
                          {f.name}
                        </Link>
                        <RowSyncPill state={rowSync(f.id)} collection="funds" rowId={f.id} />
                      </span>
                      <div className="text-[11px] capitalize text-slate-400">
                        {f.fundType ?? 'general'} · {f.status ?? 'active'}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusPill status={f.restriction === 'unrestricted' ? 'active' : 'pending'} label={String(f.restriction ?? 'unrestricted')} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                      {fundTotals.has(String(f.id)) ? fmt(fundTotals.get(String(f.id))!.contributed) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                      {fundTotals.has(String(f.id)) ? fmt(fundTotals.get(String(f.id))!.utilised) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                      {recon ? fmt(recon.ledgerBalance) : '—'}
                    </td>
                    <td
                      className={`px-3 py-2 text-right tabular-nums ${
                        Math.abs(variance) > 0.005 ? 'font-medium text-amber-600' : 'text-slate-400'
                      }`}
                    >
                      {recon ? fmt(variance) : reconLoading ? '…' : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to={`/funds/${f.id}/ledger`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                          title={t('funds.ledger', 'Ledger')}
                        >
                          <Banknote size={14} />
                        </Link>
                        <Link
                          to={`/funds/${f.id}/utilization`}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                        >
                          {t('funds.utilise', 'Utilise')}
                        </Link>
                        <button
                          onClick={() => openEdit(f)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                          title={t('common.edit', 'Edit')}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          onClick={() => void handleDelete(f)}
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title={t('common.delete', 'Delete')}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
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
        title={editingId ? t('funds.edit', 'Edit fund') : t('funds.new', 'New fund')}
        width="xl"
      >
        <form onSubmit={handleSave} className="space-y-3 p-4">
          {formError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{formError}</div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.name', 'Name')} *</label>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} className={inputClass} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.code', 'Code')}</label>
              <input
                value={form.code}
                onChange={(e) => set('code', e.target.value)}
                className={inputClass}
                placeholder={t('funds.codeHint', 'Auto from name')}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.restriction', 'Restriction')}</label>
              <select
                value={form.restriction}
                onChange={(e) => set('restriction', e.target.value as DonationRestriction)}
                className={inputClass}
              >
                {DONATION_RESTRICTIONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`funds.restriction.${r}`, r)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.type', 'Fund type')}</label>
              <select value={form.fundType} onChange={(e) => set('fundType', e.target.value)} className={inputClass}>
                {FUND_TYPES.map((f) => (
                  <option key={f} value={f}>
                    {t(`funds.type.${f}`, f)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.startDate', 'Start date')}</label>
              <input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.endDate', 'End date')}</label>
              <input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} className={inputClass} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.purpose', 'Purpose / restriction wording')}</label>
            <input value={form.purpose} onChange={(e) => set('purpose', e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.description', 'Description')}</label>
            <textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={2} className={inputClass} />
          </div>

          <p className="pt-1 text-xs font-semibold text-slate-500">{t('funds.glMapping', 'GL account mapping')}</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.incomeAccount', 'Income account')}</label>
              <AccountSelect accounts={accountsState.docs} value={form.incomeAccount} onChange={(v) => set('incomeAccount', v)} placeholder={t('funds.none', 'None')} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.liabilityAccount', 'Liability account')}</label>
              <AccountSelect accounts={accountsState.docs} value={form.liabilityAccount} onChange={(v) => set('liabilityAccount', v)} placeholder={t('funds.none', 'None')} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.utilizationAccount', 'Utilisation expense')}</label>
              <AccountSelect
                accounts={accountsState.docs}
                value={form.utilizationAccount}
                onChange={(v) => set('utilizationAccount', v)}
                placeholder={t('funds.none', 'None')}
                types={['expense']}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.bankAccount', 'Default cash/bank')}</label>
              <AccountSelect
                accounts={accountsState.docs.filter((a) => a.class === 'cash' || a.class === 'bank')}
                value={form.bankAccount}
                onChange={(v) => set('bankAccount', v)}
                placeholder={t('funds.none', 'None')}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.status', 'Status')}</label>
              <select
                value={form.status}
                onChange={(e) => set('status', e.target.value as 'active' | 'closed')}
                className={inputClass}
              >
                <option value="active">{t('funds.status.active', 'Active')}</option>
                <option value="closed">{t('funds.status.closed', 'Closed')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.notes', 'Notes')}</label>
              <input value={form.notes} onChange={(e) => set('notes', e.target.value)} className={inputClass} />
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
