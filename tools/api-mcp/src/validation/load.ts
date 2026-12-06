/**
 * Raw dataset loader for the independent validation engine.
 *
 * Read-only by construction: it only issues GETs against the application's
 * existing collection endpoints and never touches the database or app internals.
 * Every record is normalised (ids to strings, tolerant numbers, ISO dates) and
 * client-side tenant-filtered, because the deployed super-admin session can see
 * rows from other companies on some collections.
 */

import type { AppClient } from '../http/client.js'
import type {
  AccountInfo,
  AccountingDataset,
  DocumentLineRecord,
  DocumentRecord,
  FixedAssetRecord,
  FiscalYearInfo,
  JournalEntryRecord,
  LedgerLine,
  LoadDatasetOptions,
  OpeningBalanceRecord,
  StockMovementRecord,
  TaxTypeRecord,
} from './contract.js'
import { refId, round2, toIsoDate, toNum } from './util.js'

type RawRecord = Record<string, unknown>

interface RawPaged {
  docs?: RawRecord[]
  hasNextPage?: boolean
  totalDocs?: number
  totalPages?: number
}

// The app accepts large page sizes (verified live: limit=1000 returns the whole
// chart in one request), which keeps the supervised load fast enough to be
// practical while the per-record tenant filtering stays server-independent.
const PAGE_LIMIT = 1000

const DEFAULT_CAPS = {
  accounts: 20_000,
  fiscalYears: 1_000,
  entries: 20_000,
  taxes: 1_000,
  documents: 5_000,
  stockMovements: 20_000,
  fixedAssets: 2_000,
  openingBalances: 5_000,
}

/** Items fetched from a collection plus whether a safety cap truncated them. */
interface Fetched {
  rows: RawRecord[]
  truncated: boolean
  failed: boolean
  error?: string
}

async function fetchCollection(
  client: AppClient,
  path: string,
  tenantId: string,
  options: { cap: number; query?: Record<string, unknown>; label: string; warnings: string[] },
): Promise<Fetched> {
  const rows: RawRecord[] = []
  let page = 1
  let truncated = false
  for (;;) {
    let data: RawPaged
    try {
      const response = await client.get<RawPaged>(path, {
        tenantId,
        query: { ...(options.query ?? {}), limit: PAGE_LIMIT, page, depth: 0 },
      })
      data = response.data ?? {}
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      options.warnings.push(`Failed to load ${options.label} (${path}): ${message}`)
      return { rows, truncated, failed: true, error: message }
    }
    const docs = Array.isArray(data.docs) ? data.docs : []
    rows.push(...docs)
    if (rows.length >= options.cap) {
      if (docs.length > 0 && (data.hasNextPage === true || (data.totalDocs ?? 0) > rows.length)) truncated = true
      break
    }
    if (data.hasNextPage !== true) break
    page += 1
    if (page > 500) {
      truncated = true
      break
    }
  }
  if (truncated) {
    options.warnings.push(
      `${options.label}: fetched the safety cap of ${options.cap} records; later rows were NOT loaded. Increase maxEntries / narrow the fiscal year for a complete validation.`,
    )
  }
  return { rows, truncated, failed: false }
}

function recordTenant(raw: RawRecord): string | null {
  return refId(raw.tenant)
}

/**
 * Drops rows that belong to another company. The deployed super-admin session
 * can see cross-tenant rows on several collections (observed live), so this is
 * a correctness requirement, not a nicety.
 */
function filterTenant(
  rows: RawRecord[],
  tenantId: string,
  label: string,
  warnings: string[],
): RawRecord[] {
  const kept: RawRecord[] = []
  let foreign = 0
  let unowned = 0
  for (const row of rows) {
    const owner = recordTenant(row)
    if (owner === null) {
      unowned += 1
      kept.push(row)
    } else if (owner === tenantId) {
      kept.push(row)
    } else {
      foreign += 1
    }
  }
  if (foreign > 0) {
    warnings.push(
      `${label}: ignored ${foreign} record(s) whose tenant relationship belongs to another company (super-admin responses are not strictly tenant-filtered).`,
    )
  }
  if (unowned > 0) {
    warnings.push(`${label}: ${unowned} record(s) had no tenant relationship and were kept.`)
  }
  return kept
}

/**
 * Fiscal years are owned by the parent company in a multi-illaka organization,
 * while the illakas post into them. The app returns that parent-owned year to a
 * child scope, so dropping every foreign-owned row here would leave a child
 * tenant with no fiscal year at all. Keep a foreign row only when this tenant's
 * own journal entries reference it; anything unrelated stays filtered out.
 */
