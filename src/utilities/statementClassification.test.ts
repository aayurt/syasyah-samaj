/**
 * Phase 5.3.1 — statement section taxonomy unit tests (pure, no DB).
 */
import {
  BALANCE_SHEET_SECTIONS,
  CANONICAL_STATEMENT_TEMPLATES,
  PNL_SECTIONS,
  SECTION_META,
  STATEMENT_SECTIONS,
  expectedSectionForClosingRole,
  isContraSection,
  isEquitySection,
  isStatementSection,
  sectionClosingRole,
  sectionFinancialStatement,
  statementSectionOptions,
  validateSectionForStatement,
} from './statementSections'
import { classifyAccount } from './statementClassification'

describe('Phase 5.3.1 statement section taxonomy', () => {
  it('defines exactly the 16 agreed sections', () => {
    expect(STATEMENT_SECTIONS).toHaveLength(16)
    expect(BALANCE_SHEET_SECTIONS).toHaveLength(9)
    expect(PNL_SECTIONS).toHaveLength(7)
    expect(new Set(STATEMENT_SECTIONS).size).toBe(16)
    expect(statementSectionOptions).toHaveLength(16)
  })

  it('every section has metadata and a financial statement', () => {
    for (const section of STATEMENT_SECTIONS) {
      expect(SECTION_META[section]).toBeTruthy()
      expect(['balance-sheet', 'income-statement']).toContain(sectionFinancialStatement(section))
      expect(isStatementSection(section)).toBe(true)
    }
    expect(isStatementSection('not-a-section')).toBe(false)
    expect(isStatementSection(null)).toBe(false)
  })

  it('knows contra and equity sections', () => {
    expect(isContraSection('contra_asset')).toBe(true)
    expect(isContraSection('contra_income')).toBe(true)
    expect(isContraSection('contra_cost_of_sales')).toBe(true)
    expect(isContraSection('current_asset')).toBe(false)
    expect(isEquitySection('equity_capital')).toBe(true)
    expect(isEquitySection('equity_retained_earnings')).toBe(true)
    expect(isEquitySection('equity_accumulated_fund')).toBe(true)
    expect(isEquitySection('income')).toBe(false)
  })

  it('maps closing roles to their expected equity sections', () => {
    expect(sectionClosingRole('equity_retained_earnings')).toBe('retained_earnings')
    expect(sectionClosingRole('equity_accumulated_fund')).toBe('accumulated_fund')
    expect(sectionClosingRole('equity_capital')).toBe('none')
    expect(expectedSectionForClosingRole('retained_earnings')).toBe('equity_retained_earnings')
    expect(expectedSectionForClosingRole('accumulated_fund')).toBe('equity_accumulated_fund')
  })

  it('validates section vs statement combinations', () => {
    expect(validateSectionForStatement(null, null)).toBeNull()
    expect(validateSectionForStatement(undefined, 'balance-sheet')).toBeNull()
    expect(validateSectionForStatement('current_asset', null)).toBeNull()
    expect(validateSectionForStatement('current_asset', 'balance-sheet')).toBeNull()
    expect(validateSectionForStatement('income', 'income-statement')).toBeNull()
    // invalid combinations
    expect(validateSectionForStatement('current_asset', 'income-statement')).toMatch(/balance-sheet/)
    expect(validateSectionForStatement('income', 'balance-sheet')).toMatch(/income-statement/)
    expect(validateSectionForStatement('bogus', 'balance-sheet')).toMatch(/Unknown/)
  })

  it('seeds the canonical statement templates reproducibly', () => {
    expect(CANONICAL_STATEMENT_TEMPLATES).toHaveLength(16)
    const codes = CANONICAL_STATEMENT_TEMPLATES.map((t) => t.code)
    expect(new Set(codes).size).toBe(codes.length)
    const sections = CANONICAL_STATEMENT_TEMPLATES.map((t) => t.statementSection)
    expect(new Set(sections)).toEqual(new Set(STATEMENT_SECTIONS))
    for (const template of CANONICAL_STATEMENT_TEMPLATES) {
      expect(template.isSystem).toBe(true)
      expect(template.code).toMatch(/^STMT-/)
    }
  })
})

