import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderEn } from '../../../../test/renderEn'
import AccountForm from './AccountForm'
import AccountDetailsDrawer from './AccountDetailsDrawer'
import type { AccountIntegrity, CoaAccount, CoaGroup, CoaTaxonomy } from '../lib/types'

const taxonomy: CoaTaxonomy = {
  sections: ['current_asset'],
  sectionMeta: {
    current_asset: {
      label: 'Current Assets',
      financialStatement: 'balance-sheet',
      defaultType: 'asset',
      normalBalance: 'debit',
      isContra: false,
      isEquity: false,
    },
  },
  types: ['asset', 'liability', 'equity', 'income', 'expense'],
  classes: ['cash', 'bank', 'other'],
  normalBalances: ['debit', 'credit'],
  closingRoles: ['none', 'retained_earnings'],
  protectedFields: ['code', 'type', 'group', 'parent', 'class'],
  warningCodes: [],
}

const groups: CoaGroup[] = [
  { id: 3, name: 'Assets', type: 'asset' },
  { id: 4, name: 'Current Assets', type: 'asset', parent: 3 },
]

const accounts: CoaAccount[] = [
  { id: 1, code: '1000', name: 'Cash', type: 'asset', group: 4 },
  { id: 2, code: '1100', name: 'Bank', type: 'asset', parent: 1 },
]

const existing: CoaAccount = {
  id: 1,
  code: '1000',
  name: 'Cash',
  type: 'asset',
  class: 'cash',
  group: 4,
  postingAllowed: true,
  status: 'active',
  statementSection: 'current_asset',
  financialStatement: 'balance-sheet',
  normalBalance: 'debit',
}

const integrity: AccountIntegrity = {
  id: '1',
  hasActivity: true,
  isSystem: false,
  references: [],
  defaults: [],
  mappings: [],
  protectedFields: ['code', 'type', 'group', 'parent', 'class', 'normalBalance'],
  editableFields: ['name', 'description'],
  canDeactivate: true,
  canDelete: false,
  deleteReasons: ['Account has postings.'],
}

const baseProps = {
  isOpen: true,
  onClose: vi.fn(),
  accounts,
  groups,
  taxonomy,
  onSave: vi.fn().mockResolvedValue(undefined),
}

describe('AccountForm', () => {
  it('creates an account with the identity and classification fields', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderEn(<AccountForm {...baseProps} onSave={onSave} />)
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1200' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Receivables' } })
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'asset' } })
    fireEvent.click(screen.getByText('Save account'))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toMatchObject({
      code: '1200',
      name: 'Receivables',
      type: 'asset',
      postingAllowed: true,
      status: 'active',
      currencyCode: 'NPR',
    })
  })

  it('keeps identity fields editable when creating a new account', () => {
    renderEn(<AccountForm {...baseProps} account={null} />)
    expect(screen.getByLabelText('Code')).not.toBeDisabled()
    expect(screen.getByLabelText('Account type')).not.toBeDisabled()
    expect(screen.getByLabelText('Normal balance')).not.toBeDisabled()
    expect(screen.getByLabelText('Parent account')).not.toBeDisabled()
  })

  it('blocks save when required fields are missing', async () => {
    const onSave = vi.fn()
    renderEn(<AccountForm {...baseProps} onSave={onSave} />)
    fireEvent.click(screen.getByText('Save account'))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('Account name cannot be blank.')).toBeInTheDocument()
  })

  it('locks protected fields for an account with activity', () => {
    renderEn(<AccountForm {...baseProps} account={existing} integrity={integrity} />)
    expect(screen.getByLabelText('Code')).toBeDisabled()
    expect(screen.getByLabelText('Account type')).toBeDisabled()
    expect(screen.getByLabelText('Name')).not.toBeDisabled()
  })

  it('sends only changed fields when editing', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderEn(
      <AccountForm {...baseProps} account={existing} integrity={integrity} onSave={onSave} />,
    )
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cash on hand' } })
    fireEvent.click(screen.getByText('Save account'))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toEqual({ name: 'Cash on hand' })
  })

  it('shows warnings without blocking save', () => {
    renderEn(<AccountForm {...baseProps} />)
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1200' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Receivables' } })
    fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'asset' } })
    fireEvent.change(screen.getByLabelText('Normal balance'), { target: { value: 'credit' } })
    expect(screen.getByText(/1 warning/)).toBeInTheDocument()
    expect(screen.getByText('Save account')).not.toBeDisabled()
  })
})

describe('AccountDetailsDrawer', () => {
  it('shows the classification overview for the selected account', () => {
    renderEn(
      <AccountDetailsDrawer
        isOpen
        onClose={vi.fn()}
        account={existing}
        taxonomy={taxonomy}
        tenantId="8"
      />,
    )
    expect(screen.getAllByText(/Current Assets/).length).toBeGreaterThan(0)
    expect(screen.getByText('Normal balance')).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Balance',
      'Activity',
      'Mapping',
      'Dependencies',
    ])
  })

  it('renders an empty state without an account', () => {
    renderEn(<AccountDetailsDrawer isOpen onClose={vi.fn()} account={null} />)
    expect(screen.getByText(/Select an account/)).toBeInTheDocument()
  })
})
