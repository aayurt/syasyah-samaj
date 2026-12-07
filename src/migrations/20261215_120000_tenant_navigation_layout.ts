import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Company-wide sidebar layout (sidebar realignment).
 *
 * Adds `tenants.configuration.navigation` (jsonb) holding the saved
 * `NavigationLayout`: section order, item order, hidden sections, quick-access
 * pins (max 6) and density. The shape is owned by `src/lib/navigation.ts` and
 * every read/write passes through `normaliseNavigationLayout`, so a layout
 * written by an older release — or by a client that sends junk — is repaired
 * rather than trusted.
 *
 * The column is nullable on purpose: a company that has never customised its
 * sidebar keeps resolving `defaultNavigationLayout()`, and a configuration row
 * saved before this migration simply has no `navigation` key. Nothing is
 * backfilled here; no existing data is rewritten.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "tenants"
      ADD COLUMN IF NOT EXISTS "configuration_navigation" jsonb;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "tenants"
      DROP COLUMN IF EXISTS "configuration_navigation";
  `)
}
