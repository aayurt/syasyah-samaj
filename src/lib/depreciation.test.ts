import {
  buildDepreciationSchedule,
  buildTaxSchedule,
  reconcileFinancialAndTax,
  resolveDepreciationStart,
  validateAssetForDepreciation,
  type DepreciationAssetInput,
} from './depreciation'

const base = (overrides: Partial<DepreciationAssetInput> = {}): DepreciationAssetInput => ({
  cost: 12000,
  residualValue: 0,
  usefulLifeYears: 5,
  method: 'straight-line',
  frequency: 'annual',
  convention: 'next-month',
  acquisitionDate: '2024-01-15',
  ...overrides,
})

describe('resolveDepreciationStart', () => {
  it('starts the following month under next-month convention', () => {
    expect(resolveDepreciationStart(base())).toBe('2024-02-01')
  })

  it('starts in the acquisition month under full-month', () => {
    expect(resolveDepreciationStart(base({ convention: 'full-month' }))).toBe('2024-01-01')
  })

  it('starts on the available-for-use date under pro-rata-days', () => {
    expect(
      resolveDepreciationStart(
        base({ convention: 'pro-rata-days', availableForUseDate: '2024-03-17' }),
      ),
    ).toBe('2024-03-17')
  })

  it('honours an explicit depreciation start date', () => {
    expect(resolveDepreciationStart(base({ depreciationStartDate: '2023-07-17' }))).toBe('2023-07-17')
  })
})

describe('straight-line depreciation', () => {
  it('charges a full Nepalese fiscal year in 12 equal months', () => {
    const result = buildDepreciationSchedule(
      base({ acquisitionDate: '2024-06-15' }),
      { asOf: '2025-06-30', fiscalYearStartMonth: 7 },
    )
    expect(result.periods).toHaveLength(1)
    expect(result.periods[0]!.periodStart).toBe('2024-07-01')
    expect(result.periods[0]!.periodEnd).toBe('2025-06-30')
    expect(result.totalAmount).toBe(2400)
    expect(result.closingNetBookValue).toBe(9600)
  })

  it('fully depreciates to residual over the useful life', () => {
    const result = buildDepreciationSchedule(
      base({ cost: 11000, residualValue: 1000 }),
      { asOf: '2030-12-31' },
    )
    expect(result.periods).toHaveLength(6)
    expect(result.totalAmount).toBe(10000)
    expect(result.closingNetBookValue).toBe(1000)
    expect(result.fullyDepreciated).toBe(true)
  })

  it('never depreciates below residual value on a final partial period', () => {
    const result = buildDepreciationSchedule(
      base({ cost: 1000, residualValue: 100, usefulLifeYears: 3 }),
      { asOf: '2026-12-31' },
    )
    expect(result.closingAccumulated).toBeLessThanOrEqual(900)
    expect(result.closingNetBookValue).toBeGreaterThanOrEqual(100)
  })

  it('continues from an opening accumulated balance and remaining life', () => {
    const result = buildDepreciationSchedule(
      base({ cost: 10000, acquisitionDate: '2022-01-01' }),
      {
        asOf: '2024-12-31',
        startDate: '2024-01-01',
        openingAccumulated: 6000,
        frequency: 'monthly',
      },
    )
    // The opening balance is 6,000 and the remaining life was derived from the
    // unexpired depreciable amount (4,000 / 2,000 per year = 24 months).
    expect(result.periods).toHaveLength(12)
    expect(result.totalAmount).toBeCloseTo(2000, 0)
    expect(result.closingAccumulated).toBeCloseTo(8000, 0)
    // Deriving the remaining life from the unexpired amount is normal for a
    // continuing asset and must not emit a warning on every later run.
    expect(result.warnings.join(' ')).not.toMatch(/remaining life was derived/i)
  })

  it('uses an explicit remaining life when supplied', () => {
    const result = buildDepreciationSchedule(
      base({ cost: 10000, remainingLifeYears: 2 }),
      {
        asOf: '2024-12-31',
        startDate: '2024-01-01',
        openingAccumulated: 6000,
        frequency: 'monthly',
      },
    )
    expect(result.totalAmount).toBeCloseTo(2000, 0)
  })

  it('uses the next-month convention by default and can charge a partial first month', () => {
    const nextMonth = buildDepreciationSchedule(base({ acquisitionDate: '2024-01-15' }), {
      asOf: '2024-12-31',
      frequency: 'monthly',
    })
    expect(nextMonth.periods).toHaveLength(11)
    expect(nextMonth.totalAmount).toBe(2200)

    const proRata = buildDepreciationSchedule(
      base({ acquisitionDate: '2024-01-15', convention: 'pro-rata-days' }),
      { asOf: '2024-01-31', frequency: 'monthly' },
    )
    expect(proRata.periods).toHaveLength(1)
    // 17/31 of a 200 monthly charge.
    expect(proRata.totalAmount).toBe(109.68)
  })

  it('stops at the disposal date', () => {
    const result = buildDepreciationSchedule(
      base({ disposalDate: '2024-05-20', convention: 'pro-rata-days' }),
      { asOf: '2024-12-31', frequency: 'monthly' },
    )
    expect(result.periods).toHaveLength(5)
    expect(result.periods[result.periods.length - 1]!.periodEnd).toBe('2024-05-20')
  })
})

