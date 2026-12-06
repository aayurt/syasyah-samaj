import { scopedCreate, scopedDelete, scopedRead, scopedUpdate } from '@/access/tenantScoped'
import { isBillingUser, resolveScopedTenant } from '@/access/tenantScoped'
import type { CollectionConfig } from 'payload'
import { assignTenant } from '@/utilities/tenantScope'
import { resolveAccountingEntityId } from '@/utilities/accountingEntity'
import { extractID } from '@/utilities/extractID'
import { initializeChart } from '@/utilities/defaultChartOfAccounts'
import { revalidateMappingsForAccount } from '@/utilities/accountMappingValidation'
import { accountTypeOptions } from '../AccountGroups'
import { validateAccountData } from '@/utilities/accountingValidation'
import {
  PROTECTED_ACCOUNT_FIELDS,
  assertAccountDeletable,
  assertAccountUpdateAllowed,
  collectAccountReferences,
  defaultMappingLabels,
  hasAccountingActivity,
  isSystemAccount,
} from '@/utilities/accountIntegrity'
import { sumPostedByAccount } from '@/utilities/journalSums'
import { resolveReportPeriod } from '@/utilities/fiscalPeriod'
import {
  SECTION_META,
  STATEMENT_SECTIONS,
  statementSectionOptions,
  validateSectionForStatement,
} from '@/utilities/statementSections'
import {
  applyStatementSectionBackfill,
  planStatementSectionBackfill,
} from '@/utilities/statementClassification'
import { round2, toNum } from '@/utilities/journalValidation'
import { paginate, parsePagination } from '@/utilities/pagination'
import {
  idOf,
  resolveOpeningAmounts,
  summarizeOpeningPositions,
  type OpeningPositionSummary,
} from '@/utilities/openingPositions'
import { parse } from 'csv-parse/sync'
import * as XLSX from 'xlsx'

/**
 * Page through a Payload find() so a report never understates because a single
 * page was truncated.
 */
async function fetchAllPaged(
  payload: any,
  collection: string,
  where: any,
  limit = 500,
): Promise<any[]> {
  const docs: any[] = []
  let page = 1
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await payload.find({
      collection,
      where,
      limit,
      page,
      depth: 0,
      overrideAccess: true,
    })
    docs.push(...((res?.docs as any[]) || []))
    if (!res?.hasNextPage) break
    page += 1
    if (page > 200) break // hard safety cap: 100k rows
  }
  return docs
}

/** Validate account data: no self-parent, no parent cycle, unique code within
 * tenant.
 *
 * Cycles are walked up the parent chain and bounded at 50 hops. Codes must be
 * unique per tenant (excluding the account being edited).
 *
 * Field-level rules (blank name, duplicate code, invalid type, incompatible
 * child type, parent-company mismatch, deletion restrictions) are delegated
 * to the centralized accountingValidation service.
 *
 * ponytail: posting to an account that has children is not yet rejected here;
 * add a posting-time check (account has descendants) when headings are seeded.
 */
const validateAccount = async ({
  data,
  req,
  originalDoc,
}: {
  data?: any
  req?: any
  originalDoc?: any
}) => {
  // Phase 5.3.1 — the administrative classification backfill writes one
  // nullable presentation field and must not be blocked by unrelated legacy
  // defects on the same row (e.g. cross-tenant parent links). Normal writes
  // still run the full validation.
  if (req?.context?.phase531ClassificationBackfill) return data
  const id = data?.id ?? originalDoc?.id
  const tenant = data?.tenant ?? originalDoc?.tenant

  // Gather context for field-level validation.
  let existingCodes: string[] = []
  let parentType: string | undefined
  let parentTenant: number | undefined

  if (req?.payload) {
    // Existing codes in this tenant (excluding the account being edited).
    const codeRes = await req.payload.find({
      collection: 'gl-accounts',
      where: {
        and: [{ tenant: { equals: tenant } }, ...(id ? [{ id: { not_equals: id } }] : [])],
      },
      limit: 1000,
      depth: 0,
      overrideAccess: true,
    })
    existingCodes = (codeRes.docs as any[]).map((d) => String(d.code))

    // Resolve parent type + tenant for compatibility checks.
    if (data?.parent) {
      const parent = await req.payload.findByID({
        collection: 'gl-accounts',
        id: data.parent,
        depth: 0,
        overrideAccess: true,
      })
      if (parent) {
        parentType = (parent as any).type
        parentTenant = (parent as any).tenant
      }
    }
  }

  // Field-level validation via the centralized service.
  const fieldResult = validateAccountData({
    data,
    existingCodes,
    parentId: data?.parent ?? null,
    parentType,
    parentTenant,
    tenant,
  })
  const fieldErrors = fieldResult.issues.filter((i) => i.severity === 'error')
  if (fieldErrors.length > 0) {
    throw new Error(fieldErrors.map((i) => i.message).join(' '))
  }

  // An account cannot be its own parent.
  if (data?.parent != null && id != null && data.parent === id) {
    throw new Error('An account cannot be its own parent.')
  }

  // Detect parent cycles: walk up the chain, bounded.
  if (data?.parent && req?.payload) {
    const seen = new Set<string | number>(id ? [id] : [])
    let cursor = data.parent
    let hops = 0
    while (cursor != null && hops < 50) {
      if (cursor === id || seen.has(cursor)) {
        throw new Error('Circular parent relationship detected.')
      }
      seen.add(cursor)
      const parent = await req.payload.findByID({
        collection: 'gl-accounts',
        id: cursor,
        depth: 0,
        overrideAccess: true,
      })
      cursor = parent?.parent
      hops++
    }
  }

  // Auto-compute hierarchy level from parent chain.
  if (data?.parent && req?.payload) {
    const parent = await req.payload.findByID({
      collection: 'gl-accounts',
      id: data.parent,
      depth: 0,
      overrideAccess: true,
    })
    data.level = Number((parent as any)?.level ?? 0) + 1
  } else if (data?.level == null) {
    data.level = 0
  }

  return data
}

