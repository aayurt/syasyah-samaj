/**
 * Bulk import for cross-illaka transfers (Import CSV/Excel/JSON and AI Import).
 *
 * Pure helpers only — no React and no AI provider. The page copies a prompt into
 * an external assistant (or the user exports a spreadsheet), pastes/uploads the
 * rows here, and this module:
 *   - parses JSON or CSV into transfer drafts,
 *   - resolves illakas (by code or exact name) and each side's account
 *     (by code or exact name inside the right illaka's chart of accounts),
 *   - validates rows and detects duplicates against the page's existing list,
 *   - posts each row through the atomic `POST /journal-entries/transfers`
 *     endpoint (one server transaction per transfer, never queued offline).
 *
 * The modal (`components/TransfersImportModal.tsx`) only edits rows and calls
 * these helpers.
 */

import { api } from './api'
import { parseCsvText } from './importExport'
import { adToBsString, bsToAdString, todayAD } from './nepaliDate'

/** Inter-illaka clearing account code; never a valid transfer side. */
export const TRANSFER_CLEARING_CODE = '1999'

/** Import cap — more rows belong in the API, not a paste-a-text wizard. */
export const MAX_TRANSFER_IMPORT_ROWS = 200

export type TenantRef = {
  id: number | string
  name: string
  code?: string | null
  type?: string | null
}

export type AccountRef = {
  id: number | string
  name: string
  code?: string | null
  active?: boolean | null
}

export type CalendarType = 'AD' | 'BS'

/** One editable row in the import review table. Tenant/account values are ids. */
export type TransferDraft = {
  /** Stable React key (row index from the source file; survives edits). */
  key: string
  date: string // always AD ISO internally
  fromTenant: string
  toTenant: string
  amount: string // keep as text while editing
  fromAccount: string
  toAccount: string
  narration: string
  /** 1-based data row in the source file, for messages. */
  sourceRow: number
}

export type TransferIssue = {
  row: number
  field: 'date' | 'fromTenant' | 'toTenant' | 'amount' | 'fromAccount' | 'toAccount' | 'row'
  message: string
  severity: 'error' | 'warning'
}

export type TransferParseResult = {
  rows: TransferDraft[]
  issues: TransferIssue[]
}

export type ExistingTransfer = {
  date: string
  fromTenant: string
  toTenant: string
  amount: number
  narration: string
}

export type TransferDuplicate = {
  key: string
  kind: 'existing' | 'batch'
  /** For batch duplicates: the earlier row's key. */
  matchedKey?: string
}

type ResolveContext = {
  tenants: TenantRef[]
  /** Accounts keyed by tenant id. */
  accountsByTenant: Record<string, AccountRef[]>
}

/* ── Header/key aliases ───────────────────────────────────────────────── */

const norm = (s: unknown): string =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()

const lower = (s: unknown): string => norm(s).toLowerCase()

const HEADER_ALIASES: Record<string, string[]> = {
  date: ['date', 'transfer date', 'ad date', 'bs date', 'miti', 'मिति'],
  fromTenant: [
    'from illaka',
    'from illakka',
    'from ilaka',
    'from',
    'from tenant',
    'from company',
    'source illaka',
    'source',
    'fromillaka',
    'fromtenant',
    'देखि',
  ],
  toTenant: [
    'to illaka',
    'to illakka',
    'to ilaka',
    'to',
    'to tenant',
    'to company',
    'destination illaka',
    'destination',
    'toillaka',
    'totenant',
    'सम्म',
  ],
  amount: ['amount', 'amt', 'value', 'रकम', 'transfer amount'],
  fromAccount: ['from account', 'source account', 'fromaccount', 'debit from', 'paid from'],
  toAccount: ['to account', 'destination account', 'toaccount', 'credit to', 'paid to'],
  narration: ['narration', 'note', 'notes', 'description', 'memo', 'remarks', 'विवरण'],
}

