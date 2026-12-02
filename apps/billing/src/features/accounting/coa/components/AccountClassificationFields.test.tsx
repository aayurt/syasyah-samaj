import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderEn } from '../../../../test/renderEn'
import AccountClassificationFields, {
  defaultNormalFor,
  sectionsFor,
} from './AccountClassificationFields'
import type { CoaTaxonomy } from '../lib/types'

const taxonomy: CoaTaxonomy = {
  sections: ['current_asset', 'fixed_asset', 'income', 'contra_income'],
  sectionMeta: {
    current_asset: {
      label: 'Current Assets',
      financialStatement: 'balance-sheet',
      defaultType: 'asset',
      normalBalance: 'debit',
      isContra: false,
      isEquity: false,
    },
    fixed_asset: {
      label: 'Fixed Assets',
      financialStatement: 'balance-sheet',
      defaultType: 'asset',
      normalBalance: 'debit',
      isContra: false,
      isEquity: false,
    },
    income: {
      label: 'Income',
      financialStatement: 'income-statement',
      defaultType: 'income',
      normalBalance: 'credit',
      isContra: false,
      isEquity: false,
    },
    contra_income: {
      label: 'Contra Income',
      financialStatement: 'income-statement',
      defaultType: 'income',
      normalBalance: 'debit',
      isContra: true,
      isEquity: false,
    },
  },
  types: ['asset', 'liability', 'equity', 'income', 'expense'],
  classes: ['cash', 'bank', 'other'],
  normalBalances: ['debit', 'credit'],
  closingRoles: ['none'],
  protectedFields: [],
  warningCodes: [],
}

const base = {
  type: 'asset',
  class: 'other',
  financialStatement: 'balance-sheet',
  statementSection: 'current_asset',
  normalBalance: 'debit',
}

describe('sectionsFor', () => {
  it('filters by statement then orders type matches first', () => {
    expect(sectionsFor(taxonomy, 'income-statement', 'income')).toEqual(['income', 'contra_income'])
    expect(sectionsFor(taxonomy, '', 'asset')).toEqual([
      'current_asset',
      'fixed_asset',
      'income',
      'contra_income',
    ])
  })
})

describe('AccountClassificationFields', () => {
  it('defaults normal balance from the account type', () => {
    expect(defaultNormalFor('income')).toBe('credit')
    expect(defaultNormalFor('asset')).toBe('debit')
  })

  it('renders the taxonomy section labels, marking contra sections', () => {
    renderEn(
      <AccountClassificationFields
        value={{
          ...base,
          financialStatement: 'income-statement',
          statementSection: 'contra_income',
        }}
        onChange={vi.fn()}
        taxonomy={taxonomy}
      />,
    )
    const sectionSelect = within(screen.getByLabelText('Statement section'))
    expect(
      sectionSelect.getByRole('option', { name: 'Contra Income (contra)' }),
    ).toBeInTheDocument()
    expect(sectionSelect.getByRole('option', { name: 'Income' })).toBeInTheDocument()
  })

  it('resets the section when the statement changes incompatibly', () => {
    const onChange = vi.fn()
    renderEn(<AccountClassificationFields value={base} onChange={onChange} taxonomy={taxonomy} />)
    fireEvent.change(screen.getByLabelText('Financial statement'), {
      target: { value: 'income-statement' },
    })
    expect(onChange).toHaveBeenCalledWith({
      financialStatement: 'income-statement',
      statementSection: '',
    })
  })

  it('derives the financial statement and normal balance from the type', () => {
    const onChange = vi.fn()
    renderEn(<AccountClassificationFields value={base} onChange={onChange} taxonomy={taxonomy} />)
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'income' } })
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ normalBalance: 'credit', financialStatement: 'income-statement' }),
    )
  })

  it('updates normal balance when the type changes', () => {
    const onChange = vi.fn()
    renderEn(<AccountClassificationFields value={base} onChange={onChange} taxonomy={taxonomy} />)
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'income' } })
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ normalBalance: 'credit' }))
  })

  it('locks protected controls', () => {
    renderEn(
      <AccountClassificationFields
        value={base}
        onChange={vi.fn()}
        taxonomy={taxonomy}
        locked={new Set(['type', 'financialStatement', 'normalBalance'])}
      />,
    )
    expect(screen.getByLabelText('Account type')).toBeDisabled()
    expect(screen.getByLabelText('Financial statement')).toBeDisabled()
    expect(screen.getByLabelText('Normal balance')).toBeDisabled()
  })

  it('shows field errors and the unusual-balance hint', () => {
    renderEn(
      <AccountClassificationFields
        value={base}
        onChange={vi.fn()}
        taxonomy={taxonomy}
        issues={[
          { code: 'ACCT-007', field: 'type', message: 'Bad parent type.', severity: 'error' },
          { code: 'ACCT-008', field: 'normalBalance', message: 'Unusual.', severity: 'warning' },
        ]}
      />,
    )
    expect(screen.getByText('Bad parent type.')).toBeInTheDocument()
    expect(screen.getByText(/Confirm this is a contra account/)).toBeInTheDocument()
  })
})
