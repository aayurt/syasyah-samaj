# 04 — Data Migration Plan

Phase 1.x — Chart of Accounts Group Integrity
Date: 2026-12-03

## 1. Migration scope

This phase performs **no row data migration**. There is nothing to backfill or
merge: the 35 company-owned headings are already correct, and the 26 legacy
shared rows are deliberately retained (`03-duplicate-resolution-matrix.md`).

The only schema change is two **partial unique indexes** that enforce the
ownership/uniqueness policy from `02-canonical-hierarchy-and-ownership.md`:

| Migration id | File | Contents |
| --- | --- | --- |
| `20261210_120000_account_groups_integrity` | `src/migrations/20261210_120000_account_groups_integrity.ts` | `up`: create `account_groups_tenant_code_uidx`, `account_groups_tenant_parent_name_uidx`; `down`: drop both |

Both indexes are partial (`WHERE tenant_id IS NOT NULL`) so the legacy shared
rows are excluded and cannot block the migration. `up` uses
`CREATE UNIQUE INDEX IF NOT EXISTS`; `down` uses `DROP INDEX IF EXISTS` — the
migration is re-runnable in both directions. No table, column, row, sequence or
reference is modified.

```sql
CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_code_uidx"
ON "account_groups" ("tenant_id", lower(btrim("code")))
WHERE "tenant_id" IS NOT NULL AND "code" IS NOT NULL AND btrim("code") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_parent_name_uidx"
ON "account_groups" ("tenant_id", COALESCE("parent_id", 0), lower(btrim("name")))
WHERE "tenant_id" IS NOT NULL;
```

## 2. Pre-flight dry run (executed 2026-12-03)

Run **before** creating the indexes; a non-zero result must stop the migration
and be resolved manually (never auto-merged).

```sql
-- 1) duplicate code within a company
SELECT tenant_id, lower(btrim(code)) AS norm_code, count(*)
FROM account_groups
WHERE tenant_id IS NOT NULL AND code IS NOT NULL AND btrim(code) <> ''
GROUP BY 1, 2 HAVING count(*) > 1;

-- 2) duplicate sibling name within a company
SELECT tenant_id, COALESCE(parent_id, 0) AS parent_key, lower(btrim(name)) AS norm_name, count(*)
FROM account_groups
WHERE tenant_id IS NOT NULL
GROUP BY 1, 2, 3 HAVING count(*) > 1;

-- 3) cross-company parent links
SELECT c.id, c.tenant_id AS child_tenant, p.tenant_id AS parent_tenant
FROM account_groups c JOIN account_groups p ON p.id = c.parent_id
WHERE c.tenant_id IS DISTINCT FROM p.tenant_id;

-- 4) cycles (should be empty; there are no parents today)
-- recursive walk from each row upward, flag rows that re-enter their own chain
```

Result against the current database:

| Check | Rows violating | Verdict |
| --- | ---: | --- |
| Duplicate `(tenant, code)` | **0** | safe |
| Duplicate `(tenant, parent, name)` | **0** | safe |
| Cross-company parents | **0** | safe |
| Cycles / self-parents | **0** (0 rows with parents) | safe |

Population snapshot used for the decision: `tenant_owned_groups = 35`,
`shared_groups = 26`.

## 3. Application

### Path A — standard `payload migrate` (fresh / production databases)

The migration is registered in `src/migrations/index.ts` as
`migration_20261210_120000_account_groups_integrity` (last entry). A standard
`pnpm payload migrate` applies it in a transaction. If a pre-existing duplicate
existed, the transaction rolls back and the migration fails loudly — by design.

### Path B — manual application on the local dev database (performed)

The local dev database has been maintained with Payload's dev push flow and its
`payload_migrations` table contains only the bootstrap `dev` row, so there is no
batch history to extend. The two statements from the migration `up` were applied
directly on 2026-12-03:

```bash
docker compose exec -T db psql -U postgres -d syasyah -v ON_ERROR_STOP=1 -c '
CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_code_uidx" ...;
CREATE UNIQUE INDEX IF NOT EXISTS "account_groups_tenant_parent_name_uidx" ...;'
```

Both statements returned `CREATE INDEX`; verification:

```sql
SELECT indexname FROM pg_indexes
WHERE tablename = 'account_groups' AND indexname LIKE '%uidx';
-- account_groups_tenant_code_uidx
-- account_groups_tenant_parent_name_uidx
```

No `payload_migrations` row was inserted for the dev database because the
dev-push workflow does not use the migration ledger; the migration file is the
source of truth for deployed environments. If the team wants the ledger to
reflect reality in dev, run `payload migrate` in an environment whose migration
directory is clean (see residual risk R2).

## 4. Verification probes (executed)

All probes were run inside rolled-back transactions, so the database is
unchanged (confirmed afterwards: `SELECT count(*) ... WHERE code LIKE 'zzz%'`
= 0).

| Probe | Expectation | Result |
| --- | --- | --- |
| Insert `(' 1 ')` for tenant 3 (already owns code `1`) | rejected 23505 by `account_groups_tenant_code_uidx` | rejected: `Key (tenant_id, lower(btrim(code::text)))=(3, 1) already exists` |
| Insert code `zzz-probe` for tenants 3 and 10 | allowed (cross-company repeat) | both inserted, count = 2, rolled back |
| Insert shared `tenant = null` duplicate `G` | allowed (excluded from index) | already 26 such rows exist; index creation succeeded |

## 5. Rollback

```bash
pnpm payload migrate:down            # runs the registered down(): drops both indexes
# or manually:
docker compose exec -T db psql -U postgres -d syasyah -c '
DROP INDEX IF EXISTS "account_groups_tenant_code_uidx";
DROP INDEX IF EXISTS "account_groups_tenant_parent_name_uidx";'
```

Rollback removes only the constraints; no data is touched, so all headings and
references survive a down/up cycle.

## 6. Effect on existing references

The migration does not move or delete rows, therefore:

- `gl_accounts.group_id` values are unchanged (516 grouped accounts).
- `account_groups.parent_id` values are unchanged (all null today).
- No journal, opening balance, mapping, template or reporting record changes.
- The only behavioural change is that a duplicate insert now fails at the
  database, in addition to the hook-level error.

## 7. Post-migration compatibility check

The application can start before or after the migration: hooks already reject
the same duplicates, and the indexes only harden the same rule. No code reads
these index names.

## 8. Residual risks / notes

| id | Risk | Mitigation |
| --- | --- | --- |
| R1 | A future legitimate need for two headings with the same code in one company is blocked | Policy decision: one code per company. If needed, revise `03`/`02` and drop the index in a new migration. |
| R2 | `payload migrate` currently fails to load on this checkout because `src/migrations/phase531Classification.pg.integration.test.ts` is picked up by the CLI's migration reader (`ReferenceError: beforeAll is not defined`). This pre-dates the change. | Move that integration test outside `src/migrations/` (e.g. to `src/utilities/`) or exclude it before relying on the CLI in CI/production; until then use Path B SQL for dev and fix the test location before the production deploy. Documented in `07` risks. |
| R3 | Legacy shared rows (`tenant_id` null) are exempt from both indexes | Intended. A separate approved cleanup can delete them; the migration need not change. |
| R4 | Case/whitespace normalization uses `lower(btrim(...))`; exotic Unicode case variants may not collide | Acceptable for this codebase (ASCII account codes/names); application hooks use the same normalization. |
