import type { ValidationError } from './importExport'

/**
 * CSV export/import for the All Transactions table.
 *
 * Export writes the rows currently on screen (search, status, type and date
 * filters applied) so a user can hand a filtered extract to an accountant.
 *
 * Import is deliberately conservative: every row lands as a **draft** document
 * with its header fields (date, type, party, narration, amount) and no lines.
 * Nothing is posted, so an import can never move the ledger — the user opens
 * each draft and completes the accounts before posting.
 *
 * The column names match the voucher entity registry (lib/excel/entities.ts)
 * so a file exported here also reads as a Vouchers sheet in the master
 * workbook, and a file exported from that sheet imports here.
 */

export const TRANSACTION_CSV_HEADERS = [
  'Date',
  'Voucher No',
  'Doc Type',
  'Party',
  'Narration',
  'Amount',
  'Status',
] as const

type CanonicalField = 'date' | 'number' | 'docType' | 'party' | 'narration' | 'amount' | 'status'

/**
 * Header → canonical field. Both our own export headers and the ones humans
 * type ("Type", "Amount", "Remarks") resolve to the same field.
 */
const HEADER_ALIASES: Record<string, CanonicalField> = {
  date: 'date',
  'transaction date': 'date',
  'voucher date': 'date',
  'मिति': 'date',
  number: 'number',
  'voucher no': 'number',
  'voucher no.': 'number',
  'voucher number': 'number',
  'transaction no': 'number',
  'transaction no.': 'number',
  'doc no': 'number',
  'doc no.': 'number',
  'क्रम संख्या': 'number',
  docType: 'docType',
  doctype: 'docType',
  'doc type': 'docType',
  type: 'docType',
  'kisim': 'docType',
  'transaction type': 'docType',
  party: 'party',
  'party name': 'party',
  'शाखा': 'party',
  narration: 'narration',
  description: 'narration',
  remarks: 'narration',
  'कैफियत': 'narration',
  amount: 'amount',
  total: 'amount',
  'gross total': 'amount',
  'रकम': 'amount',
  status: 'status',
  'स्थिति': 'status',
}

export type TransactionExportRow = {
  date?: string | Date | null
  number?: string | null
  docType?: string | null
  party?: number | string | { id?: number | string; name?: string | null } | null
  narration?: string | null
  grossTotal?: number | null
  netTotal?: number | null
  status?: string | null
}

const isoDate = (value: unknown): string => {
  const s = String(value ?? '')
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? m[0] : s.slice(0, 10)
}

const amountOf = (doc: TransactionExportRow): number => {
  const gross = Number(doc.grossTotal)
  if (Number.isFinite(gross) && gross !== 0) return gross
  const net = Number(doc.netTotal)
  return Number.isFinite(net) ? net : 0
}

/** Rows for the CSV export — one row per document, display order preserved. */
export function transactionExportRows(
  docs: TransactionExportRow[],
  partyNameOf: (party: TransactionExportRow['party']) => string = () => '',
): (string | number)[][] {
  return docs.map((d) => [
    isoDate(d.date),
    d.number ?? '',
    d.docType ?? '',
    partyNameOf(d.party),
    d.narration ?? '',
    amountOf(d),
    d.status ?? '',
  ])
}

/** Strip spaces/punctuation so "Sales  Invoice!" and "sales-invoice" match. */
const normalizeKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Identity of a transaction for duplicate detection. A voucher number is the
 * natural key; drafts have none until they are posted, so a header-only
 * document falls back to type + date + narration + amount. Re-importing the
 * same file therefore never silently doubles a company's book.
 */
export function transactionSignature(doc: TransactionExportRow): string {
  const number = String(doc.number ?? '').trim().toLowerCase()
  if (number) return `no:${number}`
  const party =
    doc.party && typeof doc.party === 'object' ? String(doc.party.id ?? '') : String(doc.party ?? '')
  return [
    'hd',
    String(doc.docType ?? '').toLowerCase(),
    isoDate(doc.date),
    String(doc.narration ?? '').trim().toLowerCase(),
    String(amountOf(doc)),
    party,
  ].join('|')
}

