#!/usr/bin/env node
/**
 * One command that runs the whole UI-QA stack in the right order.
 *
 * The stages are ordered by cost and dependency, so a broken environment fails in 30 seconds
 * instead of after a five-minute browser sweep:
 *
 *   1. preflight    — app reachable, browsers present, caches writable
 *   2. reconcile    — UI vs API vs independent recomputation (fails on a wrong number)
 *   3. suite        — the Playwright Test regression suite (browser, real app)
 *   4. summary      — collects the artifacts and prints where the evidence lives
 *
 * Usage:
 *   node tools/ui-qa/scripts/run-all.mjs                # everything
 *   node tools/ui-qa/scripts/run-all.mjs --skip=reconcile,suite
 *   A11Y_FAIL_ON=serious node tools/ui-qa/scripts/run-all.mjs
 *
 * Exit code is the worst stage result, so CI can gate on it. The accessibility stage is
 * expected to fail while F-012 is open — that is a real failure, not noise.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../lib/mcp.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const skipped = new Set((arg('skip', '') || '').split(',').filter(Boolean))

const pad = (s, n) => String(s).padEnd(n)
const run = (label, command, args, cwd = ROOT) =>
  new Promise((resolve) => {
    const started = Date.now()
    if (!process.stdout.isTTY) console.log(`\n▶ ${label}`)
    const child = spawn(command, args, { cwd, stdio: 'inherit', env: process.env })
    child.on('close', (code) => resolve({ label, code: code ?? 1, ms: Date.now() - started }))
    child.on('error', (e) => {
      console.error(`  could not start ${command}: ${e.message}`)
      resolve({ label, code: 1, ms: Date.now() - started })
    })
  })

const stages = []

if (!skipped.has('preflight')) {
  stages.push(['preflight', await run('preflight', process.execPath, ['tools/ui-qa/scripts/preflight.mjs'])])
}

const preflightOk = stages.every(([, r]) => r.code === 0)
if (!preflightOk) {
  console.error('\nPreflight failed — stopping before the browser work, which would only fail more slowly.')
}

if (preflightOk && !skipped.has('reconcile')) {
  stages.push(['reconcile', await run('reconcile (UI vs API vs independent)', process.execPath, ['tools/ui-qa/scripts/reconcile.mjs'])])
}

if (preflightOk && !skipped.has('suite')) {
  stages.push([
    'suite',
    await run('regression suite (Playwright Test)', 'npx', ['playwright', 'test', '-c', 'e2e-real/playwright.config.ts', '--reporter=line'], path.join(ROOT, 'apps/billing')),
  ])
}

const summary = {
  finishedAt: new Date().toISOString(),
  origin: process.env.UI_QA_ORIGIN || 'https://sysyah.local',
  stages: stages.map(([name, r]) => ({ name, exitCode: r.code, seconds: Math.round(r.ms / 1000) })),
  artifacts: [
    'docs/qa/reconciliation.md',
    '.cache/qa-reports/reconciliation.json',
    '.cache/qa-reports/a11y.json',
    '.cache/pw-test-report/index.html',
    '.cache/pw-test-artifacts/',
    'docs/qa/screen-inventory.md',
    'docs/qa/audit-findings.md',
  ].filter((p) => fs.existsSync(path.join(ROOT, p))),
}

fs.mkdirSync(path.join(ROOT, '.cache/qa-reports'), { recursive: true })
fs.writeFileSync(path.join(ROOT, '.cache/qa-reports/run-summary.json'), JSON.stringify(summary, null, 2))

console.log('\n──────────────────────────────────────────────')
for (const s of summary.stages) {
  console.log(`${s.exitCode === 0 ? 'pass' : 'FAIL'}  ${pad(s.name, 44)} ${s.seconds}s`)
}
console.log('──────────────────────────────────────────────')
console.log(`evidence → ${path.join('.cache/qa-reports/run-summary.json')}`)

process.exit(summary.stages.reduce((worst, s) => Math.max(worst, s.exitCode), 0))
