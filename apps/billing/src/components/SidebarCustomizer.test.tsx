import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  NAVIGATION_ITEM_IDS,
  defaultNavigationLayout,
  resolveNavigationLayout,
  type NavigationLayout,
} from '@shared/navigation'
import { LangProvider } from '../lib/i18n'
import SidebarCustomizer from './SidebarCustomizer'

/**
 * The panel is driven by the company configuration context only, so the whole
 * context is mocked with the same shape `useCompanyConfiguration()` returns.
 * `mocks.state` is mutated in place (never replaced) because the factory below
 * is hoisted above the test bodies.
 */
const mocks = vi.hoisted(() => {
  const state = {
    loading: false,
    failed: false,
    saving: false,
    error: null as string | null,
    tenantId: 'SYAS-08',
    source: 'company',
    organisationType: 'general',
    configuration: { navigation: undefined as unknown },
    capabilities: {},
    modules: {},
    transactions: {},
    permissions: {},
    canConfigure: true,
    organisationTypes: [],
    rolePresets: null,
    roleLabels: {},
    isModuleEnabled: () => true,
    isTransactionEnabled: () => true,
    can: () => true,
    refresh: async () => {},
    saveConfiguration: vi.fn(async () => ({})),
  }
  return { state }
})

vi.mock('../lib/companyConfiguration', () => ({
  useCompanyConfiguration: () => mocks.state,
  useOptionalCompanyConfiguration: () => mocks.state,
  COMPANY_CONFIG_CHANGED_EVENT: 'billing-company-configuration-changed',
}))

/**
 * A saved layout that differs from the default: one hidden section, one
 * switched-off page, one pin.
 */
function customLayout(): NavigationLayout {
  const layout = defaultNavigationLayout()
  layout.sections = layout.sections.map((section) => {
    if (section.id === 'administration') return { ...section, hidden: true }
    if (section.id === 'overview') return { ...section, hiddenItems: ['activity'] }
    return section
  })
  layout.pinned = ['dashboard']
  layout.density = 'compact'
  return layout
}

function renderPanel(props: { onPreview?: (layout: NavigationLayout) => void } = {}) {
  const onPreview = props.onPreview ?? vi.fn()
  const view = render(
    <LangProvider>
      <SidebarCustomizer variant="inline" onPreview={onPreview} />
    </LangProvider>,
  )
  return { ...view, onPreview }
}

/** The most recent layout the panel sent to the host for live preview. */
function lastPreview(onPreview: ReturnType<typeof vi.fn>): NavigationLayout {
  const calls = onPreview.mock.calls
  return calls[calls.length - 1][0] as NavigationLayout
}

function sectionItems(layout: NavigationLayout, sectionId: string): string[] {
  return layout.sections.find((section) => section.id === sectionId)?.items ?? []
}

function sectionHiddenItems(layout: NavigationLayout, sectionId: string): string[] {
  return layout.sections.find((section) => section.id === sectionId)?.hiddenItems ?? []
}

/** Quick-access shortcuts as the sidebar renders them. */
function renderedPinned(layout: NavigationLayout): string[] {
  return resolveNavigationLayout(layout, NAVIGATION_ITEM_IDS).pinned
}

/** What the sidebar actually renders, i.e. after `resolveNavigationLayout`. */
function renderedItems(layout: NavigationLayout, sectionId: string): string[] {
  return (
    resolveNavigationLayout(layout, NAVIGATION_ITEM_IDS).sections.find(
      (section) => section.id === sectionId,
    )?.items ?? []
  )
}

beforeEach(() => {
  mocks.state.saveConfiguration = vi.fn(async () => ({}))
  mocks.state.saving = false
  mocks.state.canConfigure = true
  mocks.state.configuration = { navigation: defaultNavigationLayout() }
})

