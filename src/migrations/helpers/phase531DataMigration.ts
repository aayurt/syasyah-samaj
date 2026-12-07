/**
 * Phase 5.3.1 — schema + data migration SQL.
 *
 * Kept as plain SQL strings so the exact same statements can be executed by:
 *   - the Payload migration (`20261209_120000_phase531_classification_foundation`),
 *   - the operator script (`scripts/phase531/apply-data-migration.ts`), and
 *   - integration tests (inside a transaction that is rolled back).
 *
 * Every statement is idempotent: re-running the migration or the script on an
 * already-migrated database is a no-op.
 */

import { CANONICAL_STATEMENT_TEMPLATES } from '../../utilities/statementSections'

const STATEMENT_SECTION_VALUES = [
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
]

const enumValuesSql = STATEMENT_SECTION_VALUES.map((v) => `'${v}'`).join(', ')

export const PHASE531_SCHEMA_SQL: readonly string[] = [
  `DO $$ BEGIN
     CREATE TYPE enum_gl_accounts_statement_section AS ENUM (${enumValuesSql});
   EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  `ALTER TABLE gl_accounts ADD COLUMN IF NOT EXISTS statement_section enum_gl_accounts_statement_section;`,
  `CREATE INDEX IF NOT EXISTS gl_accounts_statement_section_idx ON gl_accounts (statement_section);`,
  `DO $$ BEGIN
     CREATE TYPE enum_coa_template_accounts_statement_section AS ENUM (${enumValuesSql});
   EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  `ALTER TABLE coa_template_accounts ADD COLUMN IF NOT EXISTS statement_section enum_coa_template_accounts_statement_section;`,
  `CREATE INDEX IF NOT EXISTS coa_template_accounts_statement_section_idx ON coa_template_accounts (statement_section);`,
  `ALTER TABLE account_mappings ADD COLUMN IF NOT EXISTS validation_section_compatible boolean DEFAULT true;`,
  `ALTER TABLE account_mappings ADD COLUMN IF NOT EXISTS validation_contra_compatible boolean DEFAULT true;`,
  `ALTER TABLE account_mappings ADD COLUMN IF NOT EXISTS validation_legacy_type_tolerated boolean DEFAULT false;`,
  `ALTER TABLE account_mappings ADD COLUMN IF NOT EXISTS validation_classification_unresolved boolean DEFAULT false;`,
]

function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''")
}

function canonicalSeedValues(): string {
  return CANONICAL_STATEMENT_TEMPLATES.map((t, index) => {
    const sortOrder = (index + 1) * 10
    return `('${escapeSqlString(t.code)}', '${escapeSqlString(t.name)}', '${t.type}', '${t.financialStatement}', '${t.normalBalance}', '${t.statementSection}', ${sortOrder})`
  }).join(',\n    ')
}

/**
 * Template ownership normalisation:
 *   1. any template referenced by a mapping whose parent tenant differs from
 *      the template tenant (including the legacy `tenant_id IS NULL` rows) is
 *      forked into the mapping's parent tenant, deterministically;
 *   2. the mapping is repointed at the parent-owned copy.
 *
 * This preserves every mapping while guaranteeing a mapping never points at a
 * template owned by another accounting entity.
 */
