--
-- PostgreSQL database dump
--

\restrict uO2MlIMnLpOhVMss7DeXvSvz9Rl63VAt42r55bpjSIni8o17x5XoHcRfjnAjLJP

-- Dumped from database version 16.14
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: tenants; Type: TABLE; Schema: public; Owner: nepse
--

CREATE TABLE public.tenants (
    id integer NOT NULL,
    code character varying,
    type public.enum_tenants_type DEFAULT 'illaka'::public.enum_tenants_type,
    active boolean DEFAULT true,
    cover_image_id integer,
    enabled boolean DEFAULT true,
    contact_info_phone character varying,
    contact_info_email character varying,
    domain character varying,
    slug character varying NOT NULL,
    allow_public_read boolean DEFAULT false,
    location_address character varying,
    location_map_url character varying,
    location_latitude numeric,
    location_longitude numeric,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    pan character varying,
    parent_id integer,
    account_groups_configured boolean DEFAULT false,
    chart_of_accounts_configured boolean DEFAULT false,
    fiscal_year_configured boolean DEFAULT false,
    allow_sub_companies boolean DEFAULT true,
    is_non_profit boolean DEFAULT false,
    vat_enabled boolean DEFAULT true,
    configuration_organisation_type public.enum_tenants_configuration_organisation_type DEFAULT 'general'::public.enum_tenants_configuration_organisation_type,
    configuration_modules_sales boolean DEFAULT true,
    configuration_modules_purchases boolean DEFAULT true,
    configuration_modules_inventory boolean DEFAULT true,
    configuration_modules_fixed_assets boolean DEFAULT true,
    configuration_modules_expenses boolean DEFAULT true,
    configuration_modules_bank_reconciliation boolean DEFAULT false,
    configuration_modules_payroll boolean DEFAULT true,
    configuration_modules_membership boolean DEFAULT true,
    configuration_modules_donations boolean DEFAULT true,
    configuration_modules_grants boolean DEFAULT false,
    configuration_modules_project_accounting boolean DEFAULT false,
    configuration_modules_cost_centres boolean DEFAULT false,
    configuration_modules_departments boolean DEFAULT false,
    configuration_transactions_sales_quote boolean DEFAULT true,
    configuration_transactions_sales_order boolean DEFAULT true,
    configuration_transactions_sales_invoice boolean DEFAULT true,
    configuration_transactions_credit_note boolean DEFAULT true,
    configuration_transactions_purchase_order boolean DEFAULT true,
    configuration_transactions_purchase_invoice boolean DEFAULT true,
    configuration_transactions_debit_note boolean DEFAULT true,
    configuration_transactions_receipt_voucher boolean DEFAULT true,
    configuration_transactions_payment_voucher boolean DEFAULT true,
    configuration_transactions_journal_voucher boolean DEFAULT true,
    configuration_transactions_contra boolean DEFAULT true,
    configuration_transactions_petty_cash_voucher boolean DEFAULT true,
    configuration_transactions_grn boolean DEFAULT true,
    configuration_transactions_delivery_challan boolean DEFAULT true,
    configuration_transactions_membership_receipt boolean DEFAULT true,
    configuration_transactions_donation_receipt boolean DEFAULT true,
    configuration_role_permissions jsonb,
    configuration_approval_rules_expense_claims_require_approval boolean DEFAULT false,
    configuration_approval_rules_expense_claims_threshold numeric DEFAULT 0,
    configuration_config_preset character varying,
    configuration_config_version numeric DEFAULT 0,
    configuration_config_updated_at timestamp(3) with time zone,
    configuration_config_updated_by character varying,
    configuration_transactions_contra_voucher boolean DEFAULT false
);


ALTER TABLE public.tenants OWNER TO nepse;

--
-- Name: tenants_id_seq; Type: SEQUENCE; Schema: public; Owner: nepse
--

CREATE SEQUENCE public.tenants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tenants_id_seq OWNER TO nepse;

--
-- Name: tenants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: nepse
--

ALTER SEQUENCE public.tenants_id_seq OWNED BY public.tenants.id;


--
-- Name: tenants id; Type: DEFAULT; Schema: public; Owner: nepse
--

ALTER TABLE ONLY public.tenants ALTER COLUMN id SET DEFAULT nextval('public.tenants_id_seq'::regclass);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: nepse
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tenants_allow_public_read_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_allow_public_read_idx ON public.tenants USING btree (allow_public_read);


--
-- Name: tenants_code_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE UNIQUE INDEX tenants_code_idx ON public.tenants USING btree (code);


--
-- Name: tenants_cover_image_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_cover_image_idx ON public.tenants USING btree (cover_image_id);


--
-- Name: tenants_created_at_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_created_at_idx ON public.tenants USING btree (created_at);


--
-- Name: tenants_parent_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_parent_idx ON public.tenants USING btree (parent_id);


--
-- Name: tenants_slug_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_slug_idx ON public.tenants USING btree (slug);


--
-- Name: tenants_updated_at_idx; Type: INDEX; Schema: public; Owner: nepse
--

CREATE INDEX tenants_updated_at_idx ON public.tenants USING btree (updated_at);


--
-- Name: tenants tenants_cover_image_id_media_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: nepse
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_cover_image_id_media_id_fk FOREIGN KEY (cover_image_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: tenants tenants_parent_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: nepse
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_parent_id_tenants_id_fk FOREIGN KEY (parent_id) REFERENCES public.tenants(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict uO2MlIMnLpOhVMss7DeXvSvz9Rl63VAt42r55bpjSIni8o17x5XoHcRfjnAjLJP

