/**
 * AI Import for the All Transactions table.
 *
 * The company pastes a prompt into an external LLM (the billing app has no AI
 * provider of its own), gets JSON or CSV back, and pastes it here. This module
 * owns everything that does not need React:
 *
 *   1. `buildTransactionImportPrompt` — the prompt, seeded with this company's
 *      fiscal year, enabled document types, parties and chart of accounts.
 *   2. `parseTransactionImport` — JSON (`{docs:[…]}` or a bare array) or CSV →
 *      editable header rows plus per-row validation issues.
 *   3. `findTransactionDuplicates` — a voucher number, or type+date+narration+
 *      amount+party when the voucher is still unnumbered, against existing
 *      documents and within the pasted batch.
 *   4. `buildTransactionDocument` — row → Payload document body. Unlike the CSV
 *      import (draft-only, never posts), AI rows can be submitted: they may
 *      carry balanced `journalLines` for journal vouchers so the post endpoint
 *      has accounts to work with.
 *
 * The UI (AIImportTransactionsModal) only edits rows and calls these helpers.
 */

import { parseCsvText } from '../importExport'
import { transactionSignature, type TransactionExportRow } from '../transactionCsv'

export type DocTypeMeta = { value: string; label: string }
export type AccountRef = {
  id: number | string
  code: string
  name: string
  class?: string | null
}

export type TransactionPromptContext = {
  companyName?: string
  fiscalYear?: {
    label?: string | null
    startDate?: string | null
    endDate?: string | null
  } | null
  docTypes: DocTypeMeta[]
  parties?: { name: string }[]
  accounts?: AccountRef[]
}

/**
 * Types the AI wizard accepts. `contra-voucher` needs a source and target
 * account that an LLM has no reliable way to pick, and quotes are not
 * transactions; both stay manual.
 */
export const AI_IMPORT_TYPE_ALIASES: Record<string, string> = {
  contra: 'contra-voucher',
  'contra-voucher': 'contra-voucher',
  'sales-quote': 'sales-quote',
}

export const AI_IMPORT_SUPPORTED_TYPES = new Set([
  'receipt-voucher',
  'payment-voucher',
  'journal-voucher',
  'sales-invoice',
  'purchase-invoice',
  'credit-note',
  'debit-note',
  'petty-cash-voucher',
  'grn',
  'delivery-challan',
  'sales-order',
  'purchase-order',
])

export const AI_IMPORT_UNSUPPORTED_TYPES = new Set([
  'contra-voucher',
  'contra',
  'sales-quote',
])

const ORDER_TYPES = new Set(['sales-order', 'purchase-order'])

/** How `Submit` commits a row: post to the ledger, confirm an order, or neither. */
export function transactionCommitMode(docType: string): 'post' | 'confirm' | 'none' {
  if (ORDER_TYPES.has(docType)) return 'confirm'
  if (AI_IMPORT_SUPPORTED_TYPES.has(docType)) return 'post'
  return 'none'
}

/* ──────────────────── prompt ──────────────────── */

const MAX_PARTIES_IN_PROMPT = 250
const MAX_ACCOUNTS_IN_PROMPT = 300

const list = (items: string[]): string =>
  items.length === 0 ? '  (none configured)' : items.map((i) => `- ${i}`).join('\n')

