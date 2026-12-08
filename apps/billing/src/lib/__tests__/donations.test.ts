import { describe, expect, it } from 'vitest'
import {
  availableDonationActions,
  availableForUtilisation,
  buildDonationBody,
  computeInKindValuation,
  donationAmount,
  donationFieldVisibility,
  donationIsEditable,
  donationKpis,
  donationStatusLabel,
  draftTotal,
  filterDonations,
  groupDonationTotals,
  normaliseFundBalance,
  normaliseFundLedger,
  relId,
  relName,
  round2,
  toDonationRow,
  validateDonationDraft,
  validateUtilisation,
  withRunningBalance,
  type DonationDraft,
  type DonationRow,
} from '../donations'

function draft(patch: Partial<DonationDraft> = {}): DonationDraft {
  return {
    donorId: '7',
    date: '2025-07-10',
    type: 'monetary',
    category: 'individual',
    restriction: 'unrestricted',
    fundId: '',
    projectRef: '',
    programRef: '',
    purpose: '',
    narration: '',
    paymentMethod: 'cash',
    settlementAccount: '',
    amount: '5000',
    referenceNo: '',
    inKindCategory: '',
    inKindItemId: '',
    inKindDescription: '',
    inKindQty: '',
    inKindUnit: '',
    inKindUnitValuation: '',
    inKindValuationMethod: '',
    inKindEvidenceId: '',
    inKindWarehouse: '',
    assetCategory: '',
    usefulLifeYears: '',
    residualValue: '',
    ...patch,
  }
}

function row(patch: Partial<DonationRow> = {}): DonationRow {
  return {
    id: '1',
    number: 'DON-0001',
    date: '2025-07-10',
    donorId: '7',
    donorName: 'Ram Shrestha',
    type: 'monetary',
    category: 'individual',
    restriction: 'unrestricted',
    fundId: null,
    fundName: '',
    projectRef: '',
    programRef: '',
    purpose: '',
    paymentMethod: 'cash',
    referenceNo: '',
    amount: 5000,
    status: 'posted',
    approvalStatus: 'approved',
    narration: '',
    reviewNote: '',
    ...patch,
  }
}

describe('donation amount derivation', () => {
  it('uses grossTotal for monetary receipts', () => {
    expect(donationAmount({ grossTotal: 1234.56 })).toBe(1234.56)
  })

  it('falls back to netTotal when gross is missing', () => {
    expect(donationAmount({ netTotal: 900 })).toBe(900)
  })

  it('values in-kind receipts at declared total, else qty × valuation', () => {
    expect(
      donationAmount({ donation: { type: 'in-kind', inKind: { totalValuation: 15000 } } }),
    ).toBe(15000)
    expect(
      donationAmount({ donation: { type: 'in-kind', inKind: { qty: 3, unitValuation: 250.5 } } }),
    ).toBe(751.5)
  })

  it('computeInKindValuation clamps negatives and rounds to 2dp', () => {
    expect(computeInKindValuation(3, 100.005)).toBe(300.02)
    expect(computeInKindValuation(-3, 100)).toBe(0)
    expect(computeInKindValuation('abc', 'def')).toBe(0)
  })
})

describe('donation field visibility', () => {
  it('shows payment fields for monetary and in-kind fields for in-kind', () => {
    const monetary = donationFieldVisibility('monetary', '', 'restricted')
    expect(monetary.showPayment).toBe(true)
    expect(monetary.showInKind).toBe(false)
    expect(monetary.showRestriction).toBe(true)
  })

  it('reveals fixed-asset, inventory and service sub-blocks', () => {
    const asset = donationFieldVisibility('in-kind', 'fixed-asset')
    expect(asset.showFixedAsset).toBe(true)
    expect(asset.showInventory).toBe(false)
    expect(asset.showEvidence).toBe(true)

    const stock = donationFieldVisibility('in-kind', 'inventory')
    expect(stock.showInventory).toBe(true)
    expect(stock.showInKindItem).toBe(true)

    const service = donationFieldVisibility('in-kind', 'service')
    expect(service.showService).toBe(true)
    expect(service.showInKindItem).toBe(false)
  })

  it('only asks for the specific restricted dimension', () => {
    expect(donationFieldVisibility('monetary', '', 'project').showProject).toBe(true)
    expect(donationFieldVisibility('monetary', '', 'program').showProgram).toBe(true)
    expect(donationFieldVisibility('monetary', '', 'purpose').showPurpose).toBe(true)
  })
})

