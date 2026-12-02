import { describe, expect, it } from 'vitest'
import {
  IDENTITY_FIELDS,
  hasErrors,
  lockedFieldsFor,
  validateAccountDraft,
  type CoaValidationContext,
} from './coaValidation'
import type { CoaTaxonomy } from './types'

const taxonomy = {
  types: ['asset', 'liability', 'equity', 'income', 'expense'],
  classes: ['cash', 'bank', 'other'],
  sectionMeta: {
    current_asset: { financialStatement: 'balance-sheet', defaultType: 'asset' },
    income: { financialStatement: 'income-statement', defaultType: 'income' },
  },
} satisfies CoaValidationContext['taxonomy']

const ctx = (overrides: Partial<CoaValidationContext> = {}): CoaValidationContext => ({
  existingCodes: [],
  taxonomy,
  ...overrides,
})

describe('validateAccountDraft', () => {
  it('accepts a minimal valid draft', () => {
    const issues = validateAccountDraft({ code: '1001', name: 'Cash', type: 'asset' }, ctx())
    expect(issues).toEqual([])
    expect(hasErrors(issues)).toBe(false)
  })

  it('reports required fields with server codes', () => {
    const issues = validateAccountDraft({}, ctx())
    expect(issues.map((i) => i.code).sort()).toEqual(['ACCT-001', 'ACCT-002', 'ACCT-004'].sort())
    expect(hasErrors(issues)).toBe(true)
  })

  it('rejects duplicate codes in the same company', () => {
    const issues = validateAccountDraft(
      { code: '1001', name: 'Cash', type: 'asset' },
      ctx({ existingCodes: ['1001'] }),
    )
    expect(issues.map((i) => i.code)).toContain('ACCT-003')
  })

  it('rejects a child whose type differs from its parent', () => {
    const issues = validateAccountDraft(
      { code: '2001', name: 'Child', type: 'expense', parentId: 5 },
      ctx({ parentType: 'asset' }),
    )
    expect(issues.map((i) => i.code)).toContain('ACCT-007')
  })

  it('warns when normal balance is unusual for the type', () => {
    const issues = validateAccountDraft(
      { code: '1502', name: 'Accumulated Depreciation', type: 'asset', normalBalance: 'credit' },
      ctx(),
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'ACCT-008', severity: 'warning' })
  })

  it('rejects an unknown statement section', () => {
    const issues = validateAccountDraft(
      { code: '1001', name: 'Cash', type: 'asset', statementSection: 'not_a_section' },
      ctx(),
    )
    expect(issues.map((i) => i.code)).toContain('CLASSIFICATION-UNKNOWN')
  })

  it('rejects a section/statement mismatch', () => {
    const issues = validateAccountDraft(
      {
        code: '4001',
        name: 'Sales',
        type: 'income',
        statementSection: 'income',
        financialStatement: 'balance-sheet',
      },
      ctx(),
    )
    expect(issues.map((i) => i.code)).toContain('CLASSIFICATION-STATEMENT')
  })

  it('warns when a section is unusual for the account type', () => {
    const issues = validateAccountDraft(
      { code: '1001', name: 'Cash', type: 'liability', statementSection: 'current_asset' },
      ctx(),
    )
    expect(issues.map((i) => i.code)).toContain('CLASSIFICATION-TYPE')
  })
})

describe('lockedFieldsFor', () => {
  it('uses server-provided protected fields', () => {
    const locked = lockedFieldsFor({ id: 1 }, { protectedFields: ['code'] })
    expect(locked.has('code')).toBe(true)
    expect(locked.has('name')).toBe(false)
  })

  it('locks identity fields when the account has activity', () => {
    const locked = lockedFieldsFor({ id: 1 }, { hasActivity: true })
    for (const field of IDENTITY_FIELDS) expect(locked.has(field)).toBe(true)
    expect(locked.has('name')).toBe(false)
  })

  it('locks identity fields for system accounts', () => {
    const locked = lockedFieldsFor({ id: 1 }, { isSystem: true })
    expect(locked.has('code')).toBe(true)
    expect(locked.has('postingAllowed')).toBe(true)
  })

  it('locks nothing for an unclassified new account', () => {
    expect(lockedFieldsFor(null, {}).size).toBe(0)
  })
})

// Keep the taxonomy type referenced so consumers importing it stay in sync.
export type _Taxonomy = CoaTaxonomy
