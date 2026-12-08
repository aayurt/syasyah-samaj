import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Donation management + membership fee management.
 *
 * Adds the four new collections (`funds`, `fund_ledger_entries`,
 * `membership_fee_schedules`, `membership_transactions`), the journal-line
 * table for manual vouchers, and the new columns on `documents`, `parties`,
 * `members`, `membership_types` and `billing_settings` that the donation and
 * membership models depend on.
 *
 * Everything is additive (`IF NOT EXISTS` / `pg_constraint` guards), so the
 * migration is safe to re-run against a development database that was already
 * schema-pushed.
 *
 * Not reversible by Postgres: enum labels added to `enum_doc_sequences_doc_type`
 * (document types registered for numbering). Removing them would invalidate any
 * series row already created; the `down` therefore leaves those labels in place.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_billing_settings_donation_policy_donated_services_policy') THEN
    CREATE TYPE public.enum_billing_settings_donation_policy_donated_services_policy AS ENUM ('memo-only', 'income-and-expense');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_billing_settings_donation_policy_in_kind_asset_policy') THEN
    CREATE TYPE public.enum_billing_settings_donation_policy_in_kind_asset_policy AS ENUM ('capitalise', 'expense');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_billing_settings_donation_policy_in_kind_consumable_policy') THEN
    CREATE TYPE public.enum_billing_settings_donation_policy_in_kind_consumable_policy AS ENUM ('inventory', 'expense');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_billing_settings_donation_policy_restricted_handling') THEN
    CREATE TYPE public.enum_billing_settings_donation_policy_restricted_handling AS ENUM ('income', 'deferred-liability', 'refundable-advance');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_billing_settings_membership_policy_deferral_policy') THEN
    CREATE TYPE public.enum_billing_settings_membership_policy_deferral_policy AS ENUM ('recognise-immediately', 'defer');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_approval_approval_status') THEN
    CREATE TYPE public.enum_documents_approval_approval_status AS ENUM ('draft', 'submitted', 'approved', 'rejected');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_donation_category') THEN
    CREATE TYPE public.enum_documents_donation_category AS ENUM ('individual', 'corporate', 'community', 'government', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_donation_in_kind_category') THEN
    CREATE TYPE public.enum_documents_donation_in_kind_category AS ENUM ('fixed-asset', 'inventory', 'consumable', 'service', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_donation_in_kind_valuation_method') THEN
    CREATE TYPE public.enum_documents_donation_in_kind_valuation_method AS ENUM ('market', 'invoice', 'declared', 'independent', 'na');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_donation_type') THEN
    CREATE TYPE public.enum_documents_donation_type AS ENUM ('monetary', 'in-kind');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_payment_method') THEN
    CREATE TYPE public.enum_documents_payment_method AS ENUM ('cash', 'bank', 'cheque', 'mobile-wallet', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_documents_restriction') THEN
    CREATE TYPE public.enum_documents_restriction AS ENUM ('unrestricted', 'restricted', 'project', 'program', 'purpose', 'endowment');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fund_ledger_entries_direction') THEN
    CREATE TYPE public.enum_fund_ledger_entries_direction AS ENUM ('in', 'out');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fund_ledger_entries_source') THEN
    CREATE TYPE public.enum_fund_ledger_entries_source AS ENUM ('donation', 'membership', 'manual', 'release');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_fund_ledger_entries_type') THEN
    CREATE TYPE public.enum_fund_ledger_entries_type AS ENUM ('contribution', 'utilisation', 'release', 'adjustment', 'reversal');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_funds_fund_type') THEN
    CREATE TYPE public.enum_funds_fund_type AS ENUM ('general', 'restricted', 'endowment', 'project', 'emergency', 'building', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_funds_restriction') THEN
    CREATE TYPE public.enum_funds_restriction AS ENUM ('unrestricted', 'restricted', 'endowment', 'project', 'program', 'purpose');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_funds_status') THEN
    CREATE TYPE public.enum_funds_status AS ENUM ('active', 'closed');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_members_membership_status') THEN
    CREATE TYPE public.enum_members_membership_status AS ENUM ('active', 'expired', 'suspended', 'inactive', 'lifetime');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_fee_schedules_override_requires_role') THEN
    CREATE TYPE public.enum_membership_fee_schedules_override_requires_role AS ENUM ('super-admin', 'admin', 'central-exec', 'central-treasurer', 'illaka-chair', 'illaka-treasurer');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_fee_schedules_status') THEN
    CREATE TYPE public.enum_membership_fee_schedules_status AS ENUM ('active', 'superseded');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_transactions_fee_type') THEN
    CREATE TYPE public.enum_membership_transactions_fee_type AS ENUM ('new-registration', 'renewal', 'lifetime', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_transactions_payment_method') THEN
    CREATE TYPE public.enum_membership_transactions_payment_method AS ENUM ('cash', 'bank', 'cheque', 'mobile-wallet', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_transactions_status') THEN
    CREATE TYPE public.enum_membership_transactions_status AS ENUM ('draft', 'submitted', 'approved', 'posted', 'rejected', 'reversed', 'cancelled');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_types_category') THEN
    CREATE TYPE public.enum_membership_types_category AS ENUM ('general', 'annual', 'institutional', 'patron', 'honorary', 'lifetime', 'student', 'other');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_membership_types_validity_rule') THEN
    CREATE TYPE public.enum_membership_types_validity_rule AS ENUM ('fixed-months', 'calendar-year', 'lifetime');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_parties_donor_status') THEN
    CREATE TYPE public.enum_parties_donor_status AS ENUM ('active', 'inactive', 'blocked');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='enum_parties_donor_type') THEN
    CREATE TYPE public.enum_parties_donor_type AS ENUM ('individual', 'corporate', 'trust', 'foundation', 'government', 'anonymous', 'other');
  END IF;
END $$;

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'asset-disposal';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'bank-payment';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'bank-receipt';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'bank-transfer';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'depreciation-journal';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'expense-voucher';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'fixed-asset-acquisition';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'opening-balance';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'purchase-return';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'sales-return';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'stock-adjustment';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'stock-issue';

ALTER TYPE public.enum_doc_sequences_doc_type ADD VALUE IF NOT EXISTS 'stock-transfer';

CREATE TABLE IF NOT EXISTS public.documents_journal_lines (

    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    account_id integer,
    debit numeric,
    credit numeric,
    memo character varying
);

CREATE TABLE IF NOT EXISTS public.fund_ledger_entries (

    id integer NOT NULL,
    fund_id integer NOT NULL,
    tenant_id integer NOT NULL,
    date timestamp(3) with time zone NOT NULL,
    date_bs character varying,
    fiscal_year_id integer,
    document_id integer,
    journal_entry_id integer,
    membership_transaction_id integer,
    type public.enum_fund_ledger_entries_type NOT NULL,
    direction public.enum_fund_ledger_entries_direction NOT NULL,
    amount numeric NOT NULL,
    narration character varying,
    source public.enum_fund_ledger_entries_source,
    posted_by character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.funds (

    id integer NOT NULL,
    code character varying NOT NULL,
    name character varying NOT NULL,
    tenant_id integer NOT NULL,
    restriction public.enum_funds_restriction DEFAULT 'unrestricted'::public.enum_funds_restriction NOT NULL,
    fund_type public.enum_funds_fund_type DEFAULT 'general'::public.enum_funds_fund_type,
    description character varying,
    purpose character varying,
    start_date timestamp(3) with time zone,
    end_date timestamp(3) with time zone,
    income_account_id integer,
    liability_account_id integer,
    utilization_account_id integer,
    release_account_id integer,
    bank_account_id integer,
    status public.enum_funds_status DEFAULT 'active'::public.enum_funds_status,
    notes character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.membership_fee_schedules (

    id integer NOT NULL,
    category_id integer NOT NULL,
    effective_from timestamp(3) with time zone NOT NULL,
    effective_to timestamp(3) with time zone,
    fee numeric NOT NULL,
    currency character varying DEFAULT 'NPR'::character varying,
    duration_months numeric,
    allow_discount boolean DEFAULT false,
    max_discount_pct numeric DEFAULT 0,
    allow_override boolean DEFAULT false,
    approval_threshold numeric,
    status public.enum_membership_fee_schedules_status DEFAULT 'active'::public.enum_membership_fee_schedules_status NOT NULL,
    tenant_id integer,
    notes character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.membership_fee_schedules_override_requires_role (

    "order" integer NOT NULL,
    parent_id integer NOT NULL,
    value public.enum_membership_fee_schedules_override_requires_role,
    id integer NOT NULL
);

CREATE TABLE IF NOT EXISTS public.membership_transactions (

    id integer NOT NULL,
    member_id integer NOT NULL,
    member_code character varying,
    category_id integer NOT NULL,
    fee_type public.enum_membership_transactions_fee_type DEFAULT 'renewal'::public.enum_membership_transactions_fee_type NOT NULL,
    payment_date timestamp(3) with time zone NOT NULL,
    payment_date_bs character varying,
    fiscal_year_id integer,
    valid_from timestamp(3) with time zone NOT NULL,
    valid_to timestamp(3) with time zone,
    is_lifetime boolean DEFAULT false,
    gross_fee numeric NOT NULL,
    discount numeric DEFAULT 0,
    discount_reason character varying,
    override_applied boolean DEFAULT false,
    override_authorised_by character varying,
    gross_fee_override boolean DEFAULT false,
    gross_fee_override_reason character varying,
    gross_fee_override_authorised_by character varying,
    net_amount numeric NOT NULL,
    payment_method public.enum_membership_transactions_payment_method DEFAULT 'bank'::public.enum_membership_transactions_payment_method NOT NULL,
    cash_or_bank_id integer,
    reference_no character varying,
    receipt_number character varying,
    document_id integer,
    status public.enum_membership_transactions_status DEFAULT 'draft'::public.enum_membership_transactions_status NOT NULL,
    submitted_by character varying,
    submitted_at timestamp(3) with time zone,
    approved_by character varying,
    approved_at timestamp(3) with time zone,
    rejected_by character varying,
    rejected_at timestamp(3) with time zone,
    rejection_reason character varying,
    posted_at timestamp(3) with time zone,
    reversed_by character varying,
    reversed_at timestamp(3) with time zone,
    reversal_reason character varying,
    tenant_id integer NOT NULL,
    narration character varying,
    idempotency_key character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE IF NOT EXISTS public.fund_ledger_entries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.fund_ledger_entries_id_seq OWNED BY public.fund_ledger_entries.id;

ALTER TABLE public.fund_ledger_entries ALTER COLUMN id SET DEFAULT nextval('public.fund_ledger_entries_id_seq'::regclass);

CREATE SEQUENCE IF NOT EXISTS public.funds_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.funds_id_seq OWNED BY public.funds.id;

ALTER TABLE public.funds ALTER COLUMN id SET DEFAULT nextval('public.funds_id_seq'::regclass);

CREATE SEQUENCE IF NOT EXISTS public.membership_fee_schedules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.membership_fee_schedules_id_seq OWNED BY public.membership_fee_schedules.id;

ALTER TABLE public.membership_fee_schedules ALTER COLUMN id SET DEFAULT nextval('public.membership_fee_schedules_id_seq'::regclass);

CREATE SEQUENCE IF NOT EXISTS public.membership_fee_schedules_override_requires_role_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.membership_fee_schedules_override_requires_role_id_seq OWNED BY public.membership_fee_schedules_override_requires_role.id;

ALTER TABLE public.membership_fee_schedules_override_requires_role ALTER COLUMN id SET DEFAULT nextval('public.membership_fee_schedules_override_requires_role_id_seq'::regclass);

CREATE SEQUENCE IF NOT EXISTS public.membership_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.membership_transactions_id_seq OWNED BY public.membership_transactions.id;

ALTER TABLE public.membership_transactions ALTER COLUMN id SET DEFAULT nextval('public.membership_transactions_id_seq'::regclass);

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_restricted_handling public.enum_billing_settings_donation_policy_restricted_handling;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_restricted_handling SET DEFAULT 'income'::public.enum_billing_settings_donation_policy_restricted_handling;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_donated_services_policy public.enum_billing_settings_donation_policy_donated_services_policy;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_donated_services_policy SET DEFAULT 'memo-only'::public.enum_billing_settings_donation_policy_donated_services_policy;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_in_kind_asset_policy public.enum_billing_settings_donation_policy_in_kind_asset_policy;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_in_kind_asset_policy SET DEFAULT 'capitalise'::public.enum_billing_settings_donation_policy_in_kind_asset_policy;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_in_kind_consumable_policy public.enum_billing_settings_donation_policy_in_kind_consumable_policy;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_in_kind_consumable_policy SET DEFAULT 'expense'::public.enum_billing_settings_donation_policy_in_kind_consumable_policy;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_donation_approval_enabled boolean;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_donation_approval_enabled SET DEFAULT false;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_unrestricted_income_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_restricted_income_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_deferred_liability_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_refundable_advance_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_in_kind_asset_cost_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_in_kind_expense_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS donation_policy_allow_fund_overdraw boolean;

ALTER TABLE public.billing_settings ALTER COLUMN donation_policy_allow_fund_overdraw SET DEFAULT false;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_deferral_policy public.enum_billing_settings_membership_policy_deferral_policy;

ALTER TABLE public.billing_settings ALTER COLUMN membership_policy_deferral_policy SET DEFAULT 'recognise-immediately'::public.enum_billing_settings_membership_policy_deferral_policy;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_membership_approval_enabled boolean;

ALTER TABLE public.billing_settings ALTER COLUMN membership_policy_membership_approval_enabled SET DEFAULT false;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_prorate_refunds boolean;

ALTER TABLE public.billing_settings ALTER COLUMN membership_policy_prorate_refunds SET DEFAULT false;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_deferred_membership_income_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_membership_fee_income_account_id integer;

ALTER TABLE public.billing_settings ADD COLUMN IF NOT EXISTS membership_policy_membership_discount_account_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS payment_method public.enum_documents_payment_method;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS settlement_account_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS reference_no character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS fund_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS restriction public.enum_documents_restriction;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS project_ref character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS program_ref character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS purpose character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_type public.enum_documents_donation_type;

ALTER TABLE public.documents ALTER COLUMN donation_type SET DEFAULT 'monetary'::public.enum_documents_donation_type;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_category public.enum_documents_donation_category;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_category public.enum_documents_donation_in_kind_category;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_item_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_description character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_qty numeric;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_unit character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_unit_valuation numeric;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_total_valuation numeric;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_valuation_method public.enum_documents_donation_in_kind_valuation_method;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_evidence_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_warehouse character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_asset_category character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_useful_life_years numeric;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_residual_value numeric;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS donation_in_kind_location character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS membership_transaction_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_approval_status public.enum_documents_approval_approval_status;

ALTER TABLE public.documents ALTER COLUMN approval_approval_status SET DEFAULT 'draft'::public.enum_documents_approval_approval_status;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_submitted_by character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_submitted_at timestamp(3) with time zone;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_approved_by character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_approved_at timestamp(3) with time zone;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS approval_rejection_reason character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS idempotency_key character varying;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS reversal_of_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS memorandum boolean;

ALTER TABLE public.documents ALTER COLUMN memorandum SET DEFAULT false;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS bank_account_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS from_account_id integer;

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS to_account_id integer;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS member_code character varying;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS membership_category_id integer;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS membership_status public.enum_members_membership_status;

ALTER TABLE public.members ALTER COLUMN membership_status SET DEFAULT 'inactive'::public.enum_members_membership_status;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS valid_from timestamp(3) with time zone;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS valid_to timestamp(3) with time zone;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS join_date_bs character varying;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS address character varying;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS country character varying;

ALTER TABLE public.members ALTER COLUMN country SET DEFAULT 'Nepal'::character varying;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS code character varying;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS category public.enum_membership_types_category;

ALTER TABLE public.membership_types ALTER COLUMN category SET DEFAULT 'general'::public.enum_membership_types_category;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS duration_months numeric;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS is_lifetime boolean;

ALTER TABLE public.membership_types ALTER COLUMN is_lifetime SET DEFAULT false;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS org_wide boolean;

ALTER TABLE public.membership_types ALTER COLUMN org_wide SET DEFAULT false;

ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS validity_rule public.enum_membership_types_validity_rule;

ALTER TABLE public.membership_types ALTER COLUMN validity_rule SET DEFAULT 'fixed-months'::public.enum_membership_types_validity_rule;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS donor_code character varying;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS donor_type public.enum_parties_donor_type;

ALTER TABLE public.parties ALTER COLUMN donor_type SET DEFAULT 'individual'::public.enum_parties_donor_type;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS contact_person character varying;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS registration_no character varying;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS country character varying;

ALTER TABLE public.parties ALTER COLUMN country SET DEFAULT 'Nepal'::character varying;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS donor_since timestamp(3) with time zone;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS donor_status public.enum_parties_donor_status;

ALTER TABLE public.parties ALTER COLUMN donor_status SET DEFAULT 'active'::public.enum_parties_donor_status;

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS donor_notes character varying;

ALTER TABLE public.payload_locked_documents_rels ADD COLUMN IF NOT EXISTS membership_fee_schedules_id integer;

ALTER TABLE public.payload_locked_documents_rels ADD COLUMN IF NOT EXISTS membership_transactions_id integer;

ALTER TABLE public.payload_locked_documents_rels ADD COLUMN IF NOT EXISTS funds_id integer;

ALTER TABLE public.payload_locked_documents_rels ADD COLUMN IF NOT EXISTS fund_ledger_entries_id integer;

ALTER TABLE public.doc_sequences ALTER COLUMN format SET DEFAULT '{prefix}-{year}-{number}'::character varying;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_fee_schedules_pkey') THEN
    ALTER TABLE public.membership_fee_schedules ADD CONSTRAINT membership_fee_schedules_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_pkey') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_pkey') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_pkey') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_journal_lines_pkey') THEN
    ALTER TABLE public.documents_journal_lines ADD CONSTRAINT documents_journal_lines_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_fee_schedules_override_requires_role_pkey') THEN
    ALTER TABLE public.membership_fee_schedules_override_requires_role ADD CONSTRAINT membership_fee_schedules_override_requires_role_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_tenant_id_tenants_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_journal_lines_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.documents_journal_lines ADD CONSTRAINT documents_journal_lines_account_id_gl_accounts_id_fk FOREIGN KEY (account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_tenant_id_tenants_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_reversal_of_id_documents_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_reversal_of_id_documents_id_fk FOREIGN KEY (reversal_of_id) REFERENCES public.documents(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_refundable_advance_account_id_') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_refundable_advance_account_id_ FOREIGN KEY (donation_policy_refundable_advance_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_membership_policy_deferred_membership_income_a') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_membership_policy_deferred_membership_income_a FOREIGN KEY (membership_policy_deferred_membership_income_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_income_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_income_account_id_gl_accounts_id_fk FOREIGN KEY (income_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_tenant_id_tenants_id_fk') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_cash_or_bank_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_cash_or_bank_id_gl_accounts_id_fk FOREIGN KEY (cash_or_bank_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_deferred_liability_account_id_') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_deferred_liability_account_id_ FOREIGN KEY (donation_policy_deferred_liability_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_fiscal_year_id_fiscal_years_id_fk') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_fiscal_year_id_fiscal_years_id_fk FOREIGN KEY (fiscal_year_id) REFERENCES public.fiscal_years(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_document_id_documents_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_document_id_documents_id_fk FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_to_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_to_account_id_gl_accounts_id_fk FOREIGN KEY (to_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_bank_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_bank_account_id_gl_accounts_id_fk FOREIGN KEY (bank_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_unrestricted_income_account_id') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_unrestricted_income_account_id FOREIGN KEY (donation_policy_unrestricted_income_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_donation_in_kind_item_id_items_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_donation_in_kind_item_id_items_id_fk FOREIGN KEY (donation_in_kind_item_id) REFERENCES public.items(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_fee_schedules_override_requires_role_parent_fk') THEN
    ALTER TABLE public.membership_fee_schedules_override_requires_role ADD CONSTRAINT membership_fee_schedules_override_requires_role_parent_fk FOREIGN KEY (parent_id) REFERENCES public.membership_fee_schedules(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_fund_id_funds_id_fk') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_fund_id_funds_id_fk FOREIGN KEY (fund_id) REFERENCES public.funds(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payload_locked_documents_rels_funds_fk') THEN
    ALTER TABLE public.payload_locked_documents_rels ADD CONSTRAINT payload_locked_documents_rels_funds_fk FOREIGN KEY (funds_id) REFERENCES public.funds(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payload_locked_documents_rels_membership_transactions_fk') THEN
    ALTER TABLE public.payload_locked_documents_rels ADD CONSTRAINT payload_locked_documents_rels_membership_transactions_fk FOREIGN KEY (membership_transactions_id) REFERENCES public.membership_transactions(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_from_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_from_account_id_gl_accounts_id_fk FOREIGN KEY (from_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_donation_in_kind_evidence_id_media_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_donation_in_kind_evidence_id_media_id_fk FOREIGN KEY (donation_in_kind_evidence_id) REFERENCES public.media(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_in_kind_asset_cost_account_id_') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_in_kind_asset_cost_account_id_ FOREIGN KEY (donation_policy_in_kind_asset_cost_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_journal_lines_parent_id_fk') THEN
    ALTER TABLE public.documents_journal_lines ADD CONSTRAINT documents_journal_lines_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.documents(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_journal_entry_id_journal_entries_id_fk') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_journal_entry_id_journal_entries_id_fk FOREIGN KEY (journal_entry_id) REFERENCES public.journal_entries(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_fiscal_year_id_fiscal_years_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_fiscal_year_id_fiscal_years_id_fk FOREIGN KEY (fiscal_year_id) REFERENCES public.fiscal_years(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_membership_policy_membership_discount_account_') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_membership_policy_membership_discount_account_ FOREIGN KEY (membership_policy_membership_discount_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_in_kind_expense_account_id_gl_') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_in_kind_expense_account_id_gl_ FOREIGN KEY (donation_policy_in_kind_expense_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_membership_policy_membership_fee_income_accoun') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_membership_policy_membership_fee_income_accoun FOREIGN KEY (membership_policy_membership_fee_income_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='members_membership_category_id_membership_types_id_fk') THEN
    ALTER TABLE public.members ADD CONSTRAINT members_membership_category_id_membership_types_id_fk FOREIGN KEY (membership_category_id) REFERENCES public.membership_types(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_fee_schedules_tenant_id_tenants_id_fk') THEN
    ALTER TABLE public.membership_fee_schedules ADD CONSTRAINT membership_fee_schedules_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_category_id_membership_types_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_category_id_membership_types_id_fk FOREIGN KEY (category_id) REFERENCES public.membership_types(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_membership_transaction_id_membership_transactions_id_') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_membership_transaction_id_membership_transactions_id_ FOREIGN KEY (membership_transaction_id) REFERENCES public.membership_transactions(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_utilization_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_utilization_account_id_gl_accounts_id_fk FOREIGN KEY (utilization_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_transactions_member_id_members_id_fk') THEN
    ALTER TABLE public.membership_transactions ADD CONSTRAINT membership_transactions_member_id_members_id_fk FOREIGN KEY (member_id) REFERENCES public.members(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payload_locked_documents_rels_fund_ledger_entries_fk') THEN
    ALTER TABLE public.payload_locked_documents_rels ADD CONSTRAINT payload_locked_documents_rels_fund_ledger_entries_fk FOREIGN KEY (fund_ledger_entries_id) REFERENCES public.fund_ledger_entries(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_release_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_release_account_id_gl_accounts_id_fk FOREIGN KEY (release_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_settlement_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_settlement_account_id_gl_accounts_id_fk FOREIGN KEY (settlement_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payload_locked_documents_rels_membership_fee_schedules_fk') THEN
    ALTER TABLE public.payload_locked_documents_rels ADD CONSTRAINT payload_locked_documents_rels_membership_fee_schedules_fk FOREIGN KEY (membership_fee_schedules_id) REFERENCES public.membership_fee_schedules(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_document_id_documents_id_fk') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_document_id_documents_id_fk FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_bank_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_bank_account_id_gl_accounts_id_fk FOREIGN KEY (bank_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='funds_liability_account_id_gl_accounts_id_fk') THEN
    ALTER TABLE public.funds ADD CONSTRAINT funds_liability_account_id_gl_accounts_id_fk FOREIGN KEY (liability_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fund_ledger_entries_membership_transaction_id_membership_transa') THEN
    ALTER TABLE public.fund_ledger_entries ADD CONSTRAINT fund_ledger_entries_membership_transaction_id_membership_transa FOREIGN KEY (membership_transaction_id) REFERENCES public.membership_transactions(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_fund_id_funds_id_fk') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_fund_id_funds_id_fk FOREIGN KEY (fund_id) REFERENCES public.funds(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='billing_settings_donation_policy_restricted_income_account_id_g') THEN
    ALTER TABLE public.billing_settings ADD CONSTRAINT billing_settings_donation_policy_restricted_income_account_id_g FOREIGN KEY (donation_policy_restricted_income_account_id) REFERENCES public.gl_accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_fee_schedules_category_id_membership_types_id_fk') THEN
    ALTER TABLE public.membership_fee_schedules ADD CONSTRAINT membership_fee_schedules_category_id_membership_types_id_fk FOREIGN KEY (category_id) REFERENCES public.membership_types(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_deferre_idx ON public.billing_settings USING btree (donation_policy_deferred_liability_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_in_ki_1_idx ON public.billing_settings USING btree (donation_policy_in_kind_expense_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_in_kind_idx ON public.billing_settings USING btree (donation_policy_in_kind_asset_cost_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_refunda_idx ON public.billing_settings USING btree (donation_policy_refundable_advance_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_restric_idx ON public.billing_settings USING btree (donation_policy_restricted_income_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_donation_policy_donation_policy_unrestr_idx ON public.billing_settings USING btree (donation_policy_unrestricted_income_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_membership_policy_membership_policy_def_idx ON public.billing_settings USING btree (membership_policy_deferred_membership_income_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_membership_policy_membership_policy_m_1_idx ON public.billing_settings USING btree (membership_policy_membership_discount_account_id);

CREATE INDEX IF NOT EXISTS billing_settings_membership_policy_membership_policy_mem_idx ON public.billing_settings USING btree (membership_policy_membership_fee_income_account_id);

CREATE INDEX IF NOT EXISTS documents_bank_account_idx ON public.documents USING btree (bank_account_id);

CREATE INDEX IF NOT EXISTS documents_donation_in_kind_donation_in_kind_evidence_idx ON public.documents USING btree (donation_in_kind_evidence_id);

CREATE INDEX IF NOT EXISTS documents_donation_in_kind_donation_in_kind_item_idx ON public.documents USING btree (donation_in_kind_item_id);

CREATE INDEX IF NOT EXISTS documents_from_account_idx ON public.documents USING btree (from_account_id);

CREATE INDEX IF NOT EXISTS documents_fund_idx ON public.documents USING btree (fund_id);

CREATE INDEX IF NOT EXISTS documents_idempotency_key_idx ON public.documents USING btree (idempotency_key);

CREATE INDEX IF NOT EXISTS documents_journal_lines_account_idx ON public.documents_journal_lines USING btree (account_id);

CREATE INDEX IF NOT EXISTS documents_journal_lines_order_idx ON public.documents_journal_lines USING btree (_order);

CREATE INDEX IF NOT EXISTS documents_journal_lines_parent_id_idx ON public.documents_journal_lines USING btree (_parent_id);

CREATE INDEX IF NOT EXISTS documents_membership_transaction_idx ON public.documents USING btree (membership_transaction_id);

CREATE INDEX IF NOT EXISTS documents_reversal_of_idx ON public.documents USING btree (reversal_of_id);

CREATE INDEX IF NOT EXISTS documents_settlement_account_idx ON public.documents USING btree (settlement_account_id);

CREATE INDEX IF NOT EXISTS documents_to_account_idx ON public.documents USING btree (to_account_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_created_at_idx ON public.fund_ledger_entries USING btree (created_at);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_date_idx ON public.fund_ledger_entries USING btree (date);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_document_idx ON public.fund_ledger_entries USING btree (document_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_fiscal_year_idx ON public.fund_ledger_entries USING btree (fiscal_year_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_fund_idx ON public.fund_ledger_entries USING btree (fund_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_journal_entry_idx ON public.fund_ledger_entries USING btree (journal_entry_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_membership_transaction_idx ON public.fund_ledger_entries USING btree (membership_transaction_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_tenant_idx ON public.fund_ledger_entries USING btree (tenant_id);

CREATE INDEX IF NOT EXISTS fund_ledger_entries_updated_at_idx ON public.fund_ledger_entries USING btree (updated_at);

CREATE INDEX IF NOT EXISTS funds_bank_account_idx ON public.funds USING btree (bank_account_id);

CREATE INDEX IF NOT EXISTS funds_code_idx ON public.funds USING btree (code);

CREATE INDEX IF NOT EXISTS funds_created_at_idx ON public.funds USING btree (created_at);

CREATE INDEX IF NOT EXISTS funds_income_account_idx ON public.funds USING btree (income_account_id);

CREATE INDEX IF NOT EXISTS funds_liability_account_idx ON public.funds USING btree (liability_account_id);

CREATE INDEX IF NOT EXISTS funds_name_idx ON public.funds USING btree (name);

CREATE INDEX IF NOT EXISTS funds_release_account_idx ON public.funds USING btree (release_account_id);

CREATE INDEX IF NOT EXISTS funds_tenant_idx ON public.funds USING btree (tenant_id);

CREATE INDEX IF NOT EXISTS funds_updated_at_idx ON public.funds USING btree (updated_at);

CREATE INDEX IF NOT EXISTS funds_utilization_account_idx ON public.funds USING btree (utilization_account_id);

CREATE INDEX IF NOT EXISTS members_member_code_idx ON public.members USING btree (member_code);

CREATE INDEX IF NOT EXISTS members_membership_category_idx ON public.members USING btree (membership_category_id);

CREATE INDEX IF NOT EXISTS membership_fee_schedules_category_idx ON public.membership_fee_schedules USING btree (category_id);

CREATE INDEX IF NOT EXISTS membership_fee_schedules_created_at_idx ON public.membership_fee_schedules USING btree (created_at);

CREATE INDEX IF NOT EXISTS membership_fee_schedules_override_requires_role_order_idx ON public.membership_fee_schedules_override_requires_role USING btree ("order");

CREATE INDEX IF NOT EXISTS membership_fee_schedules_override_requires_role_parent_idx ON public.membership_fee_schedules_override_requires_role USING btree (parent_id);

CREATE INDEX IF NOT EXISTS membership_fee_schedules_tenant_idx ON public.membership_fee_schedules USING btree (tenant_id);

CREATE INDEX IF NOT EXISTS membership_fee_schedules_updated_at_idx ON public.membership_fee_schedules USING btree (updated_at);

CREATE INDEX IF NOT EXISTS membership_transactions_cash_or_bank_idx ON public.membership_transactions USING btree (cash_or_bank_id);

CREATE INDEX IF NOT EXISTS membership_transactions_category_idx ON public.membership_transactions USING btree (category_id);

CREATE INDEX IF NOT EXISTS membership_transactions_created_at_idx ON public.membership_transactions USING btree (created_at);

CREATE INDEX IF NOT EXISTS membership_transactions_document_idx ON public.membership_transactions USING btree (document_id);

CREATE INDEX IF NOT EXISTS membership_transactions_fiscal_year_idx ON public.membership_transactions USING btree (fiscal_year_id);

CREATE INDEX IF NOT EXISTS membership_transactions_idempotency_key_idx ON public.membership_transactions USING btree (idempotency_key);

CREATE INDEX IF NOT EXISTS membership_transactions_member_idx ON public.membership_transactions USING btree (member_id);

CREATE INDEX IF NOT EXISTS membership_transactions_tenant_idx ON public.membership_transactions USING btree (tenant_id);

CREATE INDEX IF NOT EXISTS membership_transactions_updated_at_idx ON public.membership_transactions USING btree (updated_at);

CREATE INDEX IF NOT EXISTS membership_types_code_idx ON public.membership_types USING btree (code);

CREATE INDEX IF NOT EXISTS parties_donor_code_idx ON public.parties USING btree (donor_code);

CREATE INDEX IF NOT EXISTS payload_locked_documents_rels_fund_ledger_entries_id_idx ON public.payload_locked_documents_rels USING btree (fund_ledger_entries_id);

CREATE INDEX IF NOT EXISTS payload_locked_documents_rels_funds_id_idx ON public.payload_locked_documents_rels USING btree (funds_id);

CREATE INDEX IF NOT EXISTS payload_locked_documents_rels_membership_fee_schedules_i_idx ON public.payload_locked_documents_rels USING btree (membership_fee_schedules_id);

CREATE INDEX IF NOT EXISTS payload_locked_documents_rels_membership_transactions_id_idx ON public.payload_locked_documents_rels USING btree (membership_transactions_id);
  `)

  await db.execute(sql`
-- Business guarantees that the ORM schema cannot express: retries must never
-- double-post, a donor code is unique inside one company, and fund balances /
-- fee resolution have the indexes their queries need.
CREATE UNIQUE INDEX IF NOT EXISTS documents_idempotency_key_uq
  ON public.documents (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
CREATE UNIQUE INDEX IF NOT EXISTS membership_transactions_idempotency_key_uq
  ON public.membership_transactions (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
CREATE UNIQUE INDEX IF NOT EXISTS parties_donor_code_uq
  ON public.parties (tenant_id, donor_code)
  WHERE donor_code IS NOT NULL AND donor_code <> '';
CREATE INDEX IF NOT EXISTS membership_fee_schedules_tenant_category_effective_idx
  ON public.membership_fee_schedules (tenant_id, category_id, effective_from);
CREATE INDEX IF NOT EXISTS membership_transactions_tenant_member_status_idx
  ON public.membership_transactions (tenant_id, member_id, status);
CREATE INDEX IF NOT EXISTS fund_ledger_entries_tenant_fund_date_idx
  ON public.fund_ledger_entries (tenant_id, fund_id, date);
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_deferre_idx;
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_in_ki_1_idx;
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_in_kind_idx;
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_refunda_idx;
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_restric_idx;
DROP INDEX IF EXISTS public.billing_settings_donation_policy_donation_policy_unrestr_idx;
DROP INDEX IF EXISTS public.billing_settings_membership_policy_membership_policy_def_idx;
DROP INDEX IF EXISTS public.billing_settings_membership_policy_membership_policy_m_1_idx;
DROP INDEX IF EXISTS public.billing_settings_membership_policy_membership_policy_mem_idx;
DROP INDEX IF EXISTS public.documents_bank_account_idx;
DROP INDEX IF EXISTS public.documents_donation_in_kind_donation_in_kind_evidence_idx;
DROP INDEX IF EXISTS public.documents_donation_in_kind_donation_in_kind_item_idx;
DROP INDEX IF EXISTS public.documents_from_account_idx;
DROP INDEX IF EXISTS public.documents_fund_idx;
DROP INDEX IF EXISTS public.documents_idempotency_key_idx;
DROP INDEX IF EXISTS public.documents_membership_transaction_idx;
DROP INDEX IF EXISTS public.documents_reversal_of_idx;
DROP INDEX IF EXISTS public.documents_settlement_account_idx;
DROP INDEX IF EXISTS public.documents_to_account_idx;
DROP INDEX IF EXISTS public.members_member_code_idx;
DROP INDEX IF EXISTS public.members_membership_category_idx;
DROP INDEX IF EXISTS public.membership_types_code_idx;
DROP INDEX IF EXISTS public.parties_donor_code_idx;
DROP INDEX IF EXISTS public.payload_locked_documents_rels_fund_ledger_entries_id_idx;
DROP INDEX IF EXISTS public.payload_locked_documents_rels_funds_id_idx;
DROP INDEX IF EXISTS public.payload_locked_documents_rels_membership_fee_schedules_i_idx;
DROP INDEX IF EXISTS public.payload_locked_documents_rels_membership_transactions_id_idx;
DROP TABLE IF EXISTS public.documents_journal_lines CASCADE;
DROP TABLE IF EXISTS public.fund_ledger_entries CASCADE;
DROP TABLE IF EXISTS public.funds CASCADE;
DROP TABLE IF EXISTS public.membership_fee_schedules CASCADE;
DROP TABLE IF EXISTS public.membership_fee_schedules_override_requires_role CASCADE;
DROP TABLE IF EXISTS public.membership_transactions CASCADE;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_restricted_handling;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_donated_services_policy;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_in_kind_asset_policy;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_in_kind_consumable_policy;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_donation_approval_enabled;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_unrestricted_income_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_restricted_income_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_deferred_liability_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_refundable_advance_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_in_kind_asset_cost_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_in_kind_expense_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS donation_policy_allow_fund_overdraw;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_deferral_policy;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_membership_approval_enabled;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_prorate_refunds;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_deferred_membership_income_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_membership_fee_income_account_id;
ALTER TABLE public.billing_settings DROP COLUMN IF EXISTS membership_policy_membership_discount_account_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS payment_method;
ALTER TABLE public.documents DROP COLUMN IF EXISTS settlement_account_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS reference_no;
ALTER TABLE public.documents DROP COLUMN IF EXISTS fund_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS restriction;
ALTER TABLE public.documents DROP COLUMN IF EXISTS project_ref;
ALTER TABLE public.documents DROP COLUMN IF EXISTS program_ref;
ALTER TABLE public.documents DROP COLUMN IF EXISTS purpose;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_type;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_category;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_category;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_item_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_description;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_qty;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_unit;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_unit_valuation;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_total_valuation;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_valuation_method;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_evidence_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_warehouse;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_asset_category;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_useful_life_years;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_residual_value;
ALTER TABLE public.documents DROP COLUMN IF EXISTS donation_in_kind_location;
ALTER TABLE public.documents DROP COLUMN IF EXISTS membership_transaction_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_approval_status;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_submitted_by;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_submitted_at;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_approved_by;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_approved_at;
ALTER TABLE public.documents DROP COLUMN IF EXISTS approval_rejection_reason;
ALTER TABLE public.documents DROP COLUMN IF EXISTS idempotency_key;
ALTER TABLE public.documents DROP COLUMN IF EXISTS reversal_of_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS memorandum;
ALTER TABLE public.documents DROP COLUMN IF EXISTS bank_account_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS from_account_id;
ALTER TABLE public.documents DROP COLUMN IF EXISTS to_account_id;
ALTER TABLE public.members DROP COLUMN IF EXISTS member_code;
ALTER TABLE public.members DROP COLUMN IF EXISTS membership_category_id;
ALTER TABLE public.members DROP COLUMN IF EXISTS membership_status;
ALTER TABLE public.members DROP COLUMN IF EXISTS valid_from;
ALTER TABLE public.members DROP COLUMN IF EXISTS valid_to;
ALTER TABLE public.members DROP COLUMN IF EXISTS join_date_bs;
ALTER TABLE public.members DROP COLUMN IF EXISTS address;
ALTER TABLE public.members DROP COLUMN IF EXISTS country;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS code;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS category;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS duration_months;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS is_lifetime;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS org_wide;
ALTER TABLE public.membership_types DROP COLUMN IF EXISTS validity_rule;
ALTER TABLE public.parties DROP COLUMN IF EXISTS donor_code;
ALTER TABLE public.parties DROP COLUMN IF EXISTS donor_type;
ALTER TABLE public.parties DROP COLUMN IF EXISTS contact_person;
ALTER TABLE public.parties DROP COLUMN IF EXISTS registration_no;
ALTER TABLE public.parties DROP COLUMN IF EXISTS country;
ALTER TABLE public.parties DROP COLUMN IF EXISTS donor_since;
ALTER TABLE public.parties DROP COLUMN IF EXISTS donor_status;
ALTER TABLE public.parties DROP COLUMN IF EXISTS donor_notes;
ALTER TABLE public.payload_locked_documents_rels DROP COLUMN IF EXISTS membership_fee_schedules_id;
ALTER TABLE public.payload_locked_documents_rels DROP COLUMN IF EXISTS membership_transactions_id;
ALTER TABLE public.payload_locked_documents_rels DROP COLUMN IF EXISTS funds_id;
ALTER TABLE public.payload_locked_documents_rels DROP COLUMN IF EXISTS fund_ledger_entries_id;
ALTER TABLE public.doc_sequences ALTER COLUMN format SET DEFAULT '{prefix}{year}-{number}'::character varying;
DROP TYPE IF EXISTS public.enum_billing_settings_donation_policy_donated_services_policy;
DROP TYPE IF EXISTS public.enum_billing_settings_donation_policy_in_kind_asset_policy;
DROP TYPE IF EXISTS public.enum_billing_settings_donation_policy_in_kind_consumable_policy;
DROP TYPE IF EXISTS public.enum_billing_settings_donation_policy_restricted_handling;
DROP TYPE IF EXISTS public.enum_billing_settings_membership_policy_deferral_policy;
DROP TYPE IF EXISTS public.enum_documents_approval_approval_status;
DROP TYPE IF EXISTS public.enum_documents_donation_category;
DROP TYPE IF EXISTS public.enum_documents_donation_in_kind_category;
DROP TYPE IF EXISTS public.enum_documents_donation_in_kind_valuation_method;
DROP TYPE IF EXISTS public.enum_documents_donation_type;
DROP TYPE IF EXISTS public.enum_documents_payment_method;
DROP TYPE IF EXISTS public.enum_documents_restriction;
DROP TYPE IF EXISTS public.enum_fund_ledger_entries_direction;
DROP TYPE IF EXISTS public.enum_fund_ledger_entries_source;
DROP TYPE IF EXISTS public.enum_fund_ledger_entries_type;
DROP TYPE IF EXISTS public.enum_funds_fund_type;
DROP TYPE IF EXISTS public.enum_funds_restriction;
DROP TYPE IF EXISTS public.enum_funds_status;
DROP TYPE IF EXISTS public.enum_members_membership_status;
DROP TYPE IF EXISTS public.enum_membership_fee_schedules_override_requires_role;
DROP TYPE IF EXISTS public.enum_membership_fee_schedules_status;
DROP TYPE IF EXISTS public.enum_membership_transactions_fee_type;
DROP TYPE IF EXISTS public.enum_membership_transactions_payment_method;
DROP TYPE IF EXISTS public.enum_membership_transactions_status;
DROP TYPE IF EXISTS public.enum_membership_types_category;
DROP TYPE IF EXISTS public.enum_membership_types_validity_rule;
DROP TYPE IF EXISTS public.enum_parties_donor_status;
DROP TYPE IF EXISTS public.enum_parties_donor_type;

DROP INDEX IF EXISTS public.documents_idempotency_key_uq;
DROP INDEX IF EXISTS public.membership_transactions_idempotency_key_uq;
DROP INDEX IF EXISTS public.parties_donor_code_uq;
DROP INDEX IF EXISTS public.membership_fee_schedules_tenant_category_effective_idx;
DROP INDEX IF EXISTS public.membership_transactions_tenant_member_status_idx;
DROP INDEX IF EXISTS public.fund_ledger_entries_tenant_fund_date_idx;
  `)
}
