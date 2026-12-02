/**
 * Phase 5.3.1 — deterministic statement-section backfill.
 *
 * Dry-run by default (no writes). Writes only `statementSection`; protected
 * identity fields (code/type/normalBalance/financialStatement) are untouched.
 *
 * Usage (inside the app container, which has DATABASE_URI):
 *   # dry run, prints + writes a JSON report
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/backfill-statement-sections.ts
 *   # apply
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/backfill-statement-sections.ts --apply
 *   # limit to one tenant
 *   docker compose exec -T app pnpm exec tsx scripts/phase531/backfill-statement-sections.ts --tenant=1 --apply
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRepoEnv } from '../load-env'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')

loadRepoEnv()

if (!process.env.DATABASE_URI) {
  console.error('backfill-statement-sections requires DATABASE_URI.')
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
  applyStatementSectionBackfill,
  planStatementSectionBackfill,
} = await import('../../src/utilities/statementClassification')

const options = { tenantIds, includeTemplates }
const report = apply
  ? await applyStatementSectionBackfill(payload, options)
  : await planStatementSectionBackfill(payload, { ...options, dryRun: true })

const reportsDir = path.join(here, 'reports')
mkdirSync(reportsDir, { recursive: true })
const fileName = `${apply ? 'backfill-applied' : 'backfill-dry-run'}-${new Date()
  .toISOString()
  .replace(/[:.]/g, '-')}.json`
const reportPath = path.join(reportsDir, fileName)
writeFileSync(reportPath, JSON.stringify(report, null, 2))

console.log(`Phase 5.3.1 backfill (${apply ? 'APPLIED' : 'DRY RUN'})`)
console.log(`  scanned: ${report.scanned}`)
console.log(`  changed: ${report.changed}`)
console.log(`  unresolved: ${report.unresolved}`)
console.log(`  requires review: ${report.requiresReview}`)
console.log(`  by source: ${JSON.stringify(report.bySource)}`)
if ('applied' in report) {
  console.log(`  applied: ${(report as any).applied}; failed: ${(report as any).failed?.length ?? 0}`)
}
const unresolvedRows = report.rows.filter((r: any) => r.proposedSection == null)
if (unresolvedRows.length) {
  console.log('\nUnresolved accounts (manual review required):')
  for (const row of unresolvedRows.slice(0, 200)) {
    console.log(
      `  ${row.collection}#${row.accountId} tenant=${String(row.tenantId)} ${row.code} ${row.name} — ${row.reason}`,
    )
  }
}
const reviewRows = report.rows.filter((r: any) => r.requiresReview && r.proposedSection != null)
if (reviewRows.length) {
  console.log('\nClassified but flagged for review:')
  for (const row of reviewRows.slice(0, 200)) {
    console.log(
      `  ${row.collection}#${row.accountId} tenant=${String(row.tenantId)} ${row.code} ${row.name} → ${row.proposedSection} (${row.source}, ${row.confidence}) — ${row.reason}`,
    )
  }
}
console.log(`\nReport written to ${reportPath}`)

await payload.db?.destroy?.().catch?.(() => {})
process.exit(0)
