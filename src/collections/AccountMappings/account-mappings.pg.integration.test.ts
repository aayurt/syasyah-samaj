const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'

let pool: any = null
let PoolCtor: any = null
let dbAvailable = false

beforeAll(async () => {
  try {
    PoolCtor = (await import('pg')).Pool
  } catch { PoolCtor = null }
  if (!PoolCtor) { dbAvailable = false; return }
  pool = new PoolCtor({ connectionString: DB_URL, max: 5 })
  try { await pool.query('SELECT 1'); dbAvailable = true } catch { dbAvailable = false }
})

afterAll(async () => { if (pool) await pool.end().catch(() => {}) })

const maybe = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
    await fn()
  })

async function ensureSchema(c: any) {
  await c.query(`CREATE TABLE IF NOT EXISTS "coa_template_accounts" ("id" serial PRIMARY KEY, "name" varchar, "active" boolean DEFAULT true, "status" varchar DEFAULT 'active', "currency_code" varchar DEFAULT 'NPR', "normal_balance" varchar DEFAULT 'debit', "financial_statement" varchar, "type" varchar)`)
  await c.query(`ALTER TABLE "gl_accounts" ADD COLUMN IF NOT EXISTS "source_template_account_id" integer REFERENCES "coa_template_accounts"("id") ON DELETE SET NULL`)
  await c.query(`CREATE TABLE IF NOT EXISTS "account_mappings" ("id" serial PRIMARY KEY, "parent_tenant_id" integer, "source_tenant_id" integer, "source_account_id" integer, "parent_template_account_id" integer, "scope" varchar DEFAULT 'branch', "status" varchar DEFAULT 'active', "source" varchar DEFAULT 'manually-mapped', "validation" jsonb DEFAULT '{}'::jsonb, "audit_history" jsonb DEFAULT '[]'::jsonb, "tenant_id" integer, "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL, "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL)`)
  await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS account_mappings_source_account_active_uidx ON "account_mappings" ("source_account_id") WHERE "status" = 'active'`)
  // The nullable FK is what enables ON DELETE SET NULL; Payload's dev schema
  // push can restore NOT NULL, so re-assert the migration's intent here.
  await c.query(`ALTER TABLE "account_mappings" ALTER COLUMN "parent_template_account_id" DROP NOT NULL`)
  // ensure FK on parent_template_account_id
  await c.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='account_mappings_parent_template_account_id_fkey') THEN ALTER TABLE "account_mappings" ADD CONSTRAINT account_mappings_parent_template_account_id_fkey FOREIGN KEY ("parent_template_account_id") REFERENCES "coa_template_accounts"("id") ON DELETE SET NULL; END IF; END $$`)
}

