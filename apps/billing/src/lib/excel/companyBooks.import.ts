/**
 * Company books import — reads a workbook produced by companyBooks.ts (or a
 * single-company master workbook) and writes it into the company each sheet
 * group belongs to.
 *
 *   parseCompanyBooks     — sheet → slug → company, `_`-derived columns
 *                           dropped, per-company FK orphan report.
 *   planCompanyImports    — matches every group to a local company (by id,
 *                           then by code), then classifies its rows: new rows
 *                           to create vs duplicates to skip.
 *   importCompanyBooks    — creates the planned rows, masters before
 *                           transactions, one company at a time, passing the
 *                           target company to executeImport so FK lookups and
 *                           the created rows stay inside that company.
 *
 * Nothing is ever posted: documents keep the status their row carried.
 */
import ExcelJS from 'exceljs'
import { ENTITY_REGISTRY, type EntityExcelConfig } from './entities'
import { readMasterManifest, type MasterManifest } from './masterWorkbook'
import { parseCompanyList } from './companyBooks'
import { fetchCompanyDocs } from './companyBooks'
import { executeImport, type ImportAction } from '../importExport'

export interface BooksCompanyRef {
  id: string
  code: string
  name: string
}

export interface CompanySheetGroup {
  /** Company id recorded in the workbook (absent for older master files). */
  fileCompanyId?: string
  fileCompanyCode?: string
  fileCompanyName?: string
  bySlug: Record<string, Record<string, unknown>[]>
}

export type OrphanRef = {
  companyCode?: string
  sheet: string
  row: number
  field: string
  value: string
  refSheet: string
}

export interface ParsedCompanyBooks {
  format: 'single' | 'group'
  manifest: MasterManifest
  groups: CompanySheetGroup[]
  orphans: OrphanRef[]
  missingSheets: string[]
}

function readCell(cell: ExcelJS.Cell): unknown {
  const val = cell.value as unknown
  if (val === null || val === undefined) return undefined
  if (val instanceof Date) return val.toISOString()
  if (typeof val === 'object') {
    const o = val as Record<string, unknown>
    if ('richText' in o && Array.isArray(o.richText)) {
      return (o.richText as { text: string }[]).map((rt) => rt.text).join('')
    }
    if ('result' in o) return o.result
    if ('formula' in o) return undefined // formula without a cached result
    if ('hyperlink' in o) return o.text
    if ('text' in o) return o.text
    return undefined
  }
  return val
}

/** Read one worksheet into canonical docs using the registry's headers. */
function readSheet(
  ws: ExcelJS.Worksheet,
  cfg: EntityExcelConfig,
): Record<string, unknown>[] {
  const headerToKey = new Map<string, string>()
  for (const c of cfg.columns) {
    headerToKey.set(c.header.trim().toLowerCase(), c.key)
    headerToKey.set(c.key.trim().toLowerCase(), c.key)
  }

  const headerCells: { col: number; key: string }[] = []
  ws.getRow(1).eachCell((cell, col) => {
    const raw = String(cell.value ?? '').trim()
    if (!raw || raw.startsWith('_')) return // derived display columns
    headerCells.push({ col, key: headerToKey.get(raw.toLowerCase()) ?? raw })
  })

  const docs: Record<string, unknown>[] = []
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const doc: Record<string, unknown> = {}
    let hasData = false
    for (const h of headerCells) {
      const val = readCell(row.getCell(h.col))
      doc[h.key] = val === undefined ? '' : val
      if (val !== undefined && val !== null && String(val).trim() !== '') hasData = true
    }
    if (hasData) docs.push(doc)
  }
  return docs
}

