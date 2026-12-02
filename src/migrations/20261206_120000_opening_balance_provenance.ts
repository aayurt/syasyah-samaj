import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Phase 5.2.1.2/5.2.1.3: explicit provenance between opening-balance batches
  // and their generated journal entries. Additive only.

  await db.execute(sql`
    ALTER TABLE "journal_entries"
      ADD COLUMN IF NOT EXISTS "is_open_balance_entry" boolean DEFAULT false;
  `)

  await db.execute(sql`
    ALTER TABLE "opening_balances"
      ADD COLUMN IF NOT EXISTS "posted_journal_entry_id" integer
      REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  `)

  // NO backfill: narration + date matching is not reliable provenance.
  // Historical records remain unresolved (posted_journal_entry_id stays NULL)
  // until explicitly re-posted via the workflow, which sets the link.
  // journal_entries.isOpenBalanceEntry is NOT auto-set here; the posting
  // workflow sets it when a batch is posted.
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "opening_balances" DROP COLUMN IF EXISTS "posted_journal_entry_id";
    ALTER TABLE "journal_entries" DROP COLUMN IF EXISTS "is_open_balance_entry";
  `)
}
