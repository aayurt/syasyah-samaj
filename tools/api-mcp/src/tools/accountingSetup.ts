/**
 * Accounting setup tools: fiscal years, chart of accounts, tax types and
 * opening balances. Every write goes through the app's own endpoints so the
 * accounting rules (fiscal periods, COA initialisation, opening workflow) are
 * applied by the application, not re-implemented here.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { registerCreated } from '../state/registry.js'
import { ok, round2, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import {
  asId,
  assertWritable,
  ensureSystemSession,
  requireId,
  requireNumber,
  requireString,
  resolveFiscalYear,
} from './shared.js'

/** Extract a relationship id from a Payload relationship value. */
export function relationId(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id === undefined || id === null ? null : String(id)
  }
  return String(value)
}

/**
 * Keep only rows that belong to `tenantId` (tenant-less rows are retained as a
 * shared-template fallback). Some collections leak the whole installation to a
 * super-admin session even when `?tenant=` is supplied, so tools that resolve
 * relationships must scope client-side.
 */
export function scopeToTenant<T extends { tenant?: unknown }>(rows: T[], tenantId: string | number): T[] {
  const wanted = String(tenantId)
  const scoped = rows.filter((row) => relationId(row.tenant) === wanted)
  return scoped.length > 0 ? scoped : rows.filter((row) => relationId(row.tenant) === null)
}

/** Payload relationship fields expect numeric ids, not stringified ids. */
function asNumericId(value: string): string | number {
  return /^\d+$/.test(value) ? Number(value) : value
}

const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as [string, ...string[]]
const NORMAL_BALANCES = ['debit', 'credit'] as [string, ...string[]]
const TAX_NATURES = ['additive', 'inclusive', 'withholding'] as [string, ...string[]]
const FY_STATUS = ['active', 'open', 'closed'] as [string, ...string[]]

interface AccountDoc {
  id: string | number
  code?: string
  name?: string
  type?: string
  class?: string | null
  group?: unknown
  parent?: unknown
  statementSection?: string | null
  financialStatement?: string | null
  postingAllowed?: boolean
  active?: boolean
  tenant?: unknown
}

interface GroupDoc {
  id: string | number
  code?: string
  name?: string
  type?: string
  parent?: unknown
}

/** Derive the standard Nepali fiscal-year AD range from a BS year (approx.). */
export function fiscalYearRange(bsYear: number): { startDate: string; endDate: string } {
  return {
    startDate: `${bsYear + 56}-07-17`,
    endDate: `${bsYear + 57}-07-16`,
  }
}

/**
 * All chart-of-account rows for a tenant (bounded, paginated).
 *
 * The app's `/gl-accounts` collection is not reliably tenant-scoped through
 * the `?tenant=` query parameter (a super-admin session can receive the whole
 * installation's chart), yet journal entries reject accounts that belong to a
 * different company. Scope client-side so postings always use this tenant's
 * own chart; keep tenant-less rows as a fallback for shared templates.
 */
export async function loadAccounts(tenantId: string | number): Promise<AccountDoc[]> {
  const docs = await api.listAll<AccountDoc>('gl-accounts', { tenantId, limit: 200 })
  return scopeToTenant(docs, tenantId)
}

export async function loadAccountGroups(tenantId: string | number): Promise<GroupDoc[]> {
  return api.listAll<GroupDoc>('account-groups', { tenantId, limit: 200 })
}

/**
 * Resolve accounts by code or name. Returns a map keyed by the requested
 * reference and a list of unresolved references.
 */
