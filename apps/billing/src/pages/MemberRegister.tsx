/* ================================================================
 * Member register — searchable list of all members with derived status,
 * validity and category. Status is derived from validity, never trusted
 * from the stored flag alone.
 * ================================================================ */

import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Download, Plus, Search, UserRound } from 'lucide-react'
import { useT } from '../lib/i18n'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import { downloadCsv } from '../lib/csv'
import { adToBsString } from '../lib/nepaliDate'
import {
  MEMBER_STATUSES,
  categoryDistribution,
  deriveMemberStatus,
  filterMembers,
  memberStatusInfo,
  relName,
  type MemberRecord,
  type MemberStatus,
  type MembershipCategory,
} from '../lib/membership'
import StatusPill from '../components/StatusPill'
import DataStatus from '../components/DataStatus'
import { TableSkeleton } from '../components/Skeleton'

export default function MemberRegister() {
  const navigate = useNavigate()
  const t = useT()
  const [params] = useSearchParams()
  const tenantQuery = useTenantQuery()
  const membersState = useCachedList<MemberRecord>('members', { limit: 5000, depth: 1, sort: 'fullName', ...tenantQuery })
  const categoriesState = useCachedList<MembershipCategory>('membership-types', { limit: 200, depth: 0, ...tenantQuery })

  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<MemberStatus | 'all'>('all')
  const [categoryId, setCategoryId] = useState('all')
  const [expiring, setExpiring] = useState<number | null>(params.get('expiring') ? Number(params.get('expiring')) : null)

  const counts = useMemo(() => {
    const map = new Map<MemberStatus, number>()
    for (const m of membersState.docs) {
      const s = deriveMemberStatus(m)
      map.set(s, (map.get(s) ?? 0) + 1)
    }
    return map
  }, [membersState.docs])

  const rows = useMemo(
    () => filterMembers(membersState.docs, { query, status, categoryId, expiringInDays: expiring }),
    [membersState.docs, query, status, categoryId, expiring],
  )

  const distribution = useMemo(
    () => categoryDistribution(membersState.docs, categoriesState.docs),
    [membersState.docs, categoriesState.docs],
  )

  const exportCsv = () => {
    downloadCsv(
      'member-register.csv',
      [
        t('memberRegister.memberCode', 'Member code'),
        t('membership.member', 'Member'),
        t('membership.category', 'Category'),
        t('common.status', 'Status'),
        t('membership.validFrom', 'Valid from'),
        t('membership.validTo', 'Valid to'),
        t('common.phone', 'Phone'),
        t('common.email', 'Email'),
      ],
      rows.map((m) => [
        m.memberCode || m.memberId || '',
        m.fullName,
        relName(m.membershipCategory) || relName(m.membershipType),
        deriveMemberStatus(m),
        m.validFrom ?? '',
        m.validTo ?? '',
        m.phoneNumber ?? '',
        m.email ?? '',
      ]),
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('memberRegister.title', 'Member register')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('memberRegister.subtitle', 'Every member, their category, validity and derived status.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <button
            onClick={exportCsv}
            disabled={rows.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={14} /> CSV
          </button>
          <Link
            to="/membership/new"
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('membership.newMember', 'New member')}
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <label className="relative min-w-[240px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('memberRegister.searchPlaceholder', 'Search name, member code, phone, email…')}
            className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
          />
        </label>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as MemberStatus | 'all')}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
        >
          <option value="all">
            {t('memberRegister.allStatuses', 'All statuses')} ({membersState.docs.length})
          </option>
          {MEMBER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`membership.status.${s}`, s)} ({counts.get(s) ?? 0})
            </option>
          ))}
        </select>
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
        >
          <option value="all">{t('memberRegister.allCategories', 'All categories')}</option>
          {distribution.map((c) => (
            <option key={c.categoryId} value={c.categoryId}>
              {c.name} ({c.count})
            </option>
          ))}
        </select>
        <select
          value={expiring == null ? '' : String(expiring)}
          onChange={(e) => setExpiring(e.target.value ? Number(e.target.value) : null)}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
        >
          <option value="">{t('memberRegister.anyValidity', 'Any validity')}</option>
          <option value="30">{t('membership.expiring30', 'Expiring in 30 days')}</option>
          <option value="60">{t('membership.expiring60', 'Expiring in 60 days')}</option>
          <option value="90">{t('membership.expiring90', 'Expiring in 90 days')}</option>
        </select>
        <span className="ml-auto text-xs text-slate-400">
          {rows.length} / {membersState.docs.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {membersState.loading && membersState.docs.length === 0 ? (
          <div className="p-4">
            <TableSkeleton rows={8} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center">
            <UserRound size={28} className="mx-auto text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-600">{t('membership.noMembers', 'No members yet.')}</p>
            <Link to="/membership/new" className="mt-2 inline-block text-xs text-sky-600 hover:underline">
              {t('membership.newMember', 'New member')}
            </Link>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('memberRegister.memberCode', 'Code')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.member', 'Member')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.category', 'Category')}</th>
                <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                <th className="px-3 py-2 font-medium">{t('membership.validity', 'Validity')}</th>
                <th className="px-3 py-2 font-medium">{t('common.phone', 'Phone')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('memberRegister.renew', 'Renew')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const info = memberStatusInfo(m)
                return (
                  <tr
                    key={String(m.id)}
                    className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                    onClick={() => navigate(`/members/${m.id}`)}
                  >
                    <td className="px-3 py-2 font-mono text-xs text-slate-500">{m.memberCode || m.memberId || '—'}</td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-700">{m.fullName}</p>
                      {m.email ? <p className="text-[11px] text-slate-400">{m.email}</p> : null}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {relName(m.membershipCategory) || relName(m.membershipType) || '—'}
                    </td>
                    <td className="px-3 py-2">
                      <StatusPill status={info.status} />
                      {info.expiringSoon ? (
                        <span className="ml-1 text-[10px] text-amber-600">({info.daysLeft}d)</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-500">
                      {m.validTo ? (
                        <>
                          {m.validFrom ?? '—'} → {m.validTo}
                          {m.validTo <= '2999' ? <div className="text-[10px] text-slate-400">BS {adToBsString(m.validTo)}</div> : null}
                        </>
                      ) : (
                        t('membership.lifetime', 'Lifetime')
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{m.phoneNumber || '—'}</td>
                    <td className="px-3 py-2 text-right">
                      <Link
                        to={`/members/${m.id}/renew`}
                        onClick={(e) => e.stopPropagation()}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                      >
                        {t('memberRegister.renew', 'Renew')}
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

    </div>
  )
}