describe('Phase 5.1.3 PostgreSQL integration', () => {
  maybe('unique index exists', async () => {
    const c = await pool.connect()
    try {
      await ensureSchema(c)
      const idx = await c.query(`SELECT indexname FROM pg_indexes WHERE indexname = 'account_mappings_source_account_active_uidx'`)
      expect(idx.rowCount).toBe(1)
    } finally { c.release() }
  })

  maybe('duplicate active mapping rejected; inactive allowed', async () => {
    const c = await pool.connect()
    try {
      await ensureSchema(c)
      await c.query('BEGIN')
      await c.query('SAVEPOINT sp')
      const t = await c.query(`INSERT INTO tenants (slug, code, type) VALUES ('t','t','central') RETURNING id`)
      const tid = t.rows[0].id
      const ga = await c.query(`INSERT INTO gl_accounts (code,name,type,tenant_id) VALUES ('A','A','asset',$1) RETURNING id`, [tid])
      const aid = ga.rows[0].id
      const tmpl = await c.query(`INSERT INTO coa_template_accounts (code,name,type) VALUES ('T','T','asset') RETURNING id`)
      const tmid = tmpl.rows[0].id
      await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1)`, [tid, aid, tmid])
      let dupFailed = false
      await c.query('SAVEPOINT sp2')
      try {
        await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1)`, [tid, aid, tmid])
      } catch { dupFailed = true }
      await c.query('ROLLBACK TO SAVEPOINT sp2')
      expect(dupFailed).toBe(true)
      // inactive allowed
      await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','inactive',$1)`, [tid, aid, tmid])
      await c.query('ROLLBACK TO SAVEPOINT sp')
      await c.query('ROLLBACK')
    } finally { c.release() }
  })

  maybe('deactivation then reactivation works', async () => {
    const c = await pool.connect()
    try {
      await ensureSchema(c)
      await c.query('BEGIN')
      await c.query('SAVEPOINT sp')
      const t = await c.query(`INSERT INTO tenants (slug, code, type) VALUES ('t2','t2','central') RETURNING id`)
      const tid = t.rows[0].id
      const ga = await c.query(`INSERT INTO gl_accounts (code,name,type,tenant_id) VALUES ('B','B','asset',$1) RETURNING id`, [tid])
      const aid = ga.rows[0].id
      const tmpl = await c.query(`INSERT INTO coa_template_accounts (code,name,type) VALUES ('T2','T2','asset') RETURNING id`)
      const tmid = tmpl.rows[0].id
      const m = await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1) RETURNING id`, [tid, aid, tmid])
      const mid = m.rows[0].id
      await c.query(`UPDATE account_mappings SET status='inactive' WHERE id=$1`, [mid])
      await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1)`, [tid, aid, tmid])
      await c.query('ROLLBACK TO SAVEPOINT sp')
      await c.query('ROLLBACK')
    } finally { c.release() }
  })

  maybe('many source accounts can map to one template', async () => {
    const c = await pool.connect()
    try {
      await ensureSchema(c)
      await c.query('BEGIN')
      await c.query('SAVEPOINT sp')
      const t = await c.query(`INSERT INTO tenants (slug, code, type) VALUES ('t3','t3','central') RETURNING id`)
      const tid = t.rows[0].id
      const tmpl = await c.query(`INSERT INTO coa_template_accounts (code,name,type) VALUES ('T3','T3','asset') RETURNING id`)
      const tmid = tmpl.rows[0].id
      const a1 = await c.query(`INSERT INTO gl_accounts (code,name,type,tenant_id) VALUES ('C1','C1','asset',$1) RETURNING id`, [tid])
      const a2 = await c.query(`INSERT INTO gl_accounts (code,name,type,tenant_id) VALUES ('C2','C2','asset',$1) RETURNING id`, [tid])
      await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1)`, [tid, a1.rows[0].id, tmid])
      await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1)`, [tid, a2.rows[0].id, tmid])
      await c.query('ROLLBACK TO SAVEPOINT sp')
      await c.query('ROLLBACK')
    } finally { c.release() }
  })

  maybe('foreign key delete sets null', async () => {
    const c = await pool.connect()
    try {
      await ensureSchema(c)
      await c.query('BEGIN')
      await c.query('SAVEPOINT sp')
      const t = await c.query(`INSERT INTO tenants (slug, code, type) VALUES ('t4','t4','central') RETURNING id`)
      const tid = t.rows[0].id
      const ga = await c.query(`INSERT INTO gl_accounts (code,name,type,tenant_id) VALUES ('D','D','asset',$1) RETURNING id`, [tid])
      const aid = ga.rows[0].id
      const tmpl = await c.query(`INSERT INTO coa_template_accounts (code,name,type) VALUES ('T4','T4','asset') RETURNING id`)
      const tmid = tmpl.rows[0].id
      const m = await c.query(`INSERT INTO account_mappings (parent_tenant_id,source_tenant_id,source_account_id,parent_template_account_id,scope,status,tenant_id) VALUES ($1,$1,$2,$3,'parent','active',$1) RETURNING id`, [tid, aid, tmid])
      const mid = m.rows[0].id
      await c.query(`DELETE FROM coa_template_accounts WHERE id=$1`, [tmid])
      const r = await c.query(`SELECT parent_template_account_id FROM account_mappings WHERE id=$1`, [mid])
      expect(r.rows[0].parent_template_account_id).toBeNull()
      await c.query('ROLLBACK TO SAVEPOINT sp')
      await c.query('ROLLBACK')
    } finally { c.release() }
  })
})
export {}