describe('SidebarCustomizer', () => {
  it('renders every section from the shared catalogue in draft order', () => {
    renderPanel()

    for (const id of [
      'overview',
      'bookkeeping',
      'operations',
      'masters',
      'reports',
      'consolidation',
      'administration',
    ]) {
      expect(screen.getByTestId(`nav-section-${id}`)).toBeInTheDocument()
    }

    // Items come from the catalogue too, not from a local list.
    expect(screen.getByTestId('nav-item-dashboard')).toBeInTheDocument()
    expect(screen.getByTestId('nav-item-consolidated-trial-balance')).toBeInTheDocument()
    // A permitted user gets the controls, never the read-only notice.
    expect(screen.queryByText(/Only a company admin can change the sidebar layout/i)).not.toBeInTheDocument()

    // The first section's rows follow the persisted order.
    const overview = screen.getByTestId('nav-section-overview')
    const labels = Array.from(overview.querySelectorAll('li[data-testid^="nav-item-"]')).map((el) =>
      el.getAttribute('data-testid'),
    )
    expect(labels).toEqual(['nav-item-dashboard', 'nav-item-activity'])
  })

  it('reorders items inside a section with the arrow buttons', async () => {
    const { onPreview } = renderPanel()
    expect(sectionItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard', 'activity'])

    fireEvent.click(screen.getByTestId('move-item-down-dashboard'))

    await waitFor(() => {
      expect(sectionItems(lastPreview(onPreview), 'overview')).toEqual(['activity', 'dashboard'])
    })
    // Items may not leak into another section while reordering.
    expect(sectionItems(lastPreview(onPreview), 'bookkeeping')).toEqual([
      'vouchers',
      'posting',
      'daybook',
      'transfers',
    ])
  })

  it('reorders sections with the arrow buttons', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('move-section-down-overview'))

    await waitFor(() => {
      expect(lastPreview(onPreview).sections[0].id).toBe('bookkeeping')
    })
    expect(lastPreview(onPreview).sections[1].id).toBe('overview')
  })

  it('switches a page off by listing it in hiddenItems, not by dropping it', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('toggle-item-dashboard'))

    await waitFor(() => {
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard'])
    })
    // The order is untouched — that is what survives Save → normalise → read.
    expect(sectionItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard', 'activity'])
    // …and the sidebar renders the page away.
    expect(renderedItems(lastPreview(onPreview), 'overview')).toEqual(['activity'])

    // The row stays reachable in the panel, struck through, next to the strip.
    const row = screen.getByTestId('nav-item-dashboard')
    expect(row).toHaveAttribute('data-switched-off', 'true')
    expect(screen.getByTestId('toggle-item-dashboard')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('show-item-dashboard')).toBeInTheDocument()
  })

  it('restores a switched-off page into its own slot', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('toggle-item-dashboard'))
    await waitFor(() => {
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard'])
    })

    fireEvent.click(screen.getByTestId('show-item-dashboard'))

    await waitFor(() => {
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual([])
    })
    expect(sectionItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard', 'activity'])
    expect(renderedItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard', 'activity'])
    expect(screen.getByTestId('toggle-item-dashboard')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByTestId('show-item-dashboard')).not.toBeInTheDocument()
  })

  it('keeps a pin through a switch-off and restores the shortcut', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('pin-dashboard'))
    await waitFor(() => {
      expect(renderedPinned(lastPreview(onPreview))).toEqual(['dashboard'])
    })

    fireEvent.click(screen.getByTestId('toggle-item-dashboard'))
    await waitFor(() => {
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard'])
    })

    // The pin stays saved but is suppressed from quick access, so switching the
    // page back on restores the shortcut without re-pinning.
    expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
    expect(renderedPinned(lastPreview(onPreview))).toEqual([])
    // The strip keeps the chip, visibly dormant, so the state is not a mystery.
    expect(screen.getByTestId('pinned-chip-dashboard')).toHaveAttribute('data-switched-off', 'true')

    fireEvent.click(screen.getByTestId('show-item-dashboard'))

    await waitFor(() => {
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual([])
    })
    expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
    expect(renderedPinned(lastPreview(onPreview))).toEqual(['dashboard'])
    expect(screen.getByTestId('pinned-chip-dashboard')).not.toHaveAttribute('data-switched-off')
  })

  it('hides a whole section without losing its items', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('toggle-section-reports'))

    await waitFor(() => {
      const reports = lastPreview(onPreview).sections.find((section) => section.id === 'reports')
      expect(reports?.hidden).toBe(true)
      expect(reports?.items.length).toBe(10)
    })
  })

  it('caps pins at the shared limit and disables the remaining stars', async () => {
    const { onPreview } = renderPanel()

    const ids = ['dashboard', 'activity', 'vouchers', 'posting', 'daybook', 'transfers']
    for (const id of ids) {
      fireEvent.click(screen.getByTestId(`pin-${id}`))
    }

    await waitFor(() => {
      expect(lastPreview(onPreview).pinned).toEqual(ids)
    })
    expect(screen.getByTestId('pin-limit-hint')).toBeInTheDocument()
    expect(screen.getByTestId('pin-pnl')).toBeDisabled()

    // Clicking a disabled star cannot exceed the cap.
    fireEvent.click(screen.getByTestId('pin-pnl'))
    expect(lastPreview(onPreview).pinned).toHaveLength(6)

    // Un-pinning frees a slot again.
    fireEvent.click(screen.getByTestId('pin-dashboard'))
    await waitFor(() => {
      expect(lastPreview(onPreview).pinned).toEqual(ids.slice(1))
    })
    expect(screen.getByTestId('pin-pnl')).not.toBeDisabled()
  })

  it('resets the draft to the default layout, switched-off pages included', async () => {
    mocks.state.configuration = { navigation: customLayout() }
    const { onPreview } = renderPanel()

    // Starts from the saved (non-default) layout.
    await waitFor(() => {
      expect(lastPreview(onPreview).density).toBe('compact')
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual(['activity'])
    })

    fireEvent.click(screen.getByTestId('nav-reset'))

    await waitFor(() => {
      expect(lastPreview(onPreview)).toEqual(defaultNavigationLayout())
    })
    expect(lastPreview(onPreview).sections.every((section) => !section.hiddenItems)).toBe(true)
    expect(renderedItems(lastPreview(onPreview), 'overview')).toEqual(['dashboard', 'activity'])
  })

  it('discards unsaved edits back to the saved layout and previews it', async () => {
    mocks.state.configuration = { navigation: customLayout() }
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('move-section-down-overview'))
    await waitFor(() => {
      expect(lastPreview(onPreview).sections[0].id).toBe('bookkeeping')
    })

    fireEvent.click(screen.getByTestId('nav-discard'))

    await waitFor(() => {
      expect(lastPreview(onPreview).sections[0].id).toBe('overview')
    })
  })

  it('saves the draft through company configuration', async () => {
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('toggle-section-administration'))
    fireEvent.click(screen.getByTestId('toggle-item-activity'))
    fireEvent.click(screen.getByTestId('pin-dashboard'))
    await waitFor(() => {
      expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
      expect(sectionHiddenItems(lastPreview(onPreview), 'overview')).toEqual(['activity'])
    })

    fireEvent.click(screen.getByTestId('nav-save'))

    await waitFor(() => {
      expect(mocks.state.saveConfiguration).toHaveBeenCalledTimes(1)
    })
    const payload = mocks.state.saveConfiguration.mock.calls[0][0] as { navigation: NavigationLayout }
    expect(payload.navigation.pinned).toEqual(['dashboard'])
    expect(payload.navigation.sections.find((s) => s.id === 'administration')?.hidden).toBe(true)
    // The switched-off page travels as a hiddenItems entry with its order kept,
    // which is exactly what the server normaliser persists.
    const overview = payload.navigation.sections.find((s) => s.id === 'overview')
    expect(overview?.hiddenItems).toEqual(['activity'])
    expect(overview?.items).toEqual(['dashboard', 'activity'])
  })

  it('keeps the panel open with an inline error when saving fails', async () => {
    mocks.state.saveConfiguration = vi.fn(async () => {
      throw new Error('Request failed')
    })
    const { onPreview } = renderPanel()

    fireEvent.click(screen.getByTestId('pin-dashboard'))
    await waitFor(() => {
      expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
    })

    fireEvent.click(screen.getByTestId('nav-save'))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Request failed')
    })
    // The draft survives the failure so the admin can retry.
    expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
    expect(screen.getByTestId('sidebar-sections')).toBeInTheDocument()
  })

  it('renders an explanation instead of controls without permission', () => {
    mocks.state.canConfigure = false
    renderPanel()

    expect(screen.getByText(/Only a company admin can change the sidebar layout/i)).toBeInTheDocument()
    expect(screen.queryByTestId('nav-save')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sidebar-sections')).not.toBeInTheDocument()
  })

  describe('drawer variant', () => {
    function renderDrawer(onPreview = vi.fn()) {
      const onClose = vi.fn()
      render(
        <LangProvider>
          <SidebarCustomizer variant="drawer" open onClose={onClose} onPreview={onPreview} />
        </LangProvider>,
      )
      return { onPreview, onClose }
    }

    it('renders the panel inside a dialog', () => {
      renderDrawer()

      const dialog = screen.getByRole('dialog')
      expect(dialog).toBeInTheDocument()
      expect(within(dialog).getByText('Sidebar & navigation')).toBeInTheDocument()
      expect(within(dialog).getByTestId('nav-item-dashboard')).toBeInTheDocument()
    })

    it('restores the saved layout when closed without saving', async () => {
      const { onPreview, onClose } = renderDrawer()

      fireEvent.click(screen.getByTestId('pin-dashboard'))
      await waitFor(() => {
        expect(lastPreview(onPreview).pinned).toEqual(['dashboard'])
      })

      fireEvent.click(screen.getByRole('button', { name: 'Close' }))

      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1)
      })
      // The host's preview is handed back the layout the company actually has.
      expect(onPreview.mock.calls[onPreview.mock.calls.length - 1][0]).toEqual(defaultNavigationLayout())
    })

    it('is hidden while closed', () => {
      render(
        <LangProvider>
          <SidebarCustomizer variant="drawer" open={false} onClose={vi.fn()} />
        </LangProvider>,
      )
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})
