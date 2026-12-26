/**
 * Shared navigation layout registry.
 *
 * ONE source of truth for the sidebar's sections and items: their stable
 * ids, the default order, and how a saved company layout is normalised,
 * validated and resolved back into what the sidebar may render.
 *
 * Like `capabilities.ts` and `permissions.ts` this module is pure TypeScript
 * with no Payload, React or server imports, so the CMS config, the company
 * configuration endpoint, the billing SPA and unit tests all agree on the
 * same contract.
 *
 * The ids below are persisted data (`tenants.configuration.navigation`).
 * Renaming one orphans saved layouts; add a new id and drop the old one in
 * `normaliseNavigationLayout` instead of reusing a name for a different page.
 */

/* ── Ids ────────────────────────────────────────────────────────── */

export const NAVIGATION_SECTION_IDS = [
  'overview',
  'bookkeeping',
  'operations',
  'masters',
  'reports',
  'consolidation',
  'administration',
] as const

export type NavigationSectionId = (typeof NAVIGATION_SECTION_IDS)[number]

export const NAVIGATION_ITEM_IDS = [
  'dashboard',
  'activity',
  'vouchers',
  'posting',
  'daybook',
  'transfers',
  'parties',
  'members',
  'billing',
  'expenses',
  'inventory',
  'bank-management',
  'fixed-assets',
  'coa',
  'coa-legacy',
  'account-mappings',
  'opening-balances',
  'membership-types',
  'donations',
  'donors',
  'membership-dashboard',
  'member-register',
  'funds',
  'fee-configuration',
  'donation-reports',
  'membership-reports',
  'trial-balance',
  'pnl',
  'balance-sheet',
  'annual-financial-statement',
  'fixed-asset-summary',
  'depreciation-schedule',
  'membership-fee-collection',
  'donation-summary',
  'reports-hub',
  'consolidated-trial-balance',
  'consolidated-balance-sheet',
  'consolidated-profit-loss',
  'approvals',
  'users',
  'audit',
  'data-management',
  'company-books',
  'ai-import',
] as const

export type NavigationItemId = (typeof NAVIGATION_ITEM_IDS)[number]

/** Quick-access pins rendered above the sections. */
export const NAVIGATION_PIN_LIMIT = 6

export const NAVIGATION_LAYOUT_VERSION = 1

/* ── Default layout ─────────────────────────────────────────────── */

export const NAVIGATION_DENSITIES = ['comfortable', 'compact'] as const
export type NavigationDensity = (typeof NAVIGATION_DENSITIES)[number]

/**
 * The default information architecture.
 *
 * Rationale (why this differs from the original flat list):
 *   - `overview` absorbs the old one-item "Logs" section so no section
 *     exists for a single link.
 *   - `masters` groups the setup screens that create or map ledger data.
 *   - `reports` keeps the eight report screens a branch actually opens;
 *     consolidated statements live in `consolidation`, which is only
 *     entitled for a central/HQ company and would otherwise bury them.
 *   - `administration` is the audit / data / AI tooling that a branch
 *     accountant never needs.
 */
export const DEFAULT_NAVIGATION_SECTIONS: ReadonlyArray<{
  id: NavigationSectionId
  items: readonly NavigationItemId[]
}> = [
  { id: 'overview', items: ['dashboard', 'activity'] },
  { id: 'bookkeeping', items: ['vouchers', 'posting', 'daybook', 'transfers'] },
  {
    id: 'operations',
    items: [
      'parties',
      'members',
      'donations',
      'donors',
      'membership-dashboard',
      'member-register',
      'billing',
      'expenses',
      'inventory',
      'bank-management',
      'fixed-assets',
    ],
  },
  {
    id: 'masters',
    items: [
      'coa',
      'coa-legacy',
      'account-mappings',
      'opening-balances',
      'membership-types',
      'funds',
      'fee-configuration',
    ],
  },
  {
    id: 'reports',
    items: [
      'trial-balance',
      'pnl',
      'balance-sheet',
      'annual-financial-statement',
      'fixed-asset-summary',
      'depreciation-schedule',
      'membership-fee-collection',
      'donation-summary',
      'donation-reports',
      'membership-reports',
      'reports-hub',
    ],
  },
  {
    id: 'consolidation',
    items: [
      'consolidated-trial-balance',
      'consolidated-balance-sheet',
      'consolidated-profit-loss',
    ],
  },
  {
    id: 'administration',
    items: ['approvals', 'users', 'audit', 'data-management', 'company-books', 'ai-import'],
  },
]

