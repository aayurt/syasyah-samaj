/**
 * Renumber posted documents to the canonical voucher-number scheme.
 *
 * Canonical scheme
 * ----------------
 *   <PREFIX>-<BS_FISCAL_YEAR_LABEL>-<SERIAL>      e.g. JV-2081-82-0001
 *
 *   • PREFIX comes from the governing `doc_sequences` row when it sets one
 *     (normalized with `normalizePrefix`), otherwise from the canonical
 *     transaction catalog (`prefixFor(docType)`).
 *   • The fiscal-year segment is the BS label of the document's fiscal year.
 *   • The serial restarts per (tenant, doc type, fiscal year), is ordered by
 *     `date ASC, id ASC`, starts at `max(1, series.start_number)` and is
 *     zero-padded to four digits (wider serials are not truncated).
 *
 * Safety rules
 * ------------
 *   • Default is `--dry-run`: the planner is pure and the DB runner only
 *     SELECTs (the session is even put in read-only mode).
 *   • `--apply` writes in one transaction and refuses unless a recent
 *     `pg_dump` exists under `backups/` (or `logs/backups/`), or the operator
 *     passes `--i-know`.
 *   • A series with `status = 'disabled'` or `incremental = false` is a manual
 *     series: its numbers are typed by the user, so those documents are left
 *     untouched (they are reported as skipped).
 *   • Rows whose number already equals the target are not updated, so the
 *     second run is a no-op (idempotent).
 *   • Any posted document with a NULL `fiscal_year_id` aborts the plan with a
 *     clear error, as does a fiscal-year row whose label cannot be resolved.
 *   • A before/after CSV is written to `logs/renumber-<timestamp>.csv` when
 *     there is something to change, so every rewrite can be reversed.
 *
 * Why no `pg` import at module load
 * ---------------------------------
 * The planner is exported for unit tests, so the module must be usable without
 * a database driver. `pg` is loaded lazily by the CLI runner only. In this pnpm
 * workspace `pg` is a transitive dependency (of `@payloadcms/db-postgres`), so
 * it is resolved through `node_modules/.pnpm/node_modules` when it has not been
 * hoisted to the root `node_modules`.
 *
 * Running it
 * ----------
 *   pnpm exec jest scripts/__tests__/renumber-documents.test.ts
 *
 *   # Preview (the default — no writes):
 *   DATABASE_URI='postgresql://postgres:postgres@localhost:5433/syasyah' \
 *     pnpm exec tsx scripts/renumber-documents.ts --dry-run
 *
 *   # Apply (needs a recent pg_dump under backups/ or logs/backups/):
 *   DATABASE_URI='postgresql://postgres:postgres@localhost:5433/syasyah' \
 *     pnpm exec tsx scripts/renumber-documents.ts --apply
 *
 *   pnpm exec tsx scripts/renumber-documents.ts --help
 *
 * Port note: the local Docker Postgres is published on host port **5433**,
 * while `.env.local` says 5432 (the deploy script remaps it and a native
 * Homebrew Postgres may squat on 5432). This script never silently remaps the
 * port — it prints the exact host/port it will use and warns when it sees a
 * localhost:5432 URI so a dry run can never accidentally read the wrong DB.
 * Pass `--database-uri` to override everything (highest precedence).
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { normalizePrefix, prefixFor } from '../src/lib/transactionCatalog'

// ────────────────────────────────────────────────────────────────────────────
// Pure planner types
// ────────────────────────────────────────────────────────────────────────────

/** A row of `documents` (only the columns the planner needs). */
export interface DocumentRow {
  id: number
  number: string | null
  docType: string
  /** ISO timestamp. Postgres returns a Date for `timestamptz`; normalize it. */
  date: string
  fiscalYearId: number | null
  tenantId: number
  status: string
}

/** A row of `doc_sequences` (number series settings). */
export interface SeriesRow {
  id: number
  key: string
  docType: string
  /** Prefix configured in Settings → Number series; blank means use the catalog. */
  prefix: string | null
  startNumber: number
  incremental: boolean
  status: string
  lastNumber: number
  fiscalYearId: number | null
  tenantId: number | null
}

/** A row of `fiscal_years`. */
export interface FiscalYearRow {
  id: number
  label: string
}

export interface DocumentUpdate {
  id: number
  docType: string
  tenantId: number
  fiscalYearId: number
  /** Series row that governed this document, or null for the catalog default. */
  seriesId: number | null
  oldNumber: string | null
  newNumber: string
  /** 1-based position within the (tenant, doc type, fiscal year) group. */
  position: number
  serial: number
  date: string
}

export interface SeriesUpdate {
  id: number
  key: string
  docType: string
  tenantId: number | null
  fiscalYearId: number | null
  oldLastNumber: number
  newLastNumber: number
}

export type SkippedGroupReason = 'series-disabled' | 'series-manual'

export interface SkippedGroup {
  tenantId: number
  docType: string
  fiscalYearId: number
  seriesId: number
  reason: SkippedGroupReason
  documentCount: number
}