function keepSharedFiscalYears(
  rows: RawRecord[],
  tenantId: string,
  referencedIds: Set<string>,
  warnings: string[],
): RawRecord[] {
  const inScope: RawRecord[] = []
  const shared: RawRecord[] = []
  let foreign = 0
  for (const row of rows) {
    const owner = recordTenant(row)
    const id = refId(row.id)
    if (owner === null || owner === tenantId) {
      inScope.push(row)
    } else if (id && referencedIds.has(id)) {
      shared.push(row)
    } else {
      foreign += 1
    }
  }
  const kept = filterTenant(inScope, tenantId, 'fiscal-years', warnings)
  if (shared.length > 0) {
    warnings.push(
      `fiscal-years: kept ${shared.length} shared record(s) owned by the parent company because this tenant's journal entries reference them.`,
    )
  }
  if (foreign > 0) {
    warnings.push(`fiscal-years: ignored ${foreign} record(s) belonging to unrelated companies.`)
  }
  return [...kept, ...shared]
}

function inRange(iso: string | null, from: string | null, to: string | null): boolean {
  if (!iso) return false
  const day = iso.slice(0, 10)
  if (from && day < from) return false
  if (to && day > to) return false
  return true
}

function normaliseAccount(raw: RawRecord): AccountInfo {
  const status = String(raw.status ?? '').toLowerCase()
  const active = raw.active !== false && !['inactive', 'archived', 'disabled'].includes(status)
  const postingAllowed =
    raw.postingAllowed !== undefined && raw.postingAllowed !== null
      ? Boolean(raw.postingAllowed)
      : raw.allowManualPosting !== false
  return {
    id: refId(raw.id) ?? '',
    code: String(raw.code ?? ''),
    name: String(raw.name ?? ''),
    type: String(raw.type ?? ''),
    class: raw.class == null ? null : String(raw.class),
    parentId: refId(raw.parent),
    groupId: refId(raw.group),
    normalBalance: raw.normalBalance == null ? null : String(raw.normalBalance),
    statementSection: raw.statementSection == null ? null : String(raw.statementSection),
    financialStatement: raw.financialStatement == null ? null : String(raw.financialStatement),
    postingAllowed,
    active,
  }
}

function normaliseFiscalYear(raw: RawRecord): FiscalYearInfo | null {
  const startDate = toIsoDate(raw.startDate)
  const endDate = toIsoDate(raw.endDate)
  if (!startDate || !endDate) return null
  const bsYearRaw = toNum(raw.bs_year)
  const bsYear = bsYearRaw > 0 ? bsYearRaw : null
  const label =
    String(raw.label ?? '').trim() ||
    (bsYear != null ? String(bsYear) : `${startDate.slice(0, 10)} → ${endDate.slice(0, 10)}`)
  return {
    id: refId(raw.id) ?? '',
    label,
    bsYear,
    startDate,
    endDate,
    status: String(raw.status ?? '').toLowerCase(),
  }
}

function normaliseEntry(raw: RawRecord): JournalEntryRecord | null {
  const date = toIsoDate(raw.date)
  if (!date) return null
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as RawRecord[]) : []
  let totalDebit = 0
  let totalCredit = 0
  for (const line of rawLines) {
    totalDebit += toNum(line.debit)
    totalCredit += toNum(line.credit)
  }
  return {
    id: refId(raw.id) ?? '',
    date,
    status: String(raw.status ?? 'unknown').toLowerCase(),
    entryNumber: raw.entryNumber != null ? String(raw.entryNumber) : raw.number != null ? String(raw.number) : null,
    tenantId: recordTenant(raw),
    fiscalYearId: refId(raw.fiscalYear),
    isOpenBalanceEntry: Boolean(raw.isOpenBalanceEntry),
    narration: raw.narration == null ? null : String(raw.narration),
    sourceDocument: refId(raw.referenceDoc) ?? refId(raw.sourceDocument),
    linesCount: rawLines.length,
    totalDebit: round2(totalDebit),
    totalCredit: round2(totalCredit),
  }
}

