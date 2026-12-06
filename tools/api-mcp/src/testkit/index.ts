/**
 * Test-data toolkit — implementation of the `TestkitApi` contract.
 *
 * Guarantees (see NOTES.md for the live-verified evidence):
 *  - every created organisation carries the configured marker (MCP-TEST) and the
 *    run id in its name/code, and is recorded in the local registry;
 *  - all fixtures are created through the application's own HTTP APIs — never by
 *    direct database inserts;
 *  - opening balances go through the app's draft → approve → post workflow so
 *    the journal entry is produced by the posting engine, and the toolkit never
 *    fabricates journal entries itself;
 *  - cleanup is dry-run by default and requires both destructive flags plus an
 *    eligible, registered, marker-bearing organisation.
 */

import { join } from 'node:path'
import type { AppClient } from '../http/client.js'
import { config } from '../config.js'
import { ToolFailure } from '../types.js'
import { newRunId } from '../tools/shared.js'
import {
  forgetEntry,
  hasTestMarker,
  isRegistered,
  registerCreated,
  registryEntries,
} from '../state/registry.js'
import { ensureDir, writeJsonFile } from '../utils/fs.js'
import type {
  BaselineKind,
  BaselineRequest,
  BaselineResult,
  CleanupCollectionCount,
  CleanupPlan,
  TestkitApi,
} from './contract.js'
import {
  BASELINE_SPECS,
  TEST_ADMIN_PASSWORD,
  baselineAdminEmail,
  baselineAdminName,
  baselineCode,
  baselineName,
  baselineSlug,
  clampName,
  compactRunId,
  idString,
  isBaselineKind,
  traceToken,
} from './spec.js'
import {
  type AccountKey,
  type RawAccount,
  openingBalanceAccounts,
  resolveSemanticAccounts,
} from './accounts.js'
import { MANUAL_ACCOUNTS, MANUAL_GROUPS } from './manual-coa.js'
import {
  CLEANUP_DELETE_ORDER,
  GLOBAL_COLLECTIONS,
  TENANT_COLLECTIONS,
  evaluateCleanupEligibility,
  evaluateExecutionGuards,
  totalRecords,
} from './cleanup-plan.js'
import { loadBaselines, removeBaseline, saveBaseline } from './persist.js'

const BASELINE_AMOUNT = 10_000
const REQUEST_TIMEOUT_MS = 45_000
/** A tenant purge is one long server-side transaction, not 500 REST calls. */
const PURGE_TIMEOUT_MS = 180_000

// ── small HTTP helpers ──────────────────────────────────────────────────

function docOf<T>(data: unknown): T {
  const record = data as Record<string, unknown> | null | undefined
  return (record?.doc ?? record) as T
}

function userOf<T>(data: unknown): T {
  const record = data as Record<string, unknown> | null | undefined
  return (record?.user ?? record?.doc ?? record) as T
}

async function requestTenantDoc(
  client: AppClient,
  tenantId: string | number,
): Promise<Record<string, unknown> | null> {
  try {
    const { data } = await client.get(`/tenants/${tenantId}`, {
      tenantId: null,
      omitTenantQuery: true,
      timeoutMs: REQUEST_TIMEOUT_MS,
    })
    return docOf<Record<string, unknown>>(data)
  } catch {
    return null
  }
}

/** Human-readable API error, never including credentials. */
function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as { status?: unknown; message?: unknown; body?: unknown }
    const status = typeof record.status === 'number' ? `HTTP ${record.status}: ` : ''
    let detail = typeof record.message === 'string' ? record.message : ''
    if (!detail && record.body) {
      try {
        detail = JSON.stringify(record.body).slice(0, 400)
      } catch {
        detail = String(record.body)
      }
    }
    if (detail) return `${status}${detail}`.trim()
  }
  if (error instanceof Error) return error.message
  return String(error)
}

// ── chart of accounts seeding ──────────────────────────────────────────

interface ChartSeedingResult {
  warnings: string[]
  source: 'initialize-chart' | 'seed-defaults' | 'manual' | 'existing' | 'none'
}

/**
 * Seed the tenant's chart of accounts.
 *
 * Order is deliberate (task contract): first the public
 * `POST /gl-accounts/initialize-chart`, then the super-admin
 * `POST /gl-accounts/seed-defaults`, then deterministic manual creation through
 * the ordinary collections. All failures are warnings — the baseline continues.
 */
