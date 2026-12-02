/**
 * Phase 5.3.1.1 — contra-classification correction unit tests (pure, no DB).
 */
import { evaluateContraCorrectionDoc } from './contraClassificationCorrection'

function row(name: string, statementSection: string | null = null, extra: Record<string, unknown> = {}) {
  return evaluateContraCorrectionDoc('gl-accounts', {
    id: 1,
    tenant: 7,
    code: 'X',
    name,
    type: 'expense',
    statementSection,
    ...extra,
  })
}

describe('Phase 5.3.1.1 contra classification correction', () => {
  it('corrects unclassified sales returns to contra_income', () => {
    expect(row('Sales Returns')?.targetSection).toBe('contra_income')
    expect(row('Sales Returns')?.action).toBe('correct')
    expect(row('Sales Returns')?.requiresReview).toBe(true)
  })

  it('corrects unclassified sales discounts allowed to contra_income', () => {
    expect(row('Sales Discounts Allowed')?.targetSection).toBe('contra_income')
    expect(row('Sales Discounts Allowed')?.action).toBe('correct')
  })

  it('corrects unclassified purchase returns to contra_cost_of_sales', () => {
    expect(row('Purchase Returns')?.targetSection).toBe('contra_cost_of_sales')
    expect(row('Local Purchase Returns')?.targetSection).toBe('contra_cost_of_sales')
    expect(row('Returns Outward')?.targetSection).toBe('contra_cost_of_sales')
    expect(row('Purchase Returns')?.action).toBe('correct')
  })

  it('corrects unclassified purchase discounts received to contra_cost_of_sales', () => {
    expect(row('Purchase Discounts Received')?.targetSection).toBe('contra_cost_of_sales')
    expect(row('Purchase Discounts Received')?.action).toBe('correct')
  })

  it('corrects unclassified accumulated depreciation to contra_asset', () => {
    expect(row('Accumulated Depreciation - Equipment')?.targetSection).toBe('contra_asset')
    expect(row('Provision for Doubtful Debts')?.targetSection).toBe('contra_asset')
    expect(row('Allowance for Bad Debts')?.targetSection).toBe('contra_asset')
  })

  it('treats an already-correct classification as a no-op', () => {
    expect(row('Purchase Returns', 'contra_cost_of_sales')?.action).toBe('noop')
    expect(row('Sales Returns', 'contra_income')?.action).toBe('noop')
    expect(row('Accumulated Depreciation', 'contra_asset')?.action).toBe('noop')
    expect(row('Purchase Returns', 'contra_cost_of_sales')?.requiresReview).toBe(false)
  })

  it('never overwrites a conflicting explicit administrator classification', () => {
    const conflict = row('Purchase Returns', 'operating_expense')
    expect(conflict?.action).toBe('conflict')
    expect(conflict?.previousSection).toBe('operating_expense')
    expect(conflict?.targetSection).toBe('contra_cost_of_sales')
    expect(conflict?.requiresReview).toBe(true)
  })

  it('leaves ambiguous contra-like names for manual review', () => {
    const ambiguous = row('Service Returns', 'income')
    expect(ambiguous?.action).toBe('ambiguous')
    expect(ambiguous?.targetSection).toBeNull()
    expect(ambiguous?.requiresReview).toBe(true)
  })

  it('ignores names with no contra signal', () => {
    expect(row('Cash on Hand')).toBeNull()
    expect(row('Office Rent')).toBeNull()
  })
})
