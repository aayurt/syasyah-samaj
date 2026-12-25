import {
  isBillingUser,
  isCentralUser,
  resolveScopedTenant,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import type { CollectionConfig, Payload } from 'payload'
import { ValidationError } from 'payload'
import { JOURNAL_EPSILON, round2, toNum, validateJournalLines } from '@/utilities/journalValidation'
import { sumPostedByAccount } from '@/utilities/journalSums'
import { getBillingSettings } from '@/utilities/billingSettings'
import { assignTenant } from '@/utilities/tenantScope'
import { resolveAccountingEntityId } from '@/utilities/accountingEntity'
import {
  resolveReversalDate,
  resolveTransactionFiscalYear,
  resolveReportPeriod,
  toAccountingDateUTCISO,
} from '@/utilities/fiscalPeriod'
import { assertAccountsBelongToTenant } from '@/utilities/tenantIntegrity'
import { paginate, parsePagination } from '@/utilities/pagination'

/** Code of the per-illaka inter-illaka clearing account. */
const INTER_ILLAKA_CLEARING_CODE = '1999'

/**
 * Clearing account for one side of an inter-illaka transfer: the illaka's own
 * code-1999 account so the leg balances inside its own books, falling back to
 * the org-wide default in billing settings (and failing loudly when neither
 * exists, rather than posting a leg against a foreign tenant's account).
 */
async function resolveInterIllakaClearingId(
  payload: Payload,
  tenantId: number | string,
  label: string,
): Promise<number> {
  const own = await payload.find({
    collection: 'gl-accounts',
    where: {
      and: [
        { tenant: { equals: tenantId } },
        { code: { equals: INTER_ILLAKA_CLEARING_CODE } },
      ],
    },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  const account = (own.docs as any[])[0]
  if (account) return Number(account.id)

  const settings = (await payload.findGlobal({ slug: 'billing-settings', depth: 0 })) as any
  const fallback = settings?.interIllakaClearingAccount
  if (fallback) {
    return Number(typeof fallback === 'object' ? fallback.id : fallback)
  }

  throw new Error(
    `No inter-illaka clearing account for ${label}: create account ${INTER_ILLAKA_CLEARING_CODE} in its chart of accounts (or set interIllakaClearingAccount in billing settings).`,
  )
}

function vErr(message: string): ValidationError {
  return new ValidationError({
    collection: 'journal-entries',
    errors: [{ message, path: 'lines' }],
  })
}

type JournalLine = {
  account?: number | string | { id: number | string } | null
  debit?: number | string | null
  credit?: number | string | null
  memo?: string | null
}

function validateLines(lines: JournalLine[] | null | undefined) {
  const errors = validateJournalLines(lines)
  if (errors.length) {
    throw vErr(errors[0] ?? 'Invalid journal lines.')
  }
}

export const JournalEntries: CollectionConfig = {
  slug: 'journal-entries',
  admin: {
    useAsTitle: 'narration',
    group: 'Billing',
    defaultColumns: ['date', 'narration', 'status', 'postedAt', 'updatedAt'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      path: '/trial-balance',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        // Illaka users are forced to their own illaka; central may pass any.
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const fiscalYearId = searchParams.get('fiscalYear') || undefined
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: fiscalYearId,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period

        const where: any = {}
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const sums = await sumPostedByAccount(req.payload, where, true)
        const ids = [...sums.keys()]
        const acctRes = ids.length
          ? await req.payload.find({
              collection: 'gl-accounts',
              where: { id: { in: ids } },
              limit: 1000,
              depth: 0,
              overrideAccess: true,
            })
          : { docs: [] }
        const acctById = new Map((acctRes.docs as any[]).map((a) => [a.id, a]))

        const rows = ids
          .map((id) => {
            const a = acctById.get(id)
            const { debit, credit } = sums.get(id)!
            return {
              account: {
                id,
                name: a?.name || String(id),
                code: a?.code || '',
                type: a?.type || '',
              },
              debit,
              credit,
              balance: debit - credit,
            }
          })
          .sort((x, y) => {
            const t = (x.account.type || '').localeCompare(y.account.type || '')
            return t !== 0 ? t : x.account.name.localeCompare(y.account.name)
          })

        const totalDebit = rows.reduce((s, r) => s + r.debit, 0)
        const totalCredit = rows.reduce((s, r) => s + r.credit, 0)
        const page = paginate(rows, parsePagination(searchParams))

        return Response.json({
          docs: page.docs,
          total: page.total,
          hasMore: page.hasMore,
          limit: parsePagination(searchParams).limit,
          offset: parsePagination(searchParams).offset,
          totals: { debit: totalDebit, credit: totalCredit },
          balanced: Math.abs(totalDebit - totalCredit) <= JOURNAL_EPSILON,
        })
      },
    },
    {
      path: '/consolidated-trial-balance',
      method: 'get',
      handler: async (req) => {
        // Consolidated figures span every branch of the parent company, so
        // this endpoint is central-only regardless of UI navigation guards.
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        if (!isCentralUser(req.user)) {
          return Response.json({ error: 'Forbidden' }, { status: 403 })
        }
        try {
          const { searchParams } = new URL(req.url || '/')
          const params = {
            fiscalYear: searchParams.get('fiscalYear') || undefined,
            from: searchParams.get('from') || undefined,
            to: searchParams.get('to') || undefined,
            branch: searchParams.get('branch') || undefined,
            includeUnmapped: searchParams.get('includeUnmapped') !== 'false',
            compare: searchParams.get('compare') || undefined,
          }
          const { computeConsolidatedTrialBalance } = await import('@/utilities/consolidatedTrialBalance')
          const result = await computeConsolidatedTrialBalance(req.payload, req.user, params)
          return Response.json(result)
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Failed' }, { status: 400 })
        }
      },
    },
    {
      path: '/consolidated-profit-loss',
      method: 'get',
      handler: async (req) => {
        // Consolidated statements span every branch of the parent company, so
        // these endpoints are central-only regardless of UI navigation guards.
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        if (!isCentralUser(req.user)) {
          return Response.json({ error: 'Forbidden' }, { status: 403 })
        }
        const statements = await import('@/utilities/consolidatedFinancialStatements')
        try {
          const { searchParams } = new URL(req.url || '/')
          const params = {
            fiscalYear: searchParams.get('fiscalYear') || undefined,
            from: searchParams.get('from') || undefined,
            to: searchParams.get('to') || undefined,
            branch: searchParams.get('branch') || undefined,
            allowMixedModel: searchParams.get('allowMixedModel') || undefined,
          }
          const result = await statements.computeConsolidatedProfitLoss(req.payload, req.user, params)
          return Response.json(result)
        } catch (err) {
          const e = err as { message?: string; code?: string; status?: number }
          if (err instanceof statements.ConsolidatedStatementError) {
            return Response.json({ error: e.message, code: e.code }, { status: e.status })
          }
          return Response.json(
            { error: e.message || 'Failed', code: e.code },
            { status: 400 },
          )
        }
      },
    },
    {
      path: '/consolidated-balance-sheet',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        if (!isCentralUser(req.user)) {
          return Response.json({ error: 'Forbidden' }, { status: 403 })
        }
        const statements = await import('@/utilities/consolidatedFinancialStatements')
        try {
          const { searchParams } = new URL(req.url || '/')
          const params = {
            fiscalYear: searchParams.get('fiscalYear') || undefined,
            from: searchParams.get('from') || undefined,
            to: searchParams.get('to') || undefined,
            branch: searchParams.get('branch') || undefined,
            allowMixedModel: searchParams.get('allowMixedModel') || undefined,
          }
          const result = await statements.computeConsolidatedBalanceSheet(req.payload, req.user, params)
          return Response.json(result)
        } catch (err) {
          const e = err as { message?: string; code?: string; status?: number }
          if (err instanceof statements.ConsolidatedStatementError) {
            return Response.json({ error: e.message, code: e.code }, { status: e.status })
          }
          return Response.json(
            { error: e.message || 'Failed', code: e.code },
            { status: 400 },
          )
        }
      },
    },
    {
      path: '/annual-financial-statement',
      method: 'get',
      handler: async (req) => {
        // Group-level annual statement: central users only, same posture as
        // the consolidated statements.
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        if (!isCentralUser(req.user)) {
          return Response.json({ error: 'Forbidden' }, { status: 403 })
        }
        const report = await import('@/utilities/annualFinancialReport')
        try {
          const { searchParams } = new URL(req.url || '/')
          const compareParams = searchParams.getAll('compareFiscalYear')
          const result = await report.computeAnnualFinancialReport(req.payload, req.user, {
            fiscalYear: searchParams.get('fiscalYear') || undefined,
            compareFiscalYear: compareParams.length > 0 ? compareParams : undefined,
            priorFiscalYear: searchParams.get('priorFiscalYear') || undefined,
          })
          return Response.json(result)
        } catch (err) {
          const e = err as { message?: string; code?: string; status?: number }
          if (err instanceof report.AnnualReportError) {
            return Response.json({ error: e.message, code: e.code }, { status: e.status })
          }
          return Response.json(
            { error: e.message || 'Failed to build annual financial statement', code: e.code },
            { status: 400 },
          )
        }
      },
    },
    {
      path: '/ledger',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const account = searchParams.get('account')
        if (!account) {
          return Response.json({ error: 'Missing account parameter' }, { status: 400 })
        }
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const fiscalYearId = searchParams.get('fiscalYear') || undefined
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: fiscalYearId,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period

        const where: any = {
          status: { equals: 'posted' },
          'lines.account': { equals: account },
        }
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const res = await req.payload.find({
          collection: 'journal-entries',
          where,
          limit: 1000,
          depth: 0,
          sort: 'date',
        })

        // Resolve the source vouchers (documents) referenced by each entry so
        // ledger rows can drill back to the originating voucher number.
        const refIds = Array.from(
          new Set(
            (res.docs as any[])
              .filter((e) => e.referenceDoc)
              .map((e) =>
                typeof e.referenceDoc === 'object'
                  ? e.referenceDoc.id
                  : e.referenceDoc,
              ),
          ),
        )
        const docById = new Map<number, any>()
        if (refIds.length) {
          const docRes = await req.payload.find({
            collection: 'documents',
            where: { id: { in: refIds } },
            limit: 1000,
            depth: 0,
          })
          for (const d of docRes.docs as any[]) docById.set(Number(d.id), d)
        }

        let running = 0
        const docs = (res.docs as any[]).map((entry) => {
          let debit = 0
          let credit = 0
          for (const line of entry.lines || []) {
            const accId =
              typeof line.account === 'object' && line.account
                ? line.account.id
                : line.account
            if (String(accId) === String(account)) {
              debit += toNum(line.debit)
              credit += toNum(line.credit)
            }
          }
          running += debit - credit
          const refId = entry.referenceDoc
            ? Number(
                typeof entry.referenceDoc === 'object'
                  ? entry.referenceDoc.id
                  : entry.referenceDoc,
              )
            : null
          const srcDoc = refId ? docById.get(refId) : null
          return {
            id: entry.id,
            date: entry.date,
            narration: entry.narration || '',
            status: entry.status,
            debit,
            credit,
            balance: debit - credit,
            runningBalance: running,
            docId: refId,
            docNumber: srcDoc?.number || null,
            docType: srcDoc?.docType || null,
          }
        })

        const page = paginate(docs, parsePagination(searchParams))
        return Response.json({
          docs: page.docs,
          total: page.total,
          hasMore: page.hasMore,
          limit: parsePagination(searchParams).limit,
          offset: parsePagination(searchParams).offset,
          closingBalance: running,
        })
      },
    },
    {
      // Profit & Loss: income and expense accounts from posted entries in a
      // date range, with net profit. Derived entirely from the journal.
      path: '/profit-loss',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const fiscalYearId = searchParams.get('fiscalYear') || undefined
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: fiscalYearId,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period
        const where: any = {}
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const sums = await sumPostedByAccount(req.payload, where, true)
        const ids = [...sums.keys()]
        const acctRes = ids.length
          ? await req.payload.find({
              collection: 'gl-accounts',
              where: { id: { in: ids } },
              limit: 1000,
              depth: 0,
              overrideAccess: true,
            })
          : { docs: [] }
        const acctById = new Map((acctRes.docs as any[]).map((a) => [a.id, a]))
        const settings = (await req.payload.findGlobal({ slug: 'billing-settings' })) as any
        const cogsAccountId = settings?.cogsAccount
          ? Number(typeof settings.cogsAccount === 'object' ? settings.cogsAccount.id : settings.cogsAccount)
          : null
        const cogsIds = new Set<number>()
        ;(settings?.cogsAccounts || []).forEach((r: any) => {
          const aid = r?.account
          if (aid) cogsIds.add(Number(typeof aid === 'object' ? aid.id : aid))
        })
        if (cogsAccountId) cogsIds.add(cogsAccountId)

        const income: any[] = []
        const cogsRows: any[] = []
        const otherExpense: any[] = []
        for (const [id, s] of sums) {
          const a = acctById.get(id)
          if (!a) continue
          // Nominal accounts are signed on their natural side whatever their
          // `normalBalance` says, so a contra row (sales returns against income,
          // purchase returns against expense) carries a negative amount and
          // reduces its section instead of adding to it.
          if (a.type === 'income') {
            income.push({
              account: { id, code: a.code, name: a.name },
              amount: round2(s.credit - s.debit),
            })
          } else if (a.type === 'expense') {
            const entry = {
              account: { id, code: a.code, name: a.name },
              amount: round2(s.debit - s.credit),
            }
            if (cogsIds.has(id)) {
              cogsRows.push(entry)
            } else {
              otherExpense.push(entry)
            }
          }
        }
        const byName = (x: any, y: any) =>
          x.account.name.localeCompare(y.account.name)
        income.sort(byName)
        cogsRows.sort(byName)
        otherExpense.sort(byName)
        const totalIncome = round2(income.reduce((t, r) => t + r.amount, 0))
        const totalCogs = round2(cogsRows.reduce((t, r) => t + r.amount, 0))
        const totalOtherExpense = round2(otherExpense.reduce((t, r) => t + r.amount, 0))
        const grossProfit = round2(totalIncome - totalCogs)
        const p = parsePagination(searchParams)
        return Response.json({
          income: paginate(income, p).docs,
          cogs: paginate(cogsRows, p).docs,
          otherExpense: paginate(otherExpense, p).docs,
          incomeTotal: paginate(income, p).total,
          cogsTotal: totalCogs,
          otherExpenseTotal: totalOtherExpense,
          limit: p.limit,
          offset: p.offset,
          totals: {
            income: totalIncome,
            cogs: totalCogs,
            grossProfit,
            otherExpense: totalOtherExpense,
            expense: round2(totalCogs + totalOtherExpense),
            netProfit: round2(grossProfit - totalOtherExpense),
          },
        })
      },
    },
    {
      // Balance sheet: asset / liability / equity balances from posted entries,
      // with current-period retained earnings (income − expense) folded into
      // equity so Assets = Liabilities + Equity holds.
      path: '/balance-sheet',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const fiscalYearId = searchParams.get('fiscalYear') || undefined
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: fiscalYearId,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period
        const where: any = {}
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const integrityWarnings: string[] = []
        const sums = new Map<number, { debit: number; credit: number }>()

        // Helper: merge a sums map into `sums`
        const mergeSums = (src: Map<number, { debit: number; credit: number }>) => {
          for (const [id, s] of src) {
            const cur = sums.get(id) || { debit: 0, credit: 0 }
            cur.debit += s.debit
            cur.credit += s.credit
            sums.set(id, cur)
          }
        }

        // Resolve containing FY for provenance / mid-year handling
        let containingFy: any = null
        let fromAfterStart = false
        if (from && tenant) {
          // Fiscal-year boundaries are persisted at UTC midnight. Comparing
          // them against a `+05:45` local-midnight instant would miss the year
          // on its first day, so resolve the containing year by calendar date.
          const fromDate = toAccountingDateUTCISO(new Date(from))
          const containingFyRes = await req.payload.find({
            collection: 'fiscal-years',
            where: {
              and: [
                { tenant: { equals: tenant } },
                { startDate: { less_than_equal: fromDate } },
                { endDate: { greater_than_equal: fromDate } },
              ],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          containingFy = containingFyRes.docs?.[0] as any
          if (containingFy) {
            const fyStartDate = toAccountingDateUTCISO(new Date(containingFy.startDate))
            fromAfterStart = Boolean(fromDate && fyStartDate && fromDate > fyStartDate)
          }
        }

        // Period sums: [from,to]
        const periodSums = await sumPostedByAccount(req.payload, where, true)

        // Opening sums for mid-year: JEs before `from` within the same FY
        let openingSums = new Map<number, { debit: number; credit: number }>()
        if (fromAfterStart && containingFy) {
          const { toAccountingLocalISO } = await import('@/utilities/fiscalPeriod')
          const fyStartIso = toAccountingLocalISO(containingFy.startDate)
          const openingWhere: any = { ...where }
          openingWhere.date = { greater_than_equal: fyStartIso, less_than: from }
          openingSums = await sumPostedByAccount(req.payload, openingWhere, true)
        }

        // OB provenance (mirrors consolidated TB)
        const obAddedIds = new Set<number>()
        if (containingFy && tenant) {
          const obRes = await req.payload.find({
            collection: 'opening-balances',
            where: { and: [{ fiscalYear: { equals: containingFy.id } }, { tenant: { equals: tenant } }] },
            limit: 1000, depth: 0, overrideAccess: true,
          })
          const linkedIds = Array.from(new Set((obRes.docs as any[]).map((o) => o.postedJournalEntry).filter(Boolean).map((x: any) => (typeof x === 'object' ? x.id : x))))
          const linkedJeMap = new Map<number, any>()
          if (linkedIds.length) {
            const jeRes = await req.payload.find({ collection: 'journal-entries', where: { id: { in: linkedIds } }, limit: 1000, depth: 0, overrideAccess: true })
            for (const j of (jeRes.docs as any[]) || []) linkedJeMap.set(Number(j.id), j)
          }
          for (const d of obRes.docs as any[]) {
            const acctId = Number(d.account)
            const amount = toNum(d.amount)
            const linkedJeId = d.postedJournalEntry ? Number(typeof d.postedJournalEntry === 'object' ? d.postedJournalEntry.id : d.postedJournalEntry) : null
            const linkedJe = linkedJeId ? linkedJeMap.get(linkedJeId) : null
            let isPosted = false
            let voided = false
            if (linkedJeId) {
              if (linkedJe && linkedJe.status === 'posted') { isPosted = true }
              else if (linkedJe && linkedJe.status === 'void') { isPosted = true; voided = true }
              else if (linkedJe && linkedJe.status === 'draft') { integrityWarnings.push(`Opening balance ${d.id} linked journal entry ${linkedJeId} is draft; not added.`); isPosted = true }
              else if (!linkedJe) { integrityWarnings.push(`Opening balance ${d.id} linked journal entry ${linkedJeId} not found (missing); integrity error.`); isPosted = true }
            } else if (d.postedToJournal === true) {
              integrityWarnings.push(`Opening balance ${d.id} is unresolved (postedToJournal=true but no postedJournalEntry link).`)
              isPosted = true
            }
            if (voided) continue
            // Add unposted OBs only; posted/voided/missing/unresolved are not re-added.
            if (!isPosted) {
              const target = fromAfterStart ? openingSums : sums
              const cur = target.get(acctId) || { debit: 0, credit: 0 }
              if (amount > 0) cur.debit += amount; else cur.credit += Math.abs(amount)
              target.set(acctId, cur)
              obAddedIds.add(acctId)
            }
          }
        }

        if (fromAfterStart) {
          mergeSums(openingSums)
          mergeSums(periodSums)
        } else {
          mergeSums(periodSums)
          // sums already contains unposted OBs added above when !fromAfterStart
        }

        const ids = [...sums.keys()]
        const acctRes = ids.length
          ? await req.payload.find({ collection: 'gl-accounts', where: { id: { in: ids } }, limit: 1000, depth: 0, overrideAccess: true })
          : { docs: [] }
        const acctById = new Map((acctRes.docs as any[]).map((a) => [a.id, a]))

        const assets: any[] = []
        const liabilities: any[] = []
        const equity: any[] = []
        let incomeTotal = 0
        let expenseTotal = 0
        for (const [id, s] of sums) {
          const a = acctById.get(id)
          if (!a) continue
          const item = { account: { id, code: a.code, name: a.name } }
          // Natural-side signs. A contra-asset such as accumulated depreciation
          // carries a credit balance on an asset account, so debit − credit is
          // negative and it reduces the asset side instead of inflating it.
          if (a.type === 'asset') {
            assets.push({ ...item, balance: round2(s.debit - s.credit) })
          } else if (a.type === 'liability') {
            liabilities.push({ ...item, balance: round2(s.credit - s.debit) })
          } else if (a.type === 'equity') {
            equity.push({ ...item, balance: round2(s.credit - s.debit) })
          } else if (a.type === 'income') {
            incomeTotal += s.credit - s.debit
          } else if (a.type === 'expense') {
            expenseTotal += s.debit - s.credit
          }
        }
        const netProfit = round2(incomeTotal - expenseTotal)
        equity.push({
          account: { id: null, code: '', name: 'Retained earnings (current period)' },
          balance: netProfit,
        })

        const byName = (x: any, y: any) =>
          x.account.name.localeCompare(y.account.name)
        assets.sort(byName)
        liabilities.sort(byName)
        equity.sort(byName)
        const totalAssets = round2(assets.reduce((t, r) => t + r.balance, 0))
        const totalLiabilities = round2(
          liabilities.reduce((t, r) => t + r.balance, 0),
        )
        const totalEquity = round2(equity.reduce((t, r) => t + r.balance, 0))
        const p = parsePagination(searchParams)
        const assetsPage = paginate(assets, p)
        const liabilitiesPage = paginate(liabilities, p)
        const equityPage = paginate(equity, p)
        return Response.json({
          assets: assetsPage.docs,
          liabilities: liabilitiesPage.docs,
          equity: equityPage.docs,
          assetsTotal: assetsPage.total,
          liabilitiesTotal: liabilitiesPage.total,
          equityTotal: equityPage.total,
          limit: p.limit,
          offset: p.offset,
          totals: {
            assets: totalAssets,
            liabilities: totalLiabilities,
            equity: totalEquity,
            liabilitiesEquity: round2(totalLiabilities + totalEquity),
          },
          balanced:
            Math.abs(totalAssets - (totalLiabilities + totalEquity)) <=
            JOURNAL_EPSILON,
          integrityWarnings,
          reconciled: integrityWarnings.length === 0,
        })
      },
    },
    {
      // Daybooks: the five primary registers as filters over the posted
      // journal. Cash & bank book (accounts class cash/bank), petty cash
      // (the petty cash account from settings), sales (income accounts),
      // purchase (expense accounts), journal proper (entries not produced
      // by a voucher). Cash books carry a running balance.
      path: '/daybook',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const type = searchParams.get('type') || 'cash'
        if (
          !['cash', 'petty-cash', 'sales', 'purchase', 'journal', 'all'].includes(
            type,
          )
        ) {
          return Response.json(
            {
              error:
                'type must be cash | petty-cash | sales | purchase | journal | all',
            },
            { status: 400 },
          )
        }
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        const fiscalYearId = searchParams.get('fiscalYear') || undefined
        const period = await resolveReportPeriod(req.payload, {
          fiscalYear: fiscalYearId,
          from: searchParams.get('from') || undefined,
          to: searchParams.get('to') || undefined,
        })
        const { from, to } = period
        const where: any = {}
        if (from) where.date = { ...((where.date as object) || {}), greater_than_equal: from }
        if (to) where.date = { ...((where.date as object) || {}), less_than_equal: to }
        if (tenant) where.tenant = { equals: tenant }
        if (period.fiscalYearId) where.fiscalYear = { equals: period.fiscalYearId }

        const entries = await req.payload.find({
          collection: 'journal-entries',
          where: { status: { equals: 'posted' }, ...where },
          limit: 1000,
          depth: 0,
          sort: 'date',
        })
        const acctRes = await req.payload.find({
          collection: 'gl-accounts',
          limit: 1000,
          depth: 0,
        })
        const acctById = new Map(
          (acctRes.docs as any[]).map((a) => [a.id, a]),
        )
        const settings = await getBillingSettings(req.payload)
        const pettyId = settings?.pettyCashAccount
          ? Number(settings.pettyCashAccount)
          : null

        // Resolve the source vouchers (documents) referenced by each entry so
        // daybook rows can drill back to the originating voucher.
        const refIds = Array.from(
          new Set(
            (entries.docs as any[])
              .filter((e) => e.referenceDoc)
              .map((e) =>
                typeof e.referenceDoc === 'object'
                  ? e.referenceDoc.id
                  : e.referenceDoc,
              ),
          ),
        )
        const docById = new Map<number, any>()
        if (refIds.length) {
          const docRes = await req.payload.find({
            collection: 'documents',
            where: { id: { in: refIds } },
            limit: 1000,
            depth: 0,
          })
          for (const d of docRes.docs as any[]) docById.set(Number(d.id), d)
        }

        const rows: any[] = []
        for (const entry of entries.docs as any[]) {
          // Journal Proper is the register of every free-form and journal
          // voucher; system-posted vouchers appear in their own registers.
          for (const line of entry.lines || []) {
            const accId =
              typeof line.account === 'object' && line.account
                ? line.account.id
                : line.account
            if (accId === undefined || accId === null) continue
            const a = acctById.get(Number(accId))
            if (!a) continue
            let match = false
            if (type === 'cash') {
              match = a.class === 'cash' || a.class === 'bank'
            } else if (type === 'petty-cash') {
              match = pettyId !== null && Number(accId) === pettyId
            } else if (type === 'sales') {
              match = a.type === 'income'
            } else if (type === 'purchase') {
              match = a.type === 'expense'
            } else if (type === 'journal') {
              match = true
            } else {
              // 'all' — every posted entry's every line (Tally Day Book).
              match = true
            }
            if (!match) continue
            const refId = entry.referenceDoc
              ? Number(
                  typeof entry.referenceDoc === 'object'
                    ? entry.referenceDoc.id
                    : entry.referenceDoc,
                )
              : null
            const srcDoc = refId ? docById.get(refId) : null
            rows.push({
              id: entry.id,
              date: entry.date,
              narration: entry.narration || '',
              accountName: a.name,
              debit: round2(toNum(line.debit)),
              credit: round2(toNum(line.credit)),
              docId: refId,
              docNumber: srcDoc?.number || null,
              docType: srcDoc?.docType || null,
            })
          }
        }

        let running = 0
        for (const r of rows) {
          if (type === 'cash' || type === 'petty-cash') {
            running = round2(running + r.debit - r.credit)
            r.runningBalance = running
          }
        }
        const totalDebit = round2(rows.reduce((t, r) => t + r.debit, 0))
        const totalCredit = round2(rows.reduce((t, r) => t + r.credit, 0))
        const page = paginate(rows, parsePagination(searchParams))
        return Response.json({
          type,
          rows: page.docs,
          total: page.total,
          hasMore: page.hasMore,
          limit: parsePagination(searchParams).limit,
          offset: parsePagination(searchParams).offset,
          totals: { debit: totalDebit, credit: totalCredit },
          // closingBalance is only meaningful for cash-type daybooks.
          ...(type === 'cash' || type === 'petty-cash'
            ? { closingBalance: running }
            : {}),
        })
      },
    },
    // ── Cross-illaka transfers ───────────────────────────────────────
    // POST /api/journal-entries/transfers — atomic two-leg posting.
    {
      path: '/transfers',
      method: 'post',
      handler: async (req) => {
        // Matches the UI gate: only central roles may move money across
        // illakas. An illaka login must not be able to call this directly.
        if (!isCentralUser(req.user)) {
          return Response.json(
            { error: 'Only central users can post inter-illaka transfers.' },
            { status: 403 },
          )
        }
        try {
          const body = (await req.json!()) as {
            fromTenant: number | string
            toTenant: number | string
            amount: number
            fromAccount: number | string   // credit account on fromTenant (e.g. Bank)
            toAccount: number | string     // debit account on toTenant (e.g. Bank)
            narration?: string
            date?: string
          }
          if (!body.fromTenant || !body.toTenant || !body.amount || body.amount <= 0) {
            return Response.json({ error: 'fromTenant, toTenant, and a positive amount are required.' }, { status: 400 })
          }
          if (!body.fromAccount || !body.toAccount) {
            return Response.json({ error: 'fromAccount and toAccount are required.' }, { status: 400 })
          }
          if (String(body.fromTenant) === String(body.toTenant)) {
            return Response.json({ error: 'fromTenant and toTenant must differ.' }, { status: 400 })
          }
          const amount = round2(Number(body.amount))
          const date = body.date || new Date().toISOString().slice(0, 10)
          const ref = `TXF-${Date.now().toString(36)}`
          const narration = body.narration || `Cross-illaka transfer ${amount}`
          // Resolve each side's clearing account up front so a missing one
          // fails before any leg is written.
          const clearingFromId = await resolveInterIllakaClearingId(
            req.payload,
            body.fromTenant,
            `the from illaka (tenant ${body.fromTenant})`,
          )
          const clearingToId = await resolveInterIllakaClearingId(
            req.payload,
            body.toTenant,
            `the to illaka (tenant ${body.toTenant})`,
          )
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            // Leg 1: fromTenant credits its account, debits the clearing account.
            const je1 = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date,
                narration: `${narration} — outgoing`,
                status: 'posted',
                tenant: Number(body.fromTenant),
                transferRef: ref,
                lines: [
                  { account: Number(body.fromAccount), credit: amount },
                  { account: clearingFromId, debit: amount },
                ],
              } as any,
              req: { transactionID: txId, overrideAccess: true } as any,
              overrideAccess: true,
            })
            // Leg 2: toTenant debits its account, credits the clearing account.
            const je2 = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date,
                narration: `${narration} — incoming`,
                status: 'posted',
                tenant: Number(body.toTenant),
                transferRef: ref,
                lines: [
                  { account: Number(body.toAccount), debit: amount },
                  { account: clearingToId, credit: amount },
                ],
              } as any,
              req: { transactionID: txId, overrideAccess: true } as any,
              overrideAccess: true,
            })
            // Audit log
            try {
              await req.payload.create({
                collection: 'audit-logs',
                overrideAccess: true,
                data: {
                  action: 'transfer',
                  entityType: 'journal-entries',
                  entityId: String(je1.id),
                  entityLabel: ref,
                  tenant: body.fromTenant,
                  userName: (req.user as any)?.email || 'system',
                  userRole: (req.user as any)?.role || '',
                  after: { fromTenant: body.fromTenant, toTenant: body.toTenant, amount, ref, je1: je1.id, je2: je2.id },
                },
              } as any)
            } catch { /* audit is best-effort */ }
            if (txId) await req.payload.db.commitTransaction(txId)
            return Response.json({
              message: 'Transfer posted successfully',
              transferRef: ref,
              fromEntry: je1.id,
              toEntry: je2.id,
              amount,
            })
          } catch (err) {
            try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }
            throw err
          }
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Transfer failed' }, { status: 400 })
        }
      },
    },
    // POST /api/journal-entries/transfers/:ref/void — reverse both legs atomically.
    {
      path: '/transfers/:ref/void',
      method: 'post',
      handler: async (req) => {
        if (!isCentralUser(req.user)) {
          return Response.json(
            { error: 'Only central users can reverse inter-illaka transfers.' },
            { status: 403 },
          )
        }
        const ref = req.routeParams?.ref as string
        if (!ref) {
          return Response.json({ error: 'Missing transfer ref' }, { status: 400 })
        }
        try {
          // Find both legs
          const found = await req.payload.find({
            collection: 'journal-entries',
            where: { transferRef: { equals: ref } },
            depth: 0,
            limit: 10,
            overrideAccess: true,
          })
          if (found.docs.length < 2) {
            return Response.json({ error: `Transfer ${ref} has ${found.docs.length} leg(s) — expected 2.` }, { status: 400 })
          }
          const legs = found.docs as any[]
          // Check neither is already voided
          if (legs.some((l) => l.narration?.includes('[VOID]'))) {
            return Response.json({ error: 'Transfer is already voided.' }, { status: 400 })
          }
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            const voidDate = await resolveReversalDate(req.payload, legs[0]?.tenant, legs[0]?.date)
            const voidNarration = `VOID ${ref}`
            const reversals: any[] = []
            for (const leg of legs) {
              // Reverse: swap debit ↔ credit
              const reversedLines = (leg.lines || []).map((l: any) => ({
                account: l.account,
                debit: l.credit || undefined,
                credit: l.debit || undefined,
                memo: `Reversal of ${ref}`,
              }))
              const rev = await req.payload.create({
                collection: 'journal-entries',
                data: {
                  date: voidDate,
                  narration: voidNarration,
                  status: 'posted',
                  tenant: Number(leg.tenant) || leg.tenant,
                  transferRef: ref,
                  lines: reversedLines,
                } as any,
                req: { transactionID: txId, overrideAccess: true } as any,
                overrideAccess: true,
              })
              reversals.push(rev.id)
            }
            // Mark originals as voided. The status transition to `void` is
            // what beforeChange allows — a narration-only update of a posted
            // entry is rejected as an edit.
            for (const leg of legs) {
              await req.payload.update({
                collection: 'journal-entries',
                id: String(leg.id),
                data: { narration: `[VOID] ${leg.narration || ''}`, status: 'void' },
                req: { transactionID: txId, overrideAccess: true } as any,
                overrideAccess: true,
              })
            }
            // Audit
            try {
              await req.payload.create({
                collection: 'audit-logs',
                overrideAccess: true,
                data: {
                  action: 'void',
                  entityType: 'journal-entries',
                  entityId: ref,
                  entityLabel: `VOID ${ref}`,
                  tenant: legs[0].tenant,
                  userName: (req.user as any)?.email || 'system',
                  userRole: (req.user as any)?.role || '',
                  after: { originalLegs: legs.map((l: any) => l.id), reversalLegs: reversals, ref },
                },
              } as any)
            } catch { /* */ }
            if (txId) await req.payload.db.commitTransaction(txId)
            return Response.json({
              message: 'Transfer voided successfully',
              transferRef: ref,
              reversals,
            })
          } catch (err) {
            try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }
            throw err
          }
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Void failed' }, { status: 400 })
        }
      },
    },
    // ── POST /api/journal-entries/:id/void ────────────────────────────
    {
      path: '/:id/void',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing entry id' }, { status: 400 })
        }
        try {
          const body = (await req.json?.()) as { remark?: string }
          const remark = body?.remark || ''
          const entry = await req.payload.findByID({ collection: 'journal-entries', id, depth: 0, overrideAccess: true })
          if (!entry) return Response.json({ error: 'Journal entry not found.' }, { status: 404 })
          if ((entry as any).status !== 'posted') return Response.json({ error: `Cannot void entry with status "${(entry as any).status}". Only posted entries can be voided.` }, { status: 400 })
          if (!remark) return Response.json({ error: 'A remark is required to void an entry.' }, { status: 400 })
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            const voidDate = await resolveReversalDate(req.payload, (entry as any).tenant, (entry as any).date)
            const reversedLines = ((entry as any).lines || []).map((l: any) => ({ account: l.account, debit: l.credit || undefined, credit: l.debit || undefined, memo: `Reversal of entry #${id}` }))
            const reversal = await req.payload.create({ collection: 'journal-entries', data: { date: voidDate, narration: `[VOID] ${(entry as any).narration || ''} — ${remark}`, status: 'posted', tenant: (entry as any).tenant, lines: reversedLines, referenceDoc: (entry as any).referenceDoc } as any, req: { transactionID: txId, overrideAccess: true } as any, overrideAccess: true })
            await req.payload.update({ collection: 'journal-entries', id, data: { status: 'void', narration: `[VOID] ${(entry as any).narration || ''}` } as any, req: { transactionID: txId, overrideAccess: true } as any, overrideAccess: true })
            try { await req.payload.create({ collection: 'audit-logs', overrideAccess: true, data: { action: 'void', entityType: 'journal-entries', entityId: String(id), entityLabel: `VOID entry #${id}`, tenant: (entry as any).tenant, userName: (req.user as any)?.email || 'system', userRole: (req.user as any)?.role || '', after: { originalId: id, reversalId: reversal.id, remark } } } as any) } catch { /* */ }
            if (txId) await req.payload.db.commitTransaction(txId)
            return Response.json({ message: 'Entry voided successfully', reversalId: reversal.id })
          } catch (err) { try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }; throw err }
        } catch (err) { return Response.json({ error: (err as Error).message || 'Void failed' }, { status: 400 }) }
      },
    },
    // ── POST /api/journal-entries/:id/reopen ──────────────────────────
    {
      path: '/:id/reopen',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing entry id' }, { status: 400 })
        }
        try {
          const body = (await req.json?.()) as { remark?: string }
          const remark = body?.remark || ''
          const entry = await req.payload.findByID({ collection: 'journal-entries', id, depth: 0, overrideAccess: true })
          if (!entry) return Response.json({ error: 'Journal entry not found.' }, { status: 404 })
          if ((entry as any).status !== 'posted') return Response.json({ error: `Cannot reopen entry with status "${(entry as any).status}". Only posted entries can be reopened.` }, { status: 400 })
          if (!remark) return Response.json({ error: 'A remark is required to reopen an entry.' }, { status: 400 })
          const txn = await req.payload.db.beginTransaction()
          const txId = txn ?? undefined
          try {
            const reopenDate = new Date().toISOString().slice(0, 10)
            const reversedLines = ((entry as any).lines || []).map((l: any) => ({ account: l.account, debit: l.credit || undefined, credit: l.debit || undefined, memo: `Reversal of entry #${id}` }))
            const reversal = await req.payload.create({ collection: 'journal-entries', data: { date: reopenDate, narration: `[REOPEN] ${(entry as any).narration || ''} — ${remark}`, status: 'posted', tenant: (entry as any).tenant, lines: reversedLines, referenceDoc: (entry as any).referenceDoc } as any, req: { transactionID: txId, overrideAccess: true } as any, overrideAccess: true })
            await req.payload.update({ collection: 'journal-entries', id, data: { status: 'draft' } as any, req: { transactionID: txId, overrideAccess: true } as any, overrideAccess: true })
            try { await req.payload.create({ collection: 'audit-logs', overrideAccess: true, data: { action: 'reopen', entityType: 'journal-entries', entityId: String(id), entityLabel: `REOPEN entry #${id}`, tenant: (entry as any).tenant, userName: (req.user as any)?.email || 'system', userRole: (req.user as any)?.role || '', after: { originalId: id, reversalId: reversal.id, remark } } } as any) } catch { /* */ }
            if (txId) await req.payload.db.commitTransaction(txId)
            return Response.json({ message: 'Entry reopened successfully', reversalId: reversal.id })
          } catch (err) { try { if (txId) await req.payload.db.rollbackTransaction(txId) } catch { /* */ }; throw err }
        } catch (err) { return Response.json({ error: (err as Error).message || 'Reopen failed' }, { status: 400 }) }
      },
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      // Phase 2: persist the parent-owned fiscal year for every entry. Drafts
      // get a provisional value that is recalculated when their date changes;
      // posted entries keep their original period.
      async ({ data, req, operation, originalDoc }) => {
        const d = data as any
        if (!d) return data
        const original = originalDoc as any
        const resolution = await resolveTransactionFiscalYear(req.payload, {
          date: d.date ?? original?.date,
          tenantRef: d.tenant ?? original?.tenant,
          willPost: (d.status ?? original?.status) === 'posted',
          originalStatus: operation === 'update' ? original?.status : undefined,
          originalFiscalYear: original?.fiscalYear,
          requestedFiscalYear: d.fiscalYear,
        })
        if (resolution.error) throw new Error(resolution.error)
        if (resolution.fiscalYearId != null) d.fiscalYear = resolution.fiscalYearId
        return data
      },
      ({ data, operation, originalDoc }) => {
        if (operation !== 'create' && operation !== 'update') return data
        const d = data as any
        // Partial updates (void / reopen / status changes) carry no `lines`.
        // Validate the stored lines instead of rejecting the update for a
        // missing array — otherwise every workflow update fails on this hook.
        if (operation === 'update' && d?.lines === undefined) {
          validateLines((originalDoc as any)?.lines as JournalLine[] | null | undefined)
          return data
        }
        validateLines(d?.lines as JournalLine[] | null | undefined)
        return data
      },
      // Cross-entity isolation: a posted line can only touch GL accounts that
      // belong to the entry's own legal entity.
      async ({ data, req }) => {
        const d = data as any
        const lines = Array.isArray(d?.lines) ? d.lines : []
        if (lines.length === 0) return data
        await assertAccountsBelongToTenant(
          req.payload,
          d.tenant,
          lines.map((line: any) => line?.account),
          'journal entry',
        )
        return data
      },
    ],
    beforeChange: [
      ({ data, operation, originalDoc }) => {
        const doc = originalDoc as any
        // Posted entries are immutable except for voiding; void entries are final.
        // Note: on updates Payload merges the original doc into `data` before
        // collection hooks run, so an edit that doesn't change `status` still
        // arrives here with `data.status === 'posted'` — the strict check below
        // is what actually catches partial edits of posted entries.
        // (Bank reconciliation marks `cleared` with a raw SQL UPDATE that
        // bypasses this hook — see the bank-statements reconcile endpoint.)
        if (operation === 'update' && (doc?.status === 'posted' || doc?.status === 'void')) {
          const nextStatus = (data as any)?.status
          const allowed = doc.status === 'posted' ? nextStatus === 'void' : false
          if (!allowed) {
            throw vErr(
              doc.status === 'posted'
                ? 'Posted entries cannot be edited. Void the entry to reverse it.'
                : 'Void entries are final and cannot be modified.',
            )
          }
        }
        // Stamp postedAt when an entry is posted (create or transition).
        if ((data as any)?.status === 'posted') {
          if (operation === 'create' || doc?.status !== 'posted') {
            ;(data as any).postedAt = new Date().toISOString()
          }
        }
        return data
      },
      // Period freeze / closed year: no posted entry may carry a date before
      // the active fiscal year's start (or legacy freeze date), and entries
      // dated inside a closed fiscal year are rejected entirely. Runs on
      // every create/update (the engine's postings go through the same hook,
      // so vouchers are covered too).
      async ({ data, req }) => {
        const d = data as any
        if (d?.status !== 'posted' || !d?.date) return data
        const settings = await getBillingSettings(req.payload)

        // Closed-year check: resolve the fiscal year containing the entry
        // date (scoped to the entry's tenant) and refuse posting if closed.
        // Fiscal years are owned by the parent accounting entity, so resolve
        // the parent before checking closed periods.
        const rawTenantId = d.tenant && typeof d.tenant === 'object'
          ? (d.tenant as { id: unknown }).id
          : d.tenant || undefined
        const tenantId = await resolveAccountingEntityId(req.payload, rawTenantId)
        try {
          const { toAccountingLocalISO } = await import('@/utilities/fiscalPeriod')
          const iso = toAccountingLocalISO(new Date(d.date))
          const where: any = {
            startDate: { less_than_equal: iso },
            endDate: { greater_than_equal: iso },
          }
          if (tenantId) where.tenant = { equals: tenantId }
          const fyRes = await req.payload.find({
            collection: 'fiscal-years',
            where,
            limit: 1,
            depth: 0,
          })
          const fy = fyRes.docs?.[0] as any
          if (fy?.status === 'closed') {
            throw vErr(
              `The fiscal year ${fy.label || ''} is closed — no entries may be posted in this period.`,
            )
          }
        } catch (err: any) {
          if (err?.data?.errors?.[0]?.message) throw err
          // no fiscal years configured — fall through to legacy freeze
        }

        // Legacy freeze: activeFiscalYear.startDate (or the legacy
        // freezeDate) is the earliest date that may be posted.
        let freeze: string | undefined
        // Prefer the active fiscal year for the parent accounting entity. The
        // global setting remains a fallback for unmigrated deployments.
        // Prefer the tenant's own active fiscal year; fall back to the global
        // billing-settings active fiscal year for unmigrated deployments.
        let fyId: any = undefined
        if (tenantId) {
          try {
            const activeRes = await req.payload.find({
              collection: 'fiscal-years',
              where: {
                and: [
                  { tenant: { equals: tenantId } },
                  { isActive: { equals: true } },
                ],
              },
              limit: 1,
              depth: 0,
              overrideAccess: true,
            })
            fyId = activeRes.docs?.[0]?.id
          } catch { /* ignore */ }
        }
        if (fyId == null && settings?.activeFiscalYear) {
          fyId = typeof settings.activeFiscalYear === 'object'
            ? settings.activeFiscalYear.id
            : settings.activeFiscalYear
        }
        if (fyId != null) {
          try {
            const fy = (await req.payload.findByID({
              collection: 'fiscal-years',
              id: Number(fyId),
              depth: 0,
            })) as any
            // Only the posting entity's own fiscal year gates its entries. A
            // global fallback that belongs to a different company must never
            // freeze this company's books.
            const fyTenant = fy?.tenant
              ? typeof fy.tenant === 'object'
                ? fy.tenant.id
                : fy.tenant
              : null
            const sameEntity =
              !tenantId || fyTenant == null || String(fyTenant) === String(tenantId)
            if (fy && sameEntity) freeze = fy.startDate || undefined
          } catch { /* ignore */ }
        }
        if (!freeze) freeze = settings?.freezeDate
        if (freeze && new Date(d.date) < new Date(freeze)) {
          throw vErr(
            `Entries cannot be posted before the freeze date (${String(freeze).slice(0, 10)}).`,
          )
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'date',
      type: 'date',
      required: true,
      defaultValue: () => new Date(),
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'narration',
      type: 'textarea',
      admin: {
        description: 'Description of the entry (e.g. "Rent for March", "Member donation").',
      },
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'draft',
      required: true,
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Posted', value: 'posted' },
        { label: 'Void', value: 'void' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'isOpenBalanceEntry',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar', description: 'True when this journal entry was generated from an opening-balance batch.' },
    },
    {
      name: 'postedAt',
      type: 'date',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'cleared',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        position: 'sidebar',
        description:
          'Marked by bank reconciliation when a matching bank-statement row is found.',
      },
      access: {
        create: () => false,
        update: () => false,
      },
    },
    {
      name: 'clearedAt',
      type: 'date',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
      access: {
        create: () => false,
        update: () => false,
      },
    },
    {
      name: 'lines',
      type: 'array',
      required: true,
      minRows: 1,
      labels: {
        singular: 'Line',
        plural: 'Lines',
      },
      fields: [
        {
          name: 'account',
          type: 'relationship',
          relationTo: 'gl-accounts',
          required: true,
        },
        {
          name: 'debit',
          type: 'number',
          admin: {
            description: 'Amount on the debit side (leave empty if this is a credit line).',
          },
        },
        {
          name: 'credit',
          type: 'number',
          admin: {
            description: 'Amount on the credit side (leave empty if this is a debit line).',
          },
        },
        {
          name: 'memo',
          type: 'text',
        },
      ],
    },
    {
      name: 'createdBy',
      type: 'relationship',
      relationTo: 'users',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Illaka scoping — required; auto-assigned from the user's illaka (or C00).
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      admin: {
        position: 'sidebar',
      },
    },
    // Parent-owned fiscal-year period for this entry. Drafts receive a
    // provisional value; posting persists it and it becomes immutable.
    {
      name: 'fiscalYear',
      type: 'relationship',
      relationTo: 'fiscal-years',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Link back to the source document that produced this entry (vouchers).
    {
      name: 'referenceDoc',
      type: 'relationship',
      relationTo: 'documents',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Link to the closing batch that generated this entry (year-end closing).
    {
      name: 'closingBatch',
      type: 'relationship',
      relationTo: 'closing-batches',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Cross-illaka transfer pairing: links the two legs of a transfer.
    {
      name: 'transferRef',
      type: 'text',
      admin: {
        description: 'Shared reference linking both legs of a cross-illaka transfer.',
        position: 'sidebar',
        readOnly: true,
      },
    },
    // Immutable audit fields
    {
      name: 'createdByUser',
      type: 'text',
      admin: {
        position: 'sidebar',
        readOnly: true,
      },
    },
  ],
}
