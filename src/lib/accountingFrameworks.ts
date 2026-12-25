/**
 * Accounting framework registry + company-scoped fixed-asset accounting policy.
 *
 * Pure TypeScript (no Payload, React or Node imports) so the CMS config, server
 * hooks, billing SPA and unit tests all use one definition.
 *
 * Design rules
 * ------------
 * - A company's framework is **configuration**, never a UI constant. The same
 *   asset can therefore be reported under a different framework after the
 *   company changes its policy, with a new policy version.
 * - Financial reporting depreciation and Nepal income-tax depreciation are
 *   separate books. Tax rules live in `taxDepreciation` and never post to the
 *   general ledger.
 * - Goodwill is treated from the framework: Full NFRS follows IFRS 3/IAS 36
 *   (no amortisation, impairment only); NFRS for SMEs Section 19 amortises
 *   over useful life with a 10-year statutory fallback when the life cannot be
 *   estimated reliably. An explicit, audited override is available for cases
 *   the framework permits it.
 * - Rates in `NEPAL_TAX_CLASSES` are **defaults** modelled on the Income Tax
 *   Act 2058 Schedule 2 block rates. They are configurable per company because
 *   Finance Acts amend them; the UI must show the "verify with your tax
 *   adviser" note. The engine never invents a tax rate.
 */

export type AccountingFrameworkKey =
  | 'full-nfrs-2024'
  | 'nfrs-smes'
  | 'nas-npo'
  | 'other-gaap'

export type AssetType = 'tangible' | 'intangible' | 'goodwill'

export type GoodwillTreatment = 'amortise' | 'impairment-only'

export type DepreciationMethod =
  | 'straight-line'
  | 'declining-balance'
  | 'double-declining-balance'
  | 'units-of-production'
  | 'none'

export type DepreciationFrequency = 'monthly' | 'quarterly' | 'annual'

export type DepreciationConvention = 'next-month' | 'full-month' | 'pro-rata-days'

export type DepreciationBook = 'financial' | 'tax'

export interface FrameworkDefinition {
  key: AccountingFrameworkKey
  label: string
  shortLabel: string
  description: string
  /** How goodwill must be treated under this framework. */
  goodwillTreatment: GoodwillTreatment
  /** Default amortisation life when the framework amortises goodwill. */
  goodwillDefaultLifeYears: number
  /** Maximum amortisation life the framework permits (null = no cap). */
  goodwillMaxLifeYears: number | null
  /** Amortisation life is a statutory fallback, not a measured useful life. */
  goodwillFallbackLife: boolean
  /** Framework requires an annual impairment test irrespective of amortisation. */
  requiresImpairmentTest: boolean
  /** Framework permits an explicit override of the derived goodwill treatment. */
  allowGoodwillOverride: boolean
  /** Whether intangibles/goodwill are expected at all (NAS for NPOs often not). */
  supportsGoodwill: boolean
  notes: string
}

