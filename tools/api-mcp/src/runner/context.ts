/**
 * Per-scenario execution context: tool invocation, check collection, evidence
 * capture and test-organization helpers. Scenarios use only this context so the
 * same behaviour is reproducible from an MCP client.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from '../config.js'
import { reportsDir } from '../utils/fs.js'
import { ToolFailure, type CheckResult, type Severity, type ToolResponse } from '../types.js'
import { toolHandler } from '../mcp/toolIndex.js'
import type { RecordedEntity, ScenarioContext, ScenarioEvidence } from './types.js'

function summariseForEvidence(response: ToolResponse<unknown>): Record<string, unknown> {
  return {
    ok: response.ok,
    operation: response.operation,
    ...(response.checks?.length ? { checks: response.checks } : {}),
    ...(response.errors?.length ? { errors: response.errors } : {}),
    data: compact(response.data),
  }
}

/** Keep evidence readable: truncate very large arrays/strings. */
function compact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value
  if (typeof value !== 'object') return value
  if (depth > 4) return '[depth limit]'
  if (Array.isArray(value)) {
    const head = value.slice(0, 25).map((item) => compact(item, depth + 1))
    return value.length > 25 ? [...head, `…${value.length - 25} more`] : head
  }
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = compact(entry, depth + 1)
  }
  return out
}

export interface ScenarioContextInit {
  runId: string
  suiteId: string
  scenarioId: string
  organisationPrefix?: string
}

export class ScenarioContextImpl implements ScenarioContext {
  readonly runId: string
  readonly suiteId: string
  readonly scenarioId: string

  private readonly checks: CheckResult[] = []
  private readonly evidenceState: ScenarioEvidence = { api: [], records: [], notes: [], artefacts: [] }
  private readonly scenarioDir: string

  constructor(init: ScenarioContextInit) {
    this.runId = init.runId
    this.suiteId = init.suiteId
    this.scenarioId = init.scenarioId
    this.scenarioDir = join(reportsDir(), init.runId, init.scenarioId)
  }

  async tool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<ToolResponse<T>> {
    const handler = toolHandler(name)
    const response = (await handler(args)) as ToolResponse<T>
    this.evidenceState.api?.push({
      step: `${this.evidenceState.api.length + 1}. ${name}`,
      tool: name,
      args: compact(args) as Record<string, unknown>,
      response: summariseForEvidence(response),
    })
    return response
  }

  async data<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const response = await this.tool<T>(name, args)
    if (!response.ok) {
      const message = response.errors?.map((error) => error.message).join('; ') || `${name} failed`
      throw new ToolFailure(
        response.errors?.[0]?.code ?? 'TOOL_FAILED',
        message,
        { details: { tool: name, args, errors: response.errors } },
      )
    }
    return (response.data ?? {}) as T
  }

  check(partial: {
    name: string
    passed: boolean
    expected?: unknown
    actual?: unknown
    difference?: unknown
    severity?: Severity
    note?: string
  }): void {
    const result: CheckResult = {
      name: partial.name,
      passed: Boolean(partial.passed),
      expected: partial.expected,
      actual: partial.actual,
      difference: partial.difference,
      severity: partial.severity ?? 'high',
      ...(partial.note ? { note: partial.note } : {}),
    }
    if (!result.passed && result.severity === undefined) result.severity = 'high'
    this.checks.push(result)
  }

  hasCheck(name: string): boolean {
    return this.checks.some((check) => check.name === name)
  }

  record(entity: RecordedEntity): void {
    this.evidenceState.records?.push(entity)
  }

  note(message: string): void {
    this.evidenceState.notes?.push(message)
  }

  evidence(patch: Partial<ScenarioEvidence>): void {
    Object.assign(this.evidenceState, patch)
  }

  artefactPath(fileName: string): string {
    mkdirSync(this.scenarioDir, { recursive: true })
    return join(this.scenarioDir, fileName)
  }

  writeArtefact(fileName: string, content: string): string {
    const path = this.artefactPath(fileName)
    writeFileSync(path, content, 'utf8')
    this.evidenceState.artefacts?.push(path)
    return path
  }

  async createOrganization(input: {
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
  }): Promise<{ id: string; name: string; code: string; config?: unknown }> {
    const suffix = `${this.runId}-${this.scenarioId}`
    const name =
      input.name ??
      `${config.safety.testOrgPrefix} ${input.label ?? this.scenarioId} ${suffix} ${Math.random().toString(36).slice(2, 7)}`
    const shortCode = `${config.safety.testOrgPrefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    const created = await this.data<Record<string, unknown>>('create_test_organization', {
      name,
      runId: `${this.runId}-${this.scenarioId}`,
      // Tenant codes are unique per company, so derive a short random code while
      // the human-readable name keeps the run/scenario traceability.
      ...(input.code ? { code: input.code } : { code: shortCode }),
      ...(input.type ? { type: input.type } : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.organisationType ? { organisationType: input.organisationType } : {}),
      ...(input.modules ? { modules: input.modules } : {}),
      ...(input.nonProfit !== undefined ? { isNonProfit: input.nonProfit } : {}),
      ...(input.vatEnabled !== undefined ? { vatEnabled: input.vatEnabled } : {}),
      ...(input.seedChart !== undefined ? { seedChartOfAccounts: input.seedChart } : {}),
      ...(input.adminEmail ? { adminEmail: input.adminEmail } : {}),
      ...(input.adminPassword ? { adminPassword: input.adminPassword } : {}),
    })
    const organization = (created.organization ?? created) as Record<string, unknown>
    const id = String(organization.id ?? '')
    if (!id) throw new Error('create_test_organization did not return an id')
    this.record({ kind: 'organization', id, label: name })
    this.note(`Test organization ${id} (${name}) created for scenario ${this.scenarioId}.`)
    return {
      id,
      name: String(organization.name ?? name),
      code: String(organization.code ?? ''),
      config: organization.configuration ?? organization.config ?? undefined,
    }
  }

  fiscalYearRange(bsYear: number): { startDate: string; endDate: string } {
    return { startDate: `${bsYear + 56}-07-17`, endDate: `${bsYear + 57}-07-16` }
  }

  today(): string {
    return new Date().toISOString().slice(0, 10)
  }

  now(): string {
    return new Date().toISOString()
  }

  /** Internal: final snapshot used by the runner. */
  snapshot(): { checks: CheckResult[]; evidence: ScenarioEvidence } {
    return {
      checks: [...this.checks],
      evidence: JSON.parse(JSON.stringify(this.evidenceState)) as ScenarioEvidence,
    }
  }
}
