/**
 * Structured test-run report writer. Every run produces machine-readable JSON
 * and a human-readable Markdown report under `reports/<runId>/`.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from '../config.js'
import { environmentInfo } from '../discovery/environment.js'
import { ensureDir, reportsDir, resolvePackagePath, writeJsonFile } from '../utils/fs.js'
import type { CheckResult, Severity } from '../types.js'
import type {
  RunReport,
  RunTotals,
  ScenarioDefinition,
  ScenarioEvidence,
  ScenarioRunReport,
  ScenarioStatus,
  SuiteDefinition,
} from './types.js'

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info']

export function highestSeverity(checks: CheckResult[]): Severity | null {
  for (const severity of SEVERITY_ORDER) {
    if (checks.some((check) => !check.passed && check.severity === severity)) return severity
  }
  return null
}

function collectRecords(evidence: ScenarioEvidence): string[] {
  return (evidence.records ?? []).map((record) => `${record.kind}:${record.id}${record.label ? ` (${record.label})` : ''}`)
}

export function buildScenarioReport(input: {
  definition: ScenarioDefinition
  status: ScenarioStatus
  checks: CheckResult[]
  evidence: ScenarioEvidence
  durationMs: number
  summary?: string
  notes: string[]
  error?: Error
}): ScenarioRunReport {
  const checksPassed = input.checks.filter((check) => check.passed).length
  const failed = input.checks.filter((check) => !check.passed)
  const blocking = failed.filter((check) => check.severity === 'critical' || check.severity === 'high' || check.severity === 'medium')
  const observations = failed.filter((check) => check.severity === 'low' || check.severity === 'info')
  const recordIds = collectRecords(input.evidence)
  const reproSteps = [
    ...(input.evidence.api ?? []).map(
      (entry) => `${entry.tool}(${JSON.stringify(entry.args ?? {}).slice(0, 400)})`,
    ),
    ...(recordIds.length ? [`Inspect records: ${recordIds.join(', ')}`] : []),
  ]
  const suggestedRootCause = failed.length
    ? suggestRootCause(failed)
    : undefined
  return {
    id: input.definition.id,
    title: input.definition.title,
    status: input.status,
    durationMs: input.durationMs,
    checks: input.checks,
    checksPassed,
    checksFailed: failed.length,
    observations,
    summary: input.summary,
    notes: [...(input.evidence.notes ?? []), ...input.notes],
    evidence: input.evidence,
    verified: input.definition.expectedBehaviour,
    severity: highestSeverity(input.checks),
    ...(blocking.length || input.error
      ? {
          failure: {
            message: input.error?.message ?? blocking.map((check) => `${check.name} failed`).join('; '),
            stack: input.error?.stack,
            suggestedRootCause,
            reproSteps,
            recordIds,
          },
        }
      : {}),
  }
}

function suggestRootCause(failed: CheckResult[]): string | undefined {
  const critical = failed.filter((check) => check.severity === 'critical')
  if (critical.length) {
    const names = critical.map((check) => check.name).join(', ')
    if (names.includes('TRIAL-BALANCE') || names.includes('BALANCED')) {
      return 'Posting engine produced unbalanced or inconsistent debits/credits; inspect the journal entry generated for the document and the account mapping used by the posting service.'
    }
    if (names.includes('DOUBLE-ENTRY') || names.includes('LEDGER')) {
      return 'Ledger totals do not reconcile with raw journal lines; check journal posting status filters and the ledger sum implementation.'
    }
    if (names.includes('TENANT') || names.includes('ISOLATION')) {
      return 'Cross-tenant data exposure suspected; verify tenant scoping in the query/hook layer and the access rules for the collection.'
    }
    return 'Critical accounting or security invariant failed; start from the first failing check and inspect the API response + generated records.'
  }
  const high = failed.filter((check) => check.severity === 'high')
  if (high.length) {
    return 'Reported statement totals diverge from independently computed values; compare the report endpoint implementation with the validation engine and the underlying journal data.'
  }
  return 'A lower-severity validation or reporting check failed; see the expected/actual values for the specific discrepancy.'
}

export function buildRunReport(input: {
  runId: string
  suite: SuiteDefinition
  scenarios: ScenarioRunReport[]
  startedAt: string
  finishedAt: string
  notes: string[]
}): RunReport {
  const totals: RunTotals = {
    scenarios: input.scenarios.length,
    passed: input.scenarios.filter((scenario) => scenario.status === 'passed').length,
    failed: input.scenarios.filter((scenario) => scenario.status === 'failed').length,
    blocked: input.scenarios.filter((scenario) => scenario.status === 'blocked').length,
    checks: input.scenarios.reduce((sum, scenario) => sum + scenario.checks.length, 0),
    checksPassed: input.scenarios.reduce((sum, scenario) => sum + scenario.checksPassed, 0),
    checksFailed: input.scenarios.reduce((sum, scenario) => sum + scenario.checksFailed, 0),
  }
  const severityCounts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const scenario of input.scenarios) {
    for (const check of scenario.checks) {
      if (!check.passed) severityCounts[check.severity ?? 'high'] += 1
    }
  }
  const environment = environmentInfo(true)
  const status: ScenarioStatus = totals.failed > 0 ? 'failed' : totals.blocked > 0 ? 'blocked' : 'passed'
  const started = new Date(input.startedAt).getTime()
  const finished = new Date(input.finishedAt).getTime()
  return {
    runId: input.runId,
    suite: { id: input.suite.id, title: input.suite.title },
    scenarioIds: input.scenarios.map((scenario) => scenario.id),
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    durationMs: Math.max(0, finished - started),
    status,
    totals,
    severityCounts,
    environment: {
      appUrl: config.appUrl,
      environment: config.safety.environment,
      gitCommit: environment.gitCommit ?? 'unknown',
      gitBranch: environment.gitBranch ?? 'unknown',
      gitDirty: environment.gitDirty ?? false,
      nodeVersion: environment.nodeVersion,
      packageVersion: environment.appVersion,
      safety: {
        readOnly: config.safety.readOnly,
        allowDestructive: config.safety.allowDestructive,
        testOrgPrefix: config.safety.testOrgPrefix,
      },
    },
    scenarios: input.scenarios,
    notes: input.notes,
  }
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4)
  if (typeof value === 'string') return value.replace(/\n/g, ' ').slice(0, 160)
  return JSON.stringify(value).slice(0, 200)
}

export function renderMarkdown(report: RunReport): string {
  const lines: string[] = []
  lines.push(`# Test run ${report.runId}`)
  lines.push('')
  lines.push(`- **Suite:** ${report.suite.title} (${report.suite.id})`)
  lines.push(`- **Status:** ${report.status.toUpperCase()}`)
  lines.push(`- **Started:** ${report.startedAt}`)
  lines.push(`- **Finished:** ${report.finishedAt} (${Math.round(report.durationMs / 1000)}s)`)
  lines.push(`- **Environment:** ${report.environment.environment} @ ${report.environment.appUrl}`)
  lines.push(`- **Git:** ${report.environment.gitCommit} (${report.environment.gitBranch}${report.environment.gitDirty ? ', dirty' : ''})`)
  lines.push(`- **App version:** ${report.environment.packageVersion} · Node ${report.environment.nodeVersion}`)
  lines.push('')
  lines.push('## Summary')
  lines.push('')
  lines.push('| Scenarios | Passed | Failed | Blocked | Checks | Check failures |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  lines.push(
    `| ${report.totals.scenarios} | ${report.totals.passed} | ${report.totals.failed} | ${report.totals.blocked} | ${report.totals.checks} | ${report.totals.checksFailed} |`,
  )
  lines.push('')
  const severities = (Object.entries(report.severityCounts) as Array<[Severity, number]>).filter(([, count]) => count > 0)
  lines.push(`**Failures by severity:** ${severities.length ? severities.map(([severity, count]) => `${severity}=${count}`).join(', ') : 'none'}`)
  lines.push('')
  lines.push('## Scenarios')
  lines.push('')
  for (const scenario of report.scenarios) {
    lines.push(`### ${scenario.status === 'passed' ? '✅' : scenario.status === 'failed' ? '❌' : '⏸'} ${scenario.title} (${scenario.id})`)
    lines.push('')
    lines.push(`Status: **${scenario.status}** · ${scenario.checksPassed}/${scenario.checks.length} checks passed · ${Math.round(scenario.durationMs)}ms`)
    if (scenario.summary) lines.push('', scenario.summary)
    if (scenario.verified.length) {
      lines.push('', '**Expected behaviour covered:**')
      for (const item of scenario.verified) lines.push(`- ${item}`)
    }
    const failed = scenario.checks.filter((check) => !check.passed)
    if (failed.length) {
      lines.push('', '#### Failed checks')
      lines.push('')
      lines.push('| Check | Severity | Expected | Actual | Difference |')
      lines.push('| --- | --- | --- | --- | --- |')
      for (const check of failed) {
        lines.push(
          `| ${check.name} | ${check.severity ?? 'high'} | ${formatValue(check.expected)} | ${formatValue(check.actual)} | ${formatValue(check.difference)} |`,
        )
      }
    }
    const passed = scenario.checks.filter((check) => check.passed)
    if (passed.length) {
      lines.push('', '<details><summary>Passed checks</summary>', '')
      for (const check of passed) {
        lines.push(`- ${check.name}: expected ${formatValue(check.expected)} · actual ${formatValue(check.actual)}`)
      }
      lines.push('', '</details>')
    }
    if (scenario.failure) {
      lines.push('', '#### Failure detail')
      lines.push('')
      lines.push(`- **Error:** ${scenario.failure.message}`)
      if (scenario.failure.suggestedRootCause) {
        lines.push(`- **Suggested root cause:** ${scenario.failure.suggestedRootCause}`)
      }
      if (scenario.failure.recordIds.length) {
        lines.push(`- **Record IDs:** ${scenario.failure.recordIds.join(', ')}`)
      }
      if (scenario.failure.reproSteps.length) {
        lines.push('', '**Repro steps:**')
        scenario.failure.reproSteps.forEach((step, index) => lines.push(`${index + 1}. ${step}`))
      }
    }
    if (scenario.notes.length) {
      lines.push('', '**Notes:**')
      for (const note of scenario.notes) lines.push(`- ${note}`)
    }
    lines.push('')
  }
  if (report.notes.length) {
    lines.push('## Run notes')
    lines.push('')
    for (const note of report.notes) lines.push(`- ${note}`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Write `report.json` + `report.md` for a run and attach their paths. */
export function writeRunReport(report: RunReport): RunReport {
  const dir = ensureDir(join(reportsDir(), report.runId))
  const jsonPath = join(dir, 'report.json')
  const markdownPath = join(dir, 'report.md')
  writeJsonFile(jsonPath, report)
  writeFileSync(markdownPath, renderMarkdown(report), 'utf8')
  return { ...report, artefacts: { json: jsonPath, markdown: markdownPath } }
}

export function latestReportPath(runId: string): string {
  return join(reportsDir(), runId, 'report.md')
}

export function packageDocsPath(...parts: string[]): string {
  return resolvePackagePath(parts.join('/'))
}
