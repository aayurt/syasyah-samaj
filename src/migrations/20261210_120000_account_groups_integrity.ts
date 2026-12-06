import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Phase 1.x — Chart of Accounts group integrity.
 *
 * Adds company-aware uniqueness constraints so duplicate headings cannot be
 * created by retries, concurrent requests or a second seed run:
 *
 *  1. `account_groups_tenant_code_uidx`
 *     One heading code per company (case/whitespace-insensitive). Codes may
 *     still repeat across different companies — that is legitimate.
 *     Rows with a NULL tenant are legacy shared data and are excluded.
 *
 *  2. `account_groups_tenant_parent_name_uidx`
 *     One heading name per company and parent (case/whitespace-insensitive).
 *     A root heading (`parent_id` NULL) collides with another root of the same
 *     name in the same company. Names may repeat under different parents and
 *     in different companies.
 *
 * Pre-flight (verified against the dev database before this migration):
 *   - 0 duplicate (tenant_id, code) rows among company-owned groups;
 *   - 0 duplicate (tenant_id, parent_id, name) rows among company-owned groups;
 *   - 26 legacy shared (tenant_id NULL) rows excluded by both partial indexes.
 *
 * A pre-existing duplicate would make CREATE INDEX fail inside the migration
 * transaction (never silently dropped or merged). Run the dry-run report in
 * docs/plans/coa-group-integrity/04-data-migration-plan.md first.
 *
 * Reversible: `down` drops both indexes and touches no data.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_code_uidx"
    ON "account_groups" ("tenant_id", lower(btrim("code")))
    WHERE "tenant_id" IS NOT NULL
      AND "code" IS NOT NULL
      AND btrim("code") <> '';
  `)

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_parent_name_uidx"
    ON "account_groups" ("tenant_id", COALESCE("parent_id", 0), lower(btrim("name")))
    WHERE "tenant_id" IS NOT NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "account_groups_tenant_code_uidx";`)
  await db.execute(sql`DROP INDEX IF EXISTS "account_groups_tenant_parent_name_uidx";`)
}