describe('validateDonationDraft', () => {
  it('accepts a complete monetary draft', () => {
    expect(validateDonationDraft(draft())).toEqual({})
  })

  it('requires donor, date, amount and payment mode', () => {
    const errors = validateDonationDraft(
      draft({ donorId: '', date: '', amount: '0', paymentMethod: '' }),
    )
    expect(errors.donorId).toBe('required')
    expect(errors.date).toBe('required')
    expect(errors.amount).toBe('positive')
    expect(errors.paymentMethod).toBe('required')
  })

  it('requires an account for non-cash money and a reference for cheques', () => {
    expect(validateDonationDraft(draft({ paymentMethod: 'bank' })).settlementAccount).toBe('required')
    expect(
      validateDonationDraft(draft({ paymentMethod: 'cheque', settlementAccount: '9' }))
        .referenceNo,
    ).toBe('required')
    expect(
      validateDonationDraft(draft({ paymentMethod: 'cheque', settlementAccount: '9', referenceNo: 'CHQ-1' })),
    ).toEqual({})
  })

  it('requires the in-kind valuation trail and item for inventory', () => {
    const errors = validateDonationDraft(
      draft({
        type: 'in-kind',
        inKindCategory: 'inventory',
        inKindDescription: '',
        inKindQty: '0',
        inKindUnitValuation: '0',
        inKindValuationMethod: '',
      }),
    )
    expect(errors.inKindDescription).toBe('required')
    expect(errors.inKindQty).toBe('positive')
    expect(errors.inKindUnitValuation).toBe('positive')
    expect(errors.inKindValuationMethod).toBe('required')
    expect(errors.inKindItemId).toBe('required')
  })

  it('requires fixed-asset classification and useful life', () => {
    const errors = validateDonationDraft(
      draft({
        type: 'in-kind',
        inKindCategory: 'fixed-asset',
        inKindDescription: 'Ambulance',
        inKindQty: '1',
        inKindUnitValuation: '2500000',
        inKindValuationMethod: 'market-comparison',
      }),
    )
    expect(errors.assetCategory).toBe('required')
    expect(errors.usefulLifeYears).toBe('positive')
  })

  it('requires a fund and restriction details for restricted gifts', () => {
    expect(validateDonationDraft(draft({ restriction: 'restricted' })).fundId).toBe('required')
    expect(
      validateDonationDraft(draft({ restriction: 'restricted', fundId: '3' })).purpose,
    ).toBe('required')
    expect(
      validateDonationDraft(draft({ restriction: 'project', fundId: '3' })).projectRef,
    ).toBe('required')
    expect(
      validateDonationDraft(draft({ restriction: 'program', fundId: '3' })).programRef,
    ).toBe('required')
  })
})

describe('buildDonationBody', () => {
  it('places monetary fields at document level with equal totals', () => {
    const body = buildDonationBody(
      draft({ paymentMethod: 'bank', settlementAccount: '11', referenceNo: 'TXN-9' }),
      { idempotencyKey: 'k1', tenantId: '2' },
    )
    expect(body).toMatchObject({
      docType: 'donation-receipt',
      date: '2025-07-10',
      party: 7,
      paymentMethod: 'bank',
      settlementAccount: 11,
      referenceNo: 'TXN-9',
      restriction: 'unrestricted',
      fund: null,
      netTotal: 5000,
      grossTotal: 5000,
      idempotencyKey: 'k1',
      tenant: '2',
    })
    expect((body.donation as Record<string, unknown>).type).toBe('monetary')
    expect((body.donation as Record<string, unknown>).inKind).toBeUndefined()
  })

  it('omits payment fields for in-kind and includes the valuation block', () => {
    const body = buildDonationBody(
      draft({
        type: 'in-kind',
        inKindCategory: 'fixed-asset',
        inKindDescription: 'Ultrasound machine',
        inKindQty: '1',
        inKindUnitValuation: '450000',
        inKindValuationMethod: 'independent-appraisal',
        assetCategory: 'medical-equipment',
        usefulLifeYears: '8',
        residualValue: '5000',
      }),
      { idempotencyKey: 'k2' },
    )
    expect(body.paymentMethod).toBeUndefined()
    expect(body.settlementAccount).toBeUndefined()
    expect(body.netTotal).toBe(450000)
    expect(body.donation).toMatchObject({
      type: 'in-kind',
      category: 'individual',
      inKind: {
        category: 'fixed-asset',
        description: 'Ultrasound machine',
        qty: 1,
        unitValuation: 450000,
        totalValuation: 450000,
        valuationMethod: 'independent-appraisal',
        assetCategory: 'medical-equipment',
        usefulLifeYears: 8,
        residualValue: 5000,
      },
    })
  })

  it('maps restricted dimensions to top-level reference fields', () => {
    const body = buildDonationBody(
      draft({ restriction: 'project', fundId: '4', projectRef: 'PRJ-2' }),
      { idempotencyKey: 'k3' },
    )
    expect(body.fund).toBe(4)
    expect(body.projectRef).toBe('PRJ-2')
    expect(body.programRef).toBeNull()
    expect(body.purpose).toBeNull()
  })
})

