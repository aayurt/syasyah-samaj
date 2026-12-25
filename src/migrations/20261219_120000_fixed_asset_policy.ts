import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Fixed-asset depreciation & goodwill/intangibles amortisation.
 *
 * Adds the company-scoped accounting policy fields to `tenants`, the
 * configurable asset-category register, the extended fixed-asset fields
 * (method/rate/convention/opening balances/tax book/intangible + goodwill
 * treatment), and the depreciation-run approval/posting workflow.
 *
 * Everything is additive and guarded so it can be re-applied to a database
 * that Payload already schema-pushed in development.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_depreciation_rows_book') THEN
    CREATE TYPE public.enum_fixed_assets_depreciation_rows_book AS ENUM ('financial', 'tax');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_category') THEN
    CREATE TYPE public.enum_fixed_assets_category AS ENUM ('vehicle', 'equipment', 'furniture', 'computer', 'building', 'land', 'other');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_asset_type') THEN
    CREATE TYPE public.enum_fixed_assets_asset_type AS ENUM ('tangible', 'intangible', 'goodwill');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_method') THEN
    CREATE TYPE public.enum_fixed_assets_method AS ENUM ('straight-line', 'declining-balance', 'double-declining-balance', 'units-of-production', 'none');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_frequency') THEN
    CREATE TYPE public.enum_fixed_assets_frequency AS ENUM ('monthly', 'quarterly', 'annual');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_convention') THEN
    CREATE TYPE public.enum_fixed_assets_convention AS ENUM ('next-month', 'full-month', 'pro-rata-days');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_status') THEN
    CREATE TYPE public.enum_fixed_assets_status AS ENUM ('active', 'under-construction', 'inactive', 'fully-depreciated', 'disposed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_tax_class') THEN
    CREATE TYPE public.enum_fixed_assets_tax_class AS ENUM ('A', 'B', 'C', 'D', 'E');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_tax_method') THEN
    CREATE TYPE public.enum_fixed_assets_tax_method AS ENUM ('declining-balance', 'straight-line', 'none');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fixed_assets_disposal_type') THEN
    CREATE TYPE public.enum_fixed_assets_disposal_type AS ENUM ('sale', 'retirement', 'write-off', 'donation');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_asset_categories_asset_type') THEN
    CREATE TYPE public.enum_asset_categories_asset_type AS ENUM ('tangible', 'intangible', 'goodwill');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_asset_categories_method') THEN
    CREATE TYPE public.enum_asset_categories_method AS ENUM ('straight-line', 'declining-balance', 'double-declining-balance', 'units-of-production', 'none');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_asset_categories_frequency') THEN
    CREATE TYPE public.enum_asset_categories_frequency AS ENUM ('monthly', 'quarterly', 'annual');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_asset_categories_convention') THEN
    CREATE TYPE public.enum_asset_categories_convention AS ENUM ('next-month', 'full-month', 'pro-rata-days');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_asset_categories_tax_class') THEN
    CREATE TYPE public.enum_asset_categories_tax_class AS ENUM ('A', 'B', 'C', 'D', 'E');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_depreciation_runs_book') THEN
    CREATE TYPE public.enum_depreciation_runs_book AS ENUM ('financial', 'tax');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_depreciation_runs_status') THEN
    CREATE TYPE public.enum_depreciation_runs_status AS ENUM ('draft', 'approved', 'posted', 'void');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_depreciation_runs_frequency') THEN
    CREATE TYPE public.enum_depreciation_runs_frequency AS ENUM ('monthly', 'quarterly', 'annual');
  END IF;
  -- Short dbNames used by the tenant accounting-policy fields.
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='fw') THEN
    CREATE TYPE public.fw AS ENUM ('full-nfrs-2024', 'nfrs-smes', 'nas-npo', 'other-gaap');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='def_method') THEN
    CREATE TYPE public.def_method AS ENUM ('straight-line', 'declining-balance', 'double-declining-balance', 'units-of-production', 'none');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='def_freq') THEN
    CREATE TYPE public.def_freq AS ENUM ('monthly', 'quarterly', 'annual');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='def_conv') THEN
    CREATE TYPE public.def_conv AS ENUM ('next-month', 'full-month', 'pro-rata-days');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='gw_treat') THEN
    CREATE TYPE public.gw_treat AS ENUM ('amortise', 'impairment-only');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='tax_method') THEN
    CREATE TYPE public.tax_method AS ENUM ('declining-balance', 'straight-line');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='tax_basis') THEN
    CREATE TYPE public.tax_basis AS ENUM ('declining-balance', 'straight-line');
  END IF;