function normaliseEntryLines(raw: RawRecord, entry: JournalEntryRecord): LedgerLine[] {
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as RawRecord[]) : []
  return rawLines.map((line, index) => ({
    entryId: entry.id,
    lineIndex: index,
    date: entry.date,
    accountId: refId(line.account) ?? '',
    debit: toNum(line.debit),
    credit: toNum(line.credit),
    entryStatus: entry.status,
    entryNumber: entry.entryNumber,
    tenantId: entry.tenantId,
    fiscalYearId: entry.fiscalYearId,
    isOpenBalanceEntry: entry.isOpenBalanceEntry,
    narration: entry.narration,
    sourceDocument: entry.sourceDocument,
  }))
}

function normaliseDocument(raw: RawRecord): DocumentRecord {
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as RawRecord[]) : []
  const rawTaxLines = Array.isArray(raw.taxLines) ? (raw.taxLines as RawRecord[]) : []
  const inclusive = rawTaxLines.some((taxLine) => String(taxLine.nature ?? '').toLowerCase() === 'inclusive')
  const withholding = rawTaxLines.some((taxLine) => String(taxLine.nature ?? '').toLowerCase() === 'withholding')
  const docTaxRate = toNum(raw.taxRate)
  const lines: DocumentLineRecord[] = rawLines.map((line) => {
    const quantity = toNum(line.qty)
    const rate = toNum(line.rate)
    const amount = line.amount != null ? toNum(line.amount) : round2(quantity * rate)
    const taxRate = line.taxRate != null ? toNum(line.taxRate) : docTaxRate
    let taxAmount = line.taxAmount != null ? toNum(line.taxAmount) : 0
    if (taxAmount === 0 && taxRate > 0) {
      taxAmount = inclusive ? round2(amount - amount / (1 + taxRate / 100)) : round2((amount * taxRate) / 100)
    }
    return {
      accountId: refId(line.account),
      itemId: refId(line.item),
      description: line.description == null ? null : String(line.description),
      quantity,
      rate,
      taxTypeId: refId(line.taxType) ?? refId(line.taxCode),
      taxRate,
      taxAmount,
      amount,
      isTaxInclusive: inclusive,
    }
  })
  return {
    id: refId(raw.id) ?? '',
    docType: String(raw.docType ?? raw.type ?? 'unknown').toLowerCase(),
    date: toIsoDate(raw.date) ?? '',
    status: String(raw.status ?? '').toLowerCase(),
    tenantId: recordTenant(raw),
    partyId: refId(raw.party),
    subTotal: toNum(raw.netTotal ?? raw.subTotal ?? raw.subtotal),
    taxTotal: toNum(raw.taxTotal),
    total: toNum(raw.grossTotal ?? raw.total),
    lines,
    postedAt: toIsoDate(raw.postedAt),
    ...(withholding ? { _hasWithholding: true } : {}),
  } as DocumentRecord
}

function normaliseStockMovement(raw: RawRecord): StockMovementRecord | null {
  const date = toIsoDate(raw.date)
  if (!date) return null
  const qtyIn = toNum(raw.qtyIn)
  const qtyOut = toNum(raw.qtyOut)
  const rate = raw.rate != null ? toNum(raw.rate) : toNum(raw.unitCost)
  const value = raw.value != null ? toNum(raw.value) : round2((qtyIn - qtyOut) * rate)
  return {
    id: refId(raw.id) ?? '',
    itemId: refId(raw.item),
    date,
    tenantId: recordTenant(raw),
    qtyIn,
    qtyOut,
    rate,
    value,
    reference: refId(raw.doc) ?? refId(raw.reference),
    direction: qtyIn > 0 ? 'in' : qtyOut > 0 ? 'out' : null,
  }
}

/** Fixed-asset depreciation rows are kept internally for posted-charge checks. */
export interface FixedAssetDepreciationRow {
  date: string
  amount: number
  journalEntryId: string | null
}

export interface LoadedFixedAssetRecord extends FixedAssetRecord {
  _depreciationRows: FixedAssetDepreciationRow[]
  code: string | null
  category: string | null
}

