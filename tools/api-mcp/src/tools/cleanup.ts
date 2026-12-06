/**
 * Test-data lifecycle tools: deterministic baselines and safe cleanup.
 *
 * Cleanup follows a strict sequence: preview (dry run) → confirm → execute,
 * and execution additionally requires the destructive flags from config.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { config } from '../config.js'
import { ok, type CheckResult, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { testkit } from '../testkit/index.js'
import type { BaselineKind } from '../testkit/contract.js'
import { assertWritable, ensureSystemSession, requireId } from './shared.js'

const BASELINE_KINDS = [
  'normal-business',
  'non-profit',
  'vat-registered',
  'non-vat',
  'inventory-enabled',
  'inventory-disabled',
] as const

export function registerCleanupTools(server: ToolRegister): void {
  server(
    {
      name: 'list_test_baselines',
      title: 'List test baselines',
      description: 'List the organization profiles the test-data toolkit can provision and the baselines created in this process.',
      inputSchema: {},
      readOnly: true,
    },
    async (): Promise<ToolResponse<Record<string, unknown>>> => {
      const kinds = BASELINE_KINDS.map((kind) => ({ kind, spec: testkit.baselineSpec(kind) }))
      return ok('list_test_baselines', { kinds, created: testkit.listBaselines() })
    },
  )

  server(
    {
      name: 'create_test_baseline',
      title: 'Create test baseline',
      description:
        'Provision a complete, isolated organization profile (chart of accounts, fiscal year, tax types, parties, items, optional opening balances) in one call. Prefer this over manual setup for regression runs.',
      inputSchema: {
        kind: z.enum(BASELINE_KINDS),
        runId: z.string().optional(),
        suffix: z.string().optional(),
        skipOpeningBalances: z.boolean().optional(),
        skipChartOfAccounts: z.boolean().optional(),
        fiscalYear: z
          .object({
            bsYear: z.number().int().optional(),
            startDate: z.string().optional(),
            endDate: z.string().optional(),
          })
          .optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const result = await testkit.createBaseline(api, {
        kind: args.kind as BaselineKind,
        runId: args.runId,
        suffix: args.suffix,
        skipOpeningBalances: args.skipOpeningBalances,
        skipChartOfAccounts: args.skipChartOfAccounts,
        fiscalYear: args.fiscalYear,
      })
      const checks: CheckResult[] = [
        {
          name: 'BASELINE-ORG-CREATED',
          passed: Boolean(result.tenantId),
          expected: 'organization id',
          actual: result.tenantId,
          severity: 'critical',
        },
        {
          name: 'BASELINE-CHART-SEEDED',
          passed: result.seeded.accountCount >= 20,
          expected: '>= 20 accounts',
          actual: result.seeded.accountCount,
          severity: 'critical',
        },
        {
          name: 'BASELINE-FISCAL-YEAR',
          passed: Boolean(result.fiscalYearId),
          expected: 'fiscal year id',
          actual: result.fiscalYearId,
          severity: 'high',
        },
      ]
      return ok('create_test_baseline', result as unknown as Record<string, unknown>, { checks })
    },
  )

  server(
    {
      name: 'preview_cleanup',
      title: 'Preview test-org cleanup',
      description:
        'Dry-run cleanup for one test organization: counts every collection that would be deleted, lists users to detach and blocks real/production organizations. Never deletes anything.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        runId: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const plan = await testkit.previewCleanup(api, { tenantId, runId: args.runId })
      return ok(
        'preview_cleanup',
        plan as unknown as Record<string, unknown>,
        {
          checks: [
            {
              name: 'CLEANUP-DRY-RUN',
              passed: plan.dryRun === true,
              expected: 'dry run',
              actual: plan.dryRun,
              severity: 'critical',
            },
            {
              name: 'CLEANUP-ELIGIBLE',
              passed: plan.eligible,
              expected: 'organization eligible for cleanup',
              actual: plan.eligible ? 'eligible' : plan.blockedReasons,
              severity: 'high',
            },
            {
              name: 'CLEANUP-PREFIX-SAFE',
              passed: Boolean(plan.organizationName?.includes(config.safety.testOrgPrefix)),
              expected: `name contains ${config.safety.testOrgPrefix}`,
              actual: plan.organizationName,
              severity: 'critical',
            },
          ],
        },
      )
    },
  )

  server(
    {
      name: 'execute_cleanup',
      title: 'Execute test-org cleanup',
      description:
        'Delete one test organization and its records. Requires API_MCP_ENV=test, API_MCP_ALLOW_DESTRUCTIVE=1 and API_MCP_CLEANUP_EXECUTE=1, plus confirm=true. Refuses organizations that do not carry the test prefix.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        runId: z.string().optional(),
        confirm: z.literal(true).describe('Explicit confirmation that records will be deleted'),
        maxOrgs: z.number().int().min(1).max(20).optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      if (!config.safety.allowDestructive || !config.safety.allowCleanupExecute) {
        throw new Error(
          'Cleanup execution is disabled. Set API_MCP_ENV=test, API_MCP_ALLOW_DESTRUCTIVE=1 and API_MCP_CLEANUP_EXECUTE=1 to enable it.',
        )
      }
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const before = await testkit.previewCleanup(api, { tenantId, runId: args.runId })
      if (!before.eligible) {
        return ok('execute_cleanup', { executed: false, plan: before, reason: before.blockedReasons }, {
          checks: [
            {
              name: 'CLEANUP-REFUSED',
              passed: false,
              expected: 'eligible organization',
              actual: before.blockedReasons,
              severity: 'critical',
            },
          ],
        })
      }
      const plan = await testkit.cleanupOrganization(api, {
        tenantId,
        runId: args.runId,
        execute: true,
        maxOrgs: args.maxOrgs,
      })
      return ok(
        'execute_cleanup',
        { executed: plan.dryRun === false, plan } as unknown as Record<string, unknown>,
        {
          checks: [
            {
              name: 'CLEANUP-EXECUTED',
              passed: plan.dryRun === false,
              expected: 'records deleted',
              actual: plan.dryRun ? 'dry run only' : 'deleted',
              severity: 'high',
            },
          ],
        },
      )
    },
  )
}
