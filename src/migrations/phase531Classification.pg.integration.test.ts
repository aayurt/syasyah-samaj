/**
 * Phase 5.3.1 — PostgreSQL verification for the classification foundation
 * migration: schema objects, seeded template ownership, value validity and
 * migration idempotency. Fails (never silently skips) when the DB is absent.
 */
const DB_URL =
  process.env.DATABASE_URI ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@localhost:5432/syasyah'

let payload: any = null
let dbAvailable = false

beforeAll(async () => {
  try {
    process.env.DATABASE_URI = DB_URL
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload?.db?.drizzle
  } catch (error) {
    console.error('Phase 5.3.1 PG bootstrap failed:', error)
    dbAvailable = false
  }
}, 120000)

afterAll(async () => {
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
})

const maybe = (name: string, fn: () => Promise<void>, timeout = 60000) =>
  it(
    name,
    async () => {
      if (!dbAvailable) throw new Error('PostgreSQL/Payload not available - integration test cannot be skipped silently')
      await fn()
    },
    timeout,
  )

async function query<T = any>(text: string): Promise<T[]> {
  const { sql } = await import('@payloadcms/db-postgres')
  const result: any = await payload.db.drizzle.execute(sql.raw(text))
  return (result?.rows ?? result ?? []) as T[]
}

describe('Phase 5.3.1 PostgreSQL migration verification', () => {
  maybe('adds nullable statement_section columns with the agreed taxonomy', async () => {
    const cols = await query<{ table_name: string; column_name: string; is_nullable: string; data_type: string }>(
      `SELECT table_name, column_name, is_nullable, data_type
         FROM information_schema.columns
        WHERE column_name = 'statement_section'
          AND table_name IN ('gl_accounts','coa_template_accounts')
        ORDER BY table_name`,
    )
    expect(cols.map((c) => c.table_name).sort()).toEqual(['coa_template_accounts', 'gl_accounts'])
    for (const col of cols) {
      expect(col.is_nullable).toBe('YES')
      expect(col.data_type).toBe('USER-DEFINED')
    }

    const labels = await query<{ label: string }>(
      `SELECT e.enumlabel AS label
         FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'enum_gl_accounts_statement_section'
        ORDER BY e.enumsortorder`,
    )
    expect(labels.map((l) => l.label).sort()).toEqual(
      [
        'current_asset',
        'non_current_asset',
        'contra_asset',
        'current_liability',
        'non_current_liability',
        'equity_capital',
        'equity_retained_earnings',
        'equity_accumulated_fund',
        'equity_other',
        'income',
        'contra_income',
        'cost_of_sales',
        'contra_cost_of_sales',
        'operating_expense',
        'other_income',
        'other_expense',
      ].sort(),
    )
  })

  maybe('adds classification columns to account mapping validation', async () => {
    const cols = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'account_mappings'
          AND column_name IN (
            'validation_section_compatible',
            'validation_contra_compatible',
            'validation_legacy_type_tolerated',
            'validation_classification_unresolved'
          )
        ORDER BY column_name`,
    )
    expect(cols.map((c) => c.column_name)).toEqual([
      'validation_classification_unresolved',
      'validation_contra_compatible',
      'validation_legacy_type_tolerated',
      'validation_section_compatible',
    ])
  })

  maybe('creates the statement section indexes', async () => {
    const idx = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE indexname IN ('gl_accounts_statement_section_idx','coa_template_accounts_statement_section_idx')
        ORDER BY indexname`,
    )
    expect(idx.map((i) => i.indexname)).toEqual([
      'coa_template_accounts_statement_section_idx',
      'gl_accounts_statement_section_idx',
    ])
  })

  maybe('no invalid statement_section values exist', async () => {
    const invalidGl = await query<{ id: string }>(
      `SELECT id::text FROM gl_accounts
        WHERE statement_section IS NOT NULL
          AND statement_section::text NOT IN (
            'current_asset','non_current_asset','contra_asset',
            'current_liability','non_current_liability',
            'equity_capital','equity_retained_earnings',
            'equity_accumulated_fund','equity_other',
            'income','contra_income','cost_of_sales',
            'contra_cost_of_sales','operating_expense',
            'other_income','other_expense'
          )`,
    )
    expect(invalidGl).toHaveLength(0)
    const invalidTemplates = await query<{ id: string }>(
      `SELECT id::text FROM coa_template_accounts
        WHERE statement_section IS NOT NULL
          AND statement_section::text NOT IN (
            'current_asset','non_current_asset','contra_asset',
            'current_liability','non_current_liability',
            'equity_capital','equity_retained_earnings',
            'equity_accumulated_fund','equity_other',
            'income','contra_income','cost_of_sales',
            'contra_cost_of_sales','operating_expense',
            'other_income','other_expense'
          )`,
    )
    expect(invalidTemplates).toHaveLength(0)
  })

  maybe('migration SQL is idempotent when replayed', async () => {
    const mod = await import('../migrations/phase531DataMigration')
    const { sql } = await import('@payloadcms/db-postgres')
    const statements = [
      ...mod.PHASE531_SCHEMA_SQL,
      ...mod.PHASE531_FORK_TEMPLATES_SQL,
      ...mod.PHASE531_SEED_TEMPLATES_SQL,
      ...mod.PHASE531_DATA_SQL,
    ]
    const runAll = async () => {
      for (const statement of statements) {
        await payload.db.drizzle.execute(sql.raw(statement))
      }
      const [counts] = await query<{ templates: string; accounts: string; mappings: string; validations: string }>(
        `SELECT
           (SELECT count(*)::text FROM coa_template_accounts) AS templates,
           (SELECT count(*)::text FROM gl_accounts) AS accounts,
           (SELECT count(*)::text FROM account_mappings) AS mappings,
           (SELECT count(*)::text FROM account_mappings WHERE validation_section_compatible IS NOT NULL) AS validations`,
      )
      return counts
    }
    // The first replay may seed templates for parent entities created after the
    // original migration, so idempotency is proven across two consecutive runs.
    const afterFirst = await runAll()
    const afterSecond = await runAll()
    expect(afterSecond).toEqual(afterFirst)
  })

  maybe('after replay every parent accounting entity has the canonical templates', async () => {
    const { sql } = await import('@payloadcms/db-postgres')
    const mod = await import('../migrations/phase531DataMigration')
    for (const statement of [
      ...mod.PHASE531_SCHEMA_SQL,
      ...mod.PHASE531_FORK_TEMPLATES_SQL,
      ...mod.PHASE531_SEED_TEMPLATES_SQL,
      ...mod.PHASE531_DATA_SQL,
    ]) {
      await payload.db.drizzle.execute(sql.raw(statement))
    }
    const rows = await query<{ parent_id: string; total: string }>(
      `SELECT t.id::text AS parent_id, count(c.id)::text AS total
         FROM tenants t
         JOIN coa_template_accounts c
           ON c.tenant_id = t.id AND c.code LIKE 'STMT-%'
        WHERE t.parent_id IS NULL
        GROUP BY t.id
        ORDER BY t.id`,
    )
    const parents = await query<{ id: string }>(
      `SELECT id::text FROM tenants WHERE parent_id IS NULL ORDER BY id`,
    )
    expect(rows).toHaveLength(parents.length)
    for (const row of rows) expect(Number(row.total)).toBe(16)
  })
})
