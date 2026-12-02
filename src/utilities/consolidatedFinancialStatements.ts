/**
 * Phase 5.3.2 — shared consolidated financial statements engine.
 *
 * One provenance-aware read of the posted journal feeds both consolidated
 * statements:
 *
 *   - Balance Sheet  : as-of-date position (fiscal-year opening + FY-to-date)
 *   - Profit & Loss  : movement for the selected period
 *
 * Consolidation happens on parent template accounts through valid, active
 * account mappings (Phase 5.3.1 mapping validation). Accounts without a usable
 * mapping are presented as their own rows and disclosed — never dropped.
 *
 * This module is read-only: it never creates, updates or migrates data.
 */

import { extractID } from '@/utilities/extractID'
import { resolveUserAccountingEntityId } from '@/utilities/accountingEntity'
import { resolveReportPeriod, toAccountingLocalISO } from '@/utilities/fiscalPeriod'
import { computeMappingValidation, isMappingActivatable } from '@/utilities/accountMappingValidation'
import { classifyAccount, type ClassificationDecision } from '@/utilities/statementClassification'
import {
  BALANCE_SHEET_SECTIONS,
  PNL_SECTIONS,
  SECTION_META,
  isStatementSection,
  type StatementSection,
} from '@/utilities/statementSections'
import { toNum, round2 } from '@/utilities/journalValidation'

const ENGINE_VERSION = '5.3.2'
const EPSILON = 0.01

const STATEMENT_SECTION_ORDER: StatementSection[] = [
  ...BALANCE_SHEET_SECTIONS,
  ...PNL_SECTIONS,
]

export class ConsolidatedStatementError extends Error {
  code: string
  status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'ConsolidatedStatementError'
    this.code = code
    this.status = status
  }
}

export type ConsolidatedStatementParams = {
  fiscalYear?: string | number | null
  from?: string
  to?: string
  branch?: string | number | null
  /** Explicit opt-in required when the scope mixes commercial and non-profit. */
  allowMixedModel?: boolean | string | null
}

type Sum = { debit: number; credit: number }
type SumMap = Map<number, Sum>

type ScopeTenant = {
  id: number
  name: unknown
  code?: string | null
  type?: string | null
  isNonProfit: boolean
  role: 'parent' | 'branch'
}

type StatementScope = {
  parentTenant: { id: number; name: unknown; code?: string | null }
  tenants: ScopeTenant[]
  model: 'commercial' | 'non_profit' | 'mixed'
  mixedModel: boolean
  modelGroups: Array<{ model: 'commercial' | 'non_profit'; isNonProfit: boolean; tenantIds: number[] }>
  branchFilter: number | null
}

type ExceptionRow = {
  type:
    | 'unmapped-account'
    | 'inactive-mapping'
    | 'invalid-mapping'
    | 'mapping-scope-mismatch'
    | 'classification-unresolved'
    | 'classifier-fallback'
  account: { id: number; code?: string | null; name: unknown } | null
  tenant: number | null
  amount?: number
  message: string
}

type RowInfo = {
  key: string
  account: { id: number | null; code?: string | null; name: unknown } | null
  template: boolean
  section: StatementSection | null
  classificationSource: string
  requiresReview: boolean
  mapped: boolean
  accountIds: number[]
  tenants: number[]
}

export type StatementRow = {
  key: string
  account: { id: number | null; code?: string | null; name: unknown } | null
  section: StatementSection | null
  statement: 'balance-sheet' | 'income-statement' | null
  contra: boolean
  normalBalance: 'debit' | 'credit'
  debit: number
  credit: number
  amount: number
  mapped: boolean
  source: string
  requiresReview: boolean
  accountIds: number[]
  tenants: number[]
}