function normaliseFixedAsset(raw: RawRecord, openingBoundary: string | null): LoadedFixedAssetRecord {
  const rowsRaw = Array.isArray(raw.depreciationRows) ? (raw.depreciationRows as RawRecord[]) : []
  const rows: FixedAssetDepreciationRow[] = rowsRaw
    .map((row) => ({
      date: toIsoDate(row.date) ?? '',
      amount: toNum(row.amount),
      journalEntryId: refId(row.journalEntry),
    }))
    .filter((row) => row.date !== '')
    .sort((a, b) => a.date.localeCompare(b.date))
  const openingAccumulated = rows
    .filter((row) => !openingBoundary || row.date.slice(0, 10) < openingBoundary)
    .reduce((total, row) => total + row.amount, 0)
  return {
    id: refId(raw.id) ?? '',
    name: String(raw.name ?? ''),
    acquisitionDate: toIsoDate(raw.acquisitionDate ?? raw.purchaseDate),
    acquisitionCost: toNum(raw.acquisitionCost ?? raw.purchaseCost),
    openingAccumulatedDepreciation: round2(openingAccumulated),
    usefulLifeYears: raw.usefulLifeYears == null ? null : toNum(raw.usefulLifeYears) || null,
    residualValue: toNum(raw.residualValue ?? raw.salvageValue),
    depreciationMethod: raw.depreciationMethod == null ? null : String(raw.depreciationMethod),
    status: raw.status == null ? null : String(raw.status),
    tenantId: recordTenant(raw),
    disposalDate: toIsoDate(raw.disposalDate),
    disposalProceeds: raw.disposalProceeds == null ? null : toNum(raw.disposalProceeds),
    _depreciationRows: rows,
    code: raw.code == null ? null : String(raw.code),
    category: raw.category == null ? null : String(raw.category),
  }
}

function normaliseOpeningBalance(raw: RawRecord): OpeningBalanceRecord {
  return {
    id: refId(raw.id) ?? '',
    accountId: refId(raw.account),
    fiscalYearId: refId(raw.fiscalYear),
    amount: toNum(raw.amount),
    status: String(raw.status ?? '').toLowerCase(),
    postedJournalEntry: refId(raw.postedJournalEntry),
    tenantId: recordTenant(raw),
  }
}

/**
 * Load the raw accounting dataset for one tenant from the live API.
 *
 * Journal entries are loaded for the whole selected fiscal year (or the whole
 * visible ledger when no fiscal year is given) so that every statement can be
 * reconstructed from transactional evidence. `from`/`to` scope the transaction
 * documents (documents, stock movements, fixed assets) and are applied again by
 * each computer; they do not truncate journal evidence that cumulative
 * statements need.
 */
