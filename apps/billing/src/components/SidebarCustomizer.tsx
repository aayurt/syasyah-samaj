import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  RotateCcw,
  Search,
  Star,
  X,
} from 'lucide-react'
import {
  NAVIGATION_DENSITIES,
  NAVIGATION_PIN_LIMIT,
  defaultNavigationLayout,
  normaliseNavigationLayout,
  validateNavigationLayout,
  type NavigationDensity,
  type NavigationItemId,
  type NavigationLayout,
  type NavigationSectionId,
  type NavigationSectionLayout,
} from '@shared/navigation'
import { findNavItem, NAV_SECTION_TITLES, type NavItem } from '../lib/navigation'
import { useCompanyConfiguration } from '../lib/companyConfiguration'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import Drawer from './Drawer'

/**
 * Admin panel for the company-wide sidebar layout.
 *
 * The persisted contract lives in `src/lib/navigation.ts` (`@shared/navigation`)
 * and is validated server-side, so this component never invents ids: sections
 * and items are listed from the shared registry, and everything it saves goes
 * through `normaliseNavigationLayout` / `validateNavigationLayout` first.
 *
 * Two hosts render it:
 *   - `variant="drawer"` — the sidebar's "Customize" entry (Drawer chrome).
 *   - `variant="inline"` — the Settings → Sidebar & Navigation section.
 *
 * Edits are local until "Save for company": every change is reported to
 * `onPreview` so the shell can show the draft live, and closing without saving
 * puts the saved layout back.
 *
 * Note on hiding a single page: the v1 layout has no per-item `hidden` flag
 * (only sections carry one), so a hidden page is an item absent from its
 * section's `items`. `normaliseNavigationLayout` re-inserts absent items, so a
 * saved page hide is a draft/preview affordance until the shared registry gains
 * that flag; the panel keeps hidden pages visible in a restore strip instead of
 * losing them.
 */

export interface SidebarCustomizerProps {
  variant?: 'drawer' | 'inline'
  open?: boolean
  onClose?: () => void
  onPreview?: (layout: NavigationLayout) => void
}

const SECTION_BY_ID = new Map<NavigationSectionId, { id: NavigationSectionId; title: string; titleKey: string }>(
  (Object.keys(NAV_SECTION_TITLES) as NavigationSectionId[]).map((id) => [id, { id, ...NAV_SECTION_TITLES[id] }]),
)

const rowButton =
  'rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-30'

interface DragState {
  kind: 'section' | 'item'
  /** Section the row belongs to; null for a section row. */
  sectionId: NavigationSectionId | null
  from: number
  over: number | null
}

function cloneSections(sections: NavigationSectionLayout[]): NavigationSectionLayout[] {
  return sections.map((section) => ({
    id: section.id,
    ...(section.hidden ? { hidden: true } : {}),
    items: [...section.items],
    ...(section.hiddenItems?.length ? { hiddenItems: [...section.hiddenItems] } : {}),
  }))
}