export async function parseCompanyBooks(file: File): Promise<ParsedCompanyBooks> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await file.arrayBuffer())
  const manifest = readMasterManifest(workbook)
  const format: ParsedCompanyBooks['format'] = manifest.format === 'group' ? 'group' : 'single'

  // The `_Manifest` key block carries the company → id map (a file can move
  // between installations, so codes are matched before ids).
  const kv = readManifestKeys(workbook)
  const companiesInFile = parseCompanyList(getKv(kv, 'Companies'))
  const namesInFile = parseCompanyList(getKv(kv, 'CompanyNames'))
  const companyNames = new Map(namesInFile.map((c) => [c.code, String(c.id ?? '')]))
  const companyIds = new Map(companiesInFile.map((c) => [c.code, c.id]))

  const groups = new Map<string, CompanySheetGroup>()
  const missingSheets: string[] = []

  for (const entry of manifest.entities) {
    const cfg = ENTITY_REGISTRY.get(entry.slug)
    const ws = workbook.getWorksheet(entry.sheet)
    if (!cfg || !ws) {
      missingSheets.push(entry.slug)
      continue
    }
    const code = entry.company || manifest.companyCode
    const key = code || manifest.tenant || 'default'
    let group = groups.get(key)
    if (!group) {
      group = {
        fileCompanyId: (code ? companyIds.get(code) : undefined) || manifest.companyId,
        fileCompanyCode: code,
        fileCompanyName:
          (code ? companyNames.get(code) : undefined) ||
          (format === 'single' ? manifest.tenant : undefined),
        bySlug: {},
      }
      groups.set(key, group)
    }
    group.bySlug[entry.slug] = readSheet(ws, cfg)
  }

  const list = [...groups.values()]
  return {
    format,
    manifest,
    groups: list,
    missingSheets: [...new Set(missingSheets)],
    orphans: list.flatMap((g) => findOrphans(g)),
  }
}

/** Key block of `_Manifest` (rows before the `Sheet` table header). */
function readManifestKeys(workbook: ExcelJS.Workbook): Map<string, string> {
  const kv = new Map<string, string>()
  const sheet = workbook.getWorksheet('_Manifest')
  sheet?.eachRow((row) => {
    const key = String(row.getCell(1).value ?? '').trim()
    if (!key || key === 'Sheet') return
    const value = row.getCell(2).value
    if (value != null) kv.set(key, String(value))
  })
  return kv
}

function getKv(kv: Map<string, string>, key: string): string | undefined {
  return kv.get(key)
}

function findOrphans(group: CompanySheetGroup): OrphanRef[] {
  const orphans: OrphanRef[] = []
  for (const cfg of ENTITY_REGISTRY) {
    const docs = group.bySlug[cfg.slug] ?? []
    for (const link of cfg.fkLinks ?? []) {
      const refCfg = ENTITY_REGISTRY.get(link.refSlug)
      if (!refCfg) continue
      const keys = new Set(
        (group.bySlug[link.refSlug] ?? [])
          .map((d) => String(d[link.refField] ?? '').toLowerCase().trim())
          .filter(Boolean),
      )
      if (keys.size === 0) continue // referenced book not in the file — reported elsewhere
      docs.forEach((doc, i) => {
        const raw = doc[link.field]
        if (raw === '' || raw === null || raw === undefined) return
        if (typeof raw === 'number') return
        const key = String(raw).toLowerCase().trim()
        if (!keys.has(key)) {
          orphans.push({
            companyCode: group.fileCompanyCode,
            sheet: cfg.sheetName,
            row: i + 2,
            field: link.field,
            value: String(raw),
            refSheet: refCfg.sheetName,
          })
        }
      })
    }
  }
  return orphans
}

/* ── Planning ──────────────────────────────────────────────────────────── */

export interface BookPlan {
  slug: string
  label: string
  rows: number
  records: { doc: Record<string, unknown>; action: ImportAction }[]
  create: number
  skip: number
}

export interface GroupPlan {
  fileCompanyId?: string
  fileCompanyCode?: string
  fileCompanyName?: string
  targetId?: string
  targetLabel: string
  matched: boolean
  note?: string
  books: BookPlan[]
  create: number
  skip: number
}

export interface CompanyBooksPlan {
  groups: GroupPlan[]
  create: number
  skip: number
  skippedGroups: number
}

/**
 * Duplicate detection for a restored workbook.
 *
 * The book's registry business keys decide what "already there" means. Vouchers
 * are matched on their number — but a draft has none, so those rows fall back
 * to their content (minus relationship columns, which the API returns as ids)
 * instead of being re-created on every import. Books without business keys
 * (journal lines) compare the whole row, which a file from this app reproduces
 * exactly.
 */
const FK_FIELDS = new WeakMap<EntityExcelConfig, Set<string>>()
function fkFields(cfg: EntityExcelConfig): Set<string> {
  let set = FK_FIELDS.get(cfg)
  if (!set) {
    set = new Set((cfg.fkLinks ?? []).map((l) => l.field))
    FK_FIELDS.set(cfg, set)
  }
  return set
}

