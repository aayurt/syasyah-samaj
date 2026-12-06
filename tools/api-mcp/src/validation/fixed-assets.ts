/**
 * Fixed assets — straight-line depreciation recomputation.
 *
 * The live `fixed-assets` collection stores purchase cost, salvage value, useful
 * life and posted depreciation rows, but no depreciation method. The engine
 * therefore computes the period charge with the **straight-line method**
 * (`(cost − residual) / (life × 12)` per active month) and records that
 * assumption in NOTES.md; posted depreciation rows are compared against the
 * recomputed charge instead of being trusted.
 *
 * Pro-rata rule (documented): a full month is charged for each calendar month in
 * which the asset is depreciable, i.e. whole months between `max(acquisition,
 * period start)` and `period end`, capped at the asset's useful life. No
 * day-level proration is applied.
 */

import type { AccountingDataset, DateRange, DepreciationRow, FixedAssetResult } from './contract.js'
import type { LoadedFixedAssetRecord } from './load.js'
import { postedLines, rangeOf } from './aggregate.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { round2, TOLERANCE, wholeMonths } from './util.js'

interface DisposalLine {
  assetId: string
  name: string
  disposalDate: string
  proceeds: number
  netBookValue: number
  gainLoss: number
}

export function computeFixedAssets(dataset: AccountingDataset, range?: DateRange): FixedAssetResult {
  const assets = dataset.fixedAssets as LoadedFixedAssetRecord[]
  const normalised = rangeOf(range)
  const period = resolvePeriod(dataset, normalised.from, normalised.to)

  const rows: DepreciationRow[] = []
  const chargeMismatches: string[] = []
  const nbvFailures: string[] = []
  const disposals: DisposalLine[] = []
  let totalCost = 0
  let totalOpening = 0
  let totalCharge = 0
  let totalClosing = 0
  let totalNbv = 0

  for (const asset of assets) {
    const cost = round2(asset.acquisitionCost)
    const residual = round2(asset.residualValue)
    const lifeYears = asset.usefulLifeYears ?? 0
    const lifeMonths = lifeYears > 0 ? Math.round(lifeYears * 12) : 0
    const depreciableBase = round2(cost - residual)
    const opening = round2(asset.openingAccumulatedDepreciation)
    const acquisition = asset.acquisitionDate
    const method = asset.depreciationMethod ?? (lifeMonths > 0 ? 'straight-line' : null)

    let periodCharge = 0
    if (lifeMonths > 0 && acquisition && period.to) {
      const monthly = depreciableBase / lifeMonths
      // A period ending on the last day of a month covers that whole month; the
      // day-boundary formula would otherwise under-count a full fiscal year by one.
      // Depreciation stops at disposal: charge only up to the disposal month.
      const disposal = asset.disposalDate ? asset.disposalDate.slice(0, 10) : null
      const chargeThrough =
        disposal && period.to.slice(0, 10) && disposal < period.to.slice(0, 10) ? disposal : period.to
      const endIsMonthEnd = (() => {
        const end = new Date(chargeThrough)
        if (Number.isNaN(end.getTime())) return false
        const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
        return end.getUTCDate() === last
      })()
      const monthsToEnd = Math.min(lifeMonths, wholeMonths(acquisition, chargeThrough) + (endIsMonthEnd ? 1 : 0))
      const monthsBefore = period.from ? Math.min(lifeMonths, wholeMonths(acquisition, period.from)) : 0
      const activeMonths = Math.max(0, monthsToEnd - monthsBefore)
      periodCharge = round2(monthly * activeMonths)
      // Never depreciate past the end of useful life.
      const remaining = Math.max(0, round2(depreciableBase - opening))
      if (periodCharge > remaining) periodCharge = round2(Math.max(0, remaining))
    } else if (lifeMonths > 0 && !acquisition) {
      periodCharge = 0
    }

    const postedRows = (asset._depreciationRows ?? []).filter(
      (row) => (!period.from || row.date.slice(0, 10) >= period.from) && (!period.to || row.date.slice(0, 10) <= period.to),
    )
    const postedCharge = round2(postedRows.reduce((total, row) => total + row.amount, 0))
    if (postedRows.length > 0 && Math.abs(postedCharge - periodCharge) > TOLERANCE) {
      chargeMismatches.push(
        `${asset.name} (${asset.id}): recomputed ${periodCharge} vs posted ${postedCharge} (Δ ${round2(postedCharge - periodCharge)})`,
      )
    }

    const closing = round2(opening + periodCharge)
    const netBookValue = round2(cost - closing)
    if (netBookValue < -TOLERANCE) {
      nbvFailures.push(`${asset.name} (${asset.id}): NBV ${netBookValue} is below zero (cost ${cost}, accumulated ${closing})`)
    } else if (closing > cost + TOLERANCE) {
      nbvFailures.push(`${asset.name} (${asset.id}): accumulated depreciation ${closing} exceeds cost ${cost}`)
    }

    if (asset.disposalDate && period.to && asset.disposalDate.slice(0, 10) <= period.to && (!period.from || asset.disposalDate.slice(0, 10) >= period.from)) {
      const proceeds = round2(asset.disposalProceeds ?? 0)
      disposals.push({
        assetId: asset.id,
        name: asset.name,
        disposalDate: asset.disposalDate.slice(0, 10),
        proceeds,
        netBookValue,
        gainLoss: round2(proceeds - netBookValue),
      })
    }

    rows.push({
      assetId: asset.id,
      name: asset.name,
      cost,
      openingAccumulated: opening,
      periodCharge,
      closingAccumulated: closing,
      netBookValue,
      method,
    })
    totalCost += cost
    totalOpening += opening
    totalCharge += periodCharge
    totalClosing += closing
    totalNbv += netBookValue
  }

  rows.sort((a, b) => a.name.localeCompare(b.name))
  const totals = {
    cost: round2(totalCost),
    openingAccumulated: round2(totalOpening),
    periodCharge: round2(totalCharge),
    closingAccumulated: round2(totalClosing),
    netBookValue: round2(totalNbv),
  }

  const checks = []
  checks.push(
    aggregateCheck('FA-POSTED-CHARGE', chargeMismatches, {
      severity: 'medium',
      note: `Recomputed straight-line charge for the period must match the depreciation rows posted by the app within ${TOLERANCE}.`,
      failMessage: 'Assets whose posted depreciation disagrees with straight-line recomputation',
    }),
  )
  checks.push(
    aggregateCheck('FA-NET-BOOK-VALUE', nbvFailures, {
      severity: 'high',
      note: 'Net book value must never be negative and accumulated depreciation must never exceed cost.',
      failMessage: 'Assets with invalid net book value',
    }),
  )
  checks.push(
    moneyCheck(
      'FA-TOTALS',
      totals.netBookValue,
      round2(totals.cost - totals.closingAccumulated),
      TOLERANCE,
      'info',
      'Totals identity: NBV total = cost total − closing accumulated total.',
    ),
  )
  checks.push(
    aggregateCheck(
      'FA-MISSING-LIFE',
      assets.filter((asset) => !asset.usefulLifeYears || asset.usefulLifeYears <= 0).map((asset) => `${asset.name} (${asset.id})`),
      {
        severity: 'low',
        note: 'Assets without a useful life cannot be depreciated by the engine; period charge is 0 and the posted rows (if any) are not validated.',
        failMessage: 'Assets without a useful life',
      },
    ),
  )
  checks.push(
    check('FA-METHOD', true, {
      severity: 'info',
      note: 'Method: straight-line, charge = (cost − residual) / (usefulLifeYears × 12) per calendar month, capped at the depreciable base. The app stores no depreciation method, so this is an engine assumption.',
      actual: { method: 'straight-line', periodFrom: period.from, periodTo: period.to },
    }),
  )
  if (disposals.length > 0) {
    checks.push(
      aggregateCheck(
        'FA-DISPOSALS',
        disposals.filter((disposal) => Math.abs(disposal.gainLoss) > TOLERANCE).map(
          (disposal) =>
            `${disposal.name} disposed ${disposal.disposalDate}: proceeds ${disposal.proceeds} vs NBV ${disposal.netBookValue} (${disposal.gainLoss >= 0 ? 'gain' : 'loss'} ${round2(Math.abs(disposal.gainLoss))})`,
        ),
        {
          severity: 'low',
          note: 'Disposal proceeds vs net book value. Differences are gains/losses that should appear in the P&L; this is reported for review, not treated as an error.',
          failMessage: 'Disposals with gain/loss',
        },
      ),
    )
  }

  // Independent cross-check: cumulative depreciation posted to expense/accumulated
  // accounts is not name-mappable in a generic chart, so the engine surfaces the
  // recomputed total as an info line instead of inventing a mapping.
  const depreciationLines = postedLines(dataset, range).filter((line) => line.entryStatus === 'posted')
  if (depreciationLines.length > 0 && assets.length > 0) {
    checks.push(
      infoCheck(
        'FA-SCOPE',
        `Computed straight-line charge ${totals.periodCharge} for ${assets.length} asset(s); no generic GL mapping for depreciation expense exists in the dataset, so no ledger cross-check was invented.`,
        { periodCharge: totals.periodCharge, assets: assets.length },
      ),
    )
  }
  if (assets.length === 0) {
    checks.push(emptyDatasetCheck('FA', 'No fixed assets were loaded for this tenant.'))
  }

  return {
    rows,
    totals,
    checks,
    ...(disposals.length > 0 ? { disposals } : {}),
  } as FixedAssetResult
}

