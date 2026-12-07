import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Phase 3 — COA template system.
 *
 * Creates the `coa_template_groups` and `coa_template_accounts` collections
 * (see src/collections/CoaTemplateGroups and CoaTemplateAccounts) with the
 * schema Payload generates for them: enums, tables, sequences, indexes and
 * foreign keys.
 *
 * The previous version of this migration called a non-existent
 * `payload.createCollection()` API and could never run; it is replaced by the
 * plain DDL below. Every statement is idempotent so the migration can be
 * re-run safely (e.g. on databases whose schema was pushed in dev mode).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // --- enums -----------------------------------------------------------------
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_groups_type" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_accounts_type" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_accounts_class" AS ENUM('cash', 'bank', 'other');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_accounts_financial_statement" AS ENUM('balance-sheet', 'income-statement');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_accounts_normal_balance" AS ENUM('debit', 'credit');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_coa_template_accounts_statement_section" AS ENUM('current_asset', 'non_current_asset', 'contra_asset', 'current_liability', 'non_current_liability', 'equity_capital', 'equity_retained_earnings', 'equity_accumulated_fund', 'equity_other', 'income', 'contra_income', 'cost_of_sales', 'contra_cost_of_sales', 'operating_expense', 'other_income', 'other_expense');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)

  // --- sequences -------------------------------------------------------------
  await db.execute(sql`
    CREATE SEQUENCE IF NOT EXISTS "public"."coa_template_groups_id_seq"
      AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
  `)
  await db.execute(sql`
    CREATE SEQUENCE IF NOT EXISTS "public"."coa_template_accounts_id_seq"
      AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
  `)

  // --- tables ----------------------------------------------------------------
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "public"."coa_template_groups" (
      "id" integer NOT NULL,
      "name" character varying NOT NULL,
      "type" "public"."enum_coa_template_groups_type" NOT NULL,
      "parent_id" integer,
      "code" character varying NOT NULL,
      "level" numeric DEFAULT 0,
      "tenant_id" integer,
      "sort_order" numeric DEFAULT 0,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
  `)
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "public"."coa_template_accounts" (
      "id" integer NOT NULL,
      "name" character varying NOT NULL,
      "code" character varying NOT NULL,
      "type" "public"."enum_coa_template_accounts_type" NOT NULL,
      "class" "public"."enum_coa_template_accounts_class" DEFAULT 'other',
      "parent_template_group_id" integer,
      "source_template_account_id" character varying,
      "level" numeric DEFAULT 0,
      "tenant_id" integer,
      "sort_order" numeric DEFAULT 0,
      "is_system" boolean DEFAULT false,
      "active" boolean DEFAULT true,
      "description" character varying,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "financial_statement" "public"."enum_coa_template_accounts_financial_statement",
      "normal_balance" "public"."enum_coa_template_accounts_normal_balance" DEFAULT 'debit',
      "currency_code" character varying DEFAULT 'NPR',
      "statement_section" "public"."enum_coa_template_accounts_statement_section"
    );
  `)

  // --- defaults / ownership --------------------------------------------------
  await db.execute(sql`
    ALTER TABLE "public"."coa_template_groups" ALTER COLUMN "id" SET DEFAULT nextval('public.coa_template_groups_id_seq'::regclass);
  `)
  await db.execute(sql`
    ALTER TABLE "public"."coa_template_accounts" ALTER COLUMN "id" SET DEFAULT nextval('public.coa_template_accounts_id_seq'::regclass);
  `)
  await db.execute(sql`
    ALTER SEQUENCE "public"."coa_template_groups_id_seq" OWNED BY "public"."coa_template_groups"."id";
  `)
  await db.execute(sql`
    ALTER SEQUENCE "public"."coa_template_accounts_id_seq" OWNED BY "public"."coa_template_accounts"."id";
  `)

  // --- primary keys ----------------------------------------------------------
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_groups" ADD CONSTRAINT "coa_template_groups_pkey" PRIMARY KEY ("id");
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN invalid_table_definition THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_accounts" ADD CONSTRAINT "coa_template_accounts_pkey" PRIMARY KEY ("id");
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN invalid_table_definition THEN NULL; END $$;
  `)

  // --- indexes ---------------------------------------------------------------
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_accounts_created_at_idx" ON "public"."coa_template_accounts" USING btree ("created_at");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_accounts_parent_template_group_idx" ON "public"."coa_template_accounts" USING btree ("parent_template_group_id");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_accounts_tenant_idx" ON "public"."coa_template_accounts" USING btree ("tenant_id");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_accounts_updated_at_idx" ON "public"."coa_template_accounts" USING btree ("updated_at");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_groups_created_at_idx" ON "public"."coa_template_groups" USING btree ("created_at");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_groups_parent_idx" ON "public"."coa_template_groups" USING btree ("parent_id");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_groups_tenant_idx" ON "public"."coa_template_groups" USING btree ("tenant_id");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "coa_template_groups_updated_at_idx" ON "public"."coa_template_groups" USING btree ("updated_at");
  `)

  // --- foreign keys ----------------------------------------------------------
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_accounts"
        ADD CONSTRAINT "coa_template_accounts_parent_template_group_id_coa_template_gro"
        FOREIGN KEY ("parent_template_group_id") REFERENCES "public"."coa_template_groups"("id") ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_accounts"
        ADD CONSTRAINT "coa_template_accounts_tenant_id_tenants_id_fk"
        FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_groups"
        ADD CONSTRAINT "coa_template_groups_parent_id_coa_template_groups_id_fk"
        FOREIGN KEY ("parent_id") REFERENCES "public"."coa_template_groups"("id") ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
  await db.execute(sql`
    DO $$ BEGIN
      ALTER TABLE "public"."coa_template_groups"
        ADD CONSTRAINT "coa_template_groups_tenant_id_tenants_id_fk"
        FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE IF EXISTS "public"."coa_template_accounts" CASCADE;`)
  await db.execute(sql`DROP TABLE IF EXISTS "public"."coa_template_groups" CASCADE;`)
  await db.execute(sql`
    DROP TYPE IF EXISTS "public"."enum_coa_template_accounts_statement_section";
    DROP TYPE IF EXISTS "public"."enum_coa_template_accounts_normal_balance";
    DROP TYPE IF EXISTS "public"."enum_coa_template_accounts_financial_statement";
    DROP TYPE IF EXISTS "public"."enum_coa_template_accounts_class";
    DROP TYPE IF EXISTS "public"."enum_coa_template_accounts_type";
    DROP TYPE IF EXISTS "public"."enum_coa_template_groups_type";
  `)
}