export default function SidebarCustomizer({
  variant = 'drawer',
  open = true,
  onClose,
  onPreview,
}: SidebarCustomizerProps) {
  const t = useT()
  const { configuration, canConfigure, saving, saveConfiguration } = useCompanyConfiguration()

  const saved = useMemo(
    () => normaliseNavigationLayout(configuration?.navigation),
    [configuration?.navigation],
  )
  const savedSignature = JSON.stringify(saved)

  const [draft, setDraft] = useState<NavigationLayout>(saved)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)

  const draftSignature = JSON.stringify(draft)
  const dirty = draftSignature !== savedSignature

  // Keep the newest callbacks reachable from effects without re-running them
  // every time the host passes a fresh inline function.
  const onPreviewRef = useRef(onPreview)
  onPreviewRef.current = onPreview
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  /** Set between a successful save and the drawer closing, so close() does not
   *  restore a saved layout the context has not refreshed yet. */
  const justSavedRef = useRef(false)

  /* ── Re-sync with the saved layout ─────────────────────────────── */
  useEffect(() => {
    setDraft(saved)
    justSavedRef.current = false
  }, [savedSignature]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Report the draft to the host for the live preview ─────────── */
  useEffect(() => {
    onPreviewRef.current?.(draft)
  }, [draftSignature]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Draft mutations ───────────────────────────────────────────── */
  const edit = (fn: (prev: NavigationLayout) => NavigationLayout) => {
    setError(null)
    setDraft(fn)
  }

  const moveSection = (from: number, to: number) =>
    edit((prev) => {
      if (from === to || to < 0 || to >= prev.sections.length || from < 0 || from >= prev.sections.length) {
        return prev
      }
      const sections = cloneSections(prev.sections)
      const [moved] = sections.splice(from, 1)
      sections.splice(to, 0, moved)
      return { ...prev, sections }
    })

  const moveItem = (sectionId: NavigationSectionId, from: number, to: number) =>
    edit((prev) => {
      const sections = cloneSections(prev.sections)
      const section = sections.find((entry) => entry.id === sectionId)
      if (!section) return prev
      if (from === to || to < 0 || to >= section.items.length || from < 0 || from >= section.items.length) {
        return prev
      }
      const [moved] = section.items.splice(from, 1)
      section.items.splice(to, 0, moved)
      return { ...prev, sections }
    })

  const toggleSectionHidden = (sectionId: NavigationSectionId) =>
    edit((prev) => ({
      ...prev,
      sections: prev.sections.map((section) => {
        if (section.id !== sectionId) return section
        const next: NavigationSectionLayout = {
          id: section.id,
          ...(section.hidden ? {} : { hidden: true }),
          items: [...section.items],
          ...(section.hiddenItems?.length ? { hiddenItems: [...section.hiddenItems] } : {}),
        }
        return next
      }),
    }))

  /**
   * Switch one page off or on. The id stays in `items` — only `hiddenItems`
   * changes — because that is what survives Save → server normalise → read
   * (`normaliseNavigationLayout` keeps hidden ids inside the section's order).
   */
  const toggleItemHidden = (sectionId: NavigationSectionId, itemId: NavigationItemId) =>
    edit((prev) => {
      const section = prev.sections.find((entry) => entry.id === sectionId)
      if (!section) return prev
      const hidden = new Set(section.hiddenItems ?? [])
      if (hidden.has(itemId)) hidden.delete(itemId)
      else hidden.add(itemId)
      // Keep the list in `items` order so it is always a tidy subset of the
      // section's rendered pages.
      const ordered = section.items.filter((id) => hidden.has(id))
      const sections = cloneSections(prev.sections).map((entry) =>
        entry.id === sectionId
          ? {
              ...entry,
              ...(ordered.length ? { hiddenItems: ordered } : { hiddenItems: undefined }),
            }
          : entry,
      )
      // Pins are left alone on purpose: the shortcut stays in the saved layout,
      // and `resolveNavigationLayout` suppresses it while the page is switched
      // off, so switching the page back on restores it without re-pinning.
      return { ...prev, sections }
    })

  const togglePin = (itemId: NavigationItemId) =>
    edit((prev) => {
      if (prev.pinned.includes(itemId)) {
        return { ...prev, pinned: prev.pinned.filter((id) => id !== itemId) }
      }
      if (prev.pinned.length >= NAVIGATION_PIN_LIMIT) return prev
      return { ...prev, pinned: [...prev.pinned, itemId] }
    })

  const setDensity = (density: NavigationDensity) => edit((prev) => ({ ...prev, density }))

  const resetLayout = () => edit(() => defaultNavigationLayout())

  const discard = () => {
    justSavedRef.current = false
    setError(null)
    setDraft(saved)
    onPreviewRef.current?.(saved)
  }

  const close = () => {
    if (!justSavedRef.current) {
      setDraft(saved)
      onPreviewRef.current?.(saved)
    }
    justSavedRef.current = false
    setQuery('')
    setError(null)
    onCloseRef.current?.()
  }

  const save = async () => {
    const check = validateNavigationLayout(draft)
    if (!check.ok) {
      setError(check.errors[0]?.message ?? t('sidebar.saveFailed', 'Could not save the sidebar layout.'))
      return
    }
    setError(null)
    try {
      await saveConfiguration({ navigation: draft })
      const next = normaliseNavigationLayout(draft)
      setDraft(next)
      justSavedRef.current = true
      onPreviewRef.current?.(next)
      pushToast('success', t('sidebar.savedLayout', 'Sidebar layout saved'))
      onCloseRef.current?.()
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : t('sidebar.saveFailed', 'Could not save the sidebar layout.')
      // Keep the panel open with the draft intact so the admin can retry.
      setError(message)
      pushToast('error', t('sidebar.saveFailed', 'Could not save the sidebar layout'), message)
    }
  }

  /* ── Drag plumbing (same HTML5 pattern as Settings → Default Accounts) */
  const startDrag = (kind: DragState['kind'], from: number, sectionId: NavigationSectionId | null = null) =>
    setDrag({ kind, sectionId, from, over: null })

  const dragOver = (event: DragEvent, kind: DragState['kind'], over: number, sectionId: NavigationSectionId | null = null) => {
    event.preventDefault()
    setDrag((prev) =>
      prev && prev.kind === kind && prev.sectionId === sectionId ? { ...prev, over } : prev,
    )
  }

  const endDrag = () => {
    if (drag && drag.over !== null && drag.over !== drag.from) {
      if (drag.kind === 'section') moveSection(drag.from, drag.over)
      else if (drag.sectionId) moveItem(drag.sectionId, drag.from, drag.over)
    }
    setDrag(null)
  }

  /* ── Rendering helpers ─────────────────────────────────────────── */
  const labelFor = (itemId: NavigationItemId): string => {
    const item = findNavItem(itemId)
    if (!item) return itemId
    return t(item.labelKey, item.label)
  }

  const pinLimitText = t('sidebar.pinLimit', 'You can pin up to {limit} pages.').replace(
    '{limit}',
    String(NAVIGATION_PIN_LIMIT),
  )
  const pinnedFull = draft.pinned.length >= NAVIGATION_PIN_LIMIT
  /** Pages switched off anywhere in the draft; their pins stay saved but the
   *  sidebar hides them from quick access. */
  const switchedOffIds = new Set<NavigationItemId>(
    draft.sections.flatMap((section) => section.hiddenItems ?? []),
  )
  const needle = query.trim().toLowerCase()

  const renderedSections = draft.sections.map((section, index) => {
    const meta = SECTION_BY_ID.get(section.id)
    const title = meta ? t(meta.titleKey, meta.title) : section.id
    const rows = section.items
      .map((itemId, itemIndex) => ({ itemId, itemIndex }))
      .filter(({ itemId }) => {
        if (!needle) return true
        return labelFor(itemId).toLowerCase().includes(needle) || title.toLowerCase().includes(needle)
      })
    return { section, index, title, rows }
  })

  const visibleSections = needle ? renderedSections.filter((entry) => entry.rows.length > 0) : renderedSections

  /* ── Body (shared by both variants) ────────────────────────────── */
  const body = (
    <div className="space-y-4" data-testid="sidebar-customizer">
      {!canConfigure && (
        <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
          <Lock size={14} className="mt-0.5 shrink-0 text-slate-400" />
          <p>
            {t(
              'sidebar.locked',
              t('navCustomizer.adminOnlyNote', 'Only a company admin can change the sidebar layout for this company.'),
            )}
          </p>
        </div>
      )}

      {canConfigure && (
        <>
          {error && (
            <p
              role="alert"
              className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </p>
          )}

          {/* Quick access / pins */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <Star size={12} className="text-amber-500" />
                {t('sidebar.quickAccess', 'Quick access')}
              </span>
              <span className="text-xs tabular-nums text-slate-400" data-testid="pin-count">
                {draft.pinned.length}/{NAVIGATION_PIN_LIMIT}
              </span>
            </div>
            {draft.pinned.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {draft.pinned.map((itemId) => {
                  const switchedOff = switchedOffIds.has(itemId)
                  return (
                    <button
                      key={itemId}
                      type="button"
                      onClick={() => togglePin(itemId)}
                      data-testid={`pinned-chip-${itemId}`}
                      data-switched-off={switchedOff ? 'true' : undefined}
                      title={switchedOff ? t('sidebar.showItem', 'Show page') : undefined}
                      className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors ${switchedOff
                        ? 'border-slate-200 bg-slate-50 text-slate-400 line-through hover:bg-slate-100'
                        : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        }`}
                    >
                      {labelFor(itemId)}
                      <X size={11} />
                    </button>
                  )
                })}
              </div>
            )}
            {pinnedFull && (
              <p className="mt-2 text-xs text-amber-600" data-testid="pin-limit-hint">
                {pinLimitText}
              </p>
            )}
          </div>

          {/* Filter + density */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[10rem] flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('sidebar.filterPlaceholder', 'Filter pages…')}
                aria-label={t('sidebar.filterPlaceholder', 'Filter pages…')}
                data-testid="sidebar-filter"
                className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-sm outline-none focus:border-slate-500"
              />
            </div>
            <div
              role="radiogroup"
              aria-label={t('sidebar.density', 'Density')}
              className="flex items-center gap-0.5 rounded border border-slate-200 p-0.5"
            >
              {NAVIGATION_DENSITIES.map((density) => {
                const selected = draft.density === density
                return (
                  <label
                    key={density}
                    className={`cursor-pointer rounded px-2 py-1 text-xs font-medium transition-colors ${selected ? 'bg-crimson-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                      }`}
                  >
                    <input
                      type="radio"
                      name="sidebar-density"
                      value={density}
                      checked={selected}
                      onChange={() => setDensity(density)}
                      data-testid={`density-${density}`}
                      className="sr-only"
                    />
                    {density === 'compact'
                      ? t('sidebar.densityCompact', 'Compact')
                      : t('sidebar.densityComfortable', 'Comfortable')}
                  </label>
                )
              })}
            </div>
          </div>

          {/* Sections */}
          <ul className="space-y-2" data-testid="sidebar-sections">
            {visibleSections.map(({ section, index, title, rows }) => {
              // Pages switched off in this section. They stay in `items` (the
              // saved order) and are listed here so the admin can switch them
              // back on; `resolveNavigationLayout` filters them from the sidebar.
              const hiddenItems =
                needle || section.hidden
                  ? []
                  : section.items.filter((itemId) => section.hiddenItems?.includes(itemId))
              const sectionDragging = drag?.kind === 'section' && drag.from === index
              const sectionOver = drag?.kind === 'section' && drag.over === index && drag.from !== index
              return (
                <li
                  key={section.id}
                  draggable
                  onDragStart={() => startDrag('section', index)}
                  onDragOver={(event) => dragOver(event, 'section', index)}
                  onDragEnd={endDrag}
                  onDragLeave={() => setDrag((prev) => (prev && prev.kind === 'section' ? { ...prev, over: null } : prev))}
                  data-testid={`nav-section-${section.id}`}
                  className={`rounded-lg border bg-white transition-all ${sectionDragging
                    ? 'scale-[0.99] border-crimson-200 bg-crimson-50 opacity-40'
                    : sectionOver
                      ? 'border-crimson-300 bg-crimson-50'
                      : 'border-slate-200'
                    } ${section.hidden ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-center gap-1.5 border-b border-slate-100 px-2 py-1.5">
                    <span className="shrink-0 cursor-grab text-slate-300 transition-colors hover:text-slate-500 active:cursor-grabbing">
                      <GripVertical size={14} />
                    </span>
                    <span className="flex-1 truncate text-sm font-medium text-slate-700">{title}</span>
                    <button
                      type="button"
                      onClick={() => moveSection(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`${t('sidebar.moveUp', 'Move up')}: ${title}`}
                      data-testid={`move-section-up-${section.id}`}
                      className={rowButton}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSection(index, index + 1)}
                      disabled={index === draft.sections.length - 1}
                      aria-label={`${t('sidebar.moveDown', 'Move down')}: ${title}`}
                      data-testid={`move-section-down-${section.id}`}
                      className={rowButton}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSectionHidden(section.id)}
                      aria-label={
                        section.hidden
                          ? `${t('sidebar.showSection', 'Show section')}: ${title}`
                          : `${t('sidebar.hideSection', 'Hide section')}: ${title}`
                      }
                      data-testid={`toggle-section-${section.id}`}
                      className={rowButton}
                    >
                      {section.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>

                  <ul className="divide-y divide-slate-50">
                    {rows.map(({ itemId, itemIndex }) => {
                      const item: NavItem | undefined = findNavItem(itemId)
                      if (!item) return null
                      const Icon = item.icon
                      const pinned = draft.pinned.includes(itemId)
                      const switchedOff = section.hiddenItems?.includes(itemId) ?? false
                      const itemDragging = drag?.kind === 'item' && drag.sectionId === section.id && drag.from === itemIndex
                      const itemOver =
                        drag?.kind === 'item' && drag.sectionId === section.id && drag.over === itemIndex && drag.from !== itemIndex
                      return (
                        <li
                          key={itemId}
                          draggable
                          onDragStart={() => startDrag('item', itemIndex, section.id)}
                          onDragOver={(event) => dragOver(event, 'item', itemIndex, section.id)}
                          onDragEnd={endDrag}
                          onDragLeave={() =>
                            setDrag((prev) => (prev && prev.kind === 'item' ? { ...prev, over: null } : prev))
                          }
                          data-testid={`nav-item-${itemId}`}
                          data-switched-off={switchedOff ? 'true' : undefined}
                          className={`flex items-center gap-1.5 px-2 py-1 transition-all ${itemDragging
                            ? 'bg-crimson-50 opacity-40'
                            : itemOver
                              ? '-my-0.5 bg-crimson-50 ring-1 ring-inset ring-crimson-300'
                              : switchedOff
                                ? 'bg-slate-50/70 hover:bg-slate-100'
                                : 'hover:bg-slate-50'
                            }`}
                        >
                          <span className="shrink-0 cursor-grab text-slate-300 transition-colors hover:text-slate-500 active:cursor-grabbing">
                            <GripVertical size={13} />
                          </span>
                          <Icon size={14} className={`shrink-0 ${switchedOff ? 'text-slate-300' : 'text-slate-400'}`} />
                          <span
                            className={`flex-1 truncate text-sm ${switchedOff ? 'text-slate-400 line-through' : 'text-slate-700'}`}
                          >
                            {t(item.labelKey, item.label)}
                          </span>
                          <button
                            type="button"
                            onClick={() => moveItem(section.id, itemIndex, itemIndex - 1)}
                            disabled={itemIndex === 0}
                            aria-label={`${t('sidebar.moveUp', 'Move up')}: ${t(item.labelKey, item.label)}`}
                            data-testid={`move-item-up-${itemId}`}
                            className={rowButton}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveItem(section.id, itemIndex, itemIndex + 1)}
                            disabled={itemIndex === section.items.length - 1}
                            aria-label={`${t('sidebar.moveDown', 'Move down')}: ${t(item.labelKey, item.label)}`}
                            data-testid={`move-item-down-${itemId}`}
                            className={rowButton}
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleItemHidden(section.id, itemId)}
                            aria-pressed={switchedOff}
                            aria-label={`${
                              switchedOff
                                ? t('sidebar.showItem', 'Show page')
                                : t('sidebar.hideItem', 'Hide page')
                            }: ${t(item.labelKey, item.label)}`}
                            data-testid={`toggle-item-${itemId}`}
                            className={rowButton}
                          >
                            {switchedOff ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => togglePin(itemId)}
                            disabled={!pinned && pinnedFull}
                            aria-pressed={pinned}
                            aria-label={`${t('sidebar.pinned', 'Pinned')}: ${t(item.labelKey, item.label)}`}
                            title={pinned || !pinnedFull ? t('sidebar.pinned', 'Pinned') : pinLimitText}
                            data-testid={`pin-${itemId}`}
                            className={`${rowButton} ${pinned ? 'text-amber-500 hover:text-amber-600' : ''}`}
                          >
                            <Star size={13} className={pinned ? 'fill-amber-400' : ''} />
                          </button>
                        </li>
                      )
                    })}
                  </ul>

                  {hiddenItems.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-slate-200 px-2 py-1.5">
                      {hiddenItems.map((itemId) => (
                        <button
                          key={itemId}
                          type="button"
                          onClick={() => toggleItemHidden(section.id, itemId)}
                          aria-label={`${t('sidebar.showItem', 'Show page')}: ${labelFor(itemId)}`}
                          data-testid={`show-item-${itemId}`}
                          className="flex items-center gap-1 rounded border border-dashed border-slate-300 px-1.5 py-0.5 text-xs text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-700"
                        >
                          <EyeOff size={11} />
                          {labelFor(itemId)}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={resetLayout}
              data-testid="nav-reset"
              className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              <RotateCcw size={12} />
              {t('sidebar.resetLayout', 'Reset to default')}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={discard}
                disabled={!dirty || saving}
                data-testid="nav-discard"
                className="rounded px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-40"
              >
                {t('sidebar.discard', 'Discard')}
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={!dirty || saving}
                data-testid="nav-save"
                className="rounded bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? t('common.saving', 'Saving…') : t('sidebar.saveLayout', 'Save for company')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )

  if (variant === 'inline') {
    return body
  }

  // Drawer mode. `body` already renders the locked notice instead of controls
  // when the user may not configure this company, so an admin-only panel that
  // gets opened by mistake cannot edit anything.
  if (!open) return null

  return (
    <Drawer
      isOpen={open}
      onClose={close}
      title={t('sidebar.customizeTitle', 'Sidebar & navigation')}
      subtitle={t(
        'sidebar.customizeSubtitle',
        t('navCustomizer.guideDesc', 'Choose which sections appear, their order, and what is pinned to quick access.'),
      )}
      width="xl"
    >
      {body}
    </Drawer>
  )
}
