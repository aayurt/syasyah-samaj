import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import {
  PHASE531_DATA_SQL,
  PHASE531_DOWN_SQL,
  PHASE531_SCHEMA_SQL,
} from './helpers/phase531DataMigration'

/**
 * Phase 5.3.1 — Classification & Closing Readiness Foundation.
 *
 * Schema:
 *   gl_accounts.statement_section                        (nullable enum)
 *   coa_template_accounts.statement_section              (nullable enum)
 *   account_mappings.validation_section_compatible        (boolean)
 *   account_mappings.validation_contra_compatible         (boolean)
 *   account_mappings.validation_legacy_type_tolerated     (boolean)
 *   account_mappings.validation_classification_unresolved (boolean)
 *
 * Data (idempotent):
 *   - legacy/global (tenant_id NULL) and cross-parent templates referenced by a
 *     mapping are forked into the mapping's parent entity and the mapping is
 *     repointed at the parent-owned copy;
 *   - the canonical statement-template set is seeded once per parent entity.
 *
 * Existing account/statement classifications are NOT guessed here: the
 * deterministic backfill is a separate, dry-run-first operator step
 * (`scripts/phase531/backfill-statement-sections.ts`).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const statement of PHASE531_SCHEMA_SQL) {
    await db.execute(sql.raw(statement))
  }
  for (const statement of PHASE531_DATA_SQL) {
    await db.execute(sql.raw(statement))
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Data created by `up` (forks + canonical templates) is intentionally
  // retained: dropping it could orphan existing mappings and accounts.
  for (const statement of PHASE531_DOWN_SQL) {
    await db.execute(sql.raw(statement))
  }
}
