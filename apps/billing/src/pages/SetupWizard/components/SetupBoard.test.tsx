import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { SetupBoard } from './SetupBoard'
import type { StepDef } from '../types'

const Icon = () => null

const STEPS: StepDef[] = [
  { key: 'company', title: 'Company Profile', blurb: 'Name, PAN and contact details.', icon: Icon },
  { key: 'fiscal-year', title: 'Fiscal Year', blurb: 'Pick the accounting period.', icon: Icon },
  { key: 'chart', title: 'Chart of Accounts', blurb: 'Load the standard chart.', icon: Icon },
]

function renderBoard(props: Partial<React.ComponentProps<typeof SetupBoard>> = {}) {
  return render(
    <SetupBoard
      requiredSteps={STEPS}
      optionalSteps={[]}
      satisfied={{}}
      stepIdx={0}
      busy=""
      onSelectStep={() => {}}
      tenantId="1"
      {...props}
    />,
  )
}

/** The column container that owns a heading like "To Do" / "Done". */
function columnFor(heading: string): HTMLElement {
  return screen.getByText(heading).closest('.rounded-xl') as HTMLElement
}

describe('SetupBoard — active step is shown as a status icon, not a separate column', () => {
  it('renders only To Do and Done columns (no "In Progress" card)', () => {
    renderBoard()
    expect(screen.getByText('To Do')).toBeInTheDocument()
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.queryByText('In Progress')).not.toBeInTheDocument()
  })

  it('keeps the active pending step in To Do and marks it with the Active status', () => {
    renderBoard({ stepIdx: 0 })

    const todo = columnFor('To Do')
    expect(within(todo).getByText('Company Profile')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()

    const card = screen.getByRole('button', { name: /Company Profile/ })
    expect(card).toHaveAttribute('aria-current', 'step')
  })

  it('marks the active step in the Done column once it is satisfied', () => {
    renderBoard({ satisfied: { company: true }, stepIdx: 0 })

    const done = columnFor('Done')
    expect(within(done).getByText('Company Profile')).toBeInTheDocument()
    expect(within(done).getByText('Active')).toBeInTheDocument()

    const pending = columnFor('To Do')
    expect(within(pending).queryByText('Company Profile')).not.toBeInTheDocument()
    expect(within(pending).getByText('Fiscal Year')).toBeInTheDocument()
  })

  it('never duplicates a step when no step is active', () => {
    renderBoard({ stepIdx: -1 })

    expect(screen.getAllByText('Company Profile')).toHaveLength(1)
    expect(screen.getAllByText('Fiscal Year')).toHaveLength(1)
    expect(screen.queryByText('Active')).not.toBeInTheDocument()
  })
})
