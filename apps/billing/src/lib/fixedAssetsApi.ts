/**
 * SPA-facing helpers for the depreciation / amortisation system.
 *
 * The accounting *rules* live in the shared framework registry
 * (`@shared/accountingFrameworks`, the same module the server uses), so this
 * file only carries the wire shapes and the calls the UI makes. Nothing here
 * decides how a framework behaves — that is always read from the registry.
 */
import { api } from './api'
import {
  ACCOUNTING_FRAMEWORKS,
  DEPRECIATION_METHODS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_CONVENTIONS,
  ASSET_TYPE_LABELS,
  GOODWILL_TREATMENT_LABELS,
  NEPAL_TAX_CLASSES,
  TAX_RATE_DISCLAIMER,
  DEFAULT_ACCOUNTING_POLICY,
  DEFAULT_ASSET_CATEGORIES,
  frameworkDefinition,
  normaliseAccountingPolicy,
  validateAccountingPolicy,
  deriveGoodwillTreatment,
  rateForLife,
  type AccountingFrameworkKey,
  type AccountingPolicy,
  type AssetType,
  type DepreciationBook,
  type DepreciationConvention,
  type DepreciationFrequency,
  type DepreciationMethod,
  type GoodwillTreatment,
  type TaxDepreciationClass,
} from '@shared/accountingFrameworks'

export {
  ACCOUNTING_FRAMEWORKS,
  DEPRECIATION_METHODS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_CONVENTIONS,
  ASSET_TYPE_LABELS,
  GOODWILL_TREATMENT_LABELS,
  NEPAL_TAX_CLASSES,
  TAX_RATE_DISCLAIMER,
  DEFAULT_ACCOUNTING_POLICY,
  DEFAULT_ASSET_CATEGORIES,
  frameworkDefinition,
  normaliseAccountingPolicy,
  validateAccountingPolicy,
  deriveGoodwillTreatment,
  rateForLife,
}

export type {
  AccountingFrameworkKey,
  AccountingPolicy,
  AssetType,
  DepreciationBook,
  DepreciationConvention,
  DepreciationFrequency,
  DepreciationMethod,
  GoodwillTreatment,
  TaxDepreciationClass,
}

/* ── Company configuration ─────────────────────────────────────── */

export interface CompanyConfigurationResponse {
  configuration?: { accountingPolicy?: unknown } & Record<string, unknown>
  canConfigure?: boolean
  permissions?: Record<string, unknown>
  tenantId?: string | null
}

/** Read the policy out of a company-configuration snapshot, repairing old rows. */
export function policyFromConfiguration(config: unknown): AccountingPolicy {
  const raw = (config as { accountingPolicy?: unknown } | null | undefined)?.accountingPolicy
  return normaliseAccountingPolicy(raw, DEFAULT_ACCOUNTING_POLICY)
}

export async function fetchCompanyConfiguration(
  tenantId: string,
): Promise<CompanyConfigurationResponse> {
  return api<CompanyConfigurationResponse>('/company-configuration', {
    query: { tenant: tenantId, depth: 0 },
    immediate: true,
  })
}

export async function saveAccountingPolicy(
  tenantId: string,
  policy: AccountingPolicy,
  restConfiguration?: Record<string, unknown>,
): Promise<CompanyConfigurationResponse> {
  return api<CompanyConfigurationResponse>('/company-configuration', {
    method: 'PATCH',
    immediate: true,
    body: {
      tenant: tenantId,
      configuration: {
        ...(restConfiguration ?? {}),
        accountingPolicy: policy,
      },
    },
  })
}

/* ── Asset categories ──────────────────────────────────────────── */

export interface AssetCategoryRecord {
  id: number | string
  code: string
  name: string
  assetType: AssetType
  method: DepreciationMethod
  usefulLifeYears: number
  annualRatePercent: number | null
  residualPercent: number
  frequency: DepreciationFrequency
  convention?: DepreciationConvention | null
  taxClass?: string | null
  taxRatePercent?: number | null
  description?: string | null
  assetAccount?: number | { id: number } | null
  accumulatedAccount?: number | { id: number } | null
  expenseAccount?: number | { id: number } | null
  active?: boolean
  isDefault?: boolean
}

export type AssetCategoryInput = Omit<
  AssetCategoryRecord,
  'id' | 'isDefault' | 'active' | 'assetAccount' | 'accumulatedAccount' | 'expenseAccount'
> & {
  active?: boolean
  assetAccount?: number | null
  accumulatedAccount?: number | null
  expenseAccount?: number | null
}

export const EMPTY_CATEGORY: AssetCategoryInput = {
  code: '',
  name: '',
  assetType: 'tangible',
  method: 'straight-line',
  usefulLifeYears: 5,
  annualRatePercent: 20,
  residualPercent: 0,
  frequency: 'annual',
  convention: 'next-month',
  taxClass: null,
  taxRatePercent: null,
  description: '',
}