function joinValues(doc: Record<string, unknown>, keys: string[]): string {
  return keys
    .map((k) => {
      const v = doc[k]
      if (v === null || v === undefined) return ''
      if (typeof v === 'object') {
        const o = v as { code?: unknown; name?: unknown; number?: unknown }
        return String(o.code ?? o.number ?? o.name ?? '').toLowerCase().trim()
      }
      return String(v).toLowerCase().trim()
    })
    .join('|')
}

/** Business-key signature; '' when every key value is blank. */
function keySignature(doc: Record<string, unknown>, cfg: EntityExcelConfig): string {
  if (!cfg.dedupKeys?.length) return ''
  const sig = joinValues(doc, cfg.dedupKeys.map((k) => k.key))
  return sig.replace(/\|/g, '') === '' ? '' : sig
}

/** Whole-row signature. `nonFk` drops relationship columns (ids vs names). */
function rowSignature(
  doc: Record<string, unknown>,
  cfg: EntityExcelConfig,
  nonFk = false,
): string {
  const skip = nonFk ? fkFields(cfg) : new Set<string>()
  return joinValues(
    doc,
    cfg.columns.map((c) => c.key).filter((k) => !skip.has(k)),
  )
}

function flattenExisting(
  rows: Record<string, unknown>[],
  cfg: EntityExcelConfig,
): Record<string, unknown>[] {
  return rows.flatMap((doc) => (cfg.expand ? cfg.expand(doc) : [doc]))
}

/** Split a book's rows into "create" and "already there". */
function partitionRows(
  docs: Record<string, unknown>[],
  existing: Record<string, unknown>[],
  cfg: EntityExcelConfig,
): { newRecords: Record<string, unknown>[]; skipped: Record<string, unknown>[] } {
  const flat = flattenExisting(existing, cfg)
  const hasKeys = (cfg.dedupKeys?.length ?? 0) > 0
  const seenKeys = new Set<string>()
  const seenRows = new Set<string>()
  for (const doc of flat) {
    const key = keySignature(doc, cfg)
    if (key) seenKeys.add(key)
    seenRows.add(rowSignature(doc, cfg, hasKeys))
  }

  const newRecords: Record<string, unknown>[] = []
  const skipped: Record<string, unknown>[] = []
  for (const doc of docs) {
    const key = keySignature(doc, cfg)
    const duplicate = key
      ? seenKeys.has(key)
      : seenRows.has(rowSignature(doc, cfg, hasKeys))
    if (duplicate) {
      skipped.push(doc)
      continue
    }
    // Track rows created in this run so a file cannot duplicate itself.
    if (key) seenKeys.add(key)
    seenRows.add(rowSignature(doc, cfg, hasKeys))
    newRecords.push(doc)
  }
  return { newRecords, skipped }
}

/** Drop rows that duplicate each other inside the file itself. */
function dedupeWithinFile(
  docs: Record<string, unknown>[],
  slug: string,
): { unique: Record<string, unknown>[]; duplicates: number } {
  const keys = ENTITY_REGISTRY.get(slug)?.dedupKeys ?? []
  if (keys.length === 0) return { unique: docs, duplicates: 0 }
  const seen = new Set<string>()
  const unique: Record<string, unknown>[] = []
  let duplicates = 0
  for (const doc of docs) {
    const signature = keys
      .map((k) => String(doc[k.key] ?? '').toLowerCase().trim())
      .join('|')
    if (signature.replace(/\|/g, '') === '') {
      unique.push(doc)
      continue
    }
    if (seen.has(signature)) {
      duplicates++
      continue
    }
    seen.add(signature)
    unique.push(doc)
  }
  return { unique, duplicates }
}

/**
 * Match each group to a local company and classify its rows. Reads the target
 * company's current rows so duplicates are skipped rather than doubled.
 */