export interface Collision {
  number: string
  /** `tenantId:docType:fiscalYearId` — uniqueness is per branch, not global. */
  scope: string
  documentIds: number[]
}

export interface RenumberPlanStats {
  /** Documents the planner considered (after the status filter). */
  inScopeDocuments: number
  /** (tenant, doc type, fiscal year) groups found. */
  groups: number
  /** Documents whose number must change. */
  plannedUpdates: number
  /** Documents already matching the canonical number. */
  unchangedDocuments: number
  /** Documents preserved because their series is manual/disabled. */
  skippedDocuments: number
}

export interface RenumberPlan {
  updates: DocumentUpdate[]
  seriesUpdates: SeriesUpdate[]
  skippedGroups: SkippedGroup[]
  /** Fatal problems: the CLI refuses to apply when this is non-empty. */
  errors: string[]
  /** Non-fatal findings (e.g. pre-existing duplicate numbers). */
  warnings: string[]
  /** Resulting numbers shared by more than one document: apply refuses. */
  collisions: Collision[]
  stats: RenumberPlanStats
}

export interface PlanOptions {
  /**
   * Document statuses to renumber. Posted only by default: drafts have no
   * number yet and void documents are preserved as historical records.
   */
  includeStatuses?: readonly string[]
  /** Serial zero-pad width. Four by default; longer serials are not truncated. */
  serialWidth?: number
}

/** Serial width used by the canonical scheme. */
export const SERIAL_WIDTH = 4

// ────────────────────────────────────────────────────────────────────────────
// Pure composition helpers
// ────────────────────────────────────────────────────────────────────────────

/** Render the canonical `<prefix>-<fy>-<serial>` number. */
export function composeDocumentNumber(
  prefix: string,
  fiscalYearLabel: string,
  serial: number,
  serialWidth: number = SERIAL_WIDTH,
): string {
  const safePrefix = normalizePrefix(prefix) || 'DOC'
  const width = Math.max(1, Math.trunc(serialWidth))
  const serialText = String(Math.max(1, Math.trunc(serial))).padStart(width, '0')
  return `${safePrefix}-${fiscalYearLabel}-${serialText}`
}

/**
 * Series prefix wins over the transaction catalog (same precedence the posting
 * code uses through `resolveDocumentPrefix`). The catalog fallback guarantees a
 * well-formed prefix even for an unknown document type.
 */
export function resolveSeriesPrefix(
  series: Pick<SeriesRow, 'prefix'> | null | undefined,
  docType: string,
): string {
  const fromSeries = normalizePrefix(series?.prefix ?? '')
  if (fromSeries) return fromSeries
  return normalizePrefix(prefixFor(docType)) || 'DOC'
}

/**
 * Pick the number series governing a (doc type, tenant, fiscal year) group.
 *
 * Mirrors the precedence in `loadSeriesConfig()` (`src/collections/Documents/index.ts`):
 * a branch/tenant-specific row wins over a company-wide row, and inside each a
 * row for the exact fiscal year wins over a fiscal-year-less (legacy) row.
 * Ties are broken by the lowest row id for determinism.
 */
export function pickGoverningSeries(
  seriesRows: readonly SeriesRow[],
  docType: string,
  tenantId: number,
  fiscalYearId: number,
): SeriesRow | null {
  const candidates = seriesRows.filter(
    (row) =>
      row.docType === docType &&
      (row.tenantId == null || Number(row.tenantId) === Number(tenantId)) &&
      (row.fiscalYearId == null || Number(row.fiscalYearId) === Number(fiscalYearId)),
  )
  candidates.sort((a, b) => {
    const tenantRank = (row: SeriesRow) => (row.tenantId == null ? 1 : 0)
    const fyRank = (row: SeriesRow) => (row.fiscalYearId == null ? 1 : 0)
    return tenantRank(a) - tenantRank(b) || fyRank(a) - fyRank(b) || a.id - b.id
  })
  return candidates[0] ?? null
}

/** Timestamp used for ordering; an unparsable date sorts last. */
function dateValue(row: DocumentRow): number {
  const value = Date.parse(row.date)
  return Number.isNaN(value) ? Number.POSITIVE_INFINITY : value
}

function groupKey(row: Pick<DocumentRow, 'tenantId' | 'docType' | 'fiscalYearId'>): string {
  return `${row.tenantId}\u0000${row.docType}\u0000${row.fiscalYearId}`
}

interface ResolvedGroup {
  tenantId: number
  docType: string
  fiscalYearId: number
  fiscalYearLabel: string
  series: SeriesRow | null
  docs: DocumentRow[]
}

/**
 * Build the renumber plan. Pure: takes plain objects, returns plain objects,
 * touches no database and no filesystem. This is the function the unit test
 * exercises.
 */
