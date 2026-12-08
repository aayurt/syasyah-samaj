import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { LiquidButton } from '../components/ui/LiquidButton'
import { ArrowRight, Ban, ChevronDown, ChevronRight, Download, Sparkles, Upload } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { pushToast } from '../lib/toast'
import { todayAD } from '../lib/nepaliDate'
import { useTenant } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { useCalendar } from '../lib/calendar'
import { clampDateToFiscalYear, useFiscalYear } from '../lib/fiscalYear'
import NepaliDateInput from '../components/NepaliDateInput'
import TransfersImportModal from '../components/TransfersImportModal'
import type { ExistingTransfer } from '../lib/transfersImport'
import { useSortSearch } from '../lib/useSortSearch'
import SortableTh from '../components/SortableTh'
import SearchBox from '../components/SearchBox'

/**
 * Code of the per-illaka inter-illaka clearing account. Each tenant keeps its
 * own clearing account so every transfer leg stays inside its own books; the
 * server falls back to the billing-settings default when a tenant has none.
 */
const CLEARING_CODE = '1999'

type Account = {
  id: number | string
  name: string
  code?: string | null
  type?: string | null
  active?: boolean | null
}

type LegLine = {
  account?:
    | number
    | string
    | { id: number | string; name?: string | null; code?: string | null }
    | null
  debit?: number | null
  credit?: number | null
}

type TransferLeg = {
  id: number
  date: string
  narration?: string | null
  tenant: number | string | { id: number | string; name?: string | null; code?: string | null }
  lines?: LegLine[]
}

type TransferGroup = {
  ref: string
  date: string
  legs: TransferLeg[]
  reversed: boolean
  amount: number
}

const today = todayAD

/** Reversal legs are created with narration `VOID <ref>`; the originals are
 * prefixed `[VOID]` instead, so this never mistakes an original for a reversal. */
function isReversalLeg(leg: TransferLeg, ref: string): boolean {
  const narration = (leg.narration || '').trim()
  return narration === `VOID ${ref}` || narration.startsWith('VOID TXF-')
}

function legAmount(leg: TransferLeg): number {
  return (leg.lines || []).reduce((sum, line) => sum + Number(line.debit || 0), 0)
}

function legTenantId(leg: TransferLeg): string {
  const tenant = leg.tenant
  if (tenant && typeof tenant === 'object') return String(tenant.id)
  return String(tenant ?? '')
}

function cleanNarration(narration: string | null | undefined): string {
  return (narration || '')
    .replace(/^\[VOID\]\s*/, '')
    .replace(/\s+—\s+(outgoing|incoming)$/, '')
    .trim()
}

type ResolvedAccount = { id: number | string; name?: string | null; code?: string | null }

/** The account a leg actually moves money through: its only non-clearing line. */
function legAccount(leg: TransferLeg | undefined): ResolvedAccount | null {
  for (const line of leg?.lines || []) {
    const account = line.account
    if (account && typeof account === 'object' && String(account.code) !== CLEARING_CODE) {
      return account
    }
  }
  return null
}

function accountLabel(account: ResolvedAccount | null): string {
  if (!account) return '—'
  return `${account.code ? `${account.code} · ` : ''}${account.name || ''}`.trim() || '—'
}

