import type { Payload } from 'payload'
import { extractID } from '@/utilities/extractID'
import { round2, toNum } from '@/utilities/journalValidation'
import { sumPostedByAccount } from '@/utilities/journalSums'

/**
 * Restricted / unrestricted fund ledger.
 *
 * A fund's balance is ALWAYS derived from the immutable event stream in
 * `fund-ledger-entries`; no mutable aggregate column exists anywhere. Every
 * event is appended in the same database transaction as the journal entry it
 * describes (see `postDocument` / the fund utilisation endpoint), so a failed
 * posting can never leave an orphan fund movement behind.
 */

export type FundRestriction =
  | 'unrestricted'
  | 'restricted'
  | 'project'
  | 'program'
  | 'purpose'
  | 'endowment'

export type FundLedgerEventType =
  | 'contribution'
  | 'utilisation'
  | 'release'
  | 'adjustment'
  | 'reversal'

export type FundLedgerDirection = 'in' | 'out'

export type FundLedgerSource = 'donation' | 'membership' | 'manual' | 'release'

export interface FundLedgerEventInput {
  fund: number | string
  tenant: number | string
  /** AD date (the authoritative posting date). */
  date: string | Date
  /** BS mirror, `YYYY-MM-DD`. */
  dateBs?: string | null
  fiscalYear?: number | string | null
  document?: number | string | null
  journalEntry?: number | string | null
  membershipTransaction?: number | string | null
  type: FundLedgerEventType
  direction: FundLedgerDirection
  /** Positive, 2dp. The direction carries the sign. */
  amount: number
  narration?: string | null
  source?: FundLedgerSource
  postedBy?: string | null
}

export interface FundBalance {
  fundId: number | string
  contributed: number
  utilised: number
  released: number
  adjustmentsIn: number
  adjustmentsOut: number
  balance: number
}

export interface FundLedgerRow {
  id: number | string
  date: string
  dateBs?: string | null
  type: FundLedgerEventType
  direction: FundLedgerDirection
  amount: number
  signedAmount: number
  narration?: string | null
  source?: FundLedgerSource | null
  document?: any
  journalEntry?: any
  fiscalYear?: any
  createdAt?: string
}

export interface FundLedgerResult {
  fundId: number | string
  rows: FundLedgerRow[]
  totals: Omit<FundBalance, 'fundId'>
  asOf: string | null
  from: string | null
  to: string | null
}

const JOURNAL_VOUCHER_TYPES = new Set(['contribution', 'utilisation', 'release', 'adjustment', 'reversal'])

function requireId(value: unknown, label: string): number | string {
  const id = extractID(value as any)
  if (id === undefined || id === null || id === '') {
    throw new Error(`Fund ledger event requires a ${label}.`)
  }
  return id
}

/**
 * Append one immutable fund-ledger event.
 *
 * Callers MUST run this inside the posting transaction (pass `transactionID`)
 * when it accompanies a journal entry, so posting and fund movement commit or
 * roll back together.
 */
export async function appendFundLedgerEvent(
  payload: Payload,
  input: FundLedgerEventInput,
  opts?: { transactionID?: number | string },
): Promise<any> {
  const staff = payload as any
  const fund = requireId(input.fund, 'fund')
  const tenant = requireId(input.tenant, 'tenant')
  if (!FundLedgerEventTypes.has(input.type)) {
    throw new Error(`Unknown fund ledger event type "${input.type}".`)
  }
  if (input.direction !== 'in' && input.direction !== 'out') {
    throw new Error(`Fund ledger direction must be "in" or "out".`)
  }
  const amount = round2(toNum(input.amount))
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Fund ledger amount must be a positive number.')
  }
  if (!input.date) throw new Error('Fund ledger event requires a date.')

  // Every event is anchored to a posted accounting artefact (journal entry)
  // unless it is an explicit memo-only donated service (document, no GL).
  const journalEntry = input.journalEntry ? extractID(input.journalEntry as any) : null

  const data: Record<string, any> = {
    fund,
    tenant,
    date: input.date instanceof Date ? input.date.toISOString() : input.date,
    dateBs: input.dateBs || undefined,
    fiscalYear: input.fiscalYear ? extractID(input.fiscalYear as any) : undefined,
    document: input.document ? extractID(input.document as any) : undefined,
    journalEntry: journalEntry ?? undefined,
    membershipTransaction: input.membershipTransaction
      ? extractID(input.membershipTransaction as any)
      : undefined,
    type: input.type,
    direction: input.direction,
    amount,
    narration: input.narration || undefined,
    source: input.source || undefined,
    postedBy: input.postedBy || undefined,
  }

  return staff.create({
    collection: 'fund-ledger-entries',
    data,
    overrideAccess: true,
    req: opts?.transactionID ? { transactionID: opts.transactionID } : {},
  })
}