export function buildTransactionImportPrompt(ctx: TransactionPromptContext): string {
  const company = ctx.companyName?.trim() || 'this company'
  const fy = ctx.fiscalYear
  const fyLabel = fy?.label?.trim() || 'the current fiscal year'
  const fyRange =
    fy?.startDate && fy?.endDate
      ? `${String(fy.startDate).slice(0, 10)} to ${String(fy.endDate).slice(0, 10)}`
      : 'the configured fiscal year'

  const types = ctx.docTypes.filter((dt) => AI_IMPORT_SUPPORTED_TYPES.has(dt.value))
  const typeLines = list(
    types.map((dt) => `${dt.value} — ${dt.label}`),
  )

  const parties = (ctx.parties ?? []).map((p) => p.name.trim()).filter(Boolean)
  const partyLines = list(
    parties.slice(0, MAX_PARTIES_IN_PROMPT).map((name) => `- ${name}`),
  )
  const partyOverflow =
    parties.length > MAX_PARTIES_IN_PROMPT
      ? `\n  (${parties.length - MAX_PARTIES_IN_PROMPT} more parties exist — if the source names one not listed, use its name exactly as the source spells it.)`
      : ''

  const accounts = (ctx.accounts ?? [])
    .filter((a) => a.code)
    .map((a) => `${a.code} — ${a.name}`)
  const accountLines = list(accounts.slice(0, MAX_ACCOUNTS_IN_PROMPT))
  const accountOverflow =
    accounts.length > MAX_ACCOUNTS_IN_PROMPT
      ? `\n  (${accounts.length - MAX_ACCOUNTS_IN_PROMPT} more accounts exist.)`
      : ''

  return `You are a bookkeeping data extractor for ${company}. Convert the transaction data below into a single JSON object that imports into the company's accounting system.

Fiscal year: ${fyLabel} (${fyRange}). Every date you output must be YYYY-MM-DD and fall inside this fiscal year.

Respond with JSON only — no markdown fences, no explanation, no text before or after the object.

Output shape:
{
  "docs": [
    {
      "date": "YYYY-MM-DD",
      "docType": "<one of the allowed values below>",
      "number": "",
      "party": "<exact party name, or empty string>",
      "narration": "<short description of the transaction>",
      "amount": 0,
      "taxRate": 0,
      "journalLines": []
    }
  ]
}

Allowed docType values (use the value exactly):
${typeLines}

Field rules:
- date: the transaction date, YYYY-MM-DD.
- amount: the transaction total **before tax**, as a positive number (no commas, no currency symbols). This is the net amount.
- taxRate: VAT/tax percentage (for example 13) when the source states or implies tax; otherwise 0.
- party: for receipt/payment/invoice/credit-note/debit-note/order rows, the exact customer, vendor or party name from the list below. Empty for journal vouchers and for petty cash.
- number: leave "" unless the source explicitly contains a voucher/bill/invoice number.
- narration: one short line (keep the source language if it is not English).
- journalLines: REQUIRED for docType "journal-voucher"; leave [] for every other type. Each line is {"accountCode": "<code from the chart below>", "debit": 0, "credit": 0, "memo": ""}; total debits must equal total credits.

Parties (customers / vendors / members) — use these names exactly when they match:
${partyLines}${partyOverflow}

Chart of accounts (for journalLines.accountCode only):
${accountLines}${accountOverflow}

Rules:
- Do NOT invent transactions. If a line of the source cannot be read confidently, skip it.
- Do NOT output draft/posted status; the user chooses.
- Keep one output row per voucher/transaction, not one per line item.
- If the source is a bank statement, use payment-voucher for money out and receipt-voucher for money in.
- Output exactly one JSON object, even if the source is empty (then "docs": []).

Transaction data to convert:
"""
(paste the bank statement, invoice list, expense receipts or table here)
"""`.trim()
}

/* ──────────────────── parsing ──────────────────── */

export type AITransactionLine = {
  accountCode: string
  debit: string
  credit: string
  memo: string
}

export type AITransactionRow = {
  key: string
  date: string
  docType: string
  number: string
  party: string
  narration: string
  amount: string
  taxRate: string
  journalLines: AITransactionLine[]
}

export type TransactionImportIssue = {
  /** 0-based index into `rows`. */
  row: number
  field: string
  message: string
  severity: 'error' | 'warning'
}

export type ParsedTransactionImport = {
  rows: AITransactionRow[]
  issues: TransactionImportIssue[]
  format: 'json' | 'csv'
}

type CanonicalField =
  | 'date'
  | 'number'
  | 'docType'
  | 'party'
  | 'narration'
  | 'amount'
  | 'taxRate'
  | 'journalLines'

const HEADER_ALIASES: Record<string, CanonicalField> = {
  date: 'date',
  'transaction date': 'date',
  'voucher date': 'date',
  'txn date': 'date',
  number: 'number',
  'voucher no': 'number',
  'voucher no.': 'number',
  'voucher number': 'number',
  'doc no': 'number',
  'doc no.': 'number',
  'document no': 'number',
  'transaction no': 'number',
  'reference no': 'number',
  'ref no': 'number',
  'bill no': 'number',
  'invoice no': 'number',
  doctype: 'docType',
  'doc type': 'docType',
  type: 'docType',
  'transaction type': 'docType',
  'voucher type': 'docType',
  party: 'party',
  'party name': 'party',
  vendor: 'party',
  customer: 'party',
  supplier: 'party',
  narration: 'narration',
  description: 'narration',
  remarks: 'narration',
  particulars: 'narration',
  memo: 'narration',
  amount: 'amount',
  total: 'amount',
  'gross total': 'amount',
  'gross amount': 'amount',
  'net amount': 'amount',
  value: 'amount',
  taxrate: 'taxRate',
  'tax rate': 'taxRate',
  'vat rate': 'taxRate',
  'tax %': 'taxRate',
  'vat %': 'taxRate',
  journalLines: 'journalLines',
  journal_lines: 'journalLines',
}

