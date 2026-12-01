import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Phase 4: year-end closing.
    CREATE TABLE IF NOT EXISTS "closing_batches" (
      "id" serial PRIMARY KEY NOT NULL,
      "parent_id" integer REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "source_fiscal_year_id" integer REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "successor_fiscal_year_id" integer REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "status" varchar DEFAULT 'pending',
      "initiated_by_id" integer REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "started_at" timestamp(3) with time zone,
      "completed_at" timestamp(3) with time zone,
      "reversed_at" timestamp(3) with time zone,
      "reversed_by_id" integer REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "branch_results" jsonb DEFAULT '[]'::jsonb,
      "generated_journal_entries" jsonb DEFAULT '[]'::jsonb,
      "generated_opening_balances" jsonb DEFAULT '[]'::jsonb,
      "reversal_references" jsonb DEFAULT '[]'::jsonb,
      "errors" jsonb DEFAULT '[]'::jsonb,
      "tenant_id" integer REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    CREATE INDEX IF NOT EXISTS "closing_batches_parent_idx" ON "closing_batches" ("parent_id");
    CREATE INDEX IF NOT EXISTS "closing_batches_source_fy_idx" ON "closing_batches" ("source_fiscal_year_id");
    CREATE INDEX IF NOT EXISTS "closing_batches_status_idx" ON "closing_batches" ("status");

    -- closing role on GL accounts
    ALTER TABLE "gl_accounts"
      ADD COLUMN IF NOT EXISTS "closing_role" varchar DEFAULT 'none';

    -- link opening balances to closing batch
    ALTER TABLE "opening_balances"
      ADD COLUMN IF NOT EXISTS "closing_batch_id" integer
      REFERENCES "public"."closing_batches"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

    CREATE INDEX IF NOT EXISTS "opening_balances_closing_batch_idx"
      ON "opening_balances" ("closing_batch_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "opening_balances" DROP COLUMN IF EXISTS "closing_batch_id";
    ALTER TABLE "gl_accounts" DROP COLUMN IF EXISTS "closing_role";
    DROP TABLE IF EXISTS "closing_batches";
  `)
}