export type MapTransactionOptions = {
  /** Enabled document types — `value` is the stored type, `label` its display name. */
  docTypes: { value: string; label: string }[]
  /** Party display name (lowercased) → party id, used to resolve the Party column. */
  partyIdByName?: Map<string, number>
  /** Signatures of documents that already exist — matching rows are skipped. */
  existingKeys?: Set<string>
}

export type MappedTransactions = {
  docs: Record<string, unknown>[]
  errors: ValidationError[]
  /** Rows already present in the company — dropped before the preview. */
  skipped: number
}

/**
 * Map parsed CSV/JSON rows onto draft-document bodies.
 *
 * Rows missing a usable date or a known transaction type are reported as
 * errors and skipped (the preview modal drops rows that carry an error).
 * An unknown party is a warning, not an error: the row still imports, without
 * the party, rather than blocking a whole batch on one renamed vendor.
 */
export function mapTransactionRows(
  rows: Record<string, unknown>[],
  options: MapTransactionOptions,
): MappedTransactions {
  const docs: Record<string, unknown>[] = []
  const errors: ValidationError[] = []
  let skipped = 0

  const typeByKey = new Map<string, string>()
  for (const dt of options.docTypes) {
    typeByKey.set(normalizeKey(dt.value), dt.value)
    typeByKey.set(normalizeKey(dt.label), dt.value)
  }

  rows.forEach((row, index) => {
    const rowNumber = index + 2 // header is row 1
    const fields: Partial<Record<CanonicalField, string>> = {}
    for (const [rawKey, rawValue] of Object.entries(row)) {
      const field = HEADER_ALIASES[String(rawKey).trim().toLowerCase()]
      if (!field) continue
      fields[field] = String(rawValue ?? '').trim()
    }

    const rowErrors: ValidationError[] = []

    const rawDate = fields.date ?? ''
    const date = rawDate.replace(/\//g, '-')
    if (!/^\d{4}-\d{2}-\d{2}/.test(date)) {
      rowErrors.push({
        row: rowNumber,
        field: 'date',
        message: rawDate
          ? `Date "${rawDate}" is not a valid YYYY-MM-DD date.`
          : 'Date is required (YYYY-MM-DD).',
        severity: 'error',
      })
    }

    const rawType = fields.docType ?? ''
    const docType = typeByKey.get(normalizeKey(rawType))
    if (!docType) {
      rowErrors.push({
        row: rowNumber,
        field: 'docType',
        message: rawType
          ? `Unknown transaction type "${rawType}".`
          : 'Transaction type is required (e.g. sales-invoice).',
        severity: 'error',
      })
    }

    if (rowErrors.some((e) => e.severity === 'error')) {
      errors.push(...rowErrors)
      return
    }

    const body: Record<string, unknown> = {
      docType,
      date: date.slice(0, 10),
      // Imports never post: the amount is a header hint until the user adds
      // lines and posts from the voucher form.
      status: 'draft',
    }
    if (fields.number) body.number = fields.number
    if (fields.narration) body.narration = fields.narration

    const partyName = fields.party ?? ''
    if (partyName) {
      const partyId = options.partyIdByName?.get(partyName.toLowerCase())
      if (partyId != null) {
        body.party = partyId
      } else {
        errors.push({
          row: rowNumber,
          field: 'party',
          message: `Party "${partyName}" was not found — the row imports without a party.`,
          severity: 'warning',
        })
      }
    }

    const amount = Number(String(fields.amount ?? '').replace(/,/g, ''))
    if (Number.isFinite(amount) && amount !== 0) {
      const rounded = Math.round(amount * 100) / 100
      body.netTotal = rounded
      body.taxTotal = 0
      body.grossTotal = rounded
    }

    if (options.existingKeys?.has(transactionSignature(body as TransactionExportRow))) {
      skipped++
      return
    }

    docs.push(body)
  })

  return { docs, errors, skipped }
}