async function seedChartOfAccounts(
  client: AppClient,
  tenantId: string,
  warnings: string[],
): Promise<ChartSeedingResult> {
  const numericTenant = Number(tenantId)

  try {
    await client.post(
      '/gl-accounts/initialize-chart',
      { tenant: numericTenant },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    return { warnings, source: 'initialize-chart' }
  } catch (error) {
    warnings.push(
      `POST /gl-accounts/initialize-chart failed (${describeError(error)}); falling back to /gl-accounts/seed-defaults.`,
    )
  }

  try {
    await client.post(
      '/gl-accounts/seed-defaults',
      { tenant: numericTenant },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    return { warnings, source: 'seed-defaults' }
  } catch (error) {
    warnings.push(
      `POST /gl-accounts/seed-defaults failed (${describeError(error)}); creating the chart manually via /account-groups + /gl-accounts.`,
    )
  }

  try {
    const groupIds = new Map<string, number | string>()
    for (const group of MANUAL_GROUPS) {
      const { data } = await client.post(
        '/account-groups',
        { code: group.code, name: group.name, type: group.type, tenant: numericTenant },
        { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
      )
      const doc = docOf<{ id?: number | string }>(data)
      if (doc?.id !== undefined && doc?.id !== null) groupIds.set(group.code, doc.id)
    }
    for (const account of MANUAL_ACCOUNTS) {
      const groupId = groupIds.get(account.groupCode)
      if (groupId === undefined) {
        warnings.push(`Manual chart: missing account group "${account.groupCode}" for account ${account.code}.`)
        continue
      }
      await client.post(
        '/gl-accounts',
        {
          code: account.code,
          name: account.name,
          type: account.type,
          class: account.class ?? 'other',
          group: groupId,
          normalBalance: account.normalBalance,
          statementSection: account.statementSection,
          postingAllowed: true,
          active: true,
          tenant: numericTenant,
        },
        { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
      )
    }
    return { warnings, source: 'manual' }
  } catch (error) {
    warnings.push(`Manual chart creation failed (${describeError(error)}); the baseline will run without accounts.`)
    return { warnings, source: 'none' }
  }
}

async function listTenantAccounts(client: AppClient, tenantId: string): Promise<RawAccount[]> {
  // A short retry helps when the seeding endpoints return before their rows are
  // visible to the read replica / request transaction.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const accounts = await client.listAll<RawAccount>('gl-accounts', {
        tenantId,
        limit: 200,
        query: { 'where[tenant][equals]': tenantId, depth: 0 },
        timeoutMs: REQUEST_TIMEOUT_MS,
      })
      if (accounts.length > 0) return accounts
    } catch {
      /* retried below */
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 400 * attempt))
  }
  return []
}

// ── opening balances ───────────────────────────────────────────────────

interface OpeningBalanceOutcome {
  posted: boolean
  journalId: string | null
  warnings: string[]
}

/**
 * Draft → approve → post opening balances through the application workflow.
 *
 * The canonical wizard endpoint (`POST /opening-balances/save-wizard`) currently
 * rejects every request for integer tenants because it stringifies the tenant id
 * before a relationship write (live defect, see NOTES.md). When that happens the
 * toolkit creates the two draft balance rows through the ordinary
 * `POST /opening-balances` collection API (numeric tenant — accepted) and then
 * continues with the app's own approve and post endpoints. No journal entry is
 * ever fabricated here: the posting endpoint builds it.
 */