export const Accounts: CollectionConfig = {
  // NB: slug 'accounts' is taken by the better-auth plugin's account collection.
  slug: 'gl-accounts',
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    defaultColumns: ['code', 'name', 'group', 'type', 'class', 'openingBalance', 'active'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  // Account codes are unique per legal entity, never globally. Postgres
  // enforces it so two concurrent creates cannot slip past the hook check.
  indexes: [
    {
      fields: ['tenant', 'code'],
      unique: true,
    },
  ],
  endpoints: [
    {
      // Stable taxonomy for the account form: section metadata, types,
      // classes, normal balances, closing roles, and write-protection rules.
      // No tenant data is returned.
      path: '/meta',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        return Response.json({
          sections: STATEMENT_SECTIONS,
          sectionMeta: SECTION_META,
          types: ['asset', 'liability', 'equity', 'income', 'expense'],
          classes: ['cash', 'bank', 'other'],
          normalBalances: ['debit', 'credit'],
          closingRoles: ['none', 'retained_earnings', 'accumulated_fund'],
          protectedFields: PROTECTED_ACCOUNT_FIELDS,
          warningCodes: [
            { code: 'ACCT-008', message: 'Normal balance is unusual for the account type.' },
            { code: 'ACCT-011', message: 'Account has activity; identity fields are locked.' },
            {
              code: 'MAPPING-SCOPE',
              message: 'A mapping points at a template from another parent entity.',
            },
            {
              code: 'CLASSIFICATION-UNRESOLVED',
              message: 'Neither the account nor its template has a statement section.',
            },
          ],
        })
      },
    },
    {
      // Delete/update eligibility for one account. Tenant-scoped: an illaka
      // user can only inspect an account in their own company; central roles
      // can inspect any account.
      path: '/:id/integrity',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string | undefined
        if (!id) return Response.json({ error: 'Account id is required.' }, { status: 400 })
        let account: any
        try {
          account = await req.payload.findByID({
            collection: 'gl-accounts',
            id,
            depth: 0,
            overrideAccess: true,
          })
        } catch {
          return Response.json({ error: 'Account not found.' }, { status: 404 })
        }
        if (!account) return Response.json({ error: 'Account not found.' }, { status: 404 })

        const role = String((req.user as any).role || '')
        const isCentral = [
          'super-admin',
          'admin',
          'central-exec',
          'central-treasurer',
          'central-auditor',
        ].includes(role)
        if (!isCentral) {
          const userTenant = (req.user as any)?.tenants?.[0]?.tenant ?? (req.user as any)?.tenant
          const userTenantId =
            userTenant && typeof userTenant === 'object' ? userTenant.id : userTenant
          const accountTenant =
            account.tenant && typeof account.tenant === 'object'
              ? account.tenant.id
              : account.tenant
          if (String(userTenantId ?? '') !== String(accountTenant ?? '')) {
            return Response.json({ error: 'Forbidden' }, { status: 403 })
          }
        }

        const [references, defaults, activity, system, childCount, mappingRes] = await Promise.all([
          collectAccountReferences(req.payload, account.id),
          defaultMappingLabels(req.payload, account.id),
          hasAccountingActivity(req.payload, account.id),
          isSystemAccount(req.payload, account.id, account),
          req.payload.count({
            collection: 'gl-accounts',
            where: { parent: { equals: account.id } },
            overrideAccess: true,
          }),
          req.payload.find({
            collection: 'account-mappings',
            where: { sourceAccount: { equals: account.id } },
            depth: 1,
            limit: 100,
            overrideAccess: true,
          }),
        ])

        const hasChildren = (childCount?.totalDocs ?? 0) > 0
        const deleteReasons: string[] = []
        if (hasChildren) deleteReasons.push('It has child accounts.')
        if (activity)
          deleteReasons.push(
            'It has accounting activity (journal entries, opening balances, documents or bank statements).',
          )
        if (defaults.length > 0)
          deleteReasons.push(`It is a system default account (${defaults.join(', ')}).`)
        if (system) deleteReasons.push('It is a system account.')
        const referencesUsed = references.filter((r) => r.count > 0)

        return Response.json({
          id: String(account.id),
          tenant:
            account.tenant && typeof account.tenant === 'object'
              ? account.tenant.id
              : account.tenant,
          hasActivity: activity,
          isSystem: system,
          references: referencesUsed,
          defaults,
          mappings: (mappingRes.docs as any[]).map((m) => ({
            id: String(m.id),
            status: m.status,
            scope: m.scope,
            templateCode: m.parentTemplateAccount?.code,
            templateName: m.parentTemplateAccount?.name,
          })),
          protectedFields: PROTECTED_ACCOUNT_FIELDS,
          editableFields: [
            'name',
            'description',
            'status',
            'active',
            'statementSection',
            'closingRole',
            'allowManualPosting',
            'reconciliationRequired',
            'costCentreRequired',
            'branchRequired',
            'currencyCode',
            'effectiveFrom',
            'effectiveTo',
          ],
          canDeactivate: !system && account.active !== false,
          canDelete: deleteReasons.length === 0,
          deleteReasons,
        })
      },
    },
    {
      // Net balance per account from posted journal entries plus the opening
      // position, signed by account type (assets/expenses debit-positive,
      // liabilities/equity/income credit-positive). One record per account.
      //
      // Phase 4 — single source of truth: when a fiscal year is requested the
      // FY-scoped `opening-balances` collection is used for every tenant that
      // has rows for that year (a linked posted JE represents its row, so it is
      // not double counted; approved-unposted rows are added at opening; drafts
      // and reversed rows are ignored). The deprecated per-account
      // `gl-accounts.openingBalance` is only used for tenants with zero
      // opening-balances rows that fiscal year, so the two stores never mix for
      // the same account. Without a fiscalYear the historical all-time legacy
      // view is preserved. Additive metadata reports which source was used.
      path: '/balances',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const acctRes = await req.payload.find({
          collection: 'gl-accounts',
          limit: 1000,
          depth: 0,
          where: tenant ? { tenant: { equals: tenant } } : undefined,
          overrideAccess: true,
        })
        const accounts = acctRes.docs as any[]
        const where: any = {}
        if (tenant) where.tenant = { equals: tenant }
        // Phase 2: a selected fiscal year scopes the sums through the persisted
        // relationship (fiscal_year_id), not date inference.
        const rawFiscalYear = searchParams.get('fiscalYear')
        let fiscalYearId: number | undefined
        if (rawFiscalYear != null && rawFiscalYear !== '') {
          const parsed = Number(rawFiscalYear)
          if (!Number.isFinite(parsed) || parsed <= 0) {
            return Response.json({ error: 'Invalid fiscalYear parameter.' }, { status: 400 })
          }
          fiscalYearId = parsed
          where.fiscalYear = { equals: fiscalYearId }
        }
        const sums = await sumPostedByAccount(req.payload, where, true)

        // Phase 4: provenance-aware opening position (only when an FY is
        // scoped — the all-time view keeps using the legacy field).
        let positions: OpeningPositionSummary | null = null
        let fiscalYearLabel: string | number | null = null
        if (fiscalYearId != null) {
          const obWhere: any = { and: [{ fiscalYear: { equals: fiscalYearId } }] }
          if (tenant) obWhere.and.push({ tenant: { equals: tenant } })
          const obDocs = await fetchAllPaged(req.payload, 'opening-balances', obWhere, 500)
          const linkedJeIds = Array.from(
            new Set(
              obDocs
                .map((o) => idOf(o.postedJournalEntry))
                .filter((v): v is number => v != null),
            ),
          )
          const linkedJes = linkedJeIds.length
            ? await fetchAllPaged(
                req.payload,
                'journal-entries',
                { id: { in: linkedJeIds } },
                500,
              )
            : []
          positions = summarizeOpeningPositions(obDocs, linkedJes)
          const fy = await req.payload
            .findByID({
              collection: 'fiscal-years',
              id: fiscalYearId,
              depth: 0,
              overrideAccess: true,
            })
            .catch(() => null)
          fiscalYearLabel = (fy as any)?.label ?? null
        }

        const resolution = resolveOpeningAmounts({
          accounts,
          positions,
          fiscalYearScoped: fiscalYearId != null,
          fiscalYearLabel,
        })

        const debitNormal = (t: string) => t === 'asset' || t === 'expense'
        const docs: any[] = []
        for (const a of accounts) {
          const s = sums.get(Number(a.id)) || { debit: 0, credit: 0 }
          const opening = resolution.openingByAccount.get(Number(a.id)) ?? 0
          const balance = round2(
            opening + (debitNormal(a.type) ? s.debit - s.credit : s.credit - s.debit),
          )
          docs.push({
            account: { id: a.id, code: a.code, name: a.name },
            debit: round2(s.debit),
            credit: round2(s.credit),
            openingBalance: round2(opening),
            balance,
          })
        }
        const page = paginate(docs, parsePagination(searchParams))
        return Response.json({
          docs: page.docs,
          total: page.total,
          hasMore: page.hasMore,
          limit: parsePagination(searchParams).limit,
          offset: parsePagination(searchParams).offset,
          // Phase 4 additive metadata — existing fields above are unchanged.
          openingSource: resolution.openingSource,
          openingFiscalYear: fiscalYearId ?? null,
          openingPostedLinked: positions?.postedLinked ?? 0,
          openingUnpostedAdded: positions?.unpostedAdded ?? 0,
          openingDraftIgnored: positions?.draftIgnored ?? 0,
          openingReversedIgnored: positions?.reversedIgnored ?? 0,
          openingBalancesAccounts: resolution.openingBalancesAccountIds.length,
          openingLegacyAccounts:
            fiscalYearId != null
              ? resolution.legacyFallbackAccountIds.length
              : resolution.openingByAccount.size,
          warnings: resolution.warnings,
        })
      },
    },
    // ── POST /api/gl-accounts/initialize-chart ────────────────────────
    // Canonical, idempotent chart initialization for the caller's tenant.
    // Creates the standard headings + accounts only (no parties/items/FY).
    {
      path: '/initialize-chart',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user) || (req.user as any).role === 'viewer') {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = ((await req.json?.()) as { tenant?: number | string }) ?? {}
          let tenant = resolveScopedTenant(req, body.tenant != null ? String(body.tenant) : null)
          if (!tenant) {
            const user = req.user as any
            if (user?.tenants?.length) tenant = extractID(user.tenants[0].tenant as any)
            else if (user?.tenant) tenant = extractID(user.tenant as any)
          }
          if (!tenant) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }
          const result = await initializeChart(req.payload, tenant)
          return Response.json({ success: true, ...result })
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Chart initialization failed.' },
            { status: 400 },
          )
        }
      },
    },
    // ── POST /api/gl-accounts/seed-defaults ───────────────────────────
    // Legacy compatibility. Delegates to the canonical idempotent
    // initializer; the unified UI calls /initialize-chart instead.
    {
      path: '/seed-defaults',
      method: 'post',
      handler: async (req) => {
        if (!req.user || req.user.role !== 'super-admin') {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as { tenant: number }
          if (!body?.tenant) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }
          const result = await initializeChart(req.payload, body.tenant)
          return Response.json({
            message: `Seeded ${result.createdAccounts} default accounts (${result.skippedAccounts} already existed).`,
            created: result.createdAccounts,
            skipped: result.skippedAccounts,
            groups: { created: result.createdGroups, skipped: result.skippedGroups },
          })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Seed failed' }, { status: 400 })
        }
      },
    },
    // ── GET /api/gl-accounts/tree ────────────────────────────────────
    // Hierarchical account tree (root → children → grandchildren), tenant-scoped.
    {
      path: '/tree',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const res = await req.payload.find({
          collection: 'gl-accounts',
          where: tenant ? { tenant: { equals: tenant } } : undefined,
          limit: 2000,
          depth: 0,
          overrideAccess: true,
          sort: 'code',
        })
        const accounts = (res.docs as any[]).map((a) => ({
          id: a.id,
          code: a.code,
          name: a.name,
          type: a.type,
          level: a.level,
          parent: typeof a.parent === 'object' && a.parent ? a.parent.id : a.parent,
          status: a.status,
          active: a.active,
        })) as any[]
        const byId = new Map(accounts.map((a) => [a.id, a]))
        const roots: any[] = []
        for (const a of accounts) {
          a.children = []
          if (!a.parent || !byId.has(a.parent)) {
            roots.push(a)
          } else {
            byId.get(a.parent)!.children.push(a)
          }
        }
        return Response.json({ docs: roots, total: roots.length })
      },
    },
    // ── GET /api/gl-accounts/:id/children ────────────────────────────
    // Direct children of an account.
    {
      path: '/:id/children',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const res = await req.payload.find({
          collection: 'gl-accounts',
          where: {
            and: [
              { parent: { equals: (req as any).params.id } },
              ...(tenant ? [{ tenant: { equals: tenant } }] : []),
            ],
          },
          limit: 2000,
          depth: 0,
          overrideAccess: true,
          sort: 'code',
        })
        return Response.json({
          docs: res.docs,
          total: res.totalDocs,
          hasMore: res.hasNextPage,
        })
      },
    },
    // ── GET /api/gl-accounts/:id/ledger ──────────────────────────────
    // Ledger activity for an account — delegates to journal-entries /ledger.
    {
      path: '/:id/ledger',
      method: 'get',
      handler: async (req) => {
        const acctId = (req as any).params.id
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        searchParams.set('account', acctId)
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        if (tenant) searchParams.set('tenant', String(tenant))
        // Phase 2: the selected fiscal year is the authoritative period; its
        // stored dates replace any client from/to and filter on fiscal_year_id.
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: searchParams.get('fiscalYear') || undefined,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const dateWhere: any = {}
        if (period.from) dateWhere.greater_than_equal = period.from
        if (period.to) dateWhere.less_than_equal = period.to
        const ledgerRes = await req.payload.find({
          collection: 'journal-entries',
          where: {
            status: { equals: 'posted' },
            'lines.account': { equals: acctId },
            ...(tenant ? { tenant: { equals: tenant } } : {}),
            ...(Object.keys(dateWhere).length ? { date: dateWhere } : {}),
            ...(period.fiscalYearId ? { fiscalYear: { equals: period.fiscalYearId } } : {}),
          },
          limit: 1000,
          depth: 0,
          sort: 'date',
          overrideAccess: true,
        })
        let running = 0
        const docs = (ledgerRes.docs as any[]).map((entry) => {
          let debit = 0
          let credit = 0
          for (const line of entry.lines || []) {
            const accId =
              typeof line.account === 'object' && line.account ? line.account.id : line.account
            if (String(accId) === String(acctId)) {
              debit += toNum(line.debit)
              credit += toNum(line.credit)
            }
          }
          running += debit - credit
          return {
            id: entry.id,
            date: entry.date,
            narration: entry.narration,
            debit: round2(debit),
            credit: round2(credit),
            running: round2(running),
          }
        })
        return Response.json({ docs, total: ledgerRes.totalDocs })
      },
    },
    // ── POST /api/gl-accounts/import ─────────────────────────────────
    // Import accounts from CSV text, base64 xlsx, or rows array.
    // Codes unique per tenant; validated via accountingValidation (backend-authoritative).
    {
      path: '/import',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as any
          const tenant = resolveScopedTenant(req, body.tenant)
          if (!tenant) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }

          let rows: any[]
          if (typeof body.csv === 'string' && body.csv.trim()) {
            const parsed = parse(body.csv, {
              columns: true,
              skip_empty_lines: true,
              relax_column_count: true,
            }) as Record<string, unknown>[]
            rows = parsed.map((r) => ({
              code: r.code ?? r['Account Code'] ?? r['account_code'],
              name: r.name ?? r['Account Name'] ?? r['account_name'],
              type: r.type ?? r['Account Type'] ?? r['account_type'],
              parentCode: r.parentCode ?? r['Parent Code'] ?? r['parent_code'],
              group: r.group ?? r['Account Group'] ?? r['account_group'],
              normalBalance: r.normalBalance ?? r['Normal Balance'] ?? r['normal_balance'],
              financialStatement:
                r.financialStatement ?? r['Financial Statement'] ?? r['financial_statement'],
              postingAllowed: r.postingAllowed ?? r['Posting Allowed'] ?? r['posting_allowed'],
              controlAccount: r.controlAccount ?? r['Control Account'] ?? r['control_account'],
              currencyCode: r.currencyCode ?? r['Currency Code'] ?? r['currency_code'],
              status: r.status ?? r['Status'] ?? r['status'],
              effectiveFrom: r.effectiveFrom ?? r['Effective From'] ?? r['effective_from'],
              description: r.description ?? r['Description'] ?? r['description'],
            }))
          } else if (typeof body.file === 'string' && body.file.trim()) {
            const buf = Buffer.from(body.file, 'base64')
            const workbook = XLSX.read(buf, { type: 'buffer' })
            const sheetName = workbook.SheetNames[0]
            if (!sheetName) {
              return Response.json({ error: 'xlsx file has no sheets.' }, { status: 400 })
            }
            const sheet = workbook.Sheets[sheetName] as any
            const parsed = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }) as any[][]
            const headers = parsed[0] as string[]
            rows = parsed.slice(1).map((r: any[]) => {
              const row: Record<string, unknown> = {}
              headers.forEach((h, i) => {
                row[String(h).trim()] = r[i]
              })
              return {
                code: row.code ?? row['Account Code'] ?? row['account_code'],
                name: row.name ?? row['Account Name'] ?? row['account_name'],
                type: row.type ?? row['Account Type'] ?? row['account_type'],
                parentCode: row.parentCode ?? row['Parent Code'] ?? row['parent_code'],
                group: row.group ?? row['Account Group'] ?? row['account_group'],
                normalBalance: row.normalBalance ?? row['Normal Balance'] ?? row['normal_balance'],
                financialStatement:
                  row.financialStatement ??
                  row['Financial Statement'] ??
                  row['financial_statement'],
                postingAllowed:
                  row.postingAllowed ?? row['Posting Allowed'] ?? row['posting_allowed'],
                controlAccount:
                  row.controlAccount ?? row['Control Account'] ?? row['control_account'],
                currencyCode: row.currencyCode ?? row['Currency Code'] ?? row['currency_code'],
                status: row.status ?? row['Status'] ?? row['status'],
                effectiveFrom: row.effectiveFrom ?? row['Effective From'] ?? row['effective_from'],
                description: row.description ?? row['Description'] ?? row['description'],
              }
            })
          } else if (Array.isArray(body.rows)) {
            rows = body.rows
          } else {
            return Response.json(
              { error: 'Provide \"csv\", \"file\" (base64 xlsx), or \"rows\" array.' },
              { status: 400 },
            )
          }

          if (!rows.length) {
            return Response.json({ error: 'No rows to import.' }, { status: 400 })
          }

          const existingRes = await req.payload.find({
            collection: 'gl-accounts',
            where: { tenant: { equals: tenant } },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })
          const existingCodes = new Set((existingRes.docs as any[]).map((d) => String(d.code)))
          const createdByCode = new Map<string, any>()
          const created: any[] = []
          const skipped: any[] = []
          const errors: any[] = []

          for (let i = 0; i < rows.length; i++) {
            const r = rows[i]
            const ref = `row ${i + 1}`
            const code = String(r.code ?? '').trim()
            if (!code) {
              errors.push({ row: ref, error: 'code is required' })
              continue
            }

            const name = String(r.name ?? '').trim()
            if (!name) {
              errors.push({ row: ref, code, error: 'name is required' })
              continue
            }

            const data: any = {
              code,
              name,
              type: r.type,
              normalBalance: r.normalBalance,
              financialStatement: r.financialStatement,
              postingAllowed:
                r.postingAllowed === 'true' ||
                r.postingAllowed === true ||
                r.postingAllowed === 1 ||
                r.postingAllowed === '1',
              controlAccount:
                r.controlAccount === 'true' ||
                r.controlAccount === true ||
                r.controlAccount === 1 ||
                r.controlAccount === '1',
              currencyCode: String(r.currencyCode ?? 'NPR').trim(),
              status: r.status ?? 'active',
              effectiveFrom: r.effectiveFrom ?? undefined,
              description: r.description ?? undefined,
              tenant,
            }

            let parentId: number | null = null
            if (r.parentCode) {
              const p = createdByCode.get(String(r.parentCode).trim())
              if (p) parentId = Number(p.id)
            }
            if (parentId != null) data.parent = parentId

            const result = validateAccountData({
              data,
              existingCodes: Array.from(existingCodes),
              parentId,
              parentType: undefined,
              parentTenant: undefined,
              tenant: tenant as unknown as number,
            })
            if (!result.valid) {
              errors.push({ row: ref, code, issues: result.issues })
              continue
            }

            // Resolve the group by name inside the importing tenant only (never
            // seed an orphan account, and never attach the account to another
            // company's heading — the old lookup was global by name).
            if (r.group) {
              const groupRes = await req.payload.find({
                collection: 'account-groups',
                where: {
                  and: [
                    { name: { equals: String(r.group).trim() } },
                    { tenant: { equals: tenant } },
                  ],
                },
                limit: 1,
                depth: 0,
                overrideAccess: true,
              })
              const group = groupRes.docs[0] as any
              if (group) data.group = group.id
            }

            try {
              const acct = await req.payload.create({
                collection: 'gl-accounts',
                data,
                overrideAccess: true,
              } as any)
              existingCodes.add(code)
              createdByCode.set(code, acct)
              created.push({ row: ref, id: acct.id, code: (acct as any).code })
            } catch (e: any) {
              errors.push({ row: ref, code, error: e?.message || 'create failed' })
            }
          }

          return Response.json({
            created: created.length,
            skipped: skipped.length,
            errorCount: errors.length,
            items: created,
            errors,
          })
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Import failed' },
            { status: 400 },
          )
        }
      },
    },
    // ── POST /api/gl-accounts/clone-from-parent ─────────────────────
    // Create a GL account from a parent template. The destination tenant is
    // resolved server-side (never trusted from the body); the template must
    // belong to the same accounting entity or be a legacy shared template.
    // Classification is copied explicitly; the account group is resolved by
    // name inside the destination tenant — a template-group id is never
    // written into the account-group relation.
    {
      path: '/clone-from-parent',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = ((await req.json?.()) as any) ?? {}
          const templateId = body.templateId
          const parentId = body.parentId
          if (!templateId) {
            return Response.json({ error: 'templateId is required.' }, { status: 400 })
          }

          let tenant = resolveScopedTenant(req, body.tenant)
          if (!tenant) {
            const user = req.user as any
            if (user?.tenants?.length) tenant = extractID(user.tenants[0].tenant as any)
            else if (user?.tenant) tenant = extractID(user.tenant as any)
          }
          if (!tenant) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }

          // findByID returns the document directly (the old {docs} access
          // always failed with "Template account not found").
          const tmpl = (await req.payload.findByID({
            collection: 'coa-template-accounts',
            id: templateId,
            depth: 0,
            overrideAccess: true,
          })) as any
          if (!tmpl || tmpl.active === false) {
            return Response.json(
              { error: 'Template account not found or inactive.' },
              { status: 400 },
            )
          }

          // Ownership bridge: legacy shared templates (tenant = null) are
          // tolerated; a template owned by another parent entity is not.
          const entity = await resolveAccountingEntityId(req.payload, tenant)
          const tmplTenant = extractID(tmpl.tenant as any)
          if (tmplTenant != null && entity != null && String(tmplTenant) !== String(entity)) {
            return Response.json(
              {
                error:
                  'This template belongs to a different parent entity and cannot be cloned here.',
              },
              { status: 400 },
            )
          }

          const data: any = {
            code: tmpl.code,
            name: tmpl.name,
            type: tmpl.type,
            class: tmpl.class || 'other',
            description: tmpl.description,
            financialStatement: tmpl.financialStatement,
            statementSection: tmpl.statementSection,
            normalBalance: tmpl.normalBalance,
            closingRole: tmpl.closingRole,
            currencyCode: tmpl.currencyCode,
            postingAllowed: tmpl.postingAllowed ?? true,
            active: true,
            isSystem: false,
            tenant,
            sourceTemplateAccount: tmpl.id,
          }

          if (parentId) {
            const parent = (await req.payload.findByID({
              collection: 'gl-accounts',
              id: parentId,
              depth: 0,
              overrideAccess: true,
            })) as any
            const parentTenant = extractID(parent?.tenant as any)
            if (!parent || String(parentTenant) !== String(tenant)) {
              return Response.json(
                { error: 'Parent account must belong to the same company.' },
                { status: 400 },
              )
            }
            data.parent = parent.id
            data.level = Number(parent.level ?? 0) + 1
          }

          // Resolve the equivalent account group by name + type in the
          // destination tenant only. Legacy shared (tenant = null) groups are
          // not adopted: a cloned account must not land in a heading that is
          // mutable through another company's chart. The template-group id is
          // never written into the account-group relation.
          const tmplGroupId = extractID(tmpl.parentTemplateGroup as any)
          if (tmplGroupId != null) {
            const tmplGroup = (await req.payload
              .findByID({
                collection: 'coa-template-groups',
                id: tmplGroupId,
                depth: 0,
                overrideAccess: true,
              })
              .catch(() => null)) as any
            if (tmplGroup?.name) {
              const groupRes = await req.payload.find({
                collection: 'account-groups',
                where: {
                  and: [
                    { name: { equals: tmplGroup.name } },
                    { type: { equals: tmpl.type } },
                    { tenant: { equals: tenant } },
                  ],
                },
                depth: 0,
                limit: 1,
                overrideAccess: true,
              })
              if (groupRes.docs.length > 0) data.group = (groupRes.docs[0] as any).id
            }
          }

          // Normal create path: tenant assignment, uniqueness, parent-type and
          // protected-field validation all still run.
          const acct = (await req.payload.create({
            collection: 'gl-accounts',
            data,
            req,
            overrideAccess: false,
          } as any)) as any

          return Response.json({
            message: 'Account created from template.',
            account: {
              id: acct.id,
              code: acct.code,
              name: acct.name,
              type: acct.type,
              class: acct.class,
              level: acct.level,
              parent: acct.parent,
              group: acct.group,
              statementSection: acct.statementSection,
              sourceTemplateAccount: acct.sourceTemplateAccount,
              tenant: acct.tenant,
            },
          })
        } catch (err: any) {
          return Response.json(
            { error: err?.message ? String(err.message) : 'Clone failed.' },
            { status: 400 },
          )
        }
      },
    },
    // ── GET /api/gl-accounts/export ──────────────────────────────────
    // Export the tenant's chart as CSV with a stable column order. Parent
    // relationships and group paths are resolved server-side so bulk edits
    // can round-trip through the import endpoint.
    {
      path: '/export',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const { searchParams } = new URL(req.url || '/')
          const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
          if (!tenant) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }

          const acctRes = await req.payload.find({
            collection: 'gl-accounts',
            where: { tenant: { equals: tenant } },
            limit: 2000,
            depth: 1,
            overrideAccess: true,
          })
          const accounts = (acctRes.docs as any[]).sort((a, b) =>
            String(a.code ?? '').localeCompare(String(b.code ?? ''), undefined, { numeric: true }),
          )

          const groupRes = await req.payload.find({
            collection: 'account-groups',
            where: { or: [{ tenant: { equals: tenant } }, { tenant: { equals: null } }] },
            limit: 500,
            depth: 0,
            overrideAccess: true,
          })
          const groupsById = new Map<string, any>(
            (groupRes.docs as any[]).map((g) => [String(g.id), g]),
          )
          const groupPath = (groupRef: any): string => {
            const path: string[] = []
            let cursor = groupRef && typeof groupRef === 'object' ? groupRef.id : groupRef
            const seen = new Set<string>()
            while (cursor != null && !seen.has(String(cursor)) && path.length < 10) {
              seen.add(String(cursor))
              const g = groupsById.get(String(cursor))
              if (!g) break
              path.unshift(g.name)
              cursor = g.parent && typeof g.parent === 'object' ? g.parent.id : g.parent
            }
            return path.join(' > ')
          }

          const headers = [
            'code',
            'name',
            'type',
            'class',
            'groupPath',
            'parentCode',
            'normalBalance',
            'financialStatement',
            'statementSection',
            'closingRole',
            'postingAllowed',
            'controlAccount',
            'reconciliationRequired',
            'allowManualPosting',
            'currencyCode',
            'active',
            'status',
            'effectiveFrom',
            'effectiveTo',
            'description',
          ] as const

          const rows = accounts.map((a) => {
            const parent = typeof a.parent === 'object' && a.parent ? a.parent : null
            return {
              code: a.code,
              name: a.name,
              type: a.type,
              class: a.class,
              groupPath: groupPath(a.group),
              parentCode: parent?.code,
              normalBalance: a.normalBalance,
              financialStatement: a.financialStatement,
              statementSection: a.statementSection,
              closingRole: a.closingRole,
              postingAllowed: a.postingAllowed,
              controlAccount: a.controlAccount,
              reconciliationRequired: a.reconciliationRequired,
              allowManualPosting: a.allowManualPosting,
              currencyCode: a.currencyCode,
              active: a.active,
              status: a.status,
              effectiveFrom: a.effectiveFrom,
              effectiveTo: a.effectiveTo,
              description: a.description,
            } as Record<string, unknown>
          })

          const esc = (value: unknown): string => {
            const str = value === null || value === undefined ? '' : String(value)
            return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
          }
          const csv = [
            headers.join(','),
            ...rows.map((row) => headers.map((h) => esc(row[h])).join(',')),
          ].join('\n')

          return new Response(csv, {
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="chart-of-accounts-${tenant}.csv"`,
            },
          })
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Export failed.' },
            { status: 400 },
          )
        }
      },
    },
    {
      // Phase 5.3.1 — deterministic statement-section backfill.
      // Dry-run by default; send { apply: true } to persist the proposals.
      path: '/backfill-statement-sections',
      method: 'post',
      handler: async (req) => {
        if (!req.user || req.user.role !== 'super-admin') {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = ((await req.json?.()) ?? {}) as {
            apply?: boolean
            tenant?: number | string
            tenantIds?: Array<number | string>
            includeTemplates?: boolean
          }
          const tenantIds = body.tenantIds?.length
            ? body.tenantIds
            : body.tenant != null
              ? [body.tenant]
              : undefined
          const options = {
            tenantIds,
            includeTemplates: body.includeTemplates !== false,
          }
          const report =
            body.apply === true
              ? await applyStatementSectionBackfill(req.payload, options)
              : await planStatementSectionBackfill(req.payload, options)
          return Response.json({ success: true, report })
        } catch (error: any) {
          return Response.json(
            { error: error?.message ? String(error.message) : 'Backfill failed.' },
            { status: 400 },
          )
        }
      },
    },
  ],
  fields: [
    {
      name: 'code',
      type: 'text',
    },
    {
      name: 'name',
      type: 'text',
      required: true,
    },
    {
      name: 'description',
      type: 'textarea',
      admin: {
        description: 'Optional note or heading/subheading context for this account.',
      },
    },
    {
      name: 'group',
      type: 'relationship',
      relationTo: 'account-groups',
    },
    {
      name: 'parent',
      type: 'relationship',
      relationTo: 'gl-accounts',
      admin: {
        description: 'Parent account — creates a sub-account (parent → child) hierarchy.',
      },
    },
    {
      name: 'level',
      type: 'number',
      defaultValue: 0,
      admin: {
        description: 'Hierarchy level (0 = root). Auto-computed from parent chain.',
        position: 'sidebar',
      },
    },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: accountTypeOptions,
    },
    {
      name: 'class',
      type: 'select',
      defaultValue: 'other',
      options: [
        { label: 'Cash', value: 'cash' },
        { label: 'Bank', value: 'bank' },
        { label: 'Other', value: 'other' },
      ],
      admin: {
        description: 'Cash/bank accounts drive the cash & bank book and reconciliation.',
      },
    },
    {
      name: 'openingBalance',
      type: 'number',
      defaultValue: 0,
      admin: {
        description:
          'Deprecated — do not use. Single source of truth is the opening-balances collection.',
        position: 'sidebar',
      },
    },
    {
      name: 'active',
      type: 'checkbox',
      defaultValue: true,
    },
    {
      name: 'allowManualPosting',
      type: 'checkbox',
      defaultValue: true,
    },
    {
      name: 'normalBalance',
      type: 'select',
      defaultValue: 'debit',
      options: [
        { label: 'Debit', value: 'debit' },
        { label: 'Credit', value: 'credit' },
      ],
      admin: {
        description:
          'Normal balance direction. Contra accounts (e.g. Accumulated Depreciation) carry a credit normal balance.',
      },
    },
    {
      name: 'closingRole',
      type: 'select',
      defaultValue: 'none',
      options: [
        { label: 'None', value: 'none' },
        { label: 'Retained Earnings (commercial)', value: 'retained_earnings' },
        { label: 'Accumulated Fund (non-profit)', value: 'accumulated_fund' },
      ],
      admin: {
        description:
          'Year-end closing role. Marks the equity account that income/expense balances close into. Do not assume one hardcoded account; configure per tenant.',
        position: 'sidebar',
      },
    },
    // ── COA Phase 1: spec §5 account-master fields (additive) ─────────
    // company <-> tenant mapping: spec company_id == existing tenant.
    // Audit reuses existing audit-logs (entityType='account') — no dup table.
    {
      name: 'isSystem',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description:
          'System account — cannot be deleted, re-coded, re-typed or deactivated. Only descriptive fields may be edited.',
        position: 'sidebar',
      },
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'active',
      required: true,
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Inactive', value: 'inactive' },
        { label: 'Blocked', value: 'blocked' },
        { label: 'Archived', value: 'archived' },
      ],
      admin: {
        description:
          'Active = new transactions allowed. Inactive/Blocked/Archived = no new postings; history remains readable.',
      },
    },
    {
      name: 'financialStatement',
      type: 'select',
      options: [
        { label: 'Balance Sheet', value: 'balance-sheet' },
        { label: 'Income Statement', value: 'income-statement' },
      ],
      admin: {
        description: 'System-derived from account type where possible; editable override.',
        position: 'sidebar',
      },
    },
    // Phase 5.3.1 — presentation section. Deliberately nullable so legacy
    // accounts can be backfilled deterministically and unresolved accounts stay
    // visible (never guessed). Not part of PROTECTED_ACCOUNT_FIELDS: the
    // backfill must be able to set it after activity exists.
    {
      name: 'statementSection',
      type: 'select',
      options: statementSectionOptions,
      admin: {
        description:
          'Balance-sheet / P&L presentation section. Nullable until classified; must agree with financialStatement when both are set.',
        position: 'sidebar',
      },
    },
    {
      name: 'postingAllowed',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        description:
          'Whether direct journal postings are allowed. Non-posting accounts are headings/control accounts.',
        position: 'sidebar',
      },
    },
    {
      name: 'controlAccount',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Control (subledger) account — must reconcile with supporting party balances.',
        position: 'sidebar',
      },
    },
    {
      name: 'reconciliationRequired',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Periodic reconciliation required for this account.',
        position: 'sidebar',
      },
    },
    {
      name: 'costCentreRequired',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Cost centre dimension required on postings to this account.',
        position: 'sidebar',
      },
    },
    {
      name: 'branchRequired',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Branch dimension required on postings to this account.',
        position: 'sidebar',
      },
    },
    {
      name: 'currencyCode',
      type: 'text',
      defaultValue: 'NPR',
      admin: {
        description: 'Account currency code (ISO). Defaults to NPR.',
        position: 'sidebar',
      },
    },
    {
      name: 'effectiveFrom',
      type: 'date',
      admin: {
        description: 'Date from which this account definition is effective.',
        position: 'sidebar',
      },
    },
    {
      name: 'deletedAt',
      type: 'date',
      admin: {
        description:
          'Soft-delete timestamp. Set instead of hard delete when children or ledger activity exist.',
        position: 'sidebar',
      },
    },
    // Phase 5.1: template lineage — the COA template account this GL account was cloned from.
    {
      name: 'sourceTemplateAccount',
      type: 'relationship',
      relationTo: 'coa-template-accounts',
      admin: {
        description:
          'COA template account this GL account was cloned from (clone-from-parent). Do not infer from code/name.',
        position: 'sidebar',
      },
    },
    // Illaka scoping — required; auto-assigned from the user's illaka (or C00).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      validateAccount,
      // Phase 2 — what an account *is* cannot change once it has activity.
      async (args) => {
        const { data, req, operation, originalDoc } = args
        if (operation !== 'update' || !originalDoc || !data) return data
        await assertAccountUpdateAllowed(req.payload, {
          id: originalDoc.id,
          data: data as Record<string, unknown>,
          originalDoc: originalDoc as unknown as Record<string, unknown>,
        })
        return data
      },
      // Phase 5.3.1 — statement section must agree with financialStatement.
      async ({ data }: any) => {
        if (!data) return data
        const error = validateSectionForStatement(
          (data as any).statementSection,
          (data as any).financialStatement,
        )
        if (error) throw new Error(error)
        return data
      },
    ],
    afterChange: [
      async ({ doc, req }) => {
        try {
          await revalidateMappingsForAccount(req.payload, doc?.id)
        } catch {
          /* best effort */
        }
        return doc
      },
    ],
    beforeDelete: [
      async (args) => {
        const { id, req } = args
        // Trusted tenant wipes (data-ops cleanup / purge) delete the whole
        // chart in dependency order; per-account guards would strand rows and
        // then make the tenant row itself undeletable (NOT NULL tenant_id).
        if ((req as any)?.context?.dataOpCleanup) return
        const doc =
          (args as { doc?: Record<string, unknown> }).doc ??
          ((await req.payload
            .findByID({ collection: 'gl-accounts', id, depth: 0, overrideAccess: true })
            .catch(() => null)) as Record<string, unknown> | null)
        if (!doc) return
        await assertAccountDeletable(req.payload, doc as any)
      },
    ],
  },
}