export const ACCOUNTING_FRAMEWORKS: FrameworkDefinition[] = [
  {
    key: 'full-nfrs-2024',
    label: 'Full NFRS (2024, IFRS-converged)',
    shortLabel: 'Full NFRS 2024',
    description:
      'Full Nepal Financial Reporting Standards as issued by the ASB Nepal, converged with IFRS.',
    goodwillTreatment: 'impairment-only',
    goodwillDefaultLifeYears: 0,
    goodwillMaxLifeYears: null,
    goodwillFallbackLife: false,
    requiresImpairmentTest: true,
    allowGoodwillOverride: false,
    supportsGoodwill: true,
    notes:
      'Goodwill is not amortised (IFRS 3). It is tested for impairment annually and whenever an indicator exists (IAS 36); impairment losses are not reversed.',
  },
  {
    key: 'nfrs-smes',
    label: 'NFRS for SMEs',
    shortLabel: 'NFRS for SMEs',
    description:
      'Nepal Financial Reporting Standard for Small and Medium-sized Entities, based on the IFRS for SMEs.',
    goodwillTreatment: 'amortise',
    goodwillDefaultLifeYears: 10,
    goodwillMaxLifeYears: 10,
    goodwillFallbackLife: true,
    requiresImpairmentTest: true,
    allowGoodwillOverride: true,
    supportsGoodwill: true,
    notes:
      'Goodwill arising on a business combination is amortised over its useful life. Where the useful life cannot be estimated reliably, Section 19 presumes a maximum of 10 years. An impairment test is still required when indicators exist.',
  },
  {
    key: 'nas-npo',
    label: 'Nepal Accounting Standards for NPOs',
    shortLabel: 'NAS for NPOs',
    description:
      'Nepal Accounting Standards as applied to not-for-profit organisations (NAS 3 / NPO guidance).',
    goodwillTreatment: 'impairment-only',
    goodwillDefaultLifeYears: 0,
    goodwillMaxLifeYears: null,
    goodwillFallbackLife: false,
    requiresImpairmentTest: true,
    allowGoodwillOverride: true,
    supportsGoodwill: false,
    notes:
      'NPOs rarely recognise goodwill. Where a combination is in substance a purchase, apply the framework policy configured for the company and disclose it. Fixed assets and intangibles follow NAS. Depreciation policy remains the company’s own accounting policy choice.',
  },
  {
    key: 'other-gaap',
    label: 'Other GAAP (configurable)',
    shortLabel: 'Other GAAP',
    description:
      'A framework other than the three Nepalese frameworks above. Every policy is company-configured.',
    goodwillTreatment: 'amortise',
    goodwillDefaultLifeYears: 10,
    goodwillMaxLifeYears: null,
    goodwillFallbackLife: false,
    requiresImpairmentTest: false,
    allowGoodwillOverride: true,
    supportsGoodwill: true,
    notes:
      'Choose this only when the company reports under another GAAP. Document the framework name, version and the basis for the goodwill treatment in the policy notes.',
  },
]

export const FRAMEWORK_KEYS = ACCOUNTING_FRAMEWORKS.map((f) => f.key)

export function frameworkDefinition(key: string | null | undefined): FrameworkDefinition {
  return ACCOUNTING_FRAMEWORKS.find((f) => f.key === key) ?? ACCOUNTING_FRAMEWORKS[1]!
}

export function isAccountingFramework(value: unknown): value is AccountingFrameworkKey {
  return typeof value === 'string' && (FRAMEWORK_KEYS as readonly string[]).includes(value)
}

export const DEPRECIATION_METHODS: { value: DepreciationMethod; label: string; short: string }[] = [
  { value: 'straight-line', label: 'Straight-line (SLM)', short: 'SLM' },
  { value: 'declining-balance', label: 'Declining balance (WDV)', short: 'WDV' },
  { value: 'double-declining-balance', label: 'Double declining balance', short: 'DDB' },
  { value: 'units-of-production', label: 'Units of production', short: 'UoP' },
  { value: 'none', label: 'No depreciation / amortisation', short: 'None' },
]

export const DEPRECIATION_FREQUENCIES: { value: DepreciationFrequency; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'annual', label: 'Annual' },
]

export const DEPRECIATION_CONVENTIONS: {
  value: DepreciationConvention
  label: string
  description: string
}[] = [
  {
    value: 'next-month',
    label: 'Next month (half-month avoided)',
    description:
      'Depreciation starts on the first day of the month following the available-for-use date. This is the conservative default and matches the historical behaviour of this register.',
  },
  {
    value: 'full-month',
    label: 'Full month of acquisition',
    description:
      'A full month is charged in the month the asset becomes available for use.',
  },
  {
    value: 'pro-rata-days',
    label: 'Pro-rata by days',
    description:
      'The first and disposal months are charged by calendar days actually in service.',
  },
]

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  tangible: 'Fixed asset (tangible)',
  intangible: 'Intangible asset',
  goodwill: 'Goodwill',
}

export const GOODWILL_TREATMENT_LABELS: Record<GoodwillTreatment, string> = {
  amortise: 'Amortise over useful life',
  'impairment-only': 'No amortisation — impairment only',
}

/* ── Tax rules (Nepal Income Tax Act 2058, Schedule 2 defaults) ──── */

