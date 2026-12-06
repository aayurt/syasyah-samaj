import { describe, expect, it } from 'vitest'
import {
  MODULES,
  MODULE_KEYS,
  TRANSACTIONS,
  applyPreset,
  defaultTransactionFlags,
  defaultCompanyConfiguration,
  dependentModules,
  isModuleAvailable,
  isTransactionAvailable,
  legacyCompanyConfiguration,
  normaliseCompanyConfiguration,
  resolveCapabilities,
  withModuleEnabled,
} from '@shared/capabilities'

describe('company capabilities', () => {
  it('only enables optional modules when a preset asks for them', () => {
    const general = defaultCompanyConfiguration()
    expect(general.organisationType).toBe('general')
    expect(general.modules.sales).toBe(true)
    expect(general.modules.purchases).toBe(true)
    expect(general.modules.grants).toBe(false)
    expect(general.modules.projectAccounting).toBe(false)
    expect(general.transactions['sales-invoice']).toBe(true)
    expect(general.transactions['receipt-voucher']).toBe(true)
    expect(general.transactions['membership-receipt']).toBe(true)
  })

  it('applies organisation presets with their dependencies', () => {
    const membership = applyPreset('membership')
    expect(membership.modules.membership).toBe(true)
    expect(membership.modules.donations).toBe(true)
    expect(membership.modules.payroll).toBe(true)
    expect(membership.modules.bankReconciliation).toBe(true)
    expect(membership.transactions['membership-receipt']).toBe(true)
    expect(membership.transactions['donation-receipt']).toBe(true)
    expect(membership.transactions['sales-invoice']).toBe(true)
  })

  it('keeps core modules and transactions on even if asked to disable them', () => {
    const config = normaliseCompanyConfiguration(
      {
        modules: { sales: false, purchases: false },
        transactions: { 'sales-invoice': false, 'receipt-voucher': false },
      },
      defaultCompanyConfiguration(),
    )
    expect(config.modules.sales).toBe(true)
    expect(config.modules.purchases).toBe(true)
    // Non-core vouchers respect the saved flags…
    expect(config.transactions['sales-invoice']).toBe(false)
    // …while core ledger vouchers always resolve as available.
    expect(config.transactions['receipt-voucher']).toBe(true)
  })

  it('disables dependent modules and their transactions when a parent module turns off', () => {
    const withInventory = applyPreset('trading')
    expect(withInventory.modules.inventory).toBe(true)
    expect(withInventory.transactions['grn']).toBe(true)

    const withoutInventory = withModuleEnabled(withInventory, 'inventory', false)
    expect(withoutInventory.modules.inventory).toBe(false)
    expect(withoutInventory.modules.sales).toBe(true)
    expect(withoutInventory.transactions['grn']).toBe(false)
    expect(withoutInventory.transactions['delivery-challan']).toBe(false)
    expect(withoutInventory.transactions['sales-invoice']).toBe(true)
  })

  it('re-enables default transactions when a module comes back on', () => {
    const off = withModuleEnabled(applyPreset('trading'), 'inventory', false)
    const on = withModuleEnabled(off, 'inventory', true)
    expect(on.modules.inventory).toBe(true)
    expect(on.transactions['grn']).toBe(true)
    expect(on.transactions['delivery-challan']).toBe(true)
  })

  it('reports modules that depend on a given module', () => {
    expect(dependentModules('donations')).toContain('grants')
    expect(dependentModules('sales')).toContain('inventory')
    expect(dependentModules('payroll')).toEqual([])
  })

  it('exposes availability through the resolved snapshot', () => {
    const resolved = resolveCapabilities(applyPreset('service'), 'company')
    expect(resolved.source).toBe('company')
    expect(isModuleAvailable(resolved, 'sales')).toBe(true)
    expect(isModuleAvailable(resolved, 'inventory')).toBe(false)
    expect(isTransactionAvailable(resolved, 'sales-invoice')).toBe(true)
    expect(isTransactionAvailable(resolved, 'grn')).toBe(false)
    expect(MODULE_KEYS).toHaveLength(MODULES.length)
  })

  it('maps legacy global settings for companies with no configuration', () => {
    const config = legacyCompanyConfiguration({
      payrollEnabled: false,
      bankReconciliationEnabled: false,
      transactionTypeToggles: { salesInvoiceEnabled: false },
    })
    expect(config.modules.payroll).toBe(false)
    expect(config.modules.bankReconciliation).toBe(false)
    expect(config.transactions['sales-invoice']).toBe(false)
    // Core vouchers cannot be disabled through the legacy toggles.
    expect(config.transactions['receipt-voucher']).toBe(true)
    const resolved = resolveCapabilities(config, 'legacy')
    expect(resolved.source).toBe('legacy')
  })

  it('keeps posted-history document types hidden', () => {
    const hidden = TRANSACTIONS.find((t) => t.key === 'contra-voucher')
    expect(hidden?.hidden).toBe(true)
    const config = defaultCompanyConfiguration()
    // The legacy voucher remains resolvable for posted history; `hidden`
    // keeps it out of creation menus.
    expect(defaultTransactionFlags(config.modules)['contra-voucher']).toBe(true)
    expect(isTransactionAvailable(resolveCapabilities(config), 'contra-voucher')).toBe(true)
  })
})
