import {
  DEFAULT_NAVIGATION_ITEM_SECTION,
  DEFAULT_NAVIGATION_SECTIONS,
  NAVIGATION_LAYOUT_VERSION,
  NAVIGATION_PIN_LIMIT,
  defaultItemsFor,
  defaultNavigationLayout,
  isDefaultNavigationLayout,
  navigationSectionOf,
  normaliseNavigationLayout,
  resolveNavigationLayout,
  validateNavigationLayout,
  type NavigationLayout,
} from './navigation'

const ALL_ITEM_IDS = Object.keys(DEFAULT_NAVIGATION_ITEM_SECTION)

/** A layout with a saved order and visibility, as the customizer would save it. */
function customLayout(): NavigationLayout {
  return {
    version: NAVIGATION_LAYOUT_VERSION,
    sections: [
      { id: 'bookkeeping', items: ['posting', 'vouchers', 'daybook', 'transfers'] },
      { id: 'overview', hidden: true, items: ['dashboard', 'activity'] },
      { id: 'operations', items: ['parties', 'members', 'billing', 'expenses', 'inventory', 'bank-management', 'fixed-assets'] },
      { id: 'masters', items: ['coa', 'coa-legacy', 'account-mappings', 'opening-balances', 'membership-types'] },
      { id: 'reports', items: ['trial-balance', 'pnl', 'balance-sheet', 'fixed-asset-summary', 'depreciation-schedule', 'membership-fee-collection', 'donation-summary', 'reports-hub'] },
      { id: 'consolidation', items: ['consolidated-trial-balance', 'consolidated-balance-sheet', 'consolidated-profit-loss'] },
      { id: 'administration', items: ['approvals', 'audit', 'data-management', 'company-books', 'ai-import'] },
    ],
    pinned: ['posting', 'trial-balance'],
    density: 'compact',
  }
}

describe('navigation defaults', () => {
  it('places every item in exactly one section', () => {
    const seen = new Set<string>()
    const duplicates: string[] = []
    for (const section of DEFAULT_NAVIGATION_SECTIONS) {
      for (const item of section.items) {
        if (seen.has(item)) duplicates.push(item)
        seen.add(item)
      }
    }
    expect(duplicates).toEqual([])
    expect(seen.size).toBe(ALL_ITEM_IDS.length)
  })

  it('maps items back to their section', () => {
    expect(navigationSectionOf('dashboard')).toBe('overview')
    expect(navigationSectionOf('vouchers')).toBe('bookkeeping')
    expect(navigationSectionOf('pnl')).toBe('reports')
    expect(navigationSectionOf('consolidated-profit-loss')).toBe('consolidation')
    expect(navigationSectionOf('nope')).toBeNull()
  })

  it('keeps the default layout complete and comfortable', () => {
    const layout = defaultNavigationLayout()
    expect(layout.sections).toHaveLength(DEFAULT_NAVIGATION_SECTIONS.length)
    expect(layout.pinned).toEqual([])
    expect(layout.density).toBe('comfortable')
    expect(validateNavigationLayout(layout).ok).toBe(true)
  })
})

