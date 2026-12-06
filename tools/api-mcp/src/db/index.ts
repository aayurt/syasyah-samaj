/**
 * Read-only database integrity inspector — implementation of `DbInspectorApi`.
 *
 * Safety properties:
 *  - Postgres sessions start with `BEGIN TRANSACTION READ ONLY` and a local
 *    statement_timeout (15s); every statement is a SELECT and the transaction is
 *    always rolled back in `finally`.
 *  - The schema is introspected from `information_schema` first; checks whose
 *    tables/columns cannot be resolved are skipped with a warning instead of
 *    throwing.
 *  - SQLite inspection (when configured) opens the database with `readOnly:true`
 *    via the built-in `node:sqlite` module. `better-sqlite3` is never required.
 *  - Connection strings are parsed to a redacted `host:port/db` target so
 *    credentials never appear in reports.
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { Client } from 'pg'
import { config } from '../config.js'
import type {
  DatabaseKind,
  DatabaseTarget,
  DbInspectorApi,
  InspectIntegrityOptions,
  IntegrityIssue,
  IntegrityReport,
  RecordInspection,
} from './contract.js'
import {
  CHECKS,
  checkMetadata,
  hasColumns,
  quoteIdent,
  resolveColumn,
  resolveTable,
  selectChecks,
  summarizeChecks,
  tableCandidates,
  type CheckMetadata,
  type SchemaMap,
} from './schema.js'

const STATEMENT_TIMEOUT_MS = 15_000
const PROBE_CACHE_MS = 10_000
const DEFAULT_SAMPLE_LIMIT = 5

// ── target description ────────────────────────────────────────────────

interface TargetInfo {
  kind: DatabaseKind
  target: string
  host: string | null
  port: number | null
  sqlitePath: string | null
  error: string | null
}

/** Parse the configured connection without exposing credentials. */
export function describeConfiguredTarget(): TargetInfo {
  const databaseUrl = (config.databaseUrl || '').trim()
  if (databaseUrl) {
    try {
      const url = new URL(databaseUrl)
      const host = url.hostname || 'localhost'
      const port = url.port ? Number(url.port) : 5432
      const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'postgres'
      return {
        kind: 'postgres',
        target: `${host}:${port}/${database}`,
        host,
        port,
        sqlitePath: null,
        error: null,
      }
    } catch (error) {
      return {
        kind: 'postgres',
        target: 'invalid-database-url',
        host: null,
        port: null,
        sqlitePath: null,
        error: `API_MCP_DATABASE_URL could not be parsed: ${(error as Error).message}`,
      }
    }
  }
  const sqlitePath = (config.sqlitePath || '').trim()
  if (sqlitePath) {
    return {
      kind: 'sqlite',
      target: `sqlite:${basename(sqlitePath)}`,
      host: null,
      port: null,
      sqlitePath,
      error: null,
    }
  }
  return { kind: 'none', target: '', host: null, port: null, sqlitePath: null, error: 'No database configured.' }
}

let probeCache: { target: string; at: number; reachable: boolean; error: string | null } | null = null
let lastInspectionReachable: boolean | null = null

/**
 * TCP reachability probe. `describeTarget()` is synchronous by contract, so the
 * check runs in a short-lived child process (portable, no async needed). It is
 * cached for a few seconds to keep tool calls cheap.
 */
function probeReachable(host: string, port: number, timeoutMs = 2_000): { reachable: boolean; error: string | null } {
  const now = Date.now()
  const cacheKey = `${host}:${port}`
  if (probeCache && probeCache.target === cacheKey && now - probeCache.at < PROBE_CACHE_MS) {
    return { reachable: probeCache.reachable, error: probeCache.error }
  }
  let result: { reachable: boolean; error: string | null }
  try {
    const script = [
      "const net=require('node:net')",
      `const s=net.connect({host:${JSON.stringify(host)},port:${Number(port)}})`,
      `s.setTimeout(${timeoutMs})`,
      "s.on('connect',()=>{s.destroy();process.exit(0)})",
      "s.on('timeout',()=>{process.exit(2)})",
      "s.on('error',()=>{process.exit(1)})",
    ].join(';')
    execFileSync(process.execPath, ['-e', script], { timeout: timeoutMs + 1_500, stdio: ['ignore', 'ignore', 'ignore'] })
    result = { reachable: true, error: null }
  } catch (error) {
    const status = (error as { status?: unknown }).status
    result = {
      reachable: false,
      error: status === 2 ? `Timed out connecting to ${host}:${port}` : `Could not connect to ${host}:${port}`,
    }
  }
  probeCache = { target: cacheKey, at: now, ...result }
  return result
}

function reachability(info: TargetInfo): { reachable: boolean; error: string | null } {
  if (info.error) return { reachable: false, error: info.error }
  if (info.kind === 'postgres' && info.host && info.port) {
    if (lastInspectionReachable === true) return { reachable: true, error: null }
    return probeReachable(info.host, info.port)
  }
  if (info.kind === 'sqlite' && info.sqlitePath) {
    return existsSync(info.sqlitePath)
      ? { reachable: true, error: null }
      : { reachable: false, error: `SQLite file not found: ${info.sqlitePath}` }
  }
  return { reachable: false, error: info.error ?? 'No database configured.' }
}

// ── introspection ─────────────────────────────────────────────────────

interface ResolvedSchema {
  tenants: string | null
  journalEntries: string | null
  journalLines: string | null
  documents: string | null
  accounts: string | null
  fiscalYears: string | null
  openingBalances: string | null
  stockMovements: string | null
  items: string | null
  users: string | null
  usersTenants: string | null
  auditLogs: string | null
  warnings: string[]
}

function findJournalLinesTable(schema: SchemaMap, journalEntries: string | null): string | null {
  const direct = resolveTable(schema, ['journal_entries_lines', 'journal_entries_line'])
  if (direct) return direct
  if (journalEntries) {
    const prefix = `${journalEntries}_`
    const candidates = Array.from(schema.keys()).filter(
      (name) => name.startsWith(prefix) && (name.includes('line') || name.endsWith('lines')),
    )
    if (candidates.length > 0) return candidates.sort()[0] ?? null
  }
  return null
}

