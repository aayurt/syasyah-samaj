import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { LiquidButton } from '../components/ui/LiquidButton'
import { LiquidLink } from '../components/ui/LiquidLink'
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenText,
  Clock3,
  CreditCard,
  Download,
  FilePlus,
  FileText,
  IndianRupee,
  Package,
  Receipt,
  TrendingDown,
  TrendingUp,
  Upload,
  UserPlus,
  Wallet,
} from 'lucide-react'
import { api, fmt, list, useSyncState } from '../lib/api'
import { useT, useLang } from '../lib/i18n'
import { toNepaliDigits } from '../lib/nepaliNumbers'
import DataStatus from '../components/DataStatus'
import SetupChecklist from '../components/SetupChecklist'
import { useCalendar } from '../lib/calendar'
import { isParentCompany, useTenant, useTenantQuery } from '../lib/tenant'
import { useFiscalYear } from '../lib/fiscalYear'
import { useCachedList } from '../lib/useCachedList'
import { parseImportFile, type ParsedImport } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import ExportModal from '../components/ExportModal'
import { pushToast } from '../lib/toast'
import { todayAD } from '../lib/nepaliDate'
import { ReportTrendChart } from '../components/ReportCharts'
import { Sk } from '../components/Skeleton'
import ActionMenu from '../components/ActionMenu'
import type {
  Account,
  AgingResponse,
  Document,
  Item,
  JournalEntry,
  PnlResponse,
} from '../lib/types'

interface TrialBalanceSummary {
  totals: { debit: number; credit: number }
  balanced: boolean
}

interface BalanceRow {
  account: { id: number | string; code?: string; name: string }
  debit: number
  credit: number
  balance: number
}

interface MonthPoint {
  key: string
  label: string
  income: number
  expense: number
}

/* ── Helpers ─────────────────────────────────────────────────────── */

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The last `count` calendar months, oldest first, ending with the current one. */
function lastMonths(count: number): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = []
  const now = new Date()
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    out.push({ key: monthKey(d), label: MONTH_LABELS[d.getMonth()] })
  }
  return out
}

function isoDay(date: string | null | undefined): string {
  return date ? String(date).slice(0, 10) : ''
}

function pct(part: number, whole: number): string {
  if (!whole) return '–'
  return `${((part / whole) * 100).toFixed(1)}%`
}

/* ── KPI card ───────────────────────────────────────────────────── */

function KpiCard({
  label,
  value,
  hint,
  period,
  icon,
  tone = 'bg-slate-50 text-slate-600',
  valueTone = 'text-slate-900',
  loading,
  empty,
}: {
  label: string
  value: string
  hint?: string
  period?: string
  icon: React.ReactNode
  tone?: string
  valueTone?: string
  loading?: boolean
  empty?: boolean
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {label}
          </div>
          {period && <div className="mt-0.5 text-[10px] text-slate-400">{period}</div>}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tone}`}>
          {icon}
        </div>
      </div>
      {loading ? (
        <Sk className="mt-3 h-6 w-28" />
      ) : (
        <div className={`mt-2 font-mono text-xl font-bold tracking-tight ${empty ? 'text-slate-300' : valueTone}`}>
          {empty ? '—' : value}
        </div>
      )}
      {hint && !loading && (
        <div className="mt-1 truncate text-[11px] text-slate-500">{hint}</div>
      )}
    </div>
  )
}

/* ── Status pill ────────────────────────────────────────────────── */

export function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    draft: 'bg-amber-100 text-amber-800 border-amber-200',
    posted: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    void: 'bg-red-100 text-red-800 border-red-200',
    // Order lifecycle (orders are confirmed, never posted).
    confirmed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    cancelled: 'bg-red-100 text-red-800 border-red-200',
  }
  return (
    <span
      className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${styles[status] || 'bg-slate-100 text-slate-600 border-slate-200'}`}
    >
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  )
}

/* ── Main Dashboard Component ───────────────────────────────────── */