function pickByAliases(
  row: Record<string, unknown>,
  aliases: string[],
): unknown {
  const byLower = new Map<string, unknown>()
  for (const [key, value] of Object.entries(row)) byLower.set(lower(key), value)
  for (const alias of aliases) {
    if (byLower.has(alias)) return byLower.get(alias)
  }
  return undefined
}

/* ── Dates ────────────────────────────────────────────────────────────── */

const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

function isRealAdDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/**
 * Convert an import cell to an AD ISO date. File/AI dates follow the active
 * calendar setting: in BS mode a bare `YYYY-MM-DD` is a Bikram Sambat date and
 * is converted; in AD mode it must be a real Gregorian date.
 */
export function normalizeTransferDate(raw: unknown, calendarType: CalendarType): string {
  const value = norm(raw)
  if (!value) return ''
  const withDashes = value.replace(/[/.]/g, '-').replace(/-+/g, '-')
  const match = withDashes.match(ISO_RE)
  if (!match) return ''
  const [, yyyy, mm, dd] = match
  const y = Number(yyyy)
  const m = Number(mm)
  const d = Number(dd)
  if (calendarType === 'BS') {
    const ad = bsToAdString(`${yyyy}-${pad(m)}-${pad(d)}`)
    return ad || ''
  }
  if (!isRealAdDate(y, m, d)) return ''
  return `${yyyy}-${pad(m)}-${pad(d)}`
}

/* ── Amounts ──────────────────────────────────────────────────────────── */

/** "Rs 12,500.50" / "NPR 1,00,000" / "12500" → 12500.5; null when not a number. */
export function normalizeTransferAmount(raw: unknown): number | null {
  const value = norm(raw)
  if (!value) return null
  const cleaned = value
    .replace(/rs\.?|npr|nrs|रु\.?|रू\.?/gi, '')
    .replace(/[,\s_]/g, '')
    .replace(/[^\d.-]/g, '')
  if (!cleaned) return null
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return null
  return n
}

/* ── Parsing ──────────────────────────────────────────────────────────── */

function extractJsonRows(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[]
  if (!raw || typeof raw !== 'object') return []
  const obj = raw as Record<string, unknown>
  for (const key of ['transfers', 'records', 'rows', 'data', 'docs']) {
    if (Array.isArray(obj[key])) return obj[key] as Record<string, unknown>[]
  }
  return []
}

/**
 * Parse already-structured records (e.g. rows read from an Excel file) into
 * transfer drafts. Shared with the CSV/JSON path so headers behave the same.
 */
export function parseTransferRecords(
  rawRows: Record<string, unknown>[],
  opts: { calendarType: CalendarType },
): TransferParseResult {
  const issues: TransferIssue[] = []
  if (!rawRows.length) {
    return {
      rows: [],
      issues: [{ row: 0, field: 'row', message: 'No data rows found — expected JSON or CSV with a header row.', severity: 'error' }],
    }
  }

  let rowsIn = rawRows
  if (rowsIn.length > MAX_TRANSFER_IMPORT_ROWS) {
    issues.push({
      row: 0,
      field: 'row',
      message: `Only the first ${MAX_TRANSFER_IMPORT_ROWS} of ${rowsIn.length} rows were loaded.`,
      severity: 'warning',
    })
    rowsIn = rowsIn.slice(0, MAX_TRANSFER_IMPORT_ROWS)
  }

  const rows: TransferDraft[] = rowsIn.map((raw, index) => {
    const sourceRow = index + 1
    const dateRaw = pickByAliases(raw, HEADER_ALIASES.date)
    const fromRaw = pickByAliases(raw, HEADER_ALIASES.fromTenant)
    const toRaw = pickByAliases(raw, HEADER_ALIASES.toTenant)
    const amountRaw = pickByAliases(raw, HEADER_ALIASES.amount)
    const fromAccRaw = pickByAliases(raw, HEADER_ALIASES.fromAccount)
    const toAccRaw = pickByAliases(raw, HEADER_ALIASES.toAccount)
    const narrationRaw = pickByAliases(raw, HEADER_ALIASES.narration)

    const date = normalizeTransferDate(dateRaw, opts.calendarType)
    if (!date) {
      issues.push({
        row: sourceRow,
        field: 'date',
        message: dateRaw
          ? `“${norm(dateRaw)}” is not a valid ${opts.calendarType} date (use YYYY-MM-DD).`
          : 'Date is required.',
        severity: 'error',
      })
    }
    const amount = normalizeTransferAmount(amountRaw)
    if (amount == null) {
      issues.push({ row: sourceRow, field: 'amount', message: 'Amount is required.', severity: 'error' })
    } else if (amount <= 0) {
      issues.push({ row: sourceRow, field: 'amount', message: 'Amount must be greater than zero.', severity: 'error' })
    }

    return {
      key: `row-${sourceRow}`,
      date,
      // Keep the raw illaka/account text here; resolveTransferRows turns it into
      // an id so the review table's selects can display/edit it.
      fromTenant: norm(fromRaw),
      toTenant: norm(toRaw),
      amount: amount == null ? norm(amountRaw) : String(amount),
      fromAccount: norm(fromAccRaw),
      toAccount: norm(toAccRaw),
      narration: norm(narrationRaw),
      sourceRow,
    }
  })

  return { rows, issues }
}