export function resolveSchema(schema: SchemaMap): ResolvedSchema {
  const warnings: string[] = []
  const tenants = resolveTable(schema, ['tenants'])
  const journalEntries = resolveTable(schema, ['journal_entries', 'journals', 'journal_entry'])
  const resolved: ResolvedSchema = {
    tenants,
    journalEntries,
    journalLines: findJournalLinesTable(schema, journalEntries),
    documents: resolveTable(schema, ['documents']),
    accounts: resolveTable(schema, ['gl_accounts', 'accounts']),
    fiscalYears: resolveTable(schema, ['fiscal_years', 'fiscal_year']),
    openingBalances: resolveTable(schema, ['opening_balances']),
    stockMovements: resolveTable(schema, ['stock_movements']),
    items: resolveTable(schema, ['items']),
    users: resolveTable(schema, ['users']),
    usersTenants: resolveTable(schema, ['users_tenants', 'users_rels']),
    auditLogs: resolveTable(schema, ['audit_logs']),
    warnings,
  }
  const required: Array<[keyof ResolvedSchema, string]> = [
    ['tenants', 'tenants'],
    ['journalEntries', 'journal_entries'],
    ['journalLines', 'journal_entries_lines'],
    ['documents', 'documents'],
    ['accounts', 'gl_accounts'],
  ]
  for (const [key, label] of required) {
    if (!resolved[key]) warnings.push(`Table for ${label} was not found in information_schema; dependent checks are skipped.`)
  }
  return resolved
}

// ── generic check execution ───────────────────────────────────────────

interface RunContext {
  client: Client
  schema: ResolvedSchema
  tableSchema: SchemaMap
  sampleLimit: number
  warnings: string[]
}

function skipped(meta: CheckMetadata, reason: string, warnings: string[]): IntegrityIssue {
  warnings.push(`${meta.code} skipped: ${reason}`)
  return {
    code: meta.code,
    name: meta.name,
    passed: true,
    severity: meta.severity,
    count: 0,
    description: `${meta.description} (skipped — ${reason})`,
  }
}

/**
 * Run one check inside a SAVEPOINT so a failing query (missing column, bad SQL)
 * cannot abort the shared read-only transaction and take the remaining checks
 * down with it. Verified live: a `tenants.name` assumption made 14/15 fail.
 */
async function withSavepoint<T>(ctx: RunContext, fn: () => Promise<T>): Promise<T> {
  await ctx.client.query('SAVEPOINT mcp_check')
  try {
    const result = await fn()
    await ctx.client.query('RELEASE SAVEPOINT mcp_check')
    return result
  } catch (error) {
    try {
      await ctx.client.query('ROLLBACK TO SAVEPOINT mcp_check')
    } catch {
      /* the transaction is already unusable; the caller records a warning */
    }
    throw error
  }
}

async function runQueryCheck(
  ctx: RunContext,
  meta: CheckMetadata,
  innerSql: string,
  params: unknown[] = [],
  descriptionOverride?: string,
): Promise<IntegrityIssue> {
  const sql = innerSql.trim().replace(/;$/, '')
  try {
    const count = await withSavepoint(ctx, async () => {
      try {
        const countResult = await ctx.client.query(`SELECT COUNT(*)::int AS count FROM (${sql}) AS q`, params)
        return Number((countResult.rows[0] as { count?: unknown })?.count ?? 0)
      } catch (error) {
        // A single statement in autocommit-ish mode still aborts the enclosing
        // transaction on error; the savepoint rollback above keeps it usable.
        throw error
      }
    })
    if (count === 0) {
      return {
        code: meta.code,
        name: meta.name,
        passed: true,
        severity: meta.severity,
        count: 0,
        description: descriptionOverride ?? meta.description,
        remediation: meta.remediation,
      }
    }
    let sample: Array<Record<string, unknown>> = []
    if (ctx.sampleLimit > 0) {
      const sampleResult = await withSavepoint(ctx, () =>
        ctx.client.query(`SELECT * FROM (${sql}) AS q LIMIT ${ctx.sampleLimit}`, params),
      )
      sample = sampleResult.rows as Array<Record<string, unknown>>
    }
    return {
      code: meta.code,
      name: meta.name,
      passed: false,
      severity: meta.severity,
      count,
      description: descriptionOverride ?? meta.description,
      remediation: meta.remediation,
      sample,
    }
  } catch (error) {
    ctx.warnings.push(`${meta.code} query failed: ${(error as Error).message}`)
    return {
      code: meta.code,
      name: meta.name,
      passed: true,
      severity: meta.severity,
      count: 0,
      description: `${meta.description} (not evaluated — query failed)`,
      remediation: meta.remediation,
    }
  }
}

function tenantFilter(alias: string, table: string | null, schema: SchemaMap, tenantId: number | null): string {
  if (tenantId === null || !table) return ''
  if (!hasColumns(schema, table, ['tenant_id'])) return ''
  return ` AND ${alias}.tenant_id = ${Number(tenantId)}`
}

// ── Postgres checks ───────────────────────────────────────────────────

