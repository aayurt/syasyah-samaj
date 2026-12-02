import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderEn } from '../../../../test/renderEn'
import AccountStatusBadge, { effectiveStatus } from './AccountStatusBadge'
import AccountScopeBadge from './AccountScopeBadge'
import AccountSearch from './AccountSearch'
import AccountFilters, { EMPTY_FILTERS } from './AccountFilters'
import AccountTree from './AccountTree'
import AccountTable from './AccountTable'
import { buildAccountTree, flattenTree } from '../lib/directory'
import type { CoaAccount, CoaGroup, CoaTaxonomy } from '../lib/types'

const account = (
  id: number,
  code: string,
  name: string,
  patch: Partial<CoaAccount> = {},
): CoaAccount => ({
  id,
  code,
  name,
  type: 'asset',
  ...patch,
})

const nodes = buildAccountTree([
  account(1, '1000', 'Cash', { postingAllowed: false }),
  account(2, '1100', 'Bank', { parent: 1, status: 'active' }),
  account(3, '1200', 'Receivables', { parent: 1, status: 'inactive' }),
])

const taxonomy: CoaTaxonomy = {
  sections: ['current_asset', 'income'],
  sectionMeta: {
    current_asset: {
      label: 'Current Assets',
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
  },
  types: ['asset', 'liability', 'equity', 'income', 'expense'],
  classes: ['cash', 'bank', 'other'],
  normalBalances: ['debit', 'credit'],
  closingRoles: ['none'],
  protectedFields: ['code'],
  warningCodes: [],
}

const groups: CoaGroup[] = [{ id: 7, name: 'Current Assets', type: 'asset' }]

describe('AccountStatusBadge', () => {
  it('shows the explicit status, falling back to legacy active', () => {
    expect(effectiveStatus('blocked', true)).toBe('blocked')
    expect(effectiveStatus(null, false)).toBe('inactive')
    expect(effectiveStatus(null, true)).toBe('active')
  })

  it('renders an accessible text label', () => {
    renderEn(<AccountStatusBadge status="inactive" />)
    expect(screen.getByText('Inactive')).toBeInTheDocument()
  })
})

describe('AccountScopeBadge', () => {
  const parent = { id: '1', code: 'SYAS-01', name: 'Samaj', type: 'central' as const }
  it('shows parent company scope', () => {
    renderEn(<AccountScopeBadge tenant={parent} />)
    expect(screen.getByText(/Parent · SYAS-01/)).toBeInTheDocument()
  })

  it('shows branch scope with its parent', () => {
    renderEn(
      <AccountScopeBadge
        tenant={{
          id: '8',
          code: 'SYAS-08',
          name: 'Illaka 8',
          type: 'illaka',
          parent: { id: '1', code: 'SYAS-01' },
        }}
        tenants={[parent]}
      />,
    )
    expect(screen.getByText(/Branch · SYAS-08 of SYAS-01/)).toBeInTheDocument()
  })

  it('explains when no company is selected', () => {
    renderEn(<AccountScopeBadge tenant={null} />)
    expect(screen.getByText('No company selected')).toBeInTheDocument()
  })
})

describe('AccountSearch', () => {
  it('forwards typing and announces the result count', () => {
    const onChange = vi.fn()
    renderEn(<AccountSearch value="" onChange={onChange} resultCount={3} />)
    fireEvent.change(screen.getByPlaceholderText(/Search code/), { target: { value: '100' } })
    expect(onChange).toHaveBeenCalledWith('100')
    expect(screen.getByText('3 accounts')).toBeInTheDocument()
  })
})

describe('AccountFilters', () => {
  it('emits a single patched filter state', () => {
    const onChange = vi.fn()
    renderEn(
      <AccountFilters
        value={EMPTY_FILTERS}
        onChange={onChange}
        taxonomy={taxonomy}
        groups={groups}
      />,
    )
    fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: 'asset' } })
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, type: 'asset' })
  })

  it('clears all filters', () => {
    const onChange = vi.fn()
    renderEn(
      <AccountFilters
        value={{ ...EMPTY_FILTERS, type: 'asset', status: 'active' }}
        onChange={onChange}
        taxonomy={taxonomy}
        groups={groups}
      />,
    )
    fireEvent.click(screen.getByText('Clear filters'))
    expect(onChange).toHaveBeenCalledWith(EMPTY_FILTERS)
  })
})

describe('AccountTree', () => {
  it('renders the hierarchy and selects an account', () => {
    const onSelect = vi.fn()
    renderEn(<AccountTree nodes={nodes} onSelect={onSelect} />)
    expect(screen.getByText('Cash')).toBeInTheDocument()
    expect(screen.getByText('Bank')).toBeInTheDocument()
    const tree = screen.getByRole('tree', { name: 'Chart of accounts' })
    expect(tree.querySelectorAll('[role="treeitem"]')).toHaveLength(3)
    fireEvent.click(screen.getByText('Bank'))
    expect(onSelect).toHaveBeenCalledWith('2')
  })

  it('collapses children', () => {
    renderEn(<AccountTree nodes={nodes} />)
    fireEvent.click(screen.getByLabelText('Collapse children'))
    expect(screen.queryByText('Bank')).not.toBeInTheDocument()
  })

  it('shows an empty state', () => {
    renderEn(<AccountTree nodes={[]} />)
    expect(screen.getByText(/No accounts in this company/)).toBeInTheDocument()
  })
})

describe('AccountTable', () => {
  it('renders section labels and requests sorting', () => {
    const onSort = vi.fn()
    renderEn(
      <AccountTable
        rows={flattenTree(
          buildAccountTree([account(1, '1000', 'Cash', { statementSection: 'current_asset' })]),
        )}
        taxonomy={taxonomy}
        onSort={onSort}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('Current Assets')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Name'))
    expect(onSort).toHaveBeenCalledWith('name')
  })

  it('renders an empty state', () => {
    renderEn(<AccountTable rows={[]} taxonomy={taxonomy} />)
    expect(screen.getByText(/No accounts match/)).toBeInTheDocument()
  })
})
