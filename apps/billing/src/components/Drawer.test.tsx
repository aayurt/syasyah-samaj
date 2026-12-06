import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import Drawer from './Drawer'

describe('Drawer', () => {
  it('renders nothing while closed', () => {
    const { container } = render(
      <Drawer isOpen={false} onClose={vi.fn()} title="Hidden">
        body
      </Drawer>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders an accessible dialog with its title and closes via the close button', () => {
    const onClose = vi.fn()
    render(
      <Drawer isOpen onClose={onClose} title="New Party" subtitle="Create a new party.">
        body
      </Drawer>,
    )
    const dialog = screen.getByRole('dialog', { name: 'New Party' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByText('Create a new party.')).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('uses a wider panel for forms that opt into width="wide"', () => {
    render(
      <Drawer isOpen onClose={vi.fn()} title="Wide" width="wide">
        body
      </Drawer>,
    )
    const panel = screen.getByRole('dialog')
    expect(panel.className).toContain('sm:w-[30rem]')
    expect(panel.className).toContain('flex-col')
  })
})
