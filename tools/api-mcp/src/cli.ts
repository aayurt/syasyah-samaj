#!/usr/bin/env node
/**
 * Developer CLI (not part of the MCP surface).
 *
 *   tsx src/cli.ts tools
 *   tsx src/cli.ts suites
 *   tsx src/cli.ts run [suiteId] [--scenario=id] [--run-id=...]
 *   tsx src/cli.ts report <runId>
 *   tsx src/cli.ts cleanup preview <tenantId>
 */

import { readFileSync } from 'node:fs'

import { reportsDir } from './utils/fs.js'
import { config } from './config.js'
import { environmentInfo } from './discovery/environment.js'
import { indexedTools } from './mcp/toolIndex.js'
import { runSuite, suites } from './runner/index.js'
import { testkit } from './testkit/index.js'
import { dbInspector } from './db/index.js'
import { api } from './http/client.js'

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function flags(argv: string[]): { positional: string[]; values: Record<string, string> } {
  const positional: string[] = []
  const values: Record<string, string> = {}
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const [key = '', value = 'true'] = arg.slice(2).split('=')
      values[key] = value
    } else {
      positional.push(arg)
    }
  }
  return { positional, values }
}

async function main(): Promise<void> {
  const { positional, values } = flags(process.argv.slice(2))
  const command = positional[0] ?? 'help'

  switch (command) {
    case 'tools': {
      print(
        indexedTools().map((tool) => ({
          name: tool.definition.name,
          title: tool.definition.title,
          readOnly: tool.definition.readOnly ?? false,
          destructive: tool.definition.destructive ?? false,
        })),
      )
      return
    }
    case 'env': {
      print({
        appUrl: config.appUrl,
        environment: config.safety.environment,
        readOnly: config.safety.readOnly,
        allowDestructive: config.safety.allowDestructive,
        testOrgPrefix: config.safety.testOrgPrefix,
        database: dbInspector.describeTarget(),
        app: environmentInfo(true),
      })
      return
    }
    case 'suites': {
      print(
        suites().map((suite) => ({
          id: suite.id,
          title: suite.title,
          scenarios: suite.scenarios.map((scenario) => scenario.id),
        })),
      )
      return
    }
    case 'run': {
      const suiteId = positional[1] ?? 'smoke'
      const report = await runSuite({
        suiteId,
        runId: values['run-id'],
        scenarioIds: values.scenario ? [values.scenario] : undefined,
        stopOnFailure: values['stop-on-failure'] === 'true',
      })
      print({
        runId: report.runId,
        status: report.status,
        totals: report.totals,
        severityCounts: report.severityCounts,
        artefacts: report.artefacts,
        scenarios: report.scenarios.map((scenario) => ({
          id: scenario.id,
          status: scenario.status,
          failedChecks: scenario.checks.filter((check) => !check.passed).map((check) => check.name),
        })),
      })
      if (report.status !== 'passed') process.exitCode = 1
      return
    }
    case 'report': {
      const runId = positional[1]
      if (!runId) throw new Error('Usage: report <runId>')
      print(JSON.parse(readFileSync(`${reportsDir()}/${runId}/report.json`, 'utf8')))
      return
    }
    case 'cleanup': {
      const [mode, tenantId] = positional.slice(1)
      if (!mode || !tenantId) throw new Error('Usage: cleanup preview|execute <tenantId>')
      const plan =
        mode === 'execute'
          ? await testkit.cleanupOrganization(api, { tenantId, execute: true })
          : await testkit.previewCleanup(api, { tenantId })
      print(plan)
      return
    }
    default: {
      process.stdout.write(
        [
          'Syasyah Samaj API MCP developer CLI',
          '',
          '  tools                        list registered MCP tools',
          '  env                          show resolved environment',
          '  suites                       list suites and scenarios',
          '  run [suiteId]                run a suite (default smoke)',
          '  report <runId>               print a persisted report',
          '  cleanup preview <tenantId>   dry-run cleanup plan',
          '',
        ].join('\n'),
      )
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