END $$;

-- Older installs already had a narrower fixed-asset status/category enum.
ALTER TYPE public.enum_fixed_assets_status ADD VALUE IF NOT EXISTS 'under-construction';
ALTER TYPE public.enum_fixed_assets_status ADD VALUE IF NOT EXISTS 'inactive';
ALTER TYPE public.enum_fixed_assets_status ADD VALUE IF NOT EXISTS 'fully-depreciated';
ALTER TYPE public.enum_fixed_assets_category ADD VALUE IF NOT EXISTS 'vehicle';
ALTER TYPE public.enum_fixed_assets_category ADD VALUE IF NOT EXISTS 'building';
ALTER TYPE public.enum_fixed_assets_category ADD VALUE IF NOT EXISTS 'land';
ALTER TYPE public.enum_fixed_assets_category ADD VALUE IF NOT EXISTS 'other';

-- ---------------------------------------------------------------------------
-- Company-scoped accounting policy (tenants.configuration.accountingPolicy)
-- ---------------------------------------------------------------------------
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_framework" public.fw DEFAULT 'nfrs-smes';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_framework_version" varchar DEFAULT '2024';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_framework_name" varchar;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_default_method" public.def_method DEFAULT 'straight-line';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_default_frequency" public.def_freq DEFAULT 'annual';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_default_convention" public.def_conv DEFAULT 'next-month';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_default_useful_life_years" numeric DEFAULT 5;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_default_residual_percent" numeric DEFAULT 0;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_goodwill_treatment" public.gw_treat DEFAULT 'amortise';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_goodwill_useful_life_years" numeric DEFAULT 10;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_goodwill_treatment_override" boolean DEFAULT false;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_goodwill_override_reason" varchar;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_tax_depreciation_enabled" boolean DEFAULT true;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_tax_depreciation_method" public.tax_method DEFAULT 'declining-balance';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_asset_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_accumulated_depreciation_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_depreciation_expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_goodwill_cost_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_accumulated_amortisation_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_amortisation_expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_impairment_loss_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_revaluation_surplus_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "configuration_accounting_policy_disposal_gain_loss_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;

CREATE TABLE IF NOT EXISTS "tax_dep_classes" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" varchar PRIMARY KEY NOT NULL,
  "code" varchar NOT NULL,
  "name" varchar NOT NULL,
  "rate_percent" numeric NOT NULL,
  "basis" public.tax_basis DEFAULT 'declining-balance',
  "notes" varchar
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tax_dep_classes_parent_id_fk') THEN
    ALTER TABLE "tax_dep_classes" ADD CONSTRAINT "tax_dep_classes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "tenants"("id") ON DELETE cascade;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "tax_dep_classes_order_idx" ON "tax_dep_classes" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "tax_dep_classes_parent_id_idx" ON "tax_dep_classes" USING btree ("_parent_id");

-- ---------------------------------------------------------------------------
-- Billing settings: goodwill / amortisation / impairment accounts
-- ---------------------------------------------------------------------------
ALTER TABLE "billing_settings" ADD COLUMN IF NOT EXISTS "goodwill_cost_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "billing_settings" ADD COLUMN IF NOT EXISTS "accumulated_amortisation_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "billing_settings" ADD COLUMN IF NOT EXISTS "amortisation_expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "billing_settings" ADD COLUMN IF NOT EXISTS "impairment_loss_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "billing_settings" ADD COLUMN IF NOT EXISTS "revaluation_surplus_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;