const normalizeKey = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Header lookup that ignores spaces/punctuation/case ("Voucher No." ≡ "voucherNo"). */
const HEADER_ALIAS_BY_KEY = new Map(
  Object.entries(HEADER_ALIASES).map(([header, field]) => [normalizeKey(header), field]),
)

const text = (value: unknown): string => (value == null ? '' : String(value).trim())

function numeric(value: unknown): number | null {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const raw = String(value).trim()
  // "Rs 1,234.50" / "(1,200)" / "1 234.50"
  const negative = /^\(.*\)$/.test(raw) || raw.startsWith('-')
  const cleaned = raw.replace(/[^0-9.]/g, '')
  if (!cleaned) return null
  const parsed = Number(cleaned)
  if (!Number.isFinite(parsed)) return null
  return negative ? -parsed : parsed
}

function normalizedDate(value: unknown): string {
  const raw = text(value)
  if (!raw) return ''
  const iso = raw.replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (iso) {
    const [, y, m, d] = iso
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  // "01 Apr 2026" / "Apr 1, 2026" — fall back to Date parsing only when it
  // produces a full ISO day, so a bare month or year cannot slip through.
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear()
    const m = String(parsed.getMonth() + 1).padStart(2, '0')
    const d = String(parsed.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return raw
}

function typeIndex(docTypes: DocTypeMeta[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const dt of docTypes) {
    map.set(normalizeKey(dt.value), dt.value)
    map.set(normalizeKey(dt.label), dt.value)
  }
  return map
}

function resolveDocType(raw: string, index: Map<string, string>): string | null {
  const key = normalizeKey(raw)
  if (!key) return null
  const direct = index.get(key)
  if (direct) return direct
  const aliased = AI_IMPORT_TYPE_ALIASES[key]
  if (aliased) return aliased
  return null
}

function parseJournalLines(value: unknown): AITransactionLine[] {
  if (!Array.isArray(value)) return []
  return value.map((line) => {
    const l = (line ?? {}) as Record<string, unknown>
    const pick = (...keys: string[]): unknown => {
      for (const k of keys) {
        if (l[k] !== undefined && l[k] !== null) return l[k]
      }
      return undefined
    }
    return {
      accountCode: text(pick('accountCode', 'account_code', 'code', 'account')),
      debit: text(pick('debit', 'dr')),
      credit: text(pick('credit', 'cr')),
      memo: text(pick('memo', 'narration', 'description')),
    }
  })
}

function mapObjectRow(
  input: Record<string, unknown>,
  typeMap: Map<string, string>,
): { row: AITransactionRow; issues: Omit<TransactionImportIssue, 'row'>[] } {
  const values: Partial<Record<CanonicalField, unknown>> = {}
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const field =
      HEADER_ALIASES[rawKey.trim()] ??
      HEADER_ALIASES[rawKey.trim().toLowerCase()] ??
      HEADER_ALIAS_BY_KEY.get(normalizeKey(rawKey))
    if (field) values[field] = rawValue
  }
  // Tolerate camelCase JSON without aliases.
  for (const key of ['date', 'number', 'docType', 'party', 'narration', 'amount', 'taxRate', 'journalLines']) {
    if (values[key as CanonicalField] === undefined && input[key] !== undefined) {
      values[key as CanonicalField] = input[key]
    }
  }

  const issues: Omit<TransactionImportIssue, 'row'>[] = []
  const rawType = text(values.docType)
  const docType = resolveDocType(rawType, typeMap)
  const date = normalizedDate(values.date)
  const amount = numeric(values.amount)
  const taxRate = numeric(values.taxRate)

  if (!date) {
    issues.push({ field: 'date', severity: 'error', message: 'Date is required (YYYY-MM-DD).' })
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    issues.push({
      field: 'date',
      severity: 'error',
      message: `Date "${text(values.date)}" is not a valid date. Use YYYY-MM-DD.`,
    })
  }

  if (!rawType) {
    issues.push({ field: 'docType', severity: 'error', message: 'Transaction type is required.' })
  } else if (!docType) {
    issues.push({
      field: 'docType',
      severity: 'error',
      message: `Unknown transaction type "${rawType}".`,
    })
  } else if (AI_IMPORT_UNSUPPORTED_TYPES.has(docType)) {
    issues.push({
      field: 'docType',
      severity: 'error',
      message: `"${docType}" cannot be imported with AI Import. Create it from the voucher form.`,
    })
  }

  const journalLines = docType === 'journal-voucher' ? parseJournalLines(values.journalLines) : []

  if (docType === 'journal-voucher') {
    if (journalLines.length === 0) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: 'Journal vouchers need at least two journal lines (debit and credit).',
      })
    } else {
      const lineIssues = validateJournalLines(journalLines)
      issues.push(...lineIssues)
    }
  }

  const derivedAmount =
    amount ?? (journalLines.length > 0 ? journalLines.reduce((s, l) => s + (numeric(l.debit) ?? 0), 0) : null)
  if (docType !== 'journal-voucher') {
    if (derivedAmount == null) {
      issues.push({ field: 'amount', severity: 'error', message: 'Amount is required.' })
    } else if (derivedAmount <= 0) {
      issues.push({ field: 'amount', severity: 'error', message: 'Amount must be greater than zero.' })
    }
  }

  if (docType && taxRate == null && text(values.taxRate)) {
    issues.push({
      field: 'taxRate',
      severity: 'warning',
      message: `Tax rate "${text(values.taxRate)}" is not a number; it will be treated as 0.`,
    })
  }

  return {
    row: {
      key: '',
      date,
      docType: docType ?? rawType,
      number: text(values.number),
      party: text(values.party),
      narration: text(values.narration),
      amount:
        docType === 'journal-voucher'
          ? String(round2(derivedAmount ?? 0))
          : amount == null
            ? ''
            : String(round2(amount)),
      taxRate: taxRate == null ? '0' : String(round2(taxRate)),
      journalLines,
    },
    issues,
  }
}