/**
 * Parse a pasted blob (JSON) or CSV text into transfer drafts plus row errors.
 * Never throws for bad rows — the review table shows them instead.
 */
export function parseTransferImportText(
  text: string,
  opts: { calendarType: CalendarType },
): TransferParseResult {
  const trimmed = (text || '').trim()
  if (!trimmed) {
    return { rows: [], issues: [{ row: 0, field: 'row', message: 'Nothing pasted.', severity: 'error' }] }
  }

  const looksJson = trimmed.startsWith('{') || trimmed.startsWith('[')
  if (looksJson) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return {
        rows: [],
        issues: [{ row: 0, field: 'row', message: 'That is not valid JSON.', severity: 'error' }],
      }
    }
    return parseTransferRecords(extractJsonRows(parsed), opts)
  }

  let rawRows: Record<string, unknown>[] = []
  try {
    rawRows = parseCsvText(trimmed) as Record<string, unknown>[]
  } catch {
    rawRows = []
  }
  return parseTransferRecords(rawRows, opts)
}

/* ── Prompt (AI Import) ───────────────────────────────────────────────── */

export function buildTransferImportPrompt(ctx: {
  companyName?: string
  tenants: TenantRef[]
  calendarType: CalendarType
  /** Label shown in the example row (usually today). */
  exampleDate?: string
  exampleFrom?: string
  exampleTo?: string
}): string {
  const today = ctx.exampleDate || todayAD()
  // Show a concrete date in the active calendar — a bare placeholder like
  // "YYYY-MM-DD (BS)" invites the assistant to echo the placeholder back.
  const exampleDate = ctx.calendarType === 'BS' ? adToBsString(today) : today
  const illakas = ctx.tenants
    .map((t) => `- ${t.code ? `${t.code} — ` : ''}${t.name}`)
    .join('\n')
  const exampleFrom = ctx.exampleFrom || ctx.tenants[0]?.code || ctx.tenants[0]?.name || 'SYAS-01'
  const exampleTo = ctx.exampleTo || ctx.tenants[1]?.code || ctx.tenants[1]?.name || 'SYAS-02'
  const dateRule =
    ctx.calendarType === 'BS'
      ? 'Use Bikram Sambat dates in YYYY-MM-DD form (the app is in BS mode and will convert them).'
      : 'Use Gregorian dates in YYYY-MM-DD form (the app is in AD mode).'
  return `You are preparing bulk cross-illaka money transfers for the accounting app${ctx.companyName ? ` of "${ctx.companyName}"` : ''}.

Return ONLY a JSON object, no markdown, no commentary, in exactly this shape:
{
  "transfers": [
    {
      "date": "${exampleDate}",
      "fromIllaka": "${exampleFrom}",
      "toIllaka": "${exampleTo}",
      "amount": 12500,
      "narration": "Transfer of funds",
      "fromAccount": "",
      "toAccount": ""
    }
  ]
}

Rules:
- ${dateRule}
- "fromIllaka" and "toIllaka" must be the code (or exact name) of one of the illakas below; they must differ.
- "amount" is a positive plain number (no currency symbol, no thousands separators).
- "fromAccount"/"toAccount" are optional. If you know them, use the account code (or exact name) from the FROM and TO illaka's own chart of accounts respectively. If you are not sure, leave them as empty strings — the user picks them in the review table.
- "narration" is optional free text describing the transfer.
- Do not invent illakas, accounts, or amounts that are not in the user's data.
- Do not include a transfer that moves money to the same illaka.

Illakas:
${illakas || '- (none configured)'}`
}

