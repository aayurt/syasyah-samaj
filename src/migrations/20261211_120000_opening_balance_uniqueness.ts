import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Phase 3+5 — opening-balance uniqueness.
 *
 * One company may hold at most ONE live opening-balance row per
 * (tenant, fiscal year, account). Duplicate rows silently double-counted the
 * opening position in every report and let the save-wizard create two rows for
 * the same account when it was submitted twice.
 *
 * The index is PARTIAL on purpose:
 *   - `status <> 'reversed'`      → a reversed original no longer occupies the
 *                                   slot; its replacement may be created.
 *   - `source_batch_id IS NULL`   → reversal mirror rows (sign-flipped copies
 *                                   linked to their original via sourceBatch)
 *                                   must coexist with the original/next batch
 *                                   and are excluded from the constraint. Only
 *                                   the wizard-owned originals are constrained.
 *
 * `up` refuses to run while duplicate groups exist: deleting financial rows to
 * make an index fit is not acceptable, so the violations are reported instead
 * and must be reconciled by a human. `down` drops the index (the data is
 * untouched either way).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const violations: any = await db.execute(sql`
    SELECT "tenant_id", "fiscal_year_id", "account_id", count(*)::int AS "duplicate_count"
    FROM "opening_balances"
    WHERE "status" <> 'reversed' AND "source_batch_id" IS NULL
    GROUP BY "tenant_id", "fiscal_year_id", "account_id"
    HAVING count(*) > 1
    ORDER BY "tenant_id", "fiscal_year_id", "account_id"
  `)

  const rows: any[] = (violations?.rows ?? []) as any[]
  if (rows.length > 0) {
    const sample = rows
      .slice(0, 10)
      .map(
        (row) =>
          `tenant ${row.tenant_id} / FY ${row.fiscal_year_id} / account ${row.account_id} (${row.duplicate_count} rows)`,
      )
      .join('; ')
    throw new Error(
      `Cannot create unique opening-balance index: ${rows.length} duplicate group(s) exist (${sample}). ` +
        'Reconcile the duplicate opening-balance rows before retrying — no data was deleted.',
    )
  }

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "opening_balances_tenant_fy_account_unique"
    ON "opening_balances" ("tenant_id", "fiscal_year_id", "account_id")
    WHERE "status" <> 'reversed' AND "source_batch_id" IS NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "opening_balances_tenant_fy_account_unique";`)
}
