import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Phase 2: nullable fiscal-year persistence for accounting transactions.
    ALTER TABLE "journal_entries"
      ADD COLUMN IF NOT EXISTS "fiscal_year_id" integer
      REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
    ALTER TABLE "documents"
      ADD COLUMN IF NOT EXISTS "fiscal_year_id" integer
      REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
    ALTER TABLE "stock_movements"
      ADD COLUMN IF NOT EXISTS "fiscal_year_id" integer
      REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
    ALTER TABLE "expense_claims"
      ADD COLUMN IF NOT EXISTS "fiscal_year_id" integer
      REFERENCES "public"."fiscal_years"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

    CREATE INDEX IF NOT EXISTS "journal_entries_fiscal_year_idx"
      ON "journal_entries" ("fiscal_year_id");
    CREATE INDEX IF NOT EXISTS "documents_fiscal_year_idx"
      ON "documents" ("fiscal_year_id");
    CREATE INDEX IF NOT EXISTS "stock_movements_fiscal_year_idx"
      ON "stock_movements" ("fiscal_year_id");
    CREATE INDEX IF NOT EXISTS "expense_claims_fiscal_year_idx"
      ON "expense_claims" ("fiscal_year_id");
  `)

  // Backfill journal entries. Existing valid relationships are left untouched.
  const journalResult = await db.execute(sql`
    WITH matched AS (
      UPDATE "journal_entries" AS je
      SET "fiscal_year_id" = fy."id", "updated_at" = now()
      FROM "tenants" AS t
      JOIN "fiscal_years" AS fy
        ON fy."tenant_id" = COALESCE(t."parent_id", t."id")
      WHERE je."tenant_id" = t."id"
        AND je."fiscal_year_id" IS NULL
        AND je."date" >= fy."start_date"
        AND je."date" <= fy."end_date"
      RETURNING je."id"
    )
    SELECT count(*)::int AS migrated FROM matched;
  `)
  const journalMigrated = Number((journalResult as any)?.rows?.[0]?.migrated ?? 0)

  const documentResult = await db.execute(sql`
    WITH matched AS (
      UPDATE "documents" AS d
      SET "fiscal_year_id" = fy."id", "updated_at" = now()
      FROM "tenants" AS t
      JOIN "fiscal_years" AS fy
        ON fy."tenant_id" = COALESCE(t."parent_id", t."id")
      WHERE d."tenant_id" = t."id"
        AND d."fiscal_year_id" IS NULL
        AND d."date" >= fy."start_date"
        AND d."date" <= fy."end_date"
      RETURNING d."id"
    )
    SELECT count(*)::int AS migrated FROM matched;
  `)
  const documentMigrated = Number((documentResult as any)?.rows?.[0]?.migrated ?? 0)

  const stockResult = await db.execute(sql`
    WITH matched AS (
      UPDATE "stock_movements" AS sm
      SET "fiscal_year_id" = fy."id", "updated_at" = now()
      FROM "tenants" AS t
      JOIN "fiscal_years" AS fy
        ON fy."tenant_id" = COALESCE(t."parent_id", t."id")
      WHERE sm."tenant_id" = t."id"
        AND sm."fiscal_year_id" IS NULL
        AND sm."date" >= fy."start_date"
        AND sm."date" <= fy."end_date"
      RETURNING sm."id"
    )
    SELECT count(*)::int AS migrated FROM matched;
  `)
  const stockMigrated = Number((stockResult as any)?.rows?.[0]?.migrated ?? 0)

  // Expense claims store their date as text (YYYY-MM-DD), so cast for the
  // containment comparison. Unmatched claims stay NULL and are reported.
  const claimResult = await db.execute(sql`
    WITH matched AS (
      UPDATE "expense_claims" AS ec
      SET "fiscal_year_id" = fy."id", "updated_at" = now()
      FROM "tenants" AS t
      JOIN "fiscal_years" AS fy
        ON fy."tenant_id" = COALESCE(t."parent_id", t."id")
      WHERE ec."tenant_id" = t."id"
        AND ec."fiscal_year_id" IS NULL
        AND ec."date" IS NOT NULL
        AND ec."date"::timestamptz >= fy."start_date"
        AND ec."date"::timestamptz <= fy."end_date"
      RETURNING ec."id"
    )
    SELECT count(*)::int AS migrated FROM matched;
  `)
  const claimMigrated = Number((claimResult as any)?.rows?.[0]?.migrated ?? 0)

  const claimUnmatched = await db.execute(sql`
    SELECT count(*)::int AS unmatched
    FROM "expense_claims" AS ec
    JOIN "tenants" AS t ON t."id" = ec."tenant_id"
    WHERE ec."fiscal_year_id" IS NULL
      AND ec."date" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "fiscal_years" AS fy
        WHERE fy."tenant_id" = COALESCE(t."parent_id", t."id")
          AND ec."date"::timestamptz >= fy."start_date"
          AND ec."date"::timestamptz <= fy."end_date"
      );
  `)

  const journalUnmatched = await db.execute(sql`
    SELECT count(*)::int AS unmatched
    FROM "journal_entries" AS je
    JOIN "tenants" AS t ON t."id" = je."tenant_id"
    WHERE je."fiscal_year_id" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "fiscal_years" AS fy
        WHERE fy."tenant_id" = COALESCE(t."parent_id", t."id")
          AND je."date" >= fy."start_date"
          AND je."date" <= fy."end_date"
      );
  `)
  const documentUnmatched = await db.execute(sql`
    SELECT count(*)::int AS unmatched
    FROM "documents" AS d
    JOIN "tenants" AS t ON t."id" = d."tenant_id"
    WHERE d."fiscal_year_id" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "fiscal_years" AS fy
        WHERE fy."tenant_id" = COALESCE(t."parent_id", t."id")
          AND d."date" >= fy."start_date"
          AND d."date" <= fy."end_date"
      );
  `)
  const stockUnmatched = await db.execute(sql`
    SELECT count(*)::int AS unmatched
    FROM "stock_movements" AS sm
    JOIN "tenants" AS t ON t."id" = sm."tenant_id"
    WHERE sm."fiscal_year_id" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "fiscal_years" AS fy
        WHERE fy."tenant_id" = COALESCE(t."parent_id", t."id")
          AND sm."date" >= fy."start_date"
          AND sm."date" <= fy."end_date"
      );
  `)

  // Report counts for operator review. Records skipped already had a valid
  // fiscal_year_id and are not overwritten by this migration.
  console.log(
    JSON.stringify({
      migration: '20261202_120000_transaction_fiscal_year_persistence',
      migrated: {
        journal_entries: journalMigrated,
        documents: documentMigrated,
        stock_movements: stockMigrated,
        expense_claims: claimMigrated,
      },
      unmatched: {
        journal_entries: Number((journalUnmatched as any)?.rows?.[0]?.unmatched ?? 0),
        documents: Number((documentUnmatched as any)?.rows?.[0]?.unmatched ?? 0),
        stock_movements: Number((stockUnmatched as any)?.rows?.[0]?.unmatched ?? 0),
        expense_claims: Number((claimUnmatched as any)?.rows?.[0]?.unmatched ?? 0),
      },
    }),
  )
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "journal_entries_fiscal_year_idx";
    DROP INDEX IF EXISTS "documents_fiscal_year_idx";
    DROP INDEX IF EXISTS "stock_movements_fiscal_year_idx";
    DROP INDEX IF EXISTS "expense_claims_fiscal_year_idx";

    ALTER TABLE "journal_entries" DROP COLUMN IF EXISTS "fiscal_year_id";
    ALTER TABLE "documents" DROP COLUMN IF EXISTS "fiscal_year_id";
    ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "fiscal_year_id";
    ALTER TABLE "expense_claims" DROP COLUMN IF EXISTS "fiscal_year_id";
  `)
}