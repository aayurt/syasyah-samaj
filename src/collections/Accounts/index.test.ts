/** Regression tests for the gl-accounts validation rules.
 *
 * These read the source rather than hitting a database, mirroring the
 * Documents/posting-rules.test.ts convention.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

const INDEX = path.resolve(__dirname, 'index.ts')
const source = readFileSync(INDEX, 'utf8')
const VALIDATION = path.resolve(__dirname, '../../utilities/accountingValidation.ts')
const validationSource = readFileSync(VALIDATION, 'utf8')

describe('gl-accounts validation', () => {
  it('rejects duplicate account codes within a tenant', () => {
    // The field-level rule lives in the centralized validation service.
    expect(validationSource).toContain('Account code "')
    expect(validationSource).toContain('already exists in this company.')
  })

  it('detects circular parent relationships', () => {
    expect(source).toContain('Circular parent relationship detected.')
  })

  it('rejects an account that is its own parent', () => {
    expect(source).toContain("An account cannot be its own parent.")
  })

  it('walks the parent chain bounded at 50 hops', () => {
    expect(source).toContain('hops < 50')
  })

  it('declares a normalBalance field with debit and credit options', () => {
    expect(source).toContain("name: 'normalBalance'")
    expect(source).toContain("value: 'debit'")
    expect(source).toContain("value: 'credit'")
    expect(source).toContain("defaultValue: 'debit'")
  })

  it('wires assignTenant, validateAccount and the integrity guards', () => {
    expect(source).toContain('beforeValidate: [')
    expect(source).toContain('assignTenant')
    expect(source).toContain('validateAccount')
    expect(source).toContain('assertAccountUpdateAllowed')
    expect(source).toContain('assertAccountDeletable')
    expect(source).not.toContain('forbidSelfParent')
  })

  it('declares the per-entity unique index on (tenant, code)', () => {
    expect(source).toContain("fields: ['tenant', 'code']")
    expect(source).toContain('unique: true')
  })
})
