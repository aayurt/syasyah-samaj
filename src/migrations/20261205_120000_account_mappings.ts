import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Phase 5.1.2 corrective: ensure the GL account template lineage column
  // exists before any seed query references it. Additive; existing rows keep NULL.
  await db.execute(sql`
    ALTER TABLE "gl_accounts"
      ADD COLUMN IF NOT EXISTS "source_template_account_id" integer
      REFERENCES "public"."coa_template_accounts"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  `)

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "account_mappings" (
      "id" serial PRIMARY KEY NOT NULL,
      "parent_tenant_id" integer REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "source_tenant_id" integer REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "source_account_id" integer REFERENCES "public"."gl_accounts"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "parent_template_account_id" integer REFERENCES "public"."coa_template_accounts"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "scope" varchar DEFAULT 'branch',
      "status" varchar DEFAULT 'active',
      "source" varchar DEFAULT 'manually-mapped',
      "validation" jsonb DEFAULT '{}'::jsonb,
      "audit_history" jsonb DEFAULT '[]'::jsonb,
      "tenant_id" integer REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    CREATE INDEX IF NOT EXISTS "account_mappings_source_tenant_account_idx"
      ON "account_mappings" ("source_tenant_id", "source_account_id");
    CREATE INDEX IF NOT EXISTS "account_mappings_parent_tenant_template_idx"
      ON "account_mappings" ("parent_tenant_id", "parent_template_account_id");

    -- At most one active mapping per source GL account.
    CREATE UNIQUE INDEX IF NOT EXISTS account_mappings_source_account_active_uidx
      ON "account_mappings" ("source_account_id")
      WHERE "status" = 'active';
  `)

  // Seed from existing sourceTemplateAccount relationships (idempotent).
  // Only seeds where template exists; preserves existing active mappings.
  await db.execute(sql`
    INSERT INTO "account_mappings"
      ("parent_tenant_id", "source_tenant_id", "source_account_id", "parent_template_account_id",
       "scope", "status", "source", "tenant_id", "created_at", "updated_at")
    SELECT
      COALESCE(t."parent_id", t."id") AS parent_tenant_id,
      t."id" AS source_tenant_id,
      ga."id" AS source_account_id,
      ga."source_template_account_id" AS parent_template_account_id,
      CASE WHEN t."parent_id" IS NULL THEN 'parent' ELSE 'branch' END AS scope,
      'active' AS status,
      'template-generated' AS source,
      t."id" AS tenant_id,
      now(),
      now()
    FROM "gl_accounts" ga
    JOIN "tenants" t ON t."id" = ga."tenant_id"
    WHERE ga."source_template_account_id" IS NOT NULL
      AND EXISTS (SELECT 1 FROM "coa_template_accounts" cta WHERE cta."id" = ga."source_template_account_id")
      AND NOT EXISTS (
        SELECT 1 FROM "account_mappings" am
        WHERE am."source_account_id" = ga."id" AND am."status" = 'active'
      );
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS account_mappings_source_account_active_uidx;
    DROP INDEX IF EXISTS account_mappings_source_tenant_account_idx;
    DROP INDEX IF EXISTS account_mappings_parent_tenant_template_idx;
    DROP TABLE IF EXISTS "account_mappings";
    -- source_template_account_id column on gl_accounts is additive and left in place
    -- to avoid destructive rollback of lineage data.
  `)
}