describe('declining balance and double declining balance', () => {
  it('charges WDV at the configured annual rate', () => {
    const result = buildDepreciationSchedule(
      base({ method: 'declining-balance', annualRatePercent: 20, cost: 10000, acquisitionDate: '2023-12-15' }),
      { asOf: '2026-12-31' },
    )
    expect(result.periods[0]!.amount).toBe(2000)
    expect(result.periods[1]!.amount).toBe(1600)
    expect(result.periods[2]!.amount).toBe(1280)
  })

  it('double declining balance reaches residual value by the end of the life', () => {
    const result = buildDepreciationSchedule(
      base({ method: 'double-declining-balance', cost: 10000, usefulLifeYears: 5 }),
      { asOf: '2030-12-31' },
    )
    expect(result.totalAmount).toBe(10000)
    expect(result.closingNetBookValue).toBe(0)
    expect(result.fullyDepreciated).toBe(true)
  })

  it('does not create a charge for land / none', () => {
    const result = buildDepreciationSchedule(
      base({ method: 'none', usefulLifeYears: 0 }),
      { asOf: '2030-12-31' },
    )
    expect(result.periods).toHaveLength(0)
    expect(result.totalAmount).toBe(0)
  })
})

describe('units of production', () => {
  it('charges by units used and caps at the depreciable base', () => {
    const result = buildDepreciationSchedule(
      base({
        method: 'units-of-production',
        cost: 10000,
        usefulLifeYears: 0,
        unitsEstimatedTotal: 10000,
        unitsProduced: 2500,
        unitsAlreadyDepreciated: 0,
      }),
      { asOf: '2024-12-31' },
    )
    expect(result.totalAmount).toBe(2500)
    expect(result.periods[0]!.units).toBe(2500)
  })

  it('writes down the remainder when cumulative production exceeds the estimate', () => {
    const result = buildDepreciationSchedule(
      base({
        method: 'units-of-production',
        cost: 10000,
        usefulLifeYears: 0,
        unitsEstimatedTotal: 10000,
        unitsProduced: 12000,
        unitsAlreadyDepreciated: 8000,
      }),
      { asOf: '2024-12-31', openingAccumulated: 8000 },
    )
    expect(result.totalAmount).toBe(2000)
    expect(result.fullyDepreciated).toBe(true)
  })
})

describe('tax book', () => {
  it('computes WDV tax depreciation on the tax opening balance', () => {
    const result = buildTaxSchedule(
      base({ cost: 100000, usefulLifeYears: 20, annualRatePercent: 5, method: 'straight-line' }),
      {
        asOf: '2025-12-31',
        startDate: '2025-01-01',
        taxRatePercent: 5,
        taxOpeningAccumulated: 20000,
      },
    )
    // Opening tax WDV is 80,000; 5% is 4,000 for the year.
    expect(result.totalAmount).toBe(4000)
    expect(result.closingAccumulated).toBe(24000)
  })

  it('reconciles the financial and tax books without posting', () => {
    const rows = reconcileFinancialAndTax([
      {
        assetId: '1',
        name: 'Vehicle',
        cost: 100000,
        financialAccumulated: 40000,
        taxAccumulated: 60000,
      },
    ])
    expect(rows[0]!.financialNetBookValue).toBe(60000)
    expect(rows[0]!.taxWrittenDownValue).toBe(40000)
    expect(rows[0]!.difference).toBe(-20000)
  })
})

describe('validation', () => {
  it('rejects invalid cost and life', () => {
    const result = validateAssetForDepreciation(
      base({ cost: 0, usefulLifeYears: 0, method: 'straight-line' }),
    )
    expect(result.errors.join(' ')).toMatch(/Cost must be greater than zero/)
    expect(result.errors.join(' ')).toMatch(/useful life/i)
  })

  it('blocks goodwill amortisation when the framework requires impairment only', () => {
    const result = validateAssetForDepreciation(
      base({ assetType: 'goodwill', method: 'straight-line' }),
      { frameworkRequiresImpairmentOnlyGoodwill: true },
    )
    expect(result.errors.join(' ')).toMatch(/impairment-only/)
  })
})