function validateJournalLines(
  lines: AITransactionLine[],
): Omit<TransactionImportIssue, 'row'>[] {
  const issues: Omit<TransactionImportIssue, 'row'>[] = []
  let totalDebit = 0
  let totalCredit = 0
  lines.forEach((line, index) => {
    const debit = numeric(line.debit) ?? 0
    const credit = numeric(line.credit) ?? 0
    if (!line.accountCode) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: `Journal line ${index + 1} needs an account code.`,
      })
    }
    if (debit < 0 || credit < 0) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: `Journal line ${index + 1} cannot have a negative amount.`,
      })
    }
    if (debit > 0 && credit > 0) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: `Journal line ${index + 1} has both debit and credit.`,
      })
    }
    if (!(debit > 0) && !(credit > 0)) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: `Journal line ${index + 1} needs a debit or credit amount.`,
      })
    }
    totalDebit += debit
    totalCredit += credit
  })
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    issues.push({
      field: 'journalLines',
      severity: 'error',
      message: `Journal lines are not balanced: debits ${totalDebit.toFixed(2)} vs credits ${totalCredit.toFixed(2)}.`,
    })
  }
  return issues
}

export function parseTransactionImport(
  input: string,
  options: {
    docTypes: DocTypeMeta[]
    parties?: { name: string }[]
    fiscalYear?: { startDate?: string | null; endDate?: string | null } | null
  },
): ParsedTransactionImport {
  const source = String(input ?? '').trim()
  if (!source) {
    throw new Error('Paste the AI response first — JSON or CSV.')
  }

  const typeMap = typeIndex(options.docTypes)
  const partyByName = new Map(
    (options.parties ?? [])
      .map((p) => p.name.trim().toLowerCase())
      .filter(Boolean)
      .map((name) => [name, name]),
  )

  const isJson = source.startsWith('{') || source.startsWith('[')
  let objects: Record<string, unknown>[] = []
  if (isJson) {
    let parsed: unknown
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      throw new Error(
        `That is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const container =
      Array.isArray(parsed)
        ? { docs: parsed }
        : parsed && typeof parsed === 'object'
          ? (parsed as Record<string, unknown>)
          : null
    const docs = container && (container.docs ?? container.transactions ?? container.rows)
    if (!Array.isArray(docs)) {
      throw new Error(
        'JSON must be an array of rows or an object with a "docs" array, e.g. {"docs":[{…}]}.',
      )
    }
    objects = docs as Record<string, unknown>[]
  } else {
    objects = parseCsvText(source) as Record<string, unknown>[]
  }

  if (objects.length === 0) {
    throw new Error('No transaction rows were found in the pasted data.')
  }

  const rows: AITransactionRow[] = []
  const issues: TransactionImportIssue[] = []
  objects.forEach((object, index) => {
    const mapped = mapObjectRow(object, typeMap)
    const row: AITransactionRow = {
      ...mapped.row,
      key: `ai-row-${index}-${Math.random().toString(36).slice(2, 8)}`,
    }
    rows.push(row)

    for (const issue of mapped.issues) {
      issues.push({ ...issue, row: index })
    }

    // Party that is not in this company's master list is a warning, not an
    // error: the row still imports, just without the party relationship.
    if (row.party && partyByName.size > 0 && !partyByName.has(row.party.toLowerCase())) {
      issues.push({
        row: index,
        field: 'party',
        severity: 'warning',
        message: `Party "${row.party}" is not in the party list; it will import without a party.`,
      })
    }

    if (row.date && options.fiscalYear?.startDate && options.fiscalYear?.endDate) {
      const start = String(options.fiscalYear.startDate).slice(0, 10)
      const end = String(options.fiscalYear.endDate).slice(0, 10)
      if (row.date < start || row.date > end) {
        issues.push({
          row: index,
          field: 'date',
          severity: 'warning',
          message: `Date ${row.date} is outside fiscal year ${start} → ${end}.`,
        })
      }
    }
  })

  return { rows, issues, format: isJson ? 'json' : 'csv' }
}

/* ──────────────────── duplicates ──────────────────── */

export type TransactionDuplicate = {
  kind: 'existing' | 'batch'
  message: string
}

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100

export function grossAmountOf(row: Pick<AITransactionRow, 'amount' | 'taxRate'>): number {
  const net = numeric(row.amount) ?? 0
  const rate = numeric(row.taxRate) ?? 0
  return round2(net + (net * rate) / 100)
}

function partyIdOf(
  party: unknown,
  partyIdByName?: Map<string, number | string>,
): string {
  if (party && typeof party === 'object') {
    return String((party as { id?: number | string }).id ?? '')
  }
  if (typeof party === 'number') return String(party)
  const name = text(party)
  if (!name) return ''
  const id = partyIdByName?.get(name.toLowerCase())
  return id == null ? '' : String(id)
}

function existingSignatures(existing: TransactionExportRow[]): Set<string> {
  const set = new Set<string>()
  for (const doc of existing) {
    set.add(transactionSignature(doc))
    // Also keep the header signature for numbered documents, so a pasted row
    // without a number can still be spotted against a posted voucher.
    set.add(transactionSignature({ ...doc, number: '' }))
  }
  return set
}

function rowSignature(
  row: Pick<AITransactionRow, 'number' | 'docType' | 'date' | 'narration' | 'amount' | 'taxRate' | 'party'>,
  partyIdByName?: Map<string, number | string>,
): string {
  const number = row.number.trim()
  if (number) return `no:${number.toLowerCase()}`
  return [
    'hd',
    row.docType,
    row.date,
    row.narration.trim().toLowerCase(),
    String(grossAmountOf(row)),
    partyIdOf(row.party, partyIdByName),
  ].join('|')
}

/**
 * Signatures of rows already in the batch (so the second copy of a pasted
 * voucher is flagged) plus the existing company's documents.
 */
export function findTransactionDuplicates(
  rows: AITransactionRow[],
  existing: TransactionExportRow[],
  options: { partyIdByName?: Map<string, number | string> } = {},
): Map<string, TransactionDuplicate> {
  const existingSet = existingSignatures(existing)
  const batchSeen = new Set<string>()
  const duplicates = new Map<string, TransactionDuplicate>()

  for (const row of rows) {
    const signature = rowSignature(row, options.partyIdByName)
    if (existingSet.has(signature)) {
      duplicates.set(row.key, {
        kind: 'existing',
        message: row.number.trim()
          ? `Voucher number ${row.number} already exists.`
          : 'A transaction with the same type, date, narration, amount and party already exists.',
      })
    } else if (batchSeen.has(signature)) {
      duplicates.set(row.key, {
        kind: 'batch',
        message: 'Another row in this paste has the same voucher details.',
      })
    }
    batchSeen.add(signature)
  }

  return duplicates
}

/* ──────────────────── document body ──────────────────── */

export type BuildTransactionOptions = {
  partyIdByName: Map<string, number | string>
  accountsByCode: Map<string, AccountRef>
}

function accId(account: unknown): number | string | undefined {
  if (account == null || account === '') return undefined
  if (typeof account === 'object') {
    const id = (account as { id?: number | string }).id
    return id == null ? undefined : id
  }
  return account as number | string
}

/** Row → Payload create body. Errors here block the row from being saved. */
export function buildTransactionDocument(
  row: AITransactionRow,
  options: BuildTransactionOptions,
): { body: Record<string, unknown>; issues: Omit<TransactionImportIssue, 'row'>[] } {
  const issues: Omit<TransactionImportIssue, 'row'>[] = []
  const commitMode = transactionCommitMode(row.docType)
  if (commitMode === 'none') {
    return {
      body: {},
      issues: [
        {
          field: 'docType',
          severity: 'error',
          message: `"${row.docType}" cannot be saved from AI Import.`,
        },
      ],
    }
  }

  const body: Record<string, unknown> = {
    docType: row.docType,
    date: row.date,
    status: 'draft',
  }
  if (row.number.trim()) body.number = row.number.trim()
  if (row.narration.trim()) body.narration = row.narration.trim()

  const partyName = row.party.trim()
  if (partyName) {
    const partyId = options.partyIdByName.get(partyName.toLowerCase())
    if (partyId == null) {
      issues.push({
        field: 'party',
        severity: 'warning',
        message: `Party "${partyName}" was not found, so the voucher has no party.`,
      })
    } else {
      body.party = partyId
    }
  }

  if (row.docType === 'journal-voucher') {
    if (row.journalLines.length === 0) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: 'Journal vouchers need journal lines.',
      })
      return { body, issues }
    }
    const journalLines: Record<string, unknown>[] = []
    for (const [index, line] of row.journalLines.entries()) {
      const account = options.accountsByCode.get(line.accountCode.trim())
      const accountId = accId(account)
      if (accountId == null) {
        issues.push({
          field: 'journalLines',
          severity: 'error',
          message: `Journal line ${index + 1}: account code "${line.accountCode}" was not found.`,
        })
      }
      journalLines.push({
        ...(accountId != null ? { account: accountId } : {}),
        debit: numeric(line.debit) ?? 0,
        credit: numeric(line.credit) ?? 0,
        ...(line.memo.trim() ? { memo: line.memo.trim() } : {}),
      })
    }
    const totalDebit = journalLines.reduce((s, l) => s + Number(l.debit ?? 0), 0)
    const totalCredit = journalLines.reduce((s, l) => s + Number(l.credit ?? 0), 0)
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      issues.push({
        field: 'journalLines',
        severity: 'error',
        message: `Journal entry is not balanced: debits ${round2(totalDebit)} vs credits ${round2(totalCredit)}.`,
      })
    }
    const total = round2(totalDebit)
    body.journalLines = journalLines
    body.netTotal = total
    body.taxTotal = 0
    body.grossTotal = total
    body.taxRate = 0
  } else {
    const net = numeric(row.amount) ?? 0
    const taxRate = Math.max(0, numeric(row.taxRate) ?? 0)
    const taxTotal = round2((net * taxRate) / 100)
    body.netTotal = round2(net)
    body.taxTotal = taxTotal
    body.grossTotal = round2(net + taxTotal)
    body.taxRate = round2(taxRate)
  }

  return { body, issues }
}

/** Best-effort labels for the review table's row-level error list. */
export function issuesByRow(
  issues: TransactionImportIssue[],
): Map<number, TransactionImportIssue[]> {
  const map = new Map<number, TransactionImportIssue[]>()
  for (const issue of issues) {
    const list = map.get(issue.row) ?? []
    list.push(issue)
    map.set(issue.row, list)
  }
  return map
}
