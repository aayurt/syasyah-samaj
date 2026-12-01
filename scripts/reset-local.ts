/**
 * reset-local — wipe the LOCAL database and re-seed the demo users.
 *
 * What it does
 * ------------
 * 1. Reads DATABASE_URI from `.env.local` (then `.env`) when it is not already
 *    set in the environment, so it works without exporting anything.
 * 2. Refuses to run unless the target database is loopback (localhost /
 *    127.0.0.1 / ::1), NODE_ENV is not `production`, and CLEAR_DATA_ALLOW=1.
 * 3. Boots Payload (schema push disabled) and TRUNCATEs every table in the
 *    public schema except `payload_migrations` — all accounting, tenant,
 *    content, auth and session rows go, and identity sequences restart.
 * 4. Re-creates the users listed in scripts/seeds/users.json, including their
 *    better-auth email/password credentials, so you can sign in again.
 *
 * It does NOT seed masters (tenants, chart of accounts, fiscal years). Run
 * `pnpm seed:local` afterwards if you want those too.
 *
 * Usage
 * -----
 *   pnpm reset:local          # .env.local is picked up automatically
 *   pnpm reset:local --dry-run  # show what would be truncated, change nothing
 *
 * Or directly:
 *   DATABASE_URI=postgresql://... NODE_ENV=development CLEAR_DATA_ALLOW=1 \
 *     npx tsx scripts/reset-local.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRepoEnv } from './load-env'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')

// ── Environment ────────────────────────────────────────────────────────────

loadRepoEnv()

const DRY_RUN = process.argv.includes('--dry-run')

// ── Guards ─────────────────────────────────────────────────────────────────

const connectionString = process.env.DATABASE_URI
if (!connectionString) {
  console.error('reset-local: DATABASE_URI is not set (checked .env.local, .env).')
  process.exit(1)
}
if (process.env.NODE_ENV === 'production') {
  console.error('reset-local: refusing to run with NODE_ENV=production.')
  process.exit(1)
}
if (!DRY_RUN && process.env.CLEAR_DATA_ALLOW !== '1') {
  console.error('reset-local: refusing to wipe without CLEAR_DATA_ALLOW=1.')
  process.exit(1)
}

// Local-only: never point this at a shared or hosted database.
let dbHost = ''
try {
  dbHost = new URL(connectionString).hostname
} catch {
  console.error('reset-local: DATABASE_URI is not a valid connection string.')
  process.exit(1)
}
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
if (!LOOPBACK_HOSTS.has(dbHost)) {
  console.error(
    `reset-local: refusing to run against non-local host "${dbHost}". ` +
      'This script is for the local development database only.',
  )
  process.exit(1)
}

// Payload boots the mail adapter at import time; this script never sends mail.
process.env.PAYLOAD_MIGRATING = 'true'
process.env.SEED_LOCAL = 'true'
if (!process.env.RESEND_API_KEY) process.env.RESEND_API_KEY = 're_reset_placeholder'
if (!process.env.PAYLOAD_SECRET) process.env.PAYLOAD_SECRET = 'reset-placeholder-secret'

const configPath = path.join(repoRoot, 'src', 'payload.config.ts')
if (!existsSync(configPath)) {
  console.error(`reset-local: Payload config not found at ${configPath}`)
  process.exit(1)
}

console.log(`reset-local — target ${dbHost}${DRY_RUN ? ' (dry run)' : ''}`)
const { default: config } = await import(configPath)
const { getPayload } = await import('payload')
const payload = await getPayload({ config })
const pool = payload.db.pool

// ── 1. Find every table to wipe ────────────────────────────────────────────

const KEEP_TABLES = new Set(['payload_migrations'])

const { rows: tableRows } = await pool.query<{ tablename: string }>(
  `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
)
const tables = tableRows.map((r) => r.tablename).filter((t) => !KEEP_TABLES.has(t))

if (tables.length === 0) {
  console.error('reset-local: no tables found — is the database migrated?')
  await payload.destroy()
  process.exit(1)
}

// ── 2. Seed data to load ───────────────────────────────────────────────────

const usersPath = path.join(repoRoot, 'scripts', 'seeds', 'users.json')
if (!existsSync(usersPath)) {
  console.error(`reset-local: missing seed file ${usersPath}`)
  await payload.destroy()
  process.exit(1)
}
const seedUsers: Array<{
  email: string
  name: string
  role: string
  phoneNumber?: string
  password?: string
  passwordHash?: string
}> = JSON.parse(readFileSync(usersPath, 'utf8'))

if (DRY_RUN) {
  console.log(`\nWould truncate ${tables.length} tables:`)
  console.log(`  ${tables.join(', ')}`)
  console.log(`\nWould seed ${seedUsers.length} users:`)
  for (const u of seedUsers) console.log(`  ${u.email}  (${u.role})`)
  await payload.destroy()
  process.exit(0)
}

// ── 3. Wipe everything except migration bookkeeping ────────────────────────

const quoted = tables.map((t) => `"${t.replace(/"/g, '""')}"`).join(', ')
console.log(`Wiping ${tables.length} tables…`)
await pool.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE;`)
console.log('✓ Database wiped (migration history preserved).')

// ── 4. Re-create users + better-auth credentials ───────────────────────────

const { hashPassword } = await import('better-auth/crypto')

console.log(`Seeding ${seedUsers.length} users…`)
for (const user of seedUsers) {
  if (!user.email || !user.role) {
    throw new Error(`users.json entry is missing email or role: ${JSON.stringify(user)}`)
  }

  const inserted = await pool.query<{ id: number }>(
    `INSERT INTO users (email, name, role, phone_number, email_verified, created_at, updated_at)
     VALUES ($1, $2, $3::enum_users_role, $4, true, NOW(), NOW())
     RETURNING id;`,
    [user.email, user.name || user.email, user.role, user.phoneNumber || null],
  )
  const userId = inserted.rows[0]!.id

  // better-auth stores email/password credentials in `accounts`; without this
  // row the user exists but cannot sign in.
  const hash = user.passwordHash || (user.password ? await hashPassword(user.password) : null)
  if (hash) {
    await pool.query(
      `INSERT INTO accounts (user_id, provider_id, account_id, password, created_at, updated_at)
       VALUES ($1, 'credential', $2, $3, NOW(), NOW());`,
      [userId, String(userId), hash],
    )
  }

  console.log(`  ✓ ${user.email}  (${user.role})${hash ? '' : '  — no password set'}`)
}

// ── 5. Tell connected browsers their cache is from another data generation ──
// `billing-settings.dataEpoch` is what apps/billing compares against its
// `billing.dataEpoch` marker to purge IndexedDB + the pull cursor and reload.
// A wall-clock value is used because a TRUNCATE removes the old counter.
const dataEpoch = Date.now()
try {
  await payload.updateGlobal({
    slug: 'billing-settings',
    data: { dataEpoch },
    overrideAccess: true,
  })
  console.log(`✓ dataEpoch = ${dataEpoch} (connected browsers purge their offline cache on next poll)`)
} catch (err) {
  console.warn('Could not set billing-settings.dataEpoch:', err)
}

// ── 6. Summary ─────────────────────────────────────────────────────────────

console.log('\nreset-local — done.')
console.log('Sign in with (users without a password use their existing hash):')
for (const u of seedUsers) {
  if (u.password) console.log(`  ${u.email}  /  ${u.password}`)
}
console.log('\nMasters are empty. Run `pnpm seed:local` to add tenants, chart of accounts and fiscal years.')

await payload.destroy()
process.exit(0)