async function runPostgresChecks(ctx: RunContext, options: InspectIntegrityOptions): Promise<IntegrityIssue[]> {
  const s = ctx.schema
  const tableSchema = ctx.tableSchema
  const warnings = ctx.warnings
  const tenantNumeric = (() => {
    const raw = options.tenantId
    if (raw === undefined || raw === null || String(raw).trim() === '') return null
    const text = String(raw).trim()
    return /^\d+$/.test(text) ? Number(text) : null
  })()
  if (options.tenantId !== undefined && tenantNumeric === null) {
    warnings.push(`Ignoring tenantId filter "${String(options.tenantId)}": not a numeric id.`)
  }
  const scope = options.strictTenantScope === false ? null : tenantNumeric

  const { selected, unknown } = selectChecks(options.checks)
  for (const code of unknown) warnings.push(`Unknown check code "${code}" ignored.`)

  const byCode = new Map<string, CheckMetadata>(selected.map((meta) => [meta.code, meta]))
  const results: IntegrityIssue[] = []
  const q = (alias: string, table: string | null): string => tenantFilter(alias, table, tableSchema, scope)

  // 1. FK-JOURNAL-LINE-ACCOUNT
  const lineAccount = byCode.get('FK-JOURNAL-LINE-ACCOUNT')
  if (lineAccount) {
    const je = s.journalEntries
    const lines = s.journalLines
    const accounts = s.accounts
    if (!je || !lines || !accounts || !hasColumns(tableSchema, lines, ['account_id', '_parent_id'])) {
      results.push(skipped(lineAccount, 'required journal-line/account tables or columns are missing', warnings))
    } else {
      const deletedAt = resolveColumn(tableSchema, accounts, ['deleted_at'])
      const invalid = deletedAt
        ? `(a.id IS NULL OR a.${quoteIdent(deletedAt)} IS NOT NULL)`
        : 'a.id IS NULL'
      results.push(
        await runQueryCheck(
          ctx,
          lineAccount,
          `SELECT l.id AS line_id, l._parent_id AS journal_entry_id, l.account_id, j.tenant_id
             FROM ${quoteIdent(lines)} l
             JOIN ${quoteIdent(je)} j ON j.id = l._parent_id
             LEFT JOIN ${quoteIdent(accounts)} a ON a.id = l.account_id
            WHERE l.account_id IS NOT NULL AND ${invalid}${q('j', je)}`,
        ),
      )
    }
  }

  // 2. FK-JOURNAL-TENANT (always global — scoping would hide dangling tenants)
  const jeTenant = byCode.get('FK-JOURNAL-TENANT')
  if (jeTenant) {
    const je = s.journalEntries
    const tenants = s.tenants
    if (!je || !tenants || !hasColumns(tableSchema, je, ['tenant_id'])) {
      results.push(skipped(jeTenant, 'journal_entries/tenants missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          jeTenant,
          `SELECT j.id AS journal_entry_id, j.tenant_id, j.status
             FROM ${quoteIdent(je)} j
             LEFT JOIN ${quoteIdent(tenants)} t ON t.id = j.tenant_id
            WHERE j.tenant_id IS NULL OR t.id IS NULL`,
        ),
      )
    }
  }

  // 3. FK-JOURNAL-FY
  const jeFy = byCode.get('FK-JOURNAL-FY')
  if (jeFy) {
    const je = s.journalEntries
    const fy = s.fiscalYears
    const hasDateColumns =
      je &&
      fy &&
      hasColumns(tableSchema, je, ['fiscal_year_id', 'date', 'status']) &&
      hasColumns(tableSchema, fy, ['start_date', 'end_date'])
    if (!je || !fy || !hasDateColumns) {
      results.push(skipped(jeFy, 'fiscal-year/date columns missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          jeFy,
          `SELECT j.id AS journal_entry_id, j.tenant_id, j.fiscal_year_id, j.date,
                  f.start_date, f.end_date
             FROM ${quoteIdent(je)} j
             LEFT JOIN ${quoteIdent(fy)} f ON f.id = j.fiscal_year_id
            WHERE j.status <> 'draft'
              AND (
                j.fiscal_year_id IS NULL OR f.id IS NULL
                OR j.date::date < f.start_date::date
                OR j.date::date > f.end_date::date
              )${q('j', je)}`,
        ),
      )
    }
  }

  // 4. JE-UNBALANCED
  const unbalanced = byCode.get('JE-UNBALANCED')
  if (unbalanced) {
    const je = s.journalEntries
    const lines = s.journalLines
    if (!je || !lines || !hasColumns(tableSchema, lines, ['_parent_id', 'debit', 'credit']) || !hasColumns(tableSchema, je, ['status'])) {
      results.push(skipped(unbalanced, 'journal entry/line columns missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          unbalanced,
          `SELECT j.id AS journal_entry_id, j.tenant_id,
                  COALESCE(SUM(l.debit), 0) AS total_debit,
                  COALESCE(SUM(l.credit), 0) AS total_credit,
                  ROUND(COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0), 2) AS difference
             FROM ${quoteIdent(je)} j
             JOIN ${quoteIdent(lines)} l ON l._parent_id = j.id
            WHERE j.status = 'posted'${q('j', je)}
            GROUP BY j.id, j.tenant_id
           HAVING ABS(COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0)) > 0.01`,
        ),
      )
    }
  }

  // 5. JE-DUPLICATE-POSTING
  const dupPosting = byCode.get('JE-DUPLICATE-POSTING')
  if (dupPosting) {
    const je = s.journalEntries
    if (!je || !hasColumns(tableSchema, je, ['reference_doc_id', 'status'])) {
      results.push(skipped(dupPosting, 'journal_entries.reference_doc_id/status missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          dupPosting,
          `SELECT j.reference_doc_id, j.tenant_id,
                  COUNT(*) AS posted_entries,
                  STRING_AGG(j.id::text, ',' ORDER BY j.id) AS journal_entry_ids
             FROM ${quoteIdent(je)} j
            WHERE j.status = 'posted' AND j.reference_doc_id IS NOT NULL${q('j', je)}
            GROUP BY j.reference_doc_id, j.tenant_id
           HAVING COUNT(*) > 1`,
        ),
      )
    }
  }

  // 6. JE-VOID-REVERSAL (matched in JS because it needs line-level netting)
  const voidReversal = byCode.get('JE-VOID-REVERSAL')
  if (voidReversal) {
    results.push(await runVoidReversalCheck(ctx, voidReversal, tenantNumeric))
  }

  // 7. JE-DRAFT-LEAK
  const draftLeak = byCode.get('JE-DRAFT-LEAK')
  if (draftLeak) {
    const je = s.journalEntries
    if (!je || !hasColumns(tableSchema, je, ['status', 'posted_at'])) {
      results.push(skipped(draftLeak, 'journal_entries.status/posted_at missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          draftLeak,
          `SELECT j.id AS journal_entry_id, j.tenant_id, j.status, j.posted_at
             FROM ${quoteIdent(je)} j
            WHERE ((j.status = 'draft' AND j.posted_at IS NOT NULL)
                OR (j.status = 'posted' AND j.posted_at IS NULL))${q('j', je)}`,
        ),
      )
    }
  }

  // 8. DOC-POSTED-NO-JE
  const docNoJe = byCode.get('DOC-POSTED-NO-JE')
  if (docNoJe) {
    const docs = s.documents
    const je = s.journalEntries
    if (!docs || !je || !hasColumns(tableSchema, docs, ['journal_entry_id', 'status'])) {
      results.push(skipped(docNoJe, 'documents.journal_entry_id/status missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          docNoJe,
          `SELECT d.id AS document_id, d.tenant_id, d.doc_type, d.number, d.status
             FROM ${quoteIdent(docs)} d
             LEFT JOIN ${quoteIdent(je)} j ON j.id = d.journal_entry_id
            WHERE d.status = 'posted' AND (d.journal_entry_id IS NULL OR j.id IS NULL)${q('d', docs)}`,
        ),
      )
    }
  }

  // 9. DOC-TENANT-MISMATCH
  const docTenant = byCode.get('DOC-TENANT-MISMATCH')
  if (docTenant) {
    const docs = s.documents
    const je = s.journalEntries
    if (!docs || !je || !hasColumns(tableSchema, docs, ['journal_entry_id', 'tenant_id']) || !hasColumns(tableSchema, je, ['tenant_id'])) {
      results.push(skipped(docTenant, 'documents/journal tenant columns missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          docTenant,
          `SELECT d.id AS document_id, d.tenant_id AS document_tenant_id,
                  j.id AS journal_entry_id, j.tenant_id AS journal_tenant_id
             FROM ${quoteIdent(docs)} d
             JOIN ${quoteIdent(je)} j ON j.id = d.journal_entry_id
            WHERE d.tenant_id IS DISTINCT FROM j.tenant_id${q('d', docs)}`,
        ),
      )
    }
  }

  // 10. DOC-DUPLICATE-VOUCHER
  const dupVoucher = byCode.get('DOC-DUPLICATE-VOUCHER')
  if (dupVoucher) {
    const docs = s.documents
    if (!docs || !hasColumns(tableSchema, docs, ['tenant_id', 'doc_type', 'number'])) {
      results.push(skipped(dupVoucher, 'documents number/type/tenant columns missing', warnings))
    } else {
      const statusFilter = hasColumns(tableSchema, docs, ['status']) ? ` AND d.status <> 'void'` : ''
      results.push(
        await runQueryCheck(
          ctx,
          dupVoucher,
          `SELECT d.tenant_id, d.doc_type, d.number,
                  COUNT(*) AS copies,
                  STRING_AGG(d.id::text, ',' ORDER BY d.id) AS document_ids
             FROM ${quoteIdent(docs)} d
            WHERE d.number IS NOT NULL AND d.number <> ''${statusFilter}${q('d', docs)}
            GROUP BY d.tenant_id, d.doc_type, d.number
           HAVING COUNT(*) > 1`,
        ),
      )
    }
  }

  // 11. OB-POSTED-NO-JE
  const obNoJe = byCode.get('OB-POSTED-NO-JE')
  if (obNoJe) {
    const ob = s.openingBalances
    const je = s.journalEntries
    if (!ob || !je || !hasColumns(tableSchema, ob, ['status', 'posted_journal_entry_id'])) {
      results.push(skipped(obNoJe, 'opening_balances posting columns missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          obNoJe,
          `SELECT ob.id AS opening_balance_id, ob.tenant_id, ob.account_id, ob.status,
                  ob.posted_journal_entry_id
             FROM ${quoteIdent(ob)} ob
             LEFT JOIN ${quoteIdent(je)} j ON j.id = ob.posted_journal_entry_id
            WHERE ob.status = 'posted'
              AND (ob.posted_journal_entry_id IS NULL OR j.id IS NULL)${q('ob', ob)}`,
        ),
      )
    }
  }

  // 12. STOCK-ORPHAN-ITEM
  const stockOrphan = byCode.get('STOCK-ORPHAN-ITEM')
  if (stockOrphan) {
    const sm = s.stockMovements
    const items = s.items
    if (!sm || !items || !hasColumns(tableSchema, sm, ['item_id'])) {
      results.push(skipped(stockOrphan, 'stock_movements.item_id missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          stockOrphan,
          `SELECT sm.id AS stock_movement_id, sm.tenant_id, sm.item_id
             FROM ${quoteIdent(sm)} sm
             LEFT JOIN ${quoteIdent(items)} i ON i.id = sm.item_id
            WHERE sm.item_id IS NULL OR i.id IS NULL${q('sm', sm)}`,
        ),
      )
    }
  }

  // 13. USER-ORPHAN-TENANT (global)
  const userOrphan = byCode.get('USER-ORPHAN-TENANT')
  if (userOrphan) {
    const ut = s.usersTenants
    const tenants = s.tenants
    if (!ut || !tenants || !hasColumns(tableSchema, ut, ['tenant_id'])) {
      results.push(skipped(userOrphan, 'users_tenants.tenant_id missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          userOrphan,
          `SELECT ut.id AS membership_id, ut._parent_id AS user_id, ut.tenant_id
             FROM ${quoteIdent(ut)} ut
             LEFT JOIN ${quoteIdent(tenants)} t ON t.id = ut.tenant_id
            WHERE ut.tenant_id IS NULL OR t.id IS NULL`,
        ),
      )
    }
  }

  // 14. TENANT-CHILD-ORPHAN (global)
  const childOrphan = byCode.get('TENANT-CHILD-ORPHAN')
  if (childOrphan) {
    const tenants = s.tenants
    if (!tenants || !hasColumns(tableSchema, tenants, ['parent_id'])) {
      results.push(skipped(childOrphan, 'tenants.parent_id missing', warnings))
    } else {
      // This app's tenants table has no `name` column (only code/slug), so the
      // sample projection is chosen from the introspected columns.
      const labelColumn = hasColumns(tableSchema, tenants, ['code']) ? 't.code' : 't.id'
      results.push(
        await runQueryCheck(
          ctx,
          childOrphan,
          `SELECT t.id AS tenant_id, ${labelColumn} AS tenant_code, t.parent_id
             FROM ${quoteIdent(tenants)} t
             LEFT JOIN ${quoteIdent(tenants)} p ON p.id = t.parent_id
            WHERE t.parent_id IS NOT NULL AND p.id IS NULL`,
        ),
      )
    }
  }

  // 15. AUDIT-MISSING
  const auditMissing = byCode.get('AUDIT-MISSING')
  if (auditMissing) {
    const docs = s.documents
    const audit = s.auditLogs
    if (!docs || !audit || !hasColumns(tableSchema, docs, ['status']) || !hasColumns(tableSchema, audit, ['entity_type', 'entity_id'])) {
      results.push(skipped(auditMissing, 'audit_logs or documents columns missing', warnings))
    } else {
      results.push(
        await runQueryCheck(
          ctx,
          auditMissing,
          `SELECT d.id AS document_id, d.tenant_id, d.doc_type, d.number, d.status
             FROM ${quoteIdent(docs)} d
            WHERE d.status = 'posted'${q('d', docs)}
              AND NOT EXISTS (
                SELECT 1 FROM ${quoteIdent(audit)} al
                 WHERE al.entity_id = d.id::text
                   AND (al.entity_type IN ('documents', 'document') OR al.entity_type IS NULL)
              )`,
        ),
      )
    }
  }

  // Preserve catalogue order (not option order) for stable reports.
  const order = new Map(CHECKS.map((meta, index) => [meta.code, index]))
  results.sort((a, b) => (order.get(a.code) ?? 99) - (order.get(b.code) ?? 99))
  return results
}

