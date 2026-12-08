import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Undo2,
  Wand2,
  X,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, fmt, useSyncState } from '../lib/api'
import { useCalendar } from '../lib/calendar'
import { useFiscalYear } from '../lib/fiscalYear'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import type { Account, AccountType, OpeningBalance } from '../lib/types'
import DataStatus from '../components/DataStatus'
import { useT } from '../lib/i18n'
import { TableSkeleton } from '../components/Skeleton'
import SearchBox from '../components/SearchBox'

/**
 * P4 Opening Balances setup wizard — company-level opening balances tied to a
 * fiscal year.
 *
 * Distinct from per-party opening balances (entered when a party is created,
 * on the Parties page). This screen captures what the whole chart of accounts
 * opened with at the start of the selected fiscal year. Nothing here touches
 * parties; nothing on the Parties page touches this grid.
 *
 * Workflow (draft → approved → posted → reversed):
 *   - Save draft: per-row CRUD writes, offline-outbox friendly. Never posts.
 *   - Approve:  POST /opening-balances/approve (central approver roles only).
 *   - Post:     POST /opening-balances/post  — atomic; creates the opening
 *               journal entry and marks the batch posted (admin only).
 *   - Reverse:  POST /opening-balances/reverse — atomic reversal journal
 *               (admin only, requires a reason).
 *   - Validate: GET /opening-balances/validate — batch summary, status
 *               counts, party reconciliation and warnings.
 *
 * Guardrails:
 *   - Balance-sheet accounts only (asset/liability/equity). Income and expense
 *     accounts can never carry an opening balance, so they are hidden.
 *   - Debits must equal credits (2-dp tolerance); no negative amounts.
 *   - Posted/reversed rows are read-only; a closed fiscal year is fully
 *     read-only.
 *   - Save is blocked once a batch has been posted (reverse it instead).
 */

const TYPES: AccountType[] = ['asset', 'liability', 'equity']
const TYPE_I18N_KEYS: Record<AccountType, string> = {
  asset: 'trialBalance.typeAssets',
  liability: 'trialBalance.typeLiabilities',
  equity: 'trialBalance.typeEquity',
  income: 'trialBalance.typeIncome',
  expense: 'trialBalance.typeExpenses',
}

const TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
}
/** Only balance-sheet accounts carry opening balances. */
const BALANCE_SHEET_TYPES = new Set<AccountType>(['asset', 'liability', 'equity'])
/**
 * Opening balances must balance to the paisa; a 0.01 tolerance keeps
 * floating-point noise from disabling Save for values that are equal in
 * practice (e.g. 0.1 + 0.2 vs 0.3).
 */
const TOLERANCE = 0.01

type OpeningBalanceStatus = 'draft' | 'approved' | 'posted' | 'reversed' | 'rejected'

const STATUSES: OpeningBalanceStatus[] = ['draft', 'approved', 'posted', 'reversed', 'rejected']

const STATUS_I18N: Record<OpeningBalanceStatus, string> = {
  draft: 'openingBalances.statusDraft',
  approved: 'openingBalances.statusApproved',
  posted: 'openingBalances.statusPosted',
  reversed: 'openingBalances.statusReversed',
  rejected: 'openingBalances.statusRejected',
}

const STATUS_FALLBACK: Record<OpeningBalanceStatus, string> = {
  draft: 'Draft',
  approved: 'Approved',
  posted: 'Posted',
  reversed: 'Reversed',
  rejected: 'Rejected',
}

const STATUS_BADGE: Record<OpeningBalanceStatus, string> = {
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  approved: 'bg-sky-50 text-sky-700 border-sky-200',
  posted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  reversed: 'bg-violet-50 text-violet-700 border-violet-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
}

type PartyReconciliationLine = {
  gl?: number
  parties?: number
  difference?: number
}

interface OpeningBalancesValidation {
  balanced?: boolean
  totalDebit?: number
  totalCredit?: number
  difference?: number
  accountCount?: number
  statusCounts?: Partial<Record<OpeningBalanceStatus, number>>
  unpostedAdded?: number
  draftIgnored?: number
  partyReconciliation?: {
    receivable?: PartyReconciliationLine | null
    payable?: PartyReconciliationLine | null
  } | null
  warnings?: string[]
}

interface WorkflowResponse {
  message?: string
  status?: string
  approved?: number
  posted?: number
  reversed?: number
  journalId?: number | string | null
  alreadyPosted?: boolean
  error?: string
}

