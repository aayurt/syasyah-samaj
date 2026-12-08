import {
  normaliseAssetCategory,
  planDonationPosting,
  planMembershipPosting,
  settlementAccountFor,
  type PostingLine,
} from './donationPosting'

/**
 * Accounting-policy unit tests. These assert the journal legs produced for every
 * donation / membership variant, so a policy change that double-counts income or
 * silently recognises a restricted donation as revenue fails here — long before
 * it can reach the ledger.
 */

const settings = () => ({
  cashAccount: 1,
  bankAccount: 2,
  donationAccount: 90,
  membershipFeeAccount: 91,
  inventoryAccount: 30,
  donationPolicy: {
    restrictedHandling: 'income',
    donatedServicesPolicy: 'memo-only',
    inKindAssetPolicy: 'capitalise',
    inKindConsumablePolicy: 'expense',
    unrestrictedIncomeAccount: 101,
    restrictedIncomeAccount: 102,
    deferredLiabilityAccount: 103,
    refundableAdvanceAccount: 104,
    inKindAssetCostAccount: 105,
    inKindExpenseAccount: 106,
    allowFundOverdraw: false,
  },
  membershipPolicy: {
    deferralPolicy: 'recognise-immediately',
    deferredMembershipIncomeAccount: 201,
    membershipFeeIncomeAccount: 202,
    membershipDiscountAccount: 203,
  },
})

const debit = (lines: PostingLine[]) =>
  Math.round(lines.reduce((s, l) => s + (l.debit || 0), 0) * 100) / 100
const credit = (lines: PostingLine[]) =>
  Math.round(lines.reduce((s, l) => s + (l.credit || 0), 0) * 100) / 100

const donation = (overrides: Record<string, any> = {}) => ({
  docType: 'donation-receipt',
  number: 'DON-2081-82-0001',
  date: '2026-01-15',
  narration: 'Dashain donation',
  paymentMethod: 'cash',
  grossTotal: 5000,
  donation: { type: 'monetary' },
  ...overrides,
})

describe('settlementAccountFor', () => {
  it('prefers the document account, then the payment method default', () => {
    expect(settlementAccountFor({ settlementAccount: 77 }, settings(), 'donation-receipt')).toBe(77)
    expect(settlementAccountFor({ paymentMethod: 'cash' }, settings(), 'donation-receipt')).toBe(1)
    expect(settlementAccountFor({ paymentMethod: 'bank' }, settings(), 'donation-receipt')).toBe(2)
    // no method: bank wins, and cash is the last resort
    expect(settlementAccountFor({}, settings(), 'donation-receipt')).toBe(2)
  })

  it('throws an actionable error when no account exists for the method', () => {
    expect(() =>
      settlementAccountFor({ paymentMethod: 'cash' }, { bankAccount: 2 }, 'donation-receipt'),
    ).toThrow(/Cash/)
  })
})

describe('planDonationPosting — monetary', () => {
  it('posts Dr settlement / Cr unrestricted income and balances', () => {
    const plan = planDonationPosting(donation(), settings())
    expect(plan.lines).toEqual([
      expect.objectContaining({ account: 1, debit: 5000 }),
      expect.objectContaining({ account: 101, credit: 5000 }),
    ])
    expect(debit(plan.lines)).toBe(credit(plan.lines))
    expect(plan.effects.fundMovement).toBeNull()
    expect(plan.effects.memorandum).toBe(false)
    expect(plan.policyNotes.join(' ')).toMatch(/Unrestricted donation recognised as income/)
  })

  it('tags a restricted donation to its fund and uses the restricted income account', () => {
    const plan = planDonationPosting(donation({ restriction: 'restricted' }), settings())
    expect(plan.lines[1]!.account).toBe(102)
    expect(plan.effects.fundMovement).toBeNull() // no fund selected yet
    const withFund = planDonationPosting(
      donation({ restriction: 'restricted', fund: 5 }),
      settings(),
    )
    expect(withFund.effects.fundMovement).toEqual({
      fundId: 5,
      amount: 5000,
      type: 'contribution',
      direction: 'in',
      narration: expect.stringContaining('Donation received'),
    })
  })

  it('routes restricted money to a deferred liability instead of income when policy says so', () => {
    const s = settings()
    s.donationPolicy.restrictedHandling = 'deferred-liability'
    const plan = planDonationPosting(donation({ restriction: 'restricted', fund: 5 }), s)
    expect(plan.lines[1]!.account).toBe(103)
    expect(plan.policyNotes.join(' ')).toMatch(/deferred liability/)
  })

  it('uses the fund liability account before the global deferred account', () => {
    const s = settings()
    s.donationPolicy.restrictedHandling = 'deferred-liability'
    const plan = planDonationPosting(
      donation({
        restriction: 'restricted',
        fund: { id: 5, restriction: 'restricted', liabilityAccount: 555 },
      }),
      s,
    )
    expect(plan.lines[1]!.account).toBe(555)
  })

  it('supports the refundable-advance treatment', () => {
    const s = settings()
    s.donationPolicy.restrictedHandling = 'refundable-advance'
    const plan = planDonationPosting(donation({ restriction: 'restricted' }), s)
    expect(plan.lines[1]!.account).toBe(104)
  })

  it('rejects non-positive amounts', () => {
    expect(() => planDonationPosting(donation({ grossTotal: 0 }), settings())).toThrow(
      /positive amount/,
    )
  })

  it('rejects unsupported document types', () => {
    expect(() =>
      planDonationPosting(donation({ docType: 'journal-voucher' }), settings()),
    ).toThrow(/unsupported document type/)
  })

  it('falls back to the legacy donationAccount when no policy account is set', () => {
    const s = settings() as any
    delete s.donationPolicy.unrestrictedIncomeAccount
    const plan = planDonationPosting(donation(), s)
    expect(plan.lines[1]!.account).toBe(90)
  })
})

