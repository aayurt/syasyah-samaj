/**
 * Unit tests for the consolidated trial balance presentation components.
 *
 * The full report flow is covered by the phase 5.2.2.2 browser acceptance run;
 * these tests pin the presentational contracts (buckets, toggles, drill-down
 * callbacks) so the components carry their share of the coverage gate.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ConsolidatedTrialBalanceTable from './ConsolidatedTrialBalanceTable'
import ConsolidatedSourceAccounts from './ConsolidatedSourceAccounts'
import ConsolidatedBranchComparison from './ConsolidatedBranchComparison'
import IntegrityWarningsPanel from './IntegrityWarningsPanel'
import type { ConsolidatedMappedRow, ConsolidatedTotalsBucket } from '../lib/types'

const bucket = (periodDebit: number, periodCredit = periodDebit): ConsolidatedTotalsBucket => ({
  openingDebit: 0,
  openingCredit: 0,
  periodDebit,
  periodCredit,
  closingDebit: periodDebit,
  closingCredit: periodCredit,
})

const mappedRow = (): ConsolidatedMappedRow => ({
  templateAccount: { id: 1, code: 'ACT-T200', name: 'Member Dues — consolidated' },
  ...bucket(2520),
  sourceAccounts: [
    { id: 42, code: 'ACC-A1-DUES', name: 'Branch A1 Dues', tenant: 21, ...bucket(700) },
    { id: 20, code: 'ACC-P-DUES', name: 'Parent Dues', tenant: { id: 20 }, ...bucket(1820) },
  ],
})

const totals = {
  mapped: bucket(2520),
  unmapped: bucket(500),
  exceptions: bucket(270),
  all: bucket(2520),
}

describe('IntegrityWarningsPanel', () => {
  it('renders the reconciled banner when there are no warnings', () => {
    render(<IntegrityWarningsPanel warnings={[]} reconciled />)
    expect(screen.getByText(/Reconciled — no integrity warnings\./)).toBeTruthy()
  })

  it('renders nothing when unreconciled without warnings', () => {
    const { container } = render(<IntegrityWarningsPanel warnings={[]} reconciled={false} />)
    expect(container.textContent).toBe('')
  })

  it('lists every warning and the warning count', () => {
    render(
      <IntegrityWarningsPanel
        warnings={['Opening balance 5 is unresolved.', 'Missing journal link.']}
        reconciled={false}
      />,
    )
    expect(screen.getByText('Integrity warnings (2)')).toBeTruthy()
    expect(screen.getByText('Opening balance 5 is unresolved.')).toBeTruthy()
    expect(screen.getByText('Missing journal link.')).toBeTruthy()
  })
})

describe('ConsolidatedBranchComparison', () => {
  it('shows an empty state when no tenants are reported', () => {
    render(<ConsolidatedBranchComparison rows={[]} />)
    expect(screen.getByText('No branch data available.')).toBeTruthy()
  })

  it('renders per-tenant rows and sums them into the consolidated total', () => {
    render(
      <ConsolidatedBranchComparison
        rows={[
          { tenant: 20, openingDebit: 1, openingCredit: 1, periodDebit: 1000, periodCredit: 1000, closingDebit: 0, closingCredit: 0 },
          { tenant: 21, periodDebit: 500, periodCredit: 500 },
        ]}
      />,
    )
    expect(screen.getByText('Tenant 20')).toBeTruthy()
    expect(screen.getByText('Tenant 21')).toBeTruthy()
    // 1,500 appears in the consolidated total row (period dr/cr + closing dr/cr)
    expect(screen.getAllByText('1,500.00').length).toBeGreaterThanOrEqual(2)
  })
})

describe('ConsolidatedSourceAccounts', () => {
  it('renders nothing without sources', () => {
    const { container } = render(<ConsolidatedSourceAccounts sources={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('renders plain text rows when no drill-down handler is supplied', () => {
    render(
      <ConsolidatedSourceAccounts
        sources={[{ id: 5, name: 'No Code Account', tenant: 20, ...bucket(25) }]}
      />,
    )
    expect(screen.getByText('No Code Account')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('renders source rows with tenant scope and drills down with the source tenant', () => {
    const onAccountClick = vi.fn()
    render(<ConsolidatedSourceAccounts sources={mappedRow().sourceAccounts} onAccountClick={onAccountClick} />)
    expect(screen.getByText(/ACC-A1-DUES/)).toBeTruthy()
    expect(screen.getByText(/\(tenant 21\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Branch A1 Dues/ }))
    expect(onAccountClick).toHaveBeenCalledWith('42', 'ACC-A1-DUES · Branch A1 Dues', '21')
  })
})

describe('ConsolidatedTrialBalanceTable', () => {
  it('renders the mapped bucket, its subtotal and the grand total', () => {
    render(
      <ConsolidatedTrialBalanceTable
        mapped={[mappedRow()]}
        unmapped={[]}
        exceptions={[]}
        totals={totals}
        includeUnmapped={false}
      />,
    )
    expect(screen.getByText('Mapped subtotal')).toBeTruthy()
    expect(screen.getByText('Grand total')).toBeTruthy()
    expect(screen.queryByText('Unmapped accounts')).toBeNull()
    expect(screen.getByText(/Member Dues — consolidated/)).toBeTruthy()
  })

  it('expands a mapped row to its source accounts and forwards the drill-down', () => {
    const onSourceAccountClick = vi.fn()
    render(
      <ConsolidatedTrialBalanceTable
        mapped={[mappedRow()]}
        unmapped={[]}
        exceptions={[]}
        totals={totals}
        includeUnmapped={false}
        onSourceAccountClick={onSourceAccountClick}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Member Dues — consolidated/ }))
    expect(screen.getByText(/\(2 source\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Branch A1 Dues/ }))
    expect(onSourceAccountClick).toHaveBeenCalledWith('42', 'ACC-A1-DUES · Branch A1 Dues', '21')
  })

  it('renders unmapped + exception sections only when present and enabled', () => {
    render(
      <ConsolidatedTrialBalanceTable
        mapped={[]}
        unmapped={[{ account: { id: 7, code: 'ACC-P-UNM', name: 'Parent Unmapped', type: 'asset' }, ...bucket(500) }]}
        exceptions={[
          { type: 'inactive-mapping', account: { id: 8, code: 'ACC-P-EXC1', name: 'Inactive Mapping' }, ...bucket(270) },
        ]}
        totals={totals}
        includeUnmapped
      />,
    )
    expect(screen.getByText('Unmapped accounts')).toBeTruthy()
    expect(screen.getByText('Unmapped subtotal')).toBeTruthy()
    expect(screen.getByText('Mapping exceptions')).toBeTruthy()
    expect(screen.getByText('Exceptions subtotal')).toBeTruthy()
    expect(screen.getByText('inactive')).toBeTruthy()
  })

  it('handles accounts without a code or name and collapses an expanded row', () => {
    render(
      <ConsolidatedTrialBalanceTable
        mapped={[
          {
            templateAccount: { id: 9 },
            ...bucket(10),
            sourceAccounts: [{ id: 77, tenant: 20, ...bucket(10) }],
          },
        ]}
        unmapped={[]}
        exceptions={[]}
        totals={totals}
        includeUnmapped={false}
      />,
    )
    const toggle = screen.getByRole('button', { name: /\(1 source\)/ })
    fireEvent.click(toggle)
    // expanded source row, then collapse it again (covers the delete branch)
    expect(screen.getByText(/\(tenant 20\)/)).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.queryByText(/\(tenant 20\)/)).toBeNull()
  })

  it('renders the explicit empty state when nothing is reported', () => {
    render(
      <ConsolidatedTrialBalanceTable
        mapped={[]}
        unmapped={[]}
        exceptions={[]}
        totals={totals}
        includeUnmapped
      />,
    )
    expect(screen.getByText('No posted transactions for the selected period.')).toBeTruthy()
  })
})