-- ---------------------------------------------------------------------------
-- Asset categories (company-scoped)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "asset_categories" (
  "id" serial PRIMARY KEY NOT NULL,
  "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE set null,
  "code" varchar NOT NULL,
  "name" varchar NOT NULL,
  "description" varchar,
  "asset_type" public.enum_asset_categories_asset_type NOT NULL DEFAULT 'tangible',
  "method" public.enum_asset_categories_method NOT NULL DEFAULT 'straight-line',
  "useful_life_years" numeric NOT NULL DEFAULT 5,
  "annual_rate_percent" numeric,
  "residual_percent" numeric DEFAULT 0,
  "frequency" public.enum_asset_categories_frequency DEFAULT 'annual',
  "convention" public.enum_asset_categories_convention DEFAULT 'next-month',
  "tax_class" public.enum_asset_categories_tax_class,
  "tax_rate_percent" numeric,
  "asset_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null,
  "accumulated_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null,
  "expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null,
  "active" boolean DEFAULT true,
  "is_default" boolean DEFAULT false,
  "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "asset_categories_tenant_idx" ON "asset_categories" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "asset_categories_code_idx" ON "asset_categories" USING btree ("code");
CREATE INDEX IF NOT EXISTS "asset_categories_asset_account_idx" ON "asset_categories" USING btree ("asset_account_id");
CREATE INDEX IF NOT EXISTS "asset_categories_accumulated_account_idx" ON "asset_categories" USING btree ("accumulated_account_id");
CREATE INDEX IF NOT EXISTS "asset_categories_expense_account_idx" ON "asset_categories" USING btree ("expense_account_id");
CREATE INDEX IF NOT EXISTS "asset_categories_updated_at_idx" ON "asset_categories" USING btree ("updated_at");
CREATE INDEX IF NOT EXISTS "asset_categories_created_at_idx" ON "asset_categories" USING btree ("created_at");

-- ---------------------------------------------------------------------------
-- Depreciation runs (workflow + bookkeeping bridge)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "depreciation_runs" (
  "id" serial PRIMARY KEY NOT NULL,
  "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE set null,
  "run_number" varchar NOT NULL,
  "book" public.enum_depreciation_runs_book NOT NULL DEFAULT 'financial',
  "status" public.enum_depreciation_runs_status NOT NULL DEFAULT 'draft',
  "frequency" public.enum_depreciation_runs_frequency DEFAULT 'annual',
  "period_start" timestamp(3) with time zone NOT NULL,
  "period_end" timestamp(3) with time zone NOT NULL,
  "as_of_date" timestamp(3) with time zone,
  "fiscal_year_id" integer REFERENCES "fiscal_years"("id") ON DELETE set null,
  "idempotency_key" varchar,
  "asset_count" numeric DEFAULT 0,
  "line_count" numeric DEFAULT 0,
  "total_amount" numeric DEFAULT 0,
  "opening_accumulated" numeric DEFAULT 0,
  "closing_accumulated" numeric DEFAULT 0,
  "currency" varchar DEFAULT 'NPR',
  "notes" varchar,
  "prepared_by" varchar,
  "prepared_at" timestamp(3) with time zone,
  "approved_by" varchar,
  "approved_at" timestamp(3) with time zone,
  "posted_by" varchar,
  "posted_at" timestamp(3) with time zone,
  "voided_by" varchar,
  "voided_at" timestamp(3) with time zone,
  "void_reason" varchar,
  "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "depreciation_runs_tenant_idx" ON "depreciation_runs" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_run_number_idx" ON "depreciation_runs" USING btree ("run_number");
CREATE INDEX IF NOT EXISTS "depreciation_runs_fiscal_year_idx" ON "depreciation_runs" USING btree ("fiscal_year_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_idempotency_key_idx" ON "depreciation_runs" USING btree ("idempotency_key");
CREATE INDEX IF NOT EXISTS "depreciation_runs_updated_at_idx" ON "depreciation_runs" USING btree ("updated_at");
CREATE INDEX IF NOT EXISTS "depreciation_runs_created_at_idx" ON "depreciation_runs" USING btree ("created_at");

CREATE TABLE IF NOT EXISTS "depreciation_runs_warnings" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" varchar PRIMARY KEY NOT NULL,
  "message" varchar
);
CREATE TABLE IF NOT EXISTS "depreciation_runs_lines" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" varchar PRIMARY KEY NOT NULL,
  "asset_id" integer REFERENCES "fixed_assets"("id") ON DELETE set null,
  "code" varchar,
  "name" varchar,
  "asset_type" varchar,
  "method" varchar,
  "rate_percent" numeric,
  "period_start" timestamp(3) with time zone,
  "period_end" timestamp(3) with time zone,
  "date" timestamp(3) with time zone,
  "amount" numeric NOT NULL,
  "opening_accumulated" numeric,
  "closing_accumulated" numeric,
  "net_book_value" numeric,
  "expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null,
  "accumulated_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null,
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE set null,
  "warning" varchar
);
CREATE TABLE IF NOT EXISTS "depreciation_runs_journal_entries" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" varchar PRIMARY KEY NOT NULL,
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE set null
);
CREATE TABLE IF NOT EXISTS "depreciation_runs_reversal_entries" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" varchar PRIMARY KEY NOT NULL,
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE set null
);
CREATE INDEX IF NOT EXISTS "depreciation_runs_warnings_order_idx" ON "depreciation_runs_warnings" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "depreciation_runs_warnings_parent_id_idx" ON "depreciation_runs_warnings" USING btree ("_parent_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_order_idx" ON "depreciation_runs_lines" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_parent_id_idx" ON "depreciation_runs_lines" USING btree ("_parent_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_asset_idx" ON "depreciation_runs_lines" USING btree ("asset_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_expense_account_idx" ON "depreciation_runs_lines" USING btree ("expense_account_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_accumulated_account_idx" ON "depreciation_runs_lines" USING btree ("accumulated_account_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_lines_journal_entry_idx" ON "depreciation_runs_lines" USING btree ("journal_entry_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_journal_entries_order_idx" ON "depreciation_runs_journal_entries" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "depreciation_runs_journal_entries_parent_id_idx" ON "depreciation_runs_journal_entries" USING btree ("_parent_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_journal_entries_journal_entry_idx" ON "depreciation_runs_journal_entries" USING btree ("journal_entry_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_reversal_entries_order_idx" ON "depreciation_runs_reversal_entries" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "depreciation_runs_reversal_entries_parent_id_idx" ON "depreciation_runs_reversal_entries" USING btree ("_parent_id");
CREATE INDEX IF NOT EXISTS "depreciation_runs_reversal_entries_journal_entry_idx" ON "depreciation_runs_reversal_entries" USING btree ("journal_entry_id");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'depreciation_runs_warnings_parent_id_fk') THEN
    ALTER TABLE "depreciation_runs_warnings" ADD CONSTRAINT "depreciation_runs_warnings_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "depreciation_runs"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'depreciation_runs_lines_parent_id_fk') THEN
    ALTER TABLE "depreciation_runs_lines" ADD CONSTRAINT "depreciation_runs_lines_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "depreciation_runs"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'depreciation_runs_journal_entries_parent_id_fk') THEN
    ALTER TABLE "depreciation_runs_journal_entries" ADD CONSTRAINT "depreciation_runs_journal_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "depreciation_runs"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'depreciation_runs_reversal_entries_parent_id_fk') THEN
    ALTER TABLE "depreciation_runs_reversal_entries" ADD CONSTRAINT "depreciation_runs_reversal_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "depreciation_runs"("id") ON DELETE cascade;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Fixed assets: policy, opening balances, tax book, intangibles/goodwill,
