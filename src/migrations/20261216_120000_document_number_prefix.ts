import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Canonical document numbering: `PREFIX-BS_FISCAL_YEAR-SERIAL`.
 *
 * 1. `enum_doc_sequences_doc_type` gains the transactions that were missing from
 *    the series list (purchase/sales returns, expense voucher, bank
 *    payment/receipt/transfer, opening balance, fixed assets, depreciation,
 *    stock adjustment/transfer/issue). They are registered so a series can be
 *    created ahead of the posting flow; the `documents` enum deliberately does
 *    not change, so no document of these types can be created yet.
 * 2. `doc_sequences.format` is repaired to the default template
 *    `{prefix}-{year}-{number}`. The column shipped with
 *    `{prefix}{year}-{number}`, which would render `SI2081-820001` now that the
 *    numbering engine honours the template.
 * 3. Prefixes are normalised to upper-case without trailing separators, because
 *    the engine joins the segments with its own dash (`JV-2081-82-0001`, never
 *    `JV--2081-82-0001`).
 *
 * Idempotent: every statement tolerates a previously migrated database.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DO $$
    DECLARE v text;
    BEGIN
      FOREACH v IN ARRAY ARRAY[
        'purchase-return',
        'sales-return',
        'expense-voucher',
        'bank-payment',
        'bank-receipt',
        'bank-transfer',
        'opening-balance',
        'fixed-asset-acquisition',
        'asset-disposal',
        'depreciation-journal',
        'stock-adjustment',
        'stock-transfer',
        'stock-issue'
      ]
      LOOP
        IF NOT EXISTS (
          SELECT 1
            FROM pg_enum e
            JOIN pg_type t ON t.oid = e.enumtypid
           WHERE t.typname = 'enum_doc_sequences_doc_type'
             AND e.enumlabel = v
        ) THEN
          EXECUTE format(
            'ALTER TYPE "public"."enum_doc_sequences_doc_type" ADD VALUE %L',
            v
          );
        END IF;
      END LOOP;
    END $$;
  `)

  // Repair the template on rows that still carry the separator-less default.
  await db.execute(sql`
    UPDATE "doc_sequences"
       SET "format" = '{prefix}-{year}-{number}'
     WHERE "format" IS NULL
        OR btrim("format") = ''
        OR btrim("format") = '{prefix}{year}-{number}'
  `)
  await db.execute(sql`
    ALTER TABLE "doc_sequences"
      ALTER COLUMN "format" SET DEFAULT '{prefix}-{year}-{number}'
  `)

  // `SI-`, ` si ` and `SI` must all compose to `SI-…`.
  await db.execute(sql`
    UPDATE "doc_sequences"
       SET "prefix" = upper(btrim(btrim("prefix"), '-'))
     WHERE "prefix" IS NOT NULL
       AND btrim("prefix") <> ''
       AND "prefix" <> upper(btrim(btrim("prefix"), '-'))
  `)
}

/**
 * Enum values cannot be dropped without rewriting the type, so `down` only
 * reverts the template/default and leaves the extra series types in place —
 * dropping them would fail any `doc_sequences` row that already uses one.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "doc_sequences"
      ALTER COLUMN "format" SET DEFAULT '{prefix}{year}-{number}'
  `)
}