async function seedOpeningBalances(
  client: AppClient,
  tenantId: string,
  fiscalYearId: string,
  accounts: RawAccount[],
  resolved: Partial<Record<AccountKey, string>>,
): Promise<OpeningBalanceOutcome> {
  const warnings: string[] = []
  const pair = openingBalanceAccounts(accounts, resolved)
  if (!pair) {
    warnings.push(
      'Opening balances skipped: could not resolve a balance-sheet debit/credit account pair (cash/capital) for this tenant.',
    )
    return { posted: false, journalId: null, warnings }
  }

  const balances = [
    { account: Number(pair.debit), amount: BASELINE_AMOUNT },
    { account: Number(pair.credit), amount: -BASELINE_AMOUNT },
  ]
  const fiscalYear = Number(fiscalYearId)

  let drafted = false
  try {
    await client.post(
      '/opening-balances/save-wizard',
      { fiscalYear, tenant: Number(tenantId), balances },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    drafted = true
  } catch (error) {
    warnings.push(
      `POST /opening-balances/save-wizard failed (${describeError(error)}); falling back to POST /opening-balances drafts. Known defect: the wizard stringifies ` +
        'the tenant id and Payload rejects it as an invalid relationship.',
    )
  }

  if (!drafted) {
    for (const line of balances) {
      try {
        await client.post(
          '/opening-balances',
          {
            fiscalYear,
            tenant: Number(tenantId),
            account: line.account,
            amount: line.amount,
            status: 'draft',
          },
          { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
        )
      } catch (error) {
        warnings.push(`Creating opening-balance draft for account ${line.account} failed (${describeError(error)}).`)
        return { posted: false, journalId: null, warnings }
      }
    }
  }

  try {
    await client.post(
      '/opening-balances/approve',
      { fiscalYear, tenant: Number(tenantId) },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
  } catch (error) {
    warnings.push(`POST /opening-balances/approve failed (${describeError(error)}).`)
    return { posted: false, journalId: null, warnings }
  }

  let journalId: string | null = null
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/opening-balances/post',
      { fiscalYear, tenant: Number(tenantId) },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    const doc = docOf<Record<string, unknown>>(data)
    journalId = idString(doc?.journalId ?? doc?.journalID ?? (doc?.journal as Record<string, unknown>)?.id)
  } catch (error) {
    warnings.push(`POST /opening-balances/post failed (${describeError(error)}).`)
    return { posted: false, journalId: null, warnings }
  }

  if (!journalId) {
    warnings.push('Opening-balance posting reported success but returned no journalId.')
    return { posted: false, journalId: null, warnings }
  }

  // Confirm the balances really carry the posted marker.
  try {
    const rows = await client.find<Record<string, unknown>>(
      'opening-balances',
      { fiscalYear: { equals: fiscalYear } },
      { tenantId, limit: 100, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    const posted = rows.filter(
      (row) =>
        idString(row.tenant) === tenantId && String(row.status ?? '') === 'posted',
    )
    const linked = posted.filter((row) => idString(row.postedJournalEntry) === journalId)
    if (linked.length === 0) {
      warnings.push(`Posted opening balances do not reference journal entry ${journalId}.`)
      return { posted: false, journalId, warnings }
    }
  } catch (error) {
    warnings.push(`Could not re-read posted opening balances to verify (${describeError(error)}).`)
  }

  return { posted: true, journalId, warnings }
}

// ── cleanup ────────────────────────────────────────────────────────────

interface TenantRecord {
  id?: number | string
  name?: unknown
  code?: unknown
  allowSubCompanies?: unknown
  allow_sub_companies?: unknown
}

async function countTenantCollection(
  client: AppClient,
  collection: string,
  tenantId: string,
): Promise<number> {
  const { data } = await client.get<Record<string, unknown>>(`/${collection}`, {
    tenantId: null,
    omitTenantQuery: true,
    query: { 'where[tenant][equals]': tenantId, limit: 1, depth: 0 },
    timeoutMs: REQUEST_TIMEOUT_MS,
  })
  // Payload v3 in this app returns pagination counters at the top level; older
  // builds nested them under `pagination`. Reading only `pagination.totalDocs`
  // silently reported every collection as empty (caught during live verification).
  const row = data as { totalDocs?: unknown; pagination?: { totalDocs?: unknown } }
  const count = Number(row.totalDocs ?? row.pagination?.totalDocs ?? 0)
  return Number.isFinite(count) && count > 0 ? count : 0
}

async function listTenantCollectionIds(
  client: AppClient,
  collection: string,
  tenantId: string,
): Promise<string[]> {
  const docs = await client.listAll<Record<string, unknown>>(collection, {
    tenantId: null,
    omitTenantQuery: true,
    limit: 100,
    query: { 'where[tenant][equals]': tenantId, depth: 0 },
    timeoutMs: REQUEST_TIMEOUT_MS,
  })
  return docs
    .map((row) => idString(row.id))
    .filter((value): value is string => Boolean(value))
}

async function listUsersForTenant(client: AppClient, tenantId: string): Promise<Array<{ id: string; tenants: unknown[] }>> {
  try {
    const users = await client.listAll<Record<string, unknown>>('users', {
      tenantId: null,
      omitTenantQuery: true,
      limit: 100,
      query: { depth: 0 },
      timeoutMs: REQUEST_TIMEOUT_MS,
    })
    return users
      .filter((user) => {
        const tenantLinks = Array.isArray(user.tenants) ? user.tenants : []
        return tenantLinks.some((link) => {
          if (link && typeof link === 'object') {
            return idString((link as Record<string, unknown>).tenant) === tenantId
          }
          return idString(link) === tenantId
        })
      })
      .map((user) => ({
        id: String(user.id ?? ''),
        tenants: Array.isArray(user.tenants) ? user.tenants : [],
      }))
      .filter((user) => user.id !== '')
  } catch {
    return []
  }
}

async function listChildOrganizations(client: AppClient, tenantId: string): Promise<TenantRecord[]> {
  try {
    return await client.find<TenantRecord>(
      'tenants',
      { parent: { equals: Number(tenantId) } },
      { tenantId: null, omitTenantQuery: true, limit: 100, timeoutMs: REQUEST_TIMEOUT_MS },
    )
  } catch {
    return []
  }
}

interface PlannedCleanup extends CleanupPlan {
  /** Raw users (with tenant links) used for detaching during execution. */
  userRecords: Array<{ id: string; tenants: unknown[] }>
  /** Rows to delete per organisation and collection during execution. */
  tenantIds: string[]
}

async function buildCleanupPlan(
  client: AppClient,
  request: { tenantId: string | number; runId?: string; execute?: boolean; maxOrgs?: number },
): Promise<PlannedCleanup> {
  if (!client) throw new ToolFailure('MISSING_ARGUMENT', 'cleanup requires an AppClient instance.')
  await client.ensureSystemSession()
  const tenantId = String(request.tenantId)
  const prefix = config.safety.testOrgPrefix

  const tenant = await requestTenantDoc(client, tenantId)
  const tenantFound = Boolean(tenant && (tenant.id !== undefined || tenant.name !== undefined))
  const name = tenant?.name
  const code = tenant?.code

  const registryOrgs = registryEntries({ kind: 'organization' }).map((entry) => ({
    tenantId: String(entry.tenantId),
    runId: entry.runId,
  }))

  const children = tenantFound ? await listChildOrganizations(client, tenantId) : []
  const childInfo = children.map((child) => ({
    id: String(child.id ?? ''),
    name: child.name,
    code: child.code,
    registered: isRegistered('organization', String(child.id ?? '')),
    marked: hasTestMarker(child.name, prefix) || hasTestMarker(child.code, prefix),
  }))

  const blockedReasons = evaluateCleanupEligibility({
    tenantId,
    tenantFound,
    tenantName: name,
    tenantCode: code,
    prefix,
    requestedRunId: request.runId,
    registryOrgs,
    children: childInfo,
  })

  const notes: string[] = []
  const counts: CleanupCollectionCount[] = []

  if (!tenantFound) {
    for (const collection of TENANT_COLLECTIONS) counts.push({ collection, docs: 0 })
    return {
      tenantId,
      organizationName: null,
      dryRun: true,
      eligible: false,
      blockedReasons,
      counts,
      totalRecords: 0,
      organizations: [tenantId],
      usersToDetach: [],
      notes: ['Organisation not found; nothing to preview.'],
      userRecords: [],
      tenantIds: [tenantId],
    }
  }

  if (blockedReasons.length === 0) {
    for (const collection of TENANT_COLLECTIONS) {
      if (GLOBAL_COLLECTIONS.has(collection)) {
        counts.push({ collection, docs: 0 })
        notes.push(
          `${collection} is a global collection without a tenant column; it is not deleted automatically.`,
        )
        continue
      }
      try {
        counts.push({ collection, docs: await countTenantCollection(client, collection, tenantId) })
      } catch (error) {
        counts.push({ collection, docs: 0 })
        notes.push(`Could not count ${collection} (${describeError(error)}); treated as 0.`)
      }
    }
  } else {
    for (const collection of TENANT_COLLECTIONS) counts.push({ collection, docs: 0 })
  }

  const userRecords = blockedReasons.length === 0 ? await listUsersForTenant(client, tenantId) : []
  const usersToDetach = userRecords.map((user) => user.id)

  const eligibleChildren = childInfo.filter((child) => child.registered && child.marked).map((child) => child.id)
  const organizations = [tenantId, ...eligibleChildren]

  const plan: PlannedCleanup = {
    tenantId,
    organizationName: typeof name === 'string' ? name : null,
    dryRun: true,
    eligible: blockedReasons.length === 0,
    blockedReasons,
    counts,
    totalRecords: totalRecords(counts),
    organizations,
    usersToDetach,
    notes,
    userRecords,
    tenantIds: organizations,
  }

  const executeRequested = request.execute === true
  const configuredMax = Math.max(1, Number(config.safety.maxCleanupOrganizations) || 5)
  const requestedMax = Number.isFinite(Number(request.maxOrgs)) ? Math.floor(Number(request.maxOrgs)) : configuredMax
  const maxOrgs = Math.max(1, Math.min(requestedMax, configuredMax))
  const guards = evaluateExecutionGuards({
    execute: executeRequested,
    environment: config.safety.environment,
    allowDestructive: config.safety.allowDestructive,
    allowCleanupExecute: config.safety.allowCleanupExecute,
    organizationCount: organizations.length,
    maxOrgs,
  })

  if (!executeRequested) {
    plan.notes.push(
      'Dry-run only. Nothing was deleted. Re-run with execute:true while API_MCP_ALLOW_DESTRUCTIVE=1 and API_MCP_CLEANUP_EXECUTE=1 to delete.',
    )
    return plan
  }

  if (blockedReasons.length > 0) {
    plan.notes.push('Execution refused: the organisation is not eligible for cleanup.')
    return plan
  }

  if (!guards.allowed) {
    plan.blockedReasons.push(...guards.reasons)
    plan.eligible = false
    plan.notes.push('Execution refused by safety guards; nothing was deleted.')
    return plan
  }

  // ── execute ────────────────────────────────────────────────────────────
  plan.dryRun = false
  const audit: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    tenantIds: organizations,
    runId: request.runId ?? null,
    environment: config.safety.environment,
    deleted: {} as Record<string, number>,
    detachedUsers: [] as string[],
    failures: [] as string[],
    eligibility: { eligible: true, blockedReasons: [] },
  }
  const deletedByCollection = audit.deleted as Record<string, number>
  const failures = audit.failures as string[]
  const detachedUsers = audit.detachedUsers as string[]

  for (const organizationId of [...eligibleChildren, tenantId]) {
    // One server-side purge replaces the old per-record REST loop. That loop
    // could not remove an organisation at all once it owned books (`NOT NULL`
    // tenant_id columns whose FKs are `ON DELETE SET NULL`), and every client
    // timeout left a session `idle in transaction`, which starved the app's
    // connection pool until a restart.
    try {
      const { data } = await client.post<{
        ok?: boolean
        status?: string
        counts?: Record<string, number>
        failures?: Record<string, number>
        remaining?: Record<string, number>
        errors?: Record<string, string>
        usersDetached?: number
      }>(
        '/data-ops/purge-tenant',
        { tenant: organizationId, includeChildren: false, confirm: organizationId },
        { tenantId: null, omitTenantQuery: true, timeoutMs: PURGE_TIMEOUT_MS },
      )

      for (const [collection, deleted] of Object.entries(data?.counts ?? {})) {
        const count = Number(deleted) || 0
        if (count <= 0) continue
        deletedByCollection[collection] = (deletedByCollection[collection] ?? 0) + count
        const entry = plan.counts.find((item) => item.collection === collection)
        if (entry) entry.deleted = (entry.deleted ?? 0) + count
      }
      for (const [collection, errorCount] of Object.entries(data?.failures ?? {})) {
        if (Number(errorCount) > 0) {
          failures.push(`${collection} purge reported ${errorCount} error(s) for org ${organizationId}`)
        }
      }
      // The server names the cause per failed step, so a partial purge is
      // diagnosable from the audit log instead of just "1 error".
      for (const [step, message] of Object.entries(data?.errors ?? {})) {
        failures.push(`${step} purge error: ${message}`)
      }

      // The server detaches every user linked to the organisation; record the
      // ids the preview found so the audit log stays readable.
      for (const userId of plan.usersToDetach) {
        if (!detachedUsers.includes(userId)) detachedUsers.push(userId)
      }

      // A partial purge keeps the tenant row so the same request can finish
      // the job: leave the registry and baseline in place and say what is left
      // instead of forgetting an organisation that still has rows.
      if (data?.ok === false) {
        const leftovers = Object.entries(data?.remaining ?? {})
          .filter(([, count]) => Number(count) > 0)
          .map(([collection, count]) => `${collection}=${Number(count)}`)
          .join(', ')
        const message = `Purge of organisation ${organizationId} is incomplete; re-run to finish${
          leftovers ? ` (remaining: ${leftovers})` : ''
        }`
        failures.push(message)
        plan.notes.push(message)
        plan.eligible = false
      } else {
        forgetEntry('organization', organizationId)
        removeBaseline(organizationId)
      }
    } catch (error) {
      const message = `Purging organisation ${organizationId} failed: ${describeError(error)}`
      failures.push(message)
      plan.notes.push(message)
      plan.eligible = false
    }
  }

  plan.usersToDetach = detachedUsers
  if (detachedUsers.length > 0) {
    audit.detachedUsers = detachedUsers
  }

  const logDir = ensureDir(config.logDir)
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const auditPath = join(logDir, `cleanup-${stamp}.json`)
  writeJsonFile(auditPath, audit)
  plan.notes.push(`Audit log written to ${auditPath}.`)

  return plan
}

// ── public API ─────────────────────────────────────────────────────────

async function createBaseline(client: AppClient, request: BaselineRequest): Promise<BaselineResult> {
  if (!client) throw new ToolFailure('MISSING_ARGUMENT', 'createBaseline requires an AppClient instance.')
  if (!isBaselineKind(request.kind)) {
    throw new ToolFailure(
      'INVALID_ARGUMENT',
      `Unknown baseline kind "${String(request.kind)}". Known kinds: ${Object.keys(BASELINE_SPECS).join(', ')}.`,
    )
  }
  if (config.safety.readOnly) {
    throw new ToolFailure('SAFETY_READ_ONLY', 'This MCP server is running in read-only mode (API_MCP_READ_ONLY=1).')
  }

  const spec = BASELINE_SPECS[request.kind]
  const runId = request.runId?.trim() || newRunId('baseline')
  const prefix = config.safety.testOrgPrefix
  const name = clampName(baselineName(request.kind, runId, prefix, request.suffix))
  const code = baselineCode(request.kind, runId, prefix, request.suffix)
  const slug = baselineSlug(request.kind, runId, request.suffix)
  const warnings: string[] = []

  if (!hasTestMarker(name, prefix) || !hasTestMarker(code, prefix)) {
    throw new ToolFailure(
      'SAFETY_TEST_MARKER_REQUIRED',
      `Baselines must carry the test marker "${prefix}" in their organisation name and code.`,
    )
  }

  await client.ensureSystemSession()

  // 1. Organisation (never a DB insert).
  let tenant: Record<string, unknown>
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/tenants',
      {
        name,
        code,
        slug,
        type: 'central',
        active: true,
        enabled: true,
        allowSubCompanies: false,
        isNonProfit: spec.isNonProfit,
        vatEnabled: spec.vatEnabled,
        configuration: {
          organisationType: spec.organisationType,
          modules: spec.modules,
        },
      },
      { tenantId: null, omitTenantQuery: true, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    tenant = docOf<Record<string, unknown>>(data)
  } catch (error) {
    throw new ToolFailure(
      'CREATE_TENANT_FAILED',
      `Creating the baseline organisation failed (${describeError(error)}).`,
      { hint: 'Pass a fresh runId or suffix; generated codes are unique per run.' },
    )
  }
  const tenantId = idString(tenant?.id)
  if (!tenantId) {
    throw new ToolFailure('CREATE_TENANT_FAILED', 'POST /tenants returned no document id.')
  }
  const tenantLabel = typeof tenant.name === 'string' ? tenant.name : name
  registerCreated({ kind: 'organization', id: tenantId, runId, label: tenantLabel, tenantId })

  // 2. Company-admin user.
  const adminEmail = baselineAdminEmail(runId, request.suffix, request.kind)
  let adminId: string | null = null
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/company-users',
      {
        tenantId: Number(tenantId),
        email: adminEmail,
        name: baselineAdminName(request.kind, runId),
        password: TEST_ADMIN_PASSWORD,
        roles: ['company-admin'],
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    const user = userOf<Record<string, unknown>>(data)
    adminId = idString(user?.id)
    if (adminId) {
      registerCreated({
        kind: 'user',
        id: adminId,
        runId,
        label: adminEmail,
        tenantId,
        meta: { roles: ['company-admin'] },
      })
    }
  } catch (error) {
    warnings.push(`Creating the company-admin user failed (${describeError(error)}).`)
  }

  // 3. Fiscal year.
  const fy = request.fiscalYear ?? {}
  const bsYear = Number.isFinite(Number(fy.bsYear)) ? Number(fy.bsYear) : 2082
  const startDate = fy.startDate ?? '2025-07-17'
  const endDate = fy.endDate ?? '2026-07-16'
  let fiscalYearId: string | null = null
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/fiscal-years',
      {
        bs_year: bsYear,
        label: `${bsYear}-${String((bsYear + 1) % 100).padStart(2, '0')}`,
        startDate,
        endDate,
        status: 'active',
        isActive: true,
        tenant: Number(tenantId),
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    const fiscalYear = docOf<Record<string, unknown>>(data)
    fiscalYearId = idString(fiscalYear?.id)
    if (fiscalYearId) {
      registerCreated({
        kind: 'fiscal-year',
        id: fiscalYearId,
        runId,
        label: `${bsYear}-${String((bsYear + 1) % 100).padStart(2, '0')}`,
        tenantId,
      })
    }
  } catch (error) {
    warnings.push(`Creating the fiscal year failed (${describeError(error)}).`)
  }

  // 4. Chart of accounts (+ semantic resolution).
  if (request.skipChartOfAccounts) {
    warnings.push('Chart-of-accounts seeding skipped by request; resolving existing accounts only.')
  } else {
    const chart = await seedChartOfAccounts(client, tenantId, warnings)
    if (chart.source !== 'none' && chart.source !== 'existing') {
      registerCreated({
        kind: 'fixture',
        id: `chart-${tenantId}`,
        runId,
        label: `Chart of accounts (${chart.source})`,
        tenantId,
        meta: { source: chart.source },
      })
    }
  }
  const accounts = await listTenantAccounts(client, tenantId)
  const resolved = resolveSemanticAccounts(accounts)
  if (accounts.length === 0) {
    warnings.push('No general-ledger accounts were found for the baseline tenant.')
  } else {
    const keys = Object.keys(resolved) as AccountKey[]
    if (keys.length < 8) {
      warnings.push(`Only ${keys.length} of the 17 semantic accounts resolved; seeded payloads may be partial.`)
    }
  }

  // 5. Tax type (VAT when enabled, zero-rated otherwise).
  const taxTypes: BaselineResult['taxTypes'] = []
  try {
    const vatRate = spec.vatEnabled ? 13 : 0
    const taxName = `${prefix} ${spec.vatEnabled ? 'VAT 13%' : 'Exempt 0%'} ${traceToken(runId, request.suffix)}`
    const { data } = await client.post<Record<string, unknown>>(
      '/tax-types',
      {
        code: `VAT${String(vatRate).padStart(2, '0')}-${compactRunId(runId).toUpperCase().slice(-6)}`,
        name: taxName,
        nature: 'additive',
        rate: vatRate,
        active: true,
        tenant: Number(tenantId),
        ...(resolved.vatOutput ? { salesAccount: Number(resolved.vatOutput) } : {}),
        ...(resolved.vatInput ? { purchaseAccount: Number(resolved.vatInput) } : {}),
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    const taxType = docOf<Record<string, unknown>>(data)
    const taxTypeId = idString(taxType?.id)
    if (taxTypeId) {
      taxTypes.push({ id: taxTypeId, name: taxName, rate: vatRate, isVat: spec.vatEnabled })
      registerCreated({ kind: 'tax-type', id: taxTypeId, runId, label: taxName, tenantId, meta: { rate: vatRate } })
    }
  } catch (error) {
    warnings.push(`Creating the tax type failed (${describeError(error)}).`)
  }

  // 6. Parties (customer + supplier).
  let customerId: string | null = null
  let supplierId: string | null = null
  const partySuffix = traceToken(runId, request.suffix)
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/parties',
      {
        type: 'customer',
        name: `${prefix} Customer ${partySuffix}`,
        email: `customer+${partySuffix}@example.test`,
        active: true,
        tenant: Number(tenantId),
        ...(resolved.accountsReceivable ? { receivableAccount: Number(resolved.accountsReceivable) } : {}),
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    customerId = idString(docOf<Record<string, unknown>>(data)?.id)
    if (customerId) {
      registerCreated({ kind: 'party', id: customerId, runId, label: `Customer ${partySuffix}`, tenantId, meta: { type: 'customer' } })
    }
  } catch (error) {
    warnings.push(`Creating the customer party failed (${describeError(error)}).`)
  }
  try {
    const { data } = await client.post<Record<string, unknown>>(
      '/parties',
      {
        type: 'vendor',
        name: `${prefix} Supplier ${partySuffix}`,
        email: `supplier+${partySuffix}@example.test`,
        active: true,
        tenant: Number(tenantId),
        ...(resolved.accountsPayable ? { payableAccount: Number(resolved.accountsPayable) } : {}),
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    supplierId = idString(docOf<Record<string, unknown>>(data)?.id)
    if (supplierId) {
      registerCreated({ kind: 'party', id: supplierId, runId, label: `Supplier ${partySuffix}`, tenantId, meta: { type: 'vendor' } })
    }
  } catch (error) {
    warnings.push(`Creating the supplier party failed (${describeError(error)}).`)
  }

  // 7. Items (only possible when the inventory module is enabled).
  // Verified live: POST /items returns HTTP 403 "The Inventory module is turned
  // off for this company" even for itemType=non-inventory, so profiles without
  // the module skip items entirely instead of emitting two expected failures.
  let trackedItemId: string | null = null
  let serviceItemId: string | null = null
  const itemBase = {
    unit: 'pcs',
    valuationMethod: 'avco',
    salePrice: 1000,
    purchasePrice: 800,
    active: true,
    tenant: Number(tenantId),
    ...(resolved.salesRevenue ? { salesAccount: Number(resolved.salesRevenue) } : {}),
    ...(resolved.purchaseExpense ? { purchaseAccount: Number(resolved.purchaseExpense) } : {}),
  }
  if (!spec.inventory) {
    warnings.push('Items skipped: the app rejects POST /items unless the inventory module is enabled for the company.')
  } else try {
    const { data } = await client.post<Record<string, unknown>>(
      '/items',
      {
        ...itemBase,
        code: `MCP-${compactRunId(runId).toUpperCase().slice(-8)}-TRK`,
        name: `${prefix} Tracked Item ${partySuffix}`,
        itemType: spec.inventory ? 'inventory' : 'non-inventory',
        openingStock: 0,
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    trackedItemId = idString(docOf<Record<string, unknown>>(data)?.id)
    if (trackedItemId) {
      registerCreated({
        kind: 'item',
        id: trackedItemId,
        runId,
        label: `Tracked item ${partySuffix}`,
        tenantId,
        meta: { itemType: spec.inventory ? 'inventory' : 'non-inventory' },
      })
    }
  } catch (error) {
    warnings.push(`Creating the tracked item failed (${describeError(error)}).`)
  }
  if (spec.inventory) try {
    const { data } = await client.post<Record<string, unknown>>(
      '/items',
      {
        ...itemBase,
        code: `MCP-${compactRunId(runId).toUpperCase().slice(-8)}-SVC`,
        name: `${prefix} Service Item ${partySuffix}`,
        itemType: 'non-inventory',
        openingStock: 0,
      },
      { tenantId, timeoutMs: REQUEST_TIMEOUT_MS },
    )
    serviceItemId = idString(docOf<Record<string, unknown>>(data)?.id)
    if (serviceItemId) {
      registerCreated({
        kind: 'item',
        id: serviceItemId,
        runId,
        label: `Service item ${partySuffix}`,
        tenantId,
        meta: { itemType: 'non-inventory' },
      })
    }
  } catch (error) {
    warnings.push(`Creating the service item failed (${describeError(error)}).`)
  }

  // 8. Opening balances through the app workflow.
  let openingBalancesPosted = false
  if (request.skipOpeningBalances) {
    warnings.push('Opening balances skipped by request.')
  } else if (!fiscalYearId) {
    warnings.push('Opening balances skipped: no fiscal year was created.')
  } else {
    const outcome = await seedOpeningBalances(client, tenantId, fiscalYearId, accounts, resolved)
    warnings.push(...outcome.warnings)
    openingBalancesPosted = outcome.posted
    if (outcome.journalId) {
      registerCreated({
        kind: 'journal-entry',
        id: outcome.journalId,
        runId,
        label: `Opening balances journal for ${tenantLabel}`,
        tenantId,
        meta: { source: 'opening-balances/post' },
      })
    }
  }

  const result: BaselineResult = {
    runId,
    kind: request.kind,
    tenantId,
    organization: {
      id: tenantId,
      name: tenantLabel,
      code: typeof tenant.code === 'string' ? tenant.code : code,
      type: typeof tenant.type === 'string' ? tenant.type : 'central',
      isNonProfit: Boolean(tenant.isNonProfit ?? spec.isNonProfit),
      vatEnabled: Boolean(tenant.vatEnabled ?? spec.vatEnabled),
    },
    fiscalYearId,
    accounts: resolved,
    accountGroups: [
      ...new Set(
        accounts
          .map((account) => idString((account as Record<string, unknown>).group))
          .filter((value): value is string => Boolean(value)),
      ),
    ],
    taxTypes,
    parties: { customerId, supplierId },
    items: { trackedItemId, serviceItemId },
    users: { adminEmail: adminId ? adminEmail : null, adminId },
    seeded: { accountCount: accounts.length, openingBalancesPosted },
    warnings,
  }

  saveBaseline(result)
  return result
}

export const testkit: TestkitApi = {
  createBaseline,
  previewCleanup: async (client, request) => buildCleanupPlan(client, { ...request, execute: false }),
  cleanupOrganization: async (client, request) => buildCleanupPlan(client, request),
  listBaselines: () => loadBaselines(),
  baselineSpec: (kind: BaselineKind) => {
    const spec = BASELINE_SPECS[kind]
    if (!spec) throw new ToolFailure('INVALID_ARGUMENT', `Unknown baseline kind "${String(kind)}".`)
    return {
      name: spec.name,
      organisationType: spec.organisationType,
      isNonProfit: spec.isNonProfit,
      vatEnabled: spec.vatEnabled,
      modules: { ...spec.modules },
    }
  },
}

// Re-export the pure helpers that the unit tests exercise.
export {
  BASELINE_SPECS,
  baselineCode,
  baselineName,
  baselineSlug,
  baselineAdminEmail,
  isTestOrganization,
  traceToken,
} from './spec.js'
export { resolveSemanticAccounts, openingBalanceAccounts } from './accounts.js'
export {
  CLEANUP_DELETE_ORDER,
  TENANT_COLLECTIONS,
  evaluateCleanupEligibility,
  evaluateExecutionGuards,
} from './cleanup-plan.js'
