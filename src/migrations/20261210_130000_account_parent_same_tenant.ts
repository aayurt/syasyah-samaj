import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Phase 1.x — Chart of Accounts integrity follow-up: same-tenant account parents.
 *
 * Some companies (notably the parent company and one peer) were seeded from
 * another company's chart and kept `gl_accounts.parent_id` values pointing at
 * accounts belonging to a *different* company. With tenant-scoped reads those
 * parent rows are invisible, so the child accounts silently dropped out of the
 * Chart of Accounts tree (counted in totals, never rendered).
 *
 * This migration re-points a cross-tenant parent link to the company's own
 * account with the same code — a deterministic, 1:1 mapping verified before
 * writing (every parent code resolves inside the same tenant; no account is
 * created, renamed, regrouped or deleted; balances and journals are untouched).
 *
 * Idempotent: it only touches rows whose parent lives in another company, so a
 * second run matches nothing. `down` is intentionally a no-op — the previous
 * parent was a cross-company reference and must not be restored. In dev the
 * pre-change values were captured in table `_bak_account_parents_20261203`.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE "gl_accounts" AS c
    SET "parent_id" = (
      SELECT own."id"
      FROM "gl_accounts" AS p
      JOIN "gl_accounts" AS own
        ON own."tenant_id" = c."tenant_id"
       AND own."code" = p."code"
      WHERE p."id" = c."parent_id"
        AND p."tenant_id" <> c."tenant_id"
        AND own."id" <> c."id"
      LIMIT 1
    ),
    "updated_at" = now()
    WHERE EXISTS (
      SELECT 1
      FROM "gl_accounts" AS p
      WHERE p."id" = c."parent_id"
        AND p."tenant_id" <> c."tenant_id"
    );
  `)
}

export async function down({}: MigrateDownArgs): Promise<void> {
  // Data repair only. Cross-tenant parents must not be reintroduced.
}
