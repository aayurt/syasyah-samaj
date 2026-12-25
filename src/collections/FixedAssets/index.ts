import {
  isBillingUser,
  resolveScopedTenant,
  scopedCreate,
  scopedDelete,
  scopedRead,
  scopedUpdate,
} from '@/access/tenantScoped'
import type { CollectionConfig } from 'payload'
import { assertCompanyAccess } from '@/utilities/companyConfiguration'
import { round2, toNum } from '@/utilities/journalValidation'
import { getBillingSettings } from '@/utilities/billingSettings'
import { assignTenant } from '@/utilities/tenantScope'
import {
  getAccountingPolicy,
  effectiveGoodwillPolicy,
  resolveAssetAccounts,
} from '@/utilities/accountingPolicy'
import {
  DEPRECIATION_CONVENTIONS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_METHODS,
  NEPAL_TAX_CLASSES,
  legacyCategoryCode,
  rateForLife,
} from '@/lib/accountingFrameworks'

/**
 * Asset management (P4).
 *
 * A fixed asset is purchased (cost, purchase date), located somewhere, and
 * depreciated straight-line over a useful life down to a salvage value. The
 * depreciation engine posts journal entries against the depreciation expense
 * and accumulated-depreciation accounts from billing settings:
 *
 *   Dr. Depreciation Expense          X
 *       Cr. Accumulated Depreciation       X
 *
 * Depreciation is posted period-by-period through the `/depreciate` endpoint
 * (one journal entry per posting, straight-line monthly amount). The asset
 * keeps a schedule of depreciation postings (`depreciationRows`) so the
 * register can show cost, accumulated depreciation, and net book value.
 */

type DepreciationRow = {
  date: string
  amount: number
  journalEntry: number | string | { id: number | string } | null
  book?: 'financial' | 'tax' | null
}

function vErr(message: string): Error {
  return new Error(message)
}

/** Whole calendar months between two dates (asOf >= from). */
function wholeMonths(from: string, asOf: string): number {
  const a = new Date(from)
  const b = new Date(asOf)
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth())
  if (months < 0) months = 0
  return months
}

