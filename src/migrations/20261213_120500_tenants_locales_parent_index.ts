import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Index the localization parent key on `tenants_locales`.
 *
 * Every other `tenants` foreign key is indexed; this one is not, so deleting a
 * tenant (and localization reads) seq-scan the child table. Small now, but the
 * gap is a real cost once the table grows.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "tenants_locales_parent_id_idx"
      ON "tenants_locales" USING btree ("_parent_id")
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "tenants_locales_parent_id_idx"`)
}
