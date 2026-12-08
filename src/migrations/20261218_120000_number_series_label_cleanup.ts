import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Clean legacy number-series data that predates the canonical
 * `PREFIX-BS_FISCAL_YEAR-SERIAL` format.
 *
 * The pre-canonical numbering code stored the *rendered* number in the series
 * `prefix` (`JV-2083-84-001`, `SI2083-84-001`, `PIV-2083-84-0001`, `C-…`) and
 * used verbose fiscal-year labels (`Fiscal Year 2083-84`). Now that the engine
 * joins `{prefix}-{year}-{number}` itself, those rows double up:
 *
 *   JV-2083-84-001 + Fiscal Year 2083-84 + 1
 *     -> JV-2083-84-001-Fiscal-Year-2083-84-0001
 *
 * This migration strips the embedded fiscal-year+serial suffix from the prefix
 * and trims the `Fiscal Year ` noise off the labels, so the engine renders
 * `JV-2083-84-0001` for both the preview endpoint and real postings.
 *
 * Idempotent: rows that already look canonical match neither pattern.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // `JV-2083-84-001` -> `JV`, `SI2083-84-001` -> `SI`.
  // Guarded on a leading letter so a genuine numeric prefix is never gutted,
  // and the suffix must be the trailing `YYYY-YY-SSS` group.
  await db.execute(sql`
    UPDATE "doc_sequences"
       SET "prefix" = upper(btrim(btrim(regexp_replace("prefix", '[-]?[0-9]{4}-[0-9]{2}-[0-9]{3,4}$', ''), '-'), ' '))
     WHERE "prefix" IS NOT NULL
       AND "prefix" ~* '^[a-z].*[-]?[0-9]{4}-[0-9]{2}-[0-9]{3,4}$'
  `)

  // `Fiscal Year 2083-84` / `Fiscal year 2082-83` -> `2083-84` / `2082-83`.
  await db.execute(sql`
    UPDATE "fiscal_years"
       SET "label" = btrim(regexp_replace("label", '^Fiscal[[:space:]]+Year[[:space:]]+', '', 'i'))
     WHERE "label" ~* '^Fiscal[[:space:]]+Year[[:space:]]+'
  `)
}

/**
 * The original values are not recoverable from canonical ones (the labels were
 * free text and the prefixes carried a serial that no longer exists), and
 * re-adding that noise would break numbering again. Therefore `down` is a
 * deliberate no-op.
 */
export async function down({ }: MigrateDownArgs): Promise<void> {
  // Intentionally empty.
}
