import * as migration_20260210_080957 from './20260210_080957';
import * as migration_20260226_085456 from './20260226_085456';
import * as migration_20260812_111805 from './20260812_111805';
import * as migration_20260812_122205 from './20260812_122205';
import * as migration_20260812_154815 from './20260812_154815';
import * as migration_20260812_161710 from './20260812_161710';
import * as migration_20260818_p1_illaka from './20260818_p1_illaka';
import * as migration_20260818_p2_membership from './20260818_p2_membership';
import * as migration_20260818_p3_donations from './20260818_p3_donations';
import * as migration_20260818_p4_orders from './20260818_p4_orders';
import * as migration_20260818_p5_bank_recon from './20260818_p5_bank_recon';
import * as migration_20260818_p6_fixed_assets from './20260818_p6_fixed_assets';
import * as migration_20260819_p1_transfers_audit from './20260819_p1_transfers_audit';
import * as migration_20260819_p2_tally_vouchers_tax from './20260819_p2_tally_vouchers_tax';
import * as migration_20260824_void_items from './20260824_void_items';
import * as migration_20260826_expense_claims from './20260826_expense_claims';
import * as migration_20260826_recurring_billing from './20260826_recurring_billing';
import * as migration_20260826_sales_quotes from './20260826_sales_quotes';
import * as migration_20260903_fiscal_years from './20260903_fiscal_years';
import * as migration_20260906_fy_date_fix from './20260906_fy_date_fix';
import * as migration_20261011_045410___name from './20261011_045410___name';
import * as migration_20261115_doc_sequences_order_types from './20261115_doc_sequences_order_types';
import * as migration_20261115_gl_accounts_normal_balance from './20261115_gl_accounts_normal_balance';
import * as migration_20261116_100000_coa_opening_balance_columns from './20261116_100000_coa_opening_balance_columns';
import * as migration_20261117_100000_coa_account_master_fields from './20261117_100000_coa_account_master_fields';
import * as migration_20261117_110000_coa_opening_balance_batches_lines from './20261117_110000_coa_opening_balance_batches_lines';
import * as migration_20261117_120000_account_groups_level from './20261117_120000_account_groups_level';
import * as migration_20261120_140234_add_is_profit_making_to_billing_settings from './20261120_140234_add_is_profit_making_to_billing_settings';
import * as migration_20261130_120000_coa_integrity from './20261130_120000_coa_integrity';
import * as migration_20261201_080000_coa_templates from './20261201_080000_coa_templates';
import * as migration_20261201_120000_fiscal_year_parent_ownership from './20261201_120000_fiscal_year_parent_ownership';
import * as migration_20261202_120000_transaction_fiscal_year_persistence from './20261202_120000_transaction_fiscal_year_persistence';
import * as migration_20261203_120000_branch_scoped_voucher_numbering from './20261203_120000_branch_scoped_voucher_numbering';
import * as migration_20261204_120000_year_end_closing from './20261204_120000_year_end_closing';
import * as migration_20261204_180000_year_end_closing_hardening from './20261204_180000_year_end_closing_hardening';
import * as migration_20261204_200000_year_end_closing_idempotency from './20261204_200000_year_end_closing_idempotency';
import * as migration_20261205_120000_account_mappings from './20261205_120000_account_mappings';
import * as migration_20261206_120000_opening_balance_provenance from './20261206_120000_opening_balance_provenance';
import * as migration_20261207_120000_opening_balance_provenance_corrective from './20261207_120000_opening_balance_provenance_corrective';
import * as migration_20261208_120000_coa_template_financial_columns from './20261208_120000_coa_template_financial_columns';
import * as migration_20261209_120000_phase531_classification_foundation from './20261209_120000_phase531_classification_foundation';
import * as migration_20261210_120000_account_groups_integrity from './20261210_120000_account_groups_integrity';
import * as migration_20261210_130000_account_parent_same_tenant from './20261210_130000_account_parent_same_tenant';
import * as migration_20261211_120000_opening_balance_uniqueness from './20261211_120000_opening_balance_uniqueness';
import * as migration_20261212_120000_company_configuration from './20261212_120000_company_configuration';
import * as migration_20261213_120000_documents_tax_lines_tax_type from './20261213_120000_documents_tax_lines_tax_type';
import * as migration_20261213_120500_tenants_locales_parent_index from './20261213_120500_tenants_locales_parent_index';
import * as migration_20261214_120000_doc_sequences_series_number from './20261214_120000_doc_sequences_series_number';
import * as migration_20261215_120000_tenant_navigation_layout from './20261215_120000_tenant_navigation_layout';
import * as migration_20261216_120000_document_number_prefix from './20261216_120000_document_number_prefix';
import * as migration_20261217_120000_donation_membership from './20261217_120000_donation_membership'
import * as migration_20261218_120000_number_series_label_cleanup from './20261218_120000_number_series_label_cleanup'
import * as migration_20261219_120000_fixed_asset_policy from './20261219_120000_fixed_asset_policy'

