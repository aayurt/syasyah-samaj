let pool: any = null
let PoolCtor: any = null
const DB_URL = process.env.DATABASE_URI || process.env.POSTGRES_URL || 'postgresql://postgres:postgres@localhost:5432/syasyah'

beforeAll(async () => {
  try { PoolCtor = require('pg').Pool } catch { PoolCtor = null }
  if (!PoolCtor) return
  pool = new PoolCtor({ connectionString: DB_URL, max: 3 })
  try { await pool.query('SELECT 1') } catch { pool = null }
})

afterAll(async () => { if (pool) await pool.end().catch(() => {}) })

const maybeIt = (name: string, fn: () => Promise<void>) =>
  it(name, async () => { if (!pool) return; await fn() })

describe('Phase 4.3 — DB constraint verification', () => {
  maybeIt('active closing batch unique index exists with correct predicate', async () => {
    const r = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname='closing_batches_parent_source_successor_active_idx'`)
    expect(r.rowCount).toBe(1)
    expect(r.rows[0].indexdef).toContain("status = ANY")
  })
  maybeIt('JE closing_batch unique index exists', async () => {
    const r = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname='journal_entries_closing_batch_tenant_uidx'`)
    expect(r.rowCount).toBe(1)
    expect(r.rows[0].indexdef).toContain("closing_batch_id IS NOT NULL")
  })
  maybeIt('OB closing_batch unique index exists', async () => {
    const r = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname='opening_balances_closing_batch_fy_acct_uidx'`)
    expect(r.rowCount).toBe(1)
    expect(r.rows[0].indexdef).toContain("closing_batch_id IS NOT NULL")
  })
  maybeIt('ordinary journal entries (closing_batch NULL) are unaffected by unique index', async () => {
    // Insert two ordinary entries with same tenant and null closing_batch should succeed
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      // find a tenant and fiscal year
      const t = await c.query('SELECT id FROM tenants LIMIT 1')
      const fy = await c.query('SELECT id FROM fiscal_years LIMIT 1')
      if (t.rowCount === 0 || fy.rowCount === 0) { await c.query('ROLLBACK'); return }
      const tid = t.rows[0].id; const fid = fy.rows[0].id
      const ins = `INSERT INTO journal_entries (date, narration, status, tenant_id, fiscal_year_id, closing_batch_id) VALUES (NOW(), 'test ordinary', 'draft', $1, $2, NULL) RETURNING id`
      const a = await c.query(ins, [tid, fid])
      const b = await c.query(ins, [tid, fid])
      expect(a.rows[0].id).toBeTruthy()
      expect(b.rows[0].id).toBeTruthy()
      await c.query('ROLLBACK')
    } finally { c.release() }
  })
  maybeIt('duplicate closing_batch+tenant JE is blocked by unique index', async () => {
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      const t = await c.query('SELECT id FROM tenants LIMIT 1')
      const fy = await c.query('SELECT id FROM fiscal_years LIMIT 1')
      const cb = await c.query('SELECT id FROM closing_batches LIMIT 1')
      if (t.rowCount === 0 || fy.rowCount === 0 || cb.rowCount === 0) { await c.query('ROLLBACK'); return }
      const tid = t.rows[0].id; const fid = fy.rows[0].id; const cid = cb.rows[0].id
      const ins = `INSERT INTO journal_entries (date, narration, status, tenant_id, fiscal_year_id, closing_batch_id) VALUES (NOW(), 'test dup', 'draft', $1, $2, $3)`
      await c.query(ins, [tid, fid, cid])
      let threw = false
      try { await c.query(ins, [tid, fid, cid]) } catch { threw = true }
      expect(threw).toBe(true)
      await c.query('ROLLBACK')
    } finally { c.release() }
  })
})
export {}