/** Voided entries must have a posted reversal that nets their lines to zero. */
async function runVoidReversalCheck(
  ctx: RunContext,
  meta: CheckMetadata,
  tenantId: number | null,
): Promise<IntegrityIssue> {
  const je = ctx.schema.journalEntries
  const lines = ctx.schema.journalLines
  const warnings = ctx.warnings
  if (!je || !lines || !hasColumns(ctx.tableSchema, lines, ['_parent_id', 'account_id', 'debit', 'credit'])) {
    return skipped(meta, 'journal entry/line tables missing', warnings)
  }
  const scope = tenantId !== null && hasColumns(ctx.tableSchema, je, ['tenant_id']) ? ` AND tenant_id = ${Number(tenantId)}` : ''
  try {
    const voided = await withSavepoint(ctx, () => ctx.client.query<{
      id: number
      tenant_id: number | null
      transfer_ref: string | null
      reference_doc_id: number | null
      narration: string | null
    }>(
      `SELECT id, tenant_id, transfer_ref, reference_doc_id, narration
         FROM ${quoteIdent(je)}
        WHERE status = 'void'${scope}
        LIMIT 5000`,
    ))
    if (voided.rows.length === 0) {
      return {
        code: meta.code,
        name: meta.name,
        passed: true,
        severity: meta.severity,
        count: 0,
        description: meta.description,
        remediation: meta.remediation,
      }
    }
    const candidates = await withSavepoint(ctx, () => ctx.client.query<{
      id: number
      tenant_id: number | null
      transfer_ref: string | null
      reference_doc_id: number | null
      narration: string | null
    }>(
      `SELECT id, tenant_id, transfer_ref, reference_doc_id, narration
         FROM ${quoteIdent(je)}
        WHERE status = 'posted'
          AND (narration ILIKE '%void%' OR transfer_ref IS NOT NULL)
        LIMIT 10000`,
    ))
    const ids = [...voided.rows, ...candidates.rows].map((row) => row.id)
    const deltaByEntry = new Map<number, Map<string, number>>()
    if (ids.length > 0) {
      const lineRows = await withSavepoint(ctx, () => ctx.client.query<{
        _parent_id: number
        account_id: number | string | null
        debit: string | number | null
        credit: string | number | null
      }>(
        `SELECT _parent_id, account_id, debit, credit
           FROM ${quoteIdent(lines)}
          WHERE _parent_id = ANY($1::bigint[])`,
        [ids],
      ))
      for (const row of lineRows.rows) {
        const map = deltaByEntry.get(Number(row._parent_id)) ?? new Map<string, number>()
        const account = String(row.account_id ?? 'null')
        const delta = Number(row.debit ?? 0) - Number(row.credit ?? 0)
        map.set(account, (map.get(account) ?? 0) + delta)
        deltaByEntry.set(Number(row._parent_id), map)
      }
    }
    const netsToZero = (originalId: number, candidateId: number): boolean => {
      const a = deltaByEntry.get(originalId)
      const b = deltaByEntry.get(candidateId)
      if (!a || !b) return false
      const accounts = new Set([...a.keys(), ...b.keys()])
      let nonzero = false
      for (const account of accounts) {
        const sum = (a.get(account) ?? 0) + (b.get(account) ?? 0)
        if (Math.abs(sum) > 0.01) return false
        if (Math.abs(a.get(account) ?? 0) > 0.01) nonzero = true
      }
      return nonzero
    }
    const unmatched: Array<Record<string, unknown>> = []
    for (const original of voided.rows) {
      const match = candidates.rows.find((candidate) => {
        if (Number(candidate.id) === Number(original.id)) return false
        if (String(candidate.tenant_id ?? '') !== String(original.tenant_id ?? '')) return false
        const sameRef =
          original.transfer_ref !== null &&
          candidate.transfer_ref !== null &&
          original.transfer_ref === candidate.transfer_ref
        const sameDoc =
          original.reference_doc_id != null &&
          candidate.reference_doc_id != null &&
          String(original.reference_doc_id) === String(candidate.reference_doc_id)
        const looksVoid = /void/i.test(String(candidate.narration ?? ''))
        if (!sameRef && !sameDoc && !looksVoid) return false
        return netsToZero(Number(original.id), Number(candidate.id))
      })
      if (!match) {
        unmatched.push({
          journal_entry_id: original.id,
          tenant_id: original.tenant_id,
          transfer_ref: original.transfer_ref,
          reference_doc_id: original.reference_doc_id,
          narration: original.narration,
        })
      }
    }
    return {
      code: meta.code,
      name: meta.name,
      passed: unmatched.length === 0,
      severity: meta.severity,
      count: unmatched.length,
      description: meta.description,
      remediation: meta.remediation,
      sample: unmatched.slice(0, ctx.sampleLimit),
    }
  } catch (error) {
    warnings.push(`${meta.code} query failed: ${(error as Error).message}`)
    return skipped(meta, `query failed (${(error as Error).message})`, warnings)
  }
}