export function planRenumber(
  documentRows: readonly DocumentRow[],
  seriesRows: readonly SeriesRow[],
  fiscalYearRows: readonly FiscalYearRow[],
  options: PlanOptions = {},
): RenumberPlan {
  const includeStatuses = options.includeStatuses ?? ['posted']
  const serialWidth = options.serialWidth ?? SERIAL_WIDTH
  const fiscalYearLabels = new Map<number, string>()
  for (const row of fiscalYearRows) {
    const label = row.label == null ? '' : String(row.label).trim()
    if (label) fiscalYearLabels.set(Number(row.id), label)
  }

  const errors: string[] = []
  const warnings: string[] = []
  const updates: DocumentUpdate[] = []
  const skippedGroups: SkippedGroup[] = []
  const seriesLastIssued = new Map<number, { series: SeriesRow; lastSerial: number }>()

  const inScope = documentRows.filter((row) => includeStatuses.includes(row.status))
  const erroredDocumentIds = new Set<number>()

  // Group by (tenant, doc type, fiscal year). A NULL fiscal year is fatal: the
  // target number cannot be composed without a BS label.
  const groups = new Map<string, ResolvedGroup>()
  for (const row of inScope) {
    if (row.fiscalYearId == null) {
      errors.push(
        `Document #${row.id} (${row.docType}, tenant ${row.tenantId}) is ${row.status} ` +
          'but has no fiscal_year_id — set one before renumbering.',
      )
      erroredDocumentIds.add(row.id)
      continue
    }
    const fyId = Number(row.fiscalYearId)
    const label = fiscalYearLabels.get(fyId)?.trim()
    if (!label) {
      errors.push(
        `Document #${row.id} (${row.docType}) points at fiscal year ${fyId}, ` +
          'but that fiscal_years row is missing or has no BS label.',
      )
      erroredDocumentIds.add(row.id)
      continue
    }
    if (Number.isNaN(Date.parse(row.date))) {
      errors.push(`Document #${row.id} (${row.docType}) has an invalid date: ${row.date}`)
      erroredDocumentIds.add(row.id)
      continue
    }
    const key = groupKey(row)
    const existing = groups.get(key)
    if (existing) {
      existing.docs.push(row)
    } else {
      groups.set(key, {
        tenantId: Number(row.tenantId),
        docType: row.docType,
        fiscalYearId: fyId,
        fiscalYearLabel: label,
        series: pickGoverningSeries(seriesRows, row.docType, Number(row.tenantId), fyId),
        docs: [row],
      })
    }
  }

  // Stable, deterministic group order: tenant, doc type, fiscal year.
  const orderedGroups = [...groups.values()].sort(
    (a, b) =>
      a.tenantId - b.tenantId ||
      a.docType.localeCompare(b.docType) ||
      a.fiscalYearId - b.fiscalYearId,
  )

  for (const group of orderedGroups) {
    const series = group.series
    // Manual series: numbers are typed by the user, so they must be preserved.
    if (series && (series.status === 'disabled' || series.incremental === false)) {
      skippedGroups.push({
        tenantId: group.tenantId,
        docType: group.docType,
        fiscalYearId: group.fiscalYearId,
        seriesId: series.id,
        reason: series.status === 'disabled' ? 'series-disabled' : 'series-manual',
        documentCount: group.docs.length,
      })
      continue
    }

    const prefix = resolveSeriesPrefix(series, group.docType)
    const docs = [...group.docs].sort((a, b) => dateValue(a) - dateValue(b) || a.id - b.id)
    const startSerial = Math.max(1, Math.trunc(Number(series?.startNumber ?? 1) || 1))
    let serial = startSerial

    for (const [index, doc] of docs.entries()) {
      const target = composeDocumentNumber(prefix, group.fiscalYearLabel, serial, serialWidth)
      const oldNumber = typeof doc.number === 'string' ? doc.number : null
      if (oldNumber !== target) {
        updates.push({
          id: doc.id,
          docType: doc.docType,
          tenantId: group.tenantId,
          fiscalYearId: group.fiscalYearId,
          seriesId: series?.id ?? null,
          oldNumber,
          newNumber: target,
          position: index + 1,
          serial,
          date: doc.date,
        })
      }
      serial += 1
    }

    if (series) {
      const lastSerial = serial - 1
      const previous = seriesLastIssued.get(series.id)
      if (!previous || lastSerial > previous.lastSerial) {
        seriesLastIssued.set(series.id, { series, lastSerial })
      }
    }
  }

  // Raise `last_number` to the last serial issued. It is never lowered: a lower
  // value would let the next posted voucher reuse a number that already exists.
  const seriesUpdates: SeriesUpdate[] = []
  for (const { series, lastSerial } of [...seriesLastIssued.values()].sort(
    (a, b) => a.series.id - b.series.id,
  )) {
    const oldLastNumber = Number(series.lastNumber ?? 0)
    if (lastSerial > oldLastNumber) {
      seriesUpdates.push({
        id: series.id,
        key: series.key,
        docType: series.docType,
        tenantId: series.tenantId,
        fiscalYearId: series.fiscalYearId,
        oldLastNumber,
        newLastNumber: lastSerial,
      })
    }
  }

  // Duplicate detection over the *resulting* state, scoped exactly like
  // numbering itself: a document number must be unique inside one tenant
  // branch and fiscal year. The same `JV-2081-82-0001` appearing in two
  // branches is correct — each branch runs its own series — not a collision.
  // The doc type is deliberately not part of the scope: two types configured
  // with the same prefix in one branch would still produce duplicate numbers.
  const scopeOf = (row: DocumentRow) => `${row.tenantId}:${row.fiscalYearId ?? 'none'}`
  const updatedById = new Map(updates.map((update) => [update.id, update.newNumber]))
  const resulting: Array<{ id: number; number: string; scope: string }> = []
  for (const row of inScope) {
    const number = updatedById.get(row.id) ?? (row.number == null ? null : String(row.number))
    if (number != null && number.trim() !== '') {
      resulting.push({ id: row.id, number, scope: scopeOf(row) })
    }
  }
  const byNumber = new Map<string, { number: string; scope: string; ids: number[] }>()
  for (const item of resulting) {
    const key = `${item.scope}\u0000${item.number}`
    const entry = byNumber.get(key)
    if (entry) entry.ids.push(item.id)
    else byNumber.set(key, { number: item.number, scope: item.scope, ids: [item.id] })
  }
  const collisions: Collision[] = [...byNumber.values()]
    .filter((entry) => entry.ids.length > 1)
    .map((entry) => ({
      number: entry.number,
      scope: entry.scope,
      documentIds: [...entry.ids].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.number.localeCompare(b.number))

  const currentByNumber = new Map<string, { number: string; scope: string; ids: number[] }>()
  for (const row of inScope) {
    const number = row.number == null ? '' : String(row.number).trim()
    if (!number) continue
    const scope = scopeOf(row)
    const key = `${scope}\u0000${number}`
    const entry = currentByNumber.get(key)
    if (entry) entry.ids.push(row.id)
    else currentByNumber.set(key, { number, scope, ids: [row.id] })
  }
  for (const entry of [...currentByNumber.values()].sort((a, b) =>
    a.number.localeCompare(b.number),
  )) {
    if (entry.ids.length > 1) {
      warnings.push(
        `Documents ${entry.ids.map((id) => `#${id}`).join(', ')} already share the number ` +
          `${entry.number} in ${entry.scope} — the plan gives each its own serial (re-check after apply).`,
      )
    }
  }

  const skippedDocuments = skippedGroups.reduce((sum, group) => sum + group.documentCount, 0)
  return {
    updates,
    seriesUpdates,
    skippedGroups,
    errors,
    warnings,
    collisions,
    stats: {
      inScopeDocuments: inScope.length,
      groups: orderedGroups.length,
      plannedUpdates: updates.length,
      unchangedDocuments:
        inScope.length - updates.length - skippedDocuments - erroredDocumentIds.size,
      skippedDocuments,
    },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// CSV (reversal aid)
// ────────────────────────────────────────────────────────────────────────────

/** Quote a CSV cell when needed (commas, quotes, newlines). */
export function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Before/after CSV used to reverse an applied renumbering. */
export function buildReversalCsv(updates: readonly DocumentUpdate[]): string {
  const header = ['id', 'doc_type', 'tenant_id', 'fiscal_year_id', 'old_number', 'new_number']
  const lines = [header.join(',')]
  for (const update of updates) {
    lines.push(
      [
        update.id,
        update.docType,
        update.tenantId,
        update.fiscalYearId,
        csvCell(update.oldNumber),
        csvCell(update.newNumber),
      ].join(','),
    )
  }
  return `${lines.join('\n')}\n`
}

// ────────────────────────────────────────────────────────────────────────────
// CLI options
// ────────────────────────────────────────────────────────────────────────────

interface CliOptions {
  apply: boolean
  help: boolean
  iKnow: boolean
  verbose: boolean
  backupPath: string | null
  databaseUri: string | null
  csvPath: string | null
  maxBackupAgeHours: number
}

const USAGE = `Renumber posted documents to the canonical voucher scheme
<PREFIX>-<BS_FISCAL_YEAR>-<SERIAL>   (e.g. JV-2081-82-0001)

Usage:
  pnpm exec tsx scripts/renumber-documents.ts [options]

Options:
  --dry-run                 Preview the plan without writing (DEFAULT).
  --apply                   Write the plan in one transaction. Refuses unless a
                            recent pg_dump exists under backups/ (or logs/backups/)
                            or --i-know is passed.
  --i-know                  Bypass the backup freshness check (dangerous).
  --backup <path>           Use this pg_dump file as the backup proof.
  --database-uri <uri>      Database to read/write. Highest precedence; falls
                            back to RENUMBER_DATABASE_URI, then to DATABASE_URI
                            loaded from .env.local/.env (see scripts/load-env.ts).
  --csv <path>              Override the reversal CSV path
                            (default: logs/renumber-<timestamp>.csv).
  --max-backup-age-hours <n>
                            Backup must be newer than this (default: 24).
  --verbose                 Print every planned update (default caps at 80).
  -h, --help                Show this help and exit (needs no database).

Environment:
  DATABASE_URI   Loaded from .env.local then .env when not already set.
                 The local Docker Postgres is published on port 5433 while
                 .env.local says 5432; pass an explicit URI (or
                 --database-uri) for host-side runs. The script never remaps
                 the port silently — it prints the exact target it will use.

Safety:
  • Dry run is read-only (the DB session is set read-only).
  • Series with status='disabled' or incremental=false are manual: their
    numbers are preserved and reported as skipped.
  • Any posted document with a NULL fiscal_year_id aborts the plan.
  • Documents already matching the canonical number are not updated
    (idempotent: a second run is a no-op).
  • Resulting duplicate numbers abort apply.
  • A before/after CSV is written for reversal whenever documents change.

Examples:
  # Preview against the local Docker Postgres:
  DATABASE_URI='postgresql://postgres:postgres@localhost:5433/syasyah' \\
    pnpm exec tsx scripts/renumber-documents.ts --dry-run

  # Apply (with a recent backup already under backups/ or logs/backups/):
  DATABASE_URI='postgresql://postgres:postgres@localhost:5433/syasyah' \\
    pnpm exec tsx scripts/renumber-documents.ts --apply

  # Force apply without a backup (only after taking one yourself):
  DATABASE_URI='...' pnpm exec tsx scripts/renumber-documents.ts --apply --i-know
`

/** Parse CLI arguments. Throws on invalid combinations so the CLI can exit 2. */
export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    apply: false,
    help: false,
    iKnow: false,
    verbose: false,
    backupPath: null,
    databaseUri: null,
    csvPath: null,
    maxBackupAgeHours: 24,
  }
  let dryRun = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string
    const readValue = (name: string): string => {
      const value = argv[index + 1]
      if (value == null || value.startsWith('--')) {
        throw new Error(`${name} requires a value`)
      }
      index += 1
      return value
    }
    switch (arg) {
      case '--help':
      case '-h':
        options.help = true
        break
      case '--apply':
        options.apply = true
        break
      case '--dry-run':
        dryRun = true
        break
      case '--i-know':
        options.iKnow = true
        break
      case '--verbose':
        options.verbose = true
        break
      case '--backup':
        options.backupPath = readValue('--backup')
        break
      case '--database-uri':
        options.databaseUri = readValue('--database-uri')
        break
      case '--csv':
        options.csvPath = readValue('--csv')
        break
      case '--max-backup-age-hours': {
        const raw = readValue('--max-backup-age-hours')
        const parsed = Number(raw)
        if (!Number.isFinite(parsed) || parsed < 0) {
          throw new Error(`--max-backup-age-hours must be a non-negative number, got ${raw}`)
        }
        options.maxBackupAgeHours = parsed
        break
      }
      default:
        throw new Error(`Unknown argument: ${arg}`)
    }
  }
  if (options.apply && dryRun) throw new Error('--apply and --dry-run are mutually exclusive')
  return options
}

// ────────────────────────────────────────────────────────────────────────────
// Filesystem helpers (backup proof + CSV)
// ────────────────────────────────────────────────────────────────────────────

/** Repository root for a CLI invocation (scripts/ lives one level down). */
function cliRepoRoot(): string {
  const entry = process.argv[1]
  if (entry) {
    const candidate = path.resolve(path.dirname(entry), '..')
    if (existsSync(path.join(candidate, 'package.json'))) return candidate
  }
  return process.cwd()
}

const BACKUP_EXTENSIONS = /\.(dump|sql|backup|tar\.gz|tgz)$/i

/**
 * Newest backup file under the repo's backup directories. Both `backups/` (the
 * documented location) and `logs/backups/` (where this repo's pg_dumps actually
 * land) are scanned.
 */
export function findLatestBackup(repoRoot: string): { path: string; mtimeMs: number } | null {
  let latest: { path: string; mtimeMs: number } | null = null
  for (const directory of [
    path.join(repoRoot, 'backups'),
    path.join(repoRoot, 'logs', 'backups'),
  ]) {
    if (!existsSync(directory)) continue
    for (const name of readdirSync(directory)) {
      if (!BACKUP_EXTENSIONS.test(name)) continue
      const filePath = path.join(directory, name)
      try {
        const stat = statSync(filePath)
        if (!stat.isFile()) continue
        if (!latest || stat.mtimeMs > latest.mtimeMs) {
          latest = { path: filePath, mtimeMs: stat.mtimeMs }
        }
      } catch {
        // A file that vanished mid-scan is irrelevant.
      }
    }
  }
  return latest
}

function formatHours(ms: number): string {
  return `${(ms / 3_600_000).toFixed(1)}h`
}

// ────────────────────────────────────────────────────────────────────────────
// Database runner (lazy `pg`; never imported by the unit test)
// ────────────────────────────────────────────────────────────────────────────

type PgPoolLike = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>
  end: () => Promise<void>
}

