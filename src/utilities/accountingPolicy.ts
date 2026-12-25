import type { Payload } from 'payload'

import {
  DEFAULT_ACCOUNTING_POLICY,
  deriveGoodwillTreatment,
  frameworkDefinition,
  normaliseAccountingPolicy,
  type AccountingPolicy,
  type AccountingFrameworkKey,
} from '@/lib/accountingFrameworks'
import { getBillingSettings } from '@/utilities/billingSettings'

function asId(value: unknown): number | null {
  if (value == null || value === '') return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id == null ? null : asId(id)
  }
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Resolve the company-scoped accounting policy for a tenant.
 *
 * The policy lives in `tenants.configuration.accountingPolicy`. A company that
 * has never saved one resolves to the NFRS-for-SMEs defaults, preserving the
 * historical straight-line behaviour. Branches inherit their parent company's
 * policy when the branch itself has no stored policy.
 */
export async function getAccountingPolicy(
  payload: Payload,
  tenantId: string | number | null | undefined,
): Promise<AccountingPolicy> {
  if (tenantId == null) return normaliseAccountingPolicy(DEFAULT_ACCOUNTING_POLICY)
  const id = Number(tenantId)
  if (!Number.isFinite(id)) return normaliseAccountingPolicy(DEFAULT_ACCOUNTING_POLICY)
  try {
    const tenant = await payload.findByID({
      collection: 'tenants',
      id: id as any,
      depth: 0,
      overrideAccess: true,
    })
    const raw = (tenant as any)?.configuration?.accountingPolicy
    if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) {
      return normaliseAccountingPolicy(raw)
    }
    const parent = asId((tenant as any)?.parent)
    if (parent && parent !== id) {
      const parentTenant = await payload.findByID({
        collection: 'tenants',
        id: parent as any,
        depth: 0,
        overrideAccess: true,
      })
      const parentRaw = (parentTenant as any)?.configuration?.accountingPolicy
      if (parentRaw && typeof parentRaw === 'object' && Object.keys(parentRaw).length > 0) {
        return normaliseAccountingPolicy(parentRaw)
      }
    }
  } catch {
    // Unknown tenant or a pre-migration schema — use defaults.
  }
  return normaliseAccountingPolicy(DEFAULT_ACCOUNTING_POLICY)
}

/** Framework-derived effective goodwill policy, including any audited override. */
export function effectiveGoodwillPolicy(policy: AccountingPolicy): {
  treatment: 'amortise' | 'impairment-only'
  lifeYears: number
  frameworkLabel: string
  requiresImpairmentTest: boolean
} {
  const def = frameworkDefinition(policy.framework)
  const derived = deriveGoodwillTreatment(
    policy.framework,
    policy.goodwillTreatmentOverride,
    policy.goodwillTreatment,
  )
  return {
    treatment: derived.treatment,
    lifeYears:
      derived.treatment === 'amortise'
        ? policy.goodwillUsefulLifeYears || derived.lifeYears
        : 0,
    frameworkLabel: def.label,
    requiresImpairmentTest: def.requiresImpairmentTest,
  }
}

export interface AssetAccountSet {
  assetAccount: number | null
  accumulatedAccount: number | null
  expenseAccount: number | null
  goodwillCostAccount: number | null
  accumulatedAmortisationAccount: number | null
  amortisationExpenseAccount: number | null
  impairmentLossAccount: number | null
  disposalGainLossAccount: number | null
  revaluationSurplusAccount: number | null
}

/**
 * Account resolution order:
 *   1. the asset's own override,
 *   2. its category,
 *   3. the company accounting policy,
 *   4. the legacy global BillingSettings mapping.
 *
 * This keeps existing deployments working while allowing each company — and
 * then each category or asset — to choose its own GL mapping.
 */
export async function resolveAssetAccounts(
  payload: Payload,
  opts: {
    tenantId: string | number | null | undefined
    policy?: AccountingPolicy | null
    asset?: Record<string, any> | null
    category?: Record<string, any> | null
  },
): Promise<AssetAccountSet> {
  const policy = opts.policy ?? (await getAccountingPolicy(payload, opts.tenantId))
  const asset = opts.asset ?? {}
  const category = opts.category ?? {}
  const settings: any = await getBillingSettings(payload).catch(() => null)

  const pick = (...values: unknown[]): number | null => {
    for (const value of values) {
      const id = asId(value)
      if (id != null) return id
    }
    return null
  }

  const isGoodwill = asset.assetType === 'goodwill' || category.assetType === 'goodwill'
  const isIntangible = asset.assetType === 'intangible' || category.assetType === 'intangible'

  return {
    assetAccount: pick(
      asset.assetAccount,
      category.assetAccount,
      isGoodwill ? policy.goodwillCostAccount : policy.assetAccount,
      isGoodwill ? settings?.goodwillCostAccount : settings?.fixedAssetCostAccount,
    ),
    accumulatedAccount: pick(
      asset.accumulatedDepreciationAccount,
      category.accumulatedAccount,
      isGoodwill
        ? policy.accumulatedAmortisationAccount
        : policy.accumulatedDepreciationAccount,
      isGoodwill
        ? settings?.accumulatedAmortisationAccount
        : settings?.accumulatedDepreciationAccount,
    ),
    expenseAccount: pick(
      asset.depreciationExpenseAccount,
      category.expenseAccount,
      isGoodwill || isIntangible
        ? policy.amortisationExpenseAccount
        : policy.depreciationExpenseAccount,
      isGoodwill || isIntangible
        ? settings?.amortisationExpenseAccount
        : settings?.depreciationAccount,
    ),
    goodwillCostAccount: pick(policy.goodwillCostAccount, settings?.goodwillCostAccount),
    accumulatedAmortisationAccount: pick(
      policy.accumulatedAmortisationAccount,
      settings?.accumulatedAmortisationAccount,
    ),
    amortisationExpenseAccount: pick(
      policy.amortisationExpenseAccount,
      settings?.amortisationExpenseAccount,
    ),
    impairmentLossAccount: pick(
      policy.impairmentLossAccount,
      settings?.impairmentLossAccount,
    ),
    disposalGainLossAccount: pick(
      policy.disposalGainLossAccount,
      settings?.disposalGainLossAccount,
    ),
    revaluationSurplusAccount: pick(
      policy.revaluationSurplusAccount,
      settings?.revaluationSurplusAccount,
    ),
  }
}

/** Framework definitions exposed to hooks/endpoints without a Payload read. */
export function frameworkFor(key: string | null | undefined) {
  return frameworkDefinition(key as AccountingFrameworkKey)
}