/** Per-account aggregate of the opening-balance rows returned by /for-year. */
type RowMeta = {
  ids: Array<number | string>
  /** Signed net across all rows for the account (debit positive). */
  net: number
  status: OpeningBalanceStatus
  postedJournalEntry: number | string | null
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Parse an input string into integer paisa. Going through integer paisa keeps
 * debit and credit totals exactly comparable and avoids the classic
 * 12345.675 → 12345.67 vs 12345.68 rounding split between the two sides.
 */
const toPaisa = (raw: string | number | null | undefined): number => {
  if (raw === '' || raw == null) return 0
  const n = Number(raw)
  if (!Number.isFinite(n)) return 0
  return Math.round(Number((n * 100).toFixed(4)))
}
const fromPaisa = (paisa: number) => paisa / 100

/** Resolve a per-account workflow status from the raw rows. */
function deriveStatus(
  statuses: Set<OpeningBalanceStatus>,
  postedToJournal: boolean,
): OpeningBalanceStatus {
  // A reverse marks originals `reversed` and posts sign-flipped mirror rows,
  // so a reversed batch has both statuses for the same account.
  if (statuses.has('reversed')) return 'reversed'
  if (statuses.has('posted') || postedToJournal) return 'posted'
  if (statuses.has('rejected')) return 'rejected'
  if (statuses.has('approved')) return 'approved'
  return 'draft'
}

export default function SetupOpeningBalances() {
  const navigate = useNavigate()
  const { tenantId, isAdmin, isCentral, isViewer } = useTenant()
  const tenantQuery = useTenantQuery()
  const { cacheVersion, online } = useSyncState()
  const { years, selectedYear, selectYear, loading: yearsLoading } = useFiscalYear()
  const t = useT()
  const { formatDate } = useCalendar()

  const [accounts, setAccounts] = useState<Account[]>([])
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [debits, setDebits] = useState<Record<number, string>>({})
  const [credits, setCredits] = useState<Record<number, string>>({})
  const [errors, setErrors] = useState<Record<number, boolean>>({})
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)
  // Map accountId → id of the existing draft record for the selected year, so
  // re-saving updates in place instead of duplicating. Filled from /for-year
  // and updated immediately after every successful POST (offline edits can
  // hold local-* ids until they flush).
  const existingIds = useRef<Record<number, number | string>>({})
  // Aggregated workflow metadata per account (status, posted journal entry).
  const [metas, setMetas] = useState<Record<number, RowMeta>>({})
  const [validation, setValidation] = useState<OpeningBalancesValidation | null>(null)
  const [validateLoading, setValidateLoading] = useState(false)
  const [validateError, setValidateError] = useState('')
  const [actionBusy, setActionBusy] = useState<'approve' | 'post' | 'reverse' | null>(null)
  const [confirmAction, setConfirmAction] = useState<'approve' | 'post' | null>(null)
  const [reverseOpen, setReverseOpen] = useState(false)
  const [reverseReason, setReverseReason] = useState('')
  const [lastJournalId, setLastJournalId] = useState<number | string | null>(null)

  // The fiscal year this wizard edits. Defaults to the selected (working)
  // year; never null once a year exists.
  const year = selectedYear
  const selectedYearId = year ? String(year.id) : ''
  const yearClosed = year?.status === 'closed'

  const loadAccounts = useCallback(async () => {
    try {
      const res = await api<{ docs: Account[] }>('/gl-accounts', {
        query: { depth: 1, sort: 'name', limit: 500, ...tenantQuery },
      })
      setAccounts(res.docs || [])
    } catch {
      /* offline — keep cached */
    } finally {
      setAccountsLoaded(true)
    }
  }, [tenantQuery.tenant])

  /** Load + aggregate the saved opening balances for the selected year. */
  const loadBalances = useCallback(async () => {
    if (!selectedYearId) {
      setDebits({})
      setCredits({})
      setMetas({})
      return
    }
    try {
      const res = await api<{ docs: OpeningBalance[] }>('/opening-balances/for-year', {
        query: { fiscalYear: selectedYearId, ...tenantQuery },
      })
      const agg = new Map<
        number,
        {
          ids: Array<number | string>
          net: number
          statuses: Set<OpeningBalanceStatus>
          posted: boolean
          pj: number | string | null
        }
      >()
      for (const b of res.docs || []) {
        const raw = b as OpeningBalance & {
          status?: OpeningBalanceStatus
          postedToJournal?: boolean
          postedJournalEntry?: number | string | { id?: number | string } | null
        }
        const acctId = typeof raw.account === 'object' ? raw.account.id : raw.account
        const amount = round2(Number(raw.amount || 0))
        const existing = agg.get(acctId) || {
          ids: [],
          net: 0,
          statuses: new Set<OpeningBalanceStatus>(),
          posted: false,
          pj: null,
        }
        existing.ids.push(raw.id)
        existing.net = round2(existing.net + amount)
        if (raw.status && STATUSES.includes(raw.status)) existing.statuses.add(raw.status)
        if (raw.postedToJournal) existing.posted = true
        const pj = raw.postedJournalEntry
        if (pj != null) existing.pj = typeof pj === 'object' ? (pj.id ?? null) : pj
        agg.set(acctId, existing)
      }

      const dMap: Record<number, string> = {}
      const cMap: Record<number, string> = {}
      const ids: Record<number, number | string> = {}
      const nextMetas: Record<number, RowMeta> = {}
      for (const [acctId, a] of agg) {
        const status = deriveStatus(a.statuses, a.posted)
        const existed = a.ids.length > 0
        if (a.net > 0) dMap[acctId] = String(a.net)
        else if (a.net < 0) cMap[acctId] = String(Math.abs(a.net))
        const lastId = a.ids[a.ids.length - 1]
        if (lastId != null) ids[acctId] = lastId
        nextMetas[acctId] = {
          ids: a.ids,
          net: a.net,
          status: existed ? status : 'draft',
          postedJournalEntry: a.pj,
        }
      }
      existingIds.current = ids
      setDebits(dMap)
      setCredits(cMap)
      setMetas(nextMetas)
      setErrors({})
    } catch {
      /* offline — keep cached */
    }
  }, [selectedYearId, tenantQuery.tenant])

  /** Load the server-side batch validation report (defensive about shape). */
  const loadValidation = useCallback(async () => {
    if (!selectedYearId) {
      setValidation(null)
      setValidateError('')
      return
    }
    setValidateLoading(true)
    setValidateError('')
    try {
      const res = await api<OpeningBalancesValidation>('/opening-balances/validate', {
        query: { fiscalYear: selectedYearId, ...tenantQuery },
      })
      setValidation(res || null)
    } catch (err) {
      // Validation is advisory — the grid must stay usable offline.
      setValidation(null)
      setValidateError(err instanceof Error ? err.message : 'Validation unavailable')
    } finally {
      setValidateLoading(false)
    }
  }, [selectedYearId, tenantQuery.tenant])

  const refreshAll = useCallback(async () => {
    await Promise.all([loadBalances(), loadValidation()])
  }, [loadBalances, loadValidation])

  useEffect(() => {
    loadAccounts()
  }, [loadAccounts])

  useEffect(() => {
    void loadBalances()
    void loadValidation()
  }, [loadBalances, loadValidation])

  // A tenant switch changes the account list even when the fiscal year does not.
  useEffect(() => {
    existingIds.current = {}
    setDebits({})
    setCredits({})
    setMetas({})
    setLastJournalId(null)
  }, [tenantQuery.tenant])

  const setAmount = (accountId: number, field: 'debit' | 'credit', raw: string) => {
    if (field === 'debit') {
      setDebits((prev) => ({ ...prev, [accountId]: raw }))
      // Mutual exclusion: a row is either a debit or a credit, never both.
      if (raw !== '') {
        setCredits((prev) => {
          if (!(accountId in prev)) return prev
          const next = { ...prev }
          delete next[accountId]
          return next
        })
      }
    } else {
      setCredits((prev) => ({ ...prev, [accountId]: raw }))
      if (raw !== '') {
        setDebits((prev) => {
          if (!(accountId in prev)) return prev
          const next = { ...prev }
          delete next[accountId]
          return next
        })
      }
    }
    setErrors((prev) => {
      const next = { ...prev }
      const v = Number(raw)
      // Opening balances cannot be negative; an empty field is simply cleared.
      if (raw !== '' && (!Number.isFinite(v) || v < 0)) next[accountId] = true
      else delete next[accountId]
      return next
    })
  }

  const groupName = (a: Account) => {
    const g = a.group && typeof a.group === 'object' ? a.group : undefined
    return g ? `${g.name}` : '—'
  }

  const balanceSheetAccounts = useMemo(
    () => accounts.filter((a) => BALANCE_SHEET_TYPES.has(a.type)),
    [accounts],
  )

  const hiddenWithValues = useMemo(
    () =>
      accounts.filter(
        (a) =>
          !BALANCE_SHEET_TYPES.has(a.type) &&
          (Number(debits[a.id] || 0) !== 0 || Number(credits[a.id] || 0) !== 0),
      ).length,
    [accounts, debits, credits],
  )

  const filterAccounts = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return balanceSheetAccounts
    return balanceSheetAccounts.filter((a) =>
      [a.name, a.code || '', groupName(a), a.type].join(' ').toLowerCase().includes(needle),
    )
  }, [balanceSheetAccounts, q])

  // Totals come from the visible balance-sheet rows only: hidden income and
  // expense balances must never make the batch look balanced.
  const totals = useMemo(() => {
    let totalDebitPaisa = 0
    let totalCreditPaisa = 0
    for (const a of balanceSheetAccounts) {
      totalDebitPaisa += toPaisa(debits[a.id])
      totalCreditPaisa += toPaisa(credits[a.id])
    }
    const balanceDiffPaisa = totalDebitPaisa - totalCreditPaisa
    return {
      totalDebit: fromPaisa(totalDebitPaisa),
      totalCredit: fromPaisa(totalCreditPaisa),
      balanceDiff: fromPaisa(balanceDiffPaisa),
      balanceDiffPaisa,
    }
  }, [balanceSheetAccounts, debits, credits])

  const totalDebit = totals.totalDebit
  const totalCredit = totals.totalCredit
  const balanceDiff = totals.balanceDiff
  const balanceDiffPaisa = totals.balanceDiffPaisa
  // Tolerate a single paisa of rounding noise; anything larger blocks Save.
  const localBalanced = Math.abs(balanceDiffPaisa) <= 1

  const filledCount = useMemo(
    () =>
      balanceSheetAccounts.filter(
        (a) => Number(debits[a.id] || 0) !== 0 || Number(credits[a.id] || 0) !== 0,
      ).length,
    [balanceSheetAccounts, debits, credits],
  )

  const invalidCount = Object.keys(errors).length

  // Server-side status counts, falling back to the rows we loaded. Missing
  // fields are treated as zero so the page still renders against an older
  // server that has not learned the workflow contract yet.
  const statusCounts = useMemo(() => {
    const counts: Record<OpeningBalanceStatus, number> = {
      draft: 0,
      approved: 0,
      posted: 0,
      reversed: 0,
      rejected: 0,
    }
    const sc = validation?.statusCounts
    if (sc) {
      for (const s of STATUSES) counts[s] = Number(sc[s] || 0)
      return counts
    }
    for (const meta of Object.values(metas)) counts[meta.status] += 1
    return counts
  }, [validation, metas])

  const hasDraftRows = statusCounts.draft > 0
  const hasApprovedRows = statusCounts.approved > 0
  const hasPostedRows = statusCounts.posted + statusCounts.reversed > 0
  const hasReversedRows = statusCounts.reversed > 0
  const batchClosed = yearClosed || hasPostedRows

  const canApprove = isCentral && !isViewer
  const canPost = isAdmin && !isViewer
  const canReverse = isAdmin && !isViewer

  // The workflow actions trust the server report when it exists (the server
  // is the authority on the persisted batch), else fall back to local totals.
  const serverBalanced =
    typeof validation?.balanced === 'boolean' ? validation.balanced : localBalanced

  const journalEntryId =
    lastJournalId ??
    Object.values(metas).find((m) => m.postedJournalEntry != null)?.postedJournalEntry ??
    null

  const reconciliation = validation?.partyReconciliation
  const warnings = Array.isArray(validation?.warnings) ? validation!.warnings! : []
  const unpostedAdded = Number(validation?.unpostedAdded || 0)
  const draftIgnored = Number(validation?.draftIgnored || 0)

  const rowStatus = (accountId: number): OpeningBalanceStatus =>
    yearClosed ? 'draft' : metas[accountId]?.status || 'draft'

  const isRowLocked = (meta: OpeningBalanceStatus) =>
    isViewer || yearClosed || meta === 'posted' || meta === 'reversed'

  // Find preferred equity balancing account: 4000 (Owner's Capital / Opening
  // Accumulated Fund) or first equity account.
  const balancingEquityAccount = useMemo(() => {
    const acc4000 = accounts.find((a) => a.code === '4000' && a.type === 'equity')
    if (acc4000) return acc4000
    const capitalAcc = accounts.find(
      (a) =>
        a.type === 'equity' &&
        (a.name.toLowerCase().includes('capital') ||
          a.name.toLowerCase().includes('fund') ||
          a.name.toLowerCase().includes('reserve')),
    )
    if (capitalAcc) return capitalAcc
    return accounts.find((a) => a.type === 'equity') || null
  }, [accounts])

  const autoBalanceToEquity = () => {
    if (!balancingEquityAccount || balanceDiff === 0 || batchClosed) return
    const targetId = balancingEquityAccount.id
    if (balanceDiff > 0) {
      // Debits exceed credits: add difference to credit side of equity account
      const existingCredit = Number(credits[targetId] || 0)
      const newCredit = (existingCredit + balanceDiff).toFixed(2)
      setAmount(targetId, 'credit', newCredit)
      pushToast(
        'info',
        t('openingBalances.autoBalanced', 'Auto-balanced Rs. {amount} to {account}')
          .replace('{amount}', fmt(balanceDiff))
          .replace('{account}', balancingEquityAccount.name),
      )
    } else {
      // Credits exceed debits: add difference to debit side of equity account
      const diff = Math.abs(balanceDiff)
      const existingDebit = Number(debits[targetId] || 0)
      const newDebit = (existingDebit + diff).toFixed(2)
      setAmount(targetId, 'debit', newDebit)
      pushToast(
        'info',
        t('openingBalances.autoBalanced', 'Auto-balanced Rs. {amount} to {account}')
          .replace('{amount}', fmt(diff))
          .replace('{account}', balancingEquityAccount.name),
      )
    }
  }

  const saveDisabled =
    saving ||
    !selectedYearId ||
    isViewer ||
    batchClosed ||
    invalidCount > 0 ||
    !localBalanced
  const approveDisabled =
    !canApprove || batchClosed || !hasDraftRows || !serverBalanced || actionBusy !== null
  const postDisabled =
    !canPost || batchClosed || !hasApprovedRows || !serverBalanced || actionBusy !== null
  // Reversal is only meaningful while a posted (not yet reversed) batch exists;
  // batchClosed would always be true here because it includes posted rows.
  const reverseDisabled =
    !canReverse || yearClosed || !hasPostedRows || hasReversedRows || actionBusy !== null

  const save = async () => {
    if (!selectedYearId || saving) return
    if (yearClosed) {
      pushToast('error', t('openingBalances.closedYearNote', 'This fiscal year is closed — opening balances are read-only.'))
      return
    }
    if (!tenantId) {
      pushToast(
        'error',
        t('openingBalances.selectCompanyFirst', 'Select a company before saving opening balances.'),
      )
      return
    }
    if (hasPostedRows) {
      pushToast(
        'error',
        t('openingBalances.postedBatchExists', 'A posted opening-balance batch already exists for this fiscal year. Use the reversal workflow instead.'),
      )
      return
    }
    if (invalidCount > 0) return
    if (!localBalanced) {
      pushToast(
        'error',
        t(
          'openingBalances.notBalancedToast',
          'Trial balance not balanced: debits {debits} ≠ credits {credits} (diff {diff})',
        )
          .replace('{debits}', fmt(totalDebit))
          .replace('{credits}', fmt(totalCredit))
          .replace('{diff}', fmt(Math.abs(balanceDiff))),
      )
      return
    }

    // Pre-validate all account headings exist in the current Chart of Accounts
    // before saving (a stale cached account must not create an orphan row).
    const allAccountIds = new Set([...Object.keys(debits), ...Object.keys(credits)].map(Number))
    for (const accountId of allAccountIds) {
      const exists = accounts.some((a) => a.id === accountId)
      if (!exists) {
        pushToast(
          'error',
          t(
            'openingBalances.accountMissingToast',
            'Account heading (ID: {id}) was not found in Chart of Accounts. Please create the account heading before importing opening balances. The operation has been cancelled.',
          ).replace('{id}', String(accountId)),
        )
        return
      }
    }

    setSaving(true)
    try {
      const tenantBody = tenantId ? { tenant: tenantId } : {}
      // Signed net per balance-sheet account, rounded to 2 dp. Zero rows are
      // omitted (and their existing records deleted below).
      const entries = new Map<number, number>()
      for (const a of balanceSheetAccounts) {
        const netPaisa = toPaisa(debits[a.id]) - toPaisa(credits[a.id])
        if (netPaisa !== 0) entries.set(a.id, fromPaisa(netPaisa))
      }
      // A tolerated one-paisa rounding residual is absorbed by the balancing
      // equity account so the journal the server posts is exactly balanced.
      if (balanceDiffPaisa !== 0 && balancingEquityAccount) {
        const key = balancingEquityAccount.id
        const adjustedPaisa = toPaisa(entries.get(key) ?? 0) - balanceDiffPaisa
        if (adjustedPaisa === 0) entries.delete(key)
        else entries.set(key, fromPaisa(adjustedPaisa))
      }

      // Remove records that were cleared (or belong to hidden account types).
      for (const accountIdStr of Object.keys(existingIds.current)) {
        const accountId = Number(accountIdStr)
        if (!entries.has(accountId)) {
          await api(`/opening-balances/${existingIds.current[accountId]}`, { method: 'DELETE' })
          delete existingIds.current[accountId]
        }
      }

      for (const [accountId, net] of entries) {
        const body = {
          account: accountId,
          fiscalYear: Number(selectedYearId),
          amount: net,
          ...tenantBody,
        }
        const recordId = existingIds.current[accountId]
        if (recordId) {
          await api(`/opening-balances/${recordId}`, { method: 'PATCH', body })
        } else {
          // Await the response and remember the created id immediately: a
          // retry after a partial failure must update this row, not duplicate
          // it.
          const created = await api<{ doc?: { id?: number | string } } | { id?: number | string }>(
            '/opening-balances',
            { method: 'POST', body },
          )
          const createdId =
            (created as { doc?: { id?: number | string } })?.doc?.id ??
            (created as { id?: number | string })?.id
          if (createdId != null) existingIds.current[accountId] = createdId
        }
      }

      pushToast('success', t('openingBalances.savedToast', 'Opening balances saved'))
      await refreshAll()
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : t('openingBalances.saveFailed', 'Failed to save opening balances'),
      )
    } finally {
      setSaving(false)
    }
  }

  const runWorkflow = async (
    action: 'approve' | 'post' | 'reverse',
    reason?: string,
  ) => {
    if (!selectedYearId || !tenantId) {
      pushToast(
        'error',
        t('openingBalances.selectCompanyAndYear', 'Select a company and fiscal year first.'),
      )
      return
    }
    if (!online) {
      pushToast('error', t('openingBalances.needsConnection', 'This action needs a server connection.'))
      return
    }
    setActionBusy(action)
    setConfirmAction(null)
    setReverseOpen(false)
    try {
      const body: Record<string, unknown> = {
        fiscalYear: Number(selectedYearId),
        tenant: Number(tenantId),
      }
      if (action === 'reverse' && reason?.trim()) body.reason = reason.trim()
      // Workflow endpoints are server-synchronous: never queue them to the
      // offline outbox (they are actions, not CRUD rows).
      const res = await api<WorkflowResponse>(`/opening-balances/${action}`, {
        method: 'POST',
        body,
        immediate: true,
      })
      if (res?.journalId != null) setLastJournalId(res.journalId)
      const fallback =
        action === 'approve'
          ? t('openingBalances.approvedToast', 'Opening balances approved')
          : action === 'post'
            ? t('openingBalances.postedToast', 'Opening balances posted')
            : t('openingBalances.reversedToast', 'Opening balances reversed')
      pushToast('success', res?.message || fallback)
      setReverseReason('')
      await refreshAll()
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : t('openingBalances.actionFailed', 'Failed to {action} opening balances').replace(
              '{action}',
              action,
            ),
      )
    } finally {
      setActionBusy(null)
    }
  }

  if (yearsLoading || (!accountsLoaded && accounts.length === 0)) {
    return (
      <div className="w-full">
        <TableSkeleton rows={8} />
      </div>
    )
  }

  if (accountsLoaded && accounts.length === 0) {
    return (
      <div className="w-full text-center py-12">
        <h1 className="text-xl font-semibold text-slate-900">
          {t('openingBalances.title', 'Opening Balances')}
        </h1>
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          <p className="font-medium">
            {t('openingBalances.coaRequiredTitle', 'Chart of Accounts must be configured before proceeding.')}
          </p>
          <p className="mt-2 text-sm text-amber-700">
            {t('openingBalances.coaRequiredBody', 'Please configure account headings and subheadings before entering opening balances.')}
          </p>
          <button
            type="button"
            onClick={() => navigate('/accounts')}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-crimson-700 transition-colors"
          >
            Go to Chart of Accounts
          </button>
        </div>
      </div>
    )
  }

  if (!year) {
    return (
      <div className="w-full">
        <h1 className="text-lg font-semibold text-slate-900">
          {t('openingBalances.title', 'Opening Balances')}
        </h1>
        <p className="mt-4 text-sm text-slate-500">
          {t('openingBalances.noData', 'Create a fiscal year in Settings before setting opening balances.')}
        </p>
      </div>
    )
  }

  const statusLabel = (status: OpeningBalanceStatus) =>
    t(STATUS_I18N[status], STATUS_FALLBACK[status])

  const statusBadge = (status: OpeningBalanceStatus) => (
    <span
      data-status={status}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {statusLabel(status)}
    </span>
  )

  const reconciliationPanel = reconciliation && (reconciliation.receivable || reconciliation.payable)
  const renderReconSide = (
    label: string,
    line: PartyReconciliationLine | null | undefined,
  ) => {
    if (!line) return null
    const gl = Number(line.gl || 0)
    const parties = Number(line.parties || 0)
    const difference = Number(line.difference ?? round2(gl - parties))
    const warn = Math.abs(difference) > TOLERANCE
    return (
      <div
        key={label}
        className={`rounded-lg border p-3 ${warn ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
          {warn && <AlertTriangle size={14} className="text-amber-600" />}
        </div>
        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-slate-400">GL</dt>
            <dd className="font-mono text-slate-700">{fmt(gl)}</dd>
          </div>
          <div>
            <dt className="text-slate-400">{t('openingBalances.partiesLabel', 'Parties')}</dt>
            <dd className="font-mono text-slate-700">{fmt(parties)}</dd>
          </div>
          <div>
            <dt className="text-slate-400">{t('openingBalances.difference', 'Difference')}</dt>
            <dd className={`font-mono font-medium ${warn ? 'text-amber-800' : 'text-slate-700'}`}>
              {fmt(difference)}
            </dd>
          </div>
        </dl>
      </div>
    )
  }

  const confirmTitle =
    confirmAction === 'approve'
      ? t('openingBalances.confirmApprove', 'Approve this opening-balance batch?')
      : t('openingBalances.confirmPost', 'Post this opening-balance batch to the journal?')

  return (
    <div className="w-full">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate(-1)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t('common.back', 'Back')}
          >
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-semibold text-slate-900">
            {t('openingBalances.title', 'Opening Balances')}
          </h1>
        </div>
      </div>

      <p className="mt-1 text-sm text-slate-500">
        {t('openingBalances.pageIntro', 'Company-level opening balance for each account at the start of the selected fiscal year. For per-party opening balances, edit the party in')}{' '}
        <span className="font-medium">{t('parties.title', 'Parties')}</span>.
      </p>

      <div className="mt-3">
        <DataStatus />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <label className="text-sm text-slate-700">
          Fiscal year
          <select
            value={selectedYearId}
            disabled={years.length <= 1}
            onChange={(e) => {
              const id = Number(e.target.value)
              selectYear(id)
            }}
            className="ml-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-700 focus:border-amber-500 focus:outline-none"
          >
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label} {y.isActive ? '(working)' : y.status === 'closed' ? '(closed)' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="text-xs text-slate-400">
          {year.label}
          {year.status === 'closed' && (
            <span className="ml-1 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium uppercase text-red-600">
              Closed
            </span>
          )}
        </span>
        <span className="ml-auto text-xs text-slate-400">start {formatDate(year.startDate)}</span>
      </div>

      {yearClosed && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <Lock size={16} className="mt-0.5 shrink-0" />
          <span>{t('openingBalances.closedYearNote', 'This fiscal year is closed — opening balances are read-only.')}</span>
        </div>
      )}

      {/* Batch summary: workflow status chips + trial-balance totals. */}
      <section
        aria-label={t('openingBalances.batchSummary', 'Batch summary')}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            {t('openingBalances.batchSummary', 'Batch summary')}
          </h2>
          {STATUSES.map((status) => (
            <span
              key={status}
              data-status-chip={status}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[status]}`}
            >
              {statusLabel(status)} ({statusCounts[status]})
            </span>
          ))}
          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={validateLoading || actionBusy !== null}
            className="ml-auto inline-flex items-center gap-1.5 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            title={t('openingBalances.validate', 'Validate')}
          >
            <RefreshCw size={12} className={validateLoading ? 'animate-spin' : ''} />
            {t('openingBalances.validate', 'Validate')}
          </button>
        </div>

        <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-slate-400">{t('openingBalances.debitsLabel', 'Debits')}</div>
            <div className="font-mono font-medium text-slate-800">{fmt(totalDebit)}</div>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-slate-400">{t('openingBalances.creditsLabel', 'Credits')}</div>
            <div className="font-mono font-medium text-slate-800">{fmt(totalCredit)}</div>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-slate-400">{t('openingBalances.difference', 'Difference')}</div>
            <div
              className={`font-mono font-medium ${localBalanced ? 'text-emerald-700' : 'text-red-600'}`}
            >
              {fmt(Math.abs(balanceDiff))}
            </div>
          </div>
        </div>

        {journalEntryId != null && (
          <p className="mt-2 text-xs text-emerald-700">
            <CheckCircle2 size={12} className="mr-1 inline" />
            {t('openingBalances.postedToJournal', 'Posted to journal')} —{' '}
            {t('openingBalances.journalEntry', 'Journal entry')} #{journalEntryId}
          </p>
        )}

        {hasDraftRows && (
          <p className="mt-2 text-xs text-amber-700">
            {t('setup.openingBalancesPending', 'Opening balances are saved but not posted yet.')}
          </p>
        )}

        {unpostedAdded > 0 && (
          <p className="mt-1 text-xs text-slate-500">
            {t('openingBalances.unpostedAdded', 'Unposted rows added')}: {unpostedAdded}
          </p>
        )}
        {draftIgnored > 0 && (
          <p className="mt-1 text-xs text-slate-500">
            {t('openingBalances.draftIgnored', 'Draft rows ignored')}: {draftIgnored}
          </p>
        )}

        {validateError && (
          <p className="mt-2 text-xs text-amber-700">
            <AlertTriangle size={12} className="mr-1 inline" />
            Validation unavailable — {validateError}
          </p>
        )}

        {warnings.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
            <p className="text-xs font-semibold text-amber-800">
              {t('openingBalances.warnings', 'Warnings')}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-800">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Party reconciliation — GL vs party ledger totals. */}
      {reconciliationPanel && (
        <section
          aria-label={t('openingBalances.reconciliationTitle', 'Party reconciliation')}
          className="mt-4 rounded-xl border border-slate-200 bg-white p-4"
        >
          <h2 className="mb-2 text-sm font-semibold text-slate-800">
            {t('openingBalances.reconciliationTitle', 'Party reconciliation')}
          </h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {renderReconSide(t('openingBalances.receivable', 'Receivable'), reconciliation?.receivable)}
            {renderReconSide(t('openingBalances.payable', 'Payable'), reconciliation?.payable)}
          </div>
        </section>
      )}

      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-xs text-slate-400">
          {t('openingBalances.accountsWithOpening', '{count} accounts · {filled} with opening balance')
            .replace('{count}', String(filterAccounts.length))
            .replace('{filled}', String(filledCount))}
        </span>
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder={t('openingBalances.searchPlaceholder', 'Search by name, code, type…')}
        />
      </div>

      <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
        {t('openingBalances.balanceSheetOnlyNote', 'Opening balances apply to asset, liability, and equity (balance sheet) accounts only. Income and expense accounts are not part of opening balances and are hidden here.')}
        {hiddenWithValues > 0 &&
          ` ${t(
            'openingBalances.hiddenRowsNote',
            '{count} hidden non-balance-sheet row(s) carry amounts.',
          ).replace('{count}', String(hiddenWithValues))}`}
      </p>

      <div className="mt-2 space-y-4">
        {TYPES.map((type) => {
          const rows = filterAccounts.filter((a) => a.type === type)
          if (rows.length === 0) return null
          return (
            <div key={type} className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700">
                {t(TYPE_I18N_KEYS[type], TYPE_LABELS[type])}
                <span className="ml-2 text-xs font-normal text-slate-400">{rows.length}</span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-2">{t('items.code', 'Code')}</th>
                    <th className="px-4 py-2">{t('items.name', 'Name')}</th>
                    <th className="px-4 py-2">{t('openingBalances.colGroup', 'Group')}</th>
                    <th className="px-4 py-2 text-right">{t('openingBalances.colDebit', 'Debit')}</th>
                    <th className="px-4 py-2 text-right">{t('openingBalances.colCredit', 'Credit')}</th>
                    <th className="px-4 py-2 text-right">{t('openingBalances.net', 'Net')}</th>
                    <th className="px-4 py-2">{t('openingBalances.statusLabel', 'Status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const invalid = !!errors[a.id]
                    const debitValue = debits[a.id] ?? ''
                    const creditValue = credits[a.id] ?? ''
                    const meta = metas[a.id]
                    const status = rowStatus(a.id)
                    const locked = isRowLocked(status)
                    const net = round2(Number(debitValue || 0) - Number(creditValue || 0))
                    const inputClass = `ml-auto block w-36 rounded border px-3 py-1.5 text-right font-mono text-sm outline-none focus:border-amber-500 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 ${
                      invalid
                        ? 'border-red-300 bg-red-50 text-red-700'
                        : 'border-slate-300 text-slate-700 focus:border-slate-500'
                    }`
                    return (
                      <tr key={a.id} className="border-b border-slate-50">
                        <td className="px-4 py-2 font-mono text-slate-500">{a.code || '—'}</td>
                        <td className="px-4 py-2 text-slate-800">{a.name}</td>
                        <td className="px-4 py-2 text-slate-500">{groupName(a)}</td>
                        <td className="px-4 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={debitValue}
                            placeholder="0.00"
                            disabled={locked}
                            onChange={(e) => setAmount(a.id, 'debit', e.target.value)}
                            className={inputClass}
                            aria-label={`${a.name} debit`}
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={creditValue}
                            placeholder="0.00"
                            disabled={locked}
                            onChange={(e) => setAmount(a.id, 'credit', e.target.value)}
                            className={inputClass}
                            aria-label={`${a.name} credit`}
                          />
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {net === 0 ? '—' : fmt(net)}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex flex-col items-start gap-1">
                            {statusBadge(status)}
                            {meta?.postedJournalEntry != null && status === 'posted' && (
                              <span className="text-[10px] text-slate-400">#{meta.postedJournalEntry}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        })}

        {accounts.length === 0 && (
          <p className="mt-6 text-center text-sm text-slate-400">
            {t('empty.noAccounts', 'No accounts yet.')}
          </p>
        )}
      </div>

      <div
        data-testid="opening-balances-footer"
        className="sticky bottom-4 mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-100/80 py-3 backdrop-blur"
      >
        <div className="flex flex-col items-start gap-1">
          <span className="text-xs text-slate-500">{filledCount} entered</span>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`text-xs font-medium ${localBalanced ? 'text-emerald-700' : 'text-red-600'}`}
            >
              Debits {fmt(totalDebit)} · Credits {fmt(totalCredit)} · Diff{' '}
              {fmt(Math.abs(balanceDiff))}
            </span>
            {!localBalanced && balancingEquityAccount && !batchClosed && (
              <button
                type="button"
                onClick={autoBalanceToEquity}
                className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-200 transition shadow-2xs"
                title={`Automatically put the ${fmt(Math.abs(balanceDiff))} difference into ${balancingEquityAccount.name} (${balancingEquityAccount.code || ''})`}
              >
                <Wand2 size={12} className="text-amber-700" />
                <span>Auto-balance to {balancingEquityAccount.name}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Workflow actions are role-gated: approvers approve, admins post/reverse. */}
          {canApprove && (
            <button
              type="button"
              onClick={() => setConfirmAction('approve')}
              disabled={approveDisabled}
              title={
                yearClosed
                  ? t('openingBalances.closedYearNote', 'This fiscal year is closed — opening balances are read-only.')
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded border border-sky-300 bg-white px-3 py-1.5 text-sm font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-40"
            >
              <ShieldCheck size={14} />
              {t('openingBalances.approve', 'Approve')}
            </button>
          )}
          {canPost && (
            <button
              type="button"
              onClick={() => setConfirmAction('post')}
              disabled={postDisabled}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-300 bg-white px-3 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
            >
              <FileCheck2 size={14} />
              {t('openingBalances.post', 'Post to journal')}
            </button>
          )}
          {canReverse && (
            <button
              type="button"
              onClick={() => {
                setReverseReason('')
                setReverseOpen(true)
              }}
              disabled={reverseDisabled}
              className="inline-flex items-center gap-1.5 rounded border border-violet-300 bg-white px-3 py-1.5 text-sm font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-40"
            >
              <Undo2 size={14} />
              {t('openingBalances.reverse', 'Reverse')}
            </button>
          )}

          <button
            type="button"
            onClick={save}
            disabled={saveDisabled}
            aria-label={t('openingBalances.save', 'Save Opening Balances')}
            title={
              batchClosed
                ? 'A posted batch is read-only. Reverse it before saving drafts.'
                : undefined
            }
            className="flex items-center gap-1.5 rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40"
          >
            <Save size={14} />
            {saving
              ? t('msg.saving', 'Saving…')
              : t('openingBalances.saveDraft', 'Save draft')}
          </button>
        </div>
      </div>

      {/* Approve / Post confirmation. */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ob-confirm-title"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl"
          >
            <h2 id="ob-confirm-title" className="text-base font-semibold text-slate-900">
              {t(
                confirmAction === 'approve' ? 'openingBalances.approve' : 'openingBalances.post',
                confirmAction === 'approve' ? 'Approve' : 'Post to journal',
              )}
            </h2>
            <p className="mt-2 text-sm text-slate-600">{confirmTitle}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('openingBalances.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void runWorkflow(confirmAction)}
                disabled={actionBusy !== null}
                className="rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40"
              >
                {t('openingBalances.confirm', 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reverse confirmation with reason. */}
      {reverseOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ob-reverse-title"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 id="ob-reverse-title" className="text-base font-semibold text-slate-900">
                {t('openingBalances.reverse', 'Reverse')}
              </h2>
              <button
                type="button"
                onClick={() => setReverseOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label={t('openingBalances.cancel', 'Cancel')}
              >
                <X size={16} />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              {t(
                'openingBalances.confirmReverse',
                'Reverse this posted opening-balance batch? A reversal journal entry will be created.',
              )}
            </p>
            <label className="mt-3 block text-sm text-slate-700">
              {t('openingBalances.reverseReason', 'Reason for reversal')}
              <textarea
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                rows={2}
                className="mt-1 block w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseOpen(false)}
                className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('openingBalances.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void runWorkflow('reverse', reverseReason)}
                disabled={actionBusy !== null || reverseReason.trim() === ''}
                className="rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40"
              >
                {t('openingBalances.confirm', 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
