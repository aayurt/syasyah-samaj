// @ts-ignore - pg is a transitive dependency of @payloadcms/db-postgres; types not installed
import pg from 'pg'

/**
 * Purge PostgreSQL rows owned by a test suite so a rerun starts clean.
 *
 * The integration suites create test tenants, accounts, fiscal years, JEs, etc.
 * After a run those rows remain and cause duplicate-key / overlap errors on
 * re-execution. This helper removes only the rows belonging to the given
 * test slugs / template codes; it does not touch other tenants’ data.
 *
 * Call it in each suite's beforeAll, before initializing Payload, to ensure
 * idempotent reruns.
 *
 * @param slugs           Tenant slugs belonging to this suite (e.g. ['p2','b2']).
 * @param templateCodes   Gl-account template account codes to also purge.
 */
export async function purgeTestFixtures(slugs: string[], templateCodes: string[] = []) {
  const connStr = process.env.DATABASE_URI || 'postgresql://postgres:postgres@localhost:5432/syasyah'
  const client = new pg.Client({ connectionString: connStr })
  await client.connect()
  try {
    const tRes = await client.query('SELECT id FROM tenants WHERE slug = ANY($1)', [slugs])
    const tenantIds = tRes.rows.map((r: any) => r.id)

    // 1. Delete rows that reference these tenants (child tables first)
    if (tenantIds.length) {
      await client.query(`DELETE FROM closing_batches WHERE parent_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM journal_entries WHERE tenant_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM opening_balances WHERE tenant_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM account_mappings WHERE tenant_id = ANY($1) OR parent_tenant_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM gl_accounts WHERE tenant_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM fiscal_years WHERE tenant_id = ANY($1)`, [tenantIds])
      await client.query(`DELETE FROM users_tenants WHERE tenant_id = ANY($1)`, [tenantIds])
    }

    // 2. Purge test template accounts by code (they are global; remove only our codes).
    //    Delete account_mappings referencing them first (FK not-null).
    if (templateCodes.length) {
      await client.query(`DELETE FROM account_mappings WHERE parent_template_account_id IN (SELECT id FROM coa_template_accounts WHERE code = ANY($1))`, [templateCodes])
      await client.query(`DELETE FROM coa_template_accounts WHERE code = ANY($1)`, [templateCodes])
    }

    // 3. Purge the users that belong to the purged tenants (better-auth local
    //    credentials). better-auth's sessions.user_id is NOT NULL with ON DELETE
    //    SET NULL, so dependent auth rows must go first or the user delete
    //    violates it.
    //
    //    Scope this to the suite's own tenants: deleting every %@test.local
    //    user would also wipe unrelated fixtures living in the same database
    //    (e.g. the phase 5.2.2.2 acceptance dataset).
    if (tenantIds.length) {
      const userRes = await client.query(
        `SELECT DISTINCT u.id FROM users u
           WHERE u.tenant_id = ANY($1)
              OR u.id IN (SELECT _parent_id FROM users_tenants WHERE tenant_id = ANY($1))`,
        [tenantIds],
      )
      const userIds = userRes.rows.map((r: any) => r.id)
      if (userIds.length) {
        await client.query('DELETE FROM sessions WHERE user_id = ANY($1)', [userIds])
        await client.query('DELETE FROM accounts WHERE user_id = ANY($1)', [userIds])
        await client.query('DELETE FROM users_tenants WHERE _parent_id = ANY($1)', [userIds])
        await client.query('DELETE FROM users WHERE id = ANY($1)', [userIds])
      }
    }

    // 4. Finally delete the tenants themselves.
    if (tenantIds.length) {
      await client.query(`DELETE FROM tenants WHERE id = ANY($1)`, [tenantIds])
    }
  } finally {
    await client.end()
  }
}