export const PHASE531_FORK_TEMPLATES_SQL: readonly string[] = [
  `INSERT INTO coa_template_accounts (
     name, code, type, class, parent_template_group_id, source_template_account_id,
     level, tenant_id, sort_order, is_system, active, financial_statement,
     normal_balance, currency_code, statement_section, created_at, updated_at
   )
   SELECT DISTINCT ON (m.parent_tenant_id, t.code, t.name)
     t.name, t.code, t.type, t.class, t.parent_template_group_id, t.source_template_account_id,
     t.level, m.parent_tenant_id, t.sort_order, t.is_system, t.active, t.financial_statement,
     t.normal_balance, t.currency_code, t.statement_section, now(), now()
   FROM account_mappings m
   JOIN coa_template_accounts t ON t.id = m.parent_template_account_id
   WHERE m.parent_tenant_id IS NOT NULL
     AND t.tenant_id IS DISTINCT FROM m.parent_tenant_id
     AND NOT EXISTS (
       SELECT 1 FROM coa_template_accounts x
       WHERE x.tenant_id = m.parent_tenant_id AND x.code = t.code AND x.name = t.name
     )
   ORDER BY m.parent_tenant_id, t.code, t.name, t.id;`,
  `UPDATE account_mappings m
   SET parent_template_account_id = (
     SELECT x.id
     FROM coa_template_accounts x
     JOIN coa_template_accounts t ON t.id = m.parent_template_account_id
     WHERE x.tenant_id = m.parent_tenant_id
       AND x.code = t.code
       AND x.name = t.name
     ORDER BY x.tenant_id, x.id
     LIMIT 1
   )
   WHERE m.parent_tenant_id IS NOT NULL
     AND m.parent_template_account_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM coa_template_accounts t
       WHERE t.id = m.parent_template_account_id
         AND t.tenant_id IS DISTINCT FROM m.parent_tenant_id
     );`,
]

/**
 * Canonical statement templates: one deterministic set per parent accounting
 * entity (tenant with no parent). Idempotent on (tenant_id, code).
 */
export const PHASE531_SEED_TEMPLATES_SQL: readonly string[] = [
  `INSERT INTO coa_template_accounts (
     name, code, type, class, level, tenant_id, sort_order, is_system, active,
     financial_statement, normal_balance, currency_code, statement_section,
     created_at, updated_at
   )
   SELECT
     s.name,
     s.code,
     s.type::enum_coa_template_accounts_type,
     'other'::enum_coa_template_accounts_class,
     1,
     p.id,
     s.sort_order,
     true,
     true,
     s.financial_statement::enum_coa_template_accounts_financial_statement,
     s.normal_balance::enum_coa_template_accounts_normal_balance,
     'NPR',
     s.statement_section::enum_coa_template_accounts_statement_section,
     now(),
     now()
   FROM tenants p
   CROSS JOIN (
     VALUES
     ${canonicalSeedValues()}
   ) AS s(code, name, type, financial_statement, normal_balance, statement_section, sort_order)
   WHERE p.parent_id IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM coa_template_accounts x
       WHERE x.tenant_id = p.id AND x.code = s.code
     );`,
]

export const PHASE531_DATA_SQL: readonly string[] = [
  ...PHASE531_FORK_TEMPLATES_SQL,
  ...PHASE531_SEED_TEMPLATES_SQL,
]

/** DDL removed by the migration `down`. Data (forks/seeds) is additive and kept. */
export const PHASE531_DOWN_SQL: readonly string[] = [
  `DROP INDEX IF EXISTS coa_template_accounts_statement_section_idx;`,
  `DROP INDEX IF EXISTS gl_accounts_statement_section_idx;`,
  `ALTER TABLE coa_template_accounts DROP COLUMN IF EXISTS statement_section;`,
  `ALTER TABLE gl_accounts DROP COLUMN IF EXISTS statement_section;`,
  `DO $$ BEGIN DROP TYPE IF EXISTS enum_coa_template_accounts_statement_section; EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END $$;`,
  `DO $$ BEGIN DROP TYPE IF EXISTS enum_gl_accounts_statement_section; EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END $$;`,
  `ALTER TABLE account_mappings DROP COLUMN IF EXISTS validation_section_compatible;`,
  `ALTER TABLE account_mappings DROP COLUMN IF EXISTS validation_contra_compatible;`,
  `ALTER TABLE account_mappings DROP COLUMN IF EXISTS validation_legacy_type_tolerated;`,
  `ALTER TABLE account_mappings DROP COLUMN IF EXISTS validation_classification_unresolved;`,
]