export default function Transfers() {
  const t = useT()
  const { formatDate } = useCalendar()
  const { tenants, isCentral } = useTenant()
  const { selectedYear } = useFiscalYear()

  const tx = useCallback(
    (key: string, fallback: string, vars?: Record<string, string | number>) => {
      let text = t(key, fallback)
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    },
    [t],
  )

  // ── Form state ──────────────────────────────────────────────────
  const [fromTenant, setFromTenant] = useState('')
  const [toTenant, setToTenant] = useState('')
  const [fromAccount, setFromAccount] = useState('')
  const [toAccount, setToAccount] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const dateTouched = useRef(false)
  // The working fiscal year is the only period the server accepts, so move the
  // default date inside it (demo data can be pinned to a past year).
  useEffect(() => {
    if (dateTouched.current) return
    const clamped = clampDateToFiscalYear(today(), selectedYear)
    setDate((prev) => (prev === clamped ? prev : clamped))
  }, [selectedYear])
  const [narration, setNarration] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  // Accounts for each side
  const [fromAccounts, setFromAccounts] = useState<Account[]>([])
  const [toAccounts, setToAccounts] = useState<Account[]>([])
  const [fromLoading, setFromLoading] = useState(false)
  const [toLoading, setToLoading] = useState(false)
  const [fromLoadError, setFromLoadError] = useState(false)
  const [toLoadError, setToLoadError] = useState(false)
  const [settingsClearing, setSettingsClearing] = useState('')

  useEffect(() => { setFromAccount('') }, [fromTenant])
  useEffect(() => { setToAccount('') }, [toTenant])

  // GL accounts live on the `gl-accounts` collection (`accounts` is the auth
  // account table). api() adds where[tenant][equals] for tenant-scoped slugs.
  useEffect(() => {
    if (!fromTenant) { setFromAccounts([]); setFromLoadError(false); return }
    let alive = true
    setFromLoading(true)
    setFromLoadError(false)
    api<{ docs: Account[] }>('/gl-accounts', {
      query: { tenant: fromTenant, limit: 500, depth: 0, sort: 'code' },
    })
      .then((res) => { if (alive) setFromAccounts(res.docs || []) })
      .catch(() => { if (alive) { setFromAccounts([]); setFromLoadError(true) } })
      .finally(() => { if (alive) setFromLoading(false) })
    return () => { alive = false }
  }, [fromTenant])

  useEffect(() => {
    if (!toTenant) { setToAccounts([]); setToLoadError(false); return }
    let alive = true
    setToLoading(true)
    setToLoadError(false)
    api<{ docs: Account[] }>('/gl-accounts', {
      query: { tenant: toTenant, limit: 500, depth: 0, sort: 'code' },
    })
      .then((res) => { if (alive) setToAccounts(res.docs || []) })
      .catch(() => { if (alive) { setToAccounts([]); setToLoadError(true) } })
      .finally(() => { if (alive) setToLoading(false) })
    return () => { alive = false }
  }, [toTenant])

  // Billing-settings default clearing account (fallback for tenants that do
  // not have their own code-1999 account yet).
  useEffect(() => {
    let alive = true
    api<{ interIllakaClearingAccount?: unknown }>('/globals/billing-settings', { query: { depth: 0 } })
      .then((res) => {
        if (!alive) return
        const value = res?.interIllakaClearingAccount
        const id = value && typeof value === 'object'
          ? (value as { id?: number | string }).id
          : (value as number | string | undefined)
        setSettingsClearing(id != null ? String(id) : '')
      })
      .catch(() => { if (alive) setSettingsClearing('') })
    return () => { alive = false }
  }, [])

  /** Postable accounts for a picker — the clearing account itself is excluded. */
  const selectable = (list: Account[]) =>
    list
      .filter((a) => a.active !== false && String(a.code) !== CLEARING_CODE)
      .slice()
      .sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true }))

  const clearingOf = (list: Account[]): Account | null => {
    const own = list.find((a) => String(a.code) === CLEARING_CODE)
    if (own) return own
    if (!settingsClearing) return null
    const fromList = list.find((a) => String(a.id) === settingsClearing)
    if (fromList) return fromList
    return { id: settingsClearing, name: t('transfers.clearingSettings', 'Settings default clearing account') }
  }

  const fromClearing = useMemo(() => (fromTenant ? clearingOf(fromAccounts) : null), [fromTenant, fromAccounts, settingsClearing])
  const toClearing = useMemo(() => (toTenant ? clearingOf(toAccounts) : null), [toTenant, toAccounts, settingsClearing])
  const missingClearing = Boolean((fromTenant && !fromClearing) || (toTenant && !toClearing))

  // ── Recent transfers ────────────────────────────────────────────
  const [groups, setGroups] = useState<TransferGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [importSource, setImportSource] = useState<'file' | 'ai' | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const loadTransfers = useCallback(async () => {
    setLoading(true)
    try {
      // immediate: bypass the collection cache — we need the where filter applied.
      const res = await api<{
        docs: (TransferLeg & { transferRef?: string })[]
        totalDocs?: number
      }>('/journal-entries', {
        immediate: true,
        query: {
          limit: 500,
          depth: 1,
          sort: '-createdAt',
          // Payload accepts URL-encoded JSON in the `where` param.
          where: JSON.stringify({ transferRef: { exists: true } }),
        },
      })
      const docs = res.docs || []
      setTruncated((res.totalDocs ?? docs.length) > docs.length)
      const byRef = new Map<string, TransferLeg[]>()
      for (const doc of docs) {
        if (!doc.transferRef) continue
        const list = byRef.get(doc.transferRef) || []
        list.push(doc)
        byRef.set(doc.transferRef, list)
      }
      const next: TransferGroup[] = []
      for (const [ref, allLegs] of byRef) {
        // A reversed transfer has two originals (prefixed `[VOID]`) plus two
        // reversal legs sharing the ref — only the originals describe the route.
        const originals = allLegs.filter((l) => !isReversalLeg(l, ref))
        const legs = (originals.length ? originals : allLegs).sort((a, b) => a.id - b.id)
        next.push({
          ref,
          date: legs[0]?.date || '',
          legs,
          reversed: allLegs.some((l) => isReversalLeg(l, ref)) || allLegs.some((l) => (l.narration || '').includes('[VOID]')),
          amount: legs.reduce((max, l) => Math.max(max, legAmount(l)), 0),
        })
      }
      setGroups(
        next.sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            // Refs are `TXF-<base36 time>`; lexical order breaks across
            // lengths, so tie-break on the numeric leg id (creation order).
            (b.legs[0]?.id ?? 0) - (a.legs[0]?.id ?? 0),
        ),
      )
    } catch {
      /* offline — list will populate after sync */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadTransfers() }, [loadTransfers])

  const tenantLabel = useMemo(() => {
    const m = new Map<string, string>()
    for (const tenant of tenants) m.set(tenant.id, `${tenant.code ? `${tenant.code} · ` : ''}${tenant.name}`)
    return m
  }, [tenants])

  const nameOfTenant = (id: string) => tenantLabel.get(String(id)) || (id ? `#${id}` : '—')

  const routeOf = (g: TransferGroup) =>
    g.legs.map((leg) => nameOfTenant(legTenantId(leg))).join(' → ')

  /** Secondary route line: the account each side actually moved through. */
  const routeAccountsOf = (g: TransferGroup) =>
    g.legs.map((leg) => accountLabel(legAccount(leg))).join(' → ')

  /** Duplicate check list for the import wizard (reversed refs excluded). */
  const existingTransfers = useMemo<ExistingTransfer[]>(
    () =>
      groups
        .filter((g) => !g.reversed)
        .map((g) => ({
          date: g.date,
          fromTenant: g.legs[0] ? legTenantId(g.legs[0]) : '',
          toTenant: g.legs[1] ? legTenantId(g.legs[1]) : '',
          amount: g.amount,
          narration: cleanNarration(g.legs[0]?.narration),
        })),
    [groups],
  )

  // ── Sort / filter for transfers table ──
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<TransferGroup>(groups, {
    searchable: (g) =>
      `${g.ref} ${g.date} ${formatDate(g.date)} ${cleanNarration(g.legs[0]?.narration)} ${g.amount} ${routeOf(g)} ${routeAccountsOf(g)}`,
    valueOf: (g, key) => {
      if (key === 'date') return g.date
      if (key === 'amount') return g.amount
      // Sort by creation order (leg id) rather than the lexical TXF ref text.
      return String(g.legs[0]?.id ?? '').padStart(12, '0')
    },
    defaultSort: { key: 'date', dir: 'desc' },
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!fromTenant || !toTenant) { setError(tx('transfers.errBothIllakas', 'Select both illakas.')); return }
    if (fromTenant === toTenant) { setError(tx('transfers.errSameIllaka', 'From and To illakas must differ.')); return }
    const amt = Number(amount)
    if (!amt || amt <= 0) { setError(tx('transfers.errAmount', 'Enter a positive amount.')); return }
    if (!fromAccount || !toAccount) { setError(tx('transfers.errAccounts', 'Select accounts on both sides.')); return }
    if (missingClearing) { setError(tx('transfers.errClearing', 'An illaka is missing its inter-illaka clearing account.')); return }
    setSubmitting(true)
    try {
      const res = await api<{ message: string; transferRef: string; amount: number }>(
        '/journal-entries/transfers',
        {
          method: 'POST',
          immediate: true, // atomic server transaction — not queueable offline
          body: {
            fromTenant: Number(fromTenant),
            toTenant: Number(toTenant),
            amount: amt,
            fromAccount: Number(fromAccount),
            toAccount: Number(toAccount),
            date,
            narration: narration || undefined,
          },
        },
      )
      pushToast(
        'success',
        tx('transfers.posted', 'Transfer posted'),
        tx('transfers.postedBody', '{ref} — {amount} moved between illakas.', {
          ref: res.transferRef,
          amount: fmt(res.amount),
        }),
      )
      setAmount('')
      setNarration('')
      loadTransfers()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleVoid = async (ref: string) => {
    const message = tx('transfers.confirmReverse', 'Reverse both legs of transfer {ref}? Reversal entries will be posted.', { ref })
    if (!window.confirm(message)) return
    setVoiding(ref)
    try {
      // Atomic server reversal — never queue it in the offline outbox, where
      // it would need a sync that custom endpoints don't go through.
      await api(`/journal-entries/transfers/${ref}/void`, { method: 'POST', immediate: true })
      pushToast(
        'success',
        tx('transfers.reversed', 'Transfer reversed'),
        tx('transfers.reversedBody', '{ref} — both legs reversed.', { ref }),
      )
      loadTransfers()
    } catch (err) {
      pushToast(
        'error',
        tx('transfers.reverseFailed', 'Reversal failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setVoiding(null)
    }
  }

  const handleCsv = () => {
    // Columns mirror the import aliases in `lib/transfersImport.ts`, so an
    // exported file can be re-imported (dates follow the active calendar and
    // are read back the same way).
    downloadCsv(
      'transfers.csv',
      [
        t('common.ref', 'Ref'),
        t('common.date', 'Date'),
        t('transfers.fromIllaka', 'From illaka'),
        t('transfers.toIllaka', 'To illaka'),
        t('transfers.fromAccount', 'From account'),
        t('transfers.toAccount', 'To account'),
        t('common.amount', 'Amount'),
        t('journal.columnNarration', 'Narration'),
        t('common.status', 'Status'),
      ],
      groups.map((g) => [
        g.ref,
        formatDate(g.date),
        nameOfTenant(g.legs[0] ? legTenantId(g.legs[0]) : ''),
        nameOfTenant(g.legs[1] ? legTenantId(g.legs[1]) : ''),
        g.legs[0] ? accountLabel(legAccount(g.legs[0])) : '',
        g.legs[1] ? accountLabel(legAccount(g.legs[1])) : '',
        g.amount.toFixed(2),
        cleanNarration(g.legs[0]?.narration),
        g.reversed ? t('transfers.reversedStatus', 'Reversed') : t('status.posted', 'Posted'),
      ]),
    )
  }

  if (!isCentral) {
    return (
      <div className="py-12 text-center text-sm text-slate-400">
        {t('transfers.pageTitle', 'Cross-Illaka Transfers')}
      </div>
    )
  }

  const illakaOpts = tenants.filter((tn) => tn.type !== 'central' || tenants.length <= 1)
  const busy = submitting || missingClearing

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-800">{t('transfers.title', 'Transfers')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <LiquidButton
            onClick={() => setImportSource('file')}
            disabled={illakaOpts.length < 2}
            variant="outline"
            size="sm"
            title={t('transfers.importHint', 'Upload a CSV, Excel or JSON file with date, illakas and amount columns.')}
          >
            <Upload size={14} /> {t('import.button', 'Import')}
          </LiquidButton>
          <LiquidButton
            onClick={() => setImportSource('ai')}
            disabled={illakaOpts.length < 2}
            variant="outline"
            size="sm"
            title={t('transfers.aiImportHint', 'Copy the prompt into your assistant, then paste its JSON answer back here.')}
          >
            <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
          </LiquidButton>
          <LiquidButton
            onClick={handleCsv}
            disabled={groups.length === 0}
            variant="outline"
            size="sm"
          >
            <Download size={14} /> {t('common.csv', 'CSV')}
          </LiquidButton>
        </div>
      </div>

      {/* New transfer */}
      <form onSubmit={handleSubmit} className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="mb-3 text-sm font-semibold text-slate-700">{t('transfers.newTransfer', 'New transfer')}</h3>
        {error && (
          <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <label htmlFor="tf-from-tenant" className="mb-1 block text-xs font-medium text-slate-500">
              {t('transfers.fromIllaka', 'From illaka')}
            </label>
            <select
              id="tf-from-tenant"
              value={fromTenant}
              onChange={(e) => setFromTenant(e.target.value)}
              className="h-[42px] w-full min-h-[42px] rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
            >
              <option value="">{t('transfers.selectIllaka', 'Select illaka…')}</option>
              {illakaOpts.filter((tn) => tn.id !== toTenant).map((tn) => (
                <option key={tn.id} value={tn.id}>{tn.code ? `${tn.code} · ` : ''}{tn.name}</option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-3">
            <label htmlFor="tf-to-tenant" className="mb-1 block text-xs font-medium text-slate-500">
              {t('transfers.toIllaka', 'To illaka')}
            </label>
            <select
              id="tf-to-tenant"
              value={toTenant}
              onChange={(e) => setToTenant(e.target.value)}
              className="h-[42px] w-full min-h-[42px] rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
            >
              <option value="">{t('transfers.selectIllaka', 'Select illaka…')}</option>
              {illakaOpts.filter((tn) => tn.id !== fromTenant).map((tn) => (
                <option key={tn.id} value={tn.id}>{tn.code ? `${tn.code} · ` : ''}{tn.name}</option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="tf-amount" className="mb-1 block text-xs font-medium text-slate-500">
              {t('transfers.amount', 'Amount')} (Rs)
            </label>
            <input
              id="tf-amount"
              type="number"
              min={0}
              step={0.01}
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
            />
          </div>
          <div className="lg:col-span-2">
            <NepaliDateInput
              compact
              className="w-full"
              label={t('common.date', 'Date')}
              required
              value={date}
              onChange={(v) => {
                dateTouched.current = true
                setDate(v)
              }}
            />
          </div>
          <div className="lg:col-span-4">
            <label htmlFor="tf-from-account" className="mb-1 block text-xs font-medium text-slate-500">
              {t('transfers.fromAccount', 'From account')}
              {fromTenant ? ` (${nameOfTenant(fromTenant)})` : ''}
            </label>
            <select
              id="tf-from-account"
              value={fromAccount}
              onChange={(e) => setFromAccount(e.target.value)}
              disabled={!fromTenant}
              className="h-[42px] w-full min-h-[42px] rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500 disabled:bg-slate-50 disabled:text-slate-400"
            >
              <option value="">
                {fromLoading
                  ? t('transfers.loadingAccounts', 'Loading accounts…')
                  : t('transfers.selectAccount', 'Select account…')}
              </option>
              {selectable(fromAccounts).map((a) => (
                <option key={a.id} value={a.id}>{a.code ? `${a.code} · ` : ''}{a.name}</option>
              ))}
            </select>
            {fromTenant && !fromLoading && selectable(fromAccounts).length === 0 && (
              <p className="mt-1 text-xs text-amber-700">
                {fromLoadError
                  ? t('transfers.accountsFailed', 'Could not load accounts. Retry in a moment.')
                  : t('transfers.noAccounts', 'No chart of accounts for this company.')}{' '}
                <Link to="/accounts" className="underline">{t('transfers.openAccounts', 'Open Accounts')}</Link>
              </p>
            )}
          </div>
          <div className="lg:col-span-4">
            <label htmlFor="tf-to-account" className="mb-1 block text-xs font-medium text-slate-500">
              {t('transfers.toAccount', 'To account')}
              {toTenant ? ` (${nameOfTenant(toTenant)})` : ''}
            </label>
            <select
              id="tf-to-account"
              value={toAccount}
              onChange={(e) => setToAccount(e.target.value)}
              disabled={!toTenant}
              className="h-[42px] w-full min-h-[42px] rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500 disabled:bg-slate-50 disabled:text-slate-400"
            >
              <option value="">
                {toLoading
                  ? t('transfers.loadingAccounts', 'Loading accounts…')
                  : t('transfers.selectAccount', 'Select account…')}
              </option>
              {selectable(toAccounts).map((a) => (
                <option key={a.id} value={a.id}>{a.code ? `${a.code} · ` : ''}{a.name}</option>
              ))}
            </select>
            {toTenant && !toLoading && selectable(toAccounts).length === 0 && (
              <p className="mt-1 text-xs text-amber-700">
                {toLoadError
                  ? t('transfers.accountsFailed', 'Could not load accounts. Retry in a moment.')
                  : t('transfers.noAccounts', 'No chart of accounts for this company.')}{' '}
                <Link to="/accounts" className="underline">{t('transfers.openAccounts', 'Open Accounts')}</Link>
              </p>
            )}
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="tf-narration" className="mb-1 block text-xs font-medium text-slate-500">
              {t('journal.columnNarration', 'Narration')}
            </label>
            <input
              id="tf-narration"
              type="text"
              placeholder={t('transfers.narrationPlaceholder', 'Optional note…')}
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
            />
          </div>
          <div className="flex items-end lg:col-span-2">
            <LiquidButton
              type="submit"
              disabled={busy}
              variant="accent"
              size="lg"
              className="w-full !h-[42px]"
            >
              <ArrowRight size={14} />
              {submitting
                ? t('transfers.posting', 'Posting…')
                : t('transfers.post', 'Transfer')}
            </LiquidButton>
          </div>
        </div>

        {/* Clearing-account preflight: the transfer posts one leg per illaka,
            each balanced through that illaka's own clearing account. */}
        {missingClearing ? (
          <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {tx(
              'transfers.clearingMissing',
              'This transfer needs an inter-illaka clearing account (code {code}) in each illaka. Create one in Accounts before transferring.',
              { code: CLEARING_CODE },
            )}{' '}
            <Link to="/accounts" className="underline">{t('transfers.openAccounts', 'Open Accounts')}</Link>
          </p>
        ) : (
          (fromClearing || toClearing) && (
            <p className="mt-3 text-xs text-slate-500">
              {t('transfers.routedThrough', 'Routed through')}:{' '}
              {[
                fromClearing ? `${nameOfTenant(fromTenant)} → ${fromClearing.code ? `${fromClearing.code} · ` : ''}${fromClearing.name}` : '',
                toClearing ? `${nameOfTenant(toTenant)} → ${toClearing.code ? `${toClearing.code} · ` : ''}${toClearing.name}` : '',
              ].filter(Boolean).join('  ·  ')}
            </p>
          )
        )}
      </form>

      {/* Recent transfers */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 text-sm text-slate-500">
          <div className="flex items-center gap-2">
            {t('transfers.recent', 'Recent transfers')}{loading ? '' : ` (${visible.length})`}
          </div>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t('transfers.searchPlaceholder', 'Search ref, route…')}
          />
        </div>
        {loading && groups.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-400">{t('common.loading', 'Loading…')}</p>
        ) : visible.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-400">{t('transfers.noTransfers', 'No transfers yet.')}</p>
        ) : (
          <div className="w-full overflow-x-auto overscroll-x-contain">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <SortableTh label={t('common.ref', 'Ref')} sortKey="ref" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('common.date', 'Date')} sortKey="date" sort={sort} onSort={toggleSort} />
                <th className="px-4 py-3">{t('transfers.route', 'Route')}</th>
                <SortableTh label={t('common.amount', 'Amount')} sortKey="amount" sort={sort} onSort={toggleSort} align="right" />
                <th className="px-4 py-3">{t('journal.columnNarration', 'Narration')}</th>
                <th className="px-4 py-3">{t('common.status', 'Status')}</th>
                <th className="px-4 py-3 text-right">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((g) => {
                const isOpen = expanded === g.ref
                return (
                  <Fragment key={g.ref}>
                    <tr className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        <button
                          type="button"
                          onClick={() => setExpanded(isOpen ? null : g.ref)}
                          aria-expanded={isOpen}
                          title={t('transfers.showLegs', 'Show the two journal entries')}
                          className="inline-flex items-center gap-1 rounded text-left hover:text-crimson-700"
                        >
                          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          {g.ref}
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">{formatDate(g.date)}</td>
                      <td className="px-4 py-3 text-slate-700">
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          {g.legs.map((leg, i) => (
                            <span key={leg.id} className="inline-flex items-center gap-1">
                              {i > 0 && <ArrowRight size={12} className="mx-1 inline text-slate-300" />}
                              {nameOfTenant(legTenantId(leg))}
                            </span>
                          ))}
                        </span>
                        <span className="mt-0.5 block whitespace-nowrap text-xs text-slate-400">
                          {routeAccountsOf(g)}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono tabular-nums text-slate-800">
                        {fmt(g.amount)}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-3 text-slate-500">
                        {cleanNarration(g.legs[0]?.narration) || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${g.reversed ? 'bg-slate-100 text-slate-500' : 'bg-emerald-100 text-emerald-700'}`}>
                          {g.reversed
                            ? t('transfers.reversedStatus', 'Reversed')
                            : t('status.posted', 'Posted')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!g.reversed && (
                          <button
                            onClick={() => handleVoid(g.ref)}
                            disabled={voiding === g.ref}
                            title={t('transfers.reverse', 'Reverse both legs')}
                            aria-label={t('transfers.reverse', 'Reverse both legs')}
                            className="inline-flex items-center gap-1 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                          >
                            <Ban size={14} />
                            {voiding === g.ref ? t('transfers.reversing', 'Reversing…') : ''}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-6 py-3">
                          <div className="grid gap-3 md:grid-cols-2">
                            {g.legs.map((leg) => (
                              <div key={leg.id} className="rounded border border-slate-200 bg-white p-3">
                                <p className="mb-1 text-xs font-medium text-slate-600">
                                  {nameOfTenant(legTenantId(leg))}
                                  <span className="ml-2 font-mono text-[11px] text-slate-400">
                                    {tx('transfers.legEntry', 'JE #{id}', { id: leg.id })}
                                  </span>
                                  <span className="ml-2 text-[11px] text-slate-400">
                                    {formatDate(leg.date)}
                                  </span>
                                </p>
                                <p className="mb-2 truncate text-[11px] text-slate-400">
                                  {leg.narration || '—'}
                                </p>
                                <table className="w-full text-[11px]">
                                  <tbody>
                                    {(leg.lines || []).map((line, i) => {
                                      const account = line.account && typeof line.account === 'object'
                                        ? line.account
                                        : null
                                      return (
                                        <tr key={i} className="border-t border-slate-100 first:border-0">
                                          <td className="py-1 pr-2 text-slate-600">
                                            {account
                                              ? `${account.code ? `${account.code} · ` : ''}${account.name || ''}`
                                              : '—'}
                                          </td>
                                          <td className="w-24 py-1 text-right font-mono tabular-nums text-slate-700">
                                            {Number(line.debit || 0) ? fmt(Number(line.debit)) : ''}
                                          </td>
                                          <td className="w-24 py-1 text-right font-mono tabular-nums text-slate-700">
                                            {Number(line.credit || 0) ? fmt(Number(line.credit)) : ''}
                                          </td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
        {truncated && (
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
            {t('transfers.truncated', 'Showing the most recent transfers only.')}
          </p>
        )}
      </div>

      {importSource && (
        <TransfersImportModal
          source={importSource}
          existing={existingTransfers}
          onClose={() => setImportSource(null)}
          onImported={() => { setImportSource(null); void loadTransfers() }}
        />
      )}
    </div>
  )
}