export const FixedAssets: CollectionConfig = {
  slug: 'fixed-assets',
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    defaultColumns: ['code', 'name', 'category', 'purchaseCost', 'location', 'status', 'updatedAt'],
  },
  access: {
    create: scopedCreate,
    read: scopedRead,
    update: scopedUpdate,
    delete: scopedDelete,
  },
  endpoints: [
    {
      // Asset register: cost, accumulated depreciation (from the posting
      // schedule), net book value, and depreciation-to-date per asset.
      path: '/register',
      method: 'get',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        await assertCompanyAccess(req.payload, req, {
          tenant,
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'view',
        })
        const where: any = {}
        if (tenant) where.tenant = { equals: tenant }
        const res = await req.payload.find({
          collection: 'fixed-assets',
          where,
          limit: 1000,
          depth: 0,
          sort: 'purchaseDate',
        })

        const docs = (res.docs as any[]).map((a) => {
          const rows: DepreciationRow[] = a.depreciationRows || []
          // The register reports the financial reporting book. Tax depreciation
          // is a separate statutory book and is never added to the book carrying
          // amount (or to the GL accumulated depreciation account).
          const financialRows = rows.filter((r) => r.book !== 'tax')
          const taxRows = rows.filter((r) => r.book === 'tax')
          const accumulated = round2(
            financialRows.reduce((s, r) => s + toNum(r.amount), 0),
          )
          const taxAccumulated = round2(
            taxRows.reduce((s, r) => s + toNum(r.amount), 0),
          )
          const cost = toNum(a.purchaseCost)
          const salvage = toNum(a.salvageValue)
          const bookValue = round2(cost - accumulated)
          const depreciableBase = Math.max(0, cost - salvage)
          return {
            id: a.id,
            code: a.code,
            name: a.name,
            category: a.category,
            location: a.location,
            status: a.status,
            assetType: a.assetType || 'tangible',
            method: a.method || null,
            purchaseDate: a.purchaseDate,
            purchaseCost: cost,
            salvageValue: salvage,
            usefulLifeYears: toNum(a.usefulLifeYears),
            accumulatedDepreciation: accumulated,
            taxAccumulatedDepreciation: taxAccumulated,
            netBookValue: bookValue,
            depreciatedPct:
              depreciableBase > 0
                ? round2((accumulated / depreciableBase) * 100)
                : 0,
          }
        })

        const totalCost = round2(docs.reduce((t, r) => t + r.purchaseCost, 0))
        const totalAccumulated = round2(
          docs.reduce((t, r) => t + r.accumulatedDepreciation, 0),
        )
        const totalBook = round2(docs.reduce((t, r) => t + r.netBookValue, 0))
        return Response.json({
          docs,
          totals: {
            cost: totalCost,
            accumulatedDepreciation: totalAccumulated,
            netBookValue: totalBook,
          },
        })
      },
    },
    {
      // Post depreciation for the next period(s) of an asset.
      //
      // Straight-line: monthly = (cost − salvage) / (useful life in months).
      // Depreciates from the last posted period (or purchase date) up to
      // `asOf` (defaults to today) and posts one journal entry per elapsed
      // month, capped so accumulated depreciation never exceeds the
      // depreciable base.
      path: '/:id/depreciate',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing asset id' }, { status: 400 })
        }
        const asset = (await req.payload.findByID({
          collection: 'fixed-assets',
          id,
          depth: 0,
        })) as any
        if (!asset) {
          return Response.json({ error: 'Asset not found' }, { status: 404 })
        }
        await assertCompanyAccess(req.payload, req, {
          tenant: asset.tenant,
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'post',
        })
        const settings = await getBillingSettings(req.payload)
        const depreciationAccount = settings?.depreciationAccount
        const accumulatedAccount = settings?.accumulatedDepreciationAccount
        if (!depreciationAccount || !accumulatedAccount) {
          return Response.json(
            {
              error:
                'Depreciation accounts are not configured. Set Depreciation Expense and Accumulated Depreciation in Billing Settings.',
            },
            { status: 409 },
          )
        }

        let asOf = new Date().toISOString().slice(0, 10)
        try {
          const body = (await req.json!()) as any
          if (body?.asOf) asOf = String(body.asOf).slice(0, 10)
        } catch {
          // no body — depreciate to today
        }

        const allRows: DepreciationRow[] = asset.depreciationRows || []
        // Only financial-book postings drive the carrying amount; tax rows
        // belong to the statutory book and must not leak into the GL schedule.
        const rows = allRows.filter((r) => r.book !== 'tax')
        const alreadyDepreciated = round2(
          rows.reduce((s, r) => s + toNum(r.amount), 0),
        )
        const cost = toNum(asset.purchaseCost)
        const salvage = toNum(asset.salvageValue)
        const lifeYears = toNum(asset.usefulLifeYears)
        const depreciableBase = Math.max(0, cost - salvage)
        if (lifeYears <= 0) {
          return Response.json(
            { error: 'Asset has no useful life (usefulLifeYears must be > 0).' },
            { status: 409 },
          )
        }
        const monthly =
          depreciableBase === 0
            ? 0
            : round2(depreciableBase / (lifeYears * 12))

        // From the last posted period (or purchase date) to asOf.
        const lastPosted = rows[rows.length - 1]?.date
        const from =
          lastPosted || (asset.purchaseDate ? String(asset.purchaseDate).slice(0, 10) : asOf)
        let months = wholeMonths(from, asOf)
        // Cap at the remaining depreciable base.
        const remaining = Math.max(0, round2(depreciableBase - alreadyDepreciated))
        // If the asset has never been depreciated and is active in the current period, allow at least 1 month
        if (months <= 0 && rows.length === 0 && remaining > 0) {
          months = 1
        }
        if (months <= 0 || monthly <= 0) {
          return Response.json(
            { error: 'Nothing to depreciate for this period.' },
            { status: 409 },
          )
        }
        const allowed = Math.min(months, Math.ceil(remaining / monthly))
        if (allowed <= 0) {
          return Response.json(
            { error: 'Asset is fully depreciated.' },
            { status: 409 },
          )
        }

        const transactionID =
          (await req.payload.db.beginTransaction()) ?? undefined
        try {
          const created: any[] = []
          for (let i = 0; i < allowed; i++) {
            const periodDate = new Date(from)
            periodDate.setMonth(periodDate.getMonth() + i + 1)
            const date = periodDate.toISOString().slice(0, 10)
            const amount = round2(monthly)
            const periodNarration = `Depreciation — ${asset.name} (${String(date).slice(0, 7)})`
            const entry = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date,
                narration: periodNarration,
                status: 'posted',
                lines: [
                  { account: depreciationAccount, debit: amount },
                  { account: accumulatedAccount, credit: amount },
                ],
                tenant: asset.tenant,
              },
              req: { ...req, transactionID } as any,
            })
            created.push({ date, amount, journalEntry: entry.id })
          }

          const updated = await req.payload.update({
            collection: 'fixed-assets',
            id: asset.id,
            data: { depreciationRows: [...allRows, ...created] },
            req: { ...req, transactionID } as any,
          })

          if (transactionID) {
            await req.payload.db.commitTransaction(transactionID)
          }

          const nowAccumulated = round2(
            alreadyDepreciated + created.reduce((s, c) => s + c.amount, 0),
          )
          return Response.json({
            assetId: asset.id,
            postings: created.length,
            entries: created.map((c) => c.journalEntry),
            totalAmount: round2(created.reduce((s, c) => s + c.amount, 0)),
            accumulatedDepreciation: nowAccumulated,
            netBookValue: round2(cost - nowAccumulated),
            updated,
          })
        } catch (err) {
          if (transactionID) {
            await req.payload.db.rollbackTransaction(transactionID)
          }
          const message = err instanceof Error ? err.message : 'Depreciation failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
    {
      // Batch depreciation run: posts one journal entry per eligible asset
      // for elapsed periods since its last depreciation posting.
      // Request body: { asOf?: string, dryRun?: boolean }
      path: '/depreciation-run',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const { searchParams } = new URL(req.url || '/')
        const tenant = resolveScopedTenant(req, searchParams.get('tenant'))
        await assertCompanyAccess(req.payload, req, {
          tenant,
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'edit',
        })
        let asOf = new Date().toISOString().slice(0, 10)
        let dryRun = false
        try {
          const body = (await req.json!()) as any
          if (body?.asOf) asOf = String(body.asOf).slice(0, 10)
          if (body?.dryRun !== undefined) dryRun = Boolean(body.dryRun)
        } catch {
          // no body
        }

        const where: any = { status: { equals: 'active' } }
        if (tenant) where.tenant = { equals: tenant }
        const res = await req.payload.find({
          collection: 'fixed-assets',
          where,
          limit: 1000,
          depth: 0,
          sort: 'purchaseDate',
        })

        const settings = await getBillingSettings(req.payload)
        const depreciationAccount = settings?.depreciationAccount
        const accumulatedAccount = settings?.accumulatedDepreciationAccount
        if (!depreciationAccount || !accumulatedAccount) {
          return Response.json(
            { error: 'Depreciation accounts not configured in Billing Settings.' },
            { status: 409 },
          )
        }

        const results: any[] = []
        const transactionID = dryRun ? undefined : (await req.payload.db.beginTransaction()) ?? undefined

        try {
          for (const asset of (res.docs as any[])) {
            const cost = toNum(asset.purchaseCost)
            const salvage = toNum(asset.salvageValue)
            const lifeYears = toNum(asset.usefulLifeYears)
            if (lifeYears <= 0 || cost <= 0) continue

            const allRows: DepreciationRow[] = asset.depreciationRows || []
            const rows = allRows.filter((r) => r.book !== 'tax')
            const alreadyDepreciated = round2(rows.reduce((s, r) => s + toNum(r.amount), 0))
            const depreciableBase = Math.max(0, cost - salvage)
            const remaining = Math.max(0, round2(depreciableBase - alreadyDepreciated))
            if (remaining <= 0) continue

            const monthly = round2(depreciableBase / (lifeYears * 12))
            if (monthly <= 0) continue

            const lastPosted = rows[rows.length - 1]?.date
            const from = lastPosted || (asset.purchaseDate ? String(asset.purchaseDate).slice(0, 10) : asOf)
            let months = wholeMonths(from, asOf)
            if (months <= 0 && rows.length === 0 && remaining > 0) {
              months = 1
            }
            if (months <= 0) continue

            const allowed = Math.min(months, Math.ceil(remaining / monthly))
            if (allowed <= 0) continue

            const totalAmount = round2(monthly * allowed)
            const created: any[] = []

            if (!dryRun) {
              for (let i = 0; i < allowed; i++) {
                const periodDate = new Date(from)
                periodDate.setMonth(periodDate.getMonth() + i + 1)
                const date = periodDate.toISOString().slice(0, 10)
                const entry = await req.payload.create({
                  collection: 'journal-entries',
                  data: {
                    date,
                    narration: `Depreciation — ${asset.name} (${String(date).slice(0, 7)})`,
                    status: 'posted',
                    lines: [
                      { account: depreciationAccount, debit: monthly },
                      { account: accumulatedAccount, credit: monthly },
                    ],
                    tenant: asset.tenant,
                  },
                  req: { ...req, transactionID } as any,
                })
                created.push({
                  date,
                  amount: monthly,
                  book: 'financial',
                  journalEntry: entry.id,
                })
              }

              await req.payload.update({
                collection: 'fixed-assets',
                id: asset.id,
                data: { depreciationRows: [...allRows, ...created] },
                req: { ...req, transactionID } as any,
              })
            }

            results.push({
              assetId: asset.id,
              name: asset.name,
              code: asset.code,
              category: asset.category,
              postings: allowed,
              totalAmount,
              monthly,
              from,
              to: asOf,
            })
          }

          if (transactionID) {
            await req.payload.db.commitTransaction(transactionID)
          }

          return Response.json({
            dryRun,
            asOf,
            processed: results.length,
            totalAmount: round2(results.reduce((s, r) => s + r.totalAmount, 0)),
            results,
          })
        } catch (err) {
          if (transactionID) {
            await req.payload.db.rollbackTransaction(transactionID)
          }
          const message = err instanceof Error ? err.message : 'Depreciation run failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
    {
      // Asset disposal: calculate depreciation up to disposal date, compute
      // NBV and gain/loss, post compound journal entry, mark asset disposed.
      // Request body: { disposalDate: string, disposalType: 'sale' | 'retirement' | 'write_off' | 'donation',
      //   proceeds: number, proceedsAccount?: number, remarks?: string }
      path: '/:id/dispose',
      method: 'post',
      handler: async (req) => {
        if (!req.user || !isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = req.routeParams?.id as string
        if (!id) {
          return Response.json({ error: 'Missing asset id' }, { status: 400 })
        }
        const asset = (await req.payload.findByID({
          collection: 'fixed-assets',
          id,
          depth: 0,
        })) as any
        if (!asset) {
          return Response.json({ error: 'Asset not found' }, { status: 404 })
        }
        if (asset.status === 'disposed') {
          return Response.json({ error: 'Asset is already disposed.' }, { status: 409 })
        }
        await assertCompanyAccess(req.payload, req, {
          tenant: asset.tenant,
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'post',
        })

        let disposalDate = new Date().toISOString().slice(0, 10)
        let disposalType = 'sale'
        let proceeds = 0
        let proceedsAccount: number | string | null = null
        let remarks = ''
        try {
          const body = (await req.json!()) as any
          if (body?.disposalDate) disposalDate = String(body.disposalDate).slice(0, 10)
          if (body?.disposalType) disposalType = String(body.disposalType)
          if (body?.proceeds != null) proceeds = Number(body.proceeds) || 0
          if (body?.proceedsAccount != null) proceedsAccount = body.proceedsAccount
          if (body?.remarks) remarks = String(body.remarks)
        } catch {
          // no body
        }

        const settings = await getBillingSettings(req.payload)
        const policy = await getAccountingPolicy(req.payload, asset.tenant)
        const accounts = await resolveAssetAccounts(req.payload, {
          tenantId: asset.tenant,
          policy,
          asset,
        })
        const costAccount = accounts.assetAccount
        const accumulatedAccount = accounts.accumulatedAccount
        const gainLossAccount = settings?.disposalGainLossAccount
        if (!costAccount || !accumulatedAccount || !gainLossAccount) {
          return Response.json(
            {
              error:
                'Fixed asset disposal accounts not configured. Set Fixed Asset at Cost, Accumulated Depreciation, and Gain/Loss on Disposal in Billing Settings.',
            },
            { status: 409 },
          )
        }

        const cost = toNum(asset.purchaseCost)
        const salvage = toNum(asset.salvageValue)
        const rows: DepreciationRow[] = asset.depreciationRows || []
        // Disposal is a financial-book event: tax-book rows must never reduce
        // the accounting carrying amount or create a disposal gain/loss.
        const financialRows = rows.filter((r: any) => r.book !== 'tax')
        const accumulated = round2(financialRows.reduce((s, r) => s + toNum(r.amount), 0))
        const nbv = round2(cost - accumulated)
        const gainLoss = round2(proceeds - nbv)

        const transactionID = (await req.payload.db.beginTransaction()) ?? undefined
        try {
          // Post depreciation up to disposal date (straight-line, remaining months).
          const lifeYears = toNum(asset.usefulLifeYears)
          let depreciationPosted = 0
          if (lifeYears > 0) {
            const depreciableBase = Math.max(0, cost - salvage)
            const monthly =
              depreciableBase === 0 || !accounts.expenseAccount
                ? 0
                : round2(depreciableBase / (lifeYears * 12))
            const remaining = Math.max(0, round2(depreciableBase - accumulated))
            const lastPosted = rows[rows.length - 1]?.date
            const from = lastPosted || (asset.purchaseDate ? String(asset.purchaseDate).slice(0, 10) : disposalDate)
            const months = wholeMonths(from, disposalDate)
            const allowed = months > 0 ? Math.min(months, Math.ceil(remaining / monthly)) : 0
            if (allowed > 0 && monthly > 0) {
              const created: any[] = []
              for (let i = 0; i < allowed; i++) {
                const periodDate = new Date(from)
                periodDate.setMonth(periodDate.getMonth() + i + 1)
                const date = periodDate.toISOString().slice(0, 10)
                if (date > disposalDate) break
                const entry = await req.payload.create({
                  collection: 'journal-entries',
                  data: {
                    date,
                    narration: `Depreciation — ${asset.name} (${String(date).slice(0, 7)})`,
                    status: 'posted',
                    lines: [
                      { account: Number(accounts.expenseAccount), debit: monthly },
                      { account: accumulatedAccount, credit: monthly },
                    ],
                    tenant: asset.tenant,
                  },
                  req: { ...req, transactionID } as any,
                })
                created.push({ date, amount: monthly, journalEntry: entry.id })
                depreciationPosted += monthly
              }
              await req.payload.update({
                collection: 'fixed-assets',
                id: asset.id,
                data: { depreciationRows: [...rows, ...created] },
                req: { ...req, transactionID } as any,
              })
            }
          }

          const finalAccumulated = round2(accumulated + depreciationPosted)
          const finalNbv = round2(cost - finalAccumulated)
          const finalGainLoss = round2(proceeds - finalNbv)

          // Compound disposal journal entry:
          // Dr. Proceeds Account      proceeds
          // Dr. Accumulated Depreciation  finalAccumulated
          //   Cr. Fixed Asset at Cost       cost
          //   Cr./Dr. Gain/Loss on Disposal  finalGainLoss (positive = credit gain, negative = debit loss)
          const lines: any[] = []
          if (proceeds > 0 && proceedsAccount) {
            lines.push({ account: proceedsAccount, debit: proceeds })
          }
          if (finalAccumulated > 0) {
            lines.push({ account: accumulatedAccount, debit: finalAccumulated })
          }
          lines.push({ account: costAccount, credit: cost })
          if (finalGainLoss > 0) {
            lines.push({ account: gainLossAccount, credit: finalGainLoss })
          } else if (finalGainLoss < 0) {
            lines.push({ account: gainLossAccount, debit: Math.abs(finalGainLoss) })
          }

          const entry = await req.payload.create({
            collection: 'journal-entries',
            data: {
              date: disposalDate,
              narration: `Disposal — ${asset.name} (${disposalType})${remarks ? ': ' + remarks : ''}`,
              status: 'posted',
              lines,
              tenant: asset.tenant,
            },
            req: { ...req, transactionID } as any,
          })

          await req.payload.update({
            collection: 'fixed-assets',
            id: asset.id,
            data: {
              status: 'disposed',
              disposalDate,
              disposalType,
              disposalProceeds: proceeds,
              disposalGainLoss: finalGainLoss,
            } as any,
            req: { ...req, transactionID } as any,
          })

          if (transactionID) {
            await req.payload.db.commitTransaction(transactionID)
          }

          return Response.json({
            assetId: asset.id,
            disposalDate,
            disposalType,
            proceeds,
            cost,
            accumulatedDepreciation: finalAccumulated,
            netBookValue: finalNbv,
            gainLoss: finalGainLoss,
            journalEntry: entry.id,
          })
        } catch (err) {
          if (transactionID) {
            await req.payload.db.rollbackTransaction(transactionID)
          }
          const message = err instanceof Error ? err.message : 'Disposal failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
  ],
  hooks: {
    beforeValidate: [
      assignTenant,
      async ({ req, operation }) => {
        await assertCompanyAccess(req.payload, req, {
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: operation === 'create' ? 'create' : 'edit',
        })
      },
      async ({ data, req }) => {
        const d = data as any
        const cost = toNum(d.purchaseCost)
        const tenantId = d.tenant && typeof d.tenant === 'object' ? d.tenant.id : d.tenant
        if (cost < 0) throw new Error('Purchase cost cannot be negative.')
        if (!String(d.name ?? '').trim()) throw new Error('Asset name is required.')

        // Category supplies the default policy. A legacy category value (the
        // old select) maps to the new category code so existing rows upgrade
        // without a data migration.
        let category: any = null
        if (d.categoryRef && tenantId) {
          try {
            category =
              typeof d.categoryRef === 'object'
                ? d.categoryRef
                : await req.payload.findByID({
                    collection: 'asset-categories',
                    id: d.categoryRef,
                    depth: 0,
                    overrideAccess: true,
                  })
          } catch {
            category = null
          }
        } else if (!d.categoryRef && d.category && tenantId) {
          const code = legacyCategoryCode(String(d.category))
          const found = await req.payload.find({
            collection: 'asset-categories',
            where: { and: [{ tenant: { equals: tenantId } }, { code: { equals: code } }] },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          category = found.docs?.[0] ?? null
          if (category) d.categoryRef = category.id
        }

        const policy = await getAccountingPolicy(req.payload, tenantId)
        d.assetType = d.assetType ?? category?.assetType ?? 'tangible'
        d.method = d.method ?? category?.method ?? policy.defaultMethod
        d.frequency = d.frequency ?? category?.frequency ?? policy.defaultFrequency
        d.convention = d.convention ?? category?.convention ?? policy.defaultConvention
        d.annualRatePercent =
          d.annualRatePercent ?? category?.annualRatePercent ?? null
        d.usefulLifeYears =
          d.usefulLifeYears ?? category?.usefulLifeYears ?? policy.defaultUsefulLifeYears
        d.residualPercent =
          d.residualPercent ?? category?.residualPercent ?? policy.defaultResidualPercent

        if (d.assetType === 'goodwill') {
          const gw = effectiveGoodwillPolicy(policy)
          d.goodwillTreatment = gw.treatment
          if (gw.treatment === 'impairment-only') {
            d.method = 'none'
            d.usefulLifeYears = 0
            d.annualRatePercent = null
          } else {
            d.method = d.method === 'none' ? 'straight-line' : d.method
            d.usefulLifeYears = d.usefulLifeYears || gw.lifeYears
            d.annualRatePercent = d.annualRatePercent || rateForLife(d.usefulLifeYears)
          }
        }

        const life = toNum(d.usefulLifeYears)
        if (life < 0) throw new Error('Useful life cannot be negative.')
        if (d.method === 'none') {
          d.usefulLifeYears = 0
          d.annualRatePercent = null
        } else if (life <= 0) {
          throw new Error('A positive useful life (or annual rate) is required for this depreciation method.')
        }
        if (d.assetType === 'tangible' && String(d.method) === 'none' && !['land'].includes(String(d.category))) {
          // Land and similar non-depreciable assets are the normal case.
        }
        // Straight-line assets carry their derived rate so a category or
        // legacy row can never display a rate that contradicts the useful life
        // (e.g. goodwill life 10 with a stale 20% rate).
        if (String(d.method) === 'straight-line' && life > 0) {
          d.annualRatePercent = rateForLife(life)
        }
        const rate = Number(d.annualRatePercent)
        if (d.method && !['straight-line', 'none', 'units-of-production'].includes(String(d.method))) {
          if (!Number.isFinite(rate) || rate <= 0) {
            throw new Error('A positive annual rate is required for declining-balance methods.')
          }
        }
        const residualPercent = toNum(d.residualPercent)
        if (residualPercent < 0 || residualPercent > 100) {
          throw new Error('Residual percent must be between 0 and 100.')
        }
        let salvage = d.salvageValue
        if (salvage == null || salvage === '') salvage = round2((cost * residualPercent) / 100)
        if (salvage < 0) throw new Error('Salvage value cannot be negative.')
        if (salvage > cost) throw new Error('Salvage value cannot exceed the purchase cost.')
        d.salvageValue = salvage

        const opening = toNum(d.openingAccumulatedDepreciation)
        if (opening < 0) throw new Error('Opening accumulated depreciation cannot be negative.')
        if (opening > cost) throw new Error('Opening accumulated depreciation cannot exceed cost.')
        const taxOpening = toNum(d.taxOpeningAccumulated)
        if (taxOpening < 0) throw new Error('Tax opening accumulated depreciation cannot be negative.')
        if (taxOpening > cost) throw new Error('Tax opening accumulated depreciation cannot exceed cost.')
        if (d.unitsEstimatedTotal != null && toNum(d.unitsEstimatedTotal) < 0) {
          throw new Error('Estimated total units cannot be negative.')
        }

        if (!String(d.code ?? '').trim()) {
          d.code = `FA-${String(tenantId ?? 'C').replace(/[^A-Za-z0-9]/g, '')}-${Date.now().toString(36).toUpperCase()}`
        }
        return data
      },
    ],
    beforeDelete: [
      async ({ req }) => {
        await assertCompanyAccess(req.payload, req, {
          module: 'fixedAssets',
          resource: 'fixed-assets',
          action: 'delete',
        })
      },
    ],
  },
  fields: [
    {
      name: 'code',
      type: 'text',
      admin: {
        description: 'Asset code / tag number.',
      },
    },
    {
      name: 'name',
      type: 'text',
      required: true,
      admin: {
        description: 'Asset name (e.g. "Projector — Hall A").',
      },
    },
    {
      name: 'category',
      type: 'select',
      defaultValue: 'other',
      options: [
        { label: 'Vehicle', value: 'vehicle' },
        { label: 'Equipment', value: 'equipment' },
        { label: 'Furniture', value: 'furniture' },
        { label: 'Computer', value: 'computer' },
        { label: 'Building', value: 'building' },
        { label: 'Land', value: 'land' },
        { label: 'Other', value: 'other' },
      ],
      admin: {
        description: 'Asset category (drives reporting).',
      },
    },
    {
      name: 'categoryRef',
      type: 'relationship',
      relationTo: 'asset-categories',
      admin: {
        description:
          'Company asset category. Supplies the default method, life, rate, frequency and GL accounts; the asset may override them.',
      },
    },
    {
      name: 'assetType',
      type: 'select',
      defaultValue: 'tangible',
      options: [
        { label: 'Fixed asset (tangible)', value: 'tangible' },
        { label: 'Intangible asset', value: 'intangible' },
        { label: 'Goodwill', value: 'goodwill' },
      ],
      admin: {
        position: 'sidebar',
        description: 'Tangible assets, intangibles and goodwill share one register but report separately.',
      },
    },
    {
      name: 'purchaseDate',
      type: 'date',
      admin: {
        description: 'Date the asset was acquired. Depreciation starts the following month.',
        position: 'sidebar',
      },
    },
    {
      name: 'availableForUseDate',
      type: 'date',
      admin: {
        description:
          'Date the asset was available for use. Depreciation starts from this date under the selected convention.',
        position: 'sidebar',
      },
    },
    {
      name: 'depreciationStartDate',
      type: 'date',
      admin: {
        description: 'Optional explicit first depreciation date (overrides the convention-derived date).',
        position: 'sidebar',
      },
    },
    {
      name: 'openingAccumulatedDepreciation',
      type: 'number',
      defaultValue: 0,
      min: 0,
      admin: {
        description: 'Accumulated depreciation/amortisation brought forward when the asset was migrated in.',
        position: 'sidebar',
      },
    },
    {
      name: 'openingAsOfDate',
      type: 'date',
      admin: {
        description: 'Date the opening accumulated depreciation is stated as at.',
        position: 'sidebar',
      },
    },
    {
      name: 'purchaseCost',
      type: 'number',
      required: true,
      defaultValue: 0,
      admin: {
        description: 'Purchase / acquisition cost.',
        position: 'sidebar',
      },
    },
    {
      name: 'salvageValue',
      type: 'number',
      defaultValue: 0,
      admin: {
        description: 'Estimated residual value at end of useful life.',
        position: 'sidebar',
      },
    },
    {
      name: 'usefulLifeYears',
      type: 'number',
      required: true,
      defaultValue: 5,
      admin: {
        description: 'Straight-line useful life in years.',
        position: 'sidebar',
      },
    },
    {
      name: 'method',
      type: 'select',
      options: DEPRECIATION_METHODS.map((m) => ({ label: m.label, value: m.value })),
      admin: {
        description:
          'Depreciation/amortisation method. Leave blank to inherit the company policy or the asset category.',
        position: 'sidebar',
      },
    },
    {
      name: 'annualRatePercent',
      type: 'number',
      min: 0,
      max: 100,
      admin: {
        description: 'WDV / DDB annual rate (%). Blank for straight-line.',
        position: 'sidebar',
      },
    },
    {
      name: 'frequency',
      type: 'select',
      options: DEPRECIATION_FREQUENCIES.map((f) => ({ label: f.label, value: f.value })),
      admin: { description: 'Posting frequency for this asset.', position: 'sidebar' },
    },
    {
      name: 'convention',
      type: 'select',
      options: DEPRECIATION_CONVENTIONS.map((c) => ({ label: c.label, value: c.value })),
      admin: { description: 'Partial-period convention.', position: 'sidebar' },
    },
    {
      name: 'residualPercent',
      type: 'number',
      min: 0,
      max: 100,
      admin: {
        description: 'Residual value as % of cost. Used when salvage value is not set.',
        position: 'sidebar',
      },
    },
    {
      name: 'remainingLifeYears',
      type: 'number',
      min: 0,
      max: 100,
      admin: {
        description: 'Remaining useful life for an asset migrated with opening accumulated depreciation.',
        position: 'sidebar',
      },
    },
    {
      name: 'unitsEstimatedTotal',
      type: 'number',
      min: 0,
      admin: { description: 'Total estimated units (units-of-production method only).' },
    },
    {
      name: 'unitsProduced',
      type: 'number',
      min: 0,
      admin: { description: 'Cumulative units produced/used to date.' },
    },
    {
      name: 'unitsAlreadyDepreciated',
      type: 'number',
      min: 0,
      admin: { description: 'Units already charged before this system (migrated assets).' },
    },
    {
      name: 'location',
      type: 'text',
      admin: {
        description: 'Where the asset is kept.',
      },
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Under construction', value: 'under-construction' },
        { label: 'Inactive', value: 'inactive' },
        { label: 'Fully depreciated', value: 'fully-depreciated' },
        { label: 'Disposed', value: 'disposed' },
      ],
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'depreciationRows',
      type: 'array',
      labels: {
        singular: 'Depreciation posting',
        plural: 'Depreciation postings',
      },
      admin: {
        description: 'Journal entries posted by the depreciation engine (read-only).',
        readOnly: true,
      },
      fields: [
        {
          name: 'date',
          type: 'date',
          required: true,
        },
        {
          name: 'amount',
          type: 'number',
          required: true,
        },
        {
          name: 'journalEntry',
          type: 'relationship',
          relationTo: 'journal-entries',
        },
        {
          name: 'book',
          type: 'select',
          defaultValue: 'financial',
          options: [
            { label: 'Financial', value: 'financial' },
            { label: 'Nepal income tax', value: 'tax' },
          ],
          admin: { description: 'Which depreciation book this posting belongs to.' },
        },
        {
          name: 'run',
          type: 'text',
          admin: { description: 'Depreciation run id that created this row.' },
        },
      ],
    },
    { name: 'description', type: 'textarea' },
    { name: 'supplier', type: 'text' },
    { name: 'invoiceNumber', type: 'text' },
    {
      name: 'serialNumber',
      type: 'text',
      admin: { description: 'Serial / registration / chassis number.' },
    },
    {
      name: 'branch',
      type: 'relationship',
      relationTo: 'tenants',
      admin: { description: 'Optional branch that holds this asset within the company.' },
    },
    {
      name: 'documents',
      type: 'relationship',
      relationTo: 'media',
      hasMany: true,
      admin: { description: 'Purchase invoice, title deeds, valuation reports.' },
    },
    {
      type: 'collapsible',
      label: 'Goodwill & impairment',
      admin: {
        condition: (data: any) => data?.assetType === 'goodwill' || data?.assetType === 'intangible',
      },
      fields: [
        {
          name: 'goodwillCashGeneratingUnit',
          type: 'text',
          admin: { description: 'Cash-generating unit used for the annual goodwill impairment test.' },
        },
        {
          name: 'impairmentLoss',
          type: 'number',
          defaultValue: 0,
          min: 0,
          admin: { description: 'Cumulative impairment recognised against this asset.' },
        },
        {
          name: 'lastImpairmentDate',
          type: 'date',
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'Tax depreciation book (Nepal)',
      fields: [
        {
          name: 'taxClass',
          type: 'select',
          options: NEPAL_TAX_CLASSES.map((c) => ({
            label: `${c.code} — ${c.ratePercent}%`,
            value: c.code,
          })),
          admin: { description: 'Income Tax Act Schedule 2 block.' },
        },
        {
          name: 'taxMethod',
          type: 'select',
          options: [
            { label: 'Declining balance (WDV)', value: 'declining-balance' },
            { label: 'Straight-line', value: 'straight-line' },
            { label: 'No tax depreciation', value: 'none' },
          ],
          admin: { description: 'Tax method; independent of the financial method.' },
        },
        {
          name: 'taxRatePercent',
          type: 'number',
          min: 0,
          max: 100,
        },
        {
          name: 'taxOpeningAccumulated',
          type: 'number',
          min: 0,
          defaultValue: 0,
          admin: { description: 'Tax accumulated depreciation brought forward (migrated assets).' },
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'GL account overrides',
      fields: [
        { name: 'assetAccount', type: 'relationship', relationTo: 'gl-accounts' },
        { name: 'accumulatedDepreciationAccount', type: 'relationship', relationTo: 'gl-accounts' },
        { name: 'depreciationExpenseAccount', type: 'relationship', relationTo: 'gl-accounts' },
      ],
    },
    {
      type: 'collapsible',
      label: 'Disposal',
      fields: [
        { name: 'disposalDate', type: 'date' },
        {
          name: 'disposalType',
          type: 'select',
          options: [
            { label: 'Sale', value: 'sale' },
            { label: 'Retirement', value: 'retirement' },
            { label: 'Write-off', value: 'write-off' },
            { label: 'Donation', value: 'donation' },
          ],
        },
        { name: 'disposalProceeds', type: 'number', defaultValue: 0, min: 0 },
        { name: 'disposalGainLoss', type: 'number' },
        { name: 'disposalJournalEntry', type: 'relationship', relationTo: 'journal-entries' },
        { name: 'disposalRemarks', type: 'textarea' },
      ],
    },
    {
      name: 'lastDepreciationRun',
      type: 'relationship',
      relationTo: 'depreciation-runs',
      admin: { readOnly: true, position: 'sidebar' },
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
  ],
}