export interface TaxDepreciationClass {
  code: string
  name: string
  ratePercent: number
  /** WDV block or straight-line basis. Schedule 2 uses WDV blocks. */
  basis: 'declining-balance' | 'straight-line'
  notes?: string
}

export const NEPAL_TAX_CLASSES: TaxDepreciationClass[] = [
  {
    code: 'A',
    name: 'Block A — buildings, structures and similar works of a permanent nature',
    ratePercent: 5,
    basis: 'declining-balance',
  },
  {
    code: 'B',
    name: 'Block B — office equipment, furniture and fixtures',
    ratePercent: 25,
    basis: 'declining-balance',
  },
  {
    code: 'C',
    name: 'Block C — machinery and equipment',
    ratePercent: 25,
    basis: 'declining-balance',
  },
  {
    code: 'D',
    name: 'Block D — vehicles',
    ratePercent: 20,
    basis: 'declining-balance',
  },
  {
    code: 'E',
    name: 'Block E — computers and data-processing equipment',
    ratePercent: 50,
    basis: 'declining-balance',
  },
]

export const TAX_RATE_DISCLAIMER =
  'These are default Schedule 2 block rates, not tax advice. Finance Acts amend the Act; verify the applicable rates with the company’s tax adviser before relying on the tax book.'

export interface TaxDepreciationPolicy {
  enabled: boolean
  method: 'declining-balance' | 'straight-line'
  classes: TaxDepreciationClass[]
}

export interface AccountingPolicy {
  framework: AccountingFrameworkKey
  /** Framework edition/year. Stored so reports can state the basis used. */
  frameworkVersion: string
  /** Free-text framework name for `other-gaap`. */
  frameworkName?: string | null
  defaultMethod: DepreciationMethod
  defaultFrequency: DepreciationFrequency
  defaultConvention: DepreciationConvention
  defaultUsefulLifeYears: number
  defaultResidualPercent: number
  /** Derived from the framework; persisted so a posted schedule is reproducible. */
  goodwillTreatment: GoodwillTreatment
  goodwillUsefulLifeYears: number
  goodwillTreatmentOverride: boolean
  goodwillOverrideReason?: string | null
  taxDepreciation: TaxDepreciationPolicy
  /** Company-scoped GL mappings. Unset values fall back to the legacy global settings. */
  assetAccount?: number | null
  accumulatedDepreciationAccount?: number | null
  depreciationExpenseAccount?: number | null
  goodwillCostAccount?: number | null
  accumulatedAmortisationAccount?: number | null
  amortisationExpenseAccount?: number | null
  impairmentLossAccount?: number | null
  revaluationSurplusAccount?: number | null
  disposalGainLossAccount?: number | null
}

export const DEFAULT_ACCOUNTING_POLICY: AccountingPolicy = {
  framework: 'nfrs-smes',
  frameworkVersion: '2024',
  frameworkName: null,
  defaultMethod: 'straight-line',
  defaultFrequency: 'annual',
  defaultConvention: 'next-month',
  defaultUsefulLifeYears: 5,
  defaultResidualPercent: 0,
  goodwillTreatment: 'amortise',
  goodwillUsefulLifeYears: 10,
  goodwillTreatmentOverride: false,
  goodwillOverrideReason: null,
  taxDepreciation: {
    enabled: true,
    method: 'declining-balance',
    classes: NEPAL_TAX_CLASSES.map((c) => ({ ...c })),
  },
  assetAccount: null,
  accumulatedDepreciationAccount: null,
  depreciationExpenseAccount: null,
  goodwillCostAccount: null,
  accumulatedAmortisationAccount: null,
  amortisationExpenseAccount: null,
  impairmentLossAccount: null,
  revaluationSurplusAccount: null,
  disposalGainLossAccount: null,
}

