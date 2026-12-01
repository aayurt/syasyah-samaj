import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Phase 3: branch-scoped voucher numbering.
    ALTER TABLE "doc_sequences"
      ADD COLUMN IF NOT EXISTS "tenant_id" integer
      REFERENCES "public"."tenants"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

    CREATE INDEX IF NOT EXISTS "doc_sequences_tenant_idx"
      ON "doc_sequences" ("tenant_id");
    CREATE INDEX IF NOT EXISTS "doc_sequences_tenant_doc_type_fy_idx"
      ON "doc_sequences" ("tenant_id", "doc_type", "fiscal_year_id");
  `)

  // Backfill tenant_id / fiscal_year_id from the existing text key.
  // Key formats:
  //   ${docType}:${fiscalYearId}:${tenantId}   (per-FY, Phase 2+)
  //   ${docType}:${adYear}:${tenantId}         (legacy AD-year)
  //   ${docType}:default[:${tenantId}]        (global / unscoped)
  // Existing valid relationships are preserved (COALESCE keeps non-null).
  const migrated = await db.execute(sql`
    WITH parsed AS (
      SELECT
        ds."id",
        ds."key",
        -- third segment is the tenant id when present and numeric
        NULLIF(split_part(ds."key", ':', 3), '') AS tenant_seg,
        -- second segment is the fiscal-year id only when numeric
        NULLIF(split_part(ds."key", ':', 2), '') AS fy_seg
      FROM "doc_sequences" AS ds
    ),
    updated AS (
      UPDATE "doc_sequences" AS ds
      SET
        "tenant_id" = COALESCE(ds."tenant_id",
          CASE WHEN p.tenant_seg ~ '^[0-9]+$'
               THEN p.tenant_seg::integer
               ELSE NULL
          END),
        "fiscal_year_id" = COALESCE(ds."fiscal_year_id",
          CASE WHEN p.fy_seg ~ '^[0-9]+$'
                AND EXISTS (SELECT 1 FROM "fiscal_years" fy WHERE fy."id" = p.fy_seg::integer)
               THEN p.fy_seg::integer
               ELSE NULL
          END),
        "updated_at" = now()
      FROM parsed AS p
      WHERE p."id" = ds."id"
      RETURNING ds."id"
    )
    SELECT count(*)::int AS migrated FROM updated;
  `)
  const migratedCount = Number((migrated as any)?.rows?.[0]?.migrated ?? 0)

  // Report unmatched: rows where tenant could not be resolved.
  const unmatched = await db.execute(sql`
    SELECT count(*)::int AS unmatched
    FROM "doc_sequences"
    WHERE "tenant_id" IS NULL
      AND "key" NOT LIKE '%:default'
      AND split_part("key", ':', 3) !~ '^[0-9]+$';
  `)
  const unmatchedCount = Number((unmatched as any)?.rows?.[0]?.unmatched ?? 0)

  // Report ambiguous mappings: keys whose fiscal-year segment is numeric but
  // does not point at an existing fiscal year (left NULL, not silently assigned).
  const ambiguous = await db.execute(sql`
    SELECT count(*)::int AS ambiguous
    FROM "doc_sequences"
    WHERE "fiscal_year_id" IS NULL
      AND split_part("key", ':', 2) ~ '^[0-9]+$'
      AND NOT EXISTS (
        SELECT 1 FROM "fiscal_years" fy
        WHERE fy."id" = split_part("doc_sequences"."key", ':', 2)::integer
      );
  `)
  const ambiguousCount = Number((ambiguous as any)?.rows?.[0]?.ambiguous ?? 0)

  console.log(
    JSON.stringify({
      migration: '20261203_120000_branch_scoped_voucher_numbering',
      migrated: { doc_sequences: migratedCount },
      unmatched: { doc_sequences_tenant: unmatchedCount },
      ambiguous: { doc_sequences_fiscal_year: ambiguousCount },
    }),
  )
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "doc_sequences_tenant_doc_type_fy_idx";
    DROP INDEX IF EXISTS "doc_sequences_tenant_idx";

    ALTER TABLE "doc_sequences" DROP COLUMN IF EXISTS "tenant_id";
  `)
}
