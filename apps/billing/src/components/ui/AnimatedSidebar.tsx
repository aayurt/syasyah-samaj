import * as React from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { NavLink } from 'react-router-dom'
import {
  Building2,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CornerDownRight,
  GitFork,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SlidersHorizontal,
} from 'lucide-react'
import { useTenant, getParentCompanies, getSubCompaniesForParent } from '../../lib/tenant'
import { authClient, useOfflineSession } from '../../lib/auth'

export interface SidebarItem {
  /** Stable layout id from the navigation registry; falls back to `to`. */
  id?: string
  to: string
  label: string
  icon: React.ComponentType<{ size?: number; className?: string }>
  end?: boolean
  disabled?: boolean
  labelKey?: string
  feature?: string
  centralOnly?: boolean
}

export interface SidebarGroup {
  /** Stable section id used as the collapse-storage key. */
  id?: string
  title?: string
  titleKey?: string
  items: SidebarItem[]
}

/** Row density comes from the company navigation layout. */
export type SidebarDensity = 'comfortable' | 'compact'

interface AnimatedSidebarProps {
  collapsed: boolean
  onToggle: () => void
  navGroups: SidebarGroup[]
  /** Quick-access entries, already entitlement- and layout-filtered. */
  pinned?: SidebarItem[]
  /** Also removed from its section while pinned — one active pill per route. */
  density?: SidebarDensity
  features: Record<string, boolean>
  closedGroups: Record<string, boolean>
  /** Receives `group.id` (stable) or `group.title` for groups without one. */
  onToggleGroup: (groupKey: string) => void
  /** Opens the company sidebar customizer; omit to hide the entry. */
  onCustomize?: () => void
  canCustomize?: boolean
  t: (key: string, fallback?: string) => string
  userEmail?: string
  /** When true (mobile), the sidebar slides in as an off-canvas overlay. */
  open?: boolean
  /** Called when the mobile open state changes. */
  onOpenChange?: (open: boolean) => void
  /** Extra tailwind classes applied to the aside. */
  className?: string
  /** When true, skips framer-motion width animation (mobile uses fixed drawer width). */
  isMobile?: boolean
}