describe('normaliseNavigationLayout', () => {
  it('returns the default for missing or junk input', () => {
    expect(normaliseNavigationLayout(undefined)).toEqual(defaultNavigationLayout())
    expect(normaliseNavigationLayout(null)).toEqual(defaultNavigationLayout())
    expect(normaliseNavigationLayout('nope')).toEqual(defaultNavigationLayout())
    expect(normaliseNavigationLayout([1, 2, 3])).toEqual(defaultNavigationLayout())
  })

  it('drops unknown sections and items', () => {
    const layout = normaliseNavigationLayout({
      version: 1,
      sections: [
        { id: 'overview', items: ['dashboard', 'deleted-page'] },
        { id: 'removed-section', items: ['dashboard'] },
      ],
      pinned: ['also-gone', 'dashboard'],
      density: 'compact',
    })
    expect(layout.sections.some((s) => s.id === ('removed-section' as never))).toBe(false)
    expect(layout.sections.find((s) => s.id === 'overview')?.items).toEqual([
      'dashboard',
      'activity',
    ])
    expect(layout.pinned).toEqual(['dashboard'])
    expect(layout.density).toBe('compact')
  })

  it('collapses duplicate items and sections, first occurrence wins', () => {
    const layout = normaliseNavigationLayout({
      sections: [
        { id: 'overview', items: ['activity', 'dashboard', 'activity'] },
        { id: 'overview', items: ['dashboard'] },
        { id: 'bookkeeping', items: ['posting', 'posting', 'vouchers'] },
      ],
    })
    expect(layout.sections.filter((s) => s.id === 'overview')).toHaveLength(1)
    expect(layout.sections.find((s) => s.id === 'overview')?.items).toEqual([
      'activity',
      'dashboard',
    ])
    expect(layout.sections.find((s) => s.id === 'bookkeeping')?.items).toEqual([
      'posting',
      'vouchers',
      'daybook',
      'transfers',
    ])
  })

  it('repairs an item saved into the wrong section', () => {
    const layout = normaliseNavigationLayout({
      sections: [{ id: 'overview', items: ['dashboard', 'vouchers', 'activity'] }],
    })
    expect(layout.sections.find((s) => s.id === 'overview')?.items).toEqual(['dashboard', 'activity'])
    expect(layout.sections.find((s) => s.id === 'bookkeeping')?.items).toEqual([
      'vouchers',
      'posting',
      'daybook',
      'transfers',
    ])
  })

  it('preserves a hidden section and its items', () => {
    const layout = normaliseNavigationLayout({
      sections: [{ id: 'administration', hidden: true, items: ['ai-import', 'audit'] }],
    })
    const admin = layout.sections.find((s) => s.id === 'administration')
    expect(admin?.hidden).toBe(true)
    expect(admin?.items).toEqual([
      'ai-import',
      'audit',
      'approvals',
      'users',
      'data-management',
      'company-books',
    ])
  })

  it('appends sections a saved layout predates, in default order', () => {
    const saved = customLayout()
    saved.sections = saved.sections.filter((s) => s.id !== 'consolidation')
    const layout = normaliseNavigationLayout(saved)
    expect(layout.sections.map((s) => s.id)).toContain('consolidation')
    expect(layout.sections.map((s) => s.id)).toEqual([
      'bookkeeping',
      'overview',
      'operations',
      'masters',
      'reports',
      'administration',
      'consolidation',
    ])
    expect(layout.sections.find((s) => s.id === 'consolidation')?.items).toEqual(
      defaultItemsFor('consolidation'),
    )
  })

  it('caps and de-duplicates pins', () => {
    const layout = normaliseNavigationLayout({
      pinned: [
        'dashboard',
        'dashboard',
        'vouchers',
        'posting',
        'daybook',
        'activity',
        'parties',
        'members',
      ],
    })
    expect(layout.pinned).toHaveLength(NAVIGATION_PIN_LIMIT)
    expect(new Set(layout.pinned).size).toBe(NAVIGATION_PIN_LIMIT)
    expect(layout.pinned[0]).toBe('dashboard')
  })

  it('falls back for an unknown density', () => {
    expect(normaliseNavigationLayout({ density: 'huge' }).density).toBe('comfortable')
    expect(normaliseNavigationLayout({ density: 'compact' }).density).toBe('compact')
  })

  it('merges against a fallback layout instead of the defaults', () => {
    const fallback = customLayout()
    const layout = normaliseNavigationLayout({ density: 'comfortable' }, fallback)
    expect(layout.density).toBe('comfortable')
    expect(layout.sections.find((s) => s.id === 'overview')?.hidden).toBe(true)
    expect(layout.pinned).toEqual(fallback.pinned)
  })

  it('is idempotent', () => {
    const once = normaliseNavigationLayout(customLayout())
    expect(normaliseNavigationLayout(once)).toEqual(once)
  })
})

