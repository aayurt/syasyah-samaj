import type { APIError as PayloadAPIError } from 'payload'

jest.mock('payload', () => {
  class APIError extends Error {
    status: number
    data: unknown
    constructor(message: string, status = 500, data?: unknown) {
      super(message)
      this.status = status
      this.data = data
    }
  }
  return { APIError }
})

jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: () => null,
}))

import {
  FEATURE_DISABLED,
  PERMISSION_DENIED,
  TRANSACTION_DISABLED,
  assertCompanyAccess,
  assertModuleEnabled,
  assertPermission,
  assertTransactionEnabled,
  clearCompanyConfigurationCache,
  configurationFromTenant,
  effectivePermissionsForUser,
  getCompanyConfiguration,
  saveCompanyConfiguration,
} from './companyConfiguration'
import { defaultCompanyConfiguration } from '@/lib/capabilities'

function fakePayload({
  tenant = null,
  settings = {},
}: {
  tenant?: any
  settings?: Record<string, unknown>
} = {}) {
  const payload: any = {
    findGlobal: jest.fn(async () => settings),
    findByID: jest.fn(async () => {
      if (!tenant) throw new Error('not found')
      return tenant
    }),
    update: jest.fn(async ({ data }: any) => data),
  }
  return payload
}

const explicitTenant = {
  id: 10,
  name: 'Illaka 8',
  configuration: {
    organisationType: 'trading',
    modules: { inventory: true, payroll: false },
    transactions: { 'sales-invoice': true, 'grn': false },
    rolePermissions: { 'data-entry': ['sales-invoice:view'] },
    approvalRules: { expenseClaimsRequireApproval: true, expenseClaimsThreshold: 2500 },
    configVersion: 2,
  },
}

