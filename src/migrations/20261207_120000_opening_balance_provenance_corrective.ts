import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Phase 5.2.1.3 corrective: the 5.2.1.2 backfill used narration + date
  // matching, which is not reliable provenance. Clear those inferred links.
  // Preserve links created by the posting workflow (postedBy is set).
  await db.execute(sql`
    UPDATE "opening_balances"
       SET "posted_journal_entry_id" = NULL
     WHERE "posted_journal_entry_id" IS NOT NULL
       AND "posted_by_id" IS NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // No-op: cannot reconstruct inferred links.
}
