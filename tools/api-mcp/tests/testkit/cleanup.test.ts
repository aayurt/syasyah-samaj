import { afterAll, describe, expect, it } from 'vitest'
import type { AppClient } from '../../src/http/client.js'
import { forgetEntry, registerCreated } from '../../src/state/registry.js'
import {
  CLEANUP_DELETE_ORDER,
  GLOBAL_COLLECTIONS,
  TENANT_COLLECTIONS,
  evaluateCleanupEligibility,
  evaluateExecutionGuards,
  nonEmptyCounts,
  totalRecords,
} from '../../src/testkit/cleanup-plan.js'
import { testkit } from '../../src/testkit/index.js'

const REGISTERED_ID = '920'
const UNREGISTERED_ID = '921'
const RUN_ID = 'unit-test-run-abc123'

registerCreated({
  kind: 'organization',
  id: REGISTERED_ID,
  runId: RUN_ID,
  label: 'MCP-TEST Fake Registered Org',
  tenantId: REGISTERED_ID,
})

afterAll(() => {
  forgetEntry('organization', REGISTERED_ID)
})

/** Minimal AppClient stand-in: records nothing, seeds no state, touches no DB. */
class FakeClient {
  counts: Record<string, number> = { documents: 2, 'gl-accounts': 17 }
  tenants: Record<string, Record<string, unknown> | null> = {
    [REGISTERED_ID]: { id: Number(REGISTERED_ID), name: 'MCP-TEST Fake Registered Org', code: 'MCP-TEST-REG' },
    [UNREGISTERED_ID]: { id: Number(UNREGISTERED_ID), name: 'MCP-TEST Fake Unregistered Org', code: 'MCP-TEST-UNREG' },
  }
  async ensureSystemSession(): Promise<void> {
    /* no session needed */
  }
  async get(path: string): Promise<{ data: unknown }> {
    if (path.startsWith('/tenants/')) {
      const id = path.split('/').filter(Boolean)[1] ?? ''
      return { data: this.tenants[id] ?? null }
    }
    const collection = path.replace(/^\//, '')
    // Live Payload returns totalDocs at the top level of the list response.
    return { data: { docs: [], totalDocs: this.counts[collection] ?? 0 } }
  }
  async find(): Promise<unknown[]> {
    return []
  }
  async listAll(): Promise<unknown[]> {
    return []
  }
}

function fakeClient(): AppClient {
  return new FakeClient() as unknown as AppClient
}

describe('cleanup plan ordering and counters', () => {
  it('deletes in dependency order and keeps the global collection out of it', () => {
    expect(CLEANUP_DELETE_ORDER).toEqual([...TENANT_COLLECTIONS])
    expect(CLEANUP_DELETE_ORDER.indexOf('documents')).toBeLessThan(
      CLEANUP_DELETE_ORDER.indexOf('journal-entries'),
    )
    expect(CLEANUP_DELETE_ORDER.indexOf('journal-entries')).toBeLessThan(
      CLEANUP_DELETE_ORDER.indexOf('opening-balances'),
    )
    expect(CLEANUP_DELETE_ORDER.indexOf('gl-accounts')).toBeLessThan(
      CLEANUP_DELETE_ORDER.indexOf('account-groups'),
    )
    expect(CLEANUP_DELETE_ORDER.indexOf('account-groups')).toBeLessThan(
      CLEANUP_DELETE_ORDER.indexOf('fiscal-years'),
    )
    expect(GLOBAL_COLLECTIONS.has('membership-types')).toBe(true)
    expect(CLEANUP_DELETE_ORDER).not.toContain('tenants')
  })

  it('sums only positive, finite counts', () => {
    expect(totalRecords([{ docs: 2 }, { docs: 0 }, { docs: -1 }, { docs: Number.NaN }])).toBe(2)
    expect(totalRecords([])).toBe(0)
    expect(nonEmptyCounts([{ collection: 'a', docs: 1 }, { collection: 'b', docs: 0 }])).toEqual([
      { collection: 'a', docs: 1 },
    ])
  })
})

describe('evaluateCleanupEligibility', () => {
  const registryOrgs = [{ tenantId: REGISTERED_ID, runId: RUN_ID }]

  it('allows a registered, marked organisation', () => {
    expect(
      evaluateCleanupEligibility({
        tenantId: REGISTERED_ID,
        tenantFound: true,
        tenantName: 'MCP-TEST Fake Registered Org',
        tenantCode: 'MCP-TEST-REG',
        registryOrgs,
      }),
    ).toEqual([])
  })

  it('blocks a missing organisation', () => {
    const reasons = evaluateCleanupEligibility({
      tenantId: '999',
      tenantFound: false,
      registryOrgs,
    })
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toContain('not found')
  })

  it('blocks an unregistered organisation', () => {
    const reasons = evaluateCleanupEligibility({
      tenantId: UNREGISTERED_ID,
      tenantFound: true,
      tenantName: 'MCP-TEST Fake Unregistered Org',
      tenantCode: 'MCP-TEST-UNREG',
      registryOrgs,
    })
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toContain('not registered')
  })

  it('blocks an unmarked organisation even when it is registered', () => {
    const reasons = evaluateCleanupEligibility({
      tenantId: REGISTERED_ID,
      tenantFound: true,
      tenantName: 'Production Company',
      tenantCode: 'PROD-1',
      registryOrgs,
    })
    expect(reasons.some((reason) => reason.includes('does not contain the test marker'))).toBe(true)
  })

  it('enforces the requested run id', () => {
    const wrong = evaluateCleanupEligibility({
      tenantId: REGISTERED_ID,
      tenantFound: true,
      tenantName: 'MCP-TEST Fake Registered Org',
      registryOrgs,
      requestedRunId: 'some-other-run',
    })
    expect(wrong.some((reason) => reason.includes('not the requested run'))).toBe(true)

    expect(
      evaluateCleanupEligibility({
        tenantId: REGISTERED_ID,
        tenantFound: true,
        tenantName: 'MCP-TEST Fake Registered Org',
        registryOrgs,
        requestedRunId: RUN_ID,
      }),
    ).toEqual([])
  })

  it('refuses to orphan unregistered or unmarked sub-companies', () => {
    const reasons = evaluateCleanupEligibility({
      tenantId: REGISTERED_ID,
      tenantFound: true,
      tenantName: 'MCP-TEST Fake Registered Org',
      registryOrgs,
      children: [
        { id: '930', registered: false, marked: true },
        { id: '931', registered: true, marked: false, name: 'Sub', code: 'SUB' },
      ],
    })
    expect(reasons).toHaveLength(2)
    expect(reasons[0]).toContain('930')
    expect(reasons[1]).toContain('931')
  })
})

describe('evaluateExecutionGuards', () => {
  const allowAll = {
    execute: true,
    environment: 'test',
    allowDestructive: true,
    allowCleanupExecute: true,
    organizationCount: 1,
    maxOrgs: 5,
  }

  it('always allows a dry run', () => {
    expect(
      evaluateExecutionGuards({ ...allowAll, execute: false, allowDestructive: false, allowCleanupExecute: false }),
    ).toEqual({ allowed: true, dryRun: true, reasons: [] })
  })

  it('allows execution when every gate is open', () => {
    expect(evaluateExecutionGuards(allowAll)).toEqual({ allowed: true, dryRun: false, reasons: [] })
  })

  it('blocks production unconditionally', () => {
    const result = evaluateExecutionGuards({ ...allowAll, environment: 'production' })
    expect(result.allowed).toBe(false)
    expect(result.reasons.join(' ')).toContain('production')
  })

  it('requires both destructive flags', () => {
    const noDestructive = evaluateExecutionGuards({ ...allowAll, allowDestructive: false })
    expect(noDestructive.allowed).toBe(false)
    expect(noDestructive.reasons.join(' ')).toContain('API_MCP_ALLOW_DESTRUCTIVE')

    const noCleanup = evaluateExecutionGuards({ ...allowAll, allowCleanupExecute: false })
    expect(noCleanup.allowed).toBe(false)
    expect(noCleanup.reasons.join(' ')).toContain('API_MCP_CLEANUP_EXECUTE')
  })

  it('enforces the maxOrgs cap', () => {
    const result = evaluateExecutionGuards({ ...allowAll, organizationCount: 6, maxOrgs: 5 })
    expect(result.allowed).toBe(false)
    expect(result.reasons.join(' ')).toContain('exceeding the cap')
  })
})

describe('previewCleanup', () => {
  it('previews a registered test organisation without deleting anything', async () => {
    const plan = await testkit.previewCleanup(fakeClient(), { tenantId: REGISTERED_ID })
    expect(plan.tenantId).toBe(REGISTERED_ID)
    expect(plan.organizationName).toBe('MCP-TEST Fake Registered Org')
    expect(plan.dryRun).toBe(true)
    expect(plan.eligible).toBe(true)
    expect(plan.blockedReasons).toEqual([])
    expect(plan.counts).toHaveLength(TENANT_COLLECTIONS.length)
    expect(plan.counts.find((entry) => entry.collection === 'documents')?.docs).toBe(2)
    expect(plan.totalRecords).toBe(19)
    expect(plan.counts.every((entry) => entry.deleted === undefined)).toBe(true)
    expect(plan.notes.some((note) => note.toLowerCase().includes('dry-run'))).toBe(true)
    expect(plan.notes.some((note) => note.includes('membership-types'))).toBe(true)
  })

  it('reports blocked reasons and zero counts for an unregistered organisation', async () => {
    const plan = await testkit.previewCleanup(fakeClient(), { tenantId: UNREGISTERED_ID })
    expect(plan.dryRun).toBe(true)
    expect(plan.eligible).toBe(false)
    expect(plan.blockedReasons.length).toBeGreaterThan(0)
    expect(plan.totalRecords).toBe(0)
    expect(plan.counts.every((entry) => entry.docs === 0)).toBe(true)
  })

  it('refuses to preview an organisation that does not exist', async () => {
    const plan = await testkit.previewCleanup(fakeClient(), { tenantId: '999999' })
    expect(plan.eligible).toBe(false)
    expect(plan.blockedReasons[0]).toContain('not found')
    expect(plan.totalRecords).toBe(0)
  })
})

describe('baselineSpec / listBaselines', () => {
  it('describes each known kind', () => {
    for (const kind of [
      'normal-business',
      'non-profit',
      'vat-registered',
      'non-vat',
      'inventory-enabled',
      'inventory-disabled',
    ] as const) {
      const spec = testkit.baselineSpec(kind)
      expect(spec.name.length).toBeGreaterThan(0)
      expect(typeof spec.vatEnabled).toBe('boolean')
      expect(typeof spec.isNonProfit).toBe('boolean')
    }
  })

  it('throws for unknown kinds', () => {
    expect(() => testkit.baselineSpec('nope' as never)).toThrow(/Unknown baseline kind/)
  })

  it('listBaselines returns persisted baseline results', () => {
    expect(Array.isArray(testkit.listBaselines())).toBe(true)
  })
})