/** Item → the section it belongs to, derived from the defaults above. */
export const DEFAULT_NAVIGATION_ITEM_SECTION: Record<NavigationItemId, NavigationSectionId> =
  (() => {
    const out = {} as Record<NavigationItemId, NavigationSectionId>
    for (const section of DEFAULT_NAVIGATION_SECTIONS) {
      for (const item of section.items) out[item] = section.id
    }
    return out
  })()

/* ── Layout shape (persisted) ───────────────────────────────────── */

export interface NavigationSectionLayout {
  id: NavigationSectionId
  /** Hidden as a whole; its items are retained so un-hiding restores order. */
  hidden?: boolean
  /** Render order, including hidden items, so un-hiding restores position. */
  items: NavigationItemId[]
  /**
   * Items switched off individually. Always a subset of `items` — hiding an
   * item never removes it from the order, which is what makes the setting
   * survive a save/read round-trip.
   */
  hiddenItems?: NavigationItemId[]
}

export interface NavigationLayout {
  version: number
  sections: NavigationSectionLayout[]
  /** Item ids pinned to the quick-access strip, in display order (max 6). */
  pinned: NavigationItemId[]
  density: NavigationDensity
}

/* ── Guards ─────────────────────────────────────────────────────── */

const SECTION_ID_SET: ReadonlySet<string> = new Set(NAVIGATION_SECTION_IDS)
const ITEM_ID_SET: ReadonlySet<string> = new Set(NAVIGATION_ITEM_IDS)
const DENSITY_SET: ReadonlySet<string> = new Set(NAVIGATION_DENSITIES)

export function isNavigationSectionId(value: unknown): value is NavigationSectionId {
  return typeof value === 'string' && SECTION_ID_SET.has(value)
}

export function isNavigationItemId(value: unknown): value is NavigationItemId {
  return typeof value === 'string' && ITEM_ID_SET.has(value)
}

export function isNavigationDensity(value: unknown): value is NavigationDensity {
  return typeof value === 'string' && DENSITY_SET.has(value)
}

/** The default section for an item, or null when the id is unknown. */
export function navigationSectionOf(itemId: string): NavigationSectionId | null {
  if (!isNavigationItemId(itemId)) return null
  return DEFAULT_NAVIGATION_ITEM_SECTION[itemId]
}

/** The default items of one section. */
export function defaultItemsFor(sectionId: NavigationSectionId): readonly NavigationItemId[] {
  return DEFAULT_NAVIGATION_SECTIONS.find((s) => s.id === sectionId)?.items ?? []
}

/* ── Defaults ───────────────────────────────────────────────────── */

export function defaultNavigationLayout(): NavigationLayout {
  return {
    version: NAVIGATION_LAYOUT_VERSION,
    sections: DEFAULT_NAVIGATION_SECTIONS.map((section) => ({
      id: section.id,
      items: [...section.items],
    })),
    pinned: [],
    density: 'comfortable',
  }
}

