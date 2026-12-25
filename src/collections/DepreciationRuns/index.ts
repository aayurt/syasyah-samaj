import type { CollectionConfig } from 'payload'

import {
  isBillingUser,
  resolveScopedTenant,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import {
  NEPAL_TAX_CLASSES,
  legacyCategoryCode,
  type DepreciationBook,
} from '@/lib/accountingFrameworks'
import {
  buildDepreciationSchedule,
  buildTaxSchedule,
  round2,
  type DepreciationPeriod,
} from '@/lib/depreciation'
import {
  effectiveGoodwillPolicy,
  getAccountingPolicy,
  resolveAssetAccounts,
} from '@/utilities/accountingPolicy'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { resolveFiscalYearForDate } from '@/utilities/fiscalPeriod'
import { round2 as round2j, toNum } from '@/utilities/journalValidation'
import { assignTenant } from '@/utilities/tenantScope'

type RunBook = DepreciationBook

type RunLine = {
  asset?: number | string | null
  code?: string
  name?: string
  assetType?: string
  method?: string
  ratePercent?: number | null
  periodStart: string
  periodEnd: string
  date: string
  amount: number
  openingAccumulated: number
  closingAccumulated: number
  netBookValue: number
  expenseAccount?: number | string | null
  accumulatedAccount?: number | string | null
  journalEntry?: number | string | null
  warning?: string
}

function dayAfter(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

function iso(v: unknown): string | null {
  if (!v) return null
  const d = new Date(String(v))
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

/**
 * Financial vs tax book value of an asset at a date, using its posted
 * depreciation rows/opening balances. Used for run openings and reconciliation.
 */
function accumulatedAsOf(asset: any, date: string, book: RunBook): number {
  const openingDate = iso(book === 'tax' ? asset.openingAsOfDate : asset.openingAsOfDate)
  const opening =
    book === 'tax'
      ? toNum(asset.taxOpeningAccumulated)
      : toNum(asset.openingAccumulatedDepreciation)
  if (openingDate && date < openingDate) return 0
  const rows: any[] = Array.isArray(asset.depreciationRows) ? asset.depreciationRows : []
  return round2(
    rows
      .filter((row) => {
        const d = iso(row.date)
        if (!d || d > date) return false
        // Tax rows are written with a `book` marker; historical rows have no
        // marker and belong to the financial book.
        if (book === 'tax') return row.book === 'tax'
        return row.book !== 'tax'
      })
      .reduce((sum, row) => sum + toNum(row.amount), 0) +
      (openingDate && date >= openingDate ? opening : 0),
  )
}

function nextRunNumber(existing: number): string {
  const year = new Date().getFullYear()
  return `DEP-${year}-${String(existing + 1).padStart(5, '0')}`
}

/**
 * Depreciation / amortisation runs.
 *
 * A run is the auditable bridge between the calculation engine and the general
 * ledger:
 *
 *   preview (draft) → approve → post (journal entries) → void/reverse
 *
 * Financial runs post to the GL through the existing journal-entry service.
 * Tax-book runs are calculated and kept for reconciliation but never post to
 * the financial ledger. Re-previewing an open run replaces its lines; approved
 * and posted runs are immutable and must be voided instead.
 */
export const DepreciationRuns: CollectionConfig = {
  slug: 'depreciation-runs',
  labels: { singular: 'Depreciation Run', plural: 'Depreciation Runs' },
  admin: {
    useAsTitle: 'runNumber',
    group: 'Billing',
    defaultColumns: ['runNumber', 'book', 'periodStart', 'periodEnd', 'status', 'totalAmount'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      /**
       * POST /api/depreciation-runs/preview
       * Body: { tenant?, asOf?, book?, frequency? }
       * Calculates schedules from the last posted row to the as-of date and
       * persists a draft run. Nothing is posted to the GL.
       */
      path: '/preview',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        let body: any = {}
        try {
          body = (await req.json?.()) ?? {}
        } catch {
          body = {}
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(
          req,
          body?.tenant ?? searchParams.get('tenant') ?? null,
        )
        if (!tenant) return Response.json({ error: 'A company is required.' }, { status: 400 })
        await assertCompanyAccess(req.payload, req, { tenant, module: 'fixedAssets', resource: 'fixed-assets', action: 'edit' })

        const book: RunBook = body?.book === 'tax' ? 'tax' : 'financial'
        const asOf = String(body?.asOf || new Date().toISOString().slice(0, 10)).slice(0, 10)
        const policy = await getAccountingPolicy(req.payload, tenant)
        const frequency = ['monthly', 'quarterly', 'annual'].includes(String(body?.frequency))
          ? body.frequency
          : policy.defaultFrequency

        // Align the run to the fiscal year that contains the as-of date. This
        // gives the annual run a natural period start/end and keeps monthly /
        // quarterly runs anchored to the same fiscal calendar.
        let periodStart = asOf.slice(0, 8) + '01'
        let fiscalYear: any = null
        try {
          const fyRef = await resolveFiscalYearForDate(req.payload, asOf, tenant)
          if (fyRef?.id) {
            fiscalYear = await req.payload.findByID({
              collection: 'fiscal-years',
              id: fyRef.id as any,
              depth: 0,
              overrideAccess: true,
            })
          }
          if (fiscalYear?.startDate) {
            const fyStart = iso(fiscalYear.startDate)!
            if (frequency === 'annual') periodStart = fyStart
            else if (frequency === 'quarterly') {
              // Anchor quarters to the fiscal year, not the calendar year.
              const fyStartDate = new Date(`${fyStart}T00:00:00Z`)
              const asOfDate = new Date(`${asOf}T00:00:00Z`)
              const monthsIn = Math.max(
                0,
                (asOfDate.getUTCFullYear() - fyStartDate.getUTCFullYear()) * 12 +
                  (asOfDate.getUTCMonth() - fyStartDate.getUTCMonth()),
              )
              const qStart = new Date(fyStartDate)
              qStart.setUTCMonth(qStart.getUTCMonth() + Math.floor(monthsIn / 3) * 3)
              periodStart = qStart.toISOString().slice(0, 10)
            }
          }
        } catch {
          // Fiscal years are optional for a first run.
        }
        if (frequency === 'monthly') periodStart = asOf.slice(0, 8) + '01'
        const idempotencyKey = `${tenant}|${book}|${frequency}|${periodStart}|${asOf}`

        const existing = await req.payload.find({
          collection: 'depreciation-runs',
          where: { and: [{ tenant: { equals: tenant } }, { idempotencyKey: { equals: idempotencyKey } }] },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
        const prior = existing.docs?.[0] as any
        if (prior && ['approved', 'posted', 'void'].includes(String(prior.status))) {
          const guidance =
            prior.status === 'void'
              ? 'Choose a different as-of date or frequency to recalculate this period.'
              : 'Void it before recalculating.'
          return Response.json(
            {
              error: `A ${prior.status} run already exists for this period (${prior.runNumber}). ${guidance}`,
              runId: prior.id,
            },
            { status: 409 },
          )
        }

        const assetsRes = await req.payload.find({
          collection: 'fixed-assets',
          where: {
            and: [
              { tenant: { equals: tenant } },
              { status: { in: ['active', 'fully-depreciated'] } },
            ],
          },
          limit: 2000,
          depth: 0,
          sort: 'purchaseDate',
          overrideAccess: true,
        })

        // Category defaults are part of the company policy chain: asset
        // override → category → company policy. Preload them once to avoid a
        // query per asset.
        let categoryById = new Map<string, any>()
        let categoryByCode = new Map<string, any>()
        try {
          const categoriesRes = await req.payload.find({
            collection: 'asset-categories',
            where: { tenant: { equals: tenant } },
            limit: 500,
            depth: 0,
            overrideAccess: true,
          })
          categoryById = new Map(
            (categoriesRes.docs as any[]).map((category) => [String(category.id), category]),
          )
          categoryByCode = new Map(
            (categoriesRes.docs as any[]).map((category) => [String(category.code), category]),
          )
        } catch {
          categoryById = new Map()
        }

        const lines: RunLine[] = []
        const warnings: string[] = []
        for (const asset of assetsRes.docs as any[]) {
          const categoryRefId =
            asset.categoryRef && typeof asset.categoryRef === 'object'
              ? asset.categoryRef.id
              : asset.categoryRef
          const category =
            (categoryRefId ? categoryById.get(String(categoryRefId)) : null) ||
            // Legacy assets only have the old category select; resolve it to
            // the company's seeded category so they inherit the same policy.
            (asset.category
              ? categoryByCode.get(legacyCategoryCode(String(asset.category)))
              : null)
          const accumulated = accumulatedAsOf(asset, asOf, book)
          const rows: any[] = Array.isArray(asset.depreciationRows) ? asset.depreciationRows : []
          const bookRows = rows.filter((r) => (book === 'tax' ? r.book === 'tax' : r.book !== 'tax'))
          const lastDate = bookRows.reduce<string | null>((latest, r) => {
            const d = iso(r.date)
            if (!d) return latest
            return !latest || d > latest ? d : latest
          }, null)
          const startDate = dayAfter(lastDate)

          const cost = toNum(asset.purchaseCost)
          if (cost <= 0) continue
          const assetType = (asset.assetType as any) || 'tangible'
          const taxRate =
            Number(asset.taxRatePercent) ||
            (asset.taxClass
              ? NEPAL_TAX_CLASSES.find((c) => c.code === asset.taxClass)?.ratePercent ?? 0
              : Number(category?.taxRatePercent) ||
                (category?.taxClass
                  ? NEPAL_TAX_CLASSES.find((c) => c.code === category.taxClass)?.ratePercent ?? 0
                  : 0))

          // Fiscal-year opening accumulated is needed for annual WDV/DDB rates.
          const fiscalStart = fiscalYear?.startDate ? iso(fiscalYear.startDate) : null
          const yearOpeningAccumulated = fiscalStart
            ? accumulatedAsOf(asset, dayBefore(fiscalStart), book)
            : null

          // Goodwill treatment is derived from the reporting framework, not
          // from the generic company default. Full NFRS is impairment-only;
          // NFRS for SMEs amortises (10-year fallback). An explicit asset
          // method is only honoured where the framework permits amortisation.
          const goodwillPolicy = effectiveGoodwillPolicy(policy)
          const isGoodwill = assetType === 'goodwill'
          const effectiveMethod = isGoodwill
            ? goodwillPolicy.treatment === 'impairment-only'
              ? 'none'
              : asset.method && asset.method !== 'none'
                ? asset.method
                : category?.method || 'straight-line'
            : asset.method || category?.method || policy.defaultMethod
          if (isGoodwill && goodwillPolicy.treatment === 'impairment-only' && asset.method && asset.method !== 'none') {
            warnings.push(
              `${asset.code || asset.id}: ${goodwillPolicy.frameworkLabel} requires impairment-only goodwill; the asset's amortisation method was overridden to none.`,
            )
          }
          const categoryGoodwillLife =
            category?.assetType === 'goodwill' ? Number(category?.usefulLifeYears) : 0
          const effectiveLife = isGoodwill
            ? toNum(asset.usefulLifeYears) ||
              categoryGoodwillLife ||
              Number(goodwillPolicy.lifeYears) ||
              10
            : toNum(asset.usefulLifeYears) ||
              toNum(category?.usefulLifeYears) ||
              toNum(policy.defaultUsefulLifeYears)

          const input = {
            id: asset.id,
            name: asset.name,
            assetType,
            cost,
            residualValue: toNum(asset.salvageValue),
            usefulLifeYears: effectiveLife,
            remainingLifeYears: asset.remainingLifeYears,
            method: effectiveMethod as any,
            annualRatePercent: asset.annualRatePercent ?? category?.annualRatePercent ?? null,
            frequency,
            convention: (asset.convention ||
              category?.convention ||
              policy.defaultConvention) as any,
            acquisitionDate: iso(asset.purchaseDate),
            availableForUseDate: iso(asset.availableForUseDate),
            depreciationStartDate: iso(asset.depreciationStartDate),
            openingAccumulatedDepreciation: toNum(asset.openingAccumulatedDepreciation),
            disposalDate: iso(asset.disposalDate),
            unitsEstimatedTotal: asset.unitsEstimatedTotal,
            unitsProduced: asset.unitsProduced,
            unitsAlreadyDepreciated: asset.unitsAlreadyDepreciated,
          }

          const result =
            book === 'tax'
              ? buildTaxSchedule(input as any, {
                  asOf,
                  startDate,
                  openingAccumulated: accumulated,
                  yearOpeningAccumulated,
                  frequency,
                  fiscalYearStartMonth: fiscalStart ? Number(fiscalStart.slice(5, 7)) : null,
                  taxRatePercent: taxRate,
                  taxOpeningAccumulated: toNum(asset.taxOpeningAccumulated),
                  taxMethod: (asset.taxMethod || policy.taxDepreciation.method) as any,
                })
              : buildDepreciationSchedule(input as any, {
                  asOf,
                  startDate,
                  openingAccumulated: accumulated,
                  yearOpeningAccumulated,
                  frequency,
                  fiscalYearStartMonth: fiscalStart ? Number(fiscalStart.slice(5, 7)) : null,
                })

          for (const w of result.warnings) if (w) warnings.push(`${asset.code || asset.id}: ${w}`)
          const periods = (result.periods as DepreciationPeriod[]).filter((p) => {
            const d = iso(p.date)
            return d && d <= asOf && d > periodStart && (!lastDate || d > lastDate)
          })
          if (periods.length === 0) continue

          const accounts =
            book === 'financial'
              ? await resolveAssetAccounts(req.payload, {
                  tenantId: tenant,
                  policy,
                  asset,
                  category,
                })
              : null
          if (book === 'financial') {
            if (!accounts?.expenseAccount || !accounts?.accumulatedAccount) {
              warnings.push(
                `${asset.code || asset.id}: no depreciation expense/accumulated account configured — this asset cannot be posted.`,
              )
            }
          }

          for (const p of periods) {
            lines.push({
              asset: asset.id,
              code: asset.code,
              name: asset.name,
              assetType,
              method: p.method,
              ratePercent: p.ratePercent,
              // Tax law applies the full-year rate from the fiscal year, so
              // present the line against the fiscal period being reported even
              // when the asset became available part-way through the year.
              periodStart: book === 'tax' && frequency === 'annual' ? periodStart : p.periodStart,
              periodEnd: book === 'tax' && frequency === 'annual' ? asOf : p.periodEnd,
              date: p.date,
              amount: p.amount,
              openingAccumulated: p.openingAccumulated,
              closingAccumulated: p.closingAccumulated,
              netBookValue: p.netBookValue,
              expenseAccount: accounts?.expenseAccount ?? null,
              accumulatedAccount: accounts?.accumulatedAccount ?? null,
            })
          }
        }

        const totals = {
          assetCount: new Set(lines.map((l) => l.asset)).size,
          lineCount: lines.length,
          totalAmount: round2(lines.reduce((sum, l) => sum + l.amount, 0)),
          openingAccumulated: round2(lines.reduce((sum, l) => sum + l.openingAccumulated, 0)),
          closingAccumulated: round2(lines.reduce((sum, l) => sum + l.closingAccumulated, 0)),
        }

        if (book === 'financial' && lines.some((l) => !l.expenseAccount || !l.accumulatedAccount)) {
          warnings.push('Some lines have no GL accounts; posting will be blocked until accounts are mapped.')
        }

        let run: any
        if (prior) {
          const count = await req.payload.count({ collection: 'depreciation-runs' })
          run = await req.payload.update({
            collection: 'depreciation-runs',
            id: prior.id,
            data: {
              book,
              frequency,
              asOfDate: asOf,
              periodStart,
              periodEnd: asOf,
              fiscalYear: fiscalYear?.id ?? null,
              status: 'draft',
              lines,
              warnings: warnings.map((message) => ({ message })),
              ...totals,
              runNumber: prior.runNumber || nextRunNumber(count.totalDocs),
              preparedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
              preparedAt: new Date().toISOString(),
            } as any,
            req,
            depth: 0,
            overrideAccess: true,
          })
        } else {
          const count = await req.payload.count({ collection: 'depreciation-runs' })
          run = await req.payload.create({
            collection: 'depreciation-runs',
            data: {
              tenant: (/^\d+$/.test(String(tenant)) ? Number(tenant) : tenant) as any,
              runNumber: nextRunNumber(count.totalDocs),
              book,
              frequency,
              asOfDate: asOf,
              periodStart,
              periodEnd: asOf,
              fiscalYear: fiscalYear?.id ?? null,
              status: 'draft',
              idempotencyKey,
              lines,
              warnings: warnings.map((message) => ({ message })),
              ...totals,
              preparedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
              preparedAt: new Date().toISOString(),
            } as any,
            req,
            depth: 0,
            overrideAccess: true,
          })
        }

        return Response.json({
          runId: run.id,
          runNumber: run.runNumber,
          book,
          frequency,
          periodStart,
          periodEnd: asOf,
          status: 'draft',
          ...totals,
          lines,
          warnings,
          policy: {
            framework: policy.framework,
            frameworkVersion: policy.frameworkVersion,
            goodwill: effectiveGoodwillPolicy(policy),
          },
        })
      },
    },
    {
      /** POST /api/depreciation-runs/:id/approve */
      path: '/:id/approve',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        const run = (await req.payload.findByID({
          collection: 'depreciation-runs',
          id,
          depth: 0,
          overrideAccess: true,
        })) as any
        if (!run) return Response.json({ error: 'Run not found.' }, { status: 404 })
        const tenant = run.tenant && typeof run.tenant === 'object' ? run.tenant.id : run.tenant
        await assertCompanyAccess(req.payload, req, { tenant, module: 'fixedAssets', resource: 'fixed-assets', action: 'approve' })
        if (run.status === 'posted') return Response.json({ error: 'The run is already posted.' }, { status: 409 })
        if (run.status === 'approved') {
          return Response.json({ id: run.id, status: run.status })
        }
        if (run.status === 'void') return Response.json({ error: 'A void run cannot be approved.' }, { status: 409 })
        if (!run.lines?.length) return Response.json({ error: 'The run has no lines to approve.' }, { status: 400 })
        if (run.book === 'financial') {
          const missing = run.lines.filter((l: any) => !l.expenseAccount || !l.accumulatedAccount)
          if (missing.length) {
            return Response.json(
              {
                error: `${missing.length} line(s) have no depreciation expense / accumulated account. Map the GL accounts before approving.`,
              },
              { status: 409 },
            )
          }
        }
        const updated = await req.payload.update({
          collection: 'depreciation-runs',
          id: run.id,
          data: {
            status: 'approved',
            approvedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
            approvedAt: new Date().toISOString(),
          } as any,
          req,
          depth: 0,
          overrideAccess: true,
        })
        return Response.json({ id: (updated as any).id, status: 'approved' })
      },
    },
    {
      /** POST /api/depreciation-runs/:id/post */
      path: '/:id/post',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        const run = (await req.payload.findByID({
          collection: 'depreciation-runs',
          id,
          depth: 0,
          overrideAccess: true,
        })) as any
        if (!run) return Response.json({ error: 'Run not found.' }, { status: 404 })
        const tenant = run.tenant && typeof run.tenant === 'object' ? run.tenant.id : run.tenant
        await assertCompanyAccess(req.payload, req, { tenant, module: 'fixedAssets', resource: 'fixed-assets', action: 'post' })

        // Idempotency: a posted run returns its existing journal entries.
        if (run.status === 'posted') {
          return Response.json({
            id: run.id,
            status: 'posted',
            journalEntries: run.journalEntries || [],
            alreadyPosted: true,
          })
        }
        if (run.status !== 'approved') {
          return Response.json({ error: 'Approve the run before posting.' }, { status: 409 })
        }

        const lines: RunLine[] = run.lines || []
        if (!lines.length) return Response.json({ error: 'The run has no lines.' }, { status: 400 })

        // Tax runs are finalised, not posted to the financial ledger.
        if (run.book === 'tax') {
          const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
          try {
            for (const line of lines) {
              if (!line.asset) continue
              const asset = (await req.payload.findByID({
                collection: 'fixed-assets',
                id: line.asset as any,
                depth: 0,
                req: { ...req, transactionID } as any,
                overrideAccess: true,
              })) as any
              if (!asset) continue
              const rows = Array.isArray(asset.depreciationRows) ? asset.depreciationRows : []
              await req.payload.update({
                collection: 'fixed-assets',
                id: line.asset as any,
                data: {
                  depreciationRows: [
                    ...rows,
                    { date: line.date, amount: line.amount, book: 'tax', run: run.id },
                  ],
                } as any,
                req: { ...req, transactionID } as any,
                overrideAccess: true,
              })
            }
            const updated = await req.payload.update({
              collection: 'depreciation-runs',
              id: run.id,
              data: {
                status: 'posted',
                postedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
                postedAt: new Date().toISOString(),
              } as any,
              req: { ...req, transactionID } as any,
              depth: 0,
              overrideAccess: true,
            })
            if (transactionID) await req.payload.db.commitTransaction(transactionID)
            return Response.json({ id: (updated as any).id, status: 'posted', taxBook: true })
          } catch (err) {
            if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
            const message = err instanceof Error ? err.message : 'Posting the tax run failed.'
            return Response.json({ error: message }, { status: 400 })
          }
        }

        const missing = lines.filter((l) => !l.expenseAccount || !l.accumulatedAccount)
        if (missing.length) {
          return Response.json(
            { error: `${missing.length} line(s) have no depreciation expense / accumulated account.` },
            { status: 409 },
          )
        }

        // Aggregate by posting date + account pair so a monthly run over a year
        // produces one journal entry per account pair per period, not one per
        // asset. The entry remains auditable because each asset's rows are
        // recorded on the register and the run lines are immutable.
        const groups = new Map<string, { date: string; expense: number; accumulated: number; amount: number }>()
        for (const line of lines) {
          const key = `${line.date}|${line.expenseAccount}|${line.accumulatedAccount}`
          const g = groups.get(key) || {
            date: line.date,
            expense: Number(line.expenseAccount),
            accumulated: Number(line.accumulatedAccount),
            amount: 0,
          }
          g.amount = round2j(g.amount + line.amount)
          groups.set(key, g)
        }

        const isAmortisationRun = lines.some(
          (line) => line.assetType === 'intangible' || line.assetType === 'goodwill',
        )
        const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
        try {
          const journalEntries: number[] = []
          const entriesByKey = new Map<string, number>()
          for (const g of groups.values()) {
            if (g.amount <= 0) continue
            const entry = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date: g.date,
                narration:
                  run.book === 'tax'
                    ? `Tax depreciation — ${run.runNumber}`
                    : isAmortisationRun
                      ? `Amortisation — ${run.runNumber}`
                      : `Depreciation — ${run.runNumber}`,
                status: 'posted',
                lines: [
                  { account: g.expense, debit: g.amount },
                  { account: g.accumulated, credit: g.amount },
                ],
                tenant: tenant as any,
              } as any,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })
            journalEntries.push((entry as any).id)
            entriesByKey.set(`${g.date}|${g.expense}|${g.accumulated}`, (entry as any).id)
          }

          // Append each asset's rows. The register stays the source of truth
          // for accumulated depreciation, and `book` keeps tax rows separate.
          const byAsset = new Map<string, RunLine[]>()
          for (const line of lines) {
            if (!line.asset) continue
            const key = String(line.asset)
            byAsset.set(key, [...(byAsset.get(key) || []), line])
          }
          for (const [assetId, assetLines] of byAsset) {
            const asset = (await req.payload.findByID({
              collection: 'fixed-assets',
              id: assetId as any,
              depth: 0,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })) as any
            if (!asset) continue
            const existingRows = Array.isArray(asset.depreciationRows) ? asset.depreciationRows : []
            const createdRows = assetLines.map((l) => ({
              date: l.date,
              amount: l.amount,
              journalEntry:
                entriesByKey.get(`${l.date}|${l.expenseAccount}|${l.accumulatedAccount}`) ?? null,
              book: 'financial',
              run: run.id,
            }))
            await req.payload.update({
              collection: 'fixed-assets',
              id: assetId as any,
              data: {
                depreciationRows: [...existingRows, ...createdRows],
                lastDepreciationRun: run.id,
              } as any,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })
          }

          const updated = await req.payload.update({
            collection: 'depreciation-runs',
            id: run.id,
            data: {
              status: 'posted',
              postedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
              postedAt: new Date().toISOString(),
              journalEntries: journalEntries.map((jid) => ({ journalEntry: jid })),
            } as any,
            req: { ...req, transactionID } as any,
            depth: 0,
            overrideAccess: true,
          })
          if (transactionID) await req.payload.db.commitTransaction(transactionID)
          return Response.json({
            id: (updated as any).id,
            status: 'posted',
            journalEntries,
            totalAmount: round2j(lines.reduce((sum, l) => sum + l.amount, 0)),
          })
        } catch (err) {
          if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
          const message = err instanceof Error ? err.message : 'Posting the depreciation run failed.'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
    {
      /** POST /api/depreciation-runs/:id/void  Body: { reason? } */
      path: '/:id/void',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        const run = (await req.payload.findByID({
          collection: 'depreciation-runs',
          id,
          depth: 0,
          overrideAccess: true,
        })) as any
        if (!run) return Response.json({ error: 'Run not found.' }, { status: 404 })
        const tenant = run.tenant && typeof run.tenant === 'object' ? run.tenant.id : run.tenant
        await assertCompanyAccess(req.payload, req, { tenant, module: 'fixedAssets', resource: 'fixed-assets', action: 'reverse' })
        if (run.status === 'void') return Response.json({ id: run.id, status: 'void' })
        if (run.status === 'draft') {
          const updated = await req.payload.update({
            collection: 'depreciation-runs',
            id: run.id,
            data: { status: 'void', voidedAt: new Date().toISOString() } as any,
            req,
            depth: 0,
            overrideAccess: true,
          })
          return Response.json({ id: (updated as any).id, status: 'void' })
        }
        if (run.status !== 'posted') {
          return Response.json({ error: 'Only draft or posted runs can be voided.' }, { status: 409 })
        }

        let body: any = {}
        try {
          body = (await req.json?.()) ?? {}
        } catch {
          body = {}
        }
        const reason = String(body?.reason || 'Depreciation run voided').slice(0, 500)
        const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
        try {
          // Reverse each posted entry through the journal service so all the
          // usual double-entry, tenant and period checks apply.
          const entries: number[] = []
          for (const ref of run.journalEntries || []) {
            const entryId = ref?.journalEntry && typeof ref.journalEntry === 'object'
              ? ref.journalEntry.id
              : ref?.journalEntry
            if (!entryId) continue
            const entry = (await req.payload.findByID({
              collection: 'journal-entries',
              id: entryId,
              depth: 0,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })) as any
            if (!entry || entry.status !== 'posted') continue
            const lines = (entry.lines || []).map((l: any) => ({
              account: l.account?.id ?? l.account,
              debit: toNum(l.credit),
              credit: toNum(l.debit),
              description: `Reversal — ${l.description || ''}`,
            }))
            const reversal = await req.payload.create({
              collection: 'journal-entries',
              data: {
                // Never date a reversal before the entry it reverses; use the
                // original date when the original posting is in the future.
                date:
                  String(entry.date || '').slice(0, 10) > new Date().toISOString().slice(0, 10)
                    ? String(entry.date).slice(0, 10)
                    : new Date().toISOString().slice(0, 10),
                narration: `Reversal of depreciation run ${run.runNumber} — ${reason}`,
                status: 'posted',
                lines,
                tenant: tenant as any,
              } as any,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })
            entries.push((reversal as any).id)
          }

          // Remove this run's rows from the asset registers so accumulated
          // depreciation returns to its pre-run position.
          const assetIds = [...new Set((run.lines || []).map((l: any) => l.asset).filter(Boolean))]
          for (const assetId of assetIds) {
            const asset = (await req.payload.findByID({
              collection: 'fixed-assets',
              id: assetId as any,
              depth: 0,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })) as any
            if (!asset) continue
            const rows = Array.isArray(asset.depreciationRows) ? asset.depreciationRows : []
            const kept = rows.filter((r: any) => String(r.run) !== String(run.id))
            await req.payload.update({
              collection: 'fixed-assets',
              id: assetId as any,
              data: { depreciationRows: kept, lastDepreciationRun: null } as any,
              req: { ...req, transactionID } as any,
              overrideAccess: true,
            })
          }

          const updated = await req.payload.update({
            collection: 'depreciation-runs',
            id: run.id,
            data: {
              status: 'void',
              voidedAt: new Date().toISOString(),
              voidedBy: (req.user as any)?.email || (req.user as any)?.name || 'system',
              voidReason: reason,
              reversalEntries: entries.map((eid) => ({ journalEntry: eid })),
            } as any,
            req: { ...req, transactionID } as any,
            depth: 0,
            overrideAccess: true,
          })
          if (transactionID) await req.payload.db.commitTransaction(transactionID)
          return Response.json({
            id: (updated as any).id,
            status: 'void',
            reversalEntries: entries,
          })
        } catch (err) {
          if (transactionID) await req.payload.db.rollbackTransaction(transactionID)
          const message = err instanceof Error ? err.message : 'Voiding the run failed.'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
  ],
  hooks: {
    beforeValidate: [assignTenant],
    beforeChange: [
      async ({ data }) => {
        const d = data as any
        if (d.book === 'tax') d.book = 'tax'
        else d.book = 'financial'
        return data
      },
    ],
  },
  fields: [
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: true,
      index: true,
      admin: { position: 'sidebar' },
    },
    { name: 'runNumber', type: 'text', required: true, index: true },
    {
      name: 'book',
      type: 'select',
      required: true,
      defaultValue: 'financial',
      options: [
        { label: 'Financial reporting (NFRS)', value: 'financial' },
        { label: 'Nepal income tax (separate book)', value: 'tax' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: [
        { label: 'Draft / preview', value: 'draft' },
        { label: 'Approved', value: 'approved' },
        { label: 'Posted', value: 'posted' },
        { label: 'Void', value: 'void' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'frequency',
      type: 'select',
      defaultValue: 'annual',
      options: [
        { label: 'Monthly', value: 'monthly' },
        { label: 'Quarterly', value: 'quarterly' },
        { label: 'Annual', value: 'annual' },
      ],
      admin: { position: 'sidebar' },
    },
    { name: 'periodStart', type: 'date', required: true, admin: { position: 'sidebar' } },
    { name: 'periodEnd', type: 'date', required: true, admin: { position: 'sidebar' } },
    { name: 'asOfDate', type: 'date' },
    { name: 'fiscalYear', type: 'relationship', relationTo: 'fiscal-years' },
    {
      name: 'idempotencyKey',
      type: 'text',
      index: true,
      admin: { readOnly: true, description: 'tenant|book|frequency|periodStart|periodEnd' },
    },
    { name: 'assetCount', type: 'number', defaultValue: 0 },
    { name: 'lineCount', type: 'number', defaultValue: 0 },
    { name: 'totalAmount', type: 'number', defaultValue: 0 },
    { name: 'openingAccumulated', type: 'number', defaultValue: 0 },
    { name: 'closingAccumulated', type: 'number', defaultValue: 0 },
    { name: 'currency', type: 'text', defaultValue: 'NPR' },
    { name: 'notes', type: 'textarea' },
    { name: 'warnings', type: 'array', fields: [{ name: 'message', type: 'text' }] },
    {
      name: 'lines',
      type: 'array',
      admin: { readOnly: true },
      fields: [
        { name: 'asset', type: 'relationship', relationTo: 'fixed-assets' },
        { name: 'code', type: 'text' },
        { name: 'name', type: 'text' },
        { name: 'assetType', type: 'text' },
        { name: 'method', type: 'text' },
        { name: 'ratePercent', type: 'number' },
        { name: 'periodStart', type: 'date' },
        { name: 'periodEnd', type: 'date' },
        { name: 'date', type: 'date' },
        { name: 'amount', type: 'number', required: true },
        { name: 'openingAccumulated', type: 'number' },
        { name: 'closingAccumulated', type: 'number' },
        { name: 'netBookValue', type: 'number' },
        { name: 'expenseAccount', type: 'relationship', relationTo: 'gl-accounts' },
        { name: 'accumulatedAccount', type: 'relationship', relationTo: 'gl-accounts' },
        { name: 'journalEntry', type: 'relationship', relationTo: 'journal-entries' },
        { name: 'warning', type: 'text' },
      ],
    },
    {
      name: 'journalEntries',
      type: 'array',
      admin: { readOnly: true },
      fields: [{ name: 'journalEntry', type: 'relationship', relationTo: 'journal-entries' }],
    },
    {
      name: 'reversalEntries',
      type: 'array',
      admin: { readOnly: true },
      fields: [{ name: 'journalEntry', type: 'relationship', relationTo: 'journal-entries' }],
    },
    { name: 'preparedBy', type: 'text' },
    { name: 'preparedAt', type: 'date' },
    { name: 'approvedBy', type: 'text' },
    { name: 'approvedAt', type: 'date' },
    { name: 'postedBy', type: 'text' },
    { name: 'postedAt', type: 'date' },
    { name: 'voidedBy', type: 'text' },
    { name: 'voidedAt', type: 'date' },
    { name: 'voidReason', type: 'textarea' },
  ],
}

function dayBefore(isoDate: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
