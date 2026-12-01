import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const collSource = readFileSync(path.resolve(ROOT, 'collections/AccountMappings/index.ts'), 'utf8')
const migSource = readFileSync(path.resolve(ROOT, 'migrations/20261205_120000_account_mappings.ts'), 'utf8')

describe('Phase 5.1 — account mapping collection', () => {
  it('collection exists with slug account-mappings', () => {
    expect(collSource).toContain("slug: 'account-mappings'")
  })
  it('has parentTenant and sourceTenant relationships', () => {
    expect(collSource).toContain("name: 'parentTenant'")
    expect(collSource).toContain("name: 'sourceTenant'")
  })
  it('has sourceAccount relationship to gl-accounts', () => {
    expect(collSource).toContain("name: 'sourceAccount'")
    expect(collSource).toContain("relationTo: 'gl-accounts'")
  })
  it('has parentTemplateAccount relationship to coa-template-accounts', () => {
    expect(collSource).toContain("name: 'parentTemplateAccount'")
    expect(collSource).toContain("relationTo: 'coa-template-accounts'")
  })
  it('has scope and status selects', () => {
    expect(collSource).toContain("name: 'scope'")
    expect(collSource).toContain("name: 'status'")
  })
  it('has validation group', () => {
    expect(collSource).toContain("name: 'validation'")
    expect(collSource).toContain('typeCompatible')
  })
  it('has auditHistory array', () => {
    expect(collSource).toContain("name: 'auditHistory'")
  })
  it('central-only management', () => {
    expect(collSource).toContain('isCentralUser(req.user)')
  })
  it('unmapped endpoint', () => {
    expect(collSource).toContain("path: '/unmapped'")
  })
})

describe('Phase 5.1 — migration', () => {
  it('creates account_mappings table', () => {
    expect(migSource).toContain('CREATE TABLE IF NOT EXISTS "account_mappings"')
  })
  it('unique partial index on active source account', () => {
    expect(migSource).toContain('account_mappings_source_account_active_uidx')
    expect(migSource).toContain("WHERE \"status\" = 'active'")
  })
  it('supporting indexes', () => {
    expect(migSource).toContain('account_mappings_source_tenant_account_idx')
    expect(migSource).toContain('account_mappings_parent_tenant_template_idx')
  })
  it('seeds from source_template_account_id', () => {
    expect(migSource).toContain('source_template_account_id')
  })
  it('idempotent seed guard', () => {
    expect(migSource).toContain("am.\"status\" = 'active'")
  })
  it('seed validates template existence', () => {
    expect(migSource).toContain('EXISTS (SELECT 1 FROM "coa_template_accounts" cta')
  })
  it('adds source_template_account_id column before seed', () => {
    expect(migSource).toContain('ADD COLUMN IF NOT EXISTS "source_template_account_id"')
  })
})

describe('Phase 5.1.2 — central isolation & freshness', () => {
  it('access filters by parentTenant for central users', () => {
    expect(collSource).toContain('parentTenant: { equals: entity }')
  })
  it('unmapped endpoint enforces allowed tenants', () => {
    expect(collSource).toContain('allowedTenants')
  })
  it('revalidates via computeMappingValidation on activation', () => {
    expect(collSource).toContain('computeMappingValidation(req.payload, d)')
  })
  it('freshness utility exists', () => {
    const fs = require('node:fs')
    const p = require('node:path').resolve(__dirname, '../../utilities/accountMappingValidation.ts')
    const src = fs.readFileSync(p, 'utf8')
    expect(src).toContain('ensureMappingValid')
    expect(src).toContain('revalidateMappingsForAccount')
  })
  it('GL accounts collection defines sourceTemplateAccount relationship', () => {
    const fs = require('node:fs')
    const p = require('node:path').resolve(__dirname, '../../collections/Accounts/index.ts')
    const src = fs.readFileSync(p, 'utf8')
    expect(src).toContain("name: 'sourceTemplateAccount'")
    expect(src).toContain("relationTo: 'coa-template-accounts'")
  })
})