export function AnimatedSidebar({
  collapsed,
  onToggle,
  navGroups,
  pinned = [],
  density = 'comfortable',
  features,
  closedGroups,
  onToggleGroup,
  onCustomize,
  canCustomize = false,
  t,
  userEmail,
  open = false,
  onOpenChange,
  className = '',
  isMobile = false,
}: AnimatedSidebarProps) {
  const { tenantId, setTenantId, tenants, isCentral, isSuperAdmin } = useTenant()

  const [tenantDropdownOpen, setTenantDropdownOpen] = React.useState(false)
  const [userDropdownOpen, setUserDropdownOpen] = React.useState(false)

  const tenantRef = React.useRef<HTMLDivElement>(null)
  const userRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!tenantDropdownOpen && !userDropdownOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      if (tenantDropdownOpen && tenantRef.current && !tenantRef.current.contains(e.target as Node)) {
        setTenantDropdownOpen(false)
      }
      if (userDropdownOpen && userRef.current && !userRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTenantDropdownOpen(false)
        setUserDropdownOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [tenantDropdownOpen, userDropdownOpen])

  const activeTenant = React.useMemo(() => {
    return tenants.find((tn) => String(tn.id) === String(tenantId)) || null
  }, [tenants, tenantId])

  const parentCompanies = React.useMemo(() => {
    return getParentCompanies(tenants)
  }, [tenants])

  const userInitial = React.useMemo(() => {
    const email = userEmail || 'Admin'
    return email.charAt(0).toUpperCase()
  }, [userEmail])

  const { session } = useOfflineSession()
  const userRole = session?.user?.role

  // ── Layout-aware rendering (company navigation layout) ────────
  const [query, setQuery] = React.useState('')
  const filter = query.trim().toLowerCase()

  const labelFor = React.useCallback(
    (item: SidebarItem) => (item.labelKey ? t(item.labelKey, item.label) : item.label),
    [t],
  )

  const pinnedIds = React.useMemo(
    () => new Set(pinned.map((item) => item.id ?? item.to)),
    [pinned],
  )

  // Filtering hides the quick-access strip: the point of typing is to narrow
  // the list, and pinned rows would otherwise sit outside the result set.
  const pinnedItems = filter ? [] : pinned

  const renderedGroups = React.useMemo(() => {
    return navGroups
      .map((group) => {
        const items = group.items.filter((item) => {
          if (item.feature && !features[item.feature]) return false
          if (item.centralOnly && !isCentral) return false
          // A pinned item renders once, in the quick-access strip, so an active
          // route never produces two highlighted rows (or two layout pills).
          if (pinnedIds.has(item.id ?? item.to)) return false
          if (filter && !labelFor(item).toLowerCase().includes(filter)) return false
          return true
        })
        return { group, items }
      })
      .filter((entry) => entry.items.length > 0)
  }, [navGroups, features, isCentral, pinnedIds, filter, labelFor])

  const rowPadding = density === 'compact' ? 'px-2 py-1' : 'px-2.5 py-1.5'
  const rowText = density === 'compact' ? 'text-[11px]' : 'text-xs'
  const iconSize = density === 'compact' ? 14 : 15
  const hasResults = pinnedItems.length > 0 || renderedGroups.length > 0

  const handleSignOut = async () => {
    await authClient.signOut()
    window.location.href = '/admin/login'
  }

  /** One nav row, shared by the quick-access strip and the sections. */
  const renderRow = (item: SidebarItem) => {
    const { id, to, icon: Icon, end, disabled } = item
    const translatedLabel = labelFor(item)
    const key = id ?? to

    if (disabled) {
      return (
        <div
          key={key}
          data-testid={id ? `nav-link-${id}` : undefined}
          data-disabled="true"
          title={`${translatedLabel} (${t('sidebar.comingSoon', 'coming soon')})`}
          className={`flex items-center gap-2 rounded-lg font-medium text-slate-400 opacity-60 cursor-not-allowed ${rowText} ${
            collapsed ? 'size-9 justify-center p-0' : rowPadding
          }`}
        >
          <Icon size={iconSize} className="shrink-0" />
          {!collapsed && <span className="truncate">{translatedLabel}</span>}
        </div>
      )
    }

    return (
      <NavLink
        key={key}
        to={to}
        end={end}
        data-testid={id ? `nav-link-${id}` : undefined}
        title={collapsed ? translatedLabel : undefined}
        className={({ isActive }) =>
          `group relative flex items-center gap-2 rounded-lg font-medium transition-colors ${rowText} ${
            collapsed ? 'size-9 justify-center p-0' : rowPadding
          } ${
            isActive
              ? 'text-crimson-700 font-semibold'
              : 'text-slate-600 hover:text-crimson-700 hover:bg-crimson-50/70'
          }`
        }
      >
        {({ isActive }) => (
          <>
            {/* Animated Active Pill */}
            {isActive && (
              <motion.div
                layoutId="sidebar-active-pill"
                transition={{
                  type: 'spring',
                  stiffness: 400,
                  damping: 35,
                }}
                className="absolute inset-0 rounded-lg bg-crimson-50 border border-crimson-200/60"
              />
            )}

            <span className="relative z-10 flex items-center gap-2">
              <Icon
                size={iconSize}
                className={`shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                  isActive ? 'text-crimson-600' : 'text-slate-400 group-hover:text-crimson-500'
                }`}
              />
              {!collapsed && <span className="truncate">{translatedLabel}</span>}
            </span>
          </>
        )}
      </NavLink>
    )
  }

  return (
    <motion.aside
      data-testid="sidebar"
      data-density={density}
      initial={false}
      animate={isMobile ? {} : {
        width: collapsed ? 64 : 240,
      }}
      transition={{
        type: 'spring',
        stiffness: 350,
        damping: 32,
      }}
      className={`
        print:hidden relative z-20 flex flex-col bg-white border-r border-slate-200/90 text-slate-700 select-none shadow-xs
        ${className}
      `}
    >
      {/* ── 1. Header: Organization / Illaka Switcher ─────────── */}
      <div ref={tenantRef} className="p-2 border-b border-slate-100 relative">
        <div className="flex items-center justify-between gap-1">
          <button
            onClick={() => {
              if (isSuperAdmin && !collapsed) {
                setTenantDropdownOpen((o) => !o)
              }
            }}
            disabled={!isSuperAdmin || collapsed}
            className={`flex flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors ${
              isSuperAdmin && !collapsed
                ? 'hover:bg-slate-100 cursor-pointer'
                : 'cursor-default'
            }`}
          >
            {/* Logo Badge */}
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-crimson-600 text-white font-bold text-xs shadow-xs">
              <Building2 size={16} />
            </div>

            {/* Title & Subtitle */}
            {!collapsed && (
              <div className="grid flex-1 text-left leading-tight truncate">
                <div className="flex items-center gap-1.5 truncate">
                  <span className="truncate text-xs font-bold text-slate-900">
                    {!tenantId
                      ? t('tenant.all', 'All Companies (Consolidated)')
                      : activeTenant?.name || t('sidebar.orgName', 'Syasyah Samaj Central')}
                  </span>
                  {!tenantId ? (
                    <span className="shrink-0 rounded bg-amber-100 px-1 py-0.2 text-[9px] font-bold text-amber-800">
                      Consolidated
                    </span>
                  ) : activeTenant?.type === 'central' || activeTenant?.code === 'C00' || !activeTenant?.parentId ? (
                    <span className="shrink-0 rounded bg-crimson-100 px-1 py-0.2 text-[9px] font-bold text-crimson-700">
                      Parent
                    </span>
                  ) : (
                    <span className="shrink-0 rounded bg-slate-100 px-1 py-0.2 text-[9px] font-medium text-slate-600">
                      Child
                    </span>
                  )}
                </div>
                <span className="truncate text-[10px] text-slate-500">
                  {!tenantId
                    ? t('tenant.allDesc', 'Consolidated view across all companies & branches')
                    : activeTenant?.type === 'central' || activeTenant?.code === 'C00' || !activeTenant?.parentId
                      ? `${activeTenant?.code ? `${activeTenant.code} · ` : ''}${t('sidebar.hq', 'Parent Organization')}`
                      : activeTenant?.code
                        ? `${activeTenant.code} · ${t('sidebar.branch', 'Illaka Branch')}`
                        : t('sidebar.branch', 'Illaka Branch')}
                </span>
              </div>
            )}

            {isSuperAdmin && !collapsed && (
              <ChevronsUpDown size={14} className="text-slate-400 shrink-0 ml-auto" />
            )}
          </button>

          {/* Toggle sidebar button */}
          <button
            onClick={onToggle}
            title={
              collapsed
                ? t('sidebar.expand', 'Expand sidebar')
                : t('sidebar.collapse', 'Collapse sidebar')
            }
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        {/* Illaka Selector Dropdown */}
        <AnimatePresence>
          {tenantDropdownOpen && !collapsed && (
            <motion.div
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 5 }}
              transition={{ duration: 0.15 }}
              className="absolute left-2 right-2 top-full mt-1.5 z-50 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl space-y-1"
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {t('sidebar.scopeSelect', 'Select Tenant / Illaka')}
              </div>
              <div className="max-h-60 overflow-y-auto space-y-2 p-0.5">
                {/* ── 1. Consolidated Option ── */}
                {(() => {
                  const active = !tenantId
                  return (
                    <button
                      onClick={() => {
                        setTenantId('')
                        setTenantDropdownOpen(false)
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-left transition-colors ${
                        active
                          ? 'bg-crimson-600 text-white font-bold shadow-xs'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100 font-medium'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Building2 size={13} className={active ? 'text-white' : 'text-slate-500'} />
                        <span className="truncate">{t('illaka.all', 'All Companies (Consolidated)')}</span>
                      </div>
                    </button>
                  )
                })()}

                {/* ── 2. Hierarchical Parent Companies & Sub-Companies ── */}
                {parentCompanies.map((parent) => {
                  const children = getSubCompaniesForParent(parent.id, tenants)
                  const isParentActive = String(parent.id) === String(tenantId)
                  return (
                    <div key={parent.id} className="space-y-1">
                      <button
                        onClick={() => {
                          setTenantId(String(parent.id))
                          setTenantDropdownOpen(false)
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-left transition-colors ${
                          isParentActive
                            ? 'bg-crimson-600 text-white font-bold shadow-xs'
                            : 'bg-crimson-50/70 text-slate-900 hover:bg-crimson-100/70 font-semibold border border-crimson-200/60'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Building2 size={13} className={isParentActive ? 'text-white' : 'text-crimson-600'} />
                          <span className="truncate">{parent.name}</span>
                          <span className={`rounded px-1.5 py-0.2 text-[9px] font-bold ${isParentActive ? 'bg-white/20 text-white' : 'bg-crimson-200/70 text-crimson-800'}`}>
                            Main
                          </span>
                        </div>
                        {parent.code && (
                          <span className={`font-mono text-[10px] ${isParentActive ? 'text-white/80' : 'text-crimson-700'}`}>
                            {parent.code}
                          </span>
                        )}
                      </button>

                      {children.length > 0 && (
                        <div className="space-y-0.5 pl-2 border-l-2 border-slate-200 ml-2">
                          {children.map((child) => {
                            const isChildActive = String(child.id) === String(tenantId)
                            return (
                              <button
                                key={child.id}
                                onClick={() => {
                                  setTenantId(String(child.id))
                                  setTenantDropdownOpen(false)
                                }}
                                className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs text-left transition-colors ${
                                  isChildActive
                                    ? 'bg-crimson-50 text-crimson-800 font-bold'
                                    : 'text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 truncate">
                                  <CornerDownRight size={10} className={isChildActive ? 'text-crimson-500' : 'text-slate-300'} />
                                  <span className="truncate">{child.name}</span>
                                </div>
                                {child.code && (
                                  <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                                    {child.code}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── 2. Navigation Content ─────────────────────────────── */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden p-2 scrollbar-thin scrollbar-thumb-slate-200">
        {/* Menu filter — the realigned rail is long enough to be worth searching */}
        {!collapsed && navGroups.length + pinned.length > 6 && (
          <div className="relative mb-2">
            <Search
              size={13}
              className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-slate-400"
            />
            <input
              data-testid="nav-filter"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('sidebar.filterPlaceholder', 'Filter pages…')}
              aria-label={t('sidebar.filterPlaceholder', 'Filter pages…')}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pr-2 pl-7 text-xs text-slate-700 placeholder:text-slate-400 focus:border-crimson-300 focus:bg-white focus:outline-none"
            />
          </div>
        )}

        {/* Quick access: the company's pinned entries */}
        {pinnedItems.length > 0 && (
          <div className="mb-3" data-testid="sidebar-quick-access">
            {!collapsed ? (
              <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {t('sidebar.quickAccess', 'Quick access')}
              </div>
            ) : (
              <div className="mx-auto mb-1 h-px w-6 bg-slate-200" />
            )}
            <div className="space-y-0.5">{pinnedItems.map((item) => renderRow(item))}</div>
            <div
              className={
                collapsed ? 'mx-auto mt-1.5 h-px w-6 bg-slate-200' : 'mt-2 border-t border-slate-100'
              }
            />
          </div>
        )}

        <div className="space-y-3">
          {renderedGroups.map(({ group, items }, groupIndex) => {
            const groupKey = group.id ?? group.title ?? String(groupIndex)
            const isGroup = !!group.title
            // Filtering forces sections open so a match is never hidden behind
            // a collapsed heading.
            const open = collapsed || !isGroup || filter.length > 0 || !closedGroups[groupKey]

            return (
              // Keyed by index *and* section id: two groups can legitimately
              // start at the same route, and a duplicate key makes React drop
              // one of them from the DOM.
              <div key={`${groupIndex}-${groupKey}`} className="space-y-1">
                {/* Group Label */}
                {isGroup && !collapsed && (
                  <button
                    data-testid={`nav-group-${groupKey}`}
                    onClick={() => onToggleGroup(groupKey)}
                    aria-expanded={open}
                    className="flex w-full items-center justify-between gap-1 rounded-md px-2.5 py-1 text-left text-[11px] font-semibold tracking-wider text-slate-400 uppercase transition-colors hover:bg-slate-50 hover:text-slate-700"
                  >
                    <span className="truncate">
                      {group.titleKey ? t(group.titleKey, group.title as string) : group.title}
                    </span>
                    <ChevronRight
                      size={12}
                      className={`shrink-0 text-slate-400 transition-transform duration-200 ${
                        open ? 'rotate-90' : ''
                      }`}
                    />
                  </button>
                )}

                {/* Sub-tree */}
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div
                      initial={isGroup && !collapsed ? { opacity: 0, height: 0 } : false}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.18 }}
                      className={
                        collapsed
                          ? 'flex flex-col items-center gap-1'
                          : isGroup
                            ? 'ml-2.5 space-y-0.5 border-l border-slate-200/80 pl-2.5'
                            : 'space-y-0.5'
                      }
                    >
                      {items.map((item) => renderRow(item))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </div>

        {!hasResults && (
          <p className="px-2.5 py-6 text-center text-[11px] text-slate-400">
            {t('sidebar.noResults', 'No menu entries match')}
          </p>
        )}
      </nav>

      {/* ── 3. Footer: Settings, Layout & User Identity ────────── */}
      <div ref={userRef} className="p-2 border-t border-slate-100 relative">
        {/* Settings lives here instead of consuming a nav row; admins get the
            layout customizer next to it. */}
        <div className={`mb-1 flex gap-1 ${collapsed ? 'flex-col' : 'items-center'}`}>
          <NavLink
            to="/settings"
            data-testid="sidebar-settings-link"
            title={collapsed ? t('sidebar.settings', 'Settings') : undefined}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-lg text-xs font-medium transition-colors ${
                collapsed ? 'size-9 justify-center p-0' : 'flex-1 px-2 py-1.5'
              } ${
                isActive
                  ? 'bg-slate-100 text-slate-900 font-semibold'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            <Settings size={14} className="shrink-0 text-slate-400" />
            {!collapsed && <span className="truncate">{t('sidebar.settings', 'Settings')}</span>}
          </NavLink>

          {canCustomize && onCustomize && (
            <button
              type="button"
              onClick={onCustomize}
              title={t('sidebar.customize', 'Customize sidebar')}
              aria-label={t('sidebar.customize', 'Customize sidebar')}
              className={`flex items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 ${
                collapsed ? 'size-9' : 'size-8 shrink-0'
              }`}
            >
              <SlidersHorizontal size={14} />
            </button>
          )}
        </div>

        <button
          onClick={() => setUserDropdownOpen((o) => !o)}
          className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-slate-100 ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          {/* Avatar Circle */}
          <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700 font-bold text-xs">
            {userInitial}
          </div>

          {/* User Email & Role */}
          {!collapsed && (
            <div className="grid flex-1 text-left leading-tight truncate">
              <div className="flex items-center gap-1.5 truncate">
                <span className="truncate text-xs font-semibold text-slate-800">
                  {userEmail?.split('@')[0] || 'User'}
                </span>
                {userRole && (
                  <span
                    className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-600"
                  >
                    {t(`roles.${userRole}`, userRole.charAt(0).toUpperCase() + userRole.slice(1))}
                  </span>
                )}
              </div>
              <span className="truncate text-[10px] text-slate-400 font-mono">
                {userEmail || 'authenticated'}
              </span>
            </div>
          )}

          {!collapsed && (
            <ChevronsUpDown size={14} className="text-slate-400 shrink-0 ml-auto" />
          )}
        </button>

        {/* User Context Dropdown */}
        <AnimatePresence>
          {userDropdownOpen && (
            <motion.div
              initial={{ opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.15 }}
              className={`absolute bottom-full mb-1.5 z-50 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg space-y-1 ${
                collapsed ? 'left-2 w-48' : 'left-2 right-2'
              }`}
            >
              <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 border-b border-slate-100">
                {userEmail || 'User Account'}
              </div>
              <NavLink
                to="/settings"
                onClick={() => setUserDropdownOpen(false)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Settings size={14} className="text-slate-400" />
                <span>{t('sidebar.settings', 'Settings')}</span>
              </NavLink>
              <button
                onClick={handleSignOut}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 transition-colors text-left"
              >
                <LogOut size={14} className="text-red-500" />
                <span>{t('sidebar.logout', 'Log out')}</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.aside>
  )
}