describe('validateNavigationLayout', () => {
  it('accepts a clean layout', () => {
    expect(validateNavigationLayout(customLayout()).ok).toBe(true)
  })

  it('reports duplicates, unknown ids and wrong-section items', () => {
    const layout = customLayout()
    layout.sections.push({ id: 'overview', items: ['dashboard', 'deleted-page' as never] })
    const { ok, errors } = validateNavigationLayout(layout)
    expect(ok).toBe(false)
    expect(errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(['DUPLICATE_SECTION', 'UNKNOWN_ITEM', 'DUPLICATE_ITEM']),
    )
  })

  it('reports a missing section and an over-long pin list', () => {
    const layout = customLayout()
    layout.sections = layout.sections.filter((s) => s.id !== 'reports')
    layout.pinned = [
      'dashboard',
      'vouchers',
      'posting',
      'daybook',
      'activity',
      'parties',
      'members',
    ]
    const { errors } = validateNavigationLayout(layout)
    expect(errors.some((e) => e.code === 'UNKNOWN_SECTION')).toBe(true)
    expect(errors.some((e) => e.code === 'PIN_LIMIT')).toBe(true)
  })
})

describe('resolveNavigationLayout', () => {
  it('filters items the caller is not entitled to', () => {
    const { sections, pinned } = resolveNavigationLayout(customLayout(), [
      'dashboard',
      'vouchers',
      'posting',
      'trial-balance',
    ])
    // `overview` is hidden in this layout, so even its entitled item is absent.
    expect(sections.map((s) => s.id)).toEqual(['bookkeeping', 'reports'])
    expect(sections.find((s) => s.id === 'bookkeeping')?.items).toEqual(['posting', 'vouchers'])
    expect(sections.find((s) => s.id === 'reports')?.items).toEqual(['trial-balance'])
    expect(pinned).toEqual(['posting', 'trial-balance'])
  })

  it('drops hidden sections but keeps their pinned items', () => {
    const { sections, pinned } = resolveNavigationLayout(customLayout(), ALL_ITEM_IDS)
    expect(sections.some((s) => s.id === 'overview')).toBe(false)
    expect(pinned).toEqual(['posting', 'trial-balance'])
  })

  it('never reveals an item outside the entitlement set', () => {
    const only = ['pnl']
    const { sections, pinned } = resolveNavigationLayout(
      { ...customLayout(), pinned: ['pnl', 'dashboard'] },
      only,
    )
    expect(sections).toEqual([{ id: 'reports', items: ['pnl'] }])
    expect(pinned).toEqual(['pnl'])
  })

  it('falls back to the default layout when none is saved', () => {
    const resolved = resolveNavigationLayout(undefined, ALL_ITEM_IDS)
    expect(resolved.sections.map((s) => s.id)).toEqual(
      DEFAULT_NAVIGATION_SECTIONS.map((s) => s.id),
    )
    expect(resolved.density).toBe('comfortable')
  })
})

describe('isDefaultNavigationLayout', () => {
  it('recognises the default and rejects a customised layout', () => {
    expect(isDefaultNavigationLayout(defaultNavigationLayout())).toBe(true)
    expect(isDefaultNavigationLayout(customLayout())).toBe(false)
  })

  it('ignores a version field written by a newer release', () => {
    expect(isDefaultNavigationLayout({ ...defaultNavigationLayout(), version: 99 })).toBe(true)
  })
})