/* ── Resolution + validation ──────────────────────────────────────────── */

const tenantIndex = (tenants: TenantRef[]) => {
  const byKey = new Map<string, TenantRef>()
  for (const t of tenants) {
    byKey.set(String(t.id), t)
    if (t.code) byKey.set(lower(t.code), t)
    if (t.name) byKey.set(lower(t.name), t)
  }
  return byKey
}

const findTenant = (byKey: Map<string, TenantRef>, raw: string): TenantRef | undefined => {
  const value = norm(raw)
  if (!value) return undefined
  return byKey.get(value) || byKey.get(lower(value))
}

const accountIndex = (accounts: AccountRef[]) => {
  const byKey = new Map<string, AccountRef>()
  for (const a of accounts) {
    if (String(a.code || '') === TRANSFER_CLEARING_CODE) continue
    if (a.active === false) continue
    byKey.set(String(a.id), a)
    if (a.code) byKey.set(lower(a.code), a)
    if (a.name) byKey.set(lower(a.name), a)
  }
  return byKey
}

const findAccount = (
  byKey: Map<string, AccountRef>,
  raw: string,
): AccountRef | undefined => {
  const value = norm(raw)
  if (!value) return undefined
  return byKey.get(value) || byKey.get(lower(value))
}

/** Validate one row (used for live edits in the review table). */
export function validateTransferDraft(
  row: TransferDraft,
  ctx: ResolveContext,
): TransferIssue[] {
  const issues: TransferIssue[] = []
  const byTenant = tenantIndex(ctx.tenants)
  const from = findTenant(byTenant, row.fromTenant)
  const to = findTenant(byTenant, row.toTenant)

  if (!from) {
    issues.push({ row: row.sourceRow, field: 'fromTenant', message: `Unknown from illaka “${row.fromTenant}”.`, severity: 'error' })
  }
  if (!to) {
    issues.push({ row: row.sourceRow, field: 'toTenant', message: `Unknown to illaka “${row.toTenant}”.`, severity: 'error' })
  }
  if (from && to && String(from.id) === String(to.id)) {
    issues.push({ row: row.sourceRow, field: 'toTenant', message: 'From and To illakas must differ.', severity: 'error' })
  }
  if (!row.date) {
    issues.push({ row: row.sourceRow, field: 'date', message: 'Date is required.', severity: 'error' })
  }
  const amount = normalizeTransferAmount(row.amount)
  if (amount == null || amount <= 0) {
    issues.push({ row: row.sourceRow, field: 'amount', message: 'Enter a positive amount.', severity: 'error' })
  }
  if (from) {
    const accounts = accountIndex(ctx.accountsByTenant[String(from.id)] ?? [])
    if (!row.fromAccount) {
      issues.push({ row: row.sourceRow, field: 'fromAccount', message: 'Select a from account.', severity: 'error' })
    } else if (!findAccount(accounts, row.fromAccount)) {
      issues.push({ row: row.sourceRow, field: 'fromAccount', message: `“${row.fromAccount}” is not an account of ${from.code || from.name}.`, severity: 'error' })
    }
  }
  if (to) {
    const accounts = accountIndex(ctx.accountsByTenant[String(to.id)] ?? [])
    if (!row.toAccount) {
      issues.push({ row: row.sourceRow, field: 'toAccount', message: 'Select a to account.', severity: 'error' })
    } else if (!findAccount(accounts, row.toAccount)) {
      issues.push({ row: row.sourceRow, field: 'toAccount', message: `“${row.toAccount}” is not an account of ${to.code || to.name}.`, severity: 'error' })
    }
  }
  return issues
}

