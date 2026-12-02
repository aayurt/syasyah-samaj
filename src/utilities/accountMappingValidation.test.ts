import {
  computeMappingValidation,
  isMappingActivatable,
  mappingActivationError,
} from './accountMappingValidation'

const source = {
  id: 10,
  tenant: 3,
  type: 'asset',
  financialStatement: 'balance-sheet',
  normalBalance: 'debit',
  currencyCode: 'NPR',
  statementSection: 'current_asset',
  postingAllowed: true,
}
const template = {
  id: 20,
  tenant: 1,
  type: 'asset',
  financialStatement: 'balance-sheet',
  normalBalance: 'debit',
  currencyCode: 'NPR',
  statementSection: 'current_asset',
  active: true,
}

const makePayload = (overrides: { source?: any; template?: any } = {}) => ({
  findByID: async ({ collection }: any) =>
    collection === 'gl-accounts' ? (overrides.source ?? source) : (overrides.template ?? template),
})

const mapping = (overrides: Record<string, any> = {}) => ({
  id: 1,
  parentTenant: 1,
  sourceTenant: 3,
  sourceAccount: 10,
  parentTemplateAccount: 20,
  scope: 'branch',
  ...overrides,
})

describe('computeMappingValidation ownership bridge (COA-012)', () => {
  it('accepts a template owned by the mapping parent entity', async () => {
    const v = await computeMappingValidation(makePayload(), mapping())
    expect(v.templateTenantCompatible).toBe(true)
    expect(v.sourceTenantCompatible).toBe(true)
    expect(isMappingActivatable(v)).toBe(true)
  })

  it('rejects a template belonging to a different parent entity', async () => {
    const v = await computeMappingValidation(
      makePayload({ template: { ...template, tenant: 2 } }),
      mapping(),
    )
    expect(v.templateTenantCompatible).toBe(false)
    expect(isMappingActivatable(v)).toBe(false)
    expect(mappingActivationError(v)).toMatch(/different parent entity/)
  })

  it('tolerates legacy shared templates (tenant = null)', async () => {
    const v = await computeMappingValidation(
      makePayload({ template: { ...template, tenant: null } }),
      mapping(),
    )
    expect(v.templateTenantCompatible).toBe(true)
    expect(isMappingActivatable(v)).toBe(true)
  })

  it('rejects a source account that does not belong to the mapping source tenant', async () => {
    const v = await computeMappingValidation(
      makePayload({ source: { ...source, tenant: 8 } }),
      mapping(),
    )
    expect(v.sourceTenantCompatible).toBe(false)
    expect(isMappingActivatable(v)).toBe(false)
    expect(mappingActivationError(v)).toMatch(/different company/)
  })

  it('keeps historical validation objects without ownership flags activatable', () => {
    const legacy = {
      typeCompatible: true,
      financialStatementCompatible: true,
      currencyCompatible: true,
      templateActive: true,
    }
    expect(isMappingActivatable(legacy)).toBe(true)
  })

  it('string/number parent ids compare equal on the ownership bridge', async () => {
    const v = await computeMappingValidation(makePayload(), mapping({ parentTenant: '1' }))
    expect(v.templateTenantCompatible).toBe(true)
  })
})