function resolvePeriod(
  dataset: AccountingDataset,
  from: string | null,
  to: string | null,
): { from: string | null; to: string | null } {
  let resolvedTo = to
  let resolvedFrom = from
  if (!resolvedTo) {
    const latestEntry = dataset.entries
      .filter((entry) => entry.status === 'posted')
      .map((entry) => entry.date)
      .sort()
      .at(-1)
    // Default to the whole fiscal year containing the latest posted activity
    // rather than the activity date itself: depreciation is a period charge.
    const containing = latestEntry
      ? [...dataset.fiscalYears]
          .filter(
            (fy) =>
              fy.startDate.slice(0, 10) <= latestEntry.slice(0, 10) &&
              latestEntry.slice(0, 10) <= fy.endDate.slice(0, 10),
          )
          .at(-1)
      : undefined
    resolvedTo = containing ? containing.endDate.slice(0, 10) : latestEntry ?? null
    if (containing && !resolvedFrom) resolvedFrom = containing.startDate.slice(0, 10)
  }
  if (!resolvedFrom && resolvedTo) {
    const containing = dataset.fiscalYears.find(
      (fy) => fy.startDate.slice(0, 10) <= resolvedTo!.slice(0, 10) && resolvedTo!.slice(0, 10) <= fy.endDate.slice(0, 10),
    )
    resolvedFrom =
      containing?.startDate.slice(0, 10) ??
      dataset.fiscalYears
        .filter((fy) => fy.startDate.slice(0, 10) <= resolvedTo!.slice(0, 10))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
        .at(-1)
        ?.startDate.slice(0, 10) ??
      null
  }
  return { from: resolvedFrom, to: resolvedTo }
}