export async function fetchAssetCategories(tenantId: string): Promise<AssetCategoryRecord[]> {
  const res = await api<{ docs: AssetCategoryRecord[] }>('/asset-categories', {
    query: {
      where: JSON.stringify({ tenant: { equals: tenantId } }),
      limit: 200,
      sort: 'code',
    },
    immediate: true,
  })
  return (res.docs ?? []).map((doc) => ({
    ...doc,
    usefulLifeYears: Number(doc.usefulLifeYears) || 0,
    residualPercent: Number(doc.residualPercent) || 0,
    annualRatePercent:
      doc.annualRatePercent == null ? null : Number(doc.annualRatePercent),
    taxRatePercent: doc.taxRatePercent == null ? null : Number(doc.taxRatePercent),
  }))
}

export async function createAssetCategory(
  tenantId: string,
  data: AssetCategoryInput,
): Promise<AssetCategoryRecord> {
  const res = await api<{ doc: AssetCategoryRecord }>('/asset-categories', {
    method: 'POST',
    immediate: true,
    body: { ...data, tenant: tenantId },
  })
  return res.doc
}

export async function updateAssetCategory(
  id: number | string,
  data: Partial<AssetCategoryInput>,
): Promise<AssetCategoryRecord> {
  const res = await api<{ doc: AssetCategoryRecord }>(`/asset-categories/${id}`, {
    method: 'PATCH',
    immediate: true,
    body: data,
  })
  return res.doc
}

export interface SeedCategoriesResult {
  tenant: number | string
  created: number
  total: number
  docs?: AssetCategoryRecord[]
}

export async function seedDefaultAssetCategories(tenantId: string): Promise<SeedCategoriesResult> {
  return api<SeedCategoriesResult>('/asset-categories/seed-defaults', {
    method: 'POST',
    immediate: true,
    body: { tenant: tenantId },
  })
}

/* ── Depreciation runs ─────────────────────────────────────────── */

export interface DepreciationRunLine {
  asset?: number | { id: number } | null
  code?: string | null
  name?: string | null
  assetType?: AssetType | string | null
  method?: DepreciationMethod | string | null
  ratePercent?: number | null
  periodStart?: string | null
  periodEnd?: string | null
  date?: string | null
  amount: number
  openingAccumulated?: number | null
  closingAccumulated?: number | null
  netBookValue?: number | null
  expenseAccount?: number | { id: number } | null
  accumulatedAccount?: number | { id: number } | null
  warning?: string | null
}

export interface DepreciationRunPreviewPolicy {
  framework?: string
  frameworkVersion?: string
  goodwill?: {
    treatment?: GoodwillTreatment
    lifeYears?: number
    frameworkLabel?: string
    requiresImpairmentTest?: boolean
  }
}

export interface DepreciationRunPreview {
  runId: number | string
  runNumber: string
  book: DepreciationBook
  frequency: DepreciationFrequency
  periodStart: string
  periodEnd: string
  status: string
  assetCount: number
  lineCount: number
  totalAmount: number
  openingAccumulated: number
  closingAccumulated: number
  lines: DepreciationRunLine[]
  warnings: string[]
  policy?: DepreciationRunPreviewPolicy
}

export interface DepreciationRunRecord {
  id: number | string
  runNumber: string
  book: DepreciationBook
  frequency: DepreciationFrequency
  status: 'draft' | 'approved' | 'posted' | 'void' | string
  periodStart?: string | null
  periodEnd?: string | null
  asOfDate?: string | null
  assetCount?: number
  lineCount?: number
  totalAmount?: number
  warnings?: { message?: string }[] | null
  preparedBy?: string | null
  preparedAt?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  postedBy?: string | null
  postedAt?: string | null
  voidedBy?: string | null
  voidedAt?: string | null
  voidReason?: string | null
}

export interface DepreciationRunRequest {
  asOf: string
  book: DepreciationBook
  frequency: DepreciationFrequency
}

export async function previewDepreciationRun(
  tenantId: string,
  input: DepreciationRunRequest,
): Promise<DepreciationRunPreview> {
  return api<DepreciationRunPreview>('/depreciation-runs/preview', {
    method: 'POST',
    immediate: true,
    body: { tenant: tenantId, ...input },
  })
}

export interface ApproveRunResult {
  id: number | string
  status: string
}

export async function approveDepreciationRun(id: number | string): Promise<ApproveRunResult> {
  return api<ApproveRunResult>(`/depreciation-runs/${id}/approve`, {
    method: 'POST',
    immediate: true,
    body: {},
  })
}

export interface PostRunResult {
  id: number | string
  status: string
  journalEntries?: (number | string)[]
}

export async function postDepreciationRun(id: number | string): Promise<PostRunResult> {
  return api<PostRunResult>(`/depreciation-runs/${id}/post`, {
    method: 'POST',
    immediate: true,
    body: {},
  })
}

