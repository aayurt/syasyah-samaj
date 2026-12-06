import { afterAll, describe, expect, it } from 'vitest'
import { dbInspector } from '../../src/db/index.js'
import { CHECK_CODES } from '../../src/db/schema.js'

const target = dbInspector.describeTarget()
const targetAtStart = JSON.stringify(target)

afterAll(() => {
  // describeTarget must be side-effect free for callers: repeated calls give the
  // same shape (reachability may change, but kind/target may not).
  const again = dbInspector.describeTarget()
  expect(again.kind).toBe(target.kind)
  expect(again.target).toBe(target.target)
  expect(JSON.parse(targetAtStart).target).toBe(again.target)
})

describe('describeTarget', () => {
  it('returns a contract-shaped, read-only target', () => {
    expect(['postgres', 'sqlite', 'mysql', 'none']).toContain(target.kind)
    expect(typeof target.target).toBe('string')
    expect(typeof target.reachable).toBe('boolean')
    expect(target.readOnly).toBe(true)
    expect(target.error === null || typeof target.error === 'string').toBe(true)
  })

  it('never leaks credentials in the target string', () => {
    expect(target.target).not.toContain('@')
    expect(target.target.toLowerCase()).not.toContain('password')
    expect(target.target.toLowerCase()).not.toContain('postgres:postgres')
  })

  it('resolves the configured local Postgres target', () => {
    // The workspace .env points at the local Docker Postgres on localhost:5433.
    expect(target.kind).toBe('postgres')
    expect(target.target).toMatch(/^[^@/\s]+:\d+\/[^@/\s]+$/)
  })
})

describe('listChecks', () => {
  it('lists every integrity check with metadata', () => {
    const checks = dbInspector.listChecks()
    expect(checks.map((check) => check.code)).toEqual(CHECK_CODES)
    for (const check of checks) {
      expect(check.name.length).toBeGreaterThan(0)
      expect(check.description.length).toBeGreaterThan(10)
      expect(['critical', 'high', 'medium', 'low']).toContain(check.severity)
    }
  })
})

describe('describeTarget is synchronous', () => {
  it('returns a plain object (not a promise)', () => {
    const value = dbInspector.describeTarget()
    expect(value).not.toBeInstanceOf(Promise)
    expect(typeof value).toBe('object')
  })
})

// Live read-only inspection. Skipped when the configured database is unreachable
// so the unit suite still passes on machines without Docker Postgres running.
describe.skipIf(target.kind !== 'postgres' || !target.reachable)('inspectIntegrity (live, read-only)', () => {
  it('runs the requested checks inside a read-only report', async () => {
    const report = await dbInspector.inspectIntegrity({
      checks: ['JE-UNBALANCED', 'FK-JOURNAL-TENANT', 'TENANT-CHILD-ORPHAN'],
      sampleLimit: 2,
    })
    expect(report.readOnly).toBe(true)
    expect(report.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(report.checks.map((check) => check.code)).toEqual([
      'FK-JOURNAL-TENANT',
      'JE-UNBALANCED',
      'TENANT-CHILD-ORPHAN',
    ])
    expect(report.summary.total).toBe(3)
    for (const check of report.checks) {
      expect(check.passed).toBe(check.count === 0)
    }
    expect(Array.isArray(report.warnings)).toBe(true)
  })

  it('filters by tenant id and records the scope in the report', async () => {
    const report = await dbInspector.inspectIntegrity({ checks: ['JE-UNBALANCED'], tenantId: '1' })
    expect(report.tenantId).toBe('1')
    expect(report.checks).toHaveLength(1)
  })

  it('reports unknown check codes as warnings without crashing', async () => {
    const report = await dbInspector.inspectIntegrity({ checks: ['JE-UNBALANCED', 'NOT-A-CHECK'] })
    expect(report.checks.map((check) => check.code)).toEqual(['JE-UNBALANCED'])
    expect(report.warnings.join(' ')).toContain('NOT-A-CHECK')
  })

  it('runs the full catalogue and returns a consistent summary', async () => {
    const report = await dbInspector.inspectIntegrity({ sampleLimit: 1 })
    expect(report.checks).toHaveLength(CHECK_CODES.length)
    expect(report.summary.total).toBe(CHECK_CODES.length)
    expect(report.summary.failed).toBe(report.checks.filter((check) => !check.passed).length)
    const failedBySeverity = report.checks.filter((check) => !check.passed)
    expect(report.summary.critical).toBe(failedBySeverity.filter((check) => check.severity === 'critical').length)
  })

  it('inspects a known record and reports missing ids gracefully', async () => {
    const found = await dbInspector.inspectRecord('tenants', '1')
    expect(found.collection).toBe('tenants')
    expect(found.id).toBe('1')
    expect(typeof found.found).toBe('boolean')
    if (found.found) {
      expect(found.row).toBeTypeOf('object')
      expect(found.orphanReferences).toEqual([])
    }

    const missing = await dbInspector.inspectRecord('tenants', '999999999')
    expect(missing.found).toBe(false)
    expect(missing.warnings.length).toBeGreaterThan(0)
  })

  it('degrades gracefully for an unknown collection', async () => {
    const result = await dbInspector.inspectRecord('does-not-exist', '1')
    expect(result.found).toBe(false)
    expect(result.warnings.join(' ')).toContain('No table found')
  })
})