/**
 * Turn raw illaka/account labels into ids and collect per-row issues.
 * Rows with issues still come back so the user can fix them in the table.
 */
export function resolveTransferRows(
  rows: TransferDraft[],
  ctx: ResolveContext,
): TransferParseResult {
  const issues: TransferIssue[] = []
  const byTenant = tenantIndex(ctx.tenants)
  const resolved = rows.map((row) => {
    const from = findTenant(byTenant, row.fromTenant)
    const to = findTenant(byTenant, row.toTenant)
    const next: TransferDraft = { ...row }

    if (from) {
      next.fromTenant = String(from.id)
      const accounts = accountIndex(ctx.accountsByTenant[String(from.id)] ?? [])
      const account = findAccount(accounts, row.fromAccount)
      if (account) next.fromAccount = String(account.id)
    }
    if (to) {
      next.toTenant = String(to.id)
      const accounts = accountIndex(ctx.accountsByTenant[String(to.id)] ?? [])
      const account = findAccount(accounts, row.toAccount)
      if (account) next.toAccount = String(account.id)
    }
    return next
  })

  for (const row of resolved) issues.push(...validateTransferDraft(row, ctx))
  return { rows: resolved, issues }
}

/* ── Duplicates ───────────────────────────────────────────────────────── */

function duplicateKey(t: ExistingTransfer): string {
  return [
    t.date,
    String(t.fromTenant),
    String(t.toTenant),
    Number(t.amount).toFixed(2),
    lower(t.narration),
  ].join('|')
}

/** Flag rows that already exist (or repeat earlier rows in this paste). */
export function findTransferDuplicates(
  rows: TransferDraft[],
  existing: ExistingTransfer[],
): TransferDuplicate[] {
  const seen = new Map<string, string>()
  for (const t of existing) seen.set(duplicateKey(t), 'existing')
  const dups: TransferDuplicate[] = []
  for (const row of rows) {
    const key = duplicateKey({
      date: row.date,
      fromTenant: row.fromTenant,
      toTenant: row.toTenant,
      amount: normalizeTransferAmount(row.amount) ?? 0,
      narration: row.narration,
    })
    const hit = seen.get(key)
    if (hit === 'existing') {
      dups.push({ key: row.key, kind: 'existing' })
    } else if (hit) {
      dups.push({ key: row.key, kind: 'batch', matchedKey: hit })
    }
    if (!hit) seen.set(key, row.key)
  }
  return dups
}

/* ── Posting ──────────────────────────────────────────────────────────── */

export type TransferPostResult = {
  posted: number
  failed: { key: string; sourceRow: number; message: string }[]
}

/** Post rows one by one through the atomic transfer endpoint. */
export async function postTransfers(
  rows: TransferDraft[],
  onProgress?: (done: number, total: number) => void,
): Promise<TransferPostResult> {
  const failed: TransferPostResult['failed'] = []
  let posted = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    try {
      await api('/journal-entries/transfers', {
        method: 'POST',
        // Transfers are a single atomic server transaction — never queueable
        // in the offline outbox, whose replay would not revisit custom routes.
        immediate: true,
        body: {
          fromTenant: Number(row.fromTenant),
          toTenant: Number(row.toTenant),
          amount: normalizeTransferAmount(row.amount) ?? 0,
          fromAccount: Number(row.fromAccount),
          toAccount: Number(row.toAccount),
          date: row.date,
          narration: row.narration || undefined,
        },
      })
      posted += 1
    } catch (err) {
      failed.push({
        key: row.key,
        sourceRow: row.sourceRow,
        message: err instanceof Error ? err.message : String(err),
      })
    }
    onProgress?.(i + 1, rows.length)
  }
  return { posted, failed }
}