export const migrations = [
  {
    up: migration_20260210_080957.up,
    down: migration_20260210_080957.down,
    name: '20260210_080957',
  },
  {
    up: migration_20260226_085456.up,
    down: migration_20260226_085456.down,
    name: '20260226_085456',
  },
  {
    up: migration_20260812_111805.up,
    down: migration_20260812_111805.down,
    name: '20260812_111805',
  },
  {
    up: migration_20260812_122205.up,
    down: migration_20260812_122205.down,
    name: '20260812_122205',
  },
  {
    up: migration_20260812_154815.up,
    down: migration_20260812_154815.down,
    name: '20260812_154815',
  },
  {
    up: migration_20260812_161710.up,
    down: migration_20260812_161710.down,
    name: '20260812_161710',
  },
  {
    up: migration_20260818_p1_illaka.up,
    down: migration_20260818_p1_illaka.down,
    name: '20260818_p1_illaka',
  },
  {
    up: migration_20260818_p2_membership.up,
    down: migration_20260818_p2_membership.down,
    name: '20260818_p2_membership',
  },
  {
    up: migration_20260818_p3_donations.up,
    down: migration_20260818_p3_donations.down,
    name: '20260818_p3_donations',
  },
  {
    up: migration_20260818_p4_orders.up,
    down: migration_20260818_p4_orders.down,
    name: '20260818_p4_orders',
  },
  {
    up: migration_20260818_p5_bank_recon.up,
    down: migration_20260818_p5_bank_recon.down,
    name: '20260818_p5_bank_recon',
  },
  {
    up: migration_20260818_p6_fixed_assets.up,
    down: migration_20260818_p6_fixed_assets.down,
    name: '20260818_p6_fixed_assets',
  },
  {
    up: migration_20260819_p1_transfers_audit.up,
    down: migration_20260819_p1_transfers_audit.down,
    name: '20260819_p1_transfers_audit',
  },
  {
    up: migration_20260819_p2_tally_vouchers_tax.up,
    down: migration_20260819_p2_tally_vouchers_tax.down,
    name: '20260819_p2_tally_vouchers_tax',
  },
  {
    up: migration_20260824_void_items.up,
    down: migration_20260824_void_items.down,
    name: '20260824_void_items',
  },
  {
    up: migration_20260826_expense_claims.up,
    down: migration_20260826_expense_claims.down,
    name: '20260826_expense_claims',
  },
  {
    up: migration_20260826_recurring_billing.up,
    down: migration_20260826_recurring_billing.down,
    name: '20260826_recurring_billing',
  },
  {
    up: migration_20260826_sales_quotes.up,
    down: migration_20260826_sales_quotes.down,
    name: '20260826_sales_quotes',
  },
  {
    up: migration_20260903_fiscal_years.up,
    down: migration_20260903_fiscal_years.down,
    name: '20260903_fiscal_years',
  },
  {
    up: migration_20260906_fy_date_fix.up,
    down: migration_20260906_fy_date_fix.down,
    name: '20260906_fy_date_fix',
  },
  {
    up: migration_20261011_045410___name.up,
    down: migration_20261011_045410___name.down,
    name: '20261011_045410___name',
  },
  {
    up: migration_20261115_doc_sequences_order_types.up,
    down: migration_20261115_doc_sequences_order_types.down,
    name: '20261115_doc_sequences_order_types',
  },
  {
    up: migration_20261115_gl_accounts_normal_balance.up,
    down: migration_20261115_gl_accounts_normal_balance.down,
    name: '20261115_gl_accounts_normal_balance',
  },
  {
    up: migration_20261116_100000_coa_opening_balance_columns.up,
    down: migration_20261116_100000_coa_opening_balance_columns.down,
    name: '20261116_100000_coa_opening_balance_columns',
  },
  {
    up: migration_20261117_100000_coa_account_master_fields.up,
    down: migration_20261117_100000_coa_account_master_fields.down,
    name: '20261117_100000_coa_account_master_fields',
  },
  {
    up: migration_20261117_110000_coa_opening_balance_batches_lines.up,
    down: migration_20261117_110000_coa_opening_balance_batches_lines.down,
    name: '20261117_110000_coa_opening_balance_batches_lines',
  },
  {
    up: migration_20261117_120000_account_groups_level.up,
    down: migration_20261117_120000_account_groups_level.down,
    name: '20261117_120000_account_groups_level',
  },
  {
    up: migration_20261120_140234_add_is_profit_making_to_billing_settings.up,
    down: migration_20261120_140234_add_is_profit_making_to_billing_settings.down,
    name: '20261120_140234_add_is_profit_making_to_billing_settings'
  },
  {
    up: migration_20261130_120000_coa_integrity.up,
    down: migration_20261130_120000_coa_integrity.down,
    name: '20261130_120000_coa_integrity',
  },
  {
    up: migration_20261201_080000_coa_templates.up,
    down: migration_20261201_080000_coa_templates.down,
    name: '20261201_080000_coa_templates',
  },
  {
    up: migration_20261201_120000_fiscal_year_parent_ownership.up,
    down: migration_20261201_120000_fiscal_year_parent_ownership.down,
    name: '20261201_120000_fiscal_year_parent_ownership',
  },
  {
    up: migration_20261202_120000_transaction_fiscal_year_persistence.up,
    down: migration_20261202_120000_transaction_fiscal_year_persistence.down,
    name: '20261202_120000_transaction_fiscal_year_persistence',
  },
  {
    up: migration_20261203_120000_branch_scoped_voucher_numbering.up,
    down: migration_20261203_120000_branch_scoped_voucher_numbering.down,
    name: '20261203_120000_branch_scoped_voucher_numbering',
  },
  {
    up: migration_20261204_120000_year_end_closing.up,
    down: migration_20261204_120000_year_end_closing.down,
    name: '20261204_120000_year_end_closing',
  },
  {
    up: migration_20261204_180000_year_end_closing_hardening.up,
    down: migration_20261204_180000_year_end_closing_hardening.down,
    name: '20261204_180000_year_end_closing_hardening',
  },
  {
    up: migration_20261204_200000_year_end_closing_idempotency.up,
    down: migration_20261204_200000_year_end_closing_idempotency.down,
    name: '20261204_200000_year_end_closing_idempotency',
  },
  {
    up: migration_20261205_120000_account_mappings.up,
    down: migration_20261205_120000_account_mappings.down,
    name: '20261205_120000_account_mappings',
  },
  {
    up: migration_20261206_120000_opening_balance_provenance.up,
    down: migration_20261206_120000_opening_balance_provenance.down,
    name: '20261206_120000_opening_balance_provenance',
  },
  {
    up: migration_20261207_120000_opening_balance_provenance_corrective.up,
    down: migration_20261207_120000_opening_balance_provenance_corrective.down,
    name: '20261207_120000_opening_balance_provenance_corrective',
  },
  {
    up: migration_20261208_120000_coa_template_financial_columns.up,
    down: migration_20261208_120000_coa_template_financial_columns.down,
    name: '20261208_120000_coa_template_financial_columns',
  },
  {
    up: migration_20261209_120000_phase531_classification_foundation.up,
    down: migration_20261209_120000_phase531_classification_foundation.down,
    name: '20261209_120000_phase531_classification_foundation',
  },
  {
    up: migration_20261210_120000_account_groups_integrity.up,
    down: migration_20261210_120000_account_groups_integrity.down,
    name: '20261210_120000_account_groups_integrity',
  },
  {
    up: migration_20261210_130000_account_parent_same_tenant.up,
    down: migration_20261210_130000_account_parent_same_tenant.down,
    name: '20261210_130000_account_parent_same_tenant',
  },
  {
    up: migration_20261211_120000_opening_balance_uniqueness.up,
    down: migration_20261211_120000_opening_balance_uniqueness.down,
    name: '20261211_120000_opening_balance_uniqueness',
  },
  {
    up: migration_20261212_120000_company_configuration.up,
    down: migration_20261212_120000_company_configuration.down,
    name: '20261212_120000_company_configuration',
  },
  {
    up: migration_20261213_120000_documents_tax_lines_tax_type.up,
    down: migration_20261213_120000_documents_tax_lines_tax_type.down,
    name: '20261213_120000_documents_tax_lines_tax_type',
  },
  {
    up: migration_20261213_120500_tenants_locales_parent_index.up,
    down: migration_20261213_120500_tenants_locales_parent_index.down,
    name: '20261213_120500_tenants_locales_parent_index',
  },
  {
    up: migration_20261214_120000_doc_sequences_series_number.up,
    down: migration_20261214_120000_doc_sequences_series_number.down,
    name: '20261214_120000_doc_sequences_series_number',
  },
  {
    up: migration_20261215_120000_tenant_navigation_layout.up,
    down: migration_20261215_120000_tenant_navigation_layout.down,
    name: '20261215_120000_tenant_navigation_layout',
  },
  {
    up: migration_20261216_120000_document_number_prefix.up,
    down: migration_20261216_120000_document_number_prefix.down,
    name: '20261216_120000_document_number_prefix',
  },
  {
    up: migration_20261217_120000_donation_membership.up,
    down: migration_20261217_120000_donation_membership.down,
    name: '20261217_120000_donation_membership',
  },
  {
    up: migration_20261218_120000_number_series_label_cleanup.up,
    down: migration_20261218_120000_number_series_label_cleanup.down,
    name: '20261218_120000_number_series_label_cleanup',
  },
  {
    up: migration_20261219_120000_fixed_asset_policy.up,
    down: migration_20261219_120000_fixed_asset_policy.down,
    name: '20261219_120000_fixed_asset_policy',
  },
];
