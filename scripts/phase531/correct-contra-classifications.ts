/**
 * Phase 5.3.1.1 — narrowly scoped contra-classification correction.
 *
 * Dry-run by default. Only writes `statementSection` for contra-named accounts
 * that are currently unclassified. Already-correct rows are no-ops; conflicting
 * explicit classifications and ambiguous names are reported, never overwritten.
 *
 * Usage (inside the app container, which has DATABASE_URI):
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/correct-contra-classifications.ts
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/correct-contra-classifications.ts --apply
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/correct-contra-classifications.ts --tenant=1 --apply
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRepoEnv } from '../load-env'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')

loadRepoEnv()

if (!process.env.DATABASE_URI) {
  console.error('correct-contra-classifications requires DATABASE_URI.')
  process.exit(1)
}
if (!process.env.PAYLOAD_SECRET) process.env.PAYLOAD_SECRET = 'phase531-script-secret'

const apply = process.argv.includes('--apply')
const includeTemplates = !process.argv.includes('--no-templates')
const tenantArg = process.argv.find((a) => a.startsWith('--tenant='))
const tenantIds = tenantArg ? [tenantArg.slice('--tenant='.length)] : undefined

const configPath = path.join(repoRoot, 'src', 'payload.config.ts')
const { default: config } = await import(configPath)
const { getPayload } = await import('payload')
const payload = await getPayload({ config })

const {
  applyContraClassificationCorrection,
  planContraClassificationCorrection,
} = await import('../../src/utilities/contraClassificationCorrection')

const options = { tenantIds, includeTemplates }
const report = apply
  ? await applyContraClassificationCorrection(payload, options)
  : await planContraClassificationCorrection(payload, { ...options, dryRun: true })

const reportsDir = path.join(here, 'reports')
mkdirSync(reportsDir, { recursive: true })
const fileName = `contra-correction-${apply ? 'applied' : 'dry-run'}-${new Date()
  .toISOString()
  .replace(/[:.]/g, '-')}.json`
const reportPath = path.join(reportsDir, fileName)
writeFileSync(reportPath, JSON.stringify(report, null, 2))

const counts = {
  correct: report.rows.filter((r) => r.action === 'correct').length,
  noop: report.rows.filter((r) => r.action === 'noop').length,
  conflict: report.rows.filter((r) => r.action === 'conflict').length,
  ambiguous: report.rows.filter((r) => r.action === 'ambiguous').length,
}

console.log(`Phase 5.3.1.1 contra correction (${apply ? 'APPLIED' : 'DRY RUN'})`)
console.log(`  scanned: ${report.scanned}`)
console.log(`  eligible (null -> contra): ${report.eligible}`)
console.log(`  already correct (noop): ${counts.noop}`)
console.log(`  conflicts (preserved): ${counts.conflict}`)
console.log(`  ambiguous (review): ${counts.ambiguous}`)
if ('applied' in report) {
  console.log(`  applied: ${(report as any).applied}; failed: ${(report as any).failed?.length ?? 0}`)
}
for (const row of report.rows) {
  if (row.action === 'noop') continue
  console.log(
    `  [${row.action}] ${row.collection}#${row.accountId} tenant=${String(row.tenantId)} ${row.code} ${row.name} ${row.previousSection ?? 'null'} -> ${row.targetSection ?? 'unresolved'} — ${row.reason}`,
  )
}
console.log(`\nReport written to ${reportPath}`)

await payload.db?.destroy?.().catch?.(() => {})
process.exit(0)
