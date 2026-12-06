/**
 * Test execution runner: executes one suite (or a subset of scenarios), writes a
 * structured report and returns it. Suites are plain definitions so the MCP
 * `run_test_suite` tool and the CLI share the same implementation.
 */

import { config } from '../config.js'
import { ensureSystemSession } from '../tools/shared.js'
import { newOperationId } from '../types.js'
import { ScenarioContextImpl } from './context.js'
import { buildRunReport, buildScenarioReport, writeRunReport } from './report.js'
import { ScenarioBlocked, type ScenarioDefinition, type ScenarioRunReport, type ScenarioStatus, type SuiteDefinition } from './types.js'
import { mainSuite, suiteById, suites } from './suites.js'

export interface RunSuiteOptions {
  suiteId?: string
  scenarioIds?: string[]
  runId?: string
  notes?: string[]
  /** Stop after the first failed scenario. */
  stopOnFailure?: boolean
  /** Per-scenario timeout override. */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ScenarioBlocked(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Severities that make a scenario fail; `low`/`info` failures stay visible as
 * observations but do not block (used for known app limitations). */
const BLOCKING_SEVERITIES = new Set(['critical', 'high', 'medium'])

function scenarioStatus(checks: Array<{ passed: boolean; severity?: string }>, thrown: Error | null): ScenarioStatus {
  if (thrown instanceof ScenarioBlocked) return 'blocked'
  if (thrown) return 'failed'
  if (checks.length === 0) return 'blocked'
  return checks.every((check) => check.passed || !BLOCKING_SEVERITIES.has(check.severity ?? 'high'))
    ? 'passed'
    : 'failed'
}

export async function runScenario(
  suite: SuiteDefinition,
  definition: ScenarioDefinition,
  runId: string,
): Promise<ScenarioRunReport> {
  const context = new ScenarioContextImpl({
    runId,
    suiteId: suite.id,
    scenarioId: definition.id,
  })
  const started = Date.now()
  let thrown: Error | null = null
  let summary: string | undefined
  try {
    const result = await withTimeout(
      definition.run(context),
      definition.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      definition.id,
    )
    summary = result.summary
    if (result.checks.length) {
      for (const check of result.checks) context.check(check)
    }
    if (result.evidence) context.evidence(result.evidence)
    if (result.notes?.length) result.notes.forEach((note) => context.note(note))
  } catch (error) {
    thrown = error instanceof Error ? error : new Error(String(error))
  }
  const snapshot = context.snapshot()
  const durationMs = Date.now() - started
  const status = scenarioStatus(snapshot.checks, thrown)
  return buildScenarioReport({
    definition,
    status,
    checks: snapshot.checks,
    evidence: snapshot.evidence,
    durationMs,
    summary,
    notes: thrown ? [thrown.message] : [],
    error: thrown ?? undefined,
  })
}

/** Execute a suite and return (and persist) its report. */
export async function runSuite(options: RunSuiteOptions = {}): Promise<ReturnType<typeof writeRunReport>> {
  const suite = options.suiteId ? suiteById(options.suiteId) : mainSuite()
  if (!suite) {
    throw new Error(`Unknown suite: ${options.suiteId}. Available: ${suites().map((s) => s.id).join(', ')}`)
  }
  const scenarios = options.scenarioIds?.length
    ? suite.scenarios.filter((scenario) => options.scenarioIds?.includes(scenario.id))
    : suite.scenarios
  if (!scenarios.length) {
    throw new Error(`No matching scenarios in suite ${suite.id}: ${options.scenarioIds?.join(', ')}`)
  }
  const runId = options.runId ?? newOperationId('run')
  const startedAt = new Date().toISOString()

  await ensureSystemSession()

  const reports: ScenarioRunReport[] = []
  for (const scenario of scenarios) {
    const report = await runScenario(suite, scenario, runId)
    reports.push(report)
    if (options.stopOnFailure && report.status === 'failed') break
  }

  const finishedAt = new Date().toISOString()
  const notes = [
    `Environment: ${config.safety.environment} (${config.appUrl})`,
    ...(options.notes ?? []),
  ]
  const report = buildRunReport({ runId, suite, scenarios: reports, startedAt, finishedAt, notes })
  return writeRunReport(report)
}

export { suites, mainSuite, suiteById }
export * from './types.js'
