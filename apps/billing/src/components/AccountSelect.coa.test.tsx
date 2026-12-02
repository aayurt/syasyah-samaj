import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderEn } from '../test/renderEn'
import AccountSelect from './AccountSelect'
import type { Account } from '../lib/types'

const accounts: Account[] = [
  { id: 1, code: '1000', name: 'Cash', type: 'asset' },
  { id: 2, code: '4000', name: 'Sales', type: 'income' },
  { id: 3, code: '5000', name: 'Salaries', type: 'expense', postingAllowed: false } as Account,
]

describe('AccountSelect COA filters', () => {
  it('keeps the legacy behaviour when no filters are passed', () => {
    renderEn(<AccountSelect accounts={accounts} value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Cash')).toBeInTheDocument()
    expect(screen.getByText('Sales')).toBeInTheDocument()
    expect(screen.getByText('Salaries')).toBeInTheDocument()
  })

  it('filters by account type', () => {
    renderEn(<AccountSelect accounts={accounts} value="" onChange={vi.fn()} types={['income']} />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Sales')).toBeInTheDocument()
    expect(screen.queryByText('Cash')).not.toBeInTheDocument()
  })

  it('hides non-postable headings when postingOnly is set', () => {
    renderEn(<AccountSelect accounts={accounts} value="" onChange={vi.fn()} postingOnly />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.queryByText('Salaries')).not.toBeInTheDocument()
    expect(screen.getByText('Cash')).toBeInTheDocument()
  })
})
