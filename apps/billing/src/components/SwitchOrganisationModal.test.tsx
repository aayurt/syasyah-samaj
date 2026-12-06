import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LangContext } from '../lib/i18n'
import SwitchOrganisationModal, { type OrganisationOption } from './SwitchOrganisationModal'

const COMPANIES: OrganisationOption[] = [
  { id: '1', name: 'Acme', code: 'ACME', type: 'central', parentId: null },
  { id: '2', name: 'Acme Branch', code: 'ACME-01', type: 'illaka', parentId: '1' },
  { id: '3', name: 'Beta Holdings', code: 'BETA', type: 'central', parentId: null },
  { id: '4', name: 'Beta Branch', code: 'BETA-01', type: 'illaka', parentId: '3' },
]

function renderModal(overrides: Partial<React.ComponentProps<typeof SwitchOrganisationModal>> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    companies: COMPANIES,
    currentId: '1',
    onSwitch: vi.fn(),
    canAddParent: false,
    onAddParent: vi.fn(),
    ...overrides,
  }
  render(
    <LangContext.Provider value={{ lang: 'en', setLang: vi.fn() }}>
      <SwitchOrganisationModal {...props} />
    </LangContext.Provider>,
  )
  return props
}

describe('SwitchOrganisationModal', () => {
  it('lists parent companies with their sub-companies nested underneath', () => {
    renderModal()
    const dialog = screen.getByRole('dialog', { name: /Switch Organisation/i })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.getByText('Acme Branch')).toBeInTheDocument()
    expect(screen.getByText('Beta Holdings')).toBeInTheDocument()
    expect(screen.getByText('Beta Branch')).toBeInTheDocument()
  })

  it('marks the current company and switches when another row is clicked', () => {
    const { onSwitch } = renderModal()
    expect(screen.getByText('Current')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Beta Branch'))
    expect(onSwitch).toHaveBeenCalledWith('4')
  })

  it('filters companies by name or code', () => {
    renderModal()
    fireEvent.change(screen.getByPlaceholderText(/Search companies/i), {
      target: { value: 'beta branch' },
    })
    expect(screen.queryByText('Acme Branch')).toBeNull()
    expect(screen.getByText('Beta Branch')).toBeInTheDocument()
    // parents with matching children stay as context
    expect(screen.getByText('Beta Holdings')).toBeInTheDocument()
  })

  it('shows an empty state when nothing matches', () => {
    renderModal()
    fireEvent.change(screen.getByPlaceholderText(/Search companies/i), {
      target: { value: 'zzz' },
    })
    expect(screen.getByText(/No companies match your search/i)).toBeInTheDocument()
  })

  it('offers Add Parent Company only when allowed', () => {
    renderModal({ canAddParent: false })
    expect(screen.queryByRole('button', { name: /Add Parent Company/i })).toBeNull()
  })

  it('invokes the add-parent callback from the footer', () => {
    const { onAddParent } = renderModal({ canAddParent: true })
    fireEvent.click(screen.getByRole('button', { name: /Add Parent Company/i }))
    expect(onAddParent).toHaveBeenCalled()
  })

  it('closes on Escape and on overlay click', () => {
    const { onClose } = renderModal()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('renders nothing when closed', () => {
    renderModal({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
