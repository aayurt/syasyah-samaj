/**
 * Canonical, minimal chart of accounts used to initialize a tenant.
 *
 * This is the single source of truth for the seeded headings and posting
 * accounts. It intentionally does not seed parties, items, vouchers or fiscal
 * years — those are separate setup domains.
 *
 * Idempotent: running it twice creates nothing new. Existing accounts are
 * matched by (tenant, code); existing headings by (tenant, name). Headings are
 * always created as company-owned copies — legacy shared (tenant = null)
 * headings are read-only compatibility data and are never adopted by a new
 * company's chart.
 */

export type DefaultAccountGroup = {
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
}

export type DefaultAccount = {
  code: string
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
  class: 'cash' | 'bank' | 'other'
  group: string
  parentCode?: string
  normalBalance: 'debit' | 'credit'
}

export const DEFAULT_ACCOUNT_GROUPS: readonly DefaultAccountGroup[] = [
  { name: 'Cash & Cash Equivalents', type: 'asset' },
  { name: 'Bank Accounts', type: 'asset' },
  { name: 'Accounts Receivable', type: 'asset' },
  { name: 'Inventory', type: 'asset' },
  { name: 'Prepaid Expenses', type: 'asset' },
  { name: 'Fixed Asset Cost', type: 'asset' },
  { name: 'Accumulated Depreciation', type: 'asset' },
  { name: 'Accounts Payable', type: 'liability' },
  { name: 'Tax Liabilities', type: 'liability' },
  { name: 'Accrued Expenses', type: 'liability' },
  { name: 'Long-term Liabilities', type: 'liability' },
  { name: 'Capital', type: 'equity' },
  { name: 'Retained Earnings', type: 'equity' },
  { name: 'Sales Revenue', type: 'income' },
  { name: 'Service Income', type: 'income' },
  { name: 'Other Income', type: 'income' },
  { name: 'Membership Fee Income', type: 'income' },
  { name: 'Donation Income', type: 'income' },
  { name: 'Cost of Goods Sold', type: 'expense' },
  { name: 'Salary & Wages', type: 'expense' },
  { name: 'Rent', type: 'expense' },
  { name: 'Utilities', type: 'expense' },
  { name: 'Office Supplies', type: 'expense' },
  { name: 'Depreciation', type: 'expense' },
  { name: 'Other Expenses', type: 'expense' },
]

export const DEFAULT_CHART_ACCOUNTS: readonly DefaultAccount[] = [
  // Assets (debit normal)
  {
    code: '1001',
    name: 'Cash on Hand',
    type: 'asset',
    class: 'cash',
    group: 'Cash & Cash Equivalents',
    normalBalance: 'debit',
  },
  {
    code: '1002',
    name: 'Petty Cash',
    type: 'asset',
    class: 'cash',
    group: 'Cash & Cash Equivalents',
    normalBalance: 'debit',
  },
  {
    code: '1101',
    name: 'Bank Account',
    type: 'asset',
    class: 'bank',
    group: 'Bank Accounts',
    normalBalance: 'debit',
  },
  {
    code: '1201',
    name: 'Accounts Receivable',
    type: 'asset',
    class: 'other',
    group: 'Accounts Receivable',
    normalBalance: 'debit',
  },
  {
    code: '1301',
    name: 'Inventory',
    type: 'asset',
    class: 'other',
    group: 'Inventory',
    normalBalance: 'debit',
  },
  {
    code: '1401',
    name: 'Prepaid Expenses',
    type: 'asset',
    class: 'other',
    group: 'Prepaid Expenses',
    normalBalance: 'debit',
  },
  {
    code: '1501',
    name: 'Fixed Assets',
    type: 'asset',
    class: 'other',
    group: 'Fixed Asset Cost',
    normalBalance: 'debit',
  },
  {
    code: '1502',
    name: 'Accumulated Depreciation',
    type: 'asset',
    class: 'other',
    group: 'Accumulated Depreciation',
    parentCode: '1501',
    normalBalance: 'credit',
  },

  // Liabilities (credit normal)
  {
    code: '2001',
    name: 'Accounts Payable',
    type: 'liability',
    class: 'other',
    group: 'Accounts Payable',
    normalBalance: 'credit',
  },
  {
    code: '2101',
    name: 'VAT Payable',
    type: 'liability',
    class: 'other',
    group: 'Tax Liabilities',
    normalBalance: 'credit',
  },
  {
    code: '2201',
    name: 'Accrued Expenses',
    type: 'liability',
    class: 'other',
    group: 'Accrued Expenses',
    normalBalance: 'credit',
  },
  {
    code: '2301',
    name: 'Long-term Loan',
    type: 'liability',
    class: 'other',
    group: 'Long-term Liabilities',
    normalBalance: 'credit',
  },

  // Equity (credit normal)
  {
    code: '3001',
    name: 'Capital',
    type: 'equity',
    class: 'other',
    group: 'Capital',
    normalBalance: 'credit',
  },
  {
    code: '3101',
    name: 'Retained Earnings',
    type: 'equity',
    class: 'other',
    group: 'Retained Earnings',
    normalBalance: 'credit',
  },

  // Income (credit normal)
  {
    code: '4001',
    name: 'Sales Revenue',
    type: 'income',
    class: 'other',
    group: 'Sales Revenue',
    normalBalance: 'credit',
  },
  {
    code: '4101',
    name: 'Service Income',
    type: 'income',
    class: 'other',
    group: 'Service Income',
    normalBalance: 'credit',
  },
  {
    code: '4201',
    name: 'Other Income',
    type: 'income',
    class: 'other',
    group: 'Other Income',
    normalBalance: 'credit',
  },
  {
    code: '4301',
    name: 'Membership Fee Income',
    type: 'income',
    class: 'other',
    group: 'Membership Fee Income',
    normalBalance: 'credit',
  },
  {
    code: '4401',
    name: 'Donation Income',
    type: 'income',
    class: 'other',
    group: 'Donation Income',
    normalBalance: 'credit',
  },

  // Expenses (debit normal); Sales Returns is contra (credit normal)
  {
    code: '5001',
    name: 'Cost of Goods Sold',
    type: 'expense',
    class: 'other',
    group: 'Cost of Goods Sold',
    normalBalance: 'debit',
  },
  {
    code: '5101',
    name: 'Salary & Wages',
    type: 'expense',
    class: 'other',
    group: 'Salary & Wages',
    normalBalance: 'debit',
  },
  {
    code: '5201',
    name: 'Rent',
    type: 'expense',
    class: 'other',
    group: 'Rent',
    normalBalance: 'debit',
  },
  {
    code: '5301',
    name: 'Utilities',
    type: 'expense',
    class: 'other',
    group: 'Utilities',
    normalBalance: 'debit',
  },
  {
    code: '5401',
    name: 'Office Supplies',
    type: 'expense',
    class: 'other',
    group: 'Office Supplies',
    normalBalance: 'debit',
  },
  {
    code: '5501',
    name: 'Depreciation',
    type: 'expense',
    class: 'other',
    group: 'Depreciation',
    normalBalance: 'debit',
  },
  {
    code: '5601',
    name: 'Other Expenses',
    type: 'expense',
    class: 'other',
    group: 'Other Expenses',
    normalBalance: 'debit',
  },
  {
    code: '5701',
    name: 'Sales Returns',
    type: 'expense',
    class: 'other',
    group: 'Other Expenses',
    normalBalance: 'credit',
  },
]

