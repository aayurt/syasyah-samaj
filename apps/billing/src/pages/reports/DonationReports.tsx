/* ================================================================
 * Donation reports — register, donor-wise, mode-wise, restriction-wise,
 * fund-wise, project-wise, in-kind and reversal views.
 *
 * Every figure is derived from the donation receipt documents already in the
 * local cache, so the page renders instantly and refreshes in the background.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { fmt } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { useCachedList } from '../../lib/useCachedList'
import { useTenantQuery } from '../../lib/tenant'
import { adToBsString } from '../../lib/nepaliDate'
import { exportReportExcel } from '../../lib/reportExcel'
import { exportReportPdf } from '../../lib/pdf'
import type { Account } from '../../lib/types'
import {
  DONATION_RESTRICTIONS,
  toDonationRow,
  type DonationCategory,
  type DonationDocument,
  type DonationRestriction,
  type DonationRow,
  type FundRecord,
} from '../../lib/donations'
import ReportLayout, { DateFilter } from '../../components/ReportLayout'
import DataStatus from '../../components/DataStatus'
import { ReportSkeleton } from '../../components/Skeleton'

type ReportKind =
  | 'register'
  | 'donor'
  | 'mode'
  | 'restriction'
  | 'fund'
  | 'project'
  | 'in-kind'
  | 'assets'
  | 'reversed'

interface TabDef {
  key: ReportKind
  label: string
}

export default function DonationReports() {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const docsState = useCachedList<DonationDocument>('documents', {
    where: JSON.stringify({ docType: { equals: 'donation-receipt' } }),
    sort: '-date',
    limit: 5000,
    depth: 1,
    ...tenantQuery,
  })
  const fundsState = useCachedList<FundRecord>('funds', { sort: 'code', limit: 500, ...tenantQuery })
  useCachedList<Account>('gl-accounts', { sort: 'code', limit: 2000, ...tenantQuery })

  const [kind, setKind] = useState<ReportKind>('register')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [restriction, setRestriction] = useState<DonationRestriction | ''>('')
  const [category, setCategory] = useState<DonationCategory | ''>('')
  const [fundId, setFundId] = useState('')

  const rows = useMemo(() => docsState.docs.map(toDonationRow), [docsState.docs])

  const fundsById = useMemo(() => {
    const map = new Map<string, FundRecord>()
    for (const f of fundsState.docs) map.set(String(f.id), f)
    return map
  }, [fundsState.docs])

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (from && r.date < from) return false
      if (to && r.date > to) return false
      if (restriction && r.restriction !== restriction) return false
      if (category && r.category !== category) return false
      if (fundId && r.fundId !== fundId) return false
      return true
    })
  }, [rows, from, to, restriction, category, fundId])

  const isPosted = (r: DonationRow) => r.status === 'posted'
  const posted = useMemo(() => filtered.filter(isPosted), [filtered])

  const tabs: TabDef[] = useMemo(
    () => [
      { key: 'register', label: t('donations.reports.register', 'Donation register') },
      { key: 'donor', label: t('donations.reports.donor', 'Donor-wise') },
      { key: 'mode', label: t('donations.reports.mode', 'Cash vs bank') },
      { key: 'restriction', label: t('donations.reports.restriction', 'Restricted vs unrestricted') },
      { key: 'fund', label: t('donations.reports.fund', 'Fund-wise') },
      { key: 'project', label: t('donations.reports.project', 'Project-wise') },
      { key: 'in-kind', label: t('donations.reports.inKind', 'In-kind register') },
      { key: 'assets', label: t('donations.reports.assets', 'Donated assets') },
      { key: 'reversed', label: t('donations.reports.reversed', 'Voided / reversed') },
    ],
    [t],
  )

  const group = (keyFn: (r: DonationRow) => string, valueFn: (r: DonationRow) => number = (r) => r.amount) => {
    const map = new Map<string, { count: number; total: number }>()
    for (const r of posted) {
      const key = keyFn(r) || '—'
      const bucket = map.get(key) ?? { count: 0, total: 0 }
      bucket.count += 1
      bucket.total += valueFn(r)
      map.set(key, bucket)
    }
    return [...map.entries()]
      .map(([label, v]) => ({ label, count: v.count, total: Math.round(v.total * 100) / 100 }))
      .sort((a, b) => b.total - a.total)
  }

  const groupForKind = useMemo(() => {
    switch (kind) {
      case 'donor':
        return group((r) => r.donorName)
      case 'mode':
        return group((r) => r.paymentMethod || 'other')
      case 'restriction':
        return group((r) => r.restriction)
      case 'fund':
        return group((r) => r.fundName || t('donations.noFundAssigned', 'General (no fund)'))
      case 'project':
        return group((r) => r.projectRef || r.programRef || t('donations.noProject', 'Unassigned'))
      default:
        return []
    }
  }, [kind, posted, t])

  const inKindRows = useMemo(() => posted.filter((r) => r.type === 'in-kind'), [posted])
  const assetIds = useMemo(
    () =>
      new Set(
        docsState.docs
          .filter((d) => d.donation?.type === 'in-kind' && d.donation?.inKind?.category === 'fixed-asset')
          .map((d) => String(d.id)),
      ),
    [docsState.docs],
  )
  const assetRows = useMemo(() => inKindRows.filter((r) => assetIds.has(r.id)), [inKindRows, assetIds])
  const reversedRows = useMemo(() => filtered.filter((r) => r.status === 'void'), [filtered])

  const totalValue = posted.reduce((s, r) => s + r.amount, 0)
  const inKindValue = posted.filter((r) => r.type === 'in-kind').reduce((s, r) => s + r.amount, 0)
  const restrictedValue = posted
    .filter((r) => r.restriction !== 'unrestricted')
    .reduce((s, r) => s + r.amount, 0)

  const exportBase = (label: string): [string, string][] => [
    [t('common.from', 'From'), from || t('reports.allTime', 'All time')],
    [t('common.to', 'To'), to || t('reports.allTime', 'All time')],
    [t('donations.totalValue', 'Total value'), fmt(totalValue)],
    [t('reports.postedOnly', 'Posted only'), t('common.yes', 'Yes')],
    [label, ''],
  ]

  const csvFor = (): { headers: string[]; rows: (string | number)[][]; name: string } => {
    if (kind === 'register' || kind === 'reversed' || kind === 'in-kind' || kind === 'assets') {
      const list = kind === 'reversed' ? reversedRows : kind === 'in-kind' ? inKindRows : kind === 'assets' ? assetRows : posted
      return {
        name: `donation-${kind}.csv`,
        headers: [
          'Number',
          'Date',
          'BS date',
          'Donor',
          'Type',
          'Category',
          'Restriction',
          'Fund',
          'Project',
          'Payment mode',
          'Value',
          'Status',
        ],
        rows: list.map((r) => [
          r.number,
          r.date,
          adToBsString(r.date),
          r.donorName,
          r.type,
          r.category,
          r.restriction,
          r.fundName,
          r.projectRef || r.programRef || '',
          r.paymentMethod,
          r.amount,
          r.status,
        ]),
      }
    }
    return {
      name: `donation-${kind}.csv`,
      headers: [t('reports.group', 'Group'), t('reports.count', 'Count'), t('common.amount', 'Amount')],
      rows: groupForKind.map((g) => [g.label, g.count, g.total]),
    }
  }

  const pdfOptions = () => {
    const { name } = csvFor()
    if (kind === 'register' || kind === 'reversed' || kind === 'in-kind' || kind === 'assets') {
      const list = kind === 'reversed' ? reversedRows : kind === 'in-kind' ? inKindRows : kind === 'assets' ? assetRows : posted
      return {
        filename: name.replace('.csv', '.pdf'),
        title: tabs.find((x) => x.key === kind)?.label ?? t('donations.reportTitle', 'Donation report'),
        meta: exportBase(''),
        tables: [
          {
            columns: ['#', 'Date', 'Donor', 'Mode', 'Restriction', 'Value'],
            rows: list.map((r) => [r.number, r.date, r.donorName, r.paymentMethod, r.restriction, r.amount]),
            totals: [t('common.total', 'Total'), '', '', '', '', list.reduce((s, r) => s + r.amount, 0)],
          },
        ],
      }
    }
    return {
      filename: name.replace('.csv', '.pdf'),
      title: tabs.find((x) => x.key === kind)?.label ?? t('donations.reportTitle', 'Donation report'),
      meta: exportBase(''),
      tables: [
        {
          columns: [t('reports.group', 'Group'), t('reports.count', 'Count'), t('common.amount', 'Amount')],
          rows: groupForKind.map((g) => [g.label, g.count, g.total]),
          totals: [t('common.total', 'Total'), groupForKind.reduce((s, g) => s + g.count, 0), totalValue],
        },
      ],
    }
  }

  const exportCsv = async () => {
    const { name, headers, rows: data } = csvFor()
    const { downloadCsv } = await import('../../lib/csv')
    downloadCsv(name, headers, data)
  }

  const exportExcel = async () => {
    const { name, headers, rows: data } = csvFor()
    await exportReportExcel({
      filename: name.replace('.csv', '.xlsx'),
      title: tabs.find((x) => x.key === kind)?.label ?? t('donations.reportTitle', 'Donation report'),
      tables: [{ columns: headers, rows: data }],
    })
  }

  const exportPdf = () => exportReportPdf(pdfOptions())

  const renderGrouped = () => (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">
              {kind === 'donor'
                ? t('donations.donor', 'Donor')
                : kind === 'mode'
                  ? t('donations.paymentMethod', 'Mode')
                  : kind === 'restriction'
                    ? t('donations.restriction', 'Restriction')
                    : kind === 'fund'
                      ? t('donations.fund', 'Fund')
                      : t('donations.projectRef', 'Project')}
            </th>
            <th className="px-3 py-2 text-right font-medium">{t('reports.count', 'Count')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('common.amount', 'Amount')}</th>
            <th className="px-3 py-2 text-right font-medium">%</th>
          </tr>
        </thead>
        <tbody>
          {groupForKind.map((g) => (
            <tr key={g.label} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-2 capitalize text-slate-700">{g.label}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-600">{g.count}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-800">{fmt(g.total)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                {totalValue ? ((g.total / totalValue) * 100).toFixed(1) + '%' : '—'}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300 font-semibold text-slate-900">
            <td className="px-3 py-2">{t('common.total', 'Total')}</td>
            <td className="px-3 py-2 text-right tabular-nums">{posted.length}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(totalValue)}</td>
            <td className="px-3 py-2 text-right">100%</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )

  const renderRegister = (list: DonationRow[], showKind = false) => (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">{t('donations.receiptNo', 'Receipt')}</th>
            <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
            <th className="px-3 py-2 font-medium">{t('donations.donor', 'Donor')}</th>
            {showKind ? <th className="px-3 py-2 font-medium">{t('common.type', 'Type')}</th> : null}
            <th className="px-3 py-2 font-medium">{t('donations.paymentMethod', 'Mode')}</th>
            <th className="px-3 py-2 font-medium">{t('donations.restriction', 'Restriction')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('common.amount', 'Amount')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-2 font-mono text-xs text-slate-600">{r.number || '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-600">{r.date}</td>
              <td className="px-3 py-2 text-slate-700">{r.donorName}</td>
              {showKind ? <td className="px-3 py-2 capitalize text-slate-600">{r.type}</td> : null}
              <td className="px-3 py-2 capitalize text-slate-600">{r.paymentMethod}</td>
              <td className="px-3 py-2 capitalize text-slate-600">{r.restriction}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-800">{fmt(r.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300 font-semibold text-slate-900">
            <td className="px-3 py-2" colSpan={showKind ? 5 : 4}>
              {t('common.total', 'Total')} ({list.length})
            </td>
            <td className="px-3 py-2 text-right tabular-nums" colSpan={2}>
              {fmt(list.reduce((s, r) => s + r.amount, 0))}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )

  const content = () => {
    if (kind === 'in-kind') return renderRegister(inKindRows, true)
    if (kind === 'assets') return renderRegister(assetRows, true)
    if (kind === 'reversed') return renderRegister(reversedRows, true)
    if (kind === 'register') return renderRegister(posted)
    return renderGrouped()
  }

  return (
    <ReportLayout
      title={t('donations.reportTitle', 'Donation reports')}
      backTo="/reports"
      description={t(
        'donations.reportSubtitle',
        'Register, donor and fund analysis of donation receipts. Totals include posted receipts only.',
      )}
      loading={docsState.loading && rows.length === 0}
      error={docsState.error}
      hasData={filtered.length > 0 || groupForKind.length > 0}
      onExportCsv={exportCsv}
      onExportExcel={exportExcel}
      onExportPdf={exportPdf}
      pdfTitle={t('donations.reportTitle', 'Donation reports')}
      pdfSubtitle={`${from || t('reports.allTime', 'All time')} – ${to || t('reports.allTime', 'All time')}`}
      pdfMeta={exportBase('')}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <span className="text-xs text-slate-400">
            {t('reports.records', 'records')}: {docsState.docs.length}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <DateFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('donations.restriction', 'Restriction')}</label>
              <select
                value={restriction}
                onChange={(e) => setRestriction(e.target.value as DonationRestriction | '')}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="">{t('reports.all', 'All')}</option>
                {DONATION_RESTRICTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('donations.donorCategory', 'Category')}</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DonationCategory | '')}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="">{t('reports.all', 'All')}</option>
                {(['individual', 'corporate', 'community', 'government', 'other'] as const).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('donations.fund', 'Fund')}</label>
              <select
                value={fundId}
                onChange={(e) => setFundId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="">{t('reports.all', 'All')}</option>
                {fundsState.docs.map((f) => (
                  <option key={String(f.id)} value={String(f.id)}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="ml-auto flex gap-4 text-right text-xs">
              <div>
                <p className="text-slate-400">{t('donations.kpiCount', 'Donations')}</p>
                <p className="font-semibold tabular-nums text-slate-800">{posted.length}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('donations.totalValue', 'Total value')}</p>
                <p className="font-semibold tabular-nums text-emerald-600">{fmt(totalValue)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('donations.inKindValue', 'In-kind')}</p>
                <p className="font-semibold tabular-nums text-slate-800">{fmt(inKindValue)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('donations.restrictedValue', 'Restricted')}</p>
                <p className="font-semibold tabular-nums text-amber-600">{fmt(restrictedValue)}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setKind(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                kind === tab.key ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {docsState.loading && rows.length === 0 ? <ReportSkeleton sections={4} /> : content()}

        <p className="text-[11px] text-slate-400">
          {t(
            'donations.reportNote',
            'Fund-wise restricted balances are reconciled against the GL on the Funds page. This page never posts entries.',
          )}
          {kind === 'fund' && fundsById.size > 0
            ? ` ${t('donations.reportFundHint', 'Open a fund ledger for the audited event stream.')}`
            : ''}
        </p>
      </div>
    </ReportLayout>
  )
}