describe('draftTotal', () => {
  it('is the entered amount for monetary and valuation for in-kind', () => {
    expect(draftTotal(draft({ amount: '123.4' }))).toBe(123.4)
    expect(
      draftTotal(draft({ type: 'in-kind', inKindQty: '2', inKindUnitValuation: '75.5' })),
    ).toBe(151)
  })
})

describe('toDonationRow + filtering', () => {
  it('normalises populated relations and nested donation data', () => {
    const parsed = toDonationRow({
      id: 9,
      number: 'DON-0009',
      date: '2025-07-10T00:00:00.000Z',
      status: 'posted',
      grossTotal: 2500,
      party: { id: 7, name: 'Sita Kumari' },
      fund: { id: 3, name: 'Education Fund' },
      restriction: 'restricted',
      paymentMethod: 'bank',
      donation: { type: 'monetary', category: 'corporate' },
      approval: { approvalStatus: 'approved' },
    })
    expect(parsed).toMatchObject({
      id: '9',
      donorId: '7',
      donorName: 'Sita Kumari',
      fundId: '3',
      fundName: 'Education Fund',
      type: 'monetary',
      category: 'corporate',
      restriction: 'restricted',
      amount: 2500,
      date: '2025-07-10',
      approvalStatus: 'approved',
    })
  })

  it('falls back safely for legacy rows without donation group', () => {
    const parsed = toDonationRow({ id: 1, netTotal: 100 })
    expect(parsed.type).toBe('monetary')
    expect(parsed.restriction).toBe('unrestricted')
    expect(parsed.approvalStatus).toBe('draft')
    expect(parsed.amount).toBe(100)
  })

  it('filters by date range, type, fund, donor, status and free text', () => {
    const rows = [
      row({ id: '1', date: '2025-07-01', amount: 1000, donorId: '7' }),
      row({ id: '2', date: '2025-08-01', type: 'in-kind', status: 'draft', donorName: 'Hari', donorId: '8' }),
      row({ id: '3', date: '2025-07-15', fundId: '3', restriction: 'project', fundName: 'Health', donorId: '9' }),
    ]
    expect(filterDonations(rows, { from: '2025-07-05', to: '2025-07-20' }).map((r) => r.id)).toEqual(['3'])
    expect(filterDonations(rows, { type: 'in-kind' }).map((r) => r.id)).toEqual(['2'])
    expect(filterDonations(rows, { fundId: '3' }).map((r) => r.id)).toEqual(['3'])
    expect(filterDonations(rows, { donorId: '7' }).map((r) => r.id)).toEqual(['1'])
    expect(filterDonations(rows, { status: 'draft' }).map((r) => r.id)).toEqual(['2'])
    expect(filterDonations(rows, { query: 'hari' }).map((r) => r.id)).toEqual(['2'])
  })
})

describe('donationKpis', () => {
  it('totals posted receipts and keeps the pending pipeline separate', () => {
    const rows = [
      row({ amount: 5000 }),
      row({ id: '2', amount: 15000, type: 'in-kind', restriction: 'project' }),
      row({ id: '3', amount: 900, status: 'draft', approvalStatus: 'draft' }),
      row({ id: '4', amount: 700, status: 'void' }),
    ]
    const kpis = donationKpis(rows)
    expect(kpis).toMatchObject({
      postedCount: 2,
      postedTotal: 20000,
      monetary: 5000,
      inKind: 15000,
      restricted: 15000,
      unrestricted: 5000,
      pendingCount: 1,
      pendingTotal: 900,
      voidCount: 1,
      donors: 1,
    })
  })
})

describe('groupDonationTotals', () => {
  it('groups posted rows by dimension, sorted by amount', () => {
    const groups = groupDonationTotals(
      [
        row({ id: '1', fundId: 'a', fundName: 'A', amount: 100 }),
        row({ id: '2', fundId: 'b', fundName: 'B', amount: 300 }),
        row({ id: '3', fundId: 'a', fundName: 'A', amount: 50 }),
        row({ id: '4', fundId: 'b', fundName: 'B', amount: 999, status: 'draft' }),
      ],
      (r) => r.fundId ?? '',
      (k) => (k === 'a' ? 'Alpha' : 'Beta'),
    )
    expect(groups).toEqual([
      { key: 'b', label: 'Beta', count: 1, amount: 300 },
      { key: 'a', label: 'Alpha', count: 2, amount: 150 },
    ])
  })
})