// ── SQLite checks (subset, dialect-neutral SQL) ────────────────────────

interface SqliteCheckPlan {
  code: string
  sql: string
}

function buildSqliteChecks(schema: SchemaMap): { plans: SqliteCheckPlan[]; skipped: string[] } {
  const plans: SqliteCheckPlan[] = []
  const skippedCodes: string[] = []
  const table = (candidates: string[]): string | null => resolveTable(schema, candidates)
  const has = (name: string | null, columns: string[]): boolean => hasColumns(schema, name, columns)
  const je = table(['journal_entries'])
  const lines = table(['journal_entries_lines'])
  const docs = table(['documents'])
  const tenants = table(['tenants'])
  const ob = table(['opening_balances'])
  const sm = table(['stock_movements'])
  const items = table(['items'])
  const usersTenants = table(['users_tenants'])
  const accounts = table(['gl_accounts', 'accounts'])

  if (je && lines && has(lines, ['_parent_id', 'debit', 'credit']) && has(je, ['status'])) {
    plans.push({
      code: 'JE-UNBALANCED',
      sql: `SELECT j.id AS journal_entry_id, j.tenant_id,
                   COALESCE(SUM(l.debit), 0) AS total_debit,
                   COALESCE(SUM(l.credit), 0) AS total_credit,
                   ROUND(COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0), 2) AS difference
              FROM ${quoteIdent(je)} j
              JOIN ${quoteIdent(lines)} l ON l._parent_id = j.id
             WHERE j.status = 'posted'
             GROUP BY j.id, j.tenant_id
            HAVING ABS(COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0)) > 0.01`,
    })
  } else skippedCodes.push('JE-UNBALANCED')

  if (je && lines && accounts && has(lines, ['account_id', '_parent_id'])) {
    plans.push({
      code: 'FK-JOURNAL-LINE-ACCOUNT',
      sql: `SELECT l.id AS line_id, l._parent_id AS journal_entry_id, l.account_id, j.tenant_id
              FROM ${quoteIdent(lines)} l
              JOIN ${quoteIdent(je!)} j ON j.id = l._parent_id
              LEFT JOIN ${quoteIdent(accounts)} a ON a.id = l.account_id
             WHERE l.account_id IS NOT NULL AND a.id IS NULL`,
    })
  } else skippedCodes.push('FK-JOURNAL-LINE-ACCOUNT')

  if (je && tenants && has(je, ['tenant_id'])) {
    plans.push({
      code: 'FK-JOURNAL-TENANT',
      sql: `SELECT j.id AS journal_entry_id, j.tenant_id, j.status
              FROM ${quoteIdent(je)} j
              LEFT JOIN ${quoteIdent(tenants)} t ON t.id = j.tenant_id
             WHERE j.tenant_id IS NULL OR t.id IS NULL`,
    })
  } else skippedCodes.push('FK-JOURNAL-TENANT')

  if (docs && je && has(docs, ['journal_entry_id', 'status'])) {
    plans.push({
      code: 'DOC-POSTED-NO-JE',
      sql: `SELECT d.id AS document_id, d.tenant_id, d.doc_type, d.number, d.status
              FROM ${quoteIdent(docs)} d
              LEFT JOIN ${quoteIdent(je)} j ON j.id = d.journal_entry_id
             WHERE d.status = 'posted' AND (d.journal_entry_id IS NULL OR j.id IS NULL)`,
    })
  } else skippedCodes.push('DOC-POSTED-NO-JE')

  if (docs && je && has(docs, ['journal_entry_id', 'tenant_id']) && has(je, ['tenant_id'])) {
    plans.push({
      code: 'DOC-TENANT-MISMATCH',
      sql: `SELECT d.id AS document_id, d.tenant_id AS document_tenant_id,
                   j.id AS journal_entry_id, j.tenant_id AS journal_tenant_id
              FROM ${quoteIdent(docs)} d
              JOIN ${quoteIdent(je)} j ON j.id = d.journal_entry_id
             WHERE d.tenant_id <> j.tenant_id`,
    })
  } else skippedCodes.push('DOC-TENANT-MISMATCH')

  if (ob && je && has(ob, ['status', 'posted_journal_entry_id'])) {
    plans.push({
      code: 'OB-POSTED-NO-JE',
      sql: `SELECT ob.id AS opening_balance_id, ob.tenant_id, ob.status, ob.posted_journal_entry_id
              FROM ${quoteIdent(ob)} ob
              LEFT JOIN ${quoteIdent(je)} j ON j.id = ob.posted_journal_entry_id
             WHERE ob.status = 'posted' AND (ob.posted_journal_entry_id IS NULL OR j.id IS NULL)`,
    })
  } else skippedCodes.push('OB-POSTED-NO-JE')

  if (sm && items && has(sm, ['item_id'])) {
    plans.push({
      code: 'STOCK-ORPHAN-ITEM',
      sql: `SELECT sm.id AS stock_movement_id, sm.tenant_id, sm.item_id
              FROM ${quoteIdent(sm)} sm
              LEFT JOIN ${quoteIdent(items)} i ON i.id = sm.item_id
             WHERE sm.item_id IS NULL OR i.id IS NULL`,
    })
  } else skippedCodes.push('STOCK-ORPHAN-ITEM')

  if (usersTenants && tenants && has(usersTenants, ['tenant_id'])) {
    plans.push({
      code: 'USER-ORPHAN-TENANT',
      sql: `SELECT ut.id AS membership_id, ut._parent_id AS user_id, ut.tenant_id
              FROM ${quoteIdent(usersTenants)} ut
              LEFT JOIN ${quoteIdent(tenants)} t ON t.id = ut.tenant_id
             WHERE ut.tenant_id IS NULL OR t.id IS NULL`,
    })
  } else skippedCodes.push('USER-ORPHAN-TENANT')

  if (tenants && has(tenants, ['parent_id'])) {
    plans.push({
      code: 'TENANT-CHILD-ORPHAN',
      sql: `SELECT t.id AS tenant_id, t.name, t.parent_id
              FROM ${quoteIdent(tenants)} t
              LEFT JOIN ${quoteIdent(tenants)} p ON p.id = t.parent_id
             WHERE t.parent_id IS NOT NULL AND p.id IS NULL`,
    })
  } else skippedCodes.push('TENANT-CHILD-ORPHAN')

  for (const meta of CHECKS) {
    if (!plans.some((plan) => plan.code === meta.code)) skippedCodes.push(meta.code)
  }
  return { plans, skipped: Array.from(new Set(skippedCodes)) }
}