export type InitializeChartResult = {
  tenant: number | string
  createdGroups: number
  skippedGroups: number
  createdAccounts: number
  skippedAccounts: number
}

/**
 * Create the standard headings and accounts for one tenant. Safe to run more
 * than once: every lookup is tenant-scoped and code/name based.
 */
export async function initializeChart(
  payload: any,
  tenant: number | string,
): Promise<InitializeChartResult> {
  const result: InitializeChartResult = {
    tenant,
    createdGroups: 0,
    skippedGroups: 0,
    createdAccounts: 0,
    skippedAccounts: 0,
  }

  // ── Headings ────────────────────────────────────────────────────────
  const groupIdByName = new Map<string, any>()
  for (const group of DEFAULT_ACCOUNT_GROUPS) {
    // Company-owned heading only. Shared legacy (tenant = null) rows are not
    // adopted: a new company gets independent copies so headings cannot be
    // mutated through another company's chart.
    const existing = await payload.find({
      collection: 'account-groups',
      where: {
        and: [{ name: { equals: group.name } }, { tenant: { equals: tenant } }],
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (existing.docs.length > 0) {
      groupIdByName.set(group.name, existing.docs[0].id)
      result.skippedGroups++
      continue
    }
    const created = await payload.create({
      collection: 'account-groups',
      data: {
        name: group.name,
        type: group.type,
        tenant,
        code: group.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 20),
      } as any,
      overrideAccess: true,
    })
    groupIdByName.set(group.name, created.id)
    result.createdGroups++
  }

  // ── Accounts ────────────────────────────────────────────────────────
  const accountIdByCode = new Map<string, any>()
  for (const account of DEFAULT_CHART_ACCOUNTS) {
    const existing = await payload.find({
      collection: 'gl-accounts',
      where: {
        and: [{ code: { equals: account.code } }, { tenant: { equals: tenant } }],
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (existing.docs.length > 0) {
      accountIdByCode.set(account.code, existing.docs[0].id)
      result.skippedAccounts++
      continue
    }

    const groupId = groupIdByName.get(account.group)
    if (groupId == null) {
      throw new Error(`Account group "${account.group}" could not be resolved.`)
    }
    const parentId = account.parentCode ? accountIdByCode.get(account.parentCode) : undefined

    const created = await payload.create({
      collection: 'gl-accounts',
      data: {
        code: account.code,
        name: account.name,
        type: account.type,
        class: account.class,
        group: groupId,
        parent: parentId ?? null,
        normalBalance: account.normalBalance,
        openingBalance: 0,
        active: true,
        tenant,
      } as any,
      overrideAccess: true,
    })
    accountIdByCode.set(account.code, created.id)
    result.createdAccounts++
  }

  return result
}
