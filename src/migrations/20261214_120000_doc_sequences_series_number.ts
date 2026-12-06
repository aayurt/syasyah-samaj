import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Number series: starting number, incremental flag and status.
 *
 * `start_number` is the floor for automatic numbering (continue a physical
 * book at 501 without renumbering history), `incremental = false` marks a
 * manual series where the user types each number, and `status = 'disabled'`
 * retires a series so it stops issuing automatic numbers.
 *
 * Existing rows keep working unchanged: they start at 1, incremental,
 * enabled — exactly the pre-migration behaviour.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "doc_sequences"
      ADD COLUMN IF NOT EXISTS "start_number" numeric DEFAULT 1 NOT NULL
  `)
  await db.execute(sql`
    ALTER TABLE "doc_sequences"
      ADD COLUMN IF NOT EXISTS "incremental" boolean DEFAULT true NOT NULL
  `)
  // Payload writes selects as a Postgres enum; create it idempotently first so
  // re-running the migration on a partially migrated database is safe.
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_doc_sequences_status') THEN
        CREATE TYPE "public"."enum_doc_sequences_status" AS ENUM('enabled', 'disabled');
      END IF;
    END
    $$;
  `)
  await db.execute(sql`
    ALTER TABLE "doc_sequences"
      ADD COLUMN IF NOT EXISTS "status" "enum_doc_sequences_status" DEFAULT 'enabled' NOT NULL
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "doc_sequences_status_idx"
      ON "doc_sequences" USING btree ("status")
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "doc_sequences_status_idx"`)
  await db.execute(sql`ALTER TABLE "doc_sequences" DROP COLUMN IF EXISTS "status"`)
  await db.execute(sql`ALTER TABLE "doc_sequences" DROP COLUMN IF EXISTS "incremental"`)
  await db.execute(sql`ALTER TABLE "doc_sequences" DROP COLUMN IF EXISTS "start_number"`)
  await db.execute(sql`DROP TYPE IF EXISTS "public"."enum_doc_sequences_status"`)
}