interface SqliteDatabase {
  prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>>; get: (...params: unknown[]) => Record<string, unknown> | undefined }
  close: () => void
}

async function loadSqlite(path: string): Promise<{ db: SqliteDatabase | null; error: string | null }> {
  try {
    const moduleName = 'node:sqlite'
    const sqlite = (await import(/* @vite-ignore */ moduleName)) as {
      DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase
    }
    return { db: new sqlite.DatabaseSync(path, { readOnly: true }), error: null }
  } catch (error) {
    return { db: null, error: `node:sqlite is not available in this Node build (${(error as Error).message})` }
  }
}

async function inspectSqlite(target: TargetInfo, options: InspectIntegrityOptions): Promise<IntegrityReport> {
  const generatedAt = new Date().toISOString()
  const warnings: string[] = []
  const { db, error } = await loadSqlite(target.sqlitePath as string)
  if (!db) {
    return {
      target: { kind: 'sqlite', target: target.target, reachable: false, readOnly: true, error },
      tenantId: options.tenantId !== undefined ? String(options.tenantId) : null,
      checks: [],
      summary: summarizeChecks([]),
      generatedAt,
      readOnly: true,
      warnings: [error ?? 'SQLite unavailable'],
    }
  }
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    const schema: SchemaMap = new Map()
    for (const row of tables) {
      const name = String(row.name ?? '')
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) continue
      const columns = new Set<string>()
      for (const column of db.prepare(`PRAGMA table_info("${name}")`).all()) {
        columns.add(String(column.name ?? ''))
      }
      schema.set(name, columns)
    }
    const { plans, skipped: skippedCodes } = buildSqliteChecks(schema)
    const tenantNumeric = /^\d+$/.test(String(options.tenantId ?? '')) ? Number(options.tenantId) : null
    const selected = selectChecks(options.checks)
    const wanted = new Set(selected.selected.map((meta) => meta.code))
    const sampleLimit = Math.max(0, Math.min(50, Math.floor(options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT)))
    const results: IntegrityIssue[] = []
    for (const plan of plans) {
      const meta = checkMetadata(plan.code)
      if (!meta || !wanted.has(plan.code)) continue
      try {
        let sql = plan.sql
        if (tenantNumeric !== null && /tenant_id/.test(sql)) {
          sql = `SELECT * FROM (${sql}) q WHERE q.tenant_id = ${Number(tenantNumeric)}`
        }
        const countRow = db.prepare(`SELECT COUNT(*) AS count FROM (${sql}) q`).get()
        const count = Number(countRow?.count ?? 0)
        const sample = count > 0 && sampleLimit > 0 ? db.prepare(`${sql} LIMIT ${sampleLimit}`).all() : []
        results.push({
          code: meta.code,
          name: meta.name,
          passed: count === 0,
          severity: meta.severity,
          count,
          description: meta.description,
          remediation: meta.remediation,
          ...(sample.length > 0 ? { sample } : {}),
        })
      } catch (queryError) {
        warnings.push(`${plan.code} query failed: ${(queryError as Error).message}`)
        results.push({ ...skipped(meta, 'query failed', warnings) })
      }
    }
    for (const code of skippedCodes) {
      if (!wanted.has(code)) continue
      const meta = checkMetadata(code)
      if (!meta) continue
      results.push(skipped(meta, 'not supported by the SQLite inspector in this build', warnings))
    }
    const order = new Map(CHECKS.map((meta, index) => [meta.code, index]))
    results.sort((a, b) => (order.get(a.code) ?? 99) - (order.get(b.code) ?? 99))
    if (options.checks) {
      for (const code of selected.unknown) warnings.push(`Unknown check code "${code}" ignored.`)
    }
    return {
      target: { kind: 'sqlite', target: target.target, reachable: true, readOnly: true, error: null },
      tenantId: options.tenantId !== undefined ? String(options.tenantId) : null,
      checks: results,
      summary: summarizeChecks(results),
      generatedAt,
      readOnly: true,
      warnings,
    }
  } catch (inspectionError) {
    return {
      target: { kind: 'sqlite', target: target.target, reachable: true, readOnly: true, error: (inspectionError as Error).message },
      tenantId: options.tenantId !== undefined ? String(options.tenantId) : null,
      checks: [],
      summary: summarizeChecks([]),
      generatedAt,
      readOnly: true,
      warnings: [...warnings, (inspectionError as Error).message],
    }
  } finally {
    try {
      db.close()
    } catch {
      /* already closed */
    }
  }
}

