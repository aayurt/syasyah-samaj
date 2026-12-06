import { describe, expect, it } from 'vitest'
import {
  BASELINE_KINDS,
  BASELINE_SPECS,
  TEST_ADMIN_PASSWORD,
  baselineAdminEmail,
  baselineAdminName,
  baselineCode,
  baselineName,
  baselineSlug,
  clampName,
  compactRunId,
  idString,
  isBaselineKind,
  isTestOrganization,
  traceToken,
} from '../../src/testkit/spec.js'

const RUN_ID = 'baseline-20260101120000-abc123'
const PREFIX = 'MCP-TEST'

describe('baseline specs', () => {
  it('covers all six required baseline kinds', () => {
    expect(BASELINE_KINDS).toHaveLength(6)
    expect(new Set(BASELINE_KINDS).size).toBe(6)
    expect(BASELINE_KINDS).toEqual([
      'normal-business',
      'non-profit',
      'vat-registered',
      'non-vat',
      'inventory-enabled',
      'inventory-disabled',
    ])
  })

  it('encodes the requested VAT / non-profit / inventory differences', () => {
    expect(BASELINE_SPECS['normal-business'].vatEnabled).toBe(true)
    expect(BASELINE_SPECS['non-vat'].vatEnabled).toBe(false)
    expect(BASELINE_SPECS['vat-registered'].vatEnabled).toBe(true)
    expect(BASELINE_SPECS['vat-registered'].isNonProfit).toBe(true)
    expect(BASELINE_SPECS['inventory-enabled'].modules.inventory).toBe(true)
    expect(BASELINE_SPECS['inventory-disabled'].modules.inventory).toBe(false)
    expect(BASELINE_SPECS['inventory-enabled'].modules.sales).toBe(true)
    expect(BASELINE_SPECS['inventory-enabled'].modules.purchases).toBe(true)
  })

  it('only accepts known kinds', () => {
    expect(isBaselineKind('normal-business')).toBe(true)
    for (const kind of BASELINE_KINDS) expect(isBaselineKind(kind)).toBe(true)
    expect(isBaselineKind('unknown')).toBe(false)
    expect(isBaselineKind(42)).toBe(false)
    expect(isBaselineKind(undefined)).toBe(false)
  })
})

describe('deterministic naming', () => {
  it('produces identical names/codes/slugs/emails for the same run id', () => {
    expect(baselineName('normal-business', RUN_ID, PREFIX)).toBe(
      baselineName('normal-business', RUN_ID, PREFIX),
    )
    expect(baselineCode('normal-business', RUN_ID, PREFIX)).toBe(
      baselineCode('normal-business', RUN_ID, PREFIX),
    )
    expect(baselineSlug('normal-business', RUN_ID)).toBe(baselineSlug('normal-business', RUN_ID))
    expect(baselineAdminEmail(RUN_ID)).toBe(baselineAdminEmail(RUN_ID))
  })

  it('changes every identifier when the run id changes', () => {
    const other = 'baseline-20260101120000-zzz999'
    expect(baselineName('normal-business', RUN_ID, PREFIX)).not.toBe(baselineName('normal-business', other, PREFIX))
    expect(baselineCode('normal-business', RUN_ID, PREFIX)).not.toBe(baselineCode('normal-business', other, PREFIX))
    expect(baselineSlug('normal-business', RUN_ID)).not.toBe(baselineSlug('normal-business', other))
    expect(baselineAdminEmail(RUN_ID)).not.toBe(baselineAdminEmail(other))
  })

  it('always embeds the test marker so cleanup can prove provenance', () => {
    for (const kind of BASELINE_KINDS) {
      const name = baselineName(kind, RUN_ID, PREFIX)
      const code = baselineCode(kind, RUN_ID, PREFIX)
      expect(name.startsWith(PREFIX)).toBe(true)
      expect(code.toUpperCase()).toContain('MCP-TEST')
      expect(isTestOrganization({ name }, PREFIX)).toBe(true)
      expect(isTestOrganization({ code }, PREFIX)).toBe(true)
    }
  })

  it('keeps the run token in the name so two runs cannot collide', () => {
    const compact = compactRunId(RUN_ID)
    const name = baselineName('normal-business', RUN_ID, PREFIX)
    const slug = baselineSlug('normal-business', RUN_ID)
    expect(name).toContain(compact)
    expect(slug).toContain(compact)
    expect(traceToken(RUN_ID)).toBe(compact)
  })

  it('appends an optional suffix in a url-safe form', () => {
    const suffix = 'Retry #2'
    const withSuffix = baselineName('normal-business', RUN_ID, PREFIX, suffix)
    expect(withSuffix).toContain('retry-2')
    expect(baselineAdminEmail(RUN_ID, suffix)).toContain('retry-2')
    expect(baselineSlug('normal-business', RUN_ID, suffix)).toMatch(/^[a-z0-9-]+$/)
  })

  it('produces url-safe slugs, emails and bounded names', () => {
    for (const kind of BASELINE_KINDS) {
      expect(baselineSlug(kind, RUN_ID)).toMatch(/^[a-z0-9-]+$/)
    }
    expect(baselineAdminEmail(RUN_ID)).toMatch(/^[^@\s]+@example\.test$/)
    // user emails are globally unique, so the kind must be part of the address
    const np = baselineAdminEmail(RUN_ID, undefined, 'non-profit')
    const nv = baselineAdminEmail(RUN_ID, undefined, 'non-vat')
    expect(np).toContain('non-profit')
    expect(np).not.toBe(nv)
    expect(clampName('x'.repeat(500)).length).toBe(160)
    expect(baselineAdminName('normal-business', RUN_ID)).toContain('Normal Business')
  })

  it('uses the documented test password constant', () => {
    expect(TEST_ADMIN_PASSWORD.length).toBeGreaterThanOrEqual(8)
  })
})

describe('helpers', () => {
  it('idString normalises numbers, strings and populated docs', () => {
    expect(idString(12)).toBe('12')
    expect(idString('12')).toBe('12')
    expect(idString({ id: 12 })).toBe('12')
    expect(idString(null)).toBeNull()
    expect(idString(undefined)).toBeNull()
    expect(idString('')).toBeNull()
    expect(idString({})).toBeNull()
  })

  it('isTestOrganization is case-insensitive and checks name or code', () => {
    expect(isTestOrganization({ name: 'mcp-test something' }, 'MCP-TEST')).toBe(true)
    expect(isTestOrganization({ code: 'MCP-TEST-AB' }, 'MCP-TEST')).toBe(true)
    expect(isTestOrganization({ name: 'Production Co' }, 'MCP-TEST')).toBe(false)
    expect(isTestOrganization(null, 'MCP-TEST')).toBe(false)
  })
})
