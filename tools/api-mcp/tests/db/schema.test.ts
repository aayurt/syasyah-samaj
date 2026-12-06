import { describe, expect, it } from 'vitest'
import {
  CHECKS,
  CHECK_CODES,
  checkMetadata,
  hasColumns,
  isSafeIdentifier,
  quoteIdent,
  resolveColumn,
  resolveTable,
  selectChecks,
  summarizeChecks,
  tableCandidates,
  type SchemaMap,
} from '../../src/db/schema.js'
import { resolveSchema } from '../../src/db/index.js'

function buildSchema(): SchemaMap {
  return new Map<string, Set<string>>([
    ['tenants', new Set(['id', 'name', 'code', 'parent_id'])],
    ['journal_entries', new Set(['id', 'tenant_id', 'status', 'date', 'fiscal_year_id', 'posted_at'])],
    ['journal_entries_lines', new Set(['id', '_parent_id', 'account_id', 'debit', 'credit'])],
    ['documents', new Set(['id', 'tenant_id', 'status', 'doc_type', 'number', 'journal_entry_id'])],
    ['gl_accounts', new Set(['id', 'tenant_id', 'code', 'name', 'deleted_at'])],
    ['fiscal_years', new Set(['id', 'tenant_id', 'start_date', 'end_date'])],
    ['opening_balances', new Set(['id', 'tenant_id', 'status', 'posted_journal_entry_id'])],
    ['stock_movements', new Set(['id', 'tenant_id', 'item_id'])],
    ['items', new Set(['id', 'tenant_id'])],
    ['users', new Set(['id', 'email'])],
    ['users_tenants', new Set(['id', '_parent_id', 'tenant_id'])],
    ['audit_logs', new Set(['id', 'entity_type', 'entity_id'])],
  ])
}

describe('check catalogue', () => {
  it('exposes all 15 contract checks in a stable order', () => {
    expect(CHECK_CODES).toEqual([
      'FK-JOURNAL-LINE-ACCOUNT',
      'FK-JOURNAL-TENANT',
      'FK-JOURNAL-FY',
      'JE-UNBALANCED',
      'JE-DUPLICATE-POSTING',
      'JE-VOID-REVERSAL',
      'JE-DRAFT-LEAK',
      'DOC-POSTED-NO-JE',
      'DOC-TENANT-MISMATCH',
      'DOC-DUPLICATE-VOUCHER',
      'OB-POSTED-NO-JE',
      'STOCK-ORPHAN-ITEM',
      'USER-ORPHAN-TENANT',
      'TENANT-CHILD-ORPHAN',
      'AUDIT-MISSING',
    ])
    expect(new Set(CHECK_CODES).size).toBe(CHECK_CODES.length)
  })

  it('documents every check with name, description, severity and remediation', () => {
    for (const check of CHECKS) {
      expect(check.name.length).toBeGreaterThan(0)
      expect(check.description.length).toBeGreaterThan(10)
      expect(['critical', 'high', 'medium', 'low']).toContain(check.severity)
      expect(check.remediation.length).toBeGreaterThan(10)
    }
  })

  it('selects a subset by code and reports unknown codes', () => {
    const { selected, unknown } = selectChecks(['je-unbalanced', 'doc-tenant-mismatch', 'nope'])
    expect(selected.map((check) => check.code)).toEqual(['JE-UNBALANCED', 'DOC-TENANT-MISMATCH'])
    expect(unknown).toEqual(['NOPE'])
    expect(selectChecks(undefined).selected).toHaveLength(CHECKS.length)
    expect(selectChecks([]).selected).toHaveLength(CHECKS.length)
  })

  it('looks metadata up by code', () => {
    expect(checkMetadata('JE-UNBALANCED')?.severity).toBe('critical')
    expect(checkMetadata('missing')).toBeNull()
  })
})

