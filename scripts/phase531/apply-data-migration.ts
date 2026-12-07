/**
 * Phase 5.3.1 — apply the Phase 5.3.1 schema + template-ownership/seed data
 * migration using the exact SQL that the Payload migration runs.
 *
 * Runs the same statements through Payload's own Drizzle connection (no extra
 * `pg` dependency), so it can be executed in dev where Payload's `push`
 * manages the schema and in any environment that has DATABASE_URI set.
 *
 * Idempotent: every statement is guarded.
 *
 * Usage (inside the app container, which has DATABASE_URI):
 *   docker compose exec -T app pnpm dlx tsx scripts/phase531/apply-data-migration.ts
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRepoEnv } from '../load-env'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')

loadRepoEnv()

if (!process.env.DATABASE_URI) {
  console.error('apply-data-migration requires DATABASE_URI.')
  process.exit(1)
}
if (!process.env.PAYLOAD_SECRET) process.env.PAYLOAD_SECRET = 'phase531-script-secret'

const { sql } = await import('@payloadcms/db-postgres')
const { default: config } = await import(path.join(repoRoot, 'src', 'payload.config.ts'))
const { getPayload } = await import('payload')

const payload = await getPayload({ config })
const db: any = payload.db

const { PHASE531_DATA_SQL, PHASE531_SCHEMA_SQL } = await import(
  path.join(repoRoot, 'src', 'migrations', 'helpers', 'phase531DataMigration.ts')
)

async function main() {
  console.log('Phase 5.3.1 data migration — running against the configured database.')
  const statements = [...PHASE531_SCHEMA_SQL, ...PHASE531_DATA_SQL]
  for (const [index, statement] of statements.entries()) {
    try {
      await db.drizzle.execute(sql.raw(statement))
    } catch (error) {
      console.error(`Statement ${index + 1} failed:\n${statement}`)
      throw error
    }
  }
  console.log(
    `Phase 5.3.1 data migration applied (${statements.length} statements: schema + template ownership + canonical seed).`,
  )
}

main()
  .then(async () => {
    await payload.db?.destroy?.().catch?.(() => {})
    process.exit(0)
  })
  .catch(async (error) => {
    console.error('Phase 5.3.1 data migration failed:', error)
    await payload.db?.destroy?.().catch?.(() => {})
    process.exit(1)
  })
