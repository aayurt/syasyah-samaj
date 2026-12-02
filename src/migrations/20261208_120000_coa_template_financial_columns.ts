import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "coa_template_accounts"
      ADD COLUMN IF NOT EXISTS "financial_statement" varchar,
      ADD COLUMN IF NOT EXISTS "normal_balance" varchar DEFAULT 'debit',
      ADD COLUMN IF NOT EXISTS "currency_code" varchar DEFAULT 'NPR';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "coa_template_accounts"
      DROP COLUMN IF EXISTS "financial_statement",
      DROP COLUMN IF EXISTS "normal_balance",
      DROP COLUMN IF EXISTS "currency_code";
  `)
}