describe('planDonationPosting — in-kind', () => {
  const inKind = (overrides: Record<string, any> = {}, docOverrides: Record<string, any> = {}) =>
    donation({
      grossTotal: 0,
      ...docOverrides,
      donation: {
        type: 'in-kind',
        inKind: {
          category: 'fixed-asset',
          description: 'Ultrasound machine',
          qty: 1,
          unitValuation: 250000,
          valuationMethod: 'independent-valuation',
          usefulLifeYears: 8,
          ...overrides,
        },
      },
    })

  it('capitalises a donated fixed asset, creates the register effect and balances', () => {
    const plan = planDonationPosting(inKind(), settings())
    expect(plan.lines[0]!).toEqual(expect.objectContaining({ account: 105, debit: 250000 }))
    expect(plan.lines[1]!.account).toBe(101)
    expect(plan.effects.fixedAsset).toMatchObject({
      name: 'Ultrasound machine',
      purchaseCost: 250000,
      usefulLifeYears: 8,
    })
    expect(debit(plan.lines)).toBe(credit(plan.lines))
  })

  it('normalises a free-text asset category into the fixed-asset register enum', () => {
    const plan = planDonationPosting(
      inKind({ assetCategory: 'medical-equipment' }),
      settings(),
    )
    expect(plan.effects.fixedAsset).toMatchObject({ category: 'equipment' })
    expect(normaliseAssetCategory('Motor Vehicle')).toBe('vehicle')
    expect(normaliseAssetCategory('laptop')).toBe('computer')
    expect(normaliseAssetCategory('实验室设备')).toBe('other')
    expect(normaliseAssetCategory(undefined)).toBe('other')
    expect(normaliseAssetCategory('other')).toBe('other')
  })

  it('expenses the asset instead when the policy forbids capitalisation', () => {
    const s = settings()
    s.donationPolicy.inKindAssetPolicy = 'expense'
    const plan = planDonationPosting(inKind(), s)
    expect(plan.lines[0]!.account).toBe(106)
    expect(plan.effects.fixedAsset).toBeNull()
  })

  it('records inventory goods and emits a stock-in effect', () => {
    const plan = planDonationPosting(
      inKind({ category: 'inventory', item: 12, qty: 40, unitValuation: 250 }),
      settings(),
    )
    expect(plan.lines[0]!).toEqual(expect.objectContaining({ account: 30, debit: 10000 }))
    expect(plan.effects.stockIn).toEqual({ itemId: 12, qty: 40, unitCost: 250 })
  })

  it('holds consumables as inventory only when configured, otherwise expenses them', () => {
    const consumed = planDonationPosting(inKind({ category: 'consumable' }), settings())
    expect(consumed.lines[0]!.account).toBe(106)
    const s = settings()
    s.donationPolicy.inKindConsumablePolicy = 'inventory'
    const stocked = planDonationPosting(
      inKind({ category: 'consumable', item: 13, qty: 10, unitValuation: 50 }),
      s,
    )
    expect(stocked.lines[0]!.account).toBe(30)
  })

  it('never recognises a donated service as income under the default memo-only policy', () => {
    const plan = planDonationPosting(
      inKind({ category: 'service', valuationMethod: 'market-value', qty: 0, unitValuation: 0 }),
      settings(),
    )
    expect(plan.lines).toEqual([])
    expect(plan.effects.memorandum).toBe(true)
    expect(plan.policyNotes.join(' ')).toMatch(/memo-only/)
  })

  it('recognises a donated service as expense + income only when explicitly configured', () => {
    const s = settings()
    s.donationPolicy.donatedServicesPolicy = 'income-and-expense'
    const plan = planDonationPosting(
      inKind({
        category: 'service',
        valuationMethod: 'market-value',
        qty: 0,
        unitValuation: 0,
        totalValuation: 12000,
      }),
      s,
    )
    expect(plan.lines[0]!).toEqual(expect.objectContaining({ account: 106, debit: 12000 }))
    expect(plan.lines[1]!).toEqual(expect.objectContaining({ account: 101, credit: 12000 }))
  })

  it('rejects in-kind goods without a valuation or valuation method', () => {
    expect(() =>
      planDonationPosting(
        inKind({ qty: 0, unitValuation: 0, totalValuation: 0, valuationMethod: undefined }),
        settings(),
      ),
    ).toThrow(/positive valuation/)
    expect(() =>
      planDonationPosting(inKind({ valuationMethod: undefined }), settings()),
    ).toThrow(/valuation method/)
  })

  it('rejects inventory goods without an item or quantity', () => {
    expect(() =>
      planDonationPosting(inKind({ category: 'inventory', item: undefined }), settings()),
    ).toThrow(/inventory item/)
    expect(() =>
      planDonationPosting(
        inKind({ category: 'inventory', item: 12, qty: 0, unitValuation: 0, totalValuation: 100 }),
        settings(),
      ),
    ).toThrow(/positive quantity/)
  })

  it('records a fund movement for in-kind contributions too', () => {
    const plan = planDonationPosting(
      inKind({ category: 'inventory', item: 12, qty: 4, unitValuation: 100 }, { fund: 7 }),
      settings(),
    )
    expect(plan.effects.fundMovement).toMatchObject({ fundId: 7, amount: 400, direction: 'in' })
  })
})

