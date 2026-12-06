/**
 * Inventory — recomputed from stock movements.
 *
 * The app's stock-movements collection stores quantity in/out and a unit cost;
 * there is no document-side cost of goods sold ledger, so COGS is cross-checked
 * as *quantities*: for every item with stock movements, units sold on posted
 * sales documents should equal units moved out. Values are derived as
 * `qty × unitCost` (signed) and compared with the movement on inventory-named
 * GL accounts.
 */

import type { AccountingDataset, DateRange, InventoryResult } from './contract.js'
import { postedLines, rangeOf } from './aggregate.js'
import { isInventoryAccount } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { dateInRange, round2, TOLERANCE } from './util.js'

const SALES_OUT_DOC_TYPES = new Set(['sales-invoice', 'delivery-challan'])
const SALES_RETURN_DOC_TYPES = new Set(['credit-note'])

export function computeInventory(dataset: AccountingDataset, range?: DateRange): InventoryResult {
  const normalised = rangeOf(range)
  const movements = dataset.stockMovements.filter(
    (movement) => !normalised.from && !normalised.to ? true : dateInRange(movement.date, normalised),
  )

  const byItemMap = new Map<string, { itemId: string; qtyIn: number; qtyOut: number; value: number }>()
  for (const movement of movements) {
    const itemId = movement.itemId ?? ''
    if (!itemId) continue
    const entry = byItemMap.get(itemId) ?? { itemId, qtyIn: 0, qtyOut: 0, value: 0 }
    entry.qtyIn += movement.qtyIn
    entry.qtyOut += movement.qtyOut
    const signedValue = movement.value !== 0 ? movement.value : round2((movement.qtyIn - movement.qtyOut) * movement.rate)
    entry.value += signedValue
    byItemMap.set(itemId, entry)
  }

  const byItem: InventoryResult['byItem'] = [...byItemMap.values()]
    .map((entry) => {
      const available = round2(entry.qtyIn - entry.qtyOut)
      return {
        itemId: entry.itemId,
        qtyIn: round2(entry.qtyIn),
        qtyOut: round2(entry.qtyOut),
        available,
        value: round2(entry.value),
        averageRate: Math.abs(available) > 1e-9 ? round2(entry.value / available) : 0,
      }
    })
    .sort((a, b) => a.itemId.localeCompare(b.itemId))

  const totalValue = round2(byItem.reduce((total, item) => total + item.value, 0))
  const negativeItems = byItem.filter((item) => item.available < -1e-9).map((item) => item.itemId)

  // Quantity-based COGS cross-check against posted sales documents.
  const postedDocs = dataset.documents.filter(
    (doc) => doc.status === 'posted' && (!normalised.from && !normalised.to ? true : dateInRange(doc.date, normalised)),
  )
  const documentQty = new Map<string, number>()
  for (const doc of postedDocs) {
    const signed = SALES_OUT_DOC_TYPES.has(doc.docType) ? 1 : SALES_RETURN_DOC_TYPES.has(doc.docType) ? -1 : 0
    if (signed === 0) continue
    for (const line of doc.lines) {
      if (!line.itemId) continue
      documentQty.set(line.itemId, round2((documentQty.get(line.itemId) ?? 0) + signed * line.quantity))
    }
  }
  const qtyFailures: string[] = []
  for (const [itemId, qty] of documentQty) {
    const stockItem = byItemMap.get(itemId)
    if (!stockItem) continue // item is not inventory-tracked in stock movements
    const stockOut = round2(stockItem.qtyOut)
    if (Math.abs(stockOut - qty) > 0.01) {
      qtyFailures.push(`item ${itemId}: sold ${round2(qty)} vs stock qtyOut ${stockOut} (Δ ${round2(qty - stockOut)})`)
    }
  }
  const untrackedSoldItems = [...documentQty.keys()].filter((itemId) => !byItemMap.has(itemId))

  // Value reconciliation against inventory-named GL accounts.
  const inventoryAccountIds = new Set(dataset.accounts.filter((account) => isInventoryAccount(account)).map((account) => account.id))
  const rangeLines = postedLines(dataset, range).filter((line) => inventoryAccountIds.has(line.accountId))
  const glMovement = round2(
    rangeLines.reduce((total, line) => total + line.debit - line.credit, 0),
  )
  const movementValueChange = round2(movements.reduce((total, movement) => total + movement.value, 0))
  const missingRate = movements.filter((movement) => Math.abs(movement.rate) < 1e-9 && (movement.qtyIn !== 0 || movement.qtyOut !== 0))

  const checks = []
  checks.push(
    aggregateCheck('INV-NEGATIVE-STOCK', negativeItems, {
      severity: 'high',
      note: 'Items whose stock movements imply a negative on-hand quantity (qtyOut > qtyIn). Either an outward movement was posted without its inward receipt, back-dated entries were entered out of order, or stock tracking is incomplete.',
      failMessage: 'Items with negative stock',
    }),
  )
  checks.push(
    aggregateCheck('INV-COGS-QUANTITY', qtyFailures, {
      severity: 'low',
      note: 'Units sold on posted sales documents vs units moved out of stock for the same item. Non-inventory items are skipped; a mismatch means documents and stock movements disagree (timing or missing GRN/issue).',
      failMessage: 'Items whose sold quantity disagrees with stock movements',
    }),
  )
  checks.push(
    moneyCheck(
      'INV-GL-RECONCILE',
      movementValueChange,
      glMovement,
      TOLERANCE,
      'low',
      'Net value change implied by stock movements vs movement on inventory-named GL accounts. The account is matched by name because the app has no explicit inventory account mapping on the dataset; a mismatch is either a mapping gap or unposted stock journals.',
    ),
  )
  checks.push(
    aggregateCheck(
      'INV-MISSING-RATE',
      missingRate.map((movement) => `${movement.id || movement.itemId}: qty in ${movement.qtyIn} / out ${movement.qtyOut} with unit cost 0`),
      {
        severity: 'low',
        note: 'Stock movements carry no unit cost, so the inventory value derived from them is understated.',
        failMessage: 'Stock movements with zero unit cost',
      },
    ),
  )
  checks.push(
    check('INV-DATA-PRESENT', true, {
      severity: 'info',
      note: `${movements.length} stock movement(s) across ${byItem.length} item(s); total derived value ${totalValue}.`,
      actual: { movements: movements.length, items: byItem.length, totalValue },
    }),
  )
  if (inventoryAccountIds.size === 0) {
    checks.push(
      check('INV-ACCOUNT-MAPPING', movements.length === 0, {
        expected: 'an asset account named/coded inventory/stock',
        actual: 0,
        severity: 'low',
        note: 'No inventory-named GL account found; the GL reconciliation is zero by definition.',
      }),
    )
  }
  if (untrackedSoldItems.length > 0) {
    checks.push(
      infoCheck(
        'INV-UNTRACKED-SOLD-ITEMS',
        'Items appear on posted sales documents but have no stock movements. If these items are not inventory-tracked this is expected; otherwise stock has not been issued.',
        untrackedSoldItems,
      ),
    )
  }
  if (movements.length === 0) {
    checks.push(emptyDatasetCheck('INV', 'No stock movements were loaded for this tenant/range.'))
  }

  return { byItem, totalValue, negativeItems, checks }
}
