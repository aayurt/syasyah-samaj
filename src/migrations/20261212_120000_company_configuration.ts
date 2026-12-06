import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Per-company configuration (Settings reorganisation, Layers 1–3).
 *
 * Adds a `configuration` group to `tenants` holding:
 *   - organisation type (preset),
 *   - module flags,
 *   - transaction-type flags,
 *   - company-role permission overrides (JSON),
 *   - approval rules,
 *   - provenance (preset, version, updated at/by).
 *
 * Every column is nullable: a company with no configuration keeps resolving
 * exactly today's capabilities from the global BillingSettings (see
 * `legacyCompanyConfiguration`). No existing data is rewritten here.
 *
 * Extends the company-role enum on `users.tenants[].roles` with granular
 * roles. Legacy `tenant-admin` / `tenant-viewer` remain valid.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "enum_tenants_configuration_organisation_type" AS ENUM (
        'general', 'trading', 'service', 'non-profit', 'membership', 'other'
      );
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `)

  await db.execute(sql`
    ALTER TABLE "tenants"
      ADD COLUMN IF NOT EXISTS "configuration_organisation_type" "enum_tenants_configuration_organisation_type",
      ADD COLUMN IF NOT EXISTS "configuration_modules_sales" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_purchases" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_inventory" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_fixed_assets" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_expenses" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_bank_reconciliation" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_payroll" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_membership" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_donations" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_grants" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_project_accounting" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_cost_centres" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_modules_departments" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_sales_quote" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_sales_order" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_sales_invoice" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_purchase_order" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_purchase_invoice" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_credit_note" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_debit_note" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_grn" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_delivery_challan" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_payment_voucher" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_receipt_voucher" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_journal_voucher" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_contra" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_petty_cash_voucher" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_membership_receipt" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_donation_receipt" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_transactions_contra_voucher" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_role_permissions" jsonb,
      ADD COLUMN IF NOT EXISTS "configuration_approval_rules_expense_claims_require_approval" boolean,
      ADD COLUMN IF NOT EXISTS "configuration_approval_rules_expense_claims_threshold" numeric,
      ADD COLUMN IF NOT EXISTS "configuration_config_preset" varchar,
      ADD COLUMN IF NOT EXISTS "configuration_config_version" numeric DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "configuration_config_updated_at" timestamp(3) with time zone,
      ADD COLUMN IF NOT EXISTS "configuration_config_updated_by" varchar;
  `)

  await db.execute(sql`
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'company-admin';
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'accountant';
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'manager';
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'data-entry';
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'inventory-manager';
    ALTER TYPE "enum_users_tenants_roles" ADD VALUE IF NOT EXISTS 'auditor';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "tenants"
      DROP COLUMN IF EXISTS "configuration_organisation_type",
      DROP COLUMN IF EXISTS "configuration_modules_sales",
      DROP COLUMN IF EXISTS "configuration_modules_purchases",
      DROP COLUMN IF EXISTS "configuration_modules_inventory",
      DROP COLUMN IF EXISTS "configuration_modules_fixed_assets",
      DROP COLUMN IF EXISTS "configuration_modules_expenses",
      DROP COLUMN IF EXISTS "configuration_modules_bank_reconciliation",
      DROP COLUMN IF EXISTS "configuration_modules_payroll",
      DROP COLUMN IF EXISTS "configuration_modules_membership",
      DROP COLUMN IF EXISTS "configuration_modules_donations",
      DROP COLUMN IF EXISTS "configuration_modules_grants",
      DROP COLUMN IF EXISTS "configuration_modules_project_accounting",
      DROP COLUMN IF EXISTS "configuration_modules_cost_centres",
      DROP COLUMN IF EXISTS "configuration_modules_departments",
      DROP COLUMN IF EXISTS "configuration_transactions_sales_quote",
      DROP COLUMN IF EXISTS "configuration_transactions_sales_order",
      DROP COLUMN IF EXISTS "configuration_transactions_sales_invoice",
      DROP COLUMN IF EXISTS "configuration_transactions_purchase_order",
      DROP COLUMN IF EXISTS "configuration_transactions_purchase_invoice",
      DROP COLUMN IF EXISTS "configuration_transactions_credit_note",
      DROP COLUMN IF EXISTS "configuration_transactions_debit_note",
      DROP COLUMN IF EXISTS "configuration_transactions_grn",
      DROP COLUMN IF EXISTS "configuration_transactions_delivery_challan",
      DROP COLUMN IF EXISTS "configuration_transactions_payment_voucher",
      DROP COLUMN IF EXISTS "configuration_transactions_receipt_voucher",
      DROP COLUMN IF EXISTS "configuration_transactions_journal_voucher",
      DROP COLUMN IF EXISTS "configuration_transactions_contra",
      DROP COLUMN IF EXISTS "configuration_transactions_petty_cash_voucher",
      DROP COLUMN IF EXISTS "configuration_transactions_membership_receipt",
      DROP COLUMN IF EXISTS "configuration_transactions_donation_receipt",
      DROP COLUMN IF EXISTS "configuration_transactions_contra_voucher",
      DROP COLUMN IF EXISTS "configuration_role_permissions",
      DROP COLUMN IF EXISTS "configuration_approval_rules_expense_claims_require_approval",
      DROP COLUMN IF EXISTS "configuration_approval_rules_expense_claims_threshold",
      DROP COLUMN IF EXISTS "configuration_config_preset",
      DROP COLUMN IF EXISTS "configuration_config_version",
      DROP COLUMN IF EXISTS "configuration_config_updated_at",
      DROP COLUMN IF EXISTS "configuration_config_updated_by";
  `)

  await db.execute(sql`DROP TYPE IF EXISTS "enum_tenants_configuration_organisation_type";`)
  // Postgres cannot remove enum values in place; the added company-role values
  // are harmless when the columns above are gone.
}