describe('planMembershipPosting', () => {
  const receipt = (overrides: Record<string, any> = {}) => ({
    docType: 'membership-receipt',
    paymentMethod: 'bank',
    grossTotal: 1500,
    ...overrides,
  })

  it('recognises the fee immediately by default', () => {
    const plan = planMembershipPosting(receipt(), settings())
    expect(plan.deferred).toBe(false)
    expect(plan.lines).toEqual([
      expect.objectContaining({ account: 2, debit: 1500 }),
      expect.objectContaining({ account: 202, credit: 1500 }),
    ])
    expect(debit(plan.lines)).toBe(credit(plan.lines))
  })

  it('defers the fee when policy says defer', () => {
    const s = settings()
    s.membershipPolicy.deferralPolicy = 'defer'
    const plan = planMembershipPosting(receipt(), s)
    expect(plan.deferred).toBe(true)
    expect(plan.lines[1]!.account).toBe(201)
  })

  it('never defers a lifetime fee even under the defer policy', () => {
    const s = settings()
    s.membershipPolicy.deferralPolicy = 'defer'
    const byFeeType = planMembershipPosting(receipt(), s, { feeType: 'lifetime' })
    expect(byFeeType.deferred).toBe(false)
    expect(byFeeType.lines[1]!.account).toBe(202)

    const byFlag = planMembershipPosting(
      receipt({ membershipTransaction: { feeType: 'lifetime', isLifetime: false } }),
      s,
    )
    expect(byFlag.deferred).toBe(false)

    const byIsLifetime = planMembershipPosting(receipt(), s, { isLifetime: true })
    expect(byIsLifetime.deferred).toBe(false)
  })

  it('defers renewal fees of the same non-lifetime category', () => {
    const s = settings()
    s.membershipPolicy.deferralPolicy = 'defer'
    const plan = planMembershipPosting(receipt(), s, { feeType: 'renewal' })
    expect(plan.deferred).toBe(true)
  })

  it('falls back to the legacy membershipFeeAccount', () => {
    const s = settings() as any
    delete s.membershipPolicy.membershipFeeIncomeAccount
    const plan = planMembershipPosting(receipt(), s)
    expect(plan.lines[1]!.account).toBe(91)
  })

  it('rejects non-positive amounts and missing deferral accounts', () => {
    expect(() => planMembershipPosting(receipt({ grossTotal: 0 }), settings())).toThrow(
      /positive amount/,
    )
    const s = settings() as any
    s.membershipPolicy.deferralPolicy = 'defer'
    delete s.membershipPolicy.deferredMembershipIncomeAccount
    expect(() => planMembershipPosting(receipt(), s)).toThrow(/Deferred membership income/)
  })
})