export async function resolveAccounts(
  tenantId: string | number,
  refs: string[],
  accounts?: AccountDoc[],
): Promise<{ resolved: Map<string, AccountDoc>; missing: string[] }> {
  const all = accounts ?? (await loadAccounts(tenantId))
  const byCode = new Map<string, AccountDoc>()
  const byName = new Map<string, AccountDoc>()
  for (const account of all) {
    if (account.code) byCode.set(String(account.code).toUpperCase(), account)
    if (account.name) byName.set(String(account.name).toLowerCase(), account)
  }
  const resolved = new Map<string, AccountDoc>()
  const missing: string[] = []
  for (const ref of refs) {
    const found = byCode.get(ref.toUpperCase()) ?? byName.get(ref.toLowerCase())
    if (found) resolved.set(ref, found)
    else missing.push(ref)
  }
  return { resolved, missing }
}

function accountSummary(doc: AccountDoc): Record<string, unknown> {
  return {
    id: asId(doc.id),
    code: doc.code ?? null,
    name: doc.name ?? null,
    type: doc.type ?? null,
    class: doc.class ?? null,
    groupId: asId(doc.group),
    parentId: asId(doc.parent),
    active: doc.active !== false,
    postingAllowed: doc.postingAllowed !== false,
  }
}

export function registerAccountingSetupTools(server: ToolRegister): void {
  /* ── setup_fiscal_year ────────────────────────────────────────────── */
  server(
    {
      name: 'setup_fiscal_year',
      title: 'Create fiscal year',
      description:
        'Create a fiscal year (accounting period) for an organization. Provide explicit start/end dates (preferred) or a BS year, from which the standard Nepali FY range is derived. Optionally make it the single active working year.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        bsYear: z.number().int().min(2000).max(2090).optional().describe('Bikram Sambat year, e.g. 2082'),
        startDate: z.string().optional().describe('AD start date YYYY-MM-DD (preferred)'),
        endDate: z.string().optional().describe('AD end date YYYY-MM-DD (preferred)'),
        label: z.string().optional(),
        status: z.enum(FY_STATUS).optional().describe('active = working year, open = non-working, closed = read-only'),
        makeActive: z.boolean().optional().describe('Shorthand for status=active'),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      let bsYear = args.bsYear !== undefined ? requireNumber(args.bsYear, 'bsYear') : undefined
      let { startDate, endDate } = args
      if (bsYear !== undefined && (!startDate || !endDate)) {
        const derived = fiscalYearRange(Math.trunc(bsYear))
        startDate = startDate ?? derived.startDate
        endDate = endDate ?? derived.endDate
      }
      if (!startDate || !endDate) {
        throw new Error('Provide startDate/endDate, or a bsYear to derive the standard Nepali fiscal year.')
      }
      const status = args.makeActive ? 'active' : (args.status ?? 'open')
      // The app's fallback (AD year − 56) is not a real Bikram Sambat year, so
      // derive the standard Shrawan-based BS year (e.g. 2026 AD → 2083 BS)
      // whenever the caller supplied only AD dates.
      if (bsYear === undefined && startDate) {
        const start = new Date(`${startDate}T00:00:00`)
        if (!Number.isNaN(start.getTime())) {
          const year = start.getMonth() > 6 || (start.getMonth() === 6 && start.getDate() >= 17) ? start.getFullYear() : start.getFullYear() - 1
          const derivedBsYear = year + 57
          if (derivedBsYear >= 2000 && derivedBsYear <= 2090) {
            bsYear = derivedBsYear
          }
        }
      }

      // If another year is already active, deactivate it explicitly first so
      // the app's single-active-year rule cannot silently reject the create.
      if (status === 'active') {
        const existing = await api.find<Record<string, unknown>>(
          'fiscal-years',
          { tenant: { equals: tenantId }, status: { equals: 'active' } },
          { tenantId, limit: 10 },
        )
        for (const doc of existing) {
          await api
            .patch(`/fiscal-years/${asId(doc.id)}`, { status: 'open' }, { tenantId })
            .catch(() => undefined)
        }
      }

      const tenantNumeric = /^\d+$/.test(tenantId) ? Number(tenantId) : tenantId
      const body: Record<string, unknown> = { tenant: tenantNumeric, startDate, endDate, status }
      if (bsYear !== undefined) body.bs_year = Math.trunc(bsYear)
      if (args.label) body.label = requireString(args.label, 'label')

      const { data } = await api.post<Record<string, unknown>>('/fiscal-years', body, { tenantId })
      const id = asId(data.id) ?? ''
      registerCreated({
        kind: 'fiscal-year',
        id,
        label: String(data.label ?? args.label ?? ''),
        tenantId,
        meta: { bsYear: data.bs_year ?? bsYear, status: data.status },
      })

      const spanDays = Math.round(
        (new Date(String(data.endDate ?? endDate)).getTime() - new Date(String(data.startDate ?? startDate)).getTime()) /
          86_400_000,
      )
      return ok(
        'setup_fiscal_year',
        {
          id,
          label: data.label ?? null,
          bsYear: data.bs_year ?? bsYear ?? null,
          startDate: data.startDate ?? startDate,
          endDate: data.endDate ?? endDate,
          status: data.status ?? status,
          spanDays,
          derivedDates: bsYear !== undefined && (!args.startDate || !args.endDate),
        },
        {
          checks: [
            {
              name: 'FY-CREATED',
              passed: Boolean(id),
              expected: 'fiscal year record',
              actual: `id=${id} label=${data.label ?? 'n/a'}`,
              severity: 'high',
            },
            {
              name: 'FY-SPAN',
              passed: spanDays >= 300 && spanDays <= 400,
              expected: '~365 days',
              actual: `${spanDays} days`,
              severity: spanDays >= 300 && spanDays <= 400 ? 'info' : 'high',
              note: 'Nepal fiscal years run Shrawan 1 → Ashad end (~365 days).',
            },
            {
              name: 'FY-STATUS',
              passed: data.status === status,
              expected: status,
              actual: data.status,
              severity: 'medium',
            },
          ],
        },
      )
    },
  )

  /* ── list_fiscal_years ───────────────────────────────────────────── */
  server(
    {
      name: 'list_fiscal_years',
      title: 'List fiscal years',
      description: 'List fiscal years for an organization, including their BS identity and current status.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
      },
      readOnly: true,
    },
    async ({ tenantId }): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const resolvedTenant = requireId(tenantId, 'tenantId')
      const docs = await api.listAll<Record<string, unknown>>('fiscal-years', {
        tenantId: resolvedTenant,
        limit: 100,
        query: { tenant: { equals: resolvedTenant }, sort: 'startDate' },
      })
      return ok('list_fiscal_years', {
        fiscalYears: docs.map((doc) => ({
          id: asId(doc.id),
          label: doc.label ?? null,
          bsYear: doc.bs_year ?? null,
          startDate: doc.startDate ?? null,
          endDate: doc.endDate ?? null,
          status: doc.status ?? null,
        })),
      })
    },
  )

  /* ── close_fiscal_year ───────────────────────────────────────────── */
  server(
    {
      name: 'close_fiscal_year',
      title: 'Close fiscal year',
      description:
        'Close a fiscal year. The app carries balance-sheet balances forward as the next year opening balances and zeroes income/expense accounts; a successor fiscal year (BS year + 1) must already exist. Requires the same role rules as the UI.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYearId = requireId(args.fiscalYearId, 'fiscalYearId')
      const { data } = await api.post<Record<string, unknown>>(
        `/fiscal-years/${fiscalYearId}/close`,
        {},
        { tenantId },
      )
      const fy = await api.get<Record<string, unknown>>(`/fiscal-years/${fiscalYearId}`, { tenantId })
      return ok(
        'close_fiscal_year',
        { fiscalYearId, result: data, status: fy.data.status ?? null },
        {
          checks: [
            {
              name: 'FY-CLOSED',
              passed: fy.data.status === 'closed',
              expected: 'closed',
              actual: fy.data.status ?? null,
              severity: 'high',
            },
          ],
        },
      )
    },
  )

  /* ── setup_chart_of_accounts ─────────────────────────────────────── */
  server(
    {
      name: 'setup_chart_of_accounts',
      title: 'Seed chart of accounts',
      description:
        'Initialise the standard chart of accounts + account groups for an organization using the app\'s idempotent initialiser. Safe to call repeatedly; returns counts of created/skipped accounts and groups.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        mode: z.enum(['initialize-chart', 'seed-defaults', 'both']).optional(),
      },
      destructive: true,
      idempotent: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const mode = args.mode ?? 'both'
      const attempts: Array<Record<string, unknown>> = []
      const endpoints =
        mode === 'both' ? ['/gl-accounts/initialize-chart', '/gl-accounts/seed-defaults'] : [`/gl-accounts/${mode}`]
      for (const endpoint of endpoints) {
        try {
          const { data } = await api.post<Record<string, unknown>>(endpoint, { tenant: asNumericId(tenantId) }, { tenantId })
          attempts.push({ endpoint, ok: true, result: data })
        } catch (error) {
          attempts.push({ endpoint, ok: false, error: String((error as Error)?.message ?? error) })
        }
      }

      const [groups, accounts] = await Promise.all([loadAccountGroups(tenantId), loadAccounts(tenantId)])
      const byType: Record<string, number> = {}
      for (const account of accounts) {
        const key = String(account.type ?? 'unknown')
        byType[key] = (byType[key] ?? 0) + 1
      }
      const requiredTypes = ['asset', 'liability', 'equity', 'income', 'expense']
      const missingTypes = requiredTypes.filter((t) => !byType[t])
      return ok(
        'setup_chart_of_accounts',
        {
          tenantId,
          attempts,
          accountGroups: groups.length,
          accounts: accounts.length,
          accountsByType: byType,
          missingTypes,
        },
        {
          checks: [
            {
              name: 'COA-ACCOUNTS-SEEDED',
              passed: accounts.length > 0,
              expected: '> 0 accounts',
              actual: accounts.length,
              severity: 'high',
            },
            {
              name: 'COA-GROUPS-SEEDED',
              passed: groups.length > 0,
              expected: '> 0 account groups',
              actual: groups.length,
              severity: 'high',
            },
            {
              name: 'COA-TYPES-COVERED',
              passed: missingTypes.length === 0,
              expected: 'asset, liability, equity, income, expense',
              actual: byType,
              severity: missingTypes.length === 0 ? 'info' : 'low',
              note: missingTypes.length ? `Missing account types: ${missingTypes.join(', ')}` : undefined,
            },
          ],
        },
      )
    },
  )

  /* ── create_account_groups ───────────────────────────────────────── */
  server(
    {
      name: 'create_account_groups',
      title: 'Create account groups',
      description:
        'Create account groups (COA hierarchy) for an organization. Use this only for custom charts or gaps; the standard chart is seeded via setup_chart_of_accounts.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        groups: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            type: z.enum(ACCOUNT_TYPES),
            parentCode: z.string().optional(),
            description: z.string().optional(),
            sortOrder: z.number().optional(),
          }),
        ),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const existing = await loadAccountGroups(tenantId)
      const byCode = new Map(existing.map((group) => [String(group.code ?? '').toUpperCase(), group]))
      const created: Array<Record<string, unknown>> = []
      const errors: Array<Record<string, unknown>> = []

      for (const spec of args.groups ?? []) {
        const code = spec.code.toUpperCase()
        const existingGroup = byCode.get(code)
        if (existingGroup) {
          created.push({ ...accountSummary(existingGroup as never), skipped: true })
          continue
        }
        const parent = spec.parentCode ? byCode.get(spec.parentCode.toUpperCase()) : undefined
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/account-groups',
            {
              tenant: asNumericId(tenantId),
              code: spec.code,
              name: spec.name,
              type: spec.type,
              ...(parent ? { parent: asNumericId(asId(parent.id) ?? '') } : {}),
              ...(spec.description ? { description: spec.description } : {}),
              ...(spec.sortOrder !== undefined ? { sortOrder: spec.sortOrder } : {}),
            },
            { tenantId },
          )
          const id = asId(data.id) ?? ''
          byCode.set(code, data as unknown as GroupDoc)
          registerCreated({ kind: 'account-group', id, label: spec.name, tenantId })
          created.push({ id, code: spec.code, name: spec.name, type: spec.type, created: true })
        } catch (error) {
          errors.push({ code: spec.code, error: String((error as Error)?.message ?? error) })
        }
      }
      return ok(
        'create_account_groups',
        { tenantId, created, errors },
        {
          checks: [
            {
              name: 'ACCOUNT-GROUPS-CREATED',
              passed: errors.length === 0,
              expected: `${args.groups?.length ?? 0} groups without errors`,
              actual: { created: created.length, errors: errors.length },
              severity: errors.length === 0 ? 'info' : 'medium',
            },
          ],
        },
      )
    },
  )

  /* ── create_accounts ─────────────────────────────────────────────── */
  server(
    {
      name: 'create_accounts',
      title: 'Create GL accounts',
      description:
        'Create general-ledger accounts for an organization. Group and parent can be referenced by code or name. Use this for custom accounts on top of the seeded standard chart.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        accounts: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            type: z.enum(ACCOUNT_TYPES),
            class: z.enum(['cash', 'bank', 'other']).optional(),
            groupCode: z.string().optional(),
            parentCode: z.string().optional(),
            normalBalance: z.enum(NORMAL_BALANCES).optional(),
            statementSection: z.string().optional(),
            financialStatement: z.enum(['balance-sheet', 'income-statement']).optional(),
            postingAllowed: z.boolean().optional(),
            active: z.boolean().optional(),
          }),
        ),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const [accounts, groups] = await Promise.all([loadAccounts(tenantId), loadAccountGroups(tenantId)])
      const accountsByCode = new Map(accounts.map((a) => [String(a.code ?? '').toUpperCase(), a]))
      const groupsByRef = new Map<string, GroupDoc>()
      for (const group of groups) {
        if (group.code) groupsByRef.set(String(group.code).toUpperCase(), group)
        if (group.name) groupsByRef.set(String(group.name).toLowerCase(), group)
      }

      const created: Array<Record<string, unknown>> = []
      const skipped: Array<Record<string, unknown>> = []
      const errors: Array<Record<string, unknown>> = []

      for (const spec of args.accounts ?? []) {
        if (accountsByCode.has(spec.code.toUpperCase())) {
          skipped.push({ code: spec.code, reason: 'account code already exists' })
          continue
        }
        const group = spec.groupCode
          ? groupsByRef.get(spec.groupCode.toUpperCase()) ?? groupsByRef.get(spec.groupCode.toLowerCase())
          : undefined
        const parent = spec.parentCode ? accountsByCode.get(spec.parentCode.toUpperCase()) : undefined
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/gl-accounts',
            {
              tenant: asNumericId(tenantId),
              code: spec.code,
              name: spec.name,
              type: spec.type,
              ...(spec.class ? { class: spec.class } : {}),
              ...(group ? { group: asNumericId(asId(group.id) ?? '') } : {}),
              ...(parent ? { parent: asNumericId(asId(parent.id) ?? '') } : {}),
              ...(spec.normalBalance ? { normalBalance: spec.normalBalance } : {}),
              ...(spec.statementSection ? { statementSection: spec.statementSection } : {}),
              ...(spec.financialStatement ? { financialStatement: spec.financialStatement } : {}),
              ...(spec.postingAllowed !== undefined ? { postingAllowed: spec.postingAllowed } : {}),
              ...(spec.active !== undefined ? { active: spec.active } : {}),
            },
            { tenantId },
          )
          const id = asId(data.id) ?? ''
          registerCreated({ kind: 'gl-account', id, label: `${spec.code} ${spec.name}`, tenantId })
          created.push({ id, code: spec.code, name: spec.name, type: spec.type })
          accountsByCode.set(spec.code.toUpperCase(), data as unknown as AccountDoc)
        } catch (error) {
          errors.push({ code: spec.code, error: String((error as Error)?.message ?? error) })
        }
      }
      return ok(
        'create_accounts',
        { tenantId, created, skipped, errors },
        {
          checks: [
            {
              name: 'ACCOUNTS-CREATED',
              passed: errors.length === 0 && created.length > 0,
              expected: `${args.accounts?.length ?? 0} accounts`,
              actual: { created: created.length, skipped: skipped.length, errors: errors.length },
              severity: errors.length === 0 ? 'info' : 'high',
            },
          ],
        },
      )
    },
  )

  /* ── create_tax_types ────────────────────────────────────────────── */
  server(
    {
      name: 'create_tax_types',
      title: 'Create tax types',
      description:
        'Create tax types (VAT/TDS) for an organization, optionally linking output/input ledger accounts by code. VAT is only charged on sales by non-profit organisations when vatEnabled is on; profit organisations always charge it.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        taxTypes: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            rate: z.number().min(0).max(100),
            nature: z.enum(TAX_NATURES).optional(),
            salesAccountCode: z.string().optional(),
            purchaseAccountCode: z.string().optional(),
            active: z.boolean().optional(),
          }),
        ),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const accounts = await loadAccounts(tenantId)
      const byCode = new Map(accounts.map((a) => [String(a.code ?? '').toUpperCase(), a]))
      const existing = scopeToTenant(
        await api.listAll<Record<string, unknown>>('tax-types', { tenantId, limit: 200 }),
        tenantId,
      )
      const existingCodes = new Set(existing.map((t) => String(t.code ?? '').toUpperCase()))

      const created: Array<Record<string, unknown>> = []
      const skipped: Array<Record<string, unknown>> = []
      const errors: Array<Record<string, unknown>> = []
      for (const spec of args.taxTypes ?? []) {
        if (existingCodes.has(spec.code.toUpperCase())) {
          skipped.push({ code: spec.code, reason: 'tax code already exists' })
          continue
        }
        const sales = spec.salesAccountCode ? byCode.get(spec.salesAccountCode.toUpperCase()) : undefined
        const purchase = spec.purchaseAccountCode ? byCode.get(spec.purchaseAccountCode.toUpperCase()) : undefined
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/tax-types',
            {
              tenant: asNumericId(tenantId),
              code: spec.code,
              name: spec.name,
              rate: spec.rate,
              nature: spec.nature ?? 'additive',
              ...(sales ? { salesAccount: asNumericId(asId(sales.id) ?? '') } : {}),
              ...(purchase ? { purchaseAccount: asNumericId(asId(purchase.id) ?? '') } : {}),
              ...(spec.active !== undefined ? { active: spec.active } : {}),
            },
            { tenantId },
          )
          const id = asId(data.id) ?? ''
          registerCreated({ kind: 'tax-type', id, label: `${spec.code} ${spec.name}`, tenantId })
          created.push({ id, code: spec.code, name: spec.name, rate: spec.rate, nature: data.nature ?? spec.nature })
        } catch (error) {
          errors.push({ code: spec.code, error: String((error as Error)?.message ?? error) })
        }
      }
      return ok(
        'create_tax_types',
        { tenantId, created, skipped, errors },
        {
          checks: [
            {
              name: 'TAX-TYPES-CREATED',
              passed: errors.length === 0,
              expected: `${args.taxTypes?.length ?? 0} tax types`,
              actual: { created: created.length, skipped: skipped.length, errors: errors.length },
              severity: errors.length === 0 ? 'info' : 'medium',
            },
          ],
        },
      )
    },
  )

  /* ── save_opening_balances ───────────────────────────────────────── */
  server(
    {
      name: 'save_opening_balances',
      title: 'Save and post opening balances',
      description:
        'Save opening balances for a fiscal year as drafts via the wizard endpoint, then optionally approve and post them (which creates a balanced opening journal entry). Amounts are debit-positive (negative = credit).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
        balances: z
          .array(
            z.object({
              accountCode: z.string().optional(),
              accountId: z.union([z.string(), z.number()]).optional(),
              amount: z.number(),
            }),
          )
          .describe('Opening amounts per account; debit-positive'),
        approve: z.boolean().optional().describe('Approve the draft batch (default true)'),
        post: z.boolean().optional().describe('Post approved balances to the journal (default true)'),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const fiscalYearId = asId(fiscalYear.id) ?? ''

      const accounts = await loadAccounts(tenantId)
      const byId = new Map(accounts.map((a) => [asId(a.id) ?? '', a]))
      const byCode = new Map(accounts.map((a) => [String(a.code ?? '').toUpperCase(), a]))
      const rows: Array<{ account: string; amount: number }> = []
      const unresolved: string[] = []
      for (const balance of args.balances ?? []) {
        let accountId = balance.accountId !== undefined ? requireId(balance.accountId, 'accountId') : undefined
        if (!accountId && balance.accountCode) {
          const match = byCode.get(balance.accountCode.toUpperCase())
          accountId = asId(match?.id) ?? undefined
        }
        if (!accountId || !byId.has(accountId)) {
          unresolved.push(balance.accountCode ?? String(balance.accountId ?? 'unknown'))
          continue
        }
        rows.push({ account: accountId, amount: round2(balance.amount) })
      }

      const total = round2(rows.reduce((sum, row) => sum + row.amount, 0))
      const results: Record<string, unknown> = {}
      let saveOk = false
      if (rows.length > 0) {
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/opening-balances/save-wizard',
            { tenant: asNumericId(tenantId), fiscalYear: Number(fiscalYearId), balances: rows, confirmReplace: true },
            { tenantId },
          )
          results.save = data
          saveOk = true
        } catch (error) {
          results.save = { error: String((error as Error)?.message ?? error) }
        }
      }

      let approveOk = false
      if (saveOk && args.approve !== false) {
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/opening-balances/approve',
            { tenant: asNumericId(tenantId), fiscalYear: Number(fiscalYearId) },
            { tenantId },
          )
          results.approve = data
          approveOk = true
        } catch (error) {
          results.approve = { error: String((error as Error)?.message ?? error) }
        }
      }

      let postOk = false
      if (approveOk && args.post !== false) {
        try {
          const { data } = await api.post<Record<string, unknown>>(
            '/opening-balances/post',
            { tenant: asNumericId(tenantId), fiscalYear: Number(fiscalYearId) },
            { tenantId },
          )
          results.post = data
          postOk = true
        } catch (error) {
          results.post = { error: String((error as Error)?.message ?? error) }
        }
      }

      const saved = await api
        .get<{ docs?: Array<Record<string, unknown>>; total?: number }>('/opening-balances/for-year', {
          query: { tenant: asNumericId(tenantId), fiscalYear: fiscalYearId },
          tenantId,
        })
        .then((r) => r.data)
        .catch(() => null)

      return ok(
        'save_opening_balances',
        {
          tenantId,
          fiscalYearId,
          entries: rows.length,
          debitPositiveTotal: total,
          unresolved,
          steps: results,
          openingBalances: saved,
        },
        {
          checks: [
            {
              name: 'OB-SAVED',
              passed: saveOk,
              expected: 'draft opening balances saved',
              actual: saveOk ? 'saved' : results.save,
              severity: 'high',
            },
            {
              name: 'OB-BALANCED-INPUT',
              passed: Math.abs(total) <= 0.01,
              expected: 0,
              actual: total,
              severity: 'critical',
              note: 'Debit-positive opening balances must net to zero for a balanced opening journal entry.',
            },
            {
              name: 'OB-POSTED',
              passed: args.post === false ? true : postOk,
              expected: args.post === false ? 'posting skipped' : 'posted to journal',
              actual: postOk ? 'posted' : results.post,
              severity: postOk || args.post === false ? 'info' : 'high',
            },
            {
              name: 'OB-ACCOUNTS-RESOLVED',
              passed: unresolved.length === 0,
              expected: 'all referenced accounts exist',
              actual: unresolved,
              severity: unresolved.length === 0 ? 'info' : 'high',
            },
          ],
        },
      )
    },
  )

  /* ── get_opening_balances ────────────────────────────────────────── */
  server(
    {
      name: 'get_opening_balances',
      title: 'Get opening balances',
      description: 'Fetch the opening-balance rows (status, posted journal link) for a fiscal year.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const { data } = await api.get<Record<string, unknown>>('/opening-balances/for-year', {
        query: { tenant: tenantId, fiscalYear: asId(fiscalYear.id) ?? '' },
        tenantId,
      })
      return ok('get_opening_balances', { tenantId, fiscalYearId: asId(fiscalYear.id), data })
    },
  )

  /* ── post_opening_balances ───────────────────────────────────────── */
  server(
    {
      name: 'post_opening_balances',
      title: 'Approve and post opening balances',
      description:
        'Approve all draft opening-balance rows for a fiscal year and post them atomically, creating the opening journal entry. Used after closing a year, whose carry-forward rows are written as drafts.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]),
        autoApprove: z.boolean().optional().describe('Approve draft rows first (default true).'),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYearId = asNumericId(requireId(args.fiscalYearId, 'fiscalYearId'))
      const autoApprove = args.autoApprove !== false
      const before = await api.get<Record<string, unknown>>('/opening-balances/for-year', {
        query: { tenant: tenantId, fiscalYear: String(fiscalYearId) },
        tenantId,
      })
      const beforeDocs = Array.isArray((before.data as Record<string, unknown>)?.docs)
        ? ((before.data as Record<string, unknown>).docs as Array<Record<string, unknown>>)
        : []
      const draftCount = beforeDocs.filter((doc) => String(doc.status ?? '') === 'draft').length

      let approved: Record<string, unknown> | null = null
      let approveError: string | null = null
      if (autoApprove && draftCount > 0) {
        try {
          const response = await api.post<Record<string, unknown>>(
            '/opening-balances/approve',
            { tenant: asNumericId(tenantId), fiscalYear: fiscalYearId },
            { tenantId },
          )
          approved = response.data
        } catch (error) {
          approveError = String((error as Error)?.message ?? error)
        }
      }

      let posted: Record<string, unknown> | null = null
      let postError: string | null = null
      try {
        const response = await api.post<Record<string, unknown>>(
          '/opening-balances/post',
          { tenant: asNumericId(tenantId), fiscalYear: fiscalYearId },
          { tenantId },
        )
        posted = response.data
      } catch (error) {
        postError = String((error as Error)?.message ?? error)
      }

      const after = await api.get<Record<string, unknown>>('/opening-balances/for-year', {
        query: { tenant: tenantId, fiscalYear: String(fiscalYearId) },
        tenantId,
      })
      const afterDocs = Array.isArray((after.data as Record<string, unknown>)?.docs)
        ? ((after.data as Record<string, unknown>).docs as Array<Record<string, unknown>>)
        : []
      const postedCount = afterDocs.filter((doc) => String(doc.status ?? '') === 'posted').length
      return ok(
        'post_opening_balances',
        {
          fiscalYearId: String(fiscalYearId),
          draftCount,
          approved,
          approveError,
          posted,
          postError,
          postedCount,
          totalRows: afterDocs.length,
        },
        {
          checks: [
            {
              name: 'OB-POSTED',
              passed: postedCount > 0 && postError === null,
              expected: 'all opening-balance rows posted with one opening journal entry',
              actual: { postedCount, totalRows: afterDocs.length, postError },
              severity: 'critical',
            },
          ],
        },
      )
    },
  )
}