export interface VoidRunResult {
  id: number | string
  status: 'void'
  reversalEntries?: (number | string)[]
}

export async function voidDepreciationRun(
  id: number | string,
  reason: string,
): Promise<VoidRunResult> {
  return api<VoidRunResult>(`/depreciation-runs/${id}/void`, {
    method: 'POST',
    immediate: true,
    body: { reason },
  })
}

export async function fetchDepreciationRunHistory(
  tenantId: string,
): Promise<DepreciationRunRecord[]> {
  const res = await api<{ docs: DepreciationRunRecord[] }>('/depreciation-runs', {
    query: {
      where: JSON.stringify({ tenant: { equals: tenantId } }),
      sort: '-createdAt',
      limit: 50,
    },
    immediate: true,
  })
  return res.docs ?? []
}

/* ── Derived helpers shared by the UI ──────────────────────────── */

export interface DerivedGoodwillPolicy {
  framework: AccountingFrameworkKey
  frameworkLabel: string
  frameworkShortLabel: string
  treatment: GoodwillTreatment
  lifeYears: number
  /** The treatment the framework imposes when no override applies. */
  frameworkTreatment: GoodwillTreatment
  frameworkDefaultLifeYears: number
  maxLifeYears: number | null
  allowOverride: boolean
  requiresImpairmentTest: boolean
  supportsGoodwill: boolean
  frameworkNotes: string
}

/**
 * Recompute the effective goodwill policy the way the server does so the UI can
 * show, live, what a policy change will mean — never a hardcoded rule.
 */
export function deriveGoodwillPolicy(policy: AccountingPolicy): DerivedGoodwillPolicy {
  const def = frameworkDefinition(policy.framework)
  const derived = deriveGoodwillTreatment(
    policy.framework,
    policy.goodwillTreatmentOverride,
    policy.goodwillTreatment,
  )
  return {
    framework: policy.framework,
    frameworkLabel: def.label,
    frameworkShortLabel: def.shortLabel,
    treatment: derived.treatment,
    lifeYears: derived.treatment === 'amortise' ? derived.lifeYears : 0,
    frameworkTreatment: def.goodwillTreatment,
    frameworkDefaultLifeYears: def.goodwillDefaultLifeYears,
    maxLifeYears: def.goodwillMaxLifeYears,
    allowOverride: def.allowGoodwillOverride,
    requiresImpairmentTest: def.requiresImpairmentTest,
    supportsGoodwill: def.supportsGoodwill,
    frameworkNotes: def.notes,
  }
}

export function assetTypeLabel(assetType: string | null | undefined): string {
  const key = String(assetType || 'tangible') as AssetType
  return ASSET_TYPE_LABELS[key] ?? ASSET_TYPE_LABELS.tangible
}

export function methodLabel(method: string | null | undefined): string {
  return DEPRECIATION_METHODS.find((m) => m.value === method)?.label ?? String(method ?? '—')
}

export function frequencyLabel(frequency: string | null | undefined): string {
  return DEPRECIATION_FREQUENCIES.find((f) => f.value === frequency)?.label ?? String(frequency ?? '—')
}

export function conventionLabel(convention: string | null | undefined): string {
  return DEPRECIATION_CONVENTIONS.find((c) => c.value === convention)?.label ?? String(convention ?? '—')
}

/** Policy fields that map to a GL account override, in display order. */
export const POLICY_ACCOUNT_FIELDS: {
  field: keyof AccountingPolicy
  labelKey: string
  fallback: string
  types?: string[]
}[] = [
  { field: 'assetAccount', labelKey: 'fa.accountAsset', fallback: 'Asset cost account', types: ['asset'] },
  { field: 'accumulatedDepreciationAccount', labelKey: 'fa.accountAccumulated', fallback: 'Accumulated depreciation account', types: ['asset'] },
  { field: 'depreciationExpenseAccount', labelKey: 'fa.accountExpense', fallback: 'Depreciation expense account', types: ['expense'] },
  { field: 'goodwillCostAccount', labelKey: 'fa.accountGoodwill', fallback: 'Goodwill cost account', types: ['asset'] },
  { field: 'accumulatedAmortisationAccount', labelKey: 'fa.accountAccumulatedAmortisation', fallback: 'Accumulated amortisation account', types: ['asset'] },
  { field: 'amortisationExpenseAccount', labelKey: 'fa.accountAmortisationExpense', fallback: 'Amortisation expense account', types: ['expense'] },
  { field: 'impairmentLossAccount', labelKey: 'fa.accountImpairment', fallback: 'Impairment loss account', types: ['expense'] },
  { field: 'revaluationSurplusAccount', labelKey: 'fa.accountRevaluation', fallback: 'Revaluation surplus account' },
  { field: 'disposalGainLossAccount', labelKey: 'fa.accountDisposalGainLoss', fallback: 'Disposal gain/loss account', types: ['income', 'expense'] },
]