/** Effective goodwill treatment after applying the framework and override rules. */
export function deriveGoodwillTreatment(
  framework: AccountingFrameworkKey,
  override: boolean | null | undefined,
  requested: GoodwillTreatment | null | undefined,
): { treatment: GoodwillTreatment; lifeYears: number } {
  const def = frameworkDefinition(framework)
  if (override && def.allowGoodwillOverride && requested) {
    const life =
      requested === 'amortise'
        ? def.goodwillMaxLifeYears ?? Math.max(1, def.goodwillDefaultLifeYears || 10)
        : 0
    return { treatment: requested, lifeYears: life }
  }
  return {
    treatment: def.goodwillTreatment,
    lifeYears:
      def.goodwillTreatment === 'amortise'
        ? def.goodwillDefaultLifeYears || def.goodwillMaxLifeYears || 10
        : 0,
  }
}

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

const METHOD_VALUES = DEPRECIATION_METHODS.map((m) => m.value) as readonly DepreciationMethod[]
const FREQUENCY_VALUES = DEPRECIATION_FREQUENCIES.map((f) => f.value) as readonly DepreciationFrequency[]
const CONVENTION_VALUES = DEPRECIATION_CONVENTIONS.map((c) => c.value) as readonly DepreciationConvention[]

/**
 * Deep-merge a stored/partial policy onto a fallback. Unknown values are
 * repaired rather than trusted, so a stale client can never write a method or
 * framework the engine does not implement.
 */
export function normaliseAccountingPolicy(
  raw: unknown,
  fallback: AccountingPolicy = DEFAULT_ACCOUNTING_POLICY,
): AccountingPolicy {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const framework = isAccountingFramework(src.framework) ? src.framework : fallback.framework
  const def = frameworkDefinition(framework)
  const override = src.goodwillTreatmentOverride === true
  const requested = pick<GoodwillTreatment>(
    src.goodwillTreatment,
    ['amortise', 'impairment-only'],
    fallback.goodwillTreatment,
  )
  const derived = deriveGoodwillTreatment(framework, override, requested)
  const taxRaw = (src.taxDepreciation && typeof src.taxDepreciation === 'object'
    ? src.taxDepreciation
    : {}) as Record<string, unknown>
  const classesRaw = Array.isArray(taxRaw.classes) ? taxRaw.classes : null
  const classes: TaxDepreciationClass[] = classesRaw
    ? classesRaw
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
        .map((c, index) => ({
          code: String(c.code ?? `X${index + 1}`).slice(0, 16),
          name: String(c.name ?? `Tax class ${index + 1}`).slice(0, 200),
          ratePercent: Math.min(100, positiveNumber(c.ratePercent, 0)),
          basis: pick<'declining-balance' | 'straight-line'>(
            c.basis,
            ['declining-balance', 'straight-line'],
            'declining-balance',
          ),
          ...(c.notes ? { notes: String(c.notes).slice(0, 500) } : {}),
        }))
    : fallback.taxDepreciation.classes.map((c) => ({ ...c }))

  return {
    framework,
    frameworkVersion: String(src.frameworkVersion ?? fallback.frameworkVersion ?? '2024').slice(0, 32),
    frameworkName: src.frameworkName ? String(src.frameworkName).slice(0, 120) : null,
    defaultMethod: pick<DepreciationMethod>(src.defaultMethod, METHOD_VALUES, fallback.defaultMethod),
    defaultFrequency: pick<DepreciationFrequency>(
      src.defaultFrequency,
      FREQUENCY_VALUES,
      fallback.defaultFrequency,
    ),
    defaultConvention: pick<DepreciationConvention>(
      src.defaultConvention,
      CONVENTION_VALUES,
      fallback.defaultConvention,
    ),
    defaultUsefulLifeYears: Math.min(100, positiveNumber(src.defaultUsefulLifeYears, fallback.defaultUsefulLifeYears)),
    defaultResidualPercent: Math.min(100, positiveNumber(src.defaultResidualPercent, fallback.defaultResidualPercent)),
    goodwillTreatment: derived.treatment,
    goodwillUsefulLifeYears:
      derived.treatment === 'amortise'
        ? Math.min(
            def.goodwillMaxLifeYears ?? 100,
            positiveNumber(src.goodwillUsefulLifeYears, derived.lifeYears) || derived.lifeYears,
          )
        : 0,
    goodwillTreatmentOverride: override,
    goodwillOverrideReason: src.goodwillOverrideReason
      ? String(src.goodwillOverrideReason).slice(0, 500)
      : null,
    taxDepreciation: {
      // A partial policy patch (e.g. only the framework) must not silently
      // switch the tax book off; preserve the previous value unless the
      // caller explicitly sent a boolean.
      enabled:
        typeof taxRaw.enabled === 'boolean' ? taxRaw.enabled : fallback.taxDepreciation.enabled,
      method: pick<'declining-balance' | 'straight-line'>(
        taxRaw.method,
        ['declining-balance', 'straight-line'],
        fallback.taxDepreciation.method,
      ),
      classes,
    },
    assetAccount: nullableId(src.assetAccount),
    accumulatedDepreciationAccount: nullableId(src.accumulatedDepreciationAccount),
    depreciationExpenseAccount: nullableId(src.depreciationExpenseAccount),
    goodwillCostAccount: nullableId(src.goodwillCostAccount),
    accumulatedAmortisationAccount: nullableId(src.accumulatedAmortisationAccount),
    amortisationExpenseAccount: nullableId(src.amortisationExpenseAccount),
    impairmentLossAccount: nullableId(src.impairmentLossAccount),
    revaluationSurplusAccount: nullableId(src.revaluationSurplusAccount),
    disposalGainLossAccount: nullableId(src.disposalGainLossAccount),
  }
}