describe('approval lifecycle', () => {
  it('posts directly when approval is disabled', () => {
    expect(availableDonationActions({ status: 'draft', approvalStatus: 'draft' })).toEqual(['post'])
  })

  it('walks submit → approve/reject → post when approval is enabled', () => {
    const ctx = { approvalEnabled: true }
    expect(availableDonationActions({ status: 'draft', approvalStatus: 'draft' }, ctx)).toEqual(['submit'])
    expect(availableDonationActions({ status: 'draft', approvalStatus: 'submitted' }, ctx)).toEqual(['approve', 'reject'])
    expect(availableDonationActions({ status: 'draft', approvalStatus: 'approved' }, ctx)).toEqual(['post'])
    expect(availableDonationActions({ status: 'draft', approvalStatus: 'rejected' }, ctx)).toEqual(['submit'])
  })

  it('offers reverse only for posted documents and nothing for void', () => {
    expect(availableDonationActions({ status: 'posted', approvalStatus: 'approved' })).toEqual(['reverse'])
    expect(availableDonationActions({ status: 'void', approvalStatus: 'approved' })).toEqual([])
    expect(
      availableDonationActions({ status: 'posted', approvalStatus: 'approved' }, { canReverse: false }),
    ).toEqual([])
  })

  it('treats only unposted drafts/rejections as editable', () => {
    expect(donationIsEditable({ status: 'draft', approvalStatus: 'draft' })).toBe(true)
    expect(donationIsEditable({ status: 'draft', approvalStatus: 'rejected' })).toBe(true)
    expect(donationIsEditable({ status: 'draft', approvalStatus: 'submitted' })).toBe(false)
    expect(donationIsEditable({ status: 'posted', approvalStatus: 'approved' })).toBe(false)
  })

  it('labels posted/void first, else approval status', () => {
    expect(donationStatusLabel({ status: 'posted', approvalStatus: 'submitted' })).toBe('posted')
    expect(donationStatusLabel({ status: 'void', approvalStatus: 'approved' })).toBe('void')
    expect(donationStatusLabel({ status: 'draft', approvalStatus: 'submitted' })).toBe('submitted')
  })
})

describe('fund helpers', () => {
  it('normalises balance payloads and clamps available amount', () => {
    expect(normaliseFundBalance({ contributed: 10000, utilised: 2000.005 })).toMatchObject({
      contributed: 10000,
      utilised: 2000.01,
      balance: 7999.99,
    })
    const over = normaliseFundBalance({ contributed: 100, utilised: 150 })
    expect(over.balance).toBe(-50)
    expect(availableForUtilisation(over)).toBe(0)
  })

  it('validates utilisation amount against the balance', () => {
    const balance = normaliseFundBalance({ contributed: 1000, utilised: 200 })
    expect(validateUtilisation('', balance)).toBe('amount-positive')
    expect(validateUtilisation(0, balance)).toBe('amount-positive')
    expect(validateUtilisation(500, balance)).toBeNull()
    expect(validateUtilisation(800.01, balance)).toBe('exceeds-balance')
  })

  it('recomputes running balances from in/out rows', () => {
    const rows = withRunningBalance([
      { id: '1', date: '2025-01-01', type: 'contribution', direction: 'in', amount: 1000 },
      { id: '2', date: '2025-02-01', type: 'utilisation', direction: 'out', amount: 250.5 },
      { id: '3', date: '2025-03-01', type: 'release', direction: 'out', amount: 100 },
    ])
    expect(rows.map((r) => r.runningBalance)).toEqual([1000, 749.5, 649.5])
  })

  it('normalises the ledger response, accepting a bare array', () => {
    const { rows, totals } = normaliseFundLedger([
      { id: 1, date: '2025-01-01T00:00:00Z', type: 'contribution', direction: 'in', amount: '500' },
    ])
    expect(rows[0]).toMatchObject({ id: '1', date: '2025-01-01', direction: 'in', amount: 500, runningBalance: 500 })
    expect(totals).toEqual({})
  })
})

describe('small coercion helpers', () => {
  it('relId/relName read populated and scalar relations', () => {
    expect(relId({ id: 5 })).toBe('5')
    expect(relId(5)).toBe('5')
    expect(relId(null)).toBeNull()
    expect(relName({ name: 'Fund A' })).toBe('Fund A')
    expect(relName(5, 'Fund A')).toBe('Fund A')
  })

  it('round2 handles floating point noise', () => {
    expect(round2(1.005)).toBe(1.01)
    expect(round2(Number.NaN)).toBe(0)
  })
})