/** Resolve the `pg` module, tolerating pnpm's non-hoisted layout. */
async function loadPg(): Promise<any> {
  const packageName = 'pg'
  try {
    return await import(packageName)
  } catch {
    // pnpm keeps transitive dependencies under node_modules/.pnpm/node_modules.
    const pnpmDir = path.join(cliRepoRoot(), 'node_modules', '.pnpm')
    const candidatePaths: string[] = []
    if (existsSync(pnpmDir)) {
      for (const entry of readdirSync(pnpmDir)) {
        if (/^pg@/.test(entry)) {
          candidatePaths.push(path.join(pnpmDir, entry, 'node_modules', 'pg', 'lib', 'index.js'))
        }
      }
    }
    candidatePaths.push(
      path.join(cliRepoRoot(), 'node_modules', '.pnpm', 'node_modules', 'pg', 'lib', 'index.js'),
      path.join(cliRepoRoot(), 'node_modules', 'pg', 'lib', 'index.js'),
    )
    for (const candidate of candidatePaths) {
      if (existsSync(candidate)) return import(pathToFileURL(candidate).href)
    }
    throw new Error(
      'Could not resolve the "pg" package. Install it (pnpm add -D pg) or run this ' +
        'script inside the app container, which has it as a transitive dependency.',
    )
  }
}

