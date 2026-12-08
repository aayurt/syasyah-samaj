/* ================================================================
 * Membership dashboard — KPIs, category mix and renewals due.
 *
 * Money figures come from approved/posted membership transactions only;
 * member statuses are derived from validity so a lapsed member never counts
 * as active just because the stored flag says so.
 * ================================================================ */

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, CalendarClock, Plus, Users } from 'lucide-react'
import { fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import {
  categoryDistribution,
  deriveMemberStatus,
  memberStatusInfo,
  membershipKpis,
  toNumber,
  type MemberRecord,
  type MembershipCategory,
  type MembershipTransaction,
} from '../lib/membership'
import StatusPill from '../components/StatusPill'
import DataStatus from '../components/DataStatus'
import { Sk } from '../components/Skeleton'

export default function MembershipDashboard() {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const membersState = useCachedList<MemberRecord>('members', { limit: 5000, depth: 1, ...tenantQuery })
  const txnsState = useCachedList<MembershipTransaction>('membership-transactions', {
    limit: 5000,
    depth: 1,
    ...tenantQuery,
  })
  const categoriesState = useCachedList<MembershipCategory>('membership-types', {
    limit: 200,
    depth: 0,
    ...tenantQuery,
  })

  const kpis = useMemo(
    () => membershipKpis(membersState.docs, txnsState.docs, { upcomingDays: 30 }),
    [membersState.docs, txnsState.docs],
  )

  const distribution = useMemo(
    () => categoryDistribution(membersState.docs, categoriesState.docs),
    [membersState.docs, categoriesState.docs],
  )

  const expiring = useMemo(
    () =>
      membersState.docs
        .map((m) => ({ member: m, info: memberStatusInfo(m, undefined, 30) }))
        .filter((x) => x.info.expiringSoon || x.info.status === 'expired')
        .sort((a, b) => (a.info.daysLeft ?? 0) - (b.info.daysLeft ?? 0))
        .slice(0, 8),
    [membersState.docs],
  )

  const recentPayments = useMemo(
    () =>
      [...txnsState.docs]
        .filter((txn) => txn.status === 'posted' || txn.status === 'approved')
        .sort((a, b) => String(b.paymentDate ?? '').localeCompare(String(a.paymentDate ?? '')))
        .slice(0, 6),
    [txnsState.docs],
  )

  const loading = membersState.loading && membersState.docs.length === 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">{t('membership.dashboard', 'Membership')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('membership.dashboardSubtitle', 'Members, renewals and fee collection at a glance.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataStatus />
          <Link
            to="/members/register"
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Users size={14} /> {t('memberRegister.title', 'Member register')}
          </Link>
          <Link
            to="/membership/new"
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Plus size={14} /> {t('membership.newMember', 'New member')}
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Sk key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t('membership.kpiTotal', 'Total members'), value: String(kpis.total), tone: 'text-slate-800' },
              { label: t('membership.kpiActive', 'Active'), value: String(kpis.active), tone: 'text-emerald-600' },
              { label: t('membership.kpiLifetime', 'Lifetime'), value: String(kpis.lifetime), tone: 'text-sky-600' },
              { label: t('membership.kpiExpired', 'Expired'), value: String(kpis.expired), tone: 'text-rose-600' },
              { label: t('membership.kpiNew', 'New this FY'), value: String(kpis.newThisPeriod), tone: 'text-slate-800' },
              { label: t('membership.kpiRenewals', 'Renewals'), value: String(kpis.renewals), tone: 'text-slate-800' },
              {
                label: t('membership.kpiUpcoming', 'Due in 30 days'),
                value: String(kpis.upcomingRenewals),
                tone: kpis.upcomingRenewals ? 'text-amber-600' : 'text-slate-800',
              },
              { label: t('membership.kpiCollected', 'Fees collected'), value: fmt(kpis.feeCollected), tone: 'text-emerald-600' },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-medium text-slate-500">{card.label}</p>
                <p className={`mt-1 text-xl font-semibold tabular-nums ${card.tone}`}>{card.value}</p>
              </div>
            ))}
          </div>

          {kpis.outstanding > 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle size={15} /> {t('membership.outstanding', 'Outstanding dues')}: {fmt(kpis.outstanding)}
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                <h2 className="text-sm font-semibold text-slate-700">{t('membership.byCategory', 'Members by category')}</h2>
                <Link to="/membership/categories" className="text-xs text-sky-600 hover:underline">
                  {t('membership.manageCategories', 'Manage')}
                </Link>
              </div>
              <div className="p-4">
                {distribution.length === 0 ? (
                  <p className="text-sm text-slate-400">{t('membership.noMembers', 'No members yet.')}</p>
                ) : (
                  <ul className="space-y-2">
                    {distribution.slice(0, 8).map((row) => {
                      const pct = kpis.total ? (row.count / kpis.total) * 100 : 0
                      return (
                        <li key={row.categoryId}>
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-slate-700">{row.name}</span>
                            <span className="tabular-nums text-slate-500">{row.count}</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-slate-700" style={{ width: `${pct}%` }} />
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                  <CalendarClock size={14} /> {t('membership.upcomingList', 'Renewals & expired')}
                </h2>
                <Link to="/members/register?expiring=30" className="text-xs text-sky-600 hover:underline">
                  {t('common.viewAll', 'View all')}
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {expiring.length === 0 ? (
                  <p className="p-4 text-sm text-slate-400">{t('membership.noRenewals', 'No renewals are due right now.')}</p>
                ) : (
                  expiring.map(({ member, info }) => (
                    <Link
                      key={String(member.id)}
                      to={`/members/${member.id}`}
                      className="flex items-center justify-between gap-2 px-4 py-2 text-sm hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-700">{member.fullName}</p>
                        <p className="text-[11px] text-slate-400">{member.memberCode || member.memberId || '—'}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusPill status={info.status} />
                        <span className="text-[11px] text-slate-400">
                          {info.daysLeft != null
                            ? info.daysLeft < 0
                              ? t('membership.daysOverdue', '{days} days overdue').replace('{days}', String(Math.abs(info.daysLeft)))
                              : t('membership.daysLeft', '{days} days left').replace('{days}', String(info.daysLeft))
                            : ''}
                        </span>
                        <ArrowRight size={13} className="text-slate-300" />
                      </div>
                    </Link>
                  ))
                )}
              </div>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
              <h2 className="text-sm font-semibold text-slate-700">{t('membership.recentPayments', 'Recent fee payments')}</h2>
              <Link to="/membership/transactions" className="text-xs text-sky-600 hover:underline">
                {t('common.viewAll', 'View all')}
              </Link>
            </div>
            <div className="overflow-x-auto">
              {recentPayments.length === 0 ? (
                <p className="p-4 text-sm text-slate-400">{t('membership.noPayments', 'No fee payments recorded yet.')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t('common.date', 'Date')}</th>
                      <th className="px-3 py-2 font-medium">{t('membership.member', 'Member')}</th>
                      <th className="px-3 py-2 font-medium">{t('membership.feeType', 'Fee type')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('common.amount', 'Amount')}</th>
                      <th className="px-3 py-2 font-medium">{t('common.status', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentPayments.map((txn) => (
                      <tr key={String(txn.id)} className="border-t border-slate-100">
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600">{txn.paymentDate ?? '—'}</td>
                        <td className="px-3 py-2 text-slate-700">
                          {typeof txn.member === 'object' ? txn.member.fullName : '—'}
                        </td>
                        <td className="px-3 py-2 capitalize text-slate-600">{txn.feeType ?? txn.type ?? '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-800">
                          {fmt(toNumber(txn.netAmount ?? txn.grossFee ?? txn.grossAmount))}
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill status={txn.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { to: '/membership/new', label: t('membership.newMember', 'New member'), hint: t('membership.newMemberHint', 'Register and collect the first fee') },
              { to: '/membership/fee-schedules', label: t('feeConfig.title', 'Fee configuration'), hint: t('feeConfig.subtitle', 'Effective-dated fee schedules') },
              { to: '/reports/membership', label: t('membership.reports', 'Membership reports'), hint: t('membership.reportsHint', 'Collection, renewals and arrears') },
            ].map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className="group rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:shadow-sm"
              >
                <p className="flex items-center justify-between text-sm font-medium text-slate-800">
                  {link.label}
                  <ArrowRight size={14} className="text-slate-300 group-hover:text-slate-500" />
                </p>
                <p className="mt-0.5 text-xs text-slate-400">{link.hint}</p>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