function nullableId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Framework-level guard: a company may not silently amortise goodwill under
 * Full NFRS, nor exceed the SMEs statutory fallback, unless the framework
 * permits an explicit override.
 */
export function validateAccountingPolicy(policy: AccountingPolicy): string[] {
  const errors: string[] = []
  if (!ACCOUNTING_FRAMEWORKS.some((framework) => framework.key === policy.framework)) {
    errors.push(
      `Unknown accounting framework "${String(policy.framework)}". Choose one of: ${ACCOUNTING_FRAMEWORKS.map((f) => f.key).join(', ')}.`,
    )
  }
  const def = frameworkDefinition(policy.framework)
  if (policy.goodwillTreatment === 'amortise' && policy.framework === 'full-nfrs-2024') {
    errors.push('Full NFRS does not permit goodwill amortisation (IFRS 3). Use impairment-only.')
  }
  if (policy.framework === 'other-gaap' && !policy.frameworkName?.trim()) {
    errors.push('Name the other GAAP framework so reports can state the basis used.')
  }
  if (policy.goodwillTreatmentOverride && !def.allowGoodwillOverride) {
    errors.push(`${def.label} does not permit a goodwill treatment override.`)
  }
  if (policy.goodwillTreatmentOverride && !policy.goodwillOverrideReason?.trim()) {
    errors.push('Record the reason for overriding the framework goodwill treatment.')
  }
  if (policy.goodwillTreatment === 'amortise') {
    if (policy.goodwillUsefulLifeYears <= 0) {
      errors.push('Amortising goodwill requires a useful life greater than zero.')
    }
    if (def.goodwillMaxLifeYears != null && policy.goodwillUsefulLifeYears > def.goodwillMaxLifeYears) {
      errors.push(
        `${def.label} presumes a maximum goodwill life of ${def.goodwillMaxLifeYears} years unless a reliable estimate supports a longer life (override required).`,
      )
    }
  }
  if (policy.taxDepreciation.enabled && policy.taxDepreciation.classes.length === 0) {
    errors.push('Tax depreciation is enabled but no tax classes are configured.')
  }
  for (const c of policy.taxDepreciation.classes) {
    if (!c.code.trim()) errors.push('Every tax class needs a code.')
    if (c.ratePercent < 0 || c.ratePercent > 100) {
      errors.push(`Tax class ${c.code || '(unnamed)'} has an invalid rate.`)
    }
  }
  return errors
}

/* ── Default categories ─────────────────────────────────────────── */

export interface DefaultAssetCategory {
  code: string
  name: string
  assetType: AssetType
  method: DepreciationMethod
  usefulLifeYears: number
  annualRatePercent: number | null
  residualPercent: number
  frequency: DepreciationFrequency
  taxClass: string | null
  taxRatePercent: number | null
  description: string
}

