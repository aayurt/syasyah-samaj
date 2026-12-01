import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Operation-level idempotency: at most one closing JE per batch+branch.
    CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_closing_batch_tenant_uidx
      ON "journal_entries" ("closing_batch_id", "tenant_id")
      WHERE "closing_batch_id" IS NOT NULL;

    -- At most one generated OB per account per successor FY per closing batch.
    CREATE UNIQUE INDEX IF NOT EXISTS opening_balances_closing_batch_fy_acct_uidx
      ON "opening_balances" ("closing_batch_id", "fiscal_year_id", "account_id")
      WHERE "closing_batch_id" IS NOT NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS journal_entries_closing_batch_tenant_uidx;
    DROP INDEX IF EXISTS opening_balances_closing_batch_fy_acct_uidx;
  `)
}
