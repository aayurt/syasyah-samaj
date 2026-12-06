import { describe, expect, it } from 'vitest'
import { computeVatSummary } from '../../src/validation/vat.js'
import { computeInventory } from '../../src/validation/inventory.js'
import { computeFixedAssets } from '../../src/validation/fixed-assets.js'
import { checkPassed, findCheck, FIXED_ASSETS, mainDataset, mkDataset, mkDocLine, mkDocument, mkFixedAsset, mkStock } from './fixtures.js'

describe('VAT summary', () => {
  it('recomputes output/input VAT from documents', () => {
    const vat = computeVatSummary(mainDataset())
    expect(vat.outputVat).toBe(104) // 130 on sales invoice − 26 on credit note
    expect(vat.inputVat).toBe(260)
    expect(vat.netPayable).toBe(-156) // net VAT receivable
    expect(vat.taxableSales).toBe(800) // 1 000 − 200; exempt sale excluded
    expect(vat.taxablePurchases).toBe(2000)
    expect(vat.exemptSales).toBe(500)
    expect(vat.documents.map((doc) => doc.id)).toEqual(['doc1', 'doc2', 'doc3', 'doc4'])
    expect(vat.documents.find((doc) => doc.id === 'doc4')).toMatchObject({ docType: 'credit-note', taxAmount: -26, taxableAmount: 200 })
  })

  it('reconciles document VAT with the VAT control account in the ledger', () => {
    const vat = computeVatSummary(mainDataset())
    // Ledger: VAT payable credited 130 (sale), debited 260 (purchase) and 26 (credit note) = net debit 156.
    expect(checkPassed(vat.checks, 'VAT-LEDGER-RECONCILE')).toBe(true)
    expect(checkPassed(vat.checks, 'VAT-DOC-TOTALS')).toBe(true)
    // VAT accounts exist, so no mapping warning is emitted.
    expect(vat.checks.some((check) => check.name === 'VAT-ACCOUNT-MAPPING')).toBe(false)
  })

  it('tolerates one-cent-per-line rounding but flags larger disagreements', () => {
    const exact = computeVatSummary(mainDataset())
    expect(checkPassed(exact.checks, 'VAT-LINE-ROUNDING')).toBe(true)

    const dataset = mainDataset()
    const doc = dataset.documents.find((row) => row.id === 'doc1')!
    doc.lines[0] = { ...doc.lines[0], taxAmount: 130.01 } // one cent off: allowed
    expect(checkPassed(computeVatSummary(dataset).checks, 'VAT-LINE-ROUNDING')).toBe(true)

    doc.lines[0] = { ...doc.lines[0], taxAmount: 130.05 } // five cents off: not allowed
    const drifted = computeVatSummary(dataset)
    const rounding = findCheck(drifted.checks, 'VAT-LINE-ROUNDING')
    expect(rounding.passed).toBe(false)
    expect(rounding.severity).toBe('medium')
  })

  it('flags document sub-total / total disagreements', () => {
    const dataset = mainDataset()
    dataset.documents.find((row) => row.id === 'doc1')!.total = 999
    const vat = computeVatSummary(dataset)
    expect(findCheck(vat.checks, 'VAT-DOC-TOTALS').passed).toBe(false)
  })

  it('filters documents by range and reports withholding presence', () => {
    const dataset = mainDataset()
    const may = computeVatSummary(dataset, { from: '2025-05-01', to: '2025-05-31' })
    expect(may.documents.map((doc) => doc.id)).toEqual(['doc1', 'doc2'])
    expect(may.outputVat).toBe(130)
    // No withholding-nature tax in the base fixture → no withholding note.
    expect(may.checks.some((check) => check.name === 'VAT-WITHHOLDING-PRESENT')).toBe(false)

    const withWithholding = mkDocument({
      id: 'doc-wh',
      docType: 'purchase-invoice',
      date: '2025-07-01',
      subTotal: 1000,
      taxTotal: 150,
      total: 1150,
      lines: [mkDocLine({ accountId: 'a4', amount: 1000, taxRate: 15, taxAmount: 150, isTaxInclusive: false })],
    })
    Object.assign(withWithholding, { _hasWithholding: true })
    dataset.documents.push(withWithholding)
    const whCheck = findCheck(computeVatSummary(dataset).checks, 'VAT-WITHHOLDING-PRESENT')
    expect(whCheck.passed).toBe(true)
  })

  it('handles an empty document set without throwing', () => {
    const vat = computeVatSummary(mkDataset({ documents: [] }))
    expect(vat.outputVat).toBe(0)
    expect(checkPassed(vat.checks, 'VAT-DOCUMENT-BASIS')).toBe(true)
  })
})