describe('severity summary', () => {
  it('counts failed checks per severity', () => {
    const summary = summarizeChecks([
      { code: 'A', name: 'a', passed: false, severity: 'critical', count: 1, description: '' },
      { code: 'B', name: 'b', passed: false, severity: 'high', count: 2, description: '' },
      { code: 'C', name: 'c', passed: false, severity: 'medium', count: 0, description: '' },
      { code: 'D', name: 'd', passed: false, severity: 'low', count: 0, description: '' },
      { code: 'E', name: 'e', passed: true, severity: 'critical', count: 0, description: '' },
    ])
    expect(summary).toEqual({ total: 5, failed: 4, critical: 1, high: 1, medium: 1, low: 1 })
  })
})

describe('identifier safety', () => {
  it('quotes only simple snake_case identifiers', () => {
    expect(quoteIdent('journal_entries')).toBe('"journal_entries"')
    expect(isSafeIdentifier('journal_entries')).toBe(true)
    expect(isSafeIdentifier('Journal_Entries')).toBe(false)
    expect(isSafeIdentifier('journal_entries; drop table users')).toBe(false)
    expect(isSafeIdentifier('1bad')).toBe(false)
  })

  it('refuses to quote anything that is not a plain identifier', () => {
    expect(() => quoteIdent('users; DROP TABLE users')).toThrow(/unsafe SQL identifier/)
    expect(() => quoteIdent('users" --')).toThrow(/unsafe SQL identifier/)
    expect(() => quoteIdent('')).toThrow(/unsafe SQL identifier/)
  })
})

describe('schema resolution', () => {
  it('resolves the first available table candidate', () => {
    const schema = buildSchema()
    expect(resolveTable(schema, ['gl_accounts', 'accounts'])).toBe('gl_accounts')
    expect(resolveTable(schema, ['accounts', 'coa'])).toBeNull()
    expect(resolveColumn(schema, 'journal_entries', ['status', 'state'])).toBe('status')
    expect(resolveColumn(schema, 'journal_entries', ['missing'])).toBeNull()
    expect(resolveColumn(schema, null, ['id'])).toBeNull()
  })

  it('verifies column presence', () => {
    const schema = buildSchema()
    expect(hasColumns(schema, 'journal_entries', ['status', 'posted_at'])).toBe(true)
    expect(hasColumns(schema, 'journal_entries', ['status', 'nope'])).toBe(false)
    expect(hasColumns(schema, null, ['status'])).toBe(false)
  })

  it('maps collection slugs to snake_case table candidates', () => {
    expect(tableCandidates('journal-entries')).toEqual(['journal_entries', 'journal-entries'])
    expect(tableCandidates('gl-accounts')).toContain('gl_accounts')
  })

  it('resolves logical tables from the introspected schema', () => {
    const resolved = resolveSchema(buildSchema())
    expect(resolved.tenants).toBe('tenants')
    expect(resolved.journalEntries).toBe('journal_entries')
    expect(resolved.journalLines).toBe('journal_entries_lines')
    expect(resolved.accounts).toBe('gl_accounts')
    expect(resolved.documents).toBe('documents')
    expect(resolved.openingBalances).toBe('opening_balances')
    expect(resolved.warnings).toEqual([])
  })

  it('finds lines when the db names them differently', () => {
    const schema = buildSchema()
    schema.delete('journal_entries_lines')
    schema.set('journal_entries_line_items', new Set(['id', '_parent_id', 'debit', 'credit']))
    const resolved = resolveSchema(schema)
    expect(resolved.journalLines).toBe('journal_entries_line_items')
  })

  it('reports missing tables as warnings instead of throwing', () => {
    const resolved = resolveSchema(new Map())
    expect(resolved.journalEntries).toBeNull()
    expect(resolved.warnings.length).toBeGreaterThan(0)
    expect(resolved.warnings.join(' ')).toContain('journal_entries')
  })

  it('degrades gracefully when only some tables exist', () => {
    const schema = new Map<string, Set<string>>([['tenants', new Set(['id', 'name'])]])
    const resolved = resolveSchema(schema)
    expect(resolved.tenants).toBe('tenants')
    expect(resolved.journalEntries).toBeNull()
    expect(resolved.warnings.join(' ')).toContain('gl_accounts')
  })
})