type StatementSectionBlock = {
  section: StatementSection
  label: string
  isContra: boolean
  total: number
  rows: StatementRow[]
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

async function fetchAll(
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

function idOf(value: unknown): number | null {
  const id = extractID(value as any)
  if (id == null || id === '') return null
  const n = Number(id)
  return Number.isFinite(n) ? n : null
}

function dayOf(value: unknown): string | null {
  if (value == null || value === '') return null
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return null
  const iso = toAccountingLocalISO(d)
  return iso ? iso.slice(0, 10) : null
}

/** Start of the accounting-local calendar day. */
function dayStartISO(value: unknown): string | null {
  const day = dayOf(value)
  return day ? `${day}T00:00:00.000+05:45` : null
}

/** End of the accounting-local calendar day (inclusive). */
function dayEndISO(value: unknown): string | null {
  const day = dayOf(value)
  return day ? `${day}T23:59:59.999+05:45` : null
}

function blankSum(): Sum {
  return { debit: 0, credit: 0 }
}

function addTo(map: SumMap, accountId: number, debit: number, credit: number) {
  const s = map.get(accountId) || blankSum()
  s.debit += debit
  s.credit += credit
  map.set(accountId, s)
}

function signedBySection(section: StatementSection, sum: Sum): number {
  return SECTION_META[section].normalBalance === 'credit'
    ? round2(sum.credit - sum.debit)
    : round2(sum.debit - sum.credit)
}

function sectionStatement(section: StatementSection | null) {
  if (!section) return null
  return SECTION_META[section].financialStatement
}

// ---------------------------------------------------------------------------
// Scope + period
// ---------------------------------------------------------------------------

type StatementContext = {
  parentId: number
  scope: StatementScope
  targetTenantIds: number[]
  tenantById: Map<number, ScopeTenant>
  period: { from?: string; to?: string; fiscalYearId?: number | string }
  fyDoc: any
  fyStart: string | null
  asOf: string | null
}

async function buildContext(
  payload: any,
  user: any,
  params: ConsolidatedStatementParams,
): Promise<StatementContext> {
  const parentIdRaw = await resolveUserAccountingEntityId(payload, user)
  const parentId = idOf(parentIdRaw)
  if (parentId == null) {
    throw new ConsolidatedStatementError('NO_ACCOUNTING_ENTITY', 'No accounting entity for user')
  }

  const parentDoc = await payload
    .findByID({ collection: 'tenants', id: parentId, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!parentDoc) {
    throw new ConsolidatedStatementError('NO_ACCOUNTING_ENTITY', 'Parent accounting entity not found')
  }

  const branchDocs = await fetchAll(payload, 'tenants', { parent: { equals: parentId } }, 500)
  const allTenantDocs: any[] = [parentDoc, ...branchDocs]

  const allowedIds = allTenantDocs.map((t) => Number(t.id))
  let targetTenantIds = allowedIds
  let branchFilter: number | null = null
  if (params.branch != null && params.branch !== '') {
    const requested = Number(params.branch)
    if (!allowedIds.includes(requested)) {
      throw new ConsolidatedStatementError('UNAUTHORIZED_TENANT', 'Unauthorized tenant', 403)
    }
    targetTenantIds = [requested]
    branchFilter = requested
  }

  const tenants: ScopeTenant[] = allTenantDocs
    .filter((t) => targetTenantIds.includes(Number(t.id)))
    .map((t) => ({
      id: Number(t.id),
      name: t.name,
      code: t.code ?? null,
      type: t.type ?? null,
      isNonProfit: t.isNonProfit === true,
      role: Number(t.id) === parentId ? 'parent' : 'branch',
    }))
  const tenantById = new Map<number, ScopeTenant>(tenants.map((t) => [t.id, t]))

  const commercial = tenants.filter((t) => !t.isNonProfit).map((t) => t.id)
  const nonProfit = tenants.filter((t) => t.isNonProfit).map((t) => t.id)
  const mixedModel = commercial.length > 0 && nonProfit.length > 0
  const model: StatementScope['model'] =
    commercial.length === 0 ? 'non_profit' : nonProfit.length === 0 ? 'commercial' : 'mixed'

  const allowMixed =
    params.allowMixedModel === true || params.allowMixedModel === 'true'
  if (mixedModel && !allowMixed) {
    throw new ConsolidatedStatementError(
      'MIXED_ORGANISATION_MODEL',
      'The selected scope mixes commercial and non-profit entities. ' +
        'Consolidated statements across organisation models require explicit opt-in (allowMixedModel=true).',
      409,
    )
  }

  const modelGroups: StatementScope['modelGroups'] = []
  if (commercial.length) {
    modelGroups.push({ model: 'commercial', isNonProfit: false, tenantIds: commercial })
  }
  if (nonProfit.length) {
    modelGroups.push({ model: 'non_profit', isNonProfit: true, tenantIds: nonProfit })
  }

  const scope: StatementScope = {
    parentTenant: { id: parentId, name: parentDoc.name, code: parentDoc.code ?? null },
    tenants,
    model,
    mixedModel,
    modelGroups,
    branchFilter,
  }

  const period = await resolveReportPeriod(payload, {
    fiscalYear: params.fiscalYear ?? undefined,
    from: params.from,
    to: params.to,
  })

  let fyDoc: any = null
  if (period.fiscalYearId != null && period.fiscalYearId !== '') {
    fyDoc = await payload
      .findByID({ collection: 'fiscal-years', id: period.fiscalYearId, depth: 0, overrideAccess: true })
      .catch(() => null)
  }
  const fyStart = fyDoc?.startDate ? dayStartISO(fyDoc.startDate) : null
  const asOfCandidate = period.to ?? params.to ?? (fyDoc?.endDate ? dayOf(fyDoc.endDate) : null)
  const asOf = asOfCandidate ? dayEndISO(asOfCandidate) : null

  return {
    parentId,
    scope,
    targetTenantIds,
    tenantById,
    period,
    fyDoc,
    fyStart,
    asOf,
  }
}

// ---------------------------------------------------------------------------
// Provenance-aware journal loading
// ---------------------------------------------------------------------------

type JournalLoad = {
  /** Opening positions (OB records or legacy prior-year JEs) per account. */
  openingSums: SumMap
  /** All FY-to-as-of movements: ordinary + opening JE + closing JE. */
  allSums: SumMap
  /** Ordinary movements only (P&L statement basis: no OB, no closing JE). */
  ordinarySums: SumMap
  /** Ordinary + closing movements (pre-closing result reconciliation). */
  ordinaryPlusClosingSums: SumMap
  openingSource: 'opening-balances' | 'legacy-journal' | 'none'
  openingEntriesExcluded: number
  closingEntriesExcluded: number
  openingPostedLinked: number
  openingUnpostedAdded: number
  openingDraftIgnored: number
  transferEntries: number
  transferGrossAmount: number
  integrityWarnings: string[]
}

async function loadJournalForBalanceSheet(
  payload: any,
  ctx: StatementContext,
): Promise<JournalLoad> {
  const warnings: string[] = []
  const { targetTenantIds, fyDoc, fyStart } = ctx
  const asOf = ctx.asOf
  if (!asOf) {
    throw new ConsolidatedStatementError(
      'MISSING_AS_OF_DATE',
      'A fiscal year or as-of date is required for a Balance Sheet',
    )
  }

  // ----- Opening balances for the fiscal year ------------------------------
  const openingSums: SumMap = new Map()
  const obDocs: any[] = fyDoc
    ? await fetchAll(
        payload,
        'opening-balances',
        {
          and: [
            { fiscalYear: { equals: fyDoc.id } },
            { tenant: { in: targetTenantIds } },
          ],
        },
        500,
      )
    : []

  const linkedJeIds = Array.from(
    new Set(obDocs.map((o) => idOf(o.postedJournalEntry)).filter((v): v is number => v != null)),
  )
  const linkedJes = linkedJeIds.length
    ? await fetchAll(payload, 'journal-entries', { id: { in: linkedJeIds } }, 500)
    : []
  const linkedJeById = new Map<number, any>(
    linkedJes.map((je) => [Number(je.id), je]),
  )

  const tenantsWithOb = new Set<number>()
  for (const ob of obDocs) tenantsWithOb.add(idOf(ob.tenant) as number)

  const linkedObJeIds = new Set<number>()
  let openingPostedLinked = 0
  let openingUnpostedAdded = 0
  let openingDraftIgnored = 0

  for (const ob of obDocs) {
    const accountId = idOf(ob.account)
    const tenantId = idOf(ob.tenant)
    if (accountId == null) continue
    const amount = toNum(ob.amount)
    if (amount === 0) continue

    const linkedJeId = idOf(ob.postedJournalEntry)
    const linkedJe = linkedJeId != null ? linkedJeById.get(linkedJeId) : null
    const status = String(ob.status || '')
    const represented = !!linkedJe && linkedJe.status === 'posted'

    if (linkedJeId != null) linkedObJeIds.add(linkedJeId)

    if (represented) {
      openingPostedLinked += 1
      // Counted exactly once: the linked posted JE is part of the movement.
      continue
    }

    if (status === 'draft') {
      openingDraftIgnored += 1
      warnings.push(
        `Opening balance ${ob.id} (account ${accountId}) is still a draft and was not included in the opening position.`,
      )
      continue
    }

    if (status === 'approved' || status === 'posted') {
      // Unposted opening position: add once at opening.
      if (amount > 0) addTo(openingSums, accountId, amount, 0)
      else addTo(openingSums, accountId, 0, Math.abs(amount))
      openingUnpostedAdded += 1
      if (linkedJeId != null && !linkedJe) {
        warnings.push(
          `Opening balance ${ob.id} references journal entry ${linkedJeId} that no longer exists; its amount was included as an unposted opening position.`,
        )
      } else if (ob.postedToJournal === true && linkedJeId == null) {
        warnings.push(
          `Opening balance ${ob.id} is flagged postedToJournal but has no linked journal entry; its amount was included as an unposted opening position.`,
        )
      }
      continue
    }
    // reversed / rejected / unknown: do not contribute.
    warnings.push(
      `Opening balance ${ob.id} has status '${status || 'unknown'}' and was not included in the opening position.`,
    )
  }

  // ----- Legacy fallback for tenants without OB rows -----------------------
  const legacyTenantIds = targetTenantIds.filter((id) => !tenantsWithOb.has(id))
  let openingSource: JournalLoad['openingSource'] =
    obDocs.length > 0 ? 'opening-balances' : 'none'
  if (legacyTenantIds.length) {
    const priorWhere: any = {
      and: [
        { status: { equals: 'posted' } },
        { tenant: { in: legacyTenantIds } },
      ],
    }
    if (fyStart) priorWhere.and.push({ date: { less_than: fyStart } })
    if (fyStart) {
      const prior = await fetchAll(payload, 'journal-entries', priorWhere, 500)
      for (const je of prior) {
        for (const line of (je.lines as any[]) || []) {
          const accountId = idOf(line.account)
          if (accountId == null) continue
          addTo(openingSums, accountId, toNum(line.debit), toNum(line.credit))
        }
      }
      if (prior.length) openingSource = 'legacy-journal'
    }
  }

  // ----- FY-to-as-of movements ---------------------------------------------
  const moveWhere: any = {
    and: [{ status: { equals: 'posted' } }, { tenant: { in: targetTenantIds } }],
  }
  if (fyStart) moveWhere.and.push({ date: { greater_than_equal: fyStart } })
  moveWhere.and.push({ date: { less_than_equal: asOf } })
  const movements = await fetchAll(payload, 'journal-entries', moveWhere, 500)

  const allSums: SumMap = new Map()
  const ordinarySums: SumMap = new Map()
  const ordinaryPlusClosingSums: SumMap = new Map()
  let openingEntriesExcluded = 0
  let closingEntriesExcluded = 0
  let transferEntries = 0
  let transferGrossAmount = 0

  for (const je of movements) {
    const isOpening = je.isOpenBalanceEntry === true || linkedObJeIds.has(Number(je.id))
    const isClosing = je.closingBatch != null
    if (isOpening) openingEntriesExcluded += 1
    if (isClosing) closingEntriesExcluded += 1
    if (je.transferRef) {
      transferEntries += 1
      transferGrossAmount += ((je.lines as any[]) || []).reduce(
        (t, l) => t + toNum(l.debit),
        0,
      )
    }
    for (const line of (je.lines as any[]) || []) {
      const accountId = idOf(line.account)
      if (accountId == null) continue
      addTo(allSums, accountId, toNum(line.debit), toNum(line.credit))
      if (!isOpening) {
        addTo(ordinaryPlusClosingSums, accountId, toNum(line.debit), toNum(line.credit))
      }
      if (!isOpening && !isClosing) {
        addTo(ordinarySums, accountId, toNum(line.debit), toNum(line.credit))
      }
    }
  }

  // Carry any opening-position amount into the all-sums position.
  for (const [accountId, sum] of openingSums) {
    addTo(allSums, accountId, sum.debit, sum.credit)
    // Opening positions are not period movement; keep them out of the P&L.
  }

  return {
    openingSums,
    allSums,
    ordinarySums,
    ordinaryPlusClosingSums,
    openingSource,
    openingEntriesExcluded,
    closingEntriesExcluded,
    openingPostedLinked,
    openingUnpostedAdded,
    openingDraftIgnored,
    transferEntries,
    transferGrossAmount: round2(transferGrossAmount),
    integrityWarnings: warnings,
  }
}

async function loadJournalForProfitLoss(
  payload: any,
  ctx: StatementContext,
): Promise<JournalLoad> {
  const warnings: string[] = []
  const { targetTenantIds } = ctx

  const from = ctx.period.from ? dayStartISO(ctx.period.from) : null
  const to = ctx.period.to ? dayEndISO(ctx.period.to) : null

  const where: any = {
    and: [{ status: { equals: 'posted' } }, { tenant: { in: targetTenantIds } }],
  }
  if (from) where.and.push({ date: { greater_than_equal: from } })
  if (to) where.and.push({ date: { less_than_equal: to } })

  const movements = await fetchAll(payload, 'journal-entries', where, 500)

  // Opening-balance JE ids for the fiscal year: excluded defensively even if
  // the isOpenBalanceEntry flag was never set by an older importer.
  let linkedObJeIds = new Set<number>()
  if (ctx.fyDoc) {
    const obDocs = await fetchAll(
      payload,
      'opening-balances',
      { and: [{ fiscalYear: { equals: ctx.fyDoc.id } }, { tenant: { in: targetTenantIds } }] },
      500,
    )
    linkedObJeIds = new Set(
      obDocs.map((o) => idOf(o.postedJournalEntry)).filter((v): v is number => v != null),
    )
  }

  const ordinarySums: SumMap = new Map()
  let excludedOpening = 0
  let excludedClosing = 0
  let transferEntries = 0
  let transferGrossAmount = 0

  for (const je of movements) {
    const isOpening = je.isOpenBalanceEntry === true || linkedObJeIds.has(Number(je.id))
    const isClosing = je.closingBatch != null
    const excluded = isOpening || isClosing
    if (isOpening) excludedOpening += 1
    if (isClosing) excludedClosing += 1
    if (je.transferRef) {
      transferEntries += 1
      transferGrossAmount += ((je.lines as any[]) || []).reduce(
        (t, l) => t + toNum(l.debit),
        0,
      )
    }
    if (excluded) continue
    for (const line of (je.lines as any[]) || []) {
      const accountId = idOf(line.account)
      if (accountId == null) continue
      addTo(ordinarySums, accountId, toNum(line.debit), toNum(line.credit))
    }
  }

  return {
    openingSums: new Map(),
    allSums: new Map(),
    ordinarySums,
    ordinaryPlusClosingSums: new Map(),
    openingSource: 'none',
    openingEntriesExcluded: excludedOpening,
    closingEntriesExcluded: excludedClosing,
    openingPostedLinked: 0,
    openingUnpostedAdded: 0,
    openingDraftIgnored: 0,
    transferEntries,
    transferGrossAmount: round2(transferGrossAmount),
    integrityWarnings: warnings,
  }
}

// ---------------------------------------------------------------------------
// Account metadata + consolidation rows
// ---------------------------------------------------------------------------

type AccountMeta = {
  account: any
  groupName: string | null
  groupTrail: string[]
}

async function loadAccountMeta(
  payload: any,
  payloadAccountIds: number[],
): Promise<Map<number, AccountMeta>> {
  const accounts = payloadAccountIds.length
    ? await fetchAll(payload, 'gl-accounts', { id: { in: payloadAccountIds } }, 500)
    : []
  const byId = new Map<number, any>(accounts.map((a) => [Number(a.id), a]))

  const groupIds = Array.from(
    new Set(
      accounts
        .map((a) => idOf(a.group))
        .filter((v): v is number => v != null),
    ),
  )
  const groups = groupIds.length
    ? await fetchAll(payload, 'account-groups', { id: { in: groupIds } }, 500)
    : []
  const groupById = new Map<number, any>(groups.map((g) => [Number(g.id), g]))

  const trailFor = (account: any): string[] => {
    const trail: string[] = []
    let groupId = idOf(account.group)
    let guard = 0
    while (groupId != null && guard < 6) {
      const group = groupById.get(groupId)
      if (!group) break
      const name = typeof group.name === 'string' ? group.name : null
      if (name) trail.push(name)
      groupId = idOf(group.parent)
      guard += 1
    }
    return trail
  }

  const result = new Map<number, AccountMeta>()
  for (const account of accounts) {
    const trail = trailFor(account)
    result.set(Number(account.id), {
      account,
      groupName: trail[0] ?? null,
      groupTrail: trail,
    })
  }
  return result
}

function classifyForReport(
  name: unknown,
  code: unknown,
  type: unknown,
  meta: { groupName: string | null; groupTrail: string[]; financialStatement: unknown; previousSection: unknown; closingRole: unknown },
): ClassificationDecision {
  return classifyAccount({
    name: typeof name === 'string' ? name : '',
    code: typeof code === 'string' ? code : null,
    type: typeof type === 'string' ? type : null,
    groupName: meta.groupName,
    groupTrail: meta.groupTrail,
    financialStatement: typeof meta.financialStatement === 'string' ? meta.financialStatement : null,
    previousSection: typeof meta.previousSection === 'string' ? meta.previousSection : null,
    closingRole: typeof meta.closingRole === 'string' ? meta.closingRole : null,
  })
}

type ConsolidationContext = {
  payload: any
  parentId: number
  accounts: Map<number, AccountMeta>
}

async function resolveOffsets(
  cctx: ConsolidationContext,
  accountIds: number[],
): Promise<Map<number, RowInfo>> {
  const { payload, parentId, accounts } = cctx
  const result = new Map<number, RowInfo>()

  const mappings = accountIds.length
    ? await fetchAll(
        payload,
        'account-mappings',
        { sourceAccount: { in: accountIds } },
        500,
      )
    : []

  const activeByAccount = new Map<number, any>()
  for (const mapping of mappings) {
    const accountId = idOf(mapping.sourceAccount)
    if (accountId == null) continue
    if (mapping.status === 'active') activeByAccount.set(accountId, mapping)
  }

  const templateIds = Array.from(
    new Set(
      [...activeByAccount.values()]
        .map((m) => idOf(m.parentTemplateAccount))
        .filter((v): v is number => v != null),
    ),
  )
  const templates = templateIds.length
    ? await fetchAll(payload, 'coa-template-accounts', { id: { in: templateIds } }, 500)
    : []
  const templateById = new Map<number, any>(templates.map((t) => [Number(t.id), t]))

  for (const accountId of accountIds) {
    const meta = accounts.get(accountId)
    if (!meta) continue
    const a = meta.account
    const ownAccount = { id: accountId, code: a.code ?? null, name: a.name }
    const mapping = activeByAccount.get(accountId)

    if (mapping) {
      const mappingParent = idOf(mapping.parentTenant)
      const templateId = idOf(mapping.parentTemplateAccount)
      const template = templateId != null ? templateById.get(templateId) : null
      let invalidReason = ''
      if (mappingParent != null && mappingParent !== parentId) {
        invalidReason = 'mapping-scope-mismatch'
      } else if (!template) {
        invalidReason = 'mapping-missing-template'
      } else {
        const validation = await computeMappingValidation(payload, mapping)
        if (!isMappingActivatable(validation) || template.active === false) {
          invalidReason = 'invalid-mapping'
        }
      }

      if (!invalidReason) {
        // Consolidated onto a parent template account.
        const tmplSection = isStatementSection(template.statementSection)
          ? (template.statementSection as StatementSection)
          : null
        let section = tmplSection
        let source = 'mapped-template'
        let requiresReview = false
        if (!section) {
          const decision = classifyForReport(template.name, template.code, template.type, {
            groupName: null,
            groupTrail: [],
            financialStatement: template.financialStatement,
            previousSection: null,
            closingRole: null,
          })
          section = decision.section
          source = 'mapped-template'
          requiresReview = decision.requiresReview
        }
        result.set(accountId, {
          key: `tmpl:${template.id}`,
          account: { id: Number(template.id), code: template.code ?? null, name: template.name },
          template: true,
          section,
          classificationSource: source,
          requiresReview,
          mapped: true,
          accountIds: [accountId],
          tenants: [idOf(a.tenant) as number].filter((v) => v != null),
        })
        continue
      }
    }

    // Not consolidated: fall back to the account's own row.
    const section = isStatementSection(a.statementSection)
      ? (a.statementSection as StatementSection)
      : null
    if (section) {
      result.set(accountId, {
        key: `acct:${accountId}`,
        account: ownAccount,
        template: false,
        section,
        classificationSource: 'explicit',
        requiresReview: false,
        mapped: !!mapping,
        accountIds: [accountId],
        tenants: [idOf(a.tenant) as number].filter((v) => v != null),
      })
      continue
    }

    const decision = classifyForReport(a.name, a.code, a.type, {
      groupName: meta.groupName,
      groupTrail: meta.groupTrail,
      financialStatement: a.financialStatement,
      previousSection: a.statementSection,
      closingRole: a.closingRole,
    })
    result.set(accountId, {
      key: `acct:${accountId}`,
      account: ownAccount,
      template: false,
      section: decision.section,
      classificationSource: decision.source,
      requiresReview: decision.requiresReview,
      mapped: false,
      accountIds: [accountId],
      tenants: [idOf(a.tenant) as number].filter((v) => v != null),
    })
  }

  // Exceptions are computed separately (see `collectConsolidationExceptions`).
  return result
}

async function collectConsolidationExceptions(
  cctx: ConsolidationContext,
  accountIds: number[],
  sums: SumMap,
  rowInfo: Map<number, RowInfo>,
): Promise<ExceptionRow[]> {
  const { payload, parentId, accounts } = cctx
  const exceptions: ExceptionRow[] = []
  const mappings = accountIds.length
    ? await fetchAll(payload, 'account-mappings', { sourceAccount: { in: accountIds } }, 500)
    : []
  const byAccount = new Map<number, any[]>()
  for (const mapping of mappings) {
    const accountId = idOf(mapping.sourceAccount)
    if (accountId == null) continue
    if (!byAccount.has(accountId)) byAccount.set(accountId, [])
    byAccount.get(accountId)!.push(mapping)
  }

  for (const accountId of accountIds) {
    const meta = accounts.get(accountId)
    const sum = sums.get(accountId) || blankSum()
    if (!meta) continue
    const a = meta.account
    const amount = round2(sum.debit - sum.credit)
    const mine = byAccount.get(accountId) || []
    const active = mine.find((m) => m.status === 'active')
    const info = rowInfo.get(accountId)
    const accountRef = { id: accountId, code: a.code ?? null, name: a.name }
    const tenantId = idOf(a.tenant)

    if (info && info.classificationSource === 'unresolved') {
      exceptions.push({
        type: 'classification-unresolved',
        account: accountRef,
        tenant: tenantId,
        amount,
        message: 'Account has no usable statement classification; excluded from statement sections.',
      })
      continue
    }
    if (info && info.requiresReview && info.classificationSource !== 'explicit' && info.classificationSource !== 'mapped-template') {
      exceptions.push({
        type: 'classifier-fallback',
        account: accountRef,
        tenant: tenantId,
        amount,
        message: `Statement section inferred by classifier (${info.classificationSource}); review recommended.`,
      })
    }

    if (!active) {
      if (mine.length) {
        exceptions.push({
          type: 'inactive-mapping',
          account: accountRef,
          tenant: tenantId,
          amount,
          message: 'Only inactive account mappings exist; the account is presented on its own row.',
        })
      } else if (tenantId != null && tenantId !== parentId) {
        exceptions.push({
          type: 'unmapped-account',
          account: accountRef,
          tenant: tenantId,
          amount,
          message: 'Branch account has no active mapping to a parent template account; presented on its own row.',
        })
      }
      continue
    }

    const mappingParent = idOf(active.parentTenant)
    if (mappingParent != null && mappingParent !== parentId) {
      exceptions.push({
        type: 'mapping-scope-mismatch',
        account: accountRef,
        tenant: tenantId,
        amount,
        message: 'Mapping points to a different parent accounting entity; not consolidated.',
      })
      continue
    }
    const templateId = idOf(active.parentTemplateAccount)
    const validation = await computeMappingValidation(payload, active)
    if (!isMappingActivatable(validation) || templateId == null) {
      exceptions.push({
        type: 'invalid-mapping',
        account: accountRef,
        tenant: tenantId,
        amount,
        message: 'Active mapping fails the Phase 5.3.1 validation policy; the account is presented on its own row.',
      })
    }
  }
  return exceptions
}

// ---------------------------------------------------------------------------
// Statement assembly
// ---------------------------------------------------------------------------

type AssembledRows = {
  rows: StatementRow[]
  exceptions: ExceptionRow[]
  unclassified: StatementRow[]
}

async function assembleRows(
  payload: any,
  parentId: number,
  sums: SumMap,
  inScopeTenantIds: number[],
): Promise<AssembledRows> {
  const accountIds = [...sums.keys()].filter((id) => {
    const s = sums.get(id)!
    return Math.abs(s.debit) > 0 || Math.abs(s.credit) > 0
  })
  if (!accountIds.length) {
    return { rows: [], exceptions: [], unclassified: [] }
  }

  const accounts = await loadAccountMeta(payload, accountIds)
  const cctx: ConsolidationContext = { payload, parentId, accounts }
  const offsetByAccount = await resolveOffsets(cctx, accountIds)
  const exceptions = await collectConsolidationExceptions(cctx, accountIds, sums, offsetByAccount)

  const rowMap = new Map<string, StatementRow>()
  const unclassified: StatementRow[] = []

  for (const accountId of accountIds) {
    const info = offsetByAccount.get(accountId)
    const sum = sums.get(accountId) || blankSum()
    if (!info) continue
    const section = info.section
    const statement = sectionStatement(section)
    const normalBalance = section ? SECTION_META[section].normalBalance : 'debit'
    const amount = section ? signedBySection(section, sum) : round2(sum.debit - sum.credit)

    let row = rowMap.get(info.key)
    if (!row) {
      row = {
        key: info.key,
        account: info.account,
        section,
        statement,
        contra: section ? SECTION_META[section].isContra : false,
        normalBalance,
        debit: 0,
        credit: 0,
        amount: 0,
        mapped: info.mapped,
        source: info.classificationSource,
        requiresReview: info.requiresReview,
        accountIds: [],
        tenants: [],
      }
      rowMap.set(info.key, row)
    }
    row.debit = round2(row.debit + sum.debit)
    row.credit = round2(row.credit + sum.credit)
    row.amount = section ? signedBySection(section, { debit: row.debit, credit: row.credit }) : round2(row.debit - row.credit)
    for (const id of info.accountIds) if (!row.accountIds.includes(id)) row.accountIds.push(id)
    for (const tenant of info.tenants) if (!row.tenants.includes(tenant)) row.tenants.push(tenant)
    if (!section) {
      if (!unclassified.some((r) => r.key === row!.key)) unclassified.push(row)
    }
  }

  const rows = [...rowMap.values()]
  return { rows, exceptions, unclassified }
}

function sortRows(rows: StatementRow[]): StatementRow[] {
  return [...rows].sort((x, y) => {
    const xc = String(x.account?.code ?? '')
    const yc = String(y.account?.code ?? '')
    if (xc !== yc) return xc.localeCompare(yc)
    return String(x.account?.name ?? '').localeCompare(String(y.account?.name ?? ''))
  })
}

function buildSections(
  rows: StatementRow[],
  sections: readonly StatementSection[],
): Record<string, StatementSectionBlock> {
  const out: Record<string, StatementSectionBlock> = {}
  for (const section of sections) {
    const sectionRows = sortRows(rows.filter((r) => r.section === section))
    out[section] = {
      section,
      label: SECTION_META[section].label,
      isContra: SECTION_META[section].isContra,
      total: round2(sectionRows.reduce((t, r) => t + r.amount, 0)),
      rows: sectionRows,
    }
  }
  return out
}

function sectionTotals(
  sections: Record<string, StatementSectionBlock>,
): Record<StatementSection, number> {
  const out = {} as Record<StatementSection, number>
  for (const section of STATEMENT_SECTION_ORDER) {
    out[section] = sections[section]?.total ?? 0
  }
  return out
}

function scopePayload(ctx: StatementContext) {
  return {
    parentTenant: ctx.scope.parentTenant,
    tenants: ctx.scope.tenants,
    model: ctx.scope.model,
    mixedModel: ctx.scope.mixedModel,
    modelGroups: ctx.scope.modelGroups,
    branchFilter: ctx.scope.branchFilter,
  }
}

function periodPayload(ctx: StatementContext, asOf: string | null) {
  return {
    fiscalYearId: ctx.fyDoc?.id ?? null,
    fiscalYearLabel: ctx.fyDoc?.label ?? null,
    from: ctx.period.from ?? null,
    to: ctx.period.to ?? null,
    fyStart: ctx.fyStart,
    asOf,
  }
}

function disclosures(
  ctx: StatementContext,
  load: JournalLoad,
  statement: 'balance-sheet' | 'income-statement',
) {
  const mixed = ctx.scope.mixedModel
  return {
    interBranchElimination: {
      status: 'deferred' as const,
      detectedTransferEntries: load.transferEntries,
      grossTransferAmount: load.transferGrossAmount,
      note: 'Inter-branch eliminations are deferred in v1; statements present gross balances.',
    },
    mixedModel: mixed
      ? {
          mixed: true,
          model: 'mixed' as const,
          groups: ctx.scope.modelGroups,
          note: 'Commercial and non-profit entities are consolidated together by explicit request; per-model groups are disclosed and eliminated amounts are not adjusted.',
        }
      : {
          mixed: false,
          model: ctx.scope.model,
          groups: ctx.scope.modelGroups,
          note: null,
        },
    openingBalances:
      statement === 'balance-sheet'
        ? {
            source: load.openingSource,
            postedLinkedEntries: load.openingPostedLinked,
            unpostedEntriesAdded: load.openingUnpostedAdded,
            draftEntriesIgnored: load.openingDraftIgnored,
          }
        : {
            source: load.openingSource,
            excludedOpeningEntries: load.openingEntriesExcluded,
            excludedClosingEntries: load.closingEntriesExcluded,
          },
    modelBasisNote:
      ctx.scope.model === 'non_profit'
        ? 'Non-profit scope: closing equity uses the accumulated fund role.'
        : ctx.scope.model === 'commercial'
          ? 'Commercial scope: closing equity uses the retained earnings role.'
          : 'Mixed scope: commercial retained earnings and non-profit accumulated fund are both preserved.',
  }
}

function metadata() {
  return {
    generatedAt: new Date().toISOString(),
    engineVersion: ENGINE_VERSION,
  }
}

// ---------------------------------------------------------------------------
// Profit & Loss
// ---------------------------------------------------------------------------

export async function computeConsolidatedProfitLoss(
  payload: any,
  user: any,
  params: ConsolidatedStatementParams = {},
) {
  const ctx = await buildContext(payload, user, params)
  const load = await loadJournalForProfitLoss(payload, ctx)
  const assembled = await assembleRows(
    payload,
    ctx.parentId,
    load.ordinarySums,
    ctx.targetTenantIds,
  )
  const pnlRows = assembled.rows.filter((r) => r.statement === 'income-statement')
  const unclassified = assembled.rows.filter((r) => r.section == null)
  const sections = buildSections(pnlRows, PNL_SECTIONS)
  const totalsBySection = sectionTotals(sections)
  const t = totalsBySection

  const netIncome = round2(t.income - t.contra_income)
  const netCostOfSales = round2(t.cost_of_sales - t.contra_cost_of_sales)
  const grossProfit = round2(netIncome - netCostOfSales)
  const operatingResult = round2(grossProfit - t.operating_expense)
  const netProfit = round2(operatingResult + t.other_income - t.other_expense)

  return {
    statement: 'profit-loss' as const,
    financialStatement: 'income-statement' as const,
    scope: scopePayload(ctx),
    period: periodPayload(ctx, null),
    sections,
    totals: {
      income: t.income,
      contraIncome: t.contra_income,
      netIncome,
      costOfSales: t.cost_of_sales,
      contraCostOfSales: t.contra_cost_of_sales,
      netCostOfSales,
      grossProfit,
      operatingExpense: t.operating_expense,
      operatingResult,
      otherIncome: t.other_income,
      otherExpense: t.other_expense,
      netProfit,
    },
    exceptions: assembled.exceptions,
    unclassified,
    disclosures: disclosures(ctx, load, 'income-statement'),
    integrityWarnings: load.integrityWarnings,
    reconciled:
      load.integrityWarnings.length === 0 && unclassified.length === 0,
    metadata: metadata(),
  }
}

// ---------------------------------------------------------------------------
// Balance Sheet
// ---------------------------------------------------------------------------

export async function computeConsolidatedBalanceSheet(
  payload: any,
  user: any,
  params: ConsolidatedStatementParams = {},
) {
  const ctx = await buildContext(payload, user, params)
  if (!ctx.asOf) {
    throw new ConsolidatedStatementError(
      'MISSING_AS_OF_DATE',
      'A fiscal year or as-of date is required for a Balance Sheet',
    )
  }
  const load = await loadJournalForBalanceSheet(payload, ctx)
  const assembled = await assembleRows(
    payload,
    ctx.parentId,
    load.allSums,
    ctx.targetTenantIds,
  )

  // Balance-sheet sections: open to date.
  const bsRows = assembled.rows.filter((r) => r.statement === 'balance-sheet')
  const unclassified = assembled.rows.filter((r) => r.section == null)
  const sections = buildSections(bsRows, BALANCE_SHEET_SECTIONS)
  const t = sectionTotals(sections)

  const currentAssets = round2(t.current_asset - t.contra_asset)
  const netAssets = round2(currentAssets + t.non_current_asset)
  const totalAssets = netAssets
  const liabilities = round2(t.current_liability + t.non_current_liability)
  const equity = round2(
    t.equity_capital +
      t.equity_retained_earnings +
      t.equity_accumulated_fund +
      t.equity_other,
  )

  // Current-year result = credit-minus-debit balance of every P&L account as of
  // the date. This is FY-start → as-of, includes closing entries (which fold
  // the result into equity), and is not limited by the P&L selection window.
  const pnlAccountIds = [...load.allSums.keys()]
  let currentYearResult = 0
  let preClosingResult = 0
  {
    const meta = await loadAccountMeta(payload, pnlAccountIds)
    for (const accountId of pnlAccountIds) {
      const info = assembled.rows.find((r) => r.accountIds.includes(accountId))
      const section = info?.section ?? null
      const isPnl =
        section != null
          ? SECTION_META[section].financialStatement === 'income-statement'
          : (() => {
              const account = meta.get(accountId)?.account
              return account?.type === 'income' || account?.type === 'expense'
            })()
      if (!isPnl) continue
      const all = load.allSums.get(accountId) || blankSum()
      const preClosing = load.ordinaryPlusClosingSums.get(accountId) || blankSum()
      currentYearResult += all.credit - all.debit
      preClosingResult += preClosing.credit - preClosing.debit
    }
  }
  currentYearResult = round2(currentYearResult)
  preClosingResult = round2(preClosingResult)

  const totalEquity = round2(equity + currentYearResult)
  const liabilitiesAndEquity = round2(liabilities + totalEquity)

  const unclassifiedDebit = round2(unclassified.reduce((s, r) => s + r.debit, 0))
  const unclassifiedCredit = round2(unclassified.reduce((s, r) => s + r.credit, 0))
  const balanced =
    unclassified.length === 0 &&
    Math.abs(totalAssets - liabilitiesAndEquity) <= EPSILON

  const hasClosingWithinScope = load.closingEntriesExcluded > 0
  const warnings = [...load.integrityWarnings]
  if (!balanced) {
    warnings.push(
      `Balance Sheet does not balance: assets ${totalAssets} vs liabilities + equity ${liabilitiesAndEquity}.`,
    )
  }
  if (unclassified.length) {
    warnings.push(
      `${unclassified.length} account(s) have no usable statement classification and are outside the statement totals.`,
    )
  }

  return {
    statement: 'balance-sheet' as const,
    financialStatement: 'balance-sheet' as const,
    scope: scopePayload(ctx),
    period: periodPayload(ctx, ctx.asOf),
    sections,
    totals: {
      currentAssets,
      nonCurrentAssets: t.non_current_asset,
      contraAssets: t.contra_asset,
      netAssets,
      assets: totalAssets,
      liabilities,
      currentLiabilities: t.current_liability,
      nonCurrentLiabilities: t.non_current_liability,
      equity,
      currentYearResult,
      totalEquity,
      liabilitiesAndEquity,
    },
    resultBasis: {
      fromFiscalYearStart: ctx.fyStart,
      asOf: ctx.asOf,
      basis: ctx.fyStart ? 'fiscal-year-to-date' : 'all-posted-to-date',
      preClosingResult,
      closingPostedWithinScope: hasClosingWithinScope,
      currentYearResult,
    },
    exceptions: assembled.exceptions,
    unclassified,
    unclassifiedTotals: { debit: unclassifiedDebit, credit: unclassifiedCredit },
    disclosures: disclosures(ctx, load, 'balance-sheet'),
    integrityWarnings: warnings,
    balanced,
    reconciled: balanced && warnings.length === 0 && unclassified.length === 0,
    metadata: metadata(),
  }
}
