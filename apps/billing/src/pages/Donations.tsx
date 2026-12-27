/* ================================================================
 * Donations — dashboard + register.
 *
 * Posted receipts drive every KPI total; the register can also be filtered
 * to pipeline statuses (draft/submitted/approved) for follow-up work.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Banknote,
  Download,
  Gift,
  HeartHandshake,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react'
import { fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { useT } from '../lib/i18n'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import type { Party } from '../lib/types'
import {
  type FundRecord,
  donationKpis,
  filterDonations,
  toDonationRow,
  type DonationCategory,
  type DonationFilters,
  type DonationRestriction,
  type DonationType,
} from '../lib/donations'
import SearchSelect from '../components/SearchSelect'
import StatusPill from '../components/StatusPill'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { TableSkeleton } from '../components/Skeleton'
import PageGuide from '../components/PageGuide'

const TYPE_OPTIONS: { value: DonationType; label: string }[] = [
  { value: 'monetary', label: 'Monetary' },
  { value: 'in-kind', label: 'In-kind' },
]
const CATEGORY_OPTIONS: { value: DonationCategory; label: string }[] = [
  { value: 'individual', label: 'Individual' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'community', label: 'Community' },
  { value: 'government', label: 'Government' },
  { value: 'other', label: 'Other' },
]
const RESTRICTION_OPTIONS: { value: DonationRestriction; label: string }[] = [
  { value: 'unrestricted', label: 'Unrestricted' },
  { value: 'restricted', label: 'Restricted' },
  { value: 'project', label: 'Project' },
  { value: 'program', label: 'Program' },
  { value: 'purpose', label: 'Purpose' },
  { value: 'endowment', label: 'Endowment' },
]
const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'posted', label: 'Posted' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'void', label: 'Void' },
]

const EMPTY_FILTERS: DonationFilters = {
  from: '',
  to: '',
  type: 'all',
  category: 'all',
  fundId: 'all',
  restriction: 'all',
  donorId: 'all',
  status: 'all',
  query: '',
}

function KpiCard({
  icon,
  label,
  value,
  hint,
  tone = 'slate',
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint?: string
  tone?: 'slate' | 'emerald' | 'sky' | 'violet' | 'amber'
}) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-600',
    emerald: 'bg-emerald-100 text-emerald-700',
    sky: 'bg-sky-100 text-sky-700',
    violet: 'bg-violet-100 text-violet-700',
    amber: 'bg-amber-100 text-amber-700',
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-800">{value}</p>
          {hint ? <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p> : null}
        </div>
        <span className={`rounded-lg p-2 ${tones[tone]}`}>{icon}</span>
      </div>
    </div>
  )
}

export default function Donations() {
  const navigate = useNavigate()
  const t = useT()
  const rowSync = useRowSyncStates('documents')
  const tenantQuery = useTenantQuery()
  const [filters, setFilters] = useState<DonationFilters>(EMPTY_FILTERS)

  const docsState = useCachedList<Record<string, unknown>>('documents', {
    where: JSON.stringify({ docType: { equals: 'donation-receipt' } }),
    sort: '-date',
    limit: 1000,
    depth: 1,
    ...tenantQuery,
  })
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

  const rows = useMemo(
    () => (docsState.docs ?? []).map((d) => toDonationRow(d)),
    [docsState.docs],
  )
  const kpis = useMemo(() => donationKpis(rows), [rows])
  const filtered = useMemo(() => filterDonations(rows, filters), [rows, filters])

  const donorOptions = useMemo(
    () =>
      (donorsState.docs ?? []).map((p) => ({
        value: String(p.id),
        label: p.name,
        sublabel: (p as unknown as { donorCode?: string }).donorCode,
      })),
    [donorsState.docs],
  )
  const fundOptions = useMemo(
    () => [
      { value: 'all', label: t('donations.allFunds', 'All funds') },
      ...(fundsState.docs ?? []).map((f) => ({ value: String(f.id), label: f.name })),
    ],
    [fundsState.docs, t],
  )

  const set = <K extends keyof DonationFilters>(key: K, value: DonationFilters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }))

  const reset = () => setFilters({ ...EMPTY_FILTERS })

  const exportCsv = () => {
    downloadCsv(
      'donations-register.csv',
      [
        t('donations.csvDate', 'Date'),
        t('donations.csvNumber', 'Receipt No.'),
        t('donations.csvDonor', 'Donor'),
        t('donations.csvType', 'Type'),
        t('donations.csvCategory', 'Category'),
        t('donations.csvRestriction', 'Restriction'),
        t('donations.csvFund', 'Fund'),
        t('donations.csvAmount', 'Amount'),
        t('donations.csvStatus', 'Status'),
      ],
      filtered.map((r) => [
        r.date,
        r.number,
        r.donorName,
        r.type,
        r.category,
        r.restriction,
        r.fundName,
        r.amount,
        r.status,
      ]),
    )
  }

  const loading = docsState.loading && rows.length === 0
  const error = docsState.error

  return (
    <div className="space-y-4">
    <PageGuide
      storageKey="donations-page"
      title={t('donations.guideTitle', 'Donations Guide')}
      description="Record and track monetary and in-kind donations, restricted funds and receipts."
      tips={[
        "Click 'New donation' to record a donation and issue a receipt.",
        "Link donations to funds and donors for reporting.",
        "Export CSV for donation registers.",
      ]}
    />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">
            {t('donations.title', 'Donations')}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t(
              'donations.subtitle',
              'Record and track monetary and in-kind donations, restricted funds and receipts.',
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <button
            onClick={() => navigate('/donors')}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Users size={14} /> {t('donations.donors', 'Donors')}
          </button>
          <button
            onClick={() => navigate('/funds')}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Lock size={14} /> {t('donations.funds', 'Funds')}
          </button>
          <button
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> CSV
          </button>
          <button
            onClick={() => navigate('/donations/new')}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('donations.newDonation', 'New donation')}
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          icon={<HeartHandshake size={16} />}
          label={t('donations.kpiTotal', 'Received (posted)')}
          value={fmt(kpis.postedTotal)}
          hint={`${kpis.postedCount} ${t('donations.receipts', 'receipts')}`}
          tone="emerald"
        />
        <KpiCard
          icon={<Banknote size={16} />}
          label={t('donations.kpiMonetary', 'Monetary')}
          value={fmt(kpis.monetary)}
          tone="sky"
        />
        <KpiCard
          icon={<Gift size={16} />}
          label={t('donations.kpiInKind', 'In-kind')}
          value={fmt(kpis.inKind)}
          tone="violet"
        />
        <KpiCard
          icon={<Lock size={16} />}
          label={t('donations.kpiRestricted', 'Restricted')}
          value={fmt(kpis.restricted)}
          hint={`${fmt(kpis.unrestricted)} ${t('donations.unrestricted', 'unrestricted')}`}
          tone="amber"
        />
        <KpiCard
          icon={<Users size={16} />}
          label={t('donations.kpiDonors', 'Donors')}
          value={String(kpis.donors)}
          hint={`${kpis.pendingCount} ${t('donations.pending', 'pending')}`}
        />
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-3">
          <label className="relative min-w-[200px] flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              value={filters.query ?? ''}
              onChange={(e) => set('query', e.target.value)}
              placeholder={t('donations.searchPlaceholder', 'Search receipt, donor, narration…')}
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
            />
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={filters.from}
              onChange={(e) => set('from', e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              aria-label={t('common.from', 'From')}
            />
            <span className="text-xs text-slate-400">→</span>
            <input
              type="date"
              value={filters.to}
              onChange={(e) => set('to', e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              aria-label={t('common.to', 'To')}
            />
          </div>
          <select
            value={filters.type}
            onChange={(e) => set('type', e.target.value as DonationFilters['type'])}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            <option value="all">{t('donations.allTypes', 'All types')}</option>
            {TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t(`donations.type.${o.value}`, o.label)}
              </option>
            ))}
          </select>
          <select
            value={filters.category}
            onChange={(e) => set('category', e.target.value as DonationFilters['category'])}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            <option value="all">{t('donations.allCategories', 'All categories')}</option>
            {CATEGORY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t(`donations.category.${o.value}`, o.label)}
              </option>
            ))}
          </select>
          <select
            value={filters.restriction}
            onChange={(e) =>
              set('restriction', e.target.value as DonationFilters['restriction'])
            }
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            <option value="all">{t('donations.allRestrictions', 'All restrictions')}</option>
            {RESTRICTION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t(`donations.restriction.${o.value}`, o.label)}
              </option>
            ))}
          </select>
          <div className="min-w-[160px]">
            <select
              value={filters.fundId}
              onChange={(e) => set('fundId', e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              {fundOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-[180px]">
            <SearchSelect
              options={[{ value: 'all', label: t('donations.allDonors', 'All donors') }, ...donorOptions]}
              value={filters.donorId ?? 'all'}
              onChange={(v) => set('donorId', v)}
              placeholder={t('donations.allDonors', 'All donors')}
            />
          </div>
          <select
            value={filters.status}
            onChange={(e) => set('status', e.target.value)}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t(`donations.statusOption.${o.value}`, o.label)}
              </option>
            ))}
          </select>
          <button
            onClick={reset}
            title={t('common.reset', 'Reset')}
            className="flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-500 hover:bg-slate-50"
          >
            <RotateCcw size={14} />
          </button>
        </div>

        {loading ? (
          <div className="p-4">
            <TableSkeleton rows={5} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <HeartHandshake size={28} className="mx-auto text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-600">
              {t('donations.empty', 'No donations yet')}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('donations.emptyHint', 'Record the first donation to start the register.')}
            </p>
            <button
              onClick={() => navigate('/donations/new')}
              className="mt-3 rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-white hover:bg-slate-700"
            >
              {t('donations.newDonation', 'New donation')}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
                  <th className="px-3 py-2 font-medium">{t('donations.receiptNo', 'Receipt')}</th>
                  <th className="px-3 py-2 font-medium">{t('donations.donor', 'Donor')}</th>
                  <th className="px-3 py-2 font-medium">{t('donations.type', 'Type')}</th>
                  <th className="px-3 py-2 font-medium">{t('donations.restriction', 'Restriction')}</th>
                  <th className="px-3 py-2 font-medium">{t('donations.fund', 'Fund')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('common.amount', 'Amount')}</th>
                  <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => navigate(`/donations/${r.id}`)}
                    className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{r.date || '—'}</td>
                    <td className="px-3 py-2 font-medium text-slate-700">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span>{r.number || t('vouchers.draft', 'Draft')}</span>
                        <RowSyncPill state={rowSync(r.id)} collection="documents" rowId={r.id} />
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      <div className="font-medium">{r.donorName || '—'}</div>
                      <div className="text-[11px] capitalize text-slate-400">{r.category}</div>
                    </td>
                    <td className="px-3 py-2 capitalize text-slate-600">{r.type}</td>
                    <td className="px-3 py-2 capitalize text-slate-600">
                      {r.restriction}
                      {r.fundName ? (
                        <div className="text-[11px] text-slate-400">{r.fundName}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{r.fundName || '—'}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                      {fmt(r.amount)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusPill status={r.status === 'posted' ? 'posted' : r.approvalStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 text-sm font-semibold text-slate-700">
                  <td className="px-3 py-2" colSpan={6}>
                    {t('donations.filteredTotal', 'Filtered total')} ({filtered.length})
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {fmt(filtered.reduce((s, r) => s + r.amount, 0))}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