// ── record inspection ─────────────────────────────────────────────────

const RELATION_TABLES: Record<string, string[]> = {
  account_id: ['gl_accounts', 'accounts'],
  tenant_id: ['tenants'],
  fiscal_year_id: ['fiscal_years'],
  party_id: ['parties'],
  item_id: ['items'],
  journal_entry_id: ['journal_entries'],
  posted_journal_entry_id: ['journal_entries'],
  reference_doc_id: ['documents'],
  created_by_id: ['users'],
  group_id: ['account_groups'],
  parent_id: ['tenants', 'gl_accounts', 'account_groups'],
}

async function inspectPostgresRecord(collection: string, id: string | number): Promise<RecordInspection> {
  const warnings: string[] = []
  const target = describeConfiguredTarget()
  const base: RecordInspection = {
    collection,
    id: String(id),
    found: false,
    row: null,
    related: {},
    orphanReferences: [],
    warnings,
  }
  if (target.kind !== 'postgres') {
    warnings.push('inspectRecord currently supports the Postgres backend only.')
    return base
  }
  const client = new Client({
    connectionString: config.databaseUrl ?? undefined,
    connectionTimeoutMillis: 5_000,
  })
  try {
    await client.connect()
    await client.query('BEGIN TRANSACTION READ ONLY')
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}'`)
    const tables = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
        ORDER BY table_name, ordinal_position`,
    )
    const schema: SchemaMap = new Map()
    for (const row of tables.rows) {
      const set = schema.get(row.table_name) ?? new Set<string>()
      set.add(row.column_name)
      schema.set(row.table_name, set)
    }
    const table = resolveTable(schema, tableCandidates(collection))
    if (!table) {
      warnings.push(`No table found for collection "${collection}" (tried ${tableCandidates(collection).join(', ')}).`)
      return base
    }
    const result = await client.query(`SELECT * FROM ${quoteIdent(table)} WHERE id::text = $1 LIMIT 1`, [String(id)])
    if (result.rows.length === 0) {
      warnings.push(`Record ${collection}/${id} was not found in ${table}.`)
      return base
    }
    const row = result.rows[0] as Record<string, unknown>
    const related: Record<string, unknown> = {}
    const orphanReferences: RecordInspection['orphanReferences'] = []
    for (const [field, candidates] of Object.entries(RELATION_TABLES)) {
      const value = row[field]
      if (value === null || value === undefined) continue
      const relatedTable = resolveTable(schema, candidates)
      if (!relatedTable) continue
      try {
        const exists = await client.query(`SELECT id FROM ${quoteIdent(relatedTable)} WHERE id::text = $1 LIMIT 1`, [
          String(value),
        ])
        const existsFlag = exists.rows.length > 0
        related[field] = { table: relatedTable, id: value, exists: existsFlag }
        if (!existsFlag) {
          orphanReferences.push({ field, table: relatedTable, value, exists: false })
        }
      } catch (error) {
        warnings.push(`Could not resolve ${field} → ${relatedTable}: ${(error as Error).message}`)
      }
    }
    if (table === 'gl_accounts' && row.deleted_at) {
      warnings.push(`Account ${id} is soft-deleted (deleted_at=${String(row.deleted_at)}).`)
    }
    return { ...base, found: true, row, related, orphanReferences, warnings }
  } catch (error) {
    warnings.push((error as Error).message)
    return base
  } finally {
    try {
      await client.query('ROLLBACK')
    } catch {
      /* connection already gone */
    }
    try {
      await client.end()
    } catch {
      /* already closed */
    }
  }
}

// ── public API ────────────────────────────────────────────────────────

async function inspectIntegrity(options: InspectIntegrityOptions = {}): Promise<IntegrityReport> {
  const target = describeConfiguredTarget()
  const generatedAt = new Date().toISOString()
  const sampleLimit = Math.max(0, Math.min(50, Math.floor(options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT)))

  if (target.kind === 'none') {
    return {
      target: { kind: 'none', target: '', reachable: false, readOnly: true, error: target.error ?? 'No database configured.' },
      tenantId: options.tenantId !== undefined ? String(options.tenantId) : null,
      checks: [],
      summary: summarizeChecks([]),
      generatedAt,
      readOnly: true,
      warnings: ['No database is configured (set API_MCP_DATABASE_URL or API_MCP_SQLITE_PATH).'],
    }
  }

  if (target.kind === 'sqlite') return inspectSqlite(target, options)

  const warnings: string[] = []
  const client = new Client({
    connectionString: config.databaseUrl ?? undefined,
    connectionTimeoutMillis: 5_000,
  })
  const baseReport: IntegrityReport = {
    target: { kind: 'postgres', target: target.target, reachable: false, readOnly: true, error: target.error },
    tenantId: options.tenantId !== undefined ? String(options.tenantId) : null,
    checks: [],
    summary: summarizeChecks([]),
    generatedAt,
    readOnly: true,
    warnings,
  }
  try {
    await client.connect()
    // Whole inspection runs inside a read-only transaction: the server refuses
    // any write even if a bug slipped into a query.
    await client.query('BEGIN TRANSACTION READ ONLY')
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}'`)
    const readOnlyCheck = await client.query<{ transaction_read_only: string }>('SHOW transaction_read_only')
    const readOnly = String(readOnlyCheck.rows[0]?.transaction_read_only ?? 'on') === 'on'
    if (!readOnly) warnings.push('Database session did not confirm read-only mode; aborting inspection.')
    if (!readOnly) {
      baseReport.target = { ...baseReport.target, reachable: true, error: 'Session is not read-only.' }
      return baseReport
    }

    const tables = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
        ORDER BY table_name, ordinal_position`,
    )
    const schema: SchemaMap = new Map()
    for (const row of tables.rows) {
      const set = schema.get(row.table_name) ?? new Set<string>()
      set.add(row.column_name)
      schema.set(row.table_name, set)
    }
    if (schema.size === 0) {
      warnings.push('information_schema returned no public tables; the database may be empty or not yet migrated.')
    }
    const resolved = resolveSchema(schema)
    warnings.push(...resolved.warnings)
    const ctx: RunContext = {
      client,
      schema: resolved,
      tableSchema: schema,
      sampleLimit,
      warnings,
    }
    const checks = await runPostgresChecks(ctx, options)
    lastInspectionReachable = true
    return {
      ...baseReport,
      target: { kind: 'postgres', target: target.target, reachable: true, readOnly: true, error: null },
      checks,
      summary: summarizeChecks(checks),
      warnings,
    }
  } catch (error) {
    lastInspectionReachable = false
    warnings.push((error as Error).message)
    return {
      ...baseReport,
      target: { kind: 'postgres', target: target.target, reachable: false, readOnly: true, error: (error as Error).message },
    }
  } finally {
    try {
      await client.query('ROLLBACK')
    } catch {
      /* connection already gone */
    }
    try {
      await client.end()
    } catch {
      /* already closed */
    }
  }
}

export const dbInspector: DbInspectorApi = {
  describeTarget(): DatabaseTarget {
    const info = describeConfiguredTarget()
    const reach = reachability(info)
    return {
      kind: info.kind,
      target: info.target,
      reachable: reach.reachable,
      readOnly: true,
      error: reach.error,
    }
  },
  inspectIntegrity,
  inspectRecord: async (collection, id) => inspectPostgresRecord(collection, id),
  listChecks: () => CHECKS.map(({ code, name, description, severity }) => ({ code, name, description, severity })),
}