describe('inventory', () => {
  it('accumulates stock movements per item and values the closing stock', () => {
    const inventory = computeInventory(mainDataset())
    expect(inventory.byItem).toHaveLength(1)
    expect(inventory.byItem[0]).toMatchObject({ itemId: 'item1', qtyIn: 11, qtyOut: 2, available: 9, value: 1800, averageRate: 200 })
    expect(inventory.totalValue).toBe(1800)
    expect(inventory.negativeItems).toEqual([])
    expect(checkPassed(inventory.checks, 'INV-GL-RECONCILE')).toBe(true)
    expect(checkPassed(inventory.checks, 'INV-DATA-PRESENT')).toBe(true)
  })

  it('flags negative stock from over-issue', () => {
    const dataset = mainDataset()
    dataset.stockMovements.push(mkStock({ id: 'sm-over', itemId: 'item1', date: '2025-12-01', qtyIn: 0, qtyOut: 20, rate: 200, value: -4000 }))
    const inventory = computeInventory(dataset)
    expect(inventory.negativeItems).toContain('item1')
    const negative = findCheck(inventory.checks, 'INV-NEGATIVE-STOCK')
    expect(negative.passed).toBe(false)
    expect(negative.severity).toBe('high')
    expect(inventory.byItem[0].available).toBe(-11)
  })

  it('flags a missing rate when quantity moved but value is zero', () => {
    const dataset = mkDataset()
    dataset.stockMovements = [mkStock({ id: 'sm-norate', itemId: 'item1', date: '2025-05-01', qtyIn: 5, qtyOut: 0, rate: 0, value: 0 })]
    const inventory = computeInventory(dataset)
    expect(findCheck(inventory.checks, 'INV-MISSING-RATE').passed).toBe(false)
  })

  it('compares document quantities with stock-out quantities', () => {
    const dataset = mainDataset()
    dataset.documents.find((row) => row.id === 'doc1')!.lines[0] = {
      ...dataset.documents.find((row) => row.id === 'doc1')!.lines[0],
      itemId: 'item1',
      quantity: 3, // stock says 2 were issued
    }
    const inventory = computeInventory(dataset)
    const qty = findCheck(inventory.checks, 'INV-COGS-QUANTITY')
    expect(qty.passed).toBe(false)
  })

  it('reports an empty stock ledger without throwing', () => {
    const inventory = computeInventory(mkDataset({ stockMovements: [] }))
    expect(inventory.totalValue).toBe(0)
    expect(findCheck(inventory.checks, 'INV-EMPTY-DATASET').name).toContain('INV')
  })
})

describe('fixed assets', () => {
  it('charges straight-line depreciation per whole active month', () => {
    const fixed = computeFixedAssets(mainDataset(), { from: '2025-04-01', to: '2026-03-31' })
    expect(fixed.rows).toHaveLength(1)
    // 12 000 / 60 months = 200/month × 12 months
    expect(fixed.rows[0]).toMatchObject({ cost: 12000, openingAccumulated: 0, periodCharge: 2400, closingAccumulated: 2400, netBookValue: 9600 })
    expect(fixed.totals).toEqual({ cost: 12000, openingAccumulated: 0, periodCharge: 2400, closingAccumulated: 2400, netBookValue: 9600 })
    expect(checkPassed(fixed.checks, 'FA-TOTALS')).toBe(true)
  })

  it('prorates a mid-year acquisition', () => {
    const dataset = mkDataset()
    dataset.fixedAssets = [
      mkFixedAsset({
        id: 'fa-mid',
        acquisitionDate: '2025-10-01',
        acquisitionCost: 12000,
        usefulLifeYears: 5,
        residualValue: 0,
      }),
    ]
    const fixed = computeFixedAssets(dataset, { from: '2025-04-01', to: '2026-03-31' })
    expect(fixed.rows[0].periodCharge).toBe(1200) // Oct–Mar = 6 months
  })

  it('caps the charge at the depreciable base', () => {
    const dataset = mkDataset()
    dataset.fixedAssets = [
      mkFixedAsset({
        id: 'fa-old',
        acquisitionDate: '2025-04-01',
        acquisitionCost: 1200,
        usefulLifeYears: 1,
        residualValue: 0,
        openingAccumulatedDepreciation: 1100,
      }),
    ]
    const fixed = computeFixedAssets(dataset, { from: '2025-04-01', to: '2026-03-31' })
    expect(fixed.rows[0].periodCharge).toBe(100)
    expect(fixed.rows[0].closingAccumulated).toBe(1200)
    expect(fixed.rows[0].netBookValue).toBe(0)
  })

  it('flags asset records with a missing useful life', () => {
    const dataset = mkDataset()
    dataset.fixedAssets = [mkFixedAsset({ id: 'fa-nolife', acquisitionCost: 5000, usefulLifeYears: null })]
    const fixed = computeFixedAssets(dataset)
    const check = findCheck(fixed.checks, 'FA-MISSING-LIFE')
    expect(check.passed).toBe(false)
    expect(check.severity).toBe('low')
  })

  it('reports a disposal with its gain/loss', () => {
    const dataset = mkDataset()
    dataset.fixedAssets = [
      mkFixedAsset({
        id: 'fa-sold',
        acquisitionDate: '2024-04-01',
        acquisitionCost: 12000,
        usefulLifeYears: 5,
        residualValue: 0,
        openingAccumulatedDepreciation: 2400,
        disposalDate: '2025-09-01',
        disposalProceeds: 9000,
      }),
    ]
    const fixed = computeFixedAssets(dataset, { from: '2025-04-01', to: '2026-03-31' })
    expect(fixed.rows[0].periodCharge).toBe(1000) // Apr–Aug = 5 months
    expect(fixed.rows[0].closingAccumulated).toBe(3400)
    // A disposal with a gain/loss is surfaced for review rather than silently accepted.
    const disposalCheck = findCheck(fixed.checks, 'FA-DISPOSALS')
    expect(disposalCheck.passed).toBe(false)
    expect(JSON.stringify(disposalCheck.actual)).toContain('gain')
  })

  it('reports an empty fixed-asset register without throwing', () => {
    const fixed = computeFixedAssets(mkDataset({ fixedAssets: [] }))
    expect(fixed.rows).toEqual([])
    expect(findCheck(fixed.checks, 'FA-EMPTY-DATASET').passed).toBe(true)
  })
})
