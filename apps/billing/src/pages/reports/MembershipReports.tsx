/* ================================================================
 * Membership reports — collections register, renewals, category-wise,
 * cash-vs-bank, lifetime grants and arrears.
 *
 * Money figures use posted membership transactions only; arrears use the
 * member validity data. The page is read-only and never posts anything.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { fmt } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { useCachedList } from '../../lib/useCachedList'
import { useTenantQuery } from '../../lib/tenant'
import { adToBsString } from '../../lib/nepaliDate'
import { exportReportExcel } from '../../lib/reportExcel'
import { exportReportPdf } from '../../lib/pdf'
import {
  EFFECTIVE_TXN_STATUSES,
  deriveMemberStatus,
  memberStatusInfo,
  relName,
  toNumber,
  type MemberRecord,
  type MembershipTransaction,
} from '../../lib/membership'
import ReportLayout, { DateFilter } from '../../components/ReportLayout'
import DataStatus from '../../components/DataStatus'
import { ReportSkeleton } from '../../components/Skeleton'

type ReportKind = 'register' | 'renewals' | 'category' | 'mode' | 'lifetime' | 'arrears'

interface GroupRow {
  label: string
  count: number
  gross: number
  discount: number
  net: number
}

export default function MembershipReports() {
  const t = useT()
  const tenantQuery = useTenantQuery()

  const txnsState = useCachedList<MembershipTransaction>('membership-transactions', {
    sort: '-paymentDate',
    limit: 5000,
    depth: 1,
    ...tenantQuery,
  })
  const membersState = useCachedList<MemberRecord>('members', { limit: 5000, depth: 0, ...tenantQuery })

  const [kind, setKind] = useState<ReportKind>('register')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [status, setStatus] = useState<'posted' | 'effective' | 'all'>('posted')
  const [feeType, setFeeType] = useState('')

  const filteredTxns = useMemo(() => {
    return txnsState.docs.filter((txn) => {
      const day = String(txn.paymentDate ?? '').slice(0, 10)
      if (from && day && day < from) return false
      if (to && day && day > to) return false
      if (feeType && txn.feeType !== feeType) return false
      if (status === 'posted' && txn.status !== 'posted') return false
      if (status === 'effective' && !EFFECTIVE_TXN_STATUSES.includes(txn.status)) return false
      return true
    })
  }, [txnsState.docs, from, to, feeType, status])

  const amountOf = (txn: MembershipTransaction) => ({
    gross: toNumber(txn.grossFee ?? txn.grossAmount),
    discount: toNumber(txn.discount ?? txn.discountAmount),
    net: toNumber(txn.netAmount ?? toNumber(txn.grossFee ?? txn.grossAmount) - toNumber(txn.discount ?? txn.discountAmount)),
  })

  const totals = useMemo(() => {
    let gross = 0
    let discount = 0
    let net = 0
    for (const txn of filteredTxns) {
      const a = amountOf(txn)
      gross += a.gross
      discount += a.discount
      net += a.net
    }
    return { gross, discount, net }
  }, [filteredTxns])

  const group = (keyFn: (txn: MembershipTransaction) => string): GroupRow[] => {
    const map = new Map<string, GroupRow>()
    for (const txn of filteredTxns) {
      const key = keyFn(txn) || '—'
      const row = map.get(key) ?? { label: key, count: 0, gross: 0, discount: 0, net: 0 }
      const a = amountOf(txn)
      row.count += 1
      row.gross += a.gross
      row.discount += a.discount
      row.net += a.net
      map.set(key, row)
    }
    return [...map.values()].sort((a, b) => b.net - a.net)
  }

  const categoryGroups = useMemo(() => group((txn) => relName(txn.category)), [filteredTxns])
  const modeGroups = useMemo(() => group((txn) => txn.paymentMethod || 'other'), [filteredTxns])
  const typeGroups = useMemo(() => group((txn) => (txn.feeType ?? 'other').replace('-', ' ')), [filteredTxns])

  const renewalRows = useMemo(() => filteredTxns.filter((txn) => txn.feeType === 'renewal'), [filteredTxns])
  const lifetimeRows = useMemo(() => filteredTxns.filter((txn) => txn.feeType === 'lifetime' || txn.isLifetime), [filteredTxns])

  const arrears = useMemo(() => {
    const rows = membersState.docs
      .map((member) => ({ member, info: memberStatusInfo(member), status: deriveMemberStatus(member) }))
      .filter((row) => row.info.daysLeft != null && row.info.daysLeft <= 30 && !row.member.isLifetime)
      .sort((a, b) => (a.info.daysLeft ?? 0) - (b.info.daysLeft ?? 0))
    return rows
  }, [membersState.docs])

  const expiredCount = arrears.filter((r) => (r.info.daysLeft ?? 0) < 0).length
  const dueSoonCount = arrears.length - expiredCount

  const tabs = useMemo(
    () => [
      { key: 'register' as const, label: t('membership.reports.register', 'Collections register') },
      { key: 'renewals' as const, label: t('membership.reports.renewals', 'Renewals') },
      { key: 'category' as const, label: t('membership.reports.category', 'Category-wise') },
      { key: 'mode' as const, label: t('membership.reports.mode', 'Cash vs bank') },
      { key: 'lifetime' as const, label: t('membership.reports.lifetime', 'Lifetime') },
      { key: 'arrears' as const, label: t('membership.reports.arrears', 'Arrears') },
    ],
    [t],
  )

  const exportBase = (): [string, string][] => [
    [t('common.from', 'From'), from || t('reports.allTime', 'All time')],
    [t('common.to', 'To'), to || t('reports.allTime', 'All time')],
    [t('common.status', 'Status'), status],
    [t('membership.netCollected', 'Net collected'), fmt(totals.net)],
  ]

  const csvFor = (): { name: string; headers: string[]; rows: (string | number)[][] } => {
    if (kind === 'category' || kind === 'mode') {
      const groups = kind === 'category' ? categoryGroups : modeGroups
      return {
        name: `membership-${kind}.csv`,
        headers: ['Group', 'Transactions', 'Gross', 'Discount', 'Net'],
        rows: groups.map((g) => [g.label, g.count, g.gross, g.discount, g.net]),
      }
    }
    if (kind === 'arrears') {
      return {
        name: 'membership-arrears.csv',
        headers: ['Member code', 'Member', 'Status', 'Valid to', 'Days left'],
        rows: arrears.map((r) => [
          r.member.memberCode ?? '',
          r.member.fullName,
          r.status,
          String(r.member.validTo ?? ''),
          r.info.daysLeft ?? 0,
        ]),
      }
    }
    const list = kind === 'renewals' ? renewalRows : kind === 'lifetime' ? lifetimeRows : filteredTxns
    return {
      name: `membership-${kind}.csv`,
      headers: ['Receipt', 'Date', 'BS date', 'Member', 'Category', 'Fee type', 'Gross', 'Discount', 'Net', 'Mode', 'Status'],
      rows: list.map((txn) => {
        const a = amountOf(txn)
        return [
          txn.receiptNumber ?? '',
          txn.paymentDate ?? '',
          txn.paymentDate ? txn.paymentDateBs || adToBsString(txn.paymentDate) : '',
          txn.memberCode || relName(txn.member),
          relName(txn.category),
          txn.feeType ?? '',
          a.gross,
          a.discount,
          a.net,
          txn.paymentMethod ?? '',
          txn.status ?? '',
        ]
      }),
    }
  }

  const exportCsv = async () => {
    const { name, headers, rows } = csvFor()
    const { downloadCsv } = await import('../../lib/csv')
    downloadCsv(name, headers, rows)
  }

  const exportExcel = async () => {
    const { name, headers, rows } = csvFor()
    await exportReportExcel({ filename: name.replace('.csv', '.xlsx'), title: t('membership.reportTitle', 'Membership reports'), tables: [{ columns: headers, rows }] })
  }

  const exportPdf = () => {
    const { name, headers, rows } = csvFor()
    exportReportPdf({
      filename: name.replace('.csv', '.pdf'),
      title: t('membership.reportTitle', 'Membership reports'),
      subtitle: tabs.find((x) => x.key === kind)?.label,
      meta: exportBase(),
      tables: [{ columns: headers, rows }],
      foot: [{ label: t('membership.netCollected', 'Net collected'), value: totals.net }],
    })
  }

  const renderRegister = (list: MembershipTransaction[]) => (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">{t('membership.receiptNo', 'Receipt')}</th>
            <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.member', 'Member')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.category', 'Category')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.feeType', 'Type')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.gross', 'Gross')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.discount', 'Discount')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.net', 'Net')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.paymentMethod', 'Mode')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((txn) => {
            const a = amountOf(txn)
            return (
              <tr key={String(txn.id)} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-2 font-mono text-xs text-slate-500">{txn.receiptNumber || '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{txn.paymentDate ?? '—'}</td>
                <td className="px-3 py-2 text-slate-700">{txn.memberCode || relName(txn.member)}</td>
                <td className="px-3 py-2 text-slate-600">{relName(txn.category) || '—'}</td>
                <td className="px-3 py-2 capitalize text-slate-600">{(txn.feeType ?? '').replace('-', ' ')}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(a.gross)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-400">{a.discount ? fmt(a.discount) : '—'}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">{fmt(a.net)}</td>
                <td className="px-3 py-2 capitalize text-slate-600">{txn.paymentMethod ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300 font-semibold text-slate-900">
            <td className="px-3 py-2" colSpan={5}>
              {t('common.total', 'Total')} ({list.length})
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(list.reduce((s, x) => s + amountOf(x).gross, 0))}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(list.reduce((s, x) => s + amountOf(x).discount, 0))}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(list.reduce((s, x) => s + amountOf(x).net, 0))}</td>
            <td className="px-3 py-2" />
          </tr>
        </tfoot>
      </table>
    </div>
  )

  const renderGrouped = (groups: GroupRow[], firstCol: string) => (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">{firstCol}</th>
            <th className="px-3 py-2 text-right font-medium">{t('reports.count', 'Count')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.gross', 'Gross')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.discount', 'Discount')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.net', 'Net')}</th>
            <th className="px-3 py-2 text-right font-medium">%</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.label} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-2 capitalize text-slate-700">{g.label}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-600">{g.count}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(g.gross)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">{g.discount ? fmt(g.discount) : '—'}</td>
              <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">{fmt(g.net)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                {totals.net ? ((g.net / totals.net) * 100).toFixed(1) + '%' : '—'}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300 font-semibold text-slate-900">
            <td className="px-3 py-2">{t('common.total', 'Total')}</td>
            <td className="px-3 py-2 text-right tabular-nums">{groups.reduce((s, g) => s + g.count, 0)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.gross)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.discount)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.net)}</td>
            <td className="px-3 py-2 text-right">100%</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )

  const renderArrears = () => (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">{t('membership.memberCode', 'Member code')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.member', 'Member')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.phone', 'Phone')}</th>
            <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
            <th className="px-3 py-2 font-medium">{t('membership.validTo', 'Valid to')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('membership.daysLeft', 'Days')}</th>
          </tr>
        </thead>
        <tbody>
          {arrears.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                {t('membership.noArrears', 'No members are expired or expiring within 30 days.')}
              </td>
            </tr>
          ) : (
            arrears.map((row) => (
              <tr key={String(row.member.id)} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-2 font-mono text-xs text-slate-500">{row.member.memberCode || '—'}</td>
                <td className="px-3 py-2 text-slate-700">{row.member.fullName}</td>
                <td className="px-3 py-2 text-slate-600">{row.member.phoneNumber || '—'}</td>
                <td className={`px-3 py-2 capitalize ${row.info.daysLeft != null && row.info.daysLeft < 0 ? 'text-rose-600' : 'text-amber-600'}`}>
                  {row.status}
                </td>
                <td className="px-3 py-2 text-slate-600">{row.member.validTo ?? '—'}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${row.info.daysLeft != null && row.info.daysLeft < 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                  {row.info.daysLeft}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )

  const content = () => {
    if (kind === 'category') return renderGrouped(categoryGroups, t('membership.category', 'Category'))
    if (kind === 'mode') return renderGrouped(modeGroups, t('membership.paymentMethod', 'Payment mode'))
    if (kind === 'renewals') return renderRegister(renewalRows)
    if (kind === 'lifetime') return renderRegister(lifetimeRows)
    if (kind === 'arrears') return renderArrears()
    return renderRegister(filteredTxns)
  }

  return (
    <ReportLayout
      title={t('membership.reportTitle', 'Membership reports')}
      backTo="/reports"
      description={t(
        'membership.reportSubtitle',
        'Membership fee collections, renewals, category performance and arrears. Money totals use posted transactions only.',
      )}
      loading={txnsState.loading && txnsState.docs.length === 0}
      error={txnsState.error}
      hasData={filteredTxns.length > 0 || arrears.length > 0}
      onExportCsv={exportCsv}
      onExportExcel={exportExcel}
      onExportPdf={exportPdf}
      pdfTitle={t('membership.reportTitle', 'Membership reports')}
      pdfSubtitle={`${from || t('reports.allTime', 'All time')} – ${to || t('reports.allTime', 'All time')}`}
      pdfMeta={exportBase()}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <span className="text-xs text-slate-400">
            {t('reports.records', 'records')}: {txnsState.docs.length}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <DateFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('common.status', 'Status')}</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="posted">{t('membership.postedOnly', 'Posted only')}</option>
                <option value="effective">{t('membership.effective', 'Approved + posted')}</option>
                <option value="all">{t('membership.allStatuses', 'All statuses')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">{t('membership.feeType', 'Fee type')}</label>
              <select
                value={feeType}
                onChange={(e) => setFeeType(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="">{t('reports.all', 'All')}</option>
                {['new-registration', 'renewal', 'lifetime', 'other'].map((f) => (
                  <option key={f} value={f}>
                    {f.replace('-', ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div className="ml-auto flex gap-4 text-right text-xs">
              <div>
                <p className="text-slate-400">{t('membership.transactions', 'Transactions')}</p>
                <p className="font-semibold tabular-nums text-slate-800">{filteredTxns.length}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('membership.netCollected', 'Net collected')}</p>
                <p className="font-semibold tabular-nums text-emerald-600">{fmt(totals.net)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('membership.discountGiven', 'Discount')}</p>
                <p className="font-semibold tabular-nums text-rose-600">{fmt(totals.discount)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('membership.reports.arrears', 'Arrears')}</p>
                <p className="font-semibold tabular-nums text-amber-600">
                  {expiredCount} / {dueSoonCount}
                </p>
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

        {txnsState.loading && txnsState.docs.length === 0 ? <ReportSkeleton sections={4} /> : content()}

        <div className="flex flex-wrap gap-6 text-[11px] text-slate-400">
          <span>
            {t('membership.reportNote', 'Arrears = members expired or expiring within 30 days. Open the member profile to collect the renewal fee.')}
          </span>
          <span>
            {t('membership.typeMix', 'Fee-type mix')}: {typeGroups.map((g) => `${g.label} ${g.count}`).join(' · ') || '—'}
          </span>
        </div>
      </div>
    </ReportLayout>
  )
}