export const DEFAULT_ASSET_CATEGORIES: DefaultAssetCategory[] = [
  {
    code: 'land',
    name: 'Land',
    assetType: 'tangible',
    method: 'none',
    usefulLifeYears: 0,
    annualRatePercent: null,
    residualPercent: 100,
    frequency: 'annual',
    taxClass: null,
    taxRatePercent: null,
    description: 'Land is not depreciated. Cost is carried at cost less impairment.',
  },
  {
    code: 'building',
    name: 'Buildings',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 20,
    annualRatePercent: 5,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'A',
    taxRatePercent: 5,
    description: 'Buildings, structures and similar works of a permanent nature.',
  },
  {
    code: 'plant-machinery',
    name: 'Plant & machinery',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 10,
    annualRatePercent: 10,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'C',
    taxRatePercent: 25,
    description: 'Machinery and equipment used in operations.',
  },
  {
    code: 'office-equipment',
    name: 'Office equipment',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 5,
    annualRatePercent: 20,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'B',
    taxRatePercent: 25,
    description: 'Office equipment, furniture and fixtures.',
  },
  {
    code: 'furniture',
    name: 'Furniture & fixtures',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 5,
    annualRatePercent: 20,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'B',
    taxRatePercent: 25,
    description: 'Furniture and fixtures.',
  },
  {
    code: 'computer',
    name: 'Computers & IT equipment',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 3,
    annualRatePercent: 33.33,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'E',
    taxRatePercent: 50,
    description: 'Computers, servers and data-processing equipment.',
  },
  {
    code: 'vehicle',
    name: 'Vehicles',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 5,
    annualRatePercent: 20,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'D',
    taxRatePercent: 20,
    description: 'Motor vehicles and similar assets.',
  },
  {
    code: 'electrical',
    name: 'Electrical & other equipment',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 10,
    annualRatePercent: 10,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'C',
    taxRatePercent: 25,
    description: 'Electrical installations and other operational equipment.',
  },
  {
    code: 'other',
    name: 'Other fixed assets',
    assetType: 'tangible',
    method: 'straight-line',
    usefulLifeYears: 5,
    annualRatePercent: 20,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: 'B',
    taxRatePercent: 25,
    description: 'Tangible assets not covered by another category.',
  },
  {
    code: 'software',
    name: 'Software',
    assetType: 'intangible',
    method: 'straight-line',
    usefulLifeYears: 3,
    annualRatePercent: 33.33,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: null,
    taxRatePercent: null,
    description: 'Purchased or internally developed software with a finite useful life.',
  },
  {
    code: 'licence',
    name: 'Licences & permits',
    assetType: 'intangible',
    method: 'straight-line',
    usefulLifeYears: 5,
    annualRatePercent: 20,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: null,
    taxRatePercent: null,
    description: 'Finite-life licences and permits.',
  },
  {
    code: 'patent',
    name: 'Patents & trademarks',
    assetType: 'intangible',
    method: 'straight-line',
    usefulLifeYears: 10,
    annualRatePercent: 10,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: null,
    taxRatePercent: null,
    description: 'Registered patents, trademarks and similar rights with finite lives.',
  },
  {
    code: 'goodwill',
    name: 'Goodwill',
    assetType: 'goodwill',
    method: 'straight-line',
    usefulLifeYears: 10,
    annualRatePercent: 10,
    residualPercent: 0,
    frequency: 'annual',
    taxClass: null,
    taxRatePercent: null,
    description:
      'Goodwill on a business combination. The framework policy decides whether it is amortised or impairment-only; this category only supplies the default life.',
  },
]

/** Legacy select values used by the pre-policy register. */
export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  land: 'land',
  building: 'building',
  vehicle: 'vehicle',
  equipment: 'plant-machinery',
  furniture: 'furniture',
  computer: 'computer',
  other: 'other',
}

export function legacyCategoryCode(value: string | null | undefined): string {
  if (!value) return 'other'
  return LEGACY_CATEGORY_MAP[value] ?? value
}

export function rateForLife(lifeYears: number): number {
  const life = Number(lifeYears)
  if (!Number.isFinite(life) || life <= 0) return 0
  return Math.round((100 / life) * 10000) / 10000
}