export async function planCompanyImports(
  parsed: ParsedCompanyBooks,
  companies: BooksCompanyRef[],
  options: { fallbackCompanyId?: string; onProgress?: (label: string) => void } = {},
): Promise<CompanyBooksPlan> {
  const plan: CompanyBooksPlan = { groups: [], create: 0, skip: 0, skippedGroups: 0 }

  for (const group of parsed.groups) {
    const match =
      companies.find((c) => group.fileCompanyId && String(c.id) === String(group.fileCompanyId)) ||
      companies.find(
        (c) => group.fileCompanyCode && c.code.toLowerCase() === group.fileCompanyCode.toLowerCase(),
      ) ||
      (parsed.format === 'single' && options.fallbackCompanyId
        ? companies.find((c) => String(c.id) === String(options.fallbackCompanyId))
        : undefined)

    const groupPlan: GroupPlan = {
      fileCompanyId: group.fileCompanyId,
      fileCompanyCode: group.fileCompanyCode,
      fileCompanyName: group.fileCompanyName,
      targetId: match?.id,
      targetLabel: match ? `${match.name} (${match.code})` : group.fileCompanyCode || 'unknown company',
      matched: Boolean(match),
      books: [],
      create: 0,
      skip: 0,
    }
    if (!match) {
      groupPlan.note = 'No company with this id or code — skipped.'
      plan.skippedGroups++
      plan.groups.push(groupPlan)
      continue
    }

    for (const cfg of [...ENTITY_REGISTRY].sort((a, b) => a.importOrder - b.importOrder)) {
      const rows = group.bySlug[cfg.slug] ?? []
      if (rows.length === 0) continue
      options.onProgress?.(`${groupPlan.targetLabel} · ${cfg.sheetName}`)

      const { unique, duplicates } = dedupeWithinFile(rows, cfg.slug)
      let existing: Record<string, unknown>[] = []
      try {
        // Books expanded from nested rows (journal lines) need depth 1 so the
        // reference document number and account code come back hydrated —
        // otherwise every row would look new on a re-import.
        existing = await fetchCompanyDocs(cfg.slug, String(match.id), 500, cfg.expand ? 1 : 0)
      } catch {
        existing = []
      }
      const part = partitionRows(unique, existing, cfg)
      const records: { doc: Record<string, unknown>; action: ImportAction }[] = [
        ...part.newRecords.map((doc) => ({ doc, action: 'create' as ImportAction })),
        ...part.skipped.map((doc) => ({ doc, action: 'skip' as ImportAction })),
      ]
      const create = records.filter((r) => r.action === 'create').length
      const skip = rows.length - create
      groupPlan.books.push({
        slug: cfg.slug,
        label: cfg.sheetName,
        rows: rows.length,
        // `duplicates` are already counted inside `skip`.
        records,
        create,
        skip,
      })
      void duplicates
      groupPlan.create += create
      groupPlan.skip += skip
    }

    plan.create += groupPlan.create
    plan.skip += groupPlan.skip
    plan.groups.push(groupPlan)
  }

  return plan
}

/* ── Execution ─────────────────────────────────────────────────────────── */

export interface ImportBookResult {
  slug: string
  label: string
  created: number
  skipped: number
  errors: string[]
}

export interface ImportGroupResult {
  targetId: string
  targetLabel: string
  books: ImportBookResult[]
  created: number
  skipped: number
  errors: string[]
}

export interface CompanyBooksImportSummary {
  groups: ImportGroupResult[]
  created: number
  skipped: number
  errors: string[]
}

/** Create every planned row, one company at a time, masters before transactions. */
export async function importCompanyBooks(
  plan: CompanyBooksPlan,
  options: { onProgress?: (label: string) => void } = {},
): Promise<CompanyBooksImportSummary> {
  const summary: CompanyBooksImportSummary = { groups: [], created: 0, skipped: 0, errors: [] }

  for (const group of plan.groups) {
    if (!group.matched || !group.targetId) continue
    const groupResult: ImportGroupResult = {
      targetId: group.targetId,
      targetLabel: group.targetLabel,
      books: [],
      created: 0,
      skipped: 0,
      errors: [],
    }
    for (const book of group.books) {
      if (book.records.length === 0) continue
      options.onProgress?.(`${group.targetLabel} · ${book.label}`)
      const res = await executeImport(book.slug, book.records, undefined, {
        tenant: group.targetId,
      })
      groupResult.books.push({
        slug: book.slug,
        label: book.label,
        created: res.created,
        skipped: res.skipped,
        errors: res.errors,
      })
      groupResult.created += res.created
      groupResult.skipped += res.skipped
      groupResult.errors.push(...res.errors.map((e) => `${book.label}: ${e}`))
    }
    summary.groups.push(groupResult)
    summary.created += groupResult.created
    summary.skipped += groupResult.skipped
    summary.errors.push(...groupResult.errors)
  }

  return summary
}