describe('per-item visibility', () => {
  it('keeps a hidden item in the order so un-hiding restores its position', () => {
    const layout = normaliseNavigationLayout({
      sections: [{ id: 'bookkeeping', items: ['vouchers', 'posting', 'daybook', 'transfers'], hiddenItems: ['posting'] }],
    })
    const bookkeeping = layout.sections.find((s) => s.id === 'bookkeeping')
    expect(bookkeeping?.items).toEqual(['vouchers', 'posting', 'daybook', 'transfers'])
    expect(bookkeeping?.hiddenItems).toEqual(['posting'])

    const resolved = resolveNavigationLayout(layout, ALL_ITEM_IDS)
    expect(resolved.sections.find((s) => s.id === 'bookkeeping')?.items).toEqual([
      'vouchers',
      'daybook',
      'transfers',
    ])
  })

  it('drops a hidden id the section does not render, or does not know', () => {
    const layout = normaliseNavigationLayout({
      sections: [
        {
          id: 'overview',
          items: ['dashboard', 'activity'],
          hiddenItems: ['pnl', 'not-a-page', 'activity'],
        },
      ],
    })
    expect(layout.sections.find((s) => s.id === 'overview')?.hiddenItems).toEqual(['activity'])
  })

  it('survives a save/read round-trip', () => {
    const saved = normaliseNavigationLayout({
      sections: [{ id: 'reports', hiddenItems: ['donation-summary'] }],
      pinned: ['trial-balance'],
      density: 'compact',
    })
    expect(normaliseNavigationLayout(saved)).toEqual(saved)
  })

  it('inherits the fallback hidden items when a section is omitted', () => {
    const fallback = normaliseNavigationLayout({
      sections: [{ id: 'operations', hiddenItems: ['inventory'] }],
    })
    const merged = normaliseNavigationLayout({ density: 'compact' }, fallback)
    expect(merged.sections.find((s) => s.id === 'operations')?.hiddenItems).toEqual(['inventory'])
  })

  it('reports a hidden item that is not in its section', () => {
    const layout = defaultNavigationLayout()
    const overview = layout.sections.find((s) => s.id === 'overview')
    if (overview) overview.hiddenItems = ['pnl']
    const { ok, errors } = validateNavigationLayout(layout)
    expect(ok).toBe(false)
    expect(errors.some((e) => e.code === 'ITEM_OUTSIDE_SECTION')).toBe(true)
  })

  it('does not treat a layout with hidden items as the default', () => {
    const layout = defaultNavigationLayout()
    const overview = layout.sections.find((s) => s.id === 'overview')
    if (overview) overview.hiddenItems = ['activity']
    expect(isDefaultNavigationLayout(layout)).toBe(false)
  })
})

describe('hidden items and quick access', () => {
  it('does not render a switched-off page in quick access but keeps the pin saved', () => {
    const layout = normaliseNavigationLayout({
      sections: [{ id: 'reports', hiddenItems: ['pnl'] }],
      pinned: ['pnl', 'trial-balance'],
    })
    const resolved = resolveNavigationLayout(layout, ALL_ITEM_IDS)
    expect(resolved.pinned).toEqual(['trial-balance'])
    // The saved pin survives, so turning the page back on restores the shortcut.
    expect(layout.pinned).toEqual(['pnl', 'trial-balance'])
  })
})

describe('show/hide round-trips through a save', () => {
  it('un-hides a section when the payload omits the flag', () => {
    const hidden = normaliseNavigationLayout({
      sections: [{ id: 'consolidation', hidden: true }],
    })
    expect(hidden.sections.find((s) => s.id === 'consolidation')?.hidden).toBe(true)

    // The customizer sends the full layout with the flag dropped to show it again.
    const shown = normaliseNavigationLayout({
      sections: [{ id: 'consolidation' }],
    })
    expect(shown.sections.find((s) => s.id === 'consolidation')?.hidden).toBeUndefined()
    expect(normaliseNavigationLayout(hidden)).toEqual(hidden)
  })

  it('shows a page again when the payload omits hiddenItems', () => {
    const switchedOff = normaliseNavigationLayout({
      sections: [{ id: 'reports', hiddenItems: ['pnl'] }],
    })
    expect(switchedOff.sections.find((s) => s.id === 'reports')?.hiddenItems).toEqual(['pnl'])

    const restored = normaliseNavigationLayout({ sections: [{ id: 'reports' }] })
    expect(restored.sections.find((s) => s.id === 'reports')?.hiddenItems).toBeUndefined()
  })

  it('keeps a section the payload omits entirely in its saved state', () => {
    const saved = normaliseNavigationLayout({
      sections: [
        { id: 'reports', hidden: true, hiddenItems: ['pnl'] },
        { id: 'overview', items: ['activity', 'dashboard'] },
      ],
    })
    const savedState = normaliseNavigationLayout(saved)
    expect(savedState.sections.find((s) => s.id === 'reports')?.hidden).toBe(true)
    expect(savedState.sections.find((s) => s.id === 'reports')?.hiddenItems).toEqual(['pnl'])
  })
})