/**
 * Append the reversal of an existing event. The reversal mirrors the original
 * amount with the opposite direction, so balances net to zero without ever
 * mutating the original row.
 */
export async function appendFundLedgerReversal(
  payload: Payload,
  originalEventId: number | string,
  opts?: { transactionID?: number | string; narration?: string },
): Promise<any> {
  const original = (await (payload as any).findByID({
    collection: 'fund-ledger-entries',
    id: originalEventId,
    depth: 0,
    overrideAccess: true,
  })) as any
  if (!original) throw new Error('Fund ledger event to reverse was not found.')
  if (original.type === 'reversal') {
    throw new Error('A reversal event cannot itself be reversed.')
  }
  return appendFundLedgerEvent(
    payload,
    {
      fund: extractID(original.fund) as number | string,
      tenant: extractID(original.tenant) as number | string,
      date: new Date().toISOString().slice(0, 10),
      fiscalYear: original.fiscalYear ? extractID(original.fiscalYear) : null,
      document: original.document ? extractID(original.document) : null,
      journalEntry: original.journalEntry ? extractID(original.journalEntry) : null,
      membershipTransaction: original.membershipTransaction
        ? extractID(original.membershipTransaction)
        : null,
      type: 'reversal',
      direction: original.direction === 'in' ? 'out' : 'in',
      amount: toNum(original.amount),
      narration: opts?.narration || `Reversal of fund event #${original.id}`,
      source: original.source || 'manual',
      postedBy: original.postedBy || undefined,
    },
    opts,
  )
}

/** Fetch the raw event rows for one fund (append-only, newest first by date). */
async function fetchFundEvents(
  payload: Payload,
  fundId: number | string,
  opts?: { from?: string | null; to?: string | null; fiscalYear?: number | string | null },
): Promise<any[]> {
  const where: Record<string, any> = { fund: { equals: extractID(fundId as any) } }
  if (opts?.fiscalYear) where.fiscalYear = { equals: extractID(opts.fiscalYear as any) }
  const range: Record<string, string> = {}
  if (opts?.from) range.greater_than_equal = opts.from
  if (opts?.to) range.less_than_equal = opts.to
  if (Object.keys(range).length) where.date = range

  const rows: any[] = []
  let page = 1
  const PAGE = 1000
  let got: any[]
  do {
    const res = (await (payload as any).find({
      collection: 'fund-ledger-entries',
      where,
      limit: PAGE,
      page,
      depth: 1,
      sort: 'date',
      overrideAccess: true,
    })) as any
    got = res.docs as any[]
    rows.push(...got)
    page += 1
  } while (got.length === PAGE)
  return rows
}

function tallyRows(rows: any[]): Omit<FundBalance, 'fundId'> {
  let contributed = 0
  let utilised = 0
  let released = 0
  let adjustmentsIn = 0
  let adjustmentsOut = 0
  let balance = 0

  for (const row of rows) {
    const amount = round2(toNum(row.amount))
    const signed = row.direction === 'out' ? -amount : amount
    balance = round2(balance + signed)
    switch (row.type) {
      case 'contribution':
        contributed = round2(contributed + signed)
        break
      case 'utilisation':
        utilised = round2(utilised + Math.abs(amount))
        break
      case 'release':
        released = round2(released + Math.abs(amount))
        break
      default:
        if (signed >= 0) adjustmentsIn = round2(adjustmentsIn + signed)
        else adjustmentsOut = round2(adjustmentsOut + Math.abs(signed))
        break
    }
  }

  return { contributed, utilised, released, adjustmentsIn, adjustmentsOut, balance }
}

/** Derived balance for one fund. */
export async function fundBalances(
  payload: Payload,
  fundId: number | string,
  opts?: { from?: string | null; to?: string | null; fiscalYear?: number | string | null },
): Promise<FundBalance> {
  const rows = await fetchFundEvents(payload, fundId, opts)
  return { fundId: extractID(fundId as any) as number | string, ...tallyRows(rows) }
}

/** Derived balances for many funds at once (used by list/report screens). */
export async function fundBalancesByIds(
  payload: Payload,
  fundIds: Array<number | string>,
): Promise<Map<number | string, Omit<FundBalance, 'fundId'>>> {
  const out = new Map<number | string, Omit<FundBalance, 'fundId'>>()
  for (const id of fundIds) out.set(extractID(id as any) as number | string, tallyRows([]))
  if (!fundIds.length) return out

  const rows = (await (payload as any).find({
    collection: 'fund-ledger-entries',
    where: { fund: { in: fundIds.map((id) => extractID(id as any)) } },
    limit: 10000,
    depth: 0,
    overrideAccess: true,
  })) as any
  const grouped = new Map<number | string, any[]>()
  for (const row of rows.docs as any[]) {
    const key = extractID(row.fund) as number | string
    const list = grouped.get(key) || []
    list.push(row)
    grouped.set(key, list)
  }
  for (const [key, list] of grouped) out.set(key, tallyRows(list))
  return out
}