function cloneLayout(layout: NavigationLayout): NavigationLayout {
  return {
    version: layout.version,
    sections: layout.sections.map((section) => ({
      id: section.id,
      ...(section.hidden ? { hidden: true } : {}),
      items: [...section.items],
      ...(section.hiddenItems?.length ? { hiddenItems: [...section.hiddenItems] } : {}),
    })),
    pinned: [...layout.pinned],
    density: layout.density,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/* ── Normalisation (the server-side guard) ──────────────────────── */

/**
 * Coerce anything that was persisted (a fresh save, a layout written by an
 * older release, or outright junk) into a complete, valid layout.
 *
 * Repair rules — every one of them is unit-tested:
 *   - unknown section / item ids are dropped (a page was removed);
 *   - duplicate ids are collapsed, first occurrence wins;
 *   - an item may only live in its default section (v1 reorders within a
 *     section only, so a stale "moved" item is repaired to its own section);
 *   - items and sections missing from `raw` are re-inserted at their default
 *     position, with the saved `hidden` flag preserved for sections;
 *   - `pinned` is intersected with known ids, de-duplicated and capped;
 *   - `density` falls back unless it is one of the known values.
 *
 * The result always contains every default section exactly once, in a
 * deterministic order, so callers never need optional-chaining.
 */
export function normaliseNavigationLayout(
  raw: unknown,
  fallback?: NavigationLayout,
): NavigationLayout {
  const base = fallback ? cloneLayout(fallback) : defaultNavigationLayout()
  if (!isRecord(raw)) return base

  const density = isNavigationDensity(raw.density) ? raw.density : base.density

  const baseSections = new Map<NavigationSectionId, NavigationSectionLayout>()
  for (const section of base.sections) baseSections.set(section.id, section)

  const seenItems = new Set<NavigationItemId>()
  const orderedSections: NavigationSectionLayout[] = []

  const rawSections = Array.isArray(raw.sections) ? raw.sections : []
  for (const entry of rawSections) {
    if (!isRecord(entry)) continue
    const id = entry.id
    if (!isNavigationSectionId(id)) continue
    if (orderedSections.some((section) => section.id === id)) continue

    const allowed = defaultItemsFor(id)
    const items: NavigationItemId[] = []
    const rawItems = Array.isArray(entry.items) ? entry.items : []
    for (const candidate of rawItems) {
      if (!isNavigationItemId(candidate)) continue
      // Items cannot be moved across sections in v1; a stale entry is dropped
      // here and re-inserted into its own section below.
      if (!allowed.includes(candidate)) continue
      if (seenItems.has(candidate)) continue
      seenItems.add(candidate)
      items.push(candidate)
    }

    // Re-insert anything the saved layout forgot: first the section's items as
    // the fallback arranged them, then any default item the fallback predates.
    const baseItems = baseSections.get(id)?.items ?? []
    for (const item of [...baseItems, ...allowed]) {
      if (seenItems.has(item)) continue
      seenItems.add(item)
      items.push(item)
    }

    // A section that appears in the payload is authoritative: no `hidden` flag
    // means visible. Only a section omitted entirely inherits the fallback's
    // visibility, which is what lets the customizer's show/hide toggle be
    // reversed (an absent flag would otherwise inherit `hidden: true` forever).
    const hidden = entry.hidden === true

    // Per-item visibility: only ids this section actually renders can be
    // hidden, and the list is tightened to `items` so it can never drift.
    const rendered = new Set(items)
    const hiddenItems: NavigationItemId[] = []
    // Same rule as `hidden`: a rendered section with no `hiddenItems` renders
    // every page, so switching a page back on actually takes effect.
    const rawHiddenItems = Array.isArray(entry.hiddenItems) ? entry.hiddenItems : []
    for (const candidate of rawHiddenItems) {
      if (!isNavigationItemId(candidate)) continue
      if (!rendered.has(candidate)) continue
      if (hiddenItems.includes(candidate)) continue
      hiddenItems.push(candidate)
    }

    orderedSections.push({
      id,
      ...(hidden ? { hidden: true } : {}),
      items,
      ...(hiddenItems.length ? { hiddenItems } : {}),
    })
  }

  // Sections absent from a saved layout keep their fallback entry, then any
  // section this release added is appended in default order.
  for (const section of base.sections) {
    if (orderedSections.some((existing) => existing.id === section.id)) continue
    orderedSections.push({
      id: section.id,
      ...(section.hidden ? { hidden: true } : {}),
      items: [...section.items],
      ...(section.hiddenItems?.length ? { hiddenItems: [...section.hiddenItems] } : {}),
    })
  }
  for (const section of DEFAULT_NAVIGATION_SECTIONS) {
    if (orderedSections.some((existing) => existing.id === section.id)) continue
    orderedSections.push({
      id: section.id,
      items: [...section.items],
    })
  }

  const pinned: NavigationItemId[] = []
  const rawPinned = Array.isArray(raw.pinned) ? raw.pinned : base.pinned
  for (const candidate of rawPinned) {
    if (!isNavigationItemId(candidate)) continue
    if (pinned.includes(candidate)) continue
    if (pinned.length >= NAVIGATION_PIN_LIMIT) break
    pinned.push(candidate)
  }

  return { version: NAVIGATION_LAYOUT_VERSION, sections: orderedSections, pinned, density }
}

/* ── Validation ─────────────────────────────────────────────────── */

export interface NavigationIssue {
  code:
    | 'UNKNOWN_SECTION'
    | 'DUPLICATE_SECTION'
    | 'UNKNOWN_ITEM'
    | 'DUPLICATE_ITEM'
    | 'ITEM_OUTSIDE_SECTION'
    | 'PIN_LIMIT'
    | 'UNKNOWN_DENSITY'
  message: string
}

/**
 * Inspect a layout as stored, without repairing it.
 *
 * Normalisation is what the server trusts; this is for tests and for the
 * customizer's pre-save guard, so a corrupted payload is reported instead of
 * silently rewritten.
 */
export function validateNavigationLayout(layout: NavigationLayout): {
  ok: boolean
  errors: NavigationIssue[]
} {
  const errors: NavigationIssue[] = []
  const seenSections = new Set<string>()
  const seenItems = new Set<string>()

  if (!isNavigationDensity(layout.density)) {
    errors.push({ code: 'UNKNOWN_DENSITY', message: `Unknown density "${String(layout.density)}".` })
  }

  for (const section of layout.sections) {
    if (!isNavigationSectionId(section.id)) {
      errors.push({ code: 'UNKNOWN_SECTION', message: `Unknown section "${String(section.id)}".` })
      continue
    }
    if (seenSections.has(section.id)) {
      errors.push({ code: 'DUPLICATE_SECTION', message: `Section "${section.id}" appears twice.` })
    }
    seenSections.add(section.id)

    const allowed = defaultItemsFor(section.id)
    const ownItems = new Set<string>(section.items)
    for (const hiddenItem of section.hiddenItems ?? []) {
      if (!isNavigationItemId(hiddenItem)) {
        errors.push({ code: 'UNKNOWN_ITEM', message: `Unknown hidden item "${String(hiddenItem)}".` })
        continue
      }
      if (!ownItems.has(hiddenItem)) {
        errors.push({
          code: 'ITEM_OUTSIDE_SECTION',
          message: `Hidden item "${hiddenItem}" is not rendered by "${section.id}".`,
        })
      }
    }
    for (const item of section.items) {
      if (!isNavigationItemId(item)) {
        errors.push({ code: 'UNKNOWN_ITEM', message: `Unknown item "${String(item)}".` })
        continue
      }
      if (!allowed.includes(item)) {
        errors.push({
          code: 'ITEM_OUTSIDE_SECTION',
          message: `"${item}" does not belong to "${section.id}".`,
        })
      }
      if (seenItems.has(item)) {
        errors.push({ code: 'DUPLICATE_ITEM', message: `Item "${item}" appears twice.` })
      }
      seenItems.add(item)
    }
  }

  for (const section of DEFAULT_NAVIGATION_SECTIONS) {
    if (!seenSections.has(section.id)) {
      errors.push({ code: 'UNKNOWN_SECTION', message: `Missing section "${section.id}".` })
    }
  }

  if (layout.pinned.length > NAVIGATION_PIN_LIMIT) {
    errors.push({
      code: 'PIN_LIMIT',
      message: `Only ${NAVIGATION_PIN_LIMIT} items can be pinned.`,
    })
  }
  for (const item of layout.pinned) {
    if (!isNavigationItemId(item)) {
      errors.push({ code: 'UNKNOWN_ITEM', message: `Unknown pinned item "${String(item)}".` })
    }
  }

  return { ok: errors.length === 0, errors }
}

/* ── Resolution (what the sidebar renders) ──────────────────────── */

export interface ResolvedNavigationSection {
  id: NavigationSectionId
  items: NavigationItemId[]
}

export interface ResolvedNavigation {
  pinned: NavigationItemId[]
  sections: ResolvedNavigationSection[]
  density: NavigationDensity
}

/**
 * Apply entitlement and visibility to a layout.
 *
 * Entitlement runs first and is not negotiable: a layout can hide what a
 * user may see, never reveal what they may not. Pins are filtered the same
 * way, but survive their section being hidden — that is the point of pinning.
 * Hidden sections, and sections left with no entitled item, are dropped rather
 * than rendered as an empty heading.
 */
export function resolveNavigationLayout(
  layout: NavigationLayout | null | undefined,
  entitledItemIds: Iterable<string>,
): ResolvedNavigation {
  const entitled = new Set(entitledItemIds)
  const safe = layout ? normaliseNavigationLayout(layout) : defaultNavigationLayout()

  // A page switched off individually stays in the saved pin list (so turning it
  // back on restores the shortcut), but it must not render in quick access.
  const switchedOff = new Set<NavigationItemId>()
  for (const section of safe.sections) {
    for (const item of section.hiddenItems ?? []) switchedOff.add(item)
  }

  const pinned = safe.pinned.filter((item) => entitled.has(item) && !switchedOff.has(item))

  const sections: ResolvedNavigationSection[] = []
  for (const section of safe.sections) {
    if (section.hidden) continue
    const hiddenItems = new Set(section.hiddenItems ?? [])
    const items = section.items.filter((item) => entitled.has(item) && !hiddenItems.has(item))
    if (items.length === 0) continue
    sections.push({ id: section.id, items })
  }

  return { pinned, sections, density: safe.density }
}

/**
 * True when the layout is exactly the default (order, visibility, pins and
 * density) — used to label the customizer "Default layout" and to skip saving
 * a no-op change.
 */
export function isDefaultNavigationLayout(layout: NavigationLayout): boolean {
  const normalised = normaliseNavigationLayout(layout)
  return JSON.stringify(normalised) === JSON.stringify(defaultNavigationLayout())
}