export default function Dashboard() {
  const t = useT()
  const { lang } = useLang()
  const navigate = useNavigate()
  const { online } = useSyncState()
  const { tenantId, tenants = [] } = useTenant()
  const tenantQuery = useTenantQuery()
  const { formatDate } = useCalendar()
  const { selectedYear } = useFiscalYear()

  // Modals for Import & Export
  const [showExportModal, setShowExportModal] = useState(false)
  const [importData, setImportData] = useState<ParsedImport<Record<string, unknown>> | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Cache-first lists — render immediately from the local cache.
  const { docs: accounts, loading: accountsLoading } = useCachedList<Account>('gl-accounts', tenantQuery)
  const { docs: allEntries, loading: entriesLoading } = useCachedList<JournalEntry>('journal-entries', {
    sort: '-date',
    ...tenantQuery,
  })
  const { docs: allDocuments } = useCachedList<Document>('documents', {
    sort: '-date',
    ...tenantQuery,
  })

  // Reporting period: the selected fiscal year (falls back to open range).
  const fyFrom = isoDay(selectedYear?.startDate)
  const fyTo = isoDay(selectedYear?.endDate)
  const periodQuery = useMemo(
    () => ({
      ...(fyFrom ? { from: fyFrom } : {}),
      ...(fyTo ? { to: fyTo } : {}),
      ...tenantQuery,
    }),
    [fyFrom, fyTo, tenantQuery],
  )

  const [balances, setBalances] = useState<BalanceRow[] | null>(null)
  const [balancesLoading, setBalancesLoading] = useState(true)
  const [pnl, setPnl] = useState<PnlResponse | null>(null)
  const [pnlLoading, setPnlLoading] = useState(true)
  const [trialBalance, setTrialBalance] = useState<TrialBalanceSummary | null>(null)
  const [arData, setArData] = useState<AgingResponse | null>(null)
  const [apData, setApData] = useState<AgingResponse | null>(null)
  const [agingLoading, setAgingLoading] = useState(true)
  const [tableFilter, setTableFilter] = useState<'all' | 'posted' | 'draft'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [trendMonths, setTrendMonths] = useState<6 | 12>(12)

  // Setup-count metrics (tenant-scoped where applicable)
  const [memberCount, setMemberCount] = useState<number | null>(null)
  const [itemCount, setItemCount] = useState<number | null>(null)

  const asOf = todayAD()

  // Keyboard shortcuts F1 (Receipt), F2 (Payment), F3 (Journal)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        navigate('/vouchers/new/receipt-voucher')
      } else if (e.key === 'F2') {
        e.preventDefault()
        navigate('/vouchers/new/payment-voucher')
      } else if (e.key === 'F3') {
        e.preventDefault()
        navigate('/vouchers/new/journal-voucher')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [navigate])

  // Financial figures — one P&L request for the whole period, one balances
  // call for ledger-derived cash/bank (the deprecated `openingBalance` field
  // is never used), trial balance and aging scoped to the same period.
  useEffect(() => {
    let alive = true
    setBalancesLoading(true)
    setPnlLoading(true)
    setAgingLoading(true)

    api<{ docs: BalanceRow[] }>('/gl-accounts/balances', { query: { ...tenantQuery } })
      .then((res) => { if (alive) setBalances(res.docs || []) })
      .catch(() => { if (alive) setBalances([]) })
      .finally(() => { if (alive) setBalancesLoading(false) })

    api<PnlResponse>('/journal-entries/profit-loss', { query: { ...periodQuery } })
      .then((res) => { if (alive) setPnl(res) })
      .catch(() => { if (alive) setPnl(null) })
      .finally(() => { if (alive) setPnlLoading(false) })

    api<TrialBalanceSummary>('/journal-entries/trial-balance', { query: { ...periodQuery } })
      .then((tb) => { if (alive) setTrialBalance(tb) })
      .catch(() => { if (alive) setTrialBalance(null) })

    Promise.all([
      api<AgingResponse>('/documents/aging', { query: { side: 'ar', asOf, ...tenantQuery } })
        .then((ar) => { if (alive) setArData(ar) })
        .catch(() => { if (alive) setArData(null) }),
      api<AgingResponse>('/documents/aging', { query: { side: 'ap', asOf, ...tenantQuery } })
        .then((ap) => { if (alive) setApData(ap) })
        .catch(() => { if (alive) setApData(null) }),
    ]).finally(() => { if (alive) setAgingLoading(false) })

    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, online, fyFrom, fyTo, asOf])

  // Setup-count metrics — members and items are tenant-scoped.
  useEffect(() => {
    let alive = true
    if (tenantId) {
      list<{ id: number }>('members', { depth: 0, limit: 1, ...tenantQuery })
        .then((r) => { if (alive) setMemberCount(r.totalDocs) })
        .catch(() => { })
      list<{ id: number }>('items', { depth: 0, limit: 1, ...tenantQuery })
        .then((r) => { if (alive) setItemCount(r.totalDocs) })
        .catch(() => { })
    }
    return () => { alive = false }
  }, [tenantId, tenantQuery, online])

  // Sub-companies are only meaningful inside a parent company's books: show
  // the count of that parent's direct sub-companies, never a global tenant
  // total (which includes unrelated/QA companies and confuses branch users).
  const activeTenant = useMemo(
    () => tenants.find((tn) => tn.id === tenantId) || null,
    [tenants, tenantId],
  )
  const showSubCompanyCount = !!activeTenant && isParentCompany(activeTenant)
  const subCompanyCount = useMemo(
    () => (tenantId ? tenants.filter((tn) => tn.parentId === tenantId).length : 0),
    [tenants, tenantId],
  )

  const accountById = useMemo(() => {
    const m = new Map<string, Account>()
    for (const a of accounts) m.set(String(a.id), a)
    return m
  }, [accounts])

  // ── Cash & bank from ledger-derived balances ──────────────────
  const cashAccounts = useMemo(() => {
    return (balances || [])
      .map((row) => ({ row, acct: accountById.get(String(row.account?.id)) }))
      .filter((x) => x.acct && x.acct.type === 'asset' && x.acct.class === 'cash')
      .sort((a, b) => Math.abs(b.row.balance) - Math.abs(a.row.balance))
  }, [balances, accountById])

  const bankAccounts = useMemo(() => {
    return (balances || [])
      .map((row) => ({ row, acct: accountById.get(String(row.account?.id)) }))
      .filter((x) => x.acct && x.acct.type === 'asset' && x.acct.class === 'bank')
      .sort((a, b) => Math.abs(b.row.balance) - Math.abs(a.row.balance))
  }, [balances, accountById])

  const cashTotal = useMemo(
    () => cashAccounts.reduce((sum, x) => sum + Number(x.row.balance || 0), 0),
    [cashAccounts],
  )
  const bankTotal = useMemo(
    () => bankAccounts.reduce((sum, x) => sum + Number(x.row.balance || 0), 0),
    [bankAccounts],
  )
  const liquidTotal = cashTotal + bankTotal
  const topLiquidAccounts = useMemo(
    () => [...cashAccounts, ...bankAccounts].slice(0, 5),
    [cashAccounts, bankAccounts],
  )

  // ── Period P&L ────────────────────────────────────────────────
  const netProfit = pnl?.totals.netProfit ?? 0
  const incomeTotal = pnl?.totals.income ?? 0
  const expenseTotal = pnl?.totals.expense ?? 0
  const hasPnl = !!pnl && (incomeTotal !== 0 || expenseTotal !== 0)
  const netMargin = incomeTotal > 0 ? (netProfit / incomeTotal) * 100 : null

  // ── Receivables / payables with overdue split ─────────────────
  const arTotal = arData?.totals?.total ?? 0
  const apTotal = apData?.totals?.total ?? 0
  const overdueOf = (res: AgingResponse | null) => {
    const b = res?.totals?.buckets
    if (!b) return 0
    return Number(b['31-60'] || 0) + Number(b['61-90'] || 0) + Number(b['90+'] || 0)
  }
  const arOverdue = overdueOf(arData)
  const apOverdue = overdueOf(apData)

  // ── Drafts awaiting approval ─────────────────────────────────
  const drafts = useMemo(
    () => allDocuments.filter((d) => d.status === 'draft'),
    [allDocuments],
  )
  const draftValue = useMemo(
    () => drafts.reduce((sum, d) => sum + Number(d.grossTotal || 0), 0),
    [drafts],
  )

  // ── Fiscal-year scoped entries (table + health) ──────────────
  const inYear = useCallback(
    (e: JournalEntry) =>
      (!fyFrom || (e.date && isoDay(e.date) >= fyFrom)) &&
      (!fyTo || (e.date && isoDay(e.date) <= fyTo)),
    [fyFrom, fyTo],
  )

  const recentEntries = useMemo(() => allEntries.filter(inYear), [allEntries, inYear])

  const filteredEntries = useMemo(() => {
    return recentEntries.filter((entry) => {
      if (tableFilter !== 'all' && entry.status !== tableFilter) return false
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const narrationMatch = entry.narration?.toLowerCase().includes(q)
        const numMatch = String(entry.docNumber || entry.id || '').toLowerCase().includes(q)
        return narrationMatch || numMatch
      }
      return true
    })
  }, [recentEntries, tableFilter, searchQuery])

  const postedCount = useMemo(
    () => recentEntries.filter((entry) => entry.status === 'posted').length,
    [recentEntries],
  )

  const entryTotals = (entry: JournalEntry) =>
    (Array.isArray(entry.lines) ? entry.lines : []).reduce(
      (acc, l) => ({
        debit: acc.debit + (Number(l.debit) || 0),
        credit: acc.credit + (Number(l.credit) || 0),
      }),
      { debit: 0, credit: 0 },
    )

  // ── Trend computed locally from cached entries ───────────────
  // One pass over the journal entries already in memory instead of a
  // `profit-loss` request per month (12 round-trips on every load).
  const trend = useMemo(() => {
    const months = lastMonths(trendMonths)
    const bucket = new Map<string, MonthPoint>()
    for (const m of months) bucket.set(m.key, { ...m, income: 0, expense: 0 })

    const signed = (accountRef: unknown, debit: number, credit: number) => {
      // Cached lists are fetched at depth 1, so a line's account arrives as a
      // populated object rather than a bare id.
      const accountId = accountRef && typeof accountRef === 'object'
        ? (accountRef as { id?: unknown }).id
        : accountRef
      const acct = accountById.get(String(accountId))
      if (!acct) return { income: 0, expense: 0 }
      if (acct.type !== 'income' && acct.type !== 'expense') return { income: 0, expense: 0 }
      const creditNormal = (acct as Account & { normalBalance?: string }).normalBalance
        ? (acct as Account & { normalBalance?: string }).normalBalance === 'credit'
        : acct.type === 'income'
      const amount = creditNormal ? credit - debit : debit - credit
      return acct.type === 'income'
        ? { income: amount, expense: 0 }
        : { income: 0, expense: amount }
    }

    for (const entry of allEntries) {
      if (entry.status !== 'posted' || !entry.date) continue
      const key = isoDay(entry.date).slice(0, 7)
      const point = bucket.get(key)
      if (!point) continue
      for (const line of entry.lines || []) {
        const part = signed(line.account, Number(line.debit) || 0, Number(line.credit) || 0)
        point.income += part.income
        point.expense += part.expense
      }
    }

    return months.map((m) => bucket.get(m.key)!)
  }, [allEntries, accountById, trendMonths])

  const trendItems = useMemo(
    () =>
      trend.map((m) => ({
        label: m.label,
        primaryValue: m.income,
        secondaryValue: m.expense,
        primaryLabel: t('dashboard.income', 'Income'),
        secondaryLabel: t('dashboard.expenses', 'Expenses'),
      })),
    [trend, t],
  )

  const trendEmpty = useMemo(
    () => trend.every((m) => m.income === 0 && m.expense === 0),
    [trend],
  )

  // Handle file import trigger
  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const parsed = await parseImportFile<Record<string, unknown>>(file)
      setImportData(parsed)
    } catch (err) {
      pushToast('error', t('dashboard.importError', 'Import error'), err instanceof Error ? err.message : String(err))
    }
    e.target.value = ''
  }

  const fyLabel = selectedYear
    ? (() => {
        const rawLabel = (selectedYear.label || selectedYear.startDate?.slice(0, 4) || '')
          .replace(/^(Fiscal\s+Year|FY|आ\.व\.)\s*/i, '')
          .trim()
        return lang === 'ne' ? toNepaliDigits(rawLabel) : rawLabel
      })()
    : ''

  const periodLabel = fyLabel
    ? `${t('dashboard.fyPrefix', 'FY')} ${fyLabel}`
    : t('dashboard.allPeriods', 'All periods')

  return (
    <div className="w-full space-y-4">
      {/* ── Top Header ─────────────────────────────────────────────── */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {t('dashboard.title', 'Dashboard')}
            </h1>
            {fyLabel && (
              <span className="rounded-full bg-crimson-50 px-2 py-0.5 text-[11px] font-semibold text-crimson-700">
                {t('dashboard.fyPrefix', 'FY')} {fyLabel}
              </span>
            )}
            <span className="text-[11px] text-slate-400">
              {t('dashboard.asOf', 'as of')} {formatDate(asOf)}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {t('dashboard.subtitle', 'Daily books, counter balance and quick entry')}
          </p>
        </div>
        <DataStatus />
      </div>

      {/* ── Operator Command Ribbon ────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <LiquidLink to="/vouchers/new/receipt-voucher" variant="outline" size="xs" className="font-semibold shadow-xs">
            <Receipt size={14} className="text-slate-500" />
            <span>+ {t('vouchers.receipt', 'Receipt')}</span>
            <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">F1</span>
          </LiquidLink>
          <LiquidLink to="/vouchers/new/payment-voucher" variant="outline" size="xs" className="font-semibold">
            <FilePlus size={14} className="text-slate-500" />
            <span>+ {t('vouchers.payment', 'Payment')}</span>
            <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">F2</span>
          </LiquidLink>
          <LiquidLink to="/vouchers/new/journal-voucher" variant="outline" size="xs" className="font-semibold">
            <FileText size={14} className="text-slate-500" />
            <span>+ {t('vouchers.journal', 'Journal')}</span>
            <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">F3</span>
          </LiquidLink>
          <LiquidLink to="/members" variant="outline" size="xs">
            <UserPlus size={14} className="text-slate-500" />
            <span>+ {t('dashboard.addMember', 'Add member')}</span>
          </LiquidLink>
        </div>

        <div className="flex items-center gap-2">
          <input ref={fileInputRef} type="file" className="hidden" onChange={onFileSelected} />
          <LiquidButton variant="accent" size="xs" onClick={() => fileInputRef.current?.click()}>
            <Upload size={14} className="text-white" />
            <span>{t('dashboard.importData', 'Import')}</span>
          </LiquidButton>
          <ActionMenu
            items={[
              {
                label: t('dashboard.exportData', 'Export'),
                icon: <Download size={14} className="text-slate-500" />,
                onClick: () => setShowExportModal(true),
              },
              {
                label: t('dashboard.setupWizard', 'Setup Wizard'),
                icon: <Package size={14} className="text-slate-500" />,
                onClick: () => navigate('/setup'),
              },
            ]}
          />
        </div>
      </div>

      {/* ── Money KPIs (period = fiscal year) ──────────────────────── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={t('dashboard.netProfit', 'Net profit')}
          value={fmt(netProfit)}
          hint={netMargin == null ? t('dashboard.noIncomeYet', 'No income in this period yet') : `${t('dashboard.margin', 'Net margin')} ${netMargin.toFixed(1)}%`}
          period={periodLabel}
          icon={<TrendingUp size={18} />}
          tone={netProfit < 0 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}
          valueTone={netProfit < 0 ? 'text-red-700' : 'text-emerald-700'}
          loading={pnlLoading}
          empty={!pnlLoading && !hasPnl}
        />
        <KpiCard
          label={t('dashboard.income', 'Income')}
          value={fmt(incomeTotal)}
          hint={t('dashboard.incomeHint', 'Posted income vouchers')}
          period={periodLabel}
          icon={<ArrowUpRight size={18} />}
          tone="bg-blue-50 text-blue-600"
          valueTone="text-blue-700"
          loading={pnlLoading}
          empty={!pnlLoading && !hasPnl}
        />
        <KpiCard
          label={t('dashboard.expenses', 'Expenses')}
          value={fmt(expenseTotal)}
          hint={
            pnl
              ? `${t('dashboard.cogs', 'COGS')} ${fmt(pnl.totals.cogs)} · ${t('dashboard.otherExpenses', 'Other')} ${fmt(pnl.totals.otherExpense)}`
              : undefined
          }
          period={periodLabel}
          icon={<TrendingDown size={18} />}
          tone="bg-amber-50 text-amber-600"
          valueTone="text-amber-700"
          loading={pnlLoading}
          empty={!pnlLoading && !hasPnl}
        />
        <KpiCard
          label={t('dashboard.cashAndBank', 'Cash & bank')}
          value={fmt(liquidTotal)}
          hint={`${t('dashboard.cashInHand', 'Cash')} ${fmt(cashTotal)} · ${t('dashboard.bankBalance', 'Bank')} ${fmt(bankTotal)}`}
          period={`${t('dashboard.asOf', 'as of')} ${formatDate(asOf)}`}
          icon={<Wallet size={18} />}
          tone="bg-indigo-50 text-indigo-600"
          valueTone="text-indigo-700"
          loading={balancesLoading}
          empty={!balancesLoading && liquidTotal === 0}
        />
      </div>

      {/* ── Working capital ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard
          label={t('dashboard.receivableDues', 'Receivable')}
          value={fmt(arTotal)}
          hint={
            arOverdue > 0
              ? `${t('dashboard.overdue', 'Overdue')} ${fmt(arOverdue)}`
              : t('dashboard.nothingOverdue', 'Nothing overdue')
          }
          icon={<ArrowUpRight size={18} />}
          tone="bg-emerald-50 text-emerald-600"
          valueTone="text-emerald-700"
          loading={agingLoading}
          empty={!agingLoading && arTotal === 0}
        />
        <KpiCard
          label={t('dashboard.paymentDues', 'Payable')}
          value={fmt(apTotal)}
          hint={
            apOverdue > 0
              ? `${t('dashboard.overdue', 'Overdue')} ${fmt(apOverdue)}`
              : t('dashboard.nothingOverdue', 'Nothing overdue')
          }
          icon={<ArrowDownLeft size={18} />}
          tone="bg-red-50 text-red-600"
          valueTone="text-red-700"
          loading={agingLoading}
          empty={!agingLoading && apTotal === 0}
        />
        <KpiCard
          label={t('dashboard.drafts', 'Drafts')}
          value={String(drafts.length)}
          hint={
            drafts.length > 0
              ? `${t('dashboard.draftValue', 'Value')} ${fmt(draftValue)}`
              : t('dashboard.noPendingDrafts', 'No draft vouchers pending.')
          }
          icon={<Clock3 size={18} />}
          tone="bg-amber-50 text-amber-600"
          loading={false}
          empty={drafts.length === 0}
        />
      </div>

      {/* ── Books health strip ────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
        <span className="font-semibold uppercase tracking-wider text-slate-500">
          {t('dashboard.booksHealth', 'Books health')}
        </span>
        <span className="flex items-center gap-1">
          <BookOpenText size={13} className="text-slate-400" />
          {t('dashboard.accounts', 'Accounts')}: <strong className="font-mono">{accountsLoading ? '…' : accounts.length}</strong>
        </span>
        <span className="flex items-center gap-1">
          <Receipt size={13} className="text-slate-400" />
          {t('dashboard.postedOf', 'posted')}:{' '}
          <strong className="font-mono">
            {entriesLoading ? '…' : `${postedCount}/${recentEntries.length}`}
          </strong>
        </span>
        <span
          className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
            trialBalance
              ? trialBalance.balanced
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-red-100 text-red-700'
              : 'bg-slate-100 text-slate-500'
          }`}
        >
          <TrendingDown size={12} />
          {trialBalance
            ? trialBalance.balanced
              ? t('dashboard.balanced', '✓ balanced')
              : t('dashboard.outOfBalance', '✗ out of balance')
            : t('dashboard.trialBalance', 'Trial balance')}
          {trialBalance ? ` · ${fmt(trialBalance.totals.debit)}` : ''}
        </span>
        {showSubCompanyCount && (
          <span className="flex items-center gap-1">
            <CreditCard size={13} className="text-slate-400" />
            {t('dashboard.subCompanyCount', 'Sub-companies')}: <strong className="font-mono">{subCompanyCount}</strong>
          </span>
        )}
        <span className="flex items-center gap-1">
          <UserPlus size={13} className="text-slate-400" />
          {t('dashboard.members', 'Members')}: <strong className="font-mono">{memberCount ?? '–'}</strong>
        </span>
        <span className="flex items-center gap-1">
          <Package size={13} className="text-slate-400" />
          {t('dashboard.inventoryItems', 'Items')}: <strong className="font-mono">{itemCount ?? '–'}</strong>
        </span>
      </div>

      {/* ── Main grid ─────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Left column: cash breakdown + aging */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center gap-2">
                <Wallet size={16} className="text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-800">
                  {t('dashboard.cashAndBank', 'Cash & bank')}
                </h3>
              </div>
              <Link to="/reports/cash-statement" className="text-xs text-crimson-600 hover:underline">
                {t('dashboard.details', 'Details')} →
              </Link>
            </div>

            {balancesLoading ? (
              <div className="space-y-2">
                <Sk className="h-9 w-full" />
                <Sk className="h-9 w-full" />
                <Sk className="h-9 w-2/3" />
              </div>
            ) : topLiquidAccounts.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">
                {t('dashboard.noCashAccounts', 'No cash or bank accounts yet.')}
              </p>
            ) : (
              <div className="space-y-1.5">
                {topLiquidAccounts.map(({ row, acct }) => (
                  <div
                    key={String(row.account?.id)}
                    className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <IndianRupee size={13} className={acct?.class === 'bank' ? 'text-blue-600' : 'text-emerald-600'} />
                      <span className="truncate text-xs text-slate-700">
                        {row.account?.code ? `${row.account.code} · ` : ''}
                        {row.account?.name || acct?.name || '—'}
                      </span>
                    </div>
                    <span className="ml-2 shrink-0 font-mono text-xs font-semibold text-slate-800">
                      {fmt(row.balance)}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                  <span className="font-medium text-slate-600">
                    {t('dashboard.totalLiquid', 'Total liquid')}
                  </span>
                  <span className="font-mono font-bold text-slate-900">{fmt(liquidTotal)}</span>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-semibold text-slate-800">
                {t('dashboard.outstandingDues', 'Outstanding dues')}
              </h3>
              <Link to="/aging" className="text-xs text-crimson-600 hover:underline">
                {t('dashboard.details', 'Details')} →
              </Link>
            </div>
            {agingLoading ? (
              <div className="space-y-2">
                <Sk className="h-4 w-full" />
                <Sk className="h-4 w-full" />
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1 text-slate-600">
                      <ArrowUpRight size={13} className="text-emerald-600" />
                      {t('dashboard.receivableDues', 'Receivable')}
                    </span>
                    <span className="font-mono font-bold text-emerald-700">{fmt(arTotal)}</span>
                  </div>
                  <AgingBar buckets={arData?.totals?.buckets} color="bg-emerald-500" />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1 text-slate-600">
                      <ArrowDownLeft size={13} className="text-red-600" />
                      {t('dashboard.paymentDues', 'Payable')}
                    </span>
                    <span className="font-mono font-bold text-red-700">{fmt(apTotal)}</span>
                  </div>
                  <AgingBar buckets={apData?.totals?.buckets} color="bg-red-400" />
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                  <span>{t('dashboard.netPosition', 'Net position')}</span>
                  <span className="font-mono font-semibold text-slate-800">{fmt(arTotal - apTotal)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right column: trend + recent entries */}
        <div className="space-y-4 lg:col-span-2">
          <div>
            <div className="mb-1 flex justify-end">
              <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] shadow-xs">
              {[6, 12].map((m) => (
                <button
                  key={m}
                  onClick={() => setTrendMonths(m as 6 | 12)}
                  aria-pressed={trendMonths === m}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    trendMonths === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m === 6 ? t('dashboard.trend6', '6 months') : t('dashboard.trend12', '12 months')}
                </button>
              ))}
              </div>
            </div>
            {entriesLoading && trendEmpty ? (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <Sk className="h-3 w-40" />
                <Sk className="mt-4 h-36 w-full" />
              </div>
            ) : (
              <ReportTrendChart
                title={`${t('dashboard.revenueVsExpenses', 'Revenue vs Expenses')} (${trendMonths} ${t('dashboard.monthsSuffix', 'months')})`}
                subtitle={trendEmpty ? t('dashboard.noPostedEntries', 'No posted entries in this window yet.') : undefined}
                items={trendItems}
                primaryColor="bg-emerald-500"
                secondaryColor="bg-rose-400"
                height={190}
              />
            )}
          </div>

          {/* Recent entries */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-col gap-2 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('dashboard.recentJournalEntries', 'Recent journal entries')}
                </h3>
                <p className="text-xs text-slate-500">{t('dashboard.recentHint', 'Recently entered accounting vouchers')}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  <button
                    onClick={() => setTableFilter('all')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      tableFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('dashboard.filterAll', 'All')} ({recentEntries.length})
                  </button>
                  <button
                    onClick={() => setTableFilter('posted')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      tableFilter === 'posted' ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('status.posted', 'Posted')}
                  </button>
                  <button
                    onClick={() => setTableFilter('draft')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      tableFilter === 'draft' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('status.draft', 'Draft')}
                  </button>
                </div>

                <input
                  type="text"
                  placeholder={t('dashboard.searchPlaceholder', 'Search voucher no. or narration…')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-crimson-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto overscroll-x-contain">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50 font-medium text-slate-500">
                    <th className="px-4 py-2.5">{t('common.date', 'Date')}</th>
                    <th className="px-4 py-2.5">{t('dashboard.voucherNo', 'Voucher no.')}</th>
                    <th className="px-4 py-2.5">{t('dashboard.narration', 'Narration')}</th>
                    <th className="px-4 py-2.5 text-right">{t('common.debit', 'Debit (Dr)')}</th>
                    <th className="px-4 py-2.5 text-right">{t('common.credit', 'Credit (Cr)')}</th>
                    <th className="px-4 py-2.5 text-center">{t('common.status', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        {entriesLoading
                          ? t('common.loading', 'Loading…')
                          : t('dashboard.noVouchers', 'No vouchers found.')}
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.slice(0, 8).map((entry) => {
                      const rowTotals = entryTotals(entry)
                      return (
                        <tr key={entry.id} className="transition-colors hover:bg-slate-50/80">
                          <td className="whitespace-nowrap px-4 py-2 text-slate-600">{formatDate(entry.date)}</td>
                          <td className="whitespace-nowrap px-4 py-2 font-mono font-semibold text-crimson-700">
                            {entry.docNumber || `#${entry.id}`}
                          </td>
                          <td className="max-w-xs truncate px-4 py-2 text-slate-800">{entry.narration || '—'}</td>
                          <td className="whitespace-nowrap px-4 py-2 text-right font-mono font-medium text-slate-700">
                            {fmt(rowTotals.debit)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2 text-right font-mono font-medium text-slate-700">
                            {fmt(rowTotals.credit)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2 text-center">
                            <StatusPill status={entry.status} />
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-xs">
              <span className="text-slate-400">
                {t('dashboard.showingRecent', 'Showing the latest')} {Math.min(filteredEntries.length, 8)}
              </span>
              <Link to="/vouchers" className="flex items-center gap-1 text-crimson-600 hover:underline">
                {t('dashboard.viewAll', 'View all')} <ArrowRight size={12} />
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* ── Setup checklist (money data comes first) ───────────────── */}
      <SetupChecklist />

      {showExportModal && <ExportModal onClose={() => setShowExportModal(false)} />}

      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          onClose={() => setImportData(null)}
          onImported={() => setImportData(null)}
        />
      )}
    </div>
  )
}

/* ── Four-segment aging bar ────────────────────────────────────── */

const BUCKET_KEYS = ['0-30', '31-60', '61-90', '90+'] as const

function AgingBar({
  buckets,
  color,
}: {
  buckets?: Record<string, number>
  color: string
}) {
  const total = BUCKET_KEYS.reduce((sum, k) => sum + Number(buckets?.[k] || 0), 0)
  if (!total) {
    return <div className="h-1.5 w-full rounded-full bg-slate-100" />
  }
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      {BUCKET_KEYS.map((k, i) => {
        const value = Number(buckets?.[k] || 0)
        if (!value) return null
        return (
          <div
            key={k}
            title={`${k}: ${fmt(value)}`}
            style={{ width: `${(value / total) * 100}%` }}
            className={`${color} ${i === 0 ? 'opacity-40' : ''} h-full`}
          />
        )
      })}
    </div>
  )
}
