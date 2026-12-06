/**
 * Runner contracts shared by suites, scenarios, the test-execution tools and the
 * report writer.
 */

import type { CheckResult, Severity, ToolResponse } from '../types.js'

export type ScenarioStatus = 'passed' | 'failed' | 'blocked'

/** A test record created during a scenario (kept for evidence + cleanup). */
export interface RecordedEntity {
  kind: string
  id: string
  label?: string
  note?: string
}

/** Evidence captured while a scenario runs. Failed scenarios keep everything. */
export interface ScenarioEvidence {
  inputs?: Record<string, unknown>
  api?: Array<{ step: string; tool: string; args?: Record<string, unknown>; response?: unknown }>
  records?: RecordedEntity[]
  notes?: string[]
  artefacts?: string[]
}

export interface ScenarioResult {
  status?: ScenarioStatus
  checks: CheckResult[]
  evidence: ScenarioEvidence
  notes?: string[]
  /** Human summary of what the scenario proved. */
  summary?: string
}

export interface ScenarioContext {
  readonly runId: string
  readonly suiteId: string
  readonly scenarioId: string
  /** Invoke any MCP tool by name; throws a ToolFailure when ok=false. */
  tool<T = Record<string, unknown>>(name: string, args?: Record<string, unknown>): Promise<ToolResponse<T>>
  /** Invoke a tool and return its data (throws when the tool reports failure). */
  data<T = Record<string, unknown>>(name: string, args?: Record<string, unknown>): Promise<T>
  /** Record a pass/fail check. */
  check(partial: {
    name: string
    passed: boolean
    expected?: unknown
    actual?: unknown
    difference?: unknown
    severity?: Severity
    note?: string
  }): void
  /** True when a check with this name already passed (avoids duplicate work). */
  hasCheck(name: string): boolean
  /** Note evidence (inputs, record ids, observations). */
  record(entity: RecordedEntity): void
  note(message: string): void
  evidence(patch: Partial<ScenarioEvidence>): void
  /** Absolute directory for scenario artefacts (created on demand). */
  artefactPath(fileName: string): string
  writeArtefact(fileName: string, content: string): string
  /** Create an isolated test organization (name marker enforced by tools). */
  createOrganization(input: {
    name?: string
    label?: string
    code?: string
    type?: 'central' | 'illaka'
    parentId?: string | number
    organisationType?: string
    modules?: Record<string, boolean>
    nonProfit?: boolean
    vatEnabled?: boolean
    seedChart?: boolean
    adminEmail?: string
    adminPassword?: string
  }): Promise<{ id: string; name: string; code: string; config?: unknown }>
  /** Standard AD range for a BS year. */
  fiscalYearRange(bsYear: number): { startDate: string; endDate: string }
  /** AD date for "today" (YYYY-MM-DD). */
  today(): string
  /** ISO timestamp for the current moment. */
  now(): string
}

export class ScenarioBlocked extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.name = 'ScenarioBlocked'
    this.reason = reason
  }
}

export interface ScenarioDefinition {
  id: string
  title: string
  description: string
  /** Requirement / behaviour the scenario documents. */
  expectedBehaviour: string[]
  tags: string[]
  severityFocus: Severity[]
  timeoutMs?: number
  run(context: ScenarioContext): Promise<ScenarioResult>
}

export interface SuiteDefinition {
  id: string
  title: string
  description: string
  scenarios: ScenarioDefinition[]
}

export interface ScenarioRunReport {
  id: string
  title: string
  status: ScenarioStatus
  durationMs: number
  checks: CheckResult[]
  checksPassed: number
  checksFailed: number
  /** Failed checks whose severity is `low`/`info`: documented observations,
   * not blocking failures (e.g. known app limitations under review). */
  observations: CheckResult[]
  summary?: string
  notes: string[]
  evidence: ScenarioEvidence
  verified: string[]
  failure?: {
    message: string
    stack?: string
    suggestedRootCause?: string
    reproSteps: string[]
    recordIds: string[]
  }
  severity: Severity | null
}

export interface RunTotals {
  scenarios: number
  passed: number
  failed: number
  blocked: number
  checks: number
  checksPassed: number
  checksFailed: number
}

export interface RunReport {
  runId: string
  suite: { id: string; title: string }
  scenarioIds: string[]
  startedAt: string
  finishedAt: string
  durationMs: number
  status: ScenarioStatus
  totals: RunTotals
  severityCounts: Record<Severity, number>
  environment: {
    appUrl: string
    environment: string
    gitCommit: string
    gitBranch: string
    gitDirty: boolean
    nodeVersion: string
    packageVersion: string
    safety: { readOnly: boolean; allowDestructive: boolean; testOrgPrefix: string }
  }
  scenarios: ScenarioRunReport[]
  notes: string[]
  /** Absolute paths written by the report writer. */
  artefacts?: { json?: string; markdown?: string }
}
