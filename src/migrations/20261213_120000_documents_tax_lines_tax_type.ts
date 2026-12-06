import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Restore the `taxType` relationship on `documents.taxLines`.
 *
 * The Payload field was added without the relationship, so the column never
 * existed and every multi-tax voucher lost the link the posting engine needs
 * (`buildPostingLines` resolves each tax line's sales/purchase account through
 * it). Payload's dev schema push creates the column locally; this migration
 * makes the same change reproducible for production, where push is disabled.
 *
 * Legacy rows are backfilled only when the match is unambiguous: exactly one
 * tax type in the document's own tenant with the same rate and nature.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "documents_tax_lines"
      ADD COLUMN IF NOT EXISTS "tax_type_id" integer
  `)

  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'documents_tax_lines_tax_type_id_tax_types_id_fk'
      ) THEN
        ALTER TABLE "documents_tax_lines"
          ADD CONSTRAINT "documents_tax_lines_tax_type_id_tax_types_id_fk"
          FOREIGN KEY ("tax_type_id") REFERENCES "tax_types"("id")
          ON DELETE SET NULL;
      END IF;
    END $$;
  `)

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "documents_tax_lines_tax_type_idx"
      ON "documents_tax_lines" USING btree ("tax_type_id")
  `)

  // Unambiguous backfill: one tax type in the document's tenant matching the
  // line's rate and nature. Ambiguous or unmatched lines stay null; the posting
  // engine then reports which line needs a tax type instead of guessing.
  await db.execute(sql`
    UPDATE "documents_tax_lines" "tl"
    SET "tax_type_id" = "match"."id"
    FROM (
      SELECT
        "line"."id" AS line_id,
        min("tt"."id") AS id
      FROM "documents_tax_lines" "line"
      JOIN "documents" "d" ON "d"."id" = "line"."_parent_id"
      JOIN "tax_types" "tt"
        ON "tt"."tenant_id" = "d"."tenant_id"
       AND "tt"."nature" = "line"."nature"
       AND "tt"."rate" = "line"."rate"
      WHERE "line"."tax_type_id" IS NULL
        AND "line"."rate" IS NOT NULL
        AND "line"."nature" IS NOT NULL
      GROUP BY "line"."id"
      HAVING count(*) = 1
    ) "match"
    WHERE "tl"."id" = "match"."line_id"
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "documents_tax_lines_tax_type_idx"`)
  await db.execute(sql`
    ALTER TABLE "documents_tax_lines"
      DROP CONSTRAINT IF EXISTS "documents_tax_lines_tax_type_id_tax_types_id_fk"
  `)
  await db.execute(sql`
    ALTER TABLE "documents_tax_lines" DROP COLUMN IF EXISTS "tax_type_id"
  `)
}
