/**
 * Test execution and reporting tools. This is how an AI agent runs the backend
 * regression suites and gets structured, evidence-bearing results.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

import { reportsDir } from '../utils/fs.js'
import { ok, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { ensureSystemSession } from './shared.js'
import { runSuite, suites } from '../runner/index.js'
import type { RunReport } from '../runner/types.js'

function readReport(runId: string): RunReport | null {
  const path = join(reportsDir(), runId, 'report.json')
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as RunReport
  } catch {
    return null
  }
}

function listRunIds(): string[] {
  const dir = reportsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

export function registerTestingTools(server: ToolRegister): void {
  server(
    {
      name: 'list_test_suites',
      title: 'List test suites',
      description: 'List the executable backend regression suites and the scenarios they contain.',
      inputSchema: {},
      readOnly: true,
    },
    async (): Promise<ToolResponse<Record<string, unknown>>> => {
      const list = suites().map((suite) => ({
        id: suite.id,
        title: suite.title,
        description: suite.description,
        scenarios: suite.scenarios.map((scenario) => ({
          id: scenario.id,
          title: scenario.title,
          tags: scenario.tags,
          timeoutMs: scenario.timeoutMs ?? null,
        })),
      }))
      return ok('list_test_suites', { suites: list })
    },
  )

  server(
    {
      name: 'list_test_scenarios',
      title: 'List test scenarios',
      description: 'List scenarios (optionally for one suite) with their documented expected behaviour.',
      inputSchema: {
        suiteId: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const suite = args.suiteId ? suites().find((entry) => entry.id === args.suiteId) : undefined
      if (args.suiteId && !suite) {
        const available = suites().map((entry) => entry.id)
        throw new Error(`Unknown suite "${args.suiteId}". Available: ${available.join(', ')}`)
      }
      const scenarios = (suite?.scenarios ??
        suites().find((entry) => entry.id === 'full')?.scenarios ??
        []).map((scenario) => ({
        id: scenario.id,
        title: scenario.title,
        description: scenario.description,
        expectedBehaviour: scenario.expectedBehaviour,
        tags: scenario.tags,
        severityFocus: scenario.severityFocus,
      }))
      return ok('list_test_scenarios', { suiteId: suite?.id ?? 'full', scenarios })
    },
  )

  server(
    {
      name: 'run_test_suite',
      title: 'Run backend test suite',
      description:
        'Execute a backend regression suite (or selected scenarios) against the configured environment. Creates isolated MCP-TEST organizations, runs real business workflows, independently validates the accounting, and returns + persists a structured report with run id, checks, records and repro steps.',
      inputSchema: {
        suiteId: z.string().optional().describe('smoke | accounting | security | full (default full)'),
        scenarioIds: z.array(z.string()).optional(),
        runId: z.string().optional(),
        notes: z.array(z.string()).optional(),
        stopOnFailure: z.boolean().optional(),
        timeoutMs: z.number().int().min(10_000).max(3_600_000).optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const report = await runSuite({
        suiteId: args.suiteId,
        scenarioIds: args.scenarioIds,
        runId: args.runId,
        notes: args.notes,
        stopOnFailure: args.stopOnFailure,
        timeoutMs: args.timeoutMs,
      })
      const checks = report.scenarios.flatMap((scenario) =>
        scenario.checks.map((check) => ({
          ...check,
          name: `${scenario.id}:${check.name}`,
        })),
      )
      return ok(
        'run_test_suite',
        {
          runId: report.runId,
          status: report.status,
          suite: report.suite,
          totals: report.totals,
          severityCounts: report.severityCounts,
          durationMs: report.durationMs,
          scenarios: report.scenarios.map((scenario) => ({
            id: scenario.id,
            title: scenario.title,
            status: scenario.status,
            durationMs: scenario.durationMs,
            failure: scenario.failure ?? null,
            notes: scenario.notes,
          })),
          failedChecks: report.scenarios.flatMap((scenario) =>
            scenario.checks
              .filter((check) => !check.passed)
              .map((check) => ({
                scenarioId: scenario.id,
                name: check.name,
                expected: check.expected,
                actual: check.actual,
                severity: check.severity,
              })),
          ),
          artefacts: report.artefacts,
        },
        { checks },
      )
    },
  )

  server(
    {
      name: 'get_run_report',
      title: 'Get run report',
      description: 'Load a persisted run report by run id (JSON), including per-scenario evidence and repro steps.',
      inputSchema: {
        runId: z.string(),
        includeEvidence: z.boolean().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const report = readReport(args.runId)
      if (!report) throw new Error(`No report found for run ${args.runId}`)
      if (args.includeEvidence === false) {
        const scenarios = report.scenarios.map((scenario) => ({ ...scenario, evidence: undefined }))
        return ok('get_run_report', { ...report, scenarios })
      }
      return ok('get_run_report', report as unknown as Record<string, unknown>)
    },
  )

  server(
    {
      name: 'get_latest_run_report',
      title: 'Get latest run report',
      description: 'Load the most recent persisted run report (optionally filtered by suite).',
      inputSchema: {
        suiteId: z.string().optional(),
        includeEvidence: z.boolean().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const ids = listRunIds().sort()
      let report: RunReport | null = null
      for (const id of ids.reverse()) {
        const candidate = readReport(id)
        if (!candidate) continue
        if (args.suiteId && candidate.suite.id !== args.suiteId) continue
        report = candidate
        break
      }
      if (!report) throw new Error('No run reports found yet. Call run_test_suite first.')
      const scenarios =
        args.includeEvidence === false
          ? report.scenarios.map((scenario) => ({ ...scenario, evidence: undefined }))
          : report.scenarios
      return ok('get_latest_run_report', { ...report, scenarios })
    },
  )

  server(
    {
      name: 'list_run_reports',
      title: 'List run reports',
      description: 'List persisted run reports with status, totals and artefact paths.',
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const ids = listRunIds().sort().reverse().slice(0, args.limit ?? 20)
      const runs = ids
        .map((id) => readReport(id))
        .filter((report): report is RunReport => report !== null)
        .map((report) => ({
          runId: report.runId,
          suite: report.suite,
          status: report.status,
          startedAt: report.startedAt,
          durationMs: report.durationMs,
          totals: report.totals,
          severityCounts: report.severityCounts,
          artefacts: report.artefacts,
        }))
      return ok('list_run_reports', { runs, count: runs.length, reportsDir: reportsDir() })
    },
  )

  server(
    {
      name: 'export_run_report_markdown',
      title: 'Export run report as markdown',
      description: 'Return the markdown version of a persisted run report for sharing or committing.',
      inputSchema: { runId: z.string() },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      const path = join(reportsDir(), args.runId, 'report.md')
      if (!existsSync(path)) throw new Error(`No markdown report found for run ${args.runId}`)
      const markdown = readFileSync(path, 'utf8')
      return ok('export_run_report_markdown', { runId: args.runId, markdown, path })
    },
  )
}