/** Fund ledger with running balance — the report/UI view. */
export async function fundLedgerRows(
  payload: Payload,
  fundId: number | string,
  opts?: { from?: string | null; to?: string | null; fiscalYear?: number | string | null },
): Promise<FundLedgerResult> {
  const rows = await fetchFundEvents(payload, fundId, opts)
  let running = 0
  const mapped: FundLedgerRow[] = rows.map((row) => {
    const amount = round2(toNum(row.amount))
    const signed = row.direction === 'out' ? -amount : amount
    running = round2(running + signed)
    return {
      id: row.id,
      date: row.date,
      dateBs: row.dateBs || null,
      type: row.type,
      direction: row.direction,
      amount,
      signedAmount: signed,
      narration: row.narration || null,
      source: row.source || null,
      document: row.document || null,
      journalEntry: row.journalEntry || null,
      fiscalYear: row.fiscalYear || null,
      createdAt: row.createdAt,
    }
  })
  return {
    fundId: extractID(fundId as any) as number | string,
    rows: mapped,
    totals: tallyRows(rows),
    asOf: opts?.to || null,
    from: opts?.from || null,
    to: opts?.to || null,
  }
}

export interface FundReconciliation {
  fundId: number | string
  code: string
  name: string
  ledgerBalance: number
  glBalance: number
  difference: number
  accounts: Array<{ accountId: number; role: string; debit: number; credit: number; signed: number }>
}

const CREDIT_NORMAL = new Set(['liability', 'income', 'equity'])

/**
 * Compare the derived fund balance against the GL balance of the fund's mapped
 * accounts (income + liability + utilisation + release). A non-zero difference
 * means a posting touched a mapped account without recording a fund event, or
 * vice versa — the auditor's early-warning signal.
 */
export async function reconcileFund(
  payload: Payload,
  fund: any,
  opts?: { dateFrom?: string; dateTo?: string },
): Promise<FundReconciliation> {
  const fundId = extractID(fund?.id) as number | string
  const balance = await fundBalances(payload, fundId)

  const mapped: Array<{ accountId: number; role: string }> = []
  const add = (value: unknown, role: string) => {
    const id = value ? extractID(value as any) : null
    if (id !== null && id !== undefined && !mapped.some((m) => m.accountId === Number(id))) {
      mapped.push({ accountId: Number(id), role })
    }
  }
  add(fund?.incomeAccount, 'income')
  add(fund?.liabilityAccount, 'liability')
  add(fund?.utilizationAccount, 'utilisation')
  add(fund?.releaseAccount, 'release')

  const extraWhere: Record<string, unknown> = {}
  if (opts?.dateFrom || opts?.dateTo) {
    const date: Record<string, string> = {}
    if (opts.dateFrom) date.greater_than_equal = opts.dateFrom
    if (opts.dateTo) date.less_than_equal = opts.dateTo
    extraWhere.date = date
  }
  const sums = await sumPostedByAccount(payload, extraWhere, true)

  let glBalance = 0
  const accounts: FundReconciliation['accounts'] = []
  for (const m of mapped) {
    const s = sums.get(m.accountId) || { debit: 0, credit: 0 }
    let normal = ''
    try {
      const acct: any = await (payload as any).findByID({
        collection: 'gl-accounts',
        id: m.accountId,
        depth: 0,
        overrideAccess: true,
      })
      normal = String(acct?.type || acct?.accountType || '').toLowerCase()
    } catch {
      normal = ''
    }
    const creditNormal = CREDIT_NORMAL.has(normal)
    const signed = creditNormal
      ? round2(toNum(s.credit) - toNum(s.debit))
      : round2(toNum(s.debit) - toNum(s.credit))
    // Fund effect: resources coming in (income / liability) increase the fund,
    // while utilisation / release accounts consume it.
    const consumesFund = m.role === 'utilisation' || m.role === 'release'
    glBalance = round2(glBalance + (consumesFund ? -signed : signed))
    accounts.push({
      accountId: m.accountId,
      role: m.role,
      debit: round2(toNum(s.debit)),
      credit: round2(toNum(s.credit)),
      signed,
    })
  }

  return {
    fundId,
    code: fund?.code || '',
    name: fund?.name || '',
    ledgerBalance: balance.balance,
    glBalance,
    difference: round2(balance.balance - glBalance),
    accounts,
  }
}

const FundLedgerEventTypes = JOURNAL_VOUCHER_TYPES