-- disposal, documents
-- ---------------------------------------------------------------------------
ALTER TABLE "fixed_assets" ALTER COLUMN "status" TYPE public.enum_fixed_assets_status USING "status"::text::public.enum_fixed_assets_status;
ALTER TABLE "fixed_assets" ALTER COLUMN "category" TYPE public.enum_fixed_assets_category USING "category"::text::public.enum_fixed_assets_category;
ALTER TABLE "fixed_assets" ALTER COLUMN "status" SET DEFAULT 'active'::public.enum_fixed_assets_status;
ALTER TABLE "fixed_assets" ALTER COLUMN "category" SET DEFAULT 'other'::public.enum_fixed_assets_category;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "category_ref_id" integer REFERENCES "asset_categories"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "asset_type" public.enum_fixed_assets_asset_type DEFAULT 'tangible';
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "available_for_use_date" timestamp(3) with time zone;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "depreciation_start_date" timestamp(3) with time zone;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "opening_accumulated_depreciation" numeric DEFAULT 0;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "opening_as_of_date" timestamp(3) with time zone;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "method" public.enum_fixed_assets_method;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "annual_rate_percent" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "frequency" public.enum_fixed_assets_frequency;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "convention" public.enum_fixed_assets_convention;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "residual_percent" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "remaining_life_years" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "units_estimated_total" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "units_produced" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "units_already_depreciated" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "description" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "supplier" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "invoice_number" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "serial_number" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "branch_id" integer REFERENCES "tenants"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "goodwill_cash_generating_unit" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "impairment_loss" numeric DEFAULT 0;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "last_impairment_date" timestamp(3) with time zone;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "tax_class" public.enum_fixed_assets_tax_class;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "tax_method" public.enum_fixed_assets_tax_method;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "tax_rate_percent" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "tax_opening_accumulated" numeric DEFAULT 0;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "asset_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "accumulated_depreciation_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "depreciation_expense_account_id" integer REFERENCES "gl_accounts"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_date" timestamp(3) with time zone;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_type" public.enum_fixed_assets_disposal_type;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_proceeds" numeric DEFAULT 0;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_gain_loss" numeric;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE set null;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "disposal_remarks" varchar;
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "last_depreciation_run_id" integer REFERENCES "depreciation_runs"("id") ON DELETE set null;
CREATE INDEX IF NOT EXISTS "fixed_assets_category_ref_idx" ON "fixed_assets" USING btree ("category_ref_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_branch_idx" ON "fixed_assets" USING btree ("branch_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_asset_account_idx" ON "fixed_assets" USING btree ("asset_account_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_accumulated_depreciation_account_idx" ON "fixed_assets" USING btree ("accumulated_depreciation_account_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_depreciation_expense_account_idx" ON "fixed_assets" USING btree ("depreciation_expense_account_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_disposal_journal_entry_idx" ON "fixed_assets" USING btree ("disposal_journal_entry_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_last_depreciation_run_idx" ON "fixed_assets" USING btree ("last_depreciation_run_id");

ALTER TABLE "fixed_assets_depreciation_rows" ADD COLUMN IF NOT EXISTS "book" public.enum_fixed_assets_depreciation_rows_book DEFAULT 'financial';
ALTER TABLE "fixed_assets_depreciation_rows" ADD COLUMN IF NOT EXISTS "run" varchar;

ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "asset_categories_id" integer;
ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "depreciation_runs_id" integer;
CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_asset_categories_id_idx" ON "payload_locked_documents_rels" USING btree ("asset_categories_id");
CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_depreciation_runs_id_idx" ON "payload_locked_documents_rels" USING btree ("depreciation_runs_id");

CREATE TABLE IF NOT EXISTS "fixed_assets_rels" (
  "id" serial PRIMARY KEY NOT NULL,
  "order" integer,
  "parent_id" integer NOT NULL REFERENCES "fixed_assets"("id") ON DELETE cascade,
  "path" varchar NOT NULL,
  "media_id" integer REFERENCES "media"("id") ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS "fixed_assets_rels_order_idx" ON "fixed_assets_rels" USING btree ("order");
CREATE INDEX IF NOT EXISTS "fixed_assets_rels_parent_idx" ON "fixed_assets_rels" USING btree ("parent_id");
CREATE INDEX IF NOT EXISTS "fixed_assets_rels_path_idx" ON "fixed_assets_rels" USING btree ("path");
CREATE INDEX IF NOT EXISTS "fixed_assets_rels_media_id_idx" ON "fixed_assets_rels" USING btree ("media_id");
`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP TABLE IF EXISTS "fixed_assets_rels" CASCADE;
    ALTER TABLE "fixed_assets_depreciation_rows" DROP COLUMN IF EXISTS "book";
    ALTER TABLE "fixed_assets_depreciation_rows" DROP COLUMN IF EXISTS "run";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "last_depreciation_run_id";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_remarks";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_journal_entry_id";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_gain_loss";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_proceeds";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_type";
    ALTER TABLE "fixed_assets" DROP COLUMN IF EXISTS "disposal_date";
    DROP TABLE IF EXISTS "depreciation_runs_reversal_entries" CASCADE;
    DROP TABLE IF EXISTS "depreciation_runs_journal_entries" CASCADE;
    DROP TABLE IF EXISTS "depreciation_runs_lines" CASCADE;
    DROP TABLE IF EXISTS "depreciation_runs_warnings" CASCADE;
    DROP TABLE IF EXISTS "depreciation_runs" CASCADE;
    DROP TABLE IF EXISTS "asset_categories" CASCADE;
    DROP TABLE IF EXISTS "tax_dep_classes" CASCADE;
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_framework";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_framework_version";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_framework_name";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_default_method";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_default_frequency";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_default_convention";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_default_useful_life_years";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_default_residual_percent";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_goodwill_treatment";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_goodwill_useful_life_years";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_goodwill_treatment_override";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_goodwill_override_reason";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_tax_depreciation_enabled";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_tax_depreciation_method";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_asset_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_accumulated_depreciation_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_depreciation_expense_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_goodwill_cost_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_accumulated_amortisation_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_amortisation_expense_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_impairment_loss_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_revaluation_surplus_account_id";
    ALTER TABLE "tenants" DROP COLUMN IF EXISTS "configuration_accounting_policy_disposal_gain_loss_account_id";
    ALTER TABLE "billing_settings" DROP COLUMN IF EXISTS "goodwill_cost_account_id";
    ALTER TABLE "billing_settings" DROP COLUMN IF EXISTS "accumulated_amortisation_account_id";
    ALTER TABLE "billing_settings" DROP COLUMN IF EXISTS "amortisation_expense_account_id";
    ALTER TABLE "billing_settings" DROP COLUMN IF EXISTS "impairment_loss_account_id";
    ALTER TABLE "billing_settings" DROP COLUMN IF EXISTS "revaluation_surplus_account_id";
  `)
}
