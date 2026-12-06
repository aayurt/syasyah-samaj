/**
 * Offline chart-of-accounts template used only as a LAST-RESORT fallback.
 *
 * Normal flow: POST /api/gl-accounts/seed-defaults (super-admin, numeric tenant)
 * — this is the app's own seeding endpoint and produces the canonical 27-account
 * chart. The custom `/gl-accounts/initialize-chart` endpoint is also attempted
 * first because it is the public contract, but it is currently broken for
 * integer tenant ids (see NOTES.md).
 *
 * If both endpoints fail we create a minimal, deterministic chart through the
 * ordinary REST collections so a baseline can still exercise posting. The
 * template below mirrors the canonical codes for the accounts the baseline
 * needs, plus a VAT-input account that the shipped defaults do not include.
 */

export interface ManualAccountGroup {
  code: string
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
}

export interface ManualAccount {
  code: string
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
  class?: 'cash' | 'bank' | 'other'
  groupCode: string
  normalBalance: 'debit' | 'credit'
  statementSection: string
}

export const MANUAL_GROUPS: ManualAccountGroup[] = [
  { code: 'cash', name: 'Cash & Cash Equivalents', type: 'asset' },
  { code: 'bank', name: 'Bank Accounts', type: 'asset' },
  { code: 'receivable', name: 'Accounts Receivable', type: 'asset' },
  { code: 'inventory', name: 'Inventory', type: 'asset' },
  { code: 'payable', name: 'Accounts Payable', type: 'liability' },
  { code: 'tax', name: 'Tax Liabilities', type: 'liability' },
  { code: 'equity', name: 'Equity', type: 'equity' },
  { code: 'income', name: 'Income', type: 'income' },
  { code: 'expense', name: 'Expenses', type: 'expense' },
]

export const MANUAL_ACCOUNTS: ManualAccount[] = [
  { code: '1001', name: 'Cash on Hand', type: 'asset', class: 'cash', groupCode: 'cash', normalBalance: 'debit', statementSection: 'current_assets' },
  { code: '1101', name: 'Bank Account', type: 'asset', class: 'bank', groupCode: 'bank', normalBalance: 'debit', statementSection: 'current_assets' },
  { code: '1201', name: 'Accounts Receivable', type: 'asset', groupCode: 'receivable', normalBalance: 'debit', statementSection: 'current_assets' },
  { code: '1301', name: 'Inventory', type: 'asset', groupCode: 'inventory', normalBalance: 'debit', statementSection: 'current_assets' },
  { code: '2001', name: 'Accounts Payable', type: 'liability', groupCode: 'payable', normalBalance: 'credit', statementSection: 'current_liabilities' },
  { code: '2101', name: 'VAT Payable', type: 'liability', groupCode: 'tax', normalBalance: 'credit', statementSection: 'current_liabilities' },
  { code: '2102', name: 'VAT Receivable', type: 'asset', groupCode: 'tax', normalBalance: 'debit', statementSection: 'current_assets' },
  { code: '3001', name: 'Capital', type: 'equity', groupCode: 'equity', normalBalance: 'credit', statementSection: 'equity' },
  { code: '3101', name: 'Retained Earnings', type: 'equity', groupCode: 'equity', normalBalance: 'credit', statementSection: 'equity' },
  { code: '4001', name: 'Sales Revenue', type: 'income', groupCode: 'income', normalBalance: 'credit', statementSection: 'revenue' },
  { code: '4101', name: 'Service Income', type: 'income', groupCode: 'income', normalBalance: 'credit', statementSection: 'revenue' },
  { code: '4301', name: 'Membership Fee Income', type: 'income', groupCode: 'income', normalBalance: 'credit', statementSection: 'revenue' },
  { code: '4401', name: 'Donation Income', type: 'income', groupCode: 'income', normalBalance: 'credit', statementSection: 'revenue' },
  { code: '5001', name: 'Cost of Goods Sold', type: 'expense', groupCode: 'expense', normalBalance: 'debit', statementSection: 'expenses' },
  { code: '5002', name: 'Purchase Expense', type: 'expense', groupCode: 'expense', normalBalance: 'debit', statementSection: 'expenses' },
  { code: '5101', name: 'Salary & Wages', type: 'expense', groupCode: 'expense', normalBalance: 'debit', statementSection: 'expenses' },
  { code: '5201', name: 'Rent Expense', type: 'expense', groupCode: 'expense', normalBalance: 'debit', statementSection: 'expenses' },
]
