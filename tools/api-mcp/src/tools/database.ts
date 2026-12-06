/**
 * Read-only database integrity inspection tools. They expose what actually
 * landed in PostgreSQL (or SQLite), independently of the API.
 */

import { z } from 'zod'

import { ok, type CheckResult, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { dbInspector } from '../db/index.js'
import { requireId, requireString } from './shared.js'

export function registerDatabaseTools(server: ToolRegister): void {
  server(
    {
      name: 'describe_database_target',
      title: 'Describe database target',
      description: 'Report which database the inspector is reading (host/db redacted), whether it is reachable and read-only.',
      inputSchema: {},
      readOnly: true,
    },
    async (): Promise<ToolResponse<Record<string, unknown>>> => {
      const target = dbInspector.describeTarget()
      return ok('describe_database_target', { target }, {
        checks: [
          {
            name: 'DB-REACHABLE',
            passed: target.reachable,
            expected: 'database reachable',
            actual: target.reachable ? 'reachable' : target.error,
            severity: 'high',
          },
          {
            name: 'DB-READ-ONLY',
            passed: target.readOnly,
            expected: 'inspector cannot write',
            actual: target.readOnly,
            severity: 'critical',
          },
        ],
      })
    },
  )

  server(
    {
      name: 'inspect_database_integrity',
      title: 'Inspect database integrity',
      description:
        'Run read-only integrity checks directly against the database: orphaned journal lines, unbalanced entries, cross-tenant references, broken document links, duplicate numbers. Never writes or repairs.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]).optional(),
        checks: z.array(z.string()).optional().describe('Check codes to run (see list_integrity_checks)'),
        sampleLimit: z.number().int().min(1).max(20).optional(),
        strictTenantScope: z.boolean().optional().describe('Limit every query to the tenant where a tenant column exists'),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : undefined
      const report = await dbInspector.inspectIntegrity({
        tenantId,
        checks: args.checks,
        sampleLimit: args.sampleLimit,
        strictTenantScope: args.strictTenantScope,
      })
      const checks: CheckResult[] = report.checks.map((issue) => ({
        name: `DB-${issue.code}`,
        passed: issue.passed,
        expected: issue.description,
        actual: issue.passed ? 'no violations' : `${issue.count} violation(s)`,
        severity: issue.severity,
        note: issue.remediation,
      }))
      checks.push({
        name: 'DB-INSPECTION-READ-ONLY',
        passed: report.readOnly,
        expected: 'read-only inspection',
        actual: report.readOnly,
        severity: 'critical',
      })
      return ok(
        'inspect_database_integrity',
        {
          target: report.target,
          tenantId: report.tenantId,
          checks: report.checks,
          summary: report.summary,
          warnings: report.warnings,
          generatedAt: report.generatedAt,
        },
        { checks },
      )
    },
  )

  server(
    {
      name: 'inspect_database_record',
      title: 'Inspect a database record',
      description: 'Fetch one record and its related rows directly from the database and report orphaned references.',
      inputSchema: {
        collection: z.string().describe('Collection/table name, e.g. journal-entries'),
        id: z.union([z.string(), z.number()]),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const collection = requireString(args.collection, 'collection')
      const id = requireId(args.id, 'id')
      const inspection = await dbInspector.inspectRecord(collection, id)
      const orphaned = inspection.orphanReferences.filter((reference) => !reference.exists)
      return ok(
        'inspect_database_record',
        inspection as unknown as Record<string, unknown>,
        {
          checks: [
            {
              name: 'DB-RECORD-FOUND',
              passed: inspection.found,
              expected: `${collection}/${id} exists`,
              actual: inspection.found,
              severity: 'high',
            },
            {
              name: 'DB-REFERENCES-RESOLVE',
              passed: orphaned.length === 0,
              expected: 'all foreign references resolve',
              actual: orphaned,
              severity: 'critical',
            },
          ],
        },
      )
    },
  )

  server(
    {
      name: 'list_integrity_checks',
      title: 'List integrity checks',
      description: 'List the available read-only database integrity checks and their severities.',
      inputSchema: {},
      readOnly: true,
    },
    async (): Promise<ToolResponse<Record<string, unknown>>> => {
      const checks = dbInspector.listChecks()
      return ok('list_integrity_checks', { checks, count: checks.length })
    },
  )
}
