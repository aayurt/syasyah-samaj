import { describe, expect, it } from 'vitest'
import {
  COMPANY_ROLE_PRESETS,
  COMPANY_ROLES,
  PERMISSION_ACTIONS,
  RESOURCES,
  ROLE_LABELS,
  canConfigureCompany,
  expandPatterns,
  hasPermissionPattern,
  isCompanyRole,
  resolveEffectivePermissions,
} from '@shared/permissions'
import { applyPreset, resolveCapabilities } from '@shared/capabilities'

describe('company permissions', () => {
  it('gives super admins everything and company configuration rights', () => {
    const permissions = resolveEffectivePermissions({ globalRole: 'super-admin' })
    expect(permissions.isSuperAdmin).toBe(true)
    expect(permissions.isCompanyAdmin).toBe(true)
    expect(permissions.can('sales-invoice', 'create')).toBe(true)
    expect(permissions.can('roles', 'configure')).toBe(true)
    expect(permissions.can('settings', 'configure')).toBe(true)
    expect(permissions.roles).toContain('super-admin')
  })

  it('limits an illaka accountant to company accounting, not configuration', () => {
    const permissions = resolveEffectivePermissions({
      globalRole: 'user',
      companyRoles: ['accountant'],
      capabilities: resolveCapabilities(applyPreset('trading')),
    })
    expect(permissions.isCompanyAdmin).toBe(false)
    expect(permissions.can('sales-invoice', 'create')).toBe(true)
    expect(permissions.can('sales-invoice', 'post')).toBe(true)
    expect(permissions.can('roles', 'configure')).toBe(false)
    expect(permissions.can('settings', 'configure')).toBe(false)
  })

  it('lets a company administrator configure their own company only', () => {
    const permissions = resolveEffectivePermissions({
      globalRole: 'user',
      companyRoles: ['company-admin'],
      capabilities: resolveCapabilities(applyPreset('general')),
    })
    expect(permissions.isCompanyAdmin).toBe(true)
    expect(permissions.can('roles', 'configure')).toBe(true)
    expect(permissions.can('company', 'edit')).toBe(true)
  })

  it('honours per-company role overrides over the preset', () => {
    const permissions = resolveEffectivePermissions({
      globalRole: 'user',
      companyRoles: ['data-entry'],
      roleOverrides: { 'data-entry': ['sales-invoice:view', 'sales-invoice:create', 'audit:view'] },
    })
    expect(permissions.can('sales-invoice', 'view')).toBe(true)
    expect(permissions.can('sales-invoice', 'create')).toBe(true)
    expect(permissions.can('sales-invoice', 'post')).toBe(false)
    expect(permissions.can('audit', 'view')).toBe(true)
  })

  it('never grants a disabled module permission on the client', () => {
    const capabilities = resolveCapabilities(applyPreset('service'))
    const permissions = resolveEffectivePermissions({
      globalRole: 'user',
      companyRoles: ['accountant'],
      capabilities,
    })
    // Service preset turns inventory off; stock permissions are not offered.
    expect(capabilities.modules.inventory.enabled).toBe(false)
    expect(permissions.can('stock-movements', 'view')).toBe(false)
    expect(permissions.can('items', 'view')).toBe(false)
  })

  it('expands wildcards only across available resources', () => {
    expect(hasPermissionPattern(['*'], 'sales-invoice:post')).toBe(true)
    expect(hasPermissionPattern(['sales-invoice:*'], 'sales-invoice:view')).toBe(true)
    expect(hasPermissionPattern(['sales-invoice:*'], 'purchase-invoice:view')).toBe(false)
    const expanded = expandPatterns(['sales-invoice:*', 'audit:view'], ['sales-invoice', 'audit'])
    expect(expanded).toContain('sales-invoice:create')
    expect(expanded).toContain('sales-invoice:post')
    expect(expanded).toContain('audit:view')
  })

  it('exposes role presets for every company role and labels them', () => {
    expect(new Set(COMPANY_ROLES)).toEqual(new Set(Object.keys(COMPANY_ROLE_PRESETS)))
    for (const role of COMPANY_ROLES) {
      expect(ROLE_LABELS[role]).toBeTruthy()
      expect(isCompanyRole(role)).toBe(true)
      expect(COMPANY_ROLE_PRESETS[role].permissions.length).toBeGreaterThanOrEqual(0)
    }
    expect(RESOURCES.length).toBeGreaterThan(0)
    expect(PERMISSION_ACTIONS).toContain('post')
    expect(PERMISSION_ACTIONS).toContain('configure')
    expect(
      canConfigureCompany(
        resolveEffectivePermissions({ globalRole: 'user', companyRoles: ['company-admin'] }),
      ),
    ).toBe(true)
    expect(
      canConfigureCompany(
        resolveEffectivePermissions({ globalRole: 'user', companyRoles: ['accountant'] }),
      ),
    ).toBe(false)
  })
})
