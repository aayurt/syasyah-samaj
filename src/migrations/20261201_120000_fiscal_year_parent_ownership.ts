import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Move branch-owned fiscal years to their parent accounting entity.
    -- Conflicting periods (same bs_year already present for the parent) are
    -- left untouched for manual review rather than being silently merged.
    UPDATE "fiscal_years" AS fy
    SET "tenant_id" = t."parent_id", "updated_at" = now()
    FROM "tenants" AS t
    WHERE fy."tenant_id" = t."id"
      AND t."parent_id" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM "fiscal_years" AS p
        WHERE p."tenant_id" = t."parent_id"
          AND p."bs_year" IS NOT DISTINCT FROM fy."bs_year"
      );

    -- Keep a single active fiscal year per tenant. If legacy data has
    -- multiple active rows, retain the newest one and reopen the rest.
    WITH ranked AS (
      SELECT "id",
             ROW_NUMBER() OVER (
               PARTITION BY "tenant_id"
               ORDER BY "id" DESC
             ) AS rn
      FROM "fiscal_years"
      WHERE "is_active" = true
    )
    UPDATE "fiscal_years"
    SET "is_active" = false,
        "status" = 'open',
        "updated_at" = now()
    WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);

    -- Enforce one active fiscal year per accounting entity.
    CREATE UNIQUE INDEX IF NOT EXISTS "fiscal_years_one_active_per_tenant_idx"
      ON "fiscal_years" ("tenant_id")
      WHERE "is_active" = true;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "fiscal_years_one_active_per_tenant_idx";
  `)
}