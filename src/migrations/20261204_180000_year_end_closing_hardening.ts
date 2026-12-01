import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Phase 4.1: concurrency protection. Only one non-reversed closing batch
    -- may exist per (parent, source FY, successor FY).
    CREATE UNIQUE INDEX IF NOT EXISTS closing_batches_parent_source_successor_active_idx
      ON "closing_batches" ("parent_id", "source_fiscal_year_id", "successor_fiscal_year_id")
      WHERE "status" IN ('pending', 'in_progress', 'completed', 'failed');
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS closing_batches_parent_source_successor_active_idx;
  `)
}