describe('Phase 5.3.1 classification precedence', () => {
  it('prefers a valid explicit section', () => {
    const d = classifyAccount({
      name: 'Anything',
      type: 'expense',
      previousSection: 'other_expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('other_expense')
    expect(d.source).toBe('explicit')
    expect(d.requiresReview).toBe(false)
  })

  it('corrects an explicit section that conflicts with the statement', () => {
    const d = classifyAccount({
      name: 'Sales Returns',
      type: 'expense',
      previousSection: 'current_asset',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('contra_income')
    expect(d.requiresReview).toBe(true)
  })

  it('classifies contra-assets by conservative name inference', () => {
    for (const name of [
      'Accumulated Depreciation - Equipment',
      'Provision for Doubtful Debts',
      'Allowance for Doubtful Accounts',
    ]) {
      const d = classifyAccount({ name, type: 'asset', groupName: 'Fixed Assets' })
      expect(d.section).toBe('contra_asset')
      expect(d.source).toBe('contra-inferred')
    }
  })

  it('never classifies sales returns as operating expense', () => {
    const d = classifyAccount({
      name: 'Local Sales Returns',
      type: 'expense',
      groupName: 'Operating Expenses',
    })
    expect(d.section).toBe('contra_income')
    expect(d.section).not.toBe('operating_expense')
  })

  it('never classifies purchase returns as operating expense', () => {
    const d = classifyAccount({
      name: 'Import Purchase Returns',
      type: 'expense',
      groupName: 'Operating Expenses',
    })
    expect(d.section).toBe('contra_cost_of_sales')
  })

  it('classifies purchase discounts received as contra_cost_of_sales', () => {
    for (const name of ['Purchase Discount Received', 'Purchase Discounts Received']) {
      const d = classifyAccount({
        name,
        type: 'expense',
        groupName: 'Operating Expenses',
      })
      expect(d.section).toBe('contra_cost_of_sales')
      expect(d.section).not.toBe('contra_income')
      expect(d.section).not.toBe('operating_expense')
    }
  })

  it('classifies sales discounts allowed as contra_income', () => {
    for (const name of ['Sales Discount Allowed', 'Discount Allowed']) {
      const d = classifyAccount({
        name,
        type: 'expense',
        groupName: 'Operating Expenses',
      })
      expect(d.section).toBe('contra_income')
      expect(d.section).not.toBe('operating_expense')
    }
  })

  // Phase 5.3.1.2: pin the exact contra regression names against the production
  // classifier (the correction helper has its own duplicated rule table and is
  // not a substitute for testing classifyAccount()).
  it('classifies the exact account name "Sales Returns" as contra_income', () => {
    const d = classifyAccount({
      name: 'Sales Returns',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('contra_income')
    expect(d.section).not.toBe('operating_expense')
  })

  it('classifies the exact account name "Sales Discounts Allowed" as contra_income', () => {
    const d = classifyAccount({
      name: 'Sales Discounts Allowed',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('contra_income')
    expect(d.section).not.toBe('operating_expense')
  })

  it('classifies the exact account name "Purchase Returns" as contra_cost_of_sales', () => {
    const d = classifyAccount({
      name: 'Purchase Returns',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('contra_cost_of_sales')
    expect(d.section).not.toBe('cost_of_sales')
    expect(d.section).not.toBe('operating_expense')
    expect(d.section).not.toBe('contra_income')
  })

  it('classifies the exact account name "Purchase Discounts Received" as contra_cost_of_sales', () => {
    const d = classifyAccount({
      name: 'Purchase Discounts Received',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('contra_cost_of_sales')
    expect(d.section).not.toBe('cost_of_sales')
    expect(d.section).not.toBe('operating_expense')
    expect(d.section).not.toBe('contra_income')
  })

  it('classifies the exact account name "Accumulated Depreciation" as contra_asset', () => {
    const d = classifyAccount({
      name: 'Accumulated Depreciation',
      type: 'asset',
      financialStatement: 'balance-sheet',
    })
    expect(d.section).toBe('contra_asset')
    expect(d.section).not.toBe('current_asset')
    expect(d.section).not.toBe('non_current_asset')
  })

  it('preserves a valid explicit administrator classification', () => {
    // A contra-named account whose explicit section is valid for its statement
    // is never silently reclassified by the generic helper.
    const d = classifyAccount({
      name: 'Purchase Returns',
      type: 'expense',
      previousSection: 'operating_expense',
      financialStatement: 'income-statement',
    })
    expect(d.section).toBe('operating_expense')
    expect(d.source).toBe('explicit')
  })

  it('uses the account group hierarchy before the type', () => {
    const d = classifyAccount({
      name: 'Cash on Hand',
      type: 'asset',
      groupName: null,
      groupTrail: ['Assets', 'Current Assets', 'Cash & Bank'],
    })
    expect(d.source).toBe('group')
    expect(d.section).toBe('current_asset')
  })

  it('falls back to verified type only where unambiguous', () => {
    expect(classifyAccount({ name: 'Donations', type: 'income' }).section).toBe('income')
    expect(classifyAccount({ name: 'Rent', type: 'expense' }).section).toBe('operating_expense')
    expect(classifyAccount({ name: 'Fund Balance', type: 'equity' }).section).toBe('equity_other')
    // asset/liability cannot be split into current vs non-current by type alone
    expect(classifyAccount({ name: 'Suspense Asset', type: 'asset' }).section).toBeNull()
    expect(classifyAccount({ name: 'Suspense Liability', type: 'liability' }).section).toBeNull()
  })

  it('leaves ambiguous names unresolved', () => {
    for (const name of ['Suspense', 'Inter-Illaka Clearing', 'General Expense', 'Miscellaneous']) {
      const d = classifyAccount({ name, type: 'asset' })
      expect(d.section).toBeNull()
      expect(d.source).toBe('unresolved')
      expect(d.requiresReview).toBe(true)
    }
  })

  it('uses the closing role for equity accounts', () => {
    const retained = classifyAccount({
      name: 'Retained Earnings',
      type: 'equity',
      closingRole: 'retained_earnings',
    })
    expect(retained.section).toBe('equity_retained_earnings')
    const accumulated = classifyAccount({
      name: 'Accumulated Fund',
      type: 'equity',
      closingRole: 'accumulated_fund',
    })
    expect(accumulated.section).toBe('equity_accumulated_fund')
  })

  it('is deterministic for the same input', () => {
    const input = { name: 'Sales Returns', type: 'expense', groupName: 'Revenue' }
    expect(classifyAccount(input)).toEqual(classifyAccount(input))
  })
})
