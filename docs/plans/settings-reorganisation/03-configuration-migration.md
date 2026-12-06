# Configuration migration — company-scoped settings

Migration: [`src/migrations/20261212_120000_company_configuration.ts`](../../../src/migrations/20261212_120000_company_configuration.ts)

## 1. What the migration does

Adds a nullable `configuration` group to `tenants` and extends the company-role enum on `users.tenants[].roles`.

| Column | Type | Default | Meaning |
| --- | --- | --- | --- |
| `configuration_organisation_type` | enum `enum_tenants_configuration_organisation_type` | `NULL` | `general`, `trading`, `service`, `non-profit`, `membership`, `other` |
| `configuration_modules_*` | `boolean` | `NULL` | 13 module switches; `NULL` means "use legacy/default" |
| `configuration_transactions_*` | `boolean` | `NULL` | 17 document switches (16 visible + legacy `contra_voucher`) |
| `configuration_role_permissions` | `jsonb` | `NULL` | Per-company role overrides: `{ "accountant": ["sales-invoice:view"] }` |
| `configuration_approval_rules_expense_claims_require_approval` | `boolean` | `NULL` | Expense-claim approval workflow on/off |
| `configuration_approval_rules_expense_claims_threshold` | `numeric` | `NULL` | Minimum amount that needs approval (`0` = all) |
| `configuration_config_preset` | `varchar` | `NULL` | Last preset applied |
| `configuration_config_version` | `numeric` | `0` | `0` = never saved; `>0` = explicit configuration |
| `configuration_config_updated_at` | `timestamptz` | `NULL` | Last configuration save |
| `configuration_config_updated_by` | `varchar` | `NULL` | User email/id that last saved |

Enum additions on `enum_users_tenants_roles`:

```sql
company-admin, accountant, manager, data-entry, inventory-manager, auditor
```

Legacy values `tenant-admin` and `tenant-viewer` remain valid and are still recognised by access helpers.

## 2. Why nothing is rewritten

The migration only adds columns. It does **not** copy global settings into every company, because:

- a copy would make a company look explicitly configured and freeze it against future global changes;
- legacy companies must keep resolving exactly as they do today;
- different organisation types need different presets, which cannot be inferred safely from existing rows.

Instead, `configurationFromTenant()` falls back to `legacyCompanyConfiguration()` whenever the row is unconfigured.

## 3. Safe rollout

1. Deploy the migration and restart the app (`docker compose -f docker-compose.yml restart`).
2. Existing companies immediately resolve `source: 'legacy'` and keep working with today's capability flags.
3. Open **Settings → Features & Modules** for a company, choose an organisation type or toggle modules, and press Save.
   This is the first explicit configuration and sets `configVersion` to `1` (or the next version).
4. Repeat per company. Parent/child companies are independent; a child never inherits its parent's configuration.
5. Review **Settings → Roles & Permissions** and **Approval Workflows** for each company.
6. Verify existing vouchers still post and reports still run before enabling optional modules.

## 4. Legacy mapping

`legacyCompanyConfiguration(settings)` in [`src/lib/capabilities.ts`](../../../src/lib/capabilities.ts) maps:

| Legacy global field | Resolved setting |
| --- | --- |
| `payrollEnabled` | `modules.payroll` |
| `bankReconciliationEnabled` | `modules.bankReconciliation` |
| `inventoryEnabled` (if present) | `modules.inventory` |
| `fixedAssetsEnabled` (if present) | `modules.fixedAssets` |
| `membershipEnabled` (if present) | `modules.membership` |
| `transactionTypeToggles.salesQuoteEnabled` etc. | matching `transactions.*` |
| `isNonProfit` | `organisationType` display hint only |

Core modules and core transactions resolve to `true` regardless of legacy flags, because existing posting workflows depend on them.

## 5. Rollback

`down` drops all added `tenants` columns and the organisation-type enum. It cannot remove PostgreSQL enum values; the six added company-role labels remain in `enum_users_tenants_roles` and are harmless.

Rollback does **not** delete users, roles, documents, journal entries or any posted history.

```bash
DATABASE_URI=postgresql://postgres:postgres@127.0.0.1:5433/syasyah \
PAYLOAD_SECRET=dev-secret \
npx payload migrate:down
```

Prefer restoring a database snapshot if a rollback must also remove role assignments.

## 6. Verification queries

```sql
-- Columns present
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_name = 'tenants' AND column_name LIKE 'configuration%'
ORDER BY ordinal_position;

-- Enum values
SELECT enumlabel FROM pg_enum
WHERE enumtypid = 'enum_users_tenants_roles'::regtype
ORDER BY enumsortorder;

-- Companies explicitly configured
SELECT id, name, configuration_organisation_type, configuration_config_version,
       configuration_config_updated_at, configuration_config_updated_by
FROM tenants
ORDER BY configuration_config_version DESC NULLS LAST;

-- Unconfigured companies (still legacy)
SELECT id, name FROM tenants
WHERE configuration_config_version IS NULL OR configuration_config_version = 0;
```

## 7. Post-migration checks

- `GET /api/company-configuration?tenant=<id>` returns `source: 'legacy'` for untouched companies.
- A PATCH sets `source: 'company'` and increments `configVersion`.
- Disabling an optional module removes its document types from resolved capabilities.
- Re-enabling the module restores its default document types.
- Turning off `expenses` makes expense-claim endpoints return `403 FEATURE_DISABLED`.
- Unauthorised company roles receive `403 PERMISSION_DENIED` on posting/approval endpoints.
- Existing posted documents still load and reports render unchanged.

## 8. Operational notes

- Migration runs in Payload's normal migration transaction. `ALTER TYPE ... ADD VALUE IF NOT EXISTS` is supported on PostgreSQL 12+ and is not used in the same transaction until commit.
- The enum type is created inside a `DO` block guarded by `duplicate_object`, so re-running the `up` is harmless.
- The `tenants` table is small (one row per company), so the added nullable columns are cheap.
- No index is required: configuration is read by primary key and cached per Payload instance.
