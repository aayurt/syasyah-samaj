import {
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import { ValidationError, type CollectionConfig } from 'payload'
import { assignTenant } from '@/utilities/tenantScope'
import { assertAccountsBelongToTenant } from '@/utilities/tenantIntegrity'
import { resolveScopedTenant, isCentralUser } from '@/access/tenantScoped'
import { isBillingUser } from '@/access/tenantScoped'
import { toNum, round2 } from '@/utilities/journalValidation'
import { validateOpeningBatch } from '@/utilities/accountingValidation'
import { summarizeOpeningPositions } from '@/utilities/openingPositions'

/**
 * P4 company-level opening balances, tied to a fiscal year.
 *
 * Each record is the opening balance of one GL account at the start of one
 * fiscal year for one tenant. The Opening Balances wizard in the SPA writes
 * these per selected fiscal year, so the "what the books opened with" for
 * each period is captured independently of the point-in-time COA default
 * (`gl-accounts.openingBalance`), keeping cooperation setup (the wizard)
 * and per-party opening balances (set when the party is created) as separate
 * concerns.
 *
 * Amounts are DIRECTIONAL: `amount = debit - credit`, independent of account
 * type. A positive amount is a debit balance, a negative amount is a credit
 * balance. Never flip the sign by account type — reports and the year-end close
 * consume this directional value directly.
 */
/**
 * Trusted in-code write contexts.
 *
 * Direct CRUD (REST / GraphQL / local API without one of these flags) may only
 * ever create or keep DRAFT opening balances: the workflow fields are owned by
 * the server's approve/post/reverse endpoints and by the FiscalYears close
 * routine. `openingWorkflow` is set by this collection's own endpoints;
 * `systemOpeningWrite` is set by the fiscal close when it carries positions
 * into a successor year.
 */
function isTrustedOpeningWrite(req: any): boolean {
  return req?.context?.systemOpeningWrite === true || req?.context?.openingWorkflow === true
}

function openingValidationError(message: string, path = 'batch'): ValidationError {
  return new ValidationError({
    collection: 'opening-balances',
    errors: [{ message, path }],
  })
}

/** Normalize a relationship value (id or populated { id }) to a numeric id. */
function refId(value: unknown): number | null {
  if (value == null) return null
  const raw = typeof value === 'object' ? (value as any).id : value
  if (raw == null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/**
 * Collection-level guard: opening balances cannot be written for a closed
 * fiscal year. Defense in depth — the save-wizard endpoint also checks this
 * before mutating, but the hook protects any write path. The fiscal-year is
 * resolved from the incoming data, falling back to the existing document on
 * update, and trusted workflow writes may pass through.
 */
async function assertFiscalYearOpenForWrite({
  req,
  fyRef,
  path = 'fiscalYear',
}: {
  req: any
  fyRef: unknown
  path?: string
}): Promise<void> {
  if (isTrustedOpeningWrite(req)) return
  const fyId = refId(fyRef)
  if (!fyId) return
  const fy = await req.payload.findByID({
    collection: 'fiscal-years',
    id: fyId,
    depth: 0,
    overrideAccess: true,
  })
  if (fy && (fy as any).status === 'closed') {
    throw openingValidationError(
      'Cannot write opening balances for a closed fiscal year. Reopen the fiscal year or choose an open one.',
      path,
    )
  }
}

/**
 * Workflow-field write protection.
 *
 * The status/posting/approval columns are server-owned. Without a trusted
 * context this hook:
 *  - forces `status = 'draft'` and clears posting/reversal/rejection fields on
 *    create and on edits of editable (non-posted) rows, so direct CRUD cannot
 *    approve/post a batch;
 *  - freezes account/fiscalYear/amount/status on rows that are already `posted`
 *    or `reversed`, preserving their audit columns.
 */
async function guardWorkflowFields({ data, req, operation, originalDoc }: any): Promise<any> {
  const d = data as any
  if (!d) return data
  const existing = originalDoc as any

  // Closed-year guard: use the submitted FY when present, else the stored one
  // (updates that omit `fiscalYear` must not slip through).
  await assertFiscalYearOpenForWrite({ req, fyRef: d.fiscalYear ?? existing?.fiscalYear })

  if (isTrustedOpeningWrite(req)) return data

  const CLEARED_ON_DRAFT = [
    'postedJournalEntry',
    'postedBy',
    'postedAt',
    'reversedBy',
    'reversedAt',
    'rejectionReason',
    'sourceBatch',
  ] as const

  if (operation === 'create') {
    d.status = 'draft'
    d.postedToJournal = false
    for (const field of CLEARED_ON_DRAFT) d[field] = null
    return data
  }

  if (operation !== 'update') return data

  const isFinal = existing?.status === 'posted' || existing?.status === 'reversed'
  if (isFinal) {
    const frozen: Array<{ field: string; same: (a: unknown, b: unknown) => boolean }> = [
      { field: 'account', same: (a, b) => refId(a) === refId(b) },
      { field: 'fiscalYear', same: (a, b) => refId(a) === refId(b) },
      { field: 'amount', same: (a, b) => Math.abs(round2(Number(a)) - round2(Number(b))) <= 0.01 },
      { field: 'status', same: (a, b) => String(a) === String(b) },
    ]
    for (const { field, same } of frozen) {
      if (field in d && !same(d[field], existing?.[field])) {
        throw openingValidationError(
          `Opening-balance rows that are ${existing.status} are final: ${field} cannot be changed. Use the reversal workflow instead.`,
          field,
        )
      }
    }
    // Keep the stored workflow/audit values; ignore forged edits.
    for (const field of ['postedToJournal', ...CLEARED_ON_DRAFT]) {
      if (field in d) delete d[field]
    }
    d.status = existing.status
    return data
  }

  // Editable row (draft/approved/rejected): any direct edit demotes it back to
  // draft and strips server-owned fields.
  d.status = 'draft'
  d.postedToJournal = false
  for (const field of CLEARED_ON_DRAFT) d[field] = null
  return data
}

/**
 * Opening positions are balance-sheet only. Income and expense accounts are
 * period results and must be carried through the profit-and-loss close, never
 * through an opening-balance row.
 */
async function rejectIncomeExpenseAccount({ data, req }: any): Promise<any> {
  const d = data as any
  const accountId = refId(d?.account)
  if (!accountId) return data
  const account = (await req.payload.findByID({
    collection: 'gl-accounts',
    id: accountId,
    depth: 0,
    overrideAccess: true,
  })) as any
  // Missing/cross-tenant accounts are reported by assertAccountsBelongToTenant.
  if (!account) return data
  const type = String(account.type ?? '')
  if (type === 'income' || type === 'expense') {
    throw openingValidationError(
      `Opening balances can only be set for balance-sheet accounts; "${account.code ?? accountId} — ${account.name ?? ''}" is ${type === 'income' ? 'an income' : 'an expense'} account.`,
      'account',
    )
  }
  return data
}

/**
 * Upper bound for a single opening balance. Anything larger is almost certainly
 * a data-entry error (or a numeric overflow attempt) and is rejected instead of
 * being stored.
 */
export const MAX_OPENING_AMOUNT = 1_000_000_000_000

/** GL account types that may carry an opening position (balance-sheet only). */
const BALANCE_SHEET_TYPES = new Set(['asset', 'liability', 'equity'])

/** Shape of a single save-wizard balance line after normalization. */
export type OpeningWizardLine = { account: number; amount: number }

export type OpeningWizardIssue = {
  code: string
  message: string
  path?: string
  accountId?: number | null
}

/**
 * Normalize + validate the raw save-wizard balance payload before any DB write:
 *  - every account id must be present and every amount finite;
 *  - absurd (|amount| > MAX_OPENING_AMOUNT) amounts are rejected;
 *  - duplicate account ids are collapsed when they carry the same amount and
 *    rejected as conflicting when they do not (no silent last-wins).
 * Returns either normalized lines or the collected issues (never both).
 */
export function normalizeWizardBalances(
  raw: unknown,
): { lines: OpeningWizardLine[]; issues: OpeningWizardIssue[] } {
  const issues: OpeningWizardIssue[] = []
  const grouped = new Map<number, number>()
  const input = Array.isArray(raw) ? raw : []

  if (input.length === 0) {
    issues.push({ code: 'OPEN-012', message: 'At least one opening-balance line is required.', path: 'balances' })
  }

  input.forEach((entry: any, i: number) => {
    const ref = `line ${i + 1}`
    const accountId = refId(entry?.account)
    if (!accountId) {
      issues.push({ code: 'OPEN-003', message: `${ref}: account is required.`, path: 'account' })
      return
    }

    const numeric = typeof entry?.amount === 'string' ? Number(entry.amount) : entry?.amount
    if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
      issues.push({ code: 'OPEN-012', message: `${ref}: amount must be a finite number.`, path: 'amount', accountId })
      return
    }

    const amount = round2(numeric)
    if (Math.abs(amount) > MAX_OPENING_AMOUNT) {
      issues.push({
        code: 'OPEN-012',
        message: `${ref}: amount ${amount} exceeds the maximum allowed opening balance of ${MAX_OPENING_AMOUNT}.`,
        path: 'amount',
        accountId,
      })
      return
    }

    const previous = grouped.get(accountId)
    if (previous === undefined) {
      grouped.set(accountId, amount)
      return
    }
    if (Math.abs(previous - amount) > 0.005) {
      issues.push({
        code: 'OPEN-009',
        message: `${ref}: account #${accountId} appears multiple times with conflicting amounts (${previous} vs ${amount}). Consolidate it into a single line.`,
        path: 'account',
        accountId,
      })
    }
    // Identical duplicates collapse to one line.
  })

  return { lines: [...grouped.entries()].map(([account, amount]) => ({ account, amount })), issues }
}

/** Load GL accounts by id, keyed by numeric id (depth 0, bypassing access). */
async function loadGlAccounts(payload: any, ids: number[]): Promise<Map<number, any>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const res = await payload.find({
    collection: 'gl-accounts',
    where: { id: { in: unique } },
    limit: unique.length,
    depth: 0,
    overrideAccess: true,
  })
  return new Map((res.docs as any[]).map((account) => [Number(account.id), account]))
}

/**
 * Delete the existing non-posted (draft/approved/rejected) opening-balance rows
 * for one fiscal year + tenant. Posted rows are never touched. Returns the
 * number of rows removed. Used by save-wizard before re-inserting a batch and
 * by the all-zero submit path.
 */
async function clearNonPostedBatch({
  req,
  fiscalYear,
  tenant,
}: {
  req: any
  fiscalYear: number
  tenant: number | string
}): Promise<number> {
  const existing = await req.payload.find({
    collection: 'opening-balances',
    where: {
      and: [
        { fiscalYear: { equals: fiscalYear } },
        { tenant: { equals: tenant } },
        { status: { not_equals: 'posted' } },
      ],
    },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  for (const doc of existing.docs as any[]) {
    await req.payload.delete({
      collection: 'opening-balances',
      id: doc.id,
      overrideAccess: true,
      context: { openingWorkflow: true },
    })
  }
  return existing.totalDocs
}

/**
 * Party-vs-GL opening reconciliation for `/validate`.
 *
 * The party subledger and the GL control account are two stores of the same
 * opening position; if they disagree the control accounts are under/overstated.
 * Both sides are compared in the DIRECTIONAL debit-positive convention:
 *   - `gl`      = sum of opening-balances amounts for the FY on the resolved
 *                 control account(s) (debit-positive);
 *   - `parties` = sum of `parties.openingBalance` for the side's party types
 *                 (field contract: positive = they owe you).
 * `difference = round2(gl - parties)`; a non-zero difference raises a warning.
 *
 * Control account resolution: the party-level `receivableAccount` /
 * `payableAccount` override wins, otherwise the `billing-settings` global
 * default applies. A side with no resolvable control account is returned as
 * null (nothing to reconcile against).
 */
export async function buildPartyOpeningReconciliation({
  req,
  tenantId,
  glByAccount,
}: {
  req: any
  tenantId: number | string | null
  glByAccount: Map<number, number>
}): Promise<{
  receivable: { gl: number; parties: number; difference: number } | null
  payable: { gl: number; parties: number; difference: number } | null
  warnings: string[]
}> {
  const warnings: string[] = []
  const out: {
    receivable: { gl: number; parties: number; difference: number } | null
    payable: { gl: number; parties: number; difference: number } | null
    warnings: string[]
  } = { receivable: null, payable: null, warnings }

  if (!tenantId) {
    warnings.push('Party reconciliation skipped because no tenant was resolved for this request.')
    return out
  }

  const settings: any = await req.payload
    .findGlobal({ slug: 'billing-settings', depth: 0, overrideAccess: true })
    .catch(() => null)
  const defaultReceivable = refId(settings?.receivableAccount)
  const defaultPayable = refId(settings?.payableAccount)

  const partiesRes = await req.payload.find({
    collection: 'parties',
    where: { tenant: { equals: tenantId } },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  const parties = partiesRes.docs as any[]

  for (const side of ['receivable', 'payable'] as const) {
    const isReceivable = side === 'receivable'
    const label = isReceivable ? 'Receivable' : 'Payable'
    const defaultControl = isReceivable ? defaultReceivable : defaultPayable
    const controlIds = new Set<number>()
    if (defaultControl != null) controlIds.add(defaultControl)

    let partiesTotal = 0
    let unresolved = 0
    for (const party of parties) {
      const type = String(party.type ?? '')
      const applies = type === 'both' || (isReceivable ? type === 'customer' : type === 'vendor')
      if (!applies) continue

      const override = refId(isReceivable ? party.receivableAccount : party.payableAccount)
      const control = override ?? defaultControl
      if (control == null) {
        unresolved += 1
        continue
      }
      controlIds.add(control)
      partiesTotal = round2(partiesTotal + round2(toNum(party.openingBalance)))
    }

    if (controlIds.size === 0) {
      if (parties.length > 0 || unresolved > 0) {
        warnings.push(
          `No ${side} control account is configured (billing-settings default or party override); ${side} opening reconciliation is unavailable.`,
        )
      }
      continue
    }

    if (unresolved > 0) {
      warnings.push(
        `${unresolved} ${side} party record(s) have no control account (no party override and no billing-settings default) and were excluded from ${side} reconciliation.`,
      )
    }

    let gl = 0
    for (const controlId of controlIds) {
      gl = round2(gl + round2(toNum(glByAccount.get(controlId))))
    }
    const difference = round2(gl - partiesTotal)
    out[side] = { gl, parties: partiesTotal, difference }

    if (Math.abs(difference) > 0.01) {
      warnings.push(
        `${label} opening balances do not reconcile: GL control account(s) total ${gl.toFixed(2)} vs party opening balances ${partiesTotal.toFixed(2)} (difference ${difference.toFixed(2)}).`,
      )
    }
  }

  return out
}

export const OpeningBalances: CollectionConfig = {
  slug: 'opening-balances',
  labels: { singular: 'Opening Balance', plural: 'Opening Balances' },
  admin: {
    useAsTitle: 'id',
    group: 'Billing',
    defaultColumns: ['fiscalYear', 'account', 'amount', 'tenant', 'updatedAt'],
    hidden: ({ user }) => {
      if (!user) return true
      if (user.role === 'super-admin' || user.role === 'admin') return false
      return true
    },
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      // Net opening balance per account for a fiscal year (or all years when
      // no year is given). Used by the wizard to prefill the grid and by
      // reports that need an FY's opening position.
      path: '/for-year',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const year = searchParams.get('fiscalYear')
          ? Number(searchParams.get('fiscalYear'))
          : undefined

        const where: any = {}
        if (tenant) where.tenant = { equals: tenant }
        if (year) where.fiscalYear = { equals: year }

        const res = await req.payload.find({
          collection: 'opening-balances',
          where,
          limit: 1000,
          depth: 0,
        })
        const docs = (res.docs as any[]).map((d) => ({
          id: d.id,
          account: d.account,
          fiscalYear: d.fiscalYear,
          amount: round2(toNum(d.amount)),
          // Enriched for the wizard grid / status chips (additive contract):
          // the frontend renders draft chips and hides the post/reverse actions
          // based on these server-owned fields instead of guessing.
          status: d.status ?? 'draft',
          postedToJournal: d.postedToJournal === true,
          postedJournalEntry: d.postedJournalEntry ?? null,
          sourceBatch: d.sourceBatch ?? null,
          reversalReason: d.reversalReason ?? null,
        }))
        return Response.json({ docs, total: docs.length })
      },
    },
    // ── POST /api/opening-balances/save-wizard ────────────────────────
    // Save opening balances as DRAFT only. No journal posting here — posting
    // is a separate atomic step via /post.
    {
      path: '/save-wizard',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as {
            fiscalYear: number
            tenant: number
            balances: Array<{ account: number; amount: number }>
            confirmReplace?: boolean
          }
          if (!body.fiscalYear || !body.tenant || !Array.isArray(body.balances)) {
            return Response.json({ error: 'fiscalYear, tenant, and balances array are required.' }, { status: 400 })
          }

          const tenantId = resolveScopedTenant(req, body.tenant)
          if (!tenantId) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }
          const fiscalYearId = Number(body.fiscalYear)
          if (!Number.isFinite(fiscalYearId)) {
            return Response.json({ error: 'fiscalYear must be a numeric id.' }, { status: 400 })
          }

          // Check fiscal year is not closed before touching anything.
          const fy = await req.payload.findByID({
            collection: 'fiscal-years',
            id: fiscalYearId,
            depth: 0,
            overrideAccess: true,
          })
          if (!fy) {
            return Response.json({ error: 'Fiscal year not found.' }, { status: 404 })
          }
          if ((fy as any).status === 'closed') {
            return Response.json({ error: 'Cannot set opening balances for a closed fiscal year.' }, { status: 400 })
          }
          const fiscalYearStatus = String((fy as any).status ?? '')

          // Normalize + reject malformed lines (missing account, non-finite or
          // absurd amount, conflicting duplicate account ids) before DB writes.
          const normalized = normalizeWizardBalances(body.balances)
          if (normalized.issues.length > 0) {
            return Response.json({
              error: normalized.issues.map((i) => i.message).join(' '),
              issues: normalized.issues,
            }, { status: 400 })
          }
          const lines = normalized.lines
          const zeroLines = lines.filter((l) => Math.abs(l.amount) < 0.01)

          // All-zero submit: clear the non-posted drafts and report success
          // (this is how the wizard resets a year), never an OPEN-008 error.
          if (lines.length === 0 || zeroLines.length === lines.length) {
            const clearedCount = await clearNonPostedBatch({ req, fiscalYear: fiscalYearId, tenant: tenantId })
            return Response.json({
              message:
                clearedCount > 0
                  ? `Cleared ${clearedCount} non-posted opening-balance record(s); no opening balances set.`
                  : 'No opening balances set; nothing to clear.',
              saved: 0,
              skipped: body.balances.length,
              cleared: true,
              clearedCount,
              ids: {},
              status: 'draft',
            })
          }

          const nonZeroLines = lines.filter((l) => Math.abs(l.amount) >= 0.01)

          // Reject if a posted batch already exists for this FY + tenant.
          const posted = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: fiscalYearId } },
                { tenant: { equals: tenantId } },
                { status: { equals: 'posted' } },
              ],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          if (posted.totalDocs > 0) {
            return Response.json({
              error: 'A posted opening-balance batch already exists for this fiscal year. Use the reversal workflow instead.',
            }, { status: 400 })
          }

          // Referential integrity: every account must exist, belong to this
          // company, be active, be a posting (ledger) account and be a
          // balance-sheet account. Income/expense accounts hold no opening
          // position — they are closed through the P&L.
          try {
            await assertAccountsBelongToTenant(
              req.payload,
              tenantId,
              nonZeroLines.map((l) => l.account),
              'opening balance',
            )
          } catch (err) {
            return Response.json({ error: (err as Error).message }, { status: 400 })
          }

          const accountMap = await loadGlAccounts(
            req.payload,
            nonZeroLines.map((l) => l.account),
          )
          const accountIssues: OpeningWizardIssue[] = []
          for (let i = 0; i < nonZeroLines.length; i++) {
            const line = nonZeroLines[i]!
            const account = accountMap.get(line.account)
            const ref = `line ${i + 1}`
            if (!account) {
              accountIssues.push({
                code: 'OPEN-003',
                message: `${ref}: GL account #${line.account} no longer exists.`,
                path: 'account',
                accountId: line.account,
              })
              continue
            }
            const type = String(account.type ?? '')
            if (!BALANCE_SHEET_TYPES.has(type)) {
              accountIssues.push({
                code: 'OPEN-012',
                message: `${ref}: opening balances can only be set for balance-sheet accounts; "${account.code ?? line.account} — ${account.name ?? ''}" is ${type === 'income' ? 'an income' : 'an expense'} account.`,
                path: 'account',
                accountId: line.account,
              })
              continue
            }
            if (account.active === false) {
              accountIssues.push({
                code: 'OPEN-005',
                message: `${ref}: inactive account "${account.code ?? line.account} — ${account.name ?? ''}" cannot receive an opening balance.`,
                path: 'account',
                accountId: line.account,
              })
            }
            if (account.postingAllowed === false) {
              accountIssues.push({
                code: 'OPEN-004',
                message: `${ref}: non-posting account "${account.code ?? line.account} — ${account.name ?? ''}" cannot receive an opening balance. Choose a posting (ledger) account.`,
                path: 'account',
                accountId: line.account,
              })
            }
          }
          if (accountIssues.length > 0) {
            return Response.json({
              error: accountIssues.map((i) => i.message).join(' '),
              issues: accountIssues,
            }, { status: 400 })
          }

          // Field-level validation via the centralized service. Saving drafts is
          // not posting, so `postingAllowed` stays true here (OPEN-011 belongs to
          // /post); Dr = Cr is still enforced with the round2 tolerance.
          const batchValidation = validateOpeningBatch({
            lines: nonZeroLines.map((l) => {
              const account = accountMap.get(l.account)!
              return {
                accountId: l.account,
                accountCode: account.code,
                accountName: account.name,
                amount: l.amount,
                isPosting: account.postingAllowed !== false,
                isActive: account.active !== false,
              }
            }),
            fiscalYearStatus,
            existingBatch: false,
            postingAllowed: true,
          })
          if (!batchValidation.valid) {
            return Response.json({ error: batchValidation.issues.map((i) => i.message).join(' '), issues: batchValidation.issues }, { status: 400 })
          }

          const existing = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: fiscalYearId } },
                { tenant: { equals: tenantId } },
                { status: { not_equals: 'posted' } },
              ],
            },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })

          // Duplicate-draft guard: require explicit replace (QA-007).
          if (existing.totalDocs > 0 && body.confirmReplace !== true) {
            return Response.json({
              error: `A draft batch already exists for this fiscal year (${existing.totalDocs} records). Set confirmReplace: true to replace it.`,
              existingCount: existing.totalDocs,
            }, { status: 409 })
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()

          // Replace non-posted rows only (posted batches are blocked above).
          const clearedCount = await clearNonPostedBatch({ req, fiscalYear: fiscalYearId, tenant: tenantId })

          // Insert new entries (only non-zero balances) as DRAFT.
          const ids: Record<string, number> = {}
          let saved = 0
          for (const line of nonZeroLines) {
            const created = await req.payload.create({
              collection: 'opening-balances',
              data: {
                account: line.account,
                fiscalYear: fiscalYearId,
                amount: line.amount,
                tenant: tenantId,
                status: 'draft',
                postedToJournal: false,
                createdBy: userId,
                updatedBy: userId,
                updatedAt: now,
              } as any,
              overrideAccess: true,
              context: { openingWorkflow: true },
            })
            ids[String(line.account)] = Number(created.id)
            saved++
          }

          const skipped = body.balances.length - saved
          return Response.json({
            message: `Opening balances saved: ${saved} accounts, ${skipped} skipped. Status: draft (not yet posted).`,
            saved,
            skipped,
            cleared: clearedCount > 0,
            clearedCount,
            ids,
            status: 'draft',
          })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Save failed' }, { status: 400 })
        }
      },
    },
    // ── POST /api/opening-balances/approve ────────────────────────────
    // Approve a draft batch: status draft → approved. (approver = central roles)
    {
      path: '/approve',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user) || !isCentralUser(req.user)) {
          return Response.json({ error: 'Unauthorized: approver role required.' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as { fiscalYear: number; tenant: number }
          if (!body.fiscalYear || !body.tenant) {
            return Response.json({ error: 'fiscalYear and tenant are required.' }, { status: 400 })
          }

          const drafts = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: body.fiscalYear } },
                { tenant: { equals: body.tenant } },
                { status: { equals: 'draft' } },
              ],
            },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })

          if (drafts.totalDocs === 0) {
            return Response.json({ error: 'No draft opening balances found for this fiscal year.' }, { status: 400 })
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()
          let approved = 0
          for (const doc of drafts.docs as any[]) {
            await req.payload.update({
              collection: 'opening-balances',
              id: doc.id,
              data: {
                status: 'approved',
                approvedBy: userId,
                approvedAt: now,
                updatedBy: userId,
              } as any,
              overrideAccess: true,
              context: { openingWorkflow: true },
            })
            approved++
          }

          return Response.json({ message: `Approved ${approved} opening-balance records.`, approved, status: 'approved' })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Approve failed' }, { status: 400 })
        }
      },
    },
    // ── POST /api/opening-balances/reject ─────────────────────────────
    // Reject a draft batch: status draft → rejected, with a reason. (approver = central roles)
    {
      path: '/reject',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user) || !isCentralUser(req.user)) {
          return Response.json({ error: 'Unauthorized: approver role required.' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as { fiscalYear: number; tenant: number; reason?: string }
          if (!body.fiscalYear || !body.tenant) {
            return Response.json({ error: 'fiscalYear and tenant are required.' }, { status: 400 })
          }

          const drafts = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: body.fiscalYear } },
                { tenant: { equals: body.tenant } },
                { status: { equals: 'draft' } },
              ],
            },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })

          if (drafts.totalDocs === 0) {
            return Response.json({ error: 'No draft opening balances found for this fiscal year.' }, { status: 400 })
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()
          let rejected = 0
          for (const doc of drafts.docs as any[]) {
            await req.payload.update({
              collection: 'opening-balances',
              id: doc.id,
              data: {
                status: 'rejected',
                rejectedBy: userId,
                rejectedAt: now,
                rejectionReason: body.reason ?? '',
                updatedBy: userId,
              } as any,
              overrideAccess: true,
              context: { openingWorkflow: true },
            })
            rejected++
          }

          return Response.json({ message: `Rejected ${rejected} opening-balance records.`, rejected, status: 'rejected' })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Reject failed' }, { status: 400 })
        }
      },
    },
    // ── POST /api/opening-balances/post ───────────────────────────────
    // Atomic post: create the opening journal entry AND mark all approved
    // balances as posted in ONE Payload transaction. Rejects unbalanced
    // batches — no silent residual absorption (QA-003, QA-004, QA-006, QA-008).
    {
      path: '/post',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user) || (req.user?.role !== 'admin' && req.user?.role !== 'super-admin')) {
          return Response.json({ error: 'Unauthorized: poster role required.' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as { fiscalYear: number; tenant: number }
          if (!body.fiscalYear || !body.tenant) {
            return Response.json({ error: 'fiscalYear and tenant are required.' }, { status: 400 })
          }

          const fy = await req.payload.findByID({
            collection: 'fiscal-years',
            id: body.fiscalYear,
            depth: 0,
            overrideAccess: true,
          })
          if (!fy) {
            return Response.json({ error: 'Fiscal year not found.' }, { status: 404 })
          }
          if ((fy as any).status === 'closed') {
            return Response.json({ error: 'Cannot post opening balances for a closed fiscal year.' }, { status: 400 })
          }

          const approved = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: body.fiscalYear } },
                { tenant: { equals: body.tenant } },
                { status: { equals: 'approved' } },
              ],
            },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })

          if (approved.totalDocs === 0) {
            // Idempotency: if a posted batch already exists with a linked
            // journal entry, treat as already-posted rather than erroring.
            const alreadyPosted = await req.payload.find({
              collection: 'opening-balances',
              where: {
                and: [
                  { fiscalYear: { equals: body.fiscalYear } },
                  { tenant: { equals: body.tenant } },
                  { status: { equals: 'posted' } },
                ],
              },
              limit: 1,
              depth: 0,
              overrideAccess: true,
            })
            const linkedJe = (alreadyPosted.docs as any[]).find((d) => d.postedJournalEntry)
            if (linkedJe) {
              return Response.json({
                message: 'Opening balances already posted.',
                posted: alreadyPosted.totalDocs,
                journalId: linkedJe.postedJournalEntry,
                status: 'posted',
                alreadyPosted: true,
              })
            }
            return Response.json({ error: 'No approved opening balances found for this fiscal year.' }, { status: 400 })
          }

          const fyStart = (fy as any).startDate
            ? String((fy as any).startDate).slice(0, 10)
            : new Date().toISOString().slice(0, 10)
          const fyStartDate = new Date(fyStart + 'T00:00:00')
          const fyValid = !isNaN(fyStartDate.getTime()) && fyStartDate.getFullYear() >= 1900 && fyStartDate.getFullYear() <= 2100
          const fyLabel = (fy as any).label || String(body.fiscalYear)
          if (!fyValid) {
            return Response.json({ error: `Invalid FY start date "${fyStart}". Cannot post journal.` }, { status: 400 })
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()

          // Build journal lines from approved balances + enforce Dr = Cr (no absorption).
          const lines: any[] = []
          let totalDebit = 0
          let totalCredit = 0
          for (const b of approved.docs as any[]) {
            const amount = round2(Number(b.amount))
            if (Math.abs(amount) < 0.01) continue
            if (amount > 0) {
              lines.push({ account: b.account, debit: amount })
              totalDebit += amount
            } else {
              lines.push({ account: b.account, credit: Math.abs(amount) })
              totalCredit += Math.abs(amount)
            }
          }

          const residual = round2(totalDebit - totalCredit)
          if (Math.abs(residual) > 0.01) {
            return Response.json({
              error: `Opening balances are not balanced. Debit ${totalDebit} ≠ Credit ${totalCredit} (diff ${residual}). Post rejected — post an adjustment journal first.`,
              totalDebit,
              totalCredit,
            }, { status: 400 })
          }

          // Atomic: journal create + balance marks in one DB transaction
          // (rollback on any failure). The repo convention is the DB adapter's
          // beginTransaction/commitTransaction pair, not payload.transaction.
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            const journal = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date: fyStart,
                narration: `Opening balances — ${fyLabel}`,
                status: 'posted',
                tenant: body.tenant,
                lines,
                isOpenBalanceEntry: true,
              } as any,
              context: { openingWorkflow: true },
              req: { transactionID: txId, overrideAccess: true } as any,
              overrideAccess: true,
            })

            let posted = 0
            for (const doc of approved.docs as any[]) {
              await req.payload.update({
                collection: 'opening-balances',
                id: doc.id,
                data: {
                  status: 'posted',
                  postedToJournal: true,
                  postedJournalEntry: journal.id,
                  postedBy: userId,
                  postedAt: now,
                  updatedBy: userId,
                } as any,
                context: { openingWorkflow: true },
                req: { transactionID: txId, overrideAccess: true } as any,
                overrideAccess: true,
              })
              posted++
            }

            if (txId) await req.payload.db.commitTransaction(txId)

            return Response.json({
              message: `Posted ${posted} opening-balance records as journal entry ${journal.id}.`,
              posted,
              journalId: journal.id,
              status: 'posted',
            })
          } catch (err) {
            try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }
            throw err
          }
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Post failed' }, { status: 400 })
        }
      },
    },
    // ── POST /api/opening-balances/reverse ────────────────────────────
    // Reverse a posted batch: create a reversal journal entry (debit/credit
    // swapped) and mark originals as reversed. Self-references via sourceBatch.
    {
      path: '/reverse',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const body = (await req.json?.()) as { fiscalYear: number; tenant: number; reason?: string }
          if (!body.fiscalYear || !body.tenant) {
            return Response.json({ error: 'fiscalYear and tenant are required.' }, { status: 400 })
          }

          const posted = await req.payload.find({
            collection: 'opening-balances',
            where: {
              and: [
                { fiscalYear: { equals: body.fiscalYear } },
                { tenant: { equals: body.tenant } },
                { status: { equals: 'posted' } },
              ],
            },
            limit: 1000,
            depth: 0,
            overrideAccess: true,
          })

          if (posted.totalDocs === 0) {
            return Response.json({ error: 'No posted opening balances found for this fiscal year.' }, { status: 400 })
          }

          const fy = await req.payload.findByID({
            collection: 'fiscal-years',
            id: body.fiscalYear,
            depth: 0,
            overrideAccess: true,
          })
          if (!fy) {
            return Response.json({ error: 'Fiscal year not found.' }, { status: 404 })
          }
          const fyStart = (fy as any).startDate
            ? String((fy as any).startDate).slice(0, 10)
            : new Date().toISOString().slice(0, 10)
          const fyLabel = (fy as any).label || String(body.fiscalYear)

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()

          // Build reversal journal lines (swap debit/credit).
          const lines: any[] = []
          let totalDebit = 0
          let totalCredit = 0
          for (const b of posted.docs as any[]) {
            const amount = round2(Number(b.amount))
            if (Math.abs(amount) < 0.01) continue
            if (amount > 0) {
              // Original was a debit → reversal credits it.
              lines.push({ account: b.account, credit: amount })
              totalCredit += amount
            } else {
              // Original was a credit → reversal debits it.
              lines.push({ account: b.account, debit: Math.abs(amount) })
              totalDebit += Math.abs(amount)
            }
          }

          const reversalJournal = await req.payload.create({
            collection: 'journal-entries',
            data: {
              date: fyStart,
              narration: `Reversal of opening balances — ${fyLabel}`,
              status: 'posted',
              tenant: body.tenant,
              lines,
            } as any,
            overrideAccess: true,
          })

          // Mark originals as reversed + create reversal records linked via sourceBatch.
          let reversed = 0
          for (const doc of posted.docs as any[]) {
            const amount = round2(Number(doc.amount))
            if (Math.abs(amount) < 0.01) continue

            // Mark original reversed.
            await req.payload.update({
              collection: 'opening-balances',
              id: doc.id,
              data: {
                status: 'reversed',
                reversedBy: userId,
                reversedAt: now,
                reversalReason: body.reason ?? '',
                updatedBy: userId,
              } as any,
              overrideAccess: true,
              context: { openingWorkflow: true },
            })

            // Create the mirror reversal record so the ledger stays complete.
            const reversalMirror = await req.payload.create({
              collection: 'opening-balances',
              data: {
                account: doc.account,
                fiscalYear: body.fiscalYear,
                amount: -amount, // sign-flipped mirror
                tenant: body.tenant,
                status: 'posted',
                postedToJournal: true,
                postedJournalEntry: reversalJournal.id,
                postedBy: userId,
                postedAt: now,
                sourceBatch: doc.id,
                createdBy: userId,
                updatedBy: userId,
              } as any,
              overrideAccess: true,
              context: { openingWorkflow: true },
            })
            void reversalMirror

            reversed++
          }

          return Response.json({
            message: `Reversed ${reversed} opening-balance records as journal entry ${reversalJournal.id}.`,
            reversed,
            journalId: reversalJournal.id,
            status: 'reversed',
          })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Reverse failed' }, { status: 400 })
        }
      },
    },
    // ── GET /api/opening-balances/validate ────────────────────────────
    // Balance + provenance + party-reconciliation report for one fiscal year.
    // The JSON contract is consumed directly by the wizard/report UI and is
    // frozen:
    //   { balanced, totalDebit, totalCredit, difference, accountCount,
    //     statusCounts: { draft, approved, posted, reversed, rejected },
    //     unpostedAdded, draftIgnored,
    //     partyReconciliation: { receivable: { gl, parties, difference } | null,
    //                            payable:    { gl, parties, difference } | null },
    //     warnings: string[] }
    {
      path: '/validate',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const year = searchParams.get('fiscalYear')
          ? Number(searchParams.get('fiscalYear'))
          : undefined

        if (!year) {
          return Response.json({ error: 'fiscalYear parameter is required.' }, { status: 400 })
        }

        const where: any = { fiscalYear: { equals: year } }
        if (tenant) where.tenant = { equals: tenant }

        const res = await req.payload.find({
          collection: 'opening-balances',
          where,
          limit: 1000,
          depth: 0,
          overrideAccess: true,
        })
        const rows = res.docs as any[]

        const totalDebit = rows
          .filter((d) => toNum(d.amount) > 0)
          .reduce((sum, d) => sum + round2(toNum(d.amount)), 0)
        const totalCredit = rows
          .filter((d) => toNum(d.amount) < 0)
          .reduce((sum, d) => sum + round2(Math.abs(toNum(d.amount))), 0)
        const balanced = Math.abs(totalDebit - totalCredit) <= 0.01

        // Per-status counts — exactly the five workflow states, zero-filled so
        // the UI can render stable chips without defensive fallbacks.
        const statusCounts = { draft: 0, approved: 0, posted: 0, reversed: 0, rejected: 0 }
        for (const row of rows) {
          const status = String(row.status || 'draft')
          if (status in statusCounts) {
            ;(statusCounts as any)[status] += 1
          }
        }

        // Provenance counts reuse the Phase 4 resolver so /validate agrees with
        // the trial balance / balance sheet about which rows open the year.
        const linkedJeIds = [
          ...new Set(
            rows
              .map((row) => refId(row.postedJournalEntry))
              .filter((v): v is number => v != null),
          ),
        ]
        const linkedJes = linkedJeIds.length
          ? (
              await req.payload.find({
                collection: 'journal-entries',
                where: { id: { in: linkedJeIds } },
                limit: linkedJeIds.length,
                depth: 0,
                overrideAccess: true,
              })
            ).docs
          : []
        const summary = summarizeOpeningPositions(rows as any, linkedJes as any)

        // GL side of the party reconciliation: the entered opening position per
        // control account (directional), excluding rows that no longer
        // contribute (reversed originals / rejected). Reversal mirrors are
        // posted rows and net their originals back to zero.
        const glByAccount = new Map<number, number>()
        for (const row of rows) {
          const status = String(row.status || '')
          if (status === 'reversed' || status === 'rejected') continue
          const accountId = refId(row.account)
          if (accountId == null) continue
          glByAccount.set(accountId, round2(toNum(glByAccount.get(accountId)) + round2(toNum(row.amount))))
        }

        const partyReconciliation = await buildPartyOpeningReconciliation({
          req,
          tenantId: tenant ?? null,
          glByAccount,
        })

        const warnings = [...summary.warnings, ...partyReconciliation.warnings]

        return Response.json({
          balanced,
          totalDebit: round2(totalDebit),
          totalCredit: round2(totalCredit),
          difference: round2(Math.abs(totalDebit - totalCredit)),
          accountCount: rows.length,
          statusCounts,
          unpostedAdded: summary.unpostedAdded,
          draftIgnored: summary.draftIgnored,
          partyReconciliation: {
            receivable: partyReconciliation.receivable,
            payable: partyReconciliation.payable,
          },
          warnings,
        })
      },
    },
  ],
  fields: [
    {
      name: 'account',
      type: 'relationship',
      relationTo: 'gl-accounts',
      required: true,
    },
    {
      name: 'fiscalYear',
      type: 'relationship',
      relationTo: 'fiscal-years',
      required: true,
    },
    {
      name: 'amount',
      type: 'number',
      defaultValue: 0,
      admin: {
        description: 'Opening balance for this account at the start of the fiscal year. DIRECTIONAL sign convention: positive = debit, negative = credit — independent of account type, so liabilities/equity openings are stored negative.',
      },
    },
    // Flag: true once this balance has been posted as a journal entry on the
    // fiscal-year start date. Prevents double-counting in reports when the
    // opening balance is both a journal entry (posted on FY start) and added
    // directly for mid-year ranges where `from` is after FY start.
    {
      name: 'postedToJournal',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
    // Phase 5.2.1.2 provenance: explicit link to the journal entry generated
    // when this opening-balance batch was posted. Replaces date-based
    // inference. Null for unposted or unresolved historical records.
    {
      name: 'postedJournalEntry',
      type: 'relationship',
      relationTo: 'journal-entries',
      admin: { position: 'sidebar' },
    },
    // Illaka scoping — required; auto-assigned from the user's illaka (or C00).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: { position: 'sidebar' },
    },
    // Workflow status: draft → approved → posted → reversed → rejected.
    {
      name: 'status',
      type: 'select',
      options: ['draft', 'approved', 'posted', 'reversed', 'rejected'],
      defaultValue: 'draft',
      required: true,
      admin: { position: 'sidebar' },
    },
    // Audit trail — who touched this balance and when.
    {
      name: 'createdBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'updatedBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'approvedBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'approvedAt',
      type: 'date',
      admin: { position: 'sidebar' },
    },
    {
      name: 'postedBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'postedAt',
      type: 'date',
      admin: { position: 'sidebar' },
    },
    {
      name: 'reversedBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'reversedAt',
      type: 'date',
      admin: { position: 'sidebar' },
    },
    // Rejection audit — who rejected a draft batch and why.
    {
      name: 'rejectedBy',
      type: 'relationship',
      relationTo: 'users',
      admin: { position: 'sidebar' },
    },
    {
      name: 'rejectedAt',
      type: 'date',
      admin: { position: 'sidebar' },
    },
    {
      name: 'rejectionReason',
      type: 'text',
      admin: { position: 'sidebar' },
    },
    {
      name: 'reversalReason',
      type: 'text',
      admin: { position: 'sidebar' },
    },
    // Self-reference: links a reversal batch to the original posted batch.
    {
      name: 'sourceBatch',
      type: 'relationship',
      relationTo: 'opening-balances',
      admin: { position: 'sidebar' },
    },
    // Phase 4: links a carry-forward opening balance to the closing batch that generated it.
    {
      name: 'closingBatch',
      type: 'relationship',
      relationTo: 'closing-batches',
      admin: { position: 'sidebar' },
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      rejectIncomeExpenseAccount,
      // The account being opened must belong to the same legal entity.
      async ({ data, req }) => {
        const d = data as any
        if (!d?.account) return data
        await assertAccountsBelongToTenant(
          req.payload,
          d.tenant,
          [d.account],
          'opening balance',
        )
        return data
      },
    ],
    // Closed-year + workflow write protection. Every write path funnels
    // through here: direct REST/local CRUD is demoted to draft, final
    // (posted/reversed) rows are frozen, and trusted workflows
    // (FiscalYears close with `systemOpeningWrite`, the /approve, /post,
    // /reverse endpoints with `openingWorkflow`) pass through untouched.
    beforeChange: [guardWorkflowFields],
    beforeDelete: [
      // Closed-year delete protection. Trusted workflows (close rollback /
      // reversal) carry a trusted context; direct CRUD cannot delete a
      // balance belonging to a closed fiscal year.
      async ({ id, req }: any) => {
        if (isTrustedOpeningWrite(req)) return
        const doc = await req.payload.findByID({
          collection: 'opening-balances',
          id,
          depth: 0,
          overrideAccess: true,
        })
        await assertFiscalYearOpenForWrite({ req, fyRef: (doc as any)?.fiscalYear })
      },
    ],
  },
}
