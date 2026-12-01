import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Phase 2 — COA integrity.
 *
 * 1. Adds `gl_accounts.is_system` (additive; defaults to false).
 * 2. Resolves duplicate (tenant, code) pairs BEFORE the unique index:
 *    - the lowest id keeps the code;
 *    - later duplicates are re-coded to `<id>-<code>` **only when they have no
 *      accounting activity**;
 *    - if a duplicate with journal lines, opening balances or documents exists,
 *      the migration aborts with a clear message instead of rewriting history.
 * 3. Creates the per-entity unique index `gl_accounts_tenant_code_unique`.
 *
 * Account codes stay unique *within a legal entity*; codes may repeat across
 * entities. Nothing is deleted and no ownership is changed.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "gl_accounts" ADD COLUMN IF NOT EXISTS "is_system" boolean NOT NULL DEFAULT false;
  `)

  await db.execute(sql`
    DO $$
    DECLARE
      dup record;
      acct record;
      keep_id bigint;
      dep_count bigint;
    BEGIN
      FOR dup IN
        SELECT tenant_id, code
        FROM gl_accounts
        WHERE code IS NOT NULL
        GROUP BY tenant_id, code
        HAVING count(*) > 1
      LOOP
        SELECT min(id) INTO keep_id
        FROM gl_accounts
        WHERE tenant_id = dup.tenant_id AND code = dup.code;

        FOR acct IN
          SELECT id FROM gl_accounts
          WHERE tenant_id = dup.tenant_id AND code = dup.code AND id <> keep_id
        LOOP
          SELECT
            (SELECT count(*) FROM journal_entries_lines l WHERE l.account_id = acct.id)
            + (SELECT count(*) FROM opening_balances ob WHERE ob.account_id = acct.id)
            + (SELECT count(*) FROM documents_lines dl WHERE dl.account_id = acct.id)
          INTO dep_count;

          IF dep_count > 0 THEN
            RAISE EXCEPTION
              'Duplicate account code % in tenant % has accounting activity (account id %). Resolve this duplicate manually before applying tenant_code_idx; history must not be rewritten.',
              dup.code, dup.tenant_id, acct.id;
          END IF;

          UPDATE gl_accounts
          SET code = acct.id::text || '-' || code
          WHERE id = acct.id;
        END LOOP;
      END LOOP;
    END $$;
  `)

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "tenant_code_idx"
      ON "gl_accounts" USING btree ("tenant_id", "code");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX IF EXISTS "tenant_code_idx";`)
  await db.execute(sql`ALTER TABLE "gl_accounts" DROP COLUMN IF EXISTS "is_system";`)
}