describe('server company configuration', () => {
  it('resolves organisation defaults without a company', async () => {
    clearCompanyConfigurationCache()
    const loaded = await getCompanyConfiguration(fakePayload())
    expect(loaded.tenant).toBeNull()
    expect(loaded.capabilities.source).toBe('defaults')
    expect(loaded.capabilities.modules.sales.enabled).toBe(true)
  })

  it('falls back to legacy global settings for an unconfigured company', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({
      tenant: { id: 10, name: 'Legacy', configuration: null },
      settings: { payrollEnabled: false, bankReconciliationEnabled: false },
    })
    const loaded = await getCompanyConfiguration(payload, 10)
    expect(loaded.capabilities.source).toBe('legacy')
    expect(loaded.capabilities.modules.payroll.enabled).toBe(false)
    expect(loaded.capabilities.modules.bankReconciliation.enabled).toBe(false)
    expect(loaded.capabilities.transactions['receipt-voucher']?.available).toBe(true)
  })

  it('honours an explicit per-company configuration', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({
      tenant: explicitTenant,
      settings: { payrollEnabled: true, bankReconciliationEnabled: true },
    })
    const loaded = await getCompanyConfiguration(payload, 10)
    expect(loaded.capabilities.source).toBe('company')
    expect(loaded.capabilities.modules.inventory.enabled).toBe(true)
    expect(loaded.capabilities.modules.payroll.enabled).toBe(false)
    expect(loaded.capabilities.transactions['grn']?.available).toBe(false)
  })

  it('treats the default-shaped configuration row as unconfigured', () => {
    const resolved = configurationFromTenant(
      { configuration: { organisationType: 'general', configVersion: 0 } },
      { payrollEnabled: true },
    )
    expect(resolved.source).toBe('legacy')
  })

  it('treats Payload-filled defaults as unconfigured', () => {
    const defaults = defaultCompanyConfiguration()
    const resolved = configurationFromTenant(
      {
        configuration: {
          organisationType: 'general',
          modules: defaults.modules,
          transactions: defaults.transactions,
          rolePermissions: {},
          approvalRules: defaults.approvalRules,
          configVersion: 0,
        },
      },
      { payrollEnabled: false, bankReconciliationEnabled: false },
    )
    expect(resolved.source).toBe('legacy')
    expect(resolved.configuration.modules.payroll).toBe(false)
  })

  it('detects a single real module difference as explicit', () => {
    const defaults = defaultCompanyConfiguration()
    const resolved = configurationFromTenant(
      {
        configuration: {
          organisationType: 'general',
          modules: { ...defaults.modules, inventory: !defaults.modules.inventory },
          transactions: defaults.transactions,
          rolePermissions: {},
          approvalRules: defaults.approvalRules,
          configVersion: 0,
        },
      },
      { payrollEnabled: true },
    )
    expect(resolved.source).toBe('company')
  })


  it('saves a normalised snapshot and increments the configuration version', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: { id: 10, configuration: { configVersion: 4 } } })
    const defaults = defaultCompanyConfiguration()
    await saveCompanyConfiguration(
      payload,
      10,
      { ...defaults, modules: { ...defaults.modules, inventory: false } },
      { preset: 'custom', updatedBy: 'admin@example.com', version: 5 },
    )
    const call = payload.update.mock.calls[0][0]
    expect(call.collection).toBe('tenants')
    expect(call.data.configuration.configVersion).toBe(5)
    expect(call.data.configuration.configPreset).toBe('custom')
    expect(call.data.configuration.configUpdatedBy).toBe('admin@example.com')
    expect(call.data.configuration.modules.inventory).toBe(false)
  })

  it('persists transaction toggles under their checkbox field names', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: { id: 10, configuration: { configVersion: 0 } } })
    const defaults = defaultCompanyConfiguration()
    await saveCompanyConfiguration(
      payload,
      10,
      {
        ...defaults,
        transactions: { ...defaults.transactions, 'sales-invoice': false },
      },
      { preset: 'custom', version: 1 },
    )
    const call = payload.update.mock.calls[0][0]
    // The group schema stores one checkbox per camelCase field name; writing
    // the kebab transaction key would be silently stripped by Payload.
    expect(call.data.configuration.transactions.salesInvoice).toBe(false)
    expect(call.data.configuration.transactions['sales-invoice']).toBeUndefined()
  })


  it('enforces collection module and permission guards but exempts local seeds', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: explicitTenant })
    const req = {
      payload,
      headers: new Headers(),
      user: { id: 7, role: 'user', tenants: [{ tenant: 10, roles: ['data-entry'] }] },
      data: { tenant: 10 },
      context: {},
    }
    await expect(
      assertCompanyAccess(payload, req, { module: 'payroll', resource: 'items', action: 'create' }),
    ).rejects.toMatchObject({ status: 403, data: { code: FEATURE_DISABLED } })
    await expect(
      assertCompanyAccess(payload, req, { module: 'inventory', resource: 'settings', action: 'configure' }),
    ).rejects.toMatchObject({ status: 403, data: { code: PERMISSION_DENIED } })

    const saved = process.env.SEED_LOCAL
    process.env.SEED_LOCAL = 'true'
    await expect(
      assertCompanyAccess(payload, req, { module: 'payroll', resource: 'settings', action: 'configure' }),
    ).resolves.toBeUndefined()
    if (saved === undefined) delete process.env.SEED_LOCAL
    else process.env.SEED_LOCAL = saved
  })

  it('throws 403 for a disabled module', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: explicitTenant })
    await expect(assertModuleEnabled(payload, 10, 'payroll')).rejects.toMatchObject({
      status: 403,
      data: { code: FEATURE_DISABLED },
    } satisfies Partial<PayloadAPIError>)
  })

  it('throws 403 for a disabled transaction', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: explicitTenant })
    await expect(assertTransactionEnabled(payload, 10, 'grn')).rejects.toMatchObject({
      status: 403,
      data: { code: TRANSACTION_DISABLED },
    } satisfies Partial<PayloadAPIError>)
  })

  it('enforces company permissions while letting company admins through', async () => {
    clearCompanyConfigurationCache()
    const payload = fakePayload({ tenant: explicitTenant })
    const clerk = {
      id: 3,
      role: 'user',
      tenants: [{ tenant: 10, roles: ['data-entry'] }],
    }
    await expect(
      assertPermission(payload, clerk, 10, 'sales-invoice', 'create'),
    ).rejects.toMatchObject({ status: 403, data: { code: PERMISSION_DENIED } })

    const admin = { id: 4, role: 'user', tenants: [{ tenant: 10, roles: ['company-admin'] }] }
    const permissions = await assertPermission(payload, admin, 10, 'roles', 'configure')
    expect(permissions.isCompanyAdmin).toBe(true)
  })

  it('lets super admins bypass company configuration reads', async () => {
    clearCompanyConfigurationCache()
    const permissions = await effectivePermissionsForUser(
      fakePayload(),
      { id: 1, role: 'super-admin' },
      10,
    )
    expect(permissions.isSuperAdmin).toBe(true)
    expect(permissions.has('settings:configure')).toBe(true)
  })
})