export async function loadAccountingDataset(
  client: AppClient,
  options: LoadDatasetOptions,
): Promise<AccountingDataset> {
  const tenantId = String(options.tenantId)
  const warnings: string[] = []
  const maxEntries = options.maxEntries && options.maxEntries > 0 ? options.maxEntries : DEFAULT_CAPS.entries
  const from = options.from ? toIsoDate(options.from) : null
  const to = options.to ? toIsoDate(options.to) : null
  const fromDay = from ? from.slice(0, 10) : null
  const toDay = to ? to.slice(0, 10) : null

  await client.ensureSystemSession()

  const entryQuery: Record<string, unknown> = {}
  if (options.fiscalYearId != null) entryQuery['where[fiscalYear][equals]'] = String(options.fiscalYearId)

  // Sequential on purpose: the local nginx/app pair rejects several concurrent
  // collection reads from the same super-admin session ("fetch failed"), which
  // would silently degrade the dataset. Correctness beats latency here.
  const accountsRaw = await fetchCollection(client, '/gl-accounts', tenantId, { cap: DEFAULT_CAPS.accounts, label: 'gl-accounts', warnings })
  const fiscalYearsRaw = await fetchCollection(client, '/fiscal-years', tenantId, { cap: DEFAULT_CAPS.fiscalYears, label: 'fiscal-years', warnings })
  const entriesRaw = await fetchCollection(client, '/journal-entries', tenantId, { cap: maxEntries, query: entryQuery, label: 'journal-entries', warnings })
  const taxesRaw = await fetchCollection(client, '/tax-types', tenantId, { cap: DEFAULT_CAPS.taxes, label: 'tax-types', warnings })
  const documentsRaw = await fetchCollection(client, '/documents', tenantId, { cap: DEFAULT_CAPS.documents, label: 'documents', warnings })
  const stockRaw = await fetchCollection(client, '/stock-movements', tenantId, { cap: DEFAULT_CAPS.stockMovements, label: 'stock-movements', warnings })
  const fixedRaw = await fetchCollection(client, '/fixed-assets', tenantId, { cap: DEFAULT_CAPS.fixedAssets, label: 'fixed-assets', warnings })
  const openingRaw = await fetchCollection(client, '/opening-balances', tenantId, { cap: DEFAULT_CAPS.openingBalances, label: 'opening-balances', warnings })

  const accounts = filterTenant(accountsRaw.rows, tenantId, 'gl-accounts', warnings)
    .map(normaliseAccount)
    .filter((account) => account.id !== '')

  // A child tenant posts into the parent-owned fiscal year, so resolve the years
  // this tenant's own entries point at before scoping the fiscal-year rows.
  const referencedFiscalYearIds = new Set(
    entriesRaw.rows
      .map((row) => refId(row.fiscalYear) ?? refId(row.fiscalYearId))
      .filter((id): id is string => Boolean(id)),
  )

  const fiscalYears = keepSharedFiscalYears(fiscalYearsRaw.rows, tenantId, referencedFiscalYearIds, warnings)
    .map(normaliseFiscalYear)
    .filter((fy): fy is FiscalYearInfo => fy !== null)

  const selectedFiscalYear =
    options.fiscalYearId != null
      ? fiscalYears.find((fy) => fy.id === String(options.fiscalYearId)) ?? null
      : null

  const entriesAll = filterTenant(entriesRaw.rows, tenantId, 'journal-entries', warnings)
  const entries: JournalEntryRecord[] = []
  const lines: LedgerLine[] = []
  let entryDateOutsideFiscalYear = 0
  for (const raw of entriesAll) {
    const entry = normaliseEntry(raw)
    if (!entry) {
      warnings.push(`journal-entries: skipped row ${String(raw.id ?? '?')} because its date is invalid.`)
      continue
    }
    if (options.fiscalYearId != null && entry.fiscalYearId && entry.fiscalYearId !== String(options.fiscalYearId)) {
      entryDateOutsideFiscalYear += 1
      continue
    }
    if (!options.includeDraft && entry.status === 'draft') continue
    entries.push(entry)
    lines.push(...normaliseEntryLines(raw, entry))
  }
  if (entryDateOutsideFiscalYear > 0) {
    warnings.push(
      `journal-entries: ignored ${entryDateOutsideFiscalYear} entr(ies) belonging to another fiscal year than ${String(options.fiscalYearId)}.`,
    )
  }

  const openingBoundary = selectedFiscalYear
    ? selectedFiscalYear.startDate.slice(0, 10)
    : toDay ?? null

  const taxes: TaxTypeRecord[] = filterTenant(taxesRaw.rows, tenantId, 'tax-types', warnings).map((raw) => {
    const name = String(raw.name ?? raw.code ?? '')
    return {
      id: refId(raw.id) ?? '',
      name,
      rate: toNum(raw.rate),
      isVat: /vat|value added tax/i.test(`${name} ${String(raw.code ?? '')}`),
    }
  })

  const documents: DocumentRecord[] = filterTenant(documentsRaw.rows, tenantId, 'documents', warnings)
    .map(normaliseDocument)
    .filter((doc) => doc.id !== '' && (!fromDay && !toDay ? true : inRange(doc.date, fromDay, toDay)))

  const stockMovements: StockMovementRecord[] = filterTenant(stockRaw.rows, tenantId, 'stock-movements', warnings)
    .map(normaliseStockMovement)
    .filter((row): row is StockMovementRecord => row !== null)
    .filter((row) => (fromDay || toDay ? inRange(row.date, fromDay, toDay) : true))

  const fixedAssets: LoadedFixedAssetRecord[] = filterTenant(fixedRaw.rows, tenantId, 'fixed-assets', warnings)
    .map((raw) => normaliseFixedAsset(raw, openingBoundary))

  const openingBalances: OpeningBalanceRecord[] = filterTenant(openingRaw.rows, tenantId, 'opening-balances', warnings)
    .map(normaliseOpeningBalance)
    .filter((row) => row.id !== '')

  if (accounts.length === 0) {
    warnings.push('gl-accounts: no accounts were loaded for this tenant; account-based checks will be limited.')
  }
  if (entries.length === 0) {
    warnings.push('journal-entries: no journal entries were loaded for this tenant/fiscal year.')
  }
  if (documentsRaw.failed) warnings.push('documents: unavailable — VAT and document checks cannot be performed.')
  if (stockRaw.failed) warnings.push('stock-movements: unavailable — inventory checks cannot be performed.')
  if (fixedRaw.failed) warnings.push('fixed-assets: unavailable — fixed-asset checks cannot be performed.')

  return {
    tenantId,
    fiscalYears,
    accounts,
    entries,
    lines,
    taxes,
    documents,
    stockMovements,
    fixedAssets,
    openingBalances,
    fetchedAt: new Date().toISOString(),
    warnings,
  }
}
