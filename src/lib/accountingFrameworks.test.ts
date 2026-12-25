import {
  ACCOUNTING_FRAMEWORKS,
  DEFAULT_ACCOUNTING_POLICY,
  DEFAULT_ASSET_CATEGORIES,
  deriveGoodwillTreatment,
  legacyCategoryCode,
  normaliseAccountingPolicy,
  rateForLife,
  validateAccountingPolicy,
} from './accountingFrameworks'

describe('accounting frameworks registry', () => {
  it('offers all four supported frameworks with versions and labels', () => {
    const keys = ACCOUNTING_FRAMEWORKS.map((framework) => framework.key)
    expect(keys).toEqual(['full-nfrs-2024', 'nfrs-smes', 'nas-npo', 'other-gaap'])
    for (const definition of ACCOUNTING_FRAMEWORKS) {
      expect(definition.label.length).toBeGreaterThan(0)
      expect(definition.description.length).toBeGreaterThan(0)
      expect(definition.notes.length).toBeGreaterThan(0)
    }
  })

  it('derives goodwill treatment from the framework rather than company defaults', () => {
    expect(deriveGoodwillTreatment('full-nfrs-2024', false, undefined).treatment).toBe('impairment-only')
    expect(deriveGoodwillTreatment('nfrs-smes', false, undefined).treatment).toBe('amortise')
    expect(deriveGoodwillTreatment('nas-npo', false, undefined).treatment).toBe('impairment-only')
    expect(deriveGoodwillTreatment('full-nfrs-2024', false, undefined).lifeYears).toBe(0)
    expect(deriveGoodwillTreatment('nfrs-smes', false, undefined).lifeYears).toBe(10)
  })

  it('honours an explicit override only when the framework allows it', () => {
    const fullNfrs = deriveGoodwillTreatment('full-nfrs-2024', true, 'amortise')
    expect(fullNfrs.treatment).toBe('impairment-only')

    const smes = deriveGoodwillTreatment('nfrs-smes', true, 'amortise')
    expect(smes.treatment).toBe('amortise')
  })

  it('normalises a partial policy to a complete default without losing overrides', () => {
    const policy = normaliseAccountingPolicy({
      framework: 'nfrs-smes',
      defaultMethod: 'declining-balance',
      goodwillUsefulLifeYears: 7,
    })
    expect(policy.framework).toBe('nfrs-smes')
    expect(policy.defaultMethod).toBe('declining-balance')
    expect(policy.goodwillUsefulLifeYears).toBe(7)
    expect(policy.frameworkVersion).toBeTruthy()
    expect(policy.taxDepreciation.classes.length).toBeGreaterThan(0)
  })

  it('accepts the default policy and rejects unknown frameworks', () => {
    expect(validateAccountingPolicy(DEFAULT_ACCOUNTING_POLICY)).toHaveLength(0)

    const bad = validateAccountingPolicy({
      ...DEFAULT_ACCOUNTING_POLICY,
      framework: 'ifrs-42' as any,
    })
    expect(bad.some((issue) => /framework/i.test(issue))).toBe(true)
  })

  it('rejects tax depreciation enabled without at least one class', () => {
    const issues = validateAccountingPolicy({
      ...DEFAULT_ACCOUNTING_POLICY,
      taxDepreciation: { ...DEFAULT_ACCOUNTING_POLICY.taxDepreciation, enabled: true, classes: [] },
    })
    expect(issues.some((issue) => /tax/i.test(issue))).toBe(true)
  })

  it('requires a reason for a goodwill override', () => {
    const issues = validateAccountingPolicy({
      ...DEFAULT_ACCOUNTING_POLICY,
      framework: 'nfrs-smes',
      goodwillTreatment: 'amortise',
      goodwillTreatmentOverride: true,
      goodwillOverrideReason: null,
    })
    expect(issues.some((issue) => /reason/i.test(issue))).toBe(true)
  })

  it('preserves the tax book when a partial patch omits taxDepreciation', () => {
    const base = normaliseAccountingPolicy({
      framework: 'nfrs-smes',
      taxDepreciation: {
        enabled: true,
        method: 'declining-balance',
        classes: DEFAULT_ACCOUNTING_POLICY.taxDepreciation.classes,
      },
    })
    const patched = normaliseAccountingPolicy({ framework: 'full-nfrs-2024' }, base)
    expect(patched.framework).toBe('full-nfrs-2024')
    expect(patched.taxDepreciation.enabled).toBe(true)
    expect(patched.taxDepreciation.classes).toHaveLength(
      DEFAULT_ACCOUNTING_POLICY.taxDepreciation.classes.length,
    )
  })

  it('refuses goodwill amortisation under Full NFRS', () => {
    const issues = validateAccountingPolicy({
      ...DEFAULT_ACCOUNTING_POLICY,
      framework: 'full-nfrs-2024',
      goodwillTreatment: 'amortise',
    })
    expect(issues.some((issue) => /goodwill amortisation/i.test(issue))).toBe(true)
  })

  it('maps legacy category values to seeded category codes', () => {
    expect(legacyCategoryCode('land')).toBe('land')
    expect(legacyCategoryCode('building')).toBe('building')
    expect(legacyCategoryCode('computer')).toBe('computer')
    expect(legacyCategoryCode('equipment')).toBe('plant-machinery')
    expect(legacyCategoryCode('other')).toBe('other')
    expect(legacyCategoryCode(null)).toBe('other')
  })

  it('seeds a consistent category set covering tangible, intangible and goodwill', () => {
    const types = new Set(DEFAULT_ASSET_CATEGORIES.map((category) => category.assetType))
    expect(types).toEqual(new Set(['tangible', 'intangible', 'goodwill']))
    expect(DEFAULT_ASSET_CATEGORIES.some((category) => category.code === 'land')).toBe(true)
    expect(DEFAULT_ASSET_CATEGORIES.some((category) => category.code === 'software')).toBe(true)
    expect(DEFAULT_ASSET_CATEGORIES.some((category) => category.code === 'goodwill')).toBe(true)
    expect(new Set(DEFAULT_ASSET_CATEGORIES.map((c) => c.code)).size).toBe(
      DEFAULT_ASSET_CATEGORIES.length,
    )
  })

  it('derives a sensible annual rate from useful life', () => {
    expect(rateForLife(5)).toBe(20)
    expect(rateForLife(10)).toBe(10)
    expect(rateForLife(3)).toBeCloseTo(33.3333, 3)
    expect(rateForLife(0)).toBe(0)
  })
})