/** Redact the password from a connection URI before printing it. */
function redactUri(uri: string): string {
  try {
    const parsed = new URL(uri)
    if (parsed.password) parsed.password = '***'
    return parsed.toString()
  } catch {
    return uri.replace(/\/\/[^@/]*@/, '//***@')
  }
}

function connectionTarget(uri: string): { host: string; port: string; database: string } | null {
  try {
    const parsed = new URL(uri)
    return {
      host: parsed.hostname,
      port: parsed.port || '5432',
      database: parsed.pathname.replace(/^\//, ''),
    }
  } catch {
    return null
  }
}

interface DatabaseSnapshot {
  documents: DocumentRow[]
  series: SeriesRow[]
  fiscalYears: FiscalYearRow[]
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

async function openPool(uri: string): Promise<PgPoolLike> {
  const pg = await loadPg()
  const PoolClass = pg?.default?.Pool ?? pg?.Pool
  if (typeof PoolClass !== 'function') {
    throw new Error('Resolved "pg" but could not find its Pool class.')
  }
  return new PoolClass({ connectionString: uri, max: 1, application_name: 'renumber-documents' })
}

async function readSnapshot(pool: PgPoolLike): Promise<DatabaseSnapshot> {
  const documentsResult = await pool.query(
    `SELECT id,
            number,
            doc_type      AS "docType",
            date,
            fiscal_year_id AS "fiscalYearId",
            tenant_id     AS "tenantId",
            status::text  AS status
       FROM documents
      WHERE status = 'posted'
      ORDER BY id`,
  )

  // The series-configuration columns arrived in later migrations (and a dev
  // database relies on Payload's schema push to add them). Fall back to the
  // legacy defaults rather than failing the whole run on an un-migrated DB —
  // same defensive behaviour `loadSeriesConfig()` has.
  const columnsResult = await pool.query(
    `SELECT column_name AS name
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'doc_sequences'`,
  )
  const columns = new Set(columnsResult.rows.map((row: any) => String(row.name)))
  const pick = (column: string, fallback: string): string =>
    columns.has(column) ? column : fallback
  const seriesResult = await pool.query(
    `SELECT id,
            key,
            doc_type       AS "docType",
            ${pick('prefix', "''::varchar")}                 AS "prefix",
            ${pick('start_number', '1::numeric')}            AS "startNumber",
            ${pick('incremental', 'true::boolean')}          AS incremental,
            ${pick('status', "'enabled'::text")}             AS status,
            last_number    AS "lastNumber",
            ${pick('fiscal_year_id', 'NULL::integer')}       AS "fiscalYearId",
            ${pick('tenant_id', 'NULL::integer')}            AS "tenantId"
       FROM doc_sequences
      ORDER BY id`,
  )
  const fiscalYearsResult = await pool.query(`SELECT id, label FROM fiscal_years ORDER BY id`)

  return {
    documents: documentsResult.rows.map((row: any) => ({
      id: Number(row.id),
      number: row.number == null ? null : String(row.number),
      docType: String(row.docType),
      date: row.date instanceof Date ? row.date.toISOString() : String(row.date),
      fiscalYearId: row.fiscalYearId == null ? null : Number(row.fiscalYearId),
      tenantId: Number(row.tenantId),
      status: String(row.status),
    })),
    series: seriesResult.rows.map((row: any) => ({
      id: Number(row.id),
      key: String(row.key),
      docType: String(row.docType),
      prefix: row.prefix == null ? null : String(row.prefix),
      startNumber: numberOrZero(row.startNumber),
      incremental: row.incremental !== false,
      status: String(row.status),
      lastNumber: numberOrZero(row.lastNumber),
      fiscalYearId: row.fiscalYearId == null ? null : Number(row.fiscalYearId),
      tenantId: row.tenantId == null ? null : Number(row.tenantId),
    })),
    fiscalYears: fiscalYearsResult.rows.map((row: any) => ({
      id: Number(row.id),
      label: String(row.label),
    })),
  }
}

/**
 * Write the plan in one transaction. Every UPDATE is guarded by the value read
 * during planning, so a concurrent edit aborts the whole transaction instead of
 * silently overwriting it.
 */
async function applyPlan(pool: PgPoolLike, plan: RenumberPlan): Promise<void> {
  await pool.query('BEGIN')
  try {
    for (const update of plan.seriesUpdates) {
      const result = await pool.query(
        `UPDATE doc_sequences
            SET last_number = $2, updated_at = now()
          WHERE id = $1 AND last_number < $2`,
        [update.id, update.newLastNumber],
      )
      if (result.rowCount !== 1) {
        throw new Error(
          `doc_sequences id=${update.id} changed after planning ` +
            `(expected last_number < ${update.newLastNumber}) — rolled back.`,
        )
      }
    }
    for (const update of plan.updates) {
      const result = await pool.query(
        `UPDATE documents
            SET number = $2, updated_at = now()
          WHERE id = $1 AND number IS NOT DISTINCT FROM $3`,
        [update.id, update.newNumber, update.oldNumber],
      )
      if (result.rowCount !== 1) {
        throw new Error(
          `documents id=${update.id} changed after planning ` +
            `(expected number ${JSON.stringify(update.oldNumber)}) — rolled back.`,
        )
      }
    }
    await pool.query('COMMIT')
  } catch (error) {
    await pool.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}

// ────────────────────────────────────────────────────────────────────────────
// CLI
// ────────────────────────────────────────────────────────────────────────────

function timestampForFilename(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

function printPlan(plan: RenumberPlan, options: CliOptions): void {
  console.log('')
  console.log(`Documents in scope: ${plan.stats.inScopeDocuments} (posted)`)
  console.log(`Groups:             ${plan.stats.groups} (tenant × doc type × fiscal year)`)
  console.log(`Planned updates:    ${plan.stats.plannedUpdates}`)
  console.log(`Already canonical:  ${plan.stats.unchangedDocuments}`)
  console.log(`Skipped (manual):   ${plan.stats.skippedDocuments}`)
  console.log(`Series updates:     ${plan.seriesUpdates.length}`)

  for (const group of plan.skippedGroups) {
    console.log(
      `  SKIP tenant=${group.tenantId} docType=${group.docType} fy=${group.fiscalYearId} ` +
        `(${group.reason}, ${group.documentCount} document(s), series #${group.seriesId})`,
    )
  }

  const limit = options.verbose ? plan.updates.length : 80
  for (const update of plan.updates.slice(0, limit)) {
    console.log(
      `  tenant=${update.tenantId} ${update.docType} ` +
        `${JSON.stringify(update.oldNumber)} -> ${update.newNumber}`,
    )
  }
  if (plan.updates.length > limit) {
    console.log(`  … ${plan.updates.length - limit} more (re-run with --verbose to see all)`)
  }

  for (const update of plan.seriesUpdates) {
    console.log(
      `  SERIES #${update.id} (${update.key}) last_number ${update.oldLastNumber} -> ${update.newLastNumber}`,
    )
  }

  for (const warning of plan.warnings) console.log(`  WARNING: ${warning}`)
  for (const collision of plan.collisions) {
    console.log(
      `  COLLISION: ${collision.number} would be shared by ` +
        collision.documentIds.map((id) => `#${id}`).join(', ') +
        ` (tenant:fiscalYear ${collision.scope})`,
    )
  }
  for (const error of plan.errors) console.log(`  ERROR: ${error}`)
}

async function resolveDatabaseUri(
  options: CliOptions,
): Promise<{ uri: string; source: string } | null> {
  if (options.databaseUri) return { uri: options.databaseUri, source: '--database-uri' }
  if (process.env.RENUMBER_DATABASE_URI) {
    return { uri: process.env.RENUMBER_DATABASE_URI, source: 'RENUMBER_DATABASE_URI' }
  }
  const fromShell = process.env.DATABASE_URI
  if (fromShell) return { uri: fromShell, source: 'DATABASE_URI (environment)' }
  const { loadRepoEnv } = await import('./load-env')
  loadRepoEnv()
  const fromEnv = process.env.DATABASE_URI
  if (fromEnv) return { uri: fromEnv, source: 'DATABASE_URI (.env.local/.env)' }
  return null
}

function checkBackup(options: CliOptions, repoRoot: string): void {
  if (options.iKnow) {
    console.log('Backup check skipped (--i-know).')
    return
  }
  if (options.backupPath) {
    const resolved = path.resolve(options.backupPath)
    if (!existsSync(resolved)) {
      throw new Error(`--backup file does not exist: ${resolved}`)
    }
    console.log(`Backup: ${resolved} (explicit --backup)`)
    return
  }
  const latest = findLatestBackup(repoRoot)
  if (!latest) {
    throw new Error(
      'Refusing --apply: no pg_dump found under backups/ or logs/backups/. ' +
        'Take a backup first, pass --backup <file>, or override with --i-know.',
    )
  }
  const ageMs = Date.now() - latest.mtimeMs
  const maxAgeMs = options.maxBackupAgeHours * 3_600_000
  if (ageMs > maxAgeMs) {
    throw new Error(
      `Refusing --apply: newest backup ${latest.path} is ${formatHours(ageMs)} old ` +
        `(limit ${options.maxBackupAgeHours}h). Take a fresh pg_dump, pass --backup <file>, ` +
        'or override with --i-know.',
    )
  }
  console.log(`Backup: ${latest.path} (${formatHours(ageMs)} old)`)
}

async function main(argv: readonly string[]): Promise<number> {
  let options: CliOptions
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(`Argument error: ${(error as Error).message}`)
    console.error('')
    console.error(USAGE)
    return 2
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }

  const resolved = await resolveDatabaseUri(options)
  if (!resolved) {
    console.error(
      'No database URI configured. Set DATABASE_URI (e.g. ' +
        'postgresql://postgres:postgres@localhost:5433/syasyah), pass --database-uri, ' +
        'or set RENUMBER_DATABASE_URI.',
    )
    return 2
  }

  const mode = options.apply ? 'APPLY' : 'DRY RUN'
  console.log(`renumber-documents — ${mode}`)
  console.log(`Target: ${redactUri(resolved.uri)} (from ${resolved.source})`)
  const target = connectionTarget(resolved.uri)
  if (
    target &&
    (target.host === 'localhost' || target.host === '127.0.0.1') &&
    target.port === '5432'
  ) {
    console.log(
      'WARNING: the target is localhost:5432. The local Docker Postgres is published on ' +
        'port 5433 and a native Postgres may occupy 5432. If this is not the intended ' +
        'database, pass DATABASE_URI=postgresql://postgres:postgres@localhost:5433/syasyah.',
    )
  }

  if (options.apply) {
    try {
      checkBackup(options, cliRepoRoot())
    } catch (error) {
      console.error(`ERROR: ${(error as Error).message}`)
      return 2
    }
  }

  const pool = await openPool(resolved.uri)
  try {
    if (!options.apply) {
      // Belt and braces: a dry run cannot write even if a bug slips through.
      await pool.query('SET default_transaction_read_only = on')
    }
    const snapshot = await readSnapshot(pool)
    const plan = planRenumber(snapshot.documents, snapshot.series, snapshot.fiscalYears)
    printPlan(plan, options)

    if (plan.errors.length > 0) {
      console.error('')
      console.error('Aborting: the plan has fatal errors (see ERROR lines above). No changes made.')
      return 1
    }
    if (plan.collisions.length > 0) {
      console.error('')
      console.error(
        'Aborting: the resulting numbering would contain duplicate document numbers. ' +
          'Fix the series prefixes / ranges (or the manual numbers named above) and retry.',
      )
      return 1
    }

    if (plan.updates.length === 0) {
      console.log('')
      console.log(
        `No document changes: all ${plan.stats.inScopeDocuments} posted document(s) already ` +
          'match the canonical scheme.',
      )
      if (plan.seriesUpdates.length > 0 && options.apply) {
        await applyPlan(pool, plan)
        console.log(`Applied ${plan.seriesUpdates.length} doc_sequences.last_number update(s).`)
      }
      return 0
    }

    const csvPath =
      options.csvPath ?? path.join(cliRepoRoot(), 'logs', `renumber-${timestampForFilename()}.csv`)
    const absoluteCsvPath = path.resolve(csvPath)
    mkdirSync(path.dirname(absoluteCsvPath), { recursive: true })
    writeFileSync(absoluteCsvPath, buildReversalCsv(plan.updates), 'utf8')
    console.log('')
    console.log(`Reversal CSV: ${absoluteCsvPath}`)

    if (!options.apply) {
      console.log('')
      console.log('Dry run — nothing written to the database.')
      console.log('Review the plan, take a backup, then re-run with --apply.')
      return 0
    }

    await applyPlan(pool, plan)
    console.log('')
    console.log(
      `Applied: ${plan.updates.length} document number(s) and ` +
        `${plan.seriesUpdates.length} doc_sequences.last_number update(s) in one transaction.`,
    )
    return 0
  } finally {
    await pool.end().catch(() => undefined)
  }
}

/** True when executed directly (`tsx scripts/renumber-documents.ts`), not when
 * imported by the unit test. Avoids `import.meta`, which ts-jest cannot parse. */
export function isCliEntrypoint(argv: readonly string[] = process.argv): boolean {
  const entry = argv[1]
  if (!entry) return false
  return /^renumber-documents\.(?:ts|cts|mts|js|mjs|cjs)$/.test(path.basename(entry))
}

if (isCliEntrypoint()) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error('renumber-documents failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    })
}
