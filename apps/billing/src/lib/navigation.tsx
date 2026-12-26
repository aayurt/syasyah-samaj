import type { LucideIcon } from 'lucide-react'
import {
  ArrowLeftRight,
  BadgeCheck,
  Banknote,
  BarChart3,
  BookOpenText,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  Clock,
  Database,
  FileCheck2,
  FileText,
  FolderTree,
  Heart,
  History,
  Landmark,
  LayoutDashboard,
  ListChecks,
  NotebookText,
  Receipt,
  RefreshCw,
  Scale,
  Settings as SettingsIcon,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react'
import {
  DEFAULT_NAVIGATION_SECTIONS,
  resolveNavigationLayout,
  type NavigationDensity,
  type NavigationItemId,
  type NavigationLayout,
  type NavigationSectionId,
} from '@shared/navigation'
import type { PermissionAction } from '@shared/permissions'

/**
 * Client-side navigation catalogue.
 *
 * Ids, default order and the layout resolver live in the shared registry
 * (`src/lib/navigation.ts`, imported here via `@shared/navigation`) because the
 * company configuration endpoint and the CMS persist and validate the same
 * ids. This file adds what only the browser can know: routes, icons, labels and
 * the capability flags each entry depends on.
 *
 * Adding a page = add its id to the shared registry, then an entry here. A
 * company's saved layout picks the new item up automatically because unknown
 * ids are re-inserted at their default position.
 */

export interface NavItem {
  id: NavigationItemId
  to: string
  /** English fallback label; `labelKey` wins when the dictionary has it. */
  label: string
  labelKey: string
  icon: LucideIcon
  end?: boolean
  /** Capability flag (module key or COA UI flag) this item requires. */
  feature?: string
  /** Only rendered for the central/parent company. */
  centralOnly?: boolean
  /** Only rendered for global super admins (e.g. user management). */
  superAdminOnly?: boolean
  /**
   * Extra permission requirement, resolved by the company permission
   * resolver. Used only where hiding the entry is safe: the server enforces
   * the same permission on the endpoint.
   */
  permission?: { resource: string; action: PermissionAction }
  /** Rendered but not navigable ("coming soon"). */
  disabled?: boolean
}

export interface NavSection {
  id: NavigationSectionId
  title: string
  titleKey: string
  items: NavItem[]
}

/** The shared registry's section ids in default order — the customizer's frame. */
export const NAV_SECTION_TITLES: Record<NavigationSectionId, { title: string; titleKey: string }> = {
  overview: { title: 'Overview', titleKey: 'nav.overview' },
  bookkeeping: { title: 'Bookkeeping', titleKey: 'nav.bookkeeping' },
  operations: { title: 'Operations', titleKey: 'nav.operations' },
  masters: { title: 'Masters', titleKey: 'nav.masters' },
  reports: { title: 'Reports', titleKey: 'nav.reports' },
  consolidation: { title: 'Consolidation (HQ)', titleKey: 'nav.consolidation' },
  administration: { title: 'Administration', titleKey: 'nav.administration' },
}

/**
 * The accounting workspace navigation, in default order.
 *
 * `coa` / `coa-legacy` are mutually exclusive: the company configuration picks
 * which chart-of-accounts screen exists, and only one of the two is entitled.
 */
export const ACCOUNTING_NAV: readonly NavSection[] = [
  {
    id: 'overview',
    ...NAV_SECTION_TITLES.overview,
    items: [
      {
        id: 'dashboard',
        to: '/',
        label: 'Dashboard',
        labelKey: 'nav.dashboard',
        icon: LayoutDashboard,
        end: true,
      },
      {
        id: 'activity',
        to: '/activity',
        label: 'Recent Activity',
        labelKey: 'nav.recentActivity',
        icon: History,
      },
    ],
  },
  {
    id: 'bookkeeping',
    ...NAV_SECTION_TITLES.bookkeeping,
    items: [
      {
        id: 'vouchers',
        to: '/vouchers',
        label: 'All Transactions',
        labelKey: 'nav.allTransactions',
        icon: FileText,
      },
      {
        id: 'posting',
        to: '/posting',
        label: 'Posting',
        labelKey: 'nav.posting',
        icon: FileCheck2,
      },
      {
        id: 'daybook',
        to: '/daybooks',
        label: 'Daybook',
        labelKey: 'nav.daybook',
        icon: NotebookText,
      },
      {
        id: 'transfers',
        to: '/transfers',
        label: 'Transfers',
        labelKey: 'nav.transfers',
        icon: ArrowLeftRight,
      },
    ],
  },
  {
    id: 'operations',
    ...NAV_SECTION_TITLES.operations,
    items: [
      {
        id: 'parties',
        to: '/parties',
        label: 'Parties',
        labelKey: 'nav.parties',
        icon: Users,
      },
      {
        id: 'members',
        to: '/members',
        label: 'Members',
        labelKey: 'nav.members',
        icon: Users,
        feature: 'membership',
      },
      {
        id: 'donations',
        to: '/donations',
        label: 'Donations',
        labelKey: 'nav.donations',
        icon: Heart,
        feature: 'donations',
      },
      {
        id: 'donors',
        to: '/donors',
        label: 'Donors',
        labelKey: 'nav.donors',
        icon: Users,
        feature: 'donations',
      },
      {
        id: 'membership-dashboard',
        to: '/membership',
        label: 'Membership',
        labelKey: 'nav.membershipDashboard',
        icon: BadgeCheck,
        feature: 'membership',
      },
      {
        id: 'member-register',
        to: '/members/register',
        label: 'Member Register',
        labelKey: 'nav.memberRegister',
        icon: ClipboardList,
        feature: 'membership',
      },
      {
        id: 'billing',
        to: '/recurring-billing',
        label: 'Billing',
        labelKey: 'nav.recurringBilling',
        icon: CalendarClock,
      },
      {
        id: 'expenses',
        to: '/expense-claims',
        label: 'Expenses',
        labelKey: 'nav.expenseClaims',
        icon: Receipt,
        feature: 'expenses',
      },
      {
        id: 'inventory',
        to: '/inventory',
        label: 'Inventory',
        labelKey: 'nav.inventory',
        icon: Boxes,
        feature: 'inventory',
      },
      {
        id: 'bank-management',
        to: '/bank-reconciliation',
        label: 'Bank Management',
        labelKey: 'nav.bankReconciliation',
        icon: Landmark,
        feature: 'bankReconciliationEnabled',
      },
      {
        id: 'fixed-assets',
        to: '/fixed-assets',
        label: 'Fixed Assets',
        labelKey: 'nav.fixedAssets',
        icon: Building2,
        feature: 'fixedAssets',
      },
    ],
  },
  {
    id: 'masters',
    ...NAV_SECTION_TITLES.masters,
    items: [
      {
        id: 'coa',
        to: '/accounts',
        label: 'Chart of Accounts',
        labelKey: 'nav.chartOfAccounts',
        icon: FolderTree,
        feature: 'coaUnifiedUi',
      },
      {
        id: 'coa-legacy',
        to: '/accounts',
        label: 'Accounts',
        labelKey: 'nav.accounts',
        icon: FolderTree,
        feature: 'coaLegacyUi',
      },
      {
        id: 'account-mappings',
        to: '/account-mappings',
        label: 'Account Mappings',
        labelKey: 'nav.accountMappings',
        icon: FolderTree,
      },
      {
        id: 'opening-balances',
        to: '/opening-balances',
        label: 'Opening Balances',
        labelKey: 'nav.openingBalances',
        icon: Wallet,
      },
      {
        id: 'membership-types',
        to: '/membership-types',
        label: 'Membership Types',
        labelKey: 'nav.membershipTypes',
        icon: Users,
        feature: 'membership',
      },
      {
        id: 'funds',
        to: '/funds',
        label: 'Funds',
        labelKey: 'nav.funds',
        icon: Landmark,
        feature: 'donations',
      },
      {
        id: 'fee-configuration',
        to: '/membership/fee-schedules',
        label: 'Fee Configuration',
        labelKey: 'nav.feeConfiguration',
        icon: CalendarClock,
        feature: 'membership',
      },
    ],
  },
  {
    id: 'reports',
    ...NAV_SECTION_TITLES.reports,
    items: [
      {
        id: 'trial-balance',
        to: '/trial-balance',
        label: 'Trial Balance',
        labelKey: 'nav.trialBalance',
        icon: ListChecks,
      },
      {
        id: 'pnl',
        to: '/reports/pnl',
        label: 'Profit & Loss',
        labelKey: 'nav.profitLoss',
        icon: BarChart3,
      },
      {
        id: 'balance-sheet',
        to: '/reports/balance-sheet',
        label: 'Balance Sheet',
        labelKey: 'nav.balanceSheet',
        icon: Scale,
      },
      {
        id: 'annual-financial-statement',
        to: '/reports/annual-financial-statement',
        label: 'Annual Financial Statement',
        labelKey: 'nav.annualFinancialStatement',
        icon: FileText,
        centralOnly: true,
        permission: { resource: 'reports', action: 'view' },
      },
      {
        id: 'fixed-asset-summary',
        to: '/reports/fixed-asset-summary',
        label: 'Fixed Asset Summary',
        labelKey: 'nav.fixedAssetSummary',
        icon: Building2,
        feature: 'fixedAssets',
      },
      {
        id: 'depreciation-schedule',
        to: '/reports/depreciation-schedule',
        label: 'Depreciation Schedule',
        labelKey: 'nav.depreciationSchedule',
        icon: Clock,
        feature: 'fixedAssets',
      },
      {
        id: 'membership-fee-collection',
        to: '/reports/membership-fee-collection',
        label: 'Membership Fee Collection',
        labelKey: 'nav.membershipFeeCollection',
        icon: Users,
        feature: 'membership',
      },
      {
        id: 'donation-summary',
        to: '/reports/donation-summary',
        label: 'Donation Summary',
        labelKey: 'nav.donationSummary',
        icon: Heart,
        feature: 'donations',
      },
      {
        id: 'donation-reports',
        to: '/reports/donations',
        label: 'Donation Reports',
        labelKey: 'nav.donationReports',
        icon: Heart,
        feature: 'donations',
      },
      {
        id: 'membership-reports',
        to: '/reports/membership',
        label: 'Membership Reports',
        labelKey: 'nav.membershipReports',
        icon: BarChart3,
        feature: 'membership',
      },
      {
        id: 'reports-hub',
        to: '/reports',
        label: 'Reports',
        labelKey: 'nav.reportsHub',
        icon: ClipboardList,
        end: true,
      },
    ],
  },
  {
    id: 'consolidation',
    ...NAV_SECTION_TITLES.consolidation,
    items: [
      {
        id: 'consolidated-trial-balance',
        to: '/reports/consolidated-trial-balance',
        label: 'Consolidated Trial Balance',
        labelKey: 'nav.consolidatedTrialBalance',
        icon: ListChecks,
        centralOnly: true,
      },
      {
        id: 'consolidated-balance-sheet',
        to: '/reports/consolidated-balance-sheet',
        label: 'Consolidated Balance Sheet',
        labelKey: 'nav.consolidatedBalanceSheet',
        icon: Scale,
        centralOnly: true,
      },
      {
        id: 'consolidated-profit-loss',
        to: '/reports/consolidated-profit-loss',
        label: 'Consolidated Profit & Loss',
        labelKey: 'nav.consolidatedProfitLoss',
        icon: BarChart3,
        centralOnly: true,
      },
    ],
  },
  {
    id: 'administration',
    ...NAV_SECTION_TITLES.administration,
    items: [
      {
        id: 'approvals',
        to: '/approvals',
        label: 'Approvals',
        labelKey: 'nav.approvals',
        icon: BadgeCheck,
        disabled: true,
      },
      {
        id: 'users',
        to: '/users',
        label: 'Users',
        labelKey: 'nav.users',
        icon: Users,
        superAdminOnly: true,
      },
      {
        id: 'audit',
        to: '/audit',
        label: 'Audit Log',
        labelKey: 'nav.auditLog',
        icon: FileText,
      },
      {
        id: 'data-management',
        to: '/data-management',
        label: 'Data Management',
        labelKey: 'nav.dataManagement',
        icon: Database,
        permission: { resource: 'settings', action: 'configure' },
      },
      {
        id: 'company-books',
        to: '/data-management/company-books',
        label: 'Company Books',
        labelKey: 'nav.companyBooks',
        icon: BookOpenText,
        permission: { resource: 'settings', action: 'configure' },
      },
      {
        id: 'ai-import',
        to: '/ai',
        label: 'AI Import',
        labelKey: 'nav.ai',
        icon: Sparkles,
      },
    ],
  },
]

/** What the entitlement check needs from the company configuration context. */
export interface NavEntitlementContext {
  features: Record<string, boolean>
  isCentral: boolean
  can: (resource: string, action: PermissionAction) => boolean
  /** Global super-admin flag; gates superAdminOnly entries. */
  isSuperAdmin?: boolean
}

export function isItemEntitled(item: NavItem, ctx: NavEntitlementContext): boolean {
  if (item.feature && !ctx.features[item.feature]) return false
  if (item.centralOnly && !ctx.isCentral) return false
  if (item.superAdminOnly && !ctx.isSuperAdmin) return false
  if (item.permission && !ctx.can(item.permission.resource, item.permission.action)) return false
  return true
}

/** Every item id this user may render, computed before any saved layout. */
export function entitledItemIds(ctx: NavEntitlementContext): Set<NavigationItemId> {
  const ids = new Set<NavigationItemId>()
  for (const section of ACCOUNTING_NAV) {
    for (const item of section.items) {
      if (isItemEntitled(item, ctx)) ids.add(item.id)
    }
  }
  return ids
}

const ITEMS_BY_ID = new Map<NavigationItemId, NavItem>(
  ACCOUNTING_NAV.flatMap((section) => section.items.map((item) => [item.id, item] as const)),
)

export function findNavItem(id: NavigationItemId): NavItem | undefined {
  return ITEMS_BY_ID.get(id)
}

/** The item catalogue grouped exactly as the customizer should list it. */
export function defaultNavSections(): readonly NavSection[] {
  return DEFAULT_NAVIGATION_SECTIONS.map((section) => {
    const meta = NAV_SECTION_TITLES[section.id]
    const items = section.items
      .map((id) => ITEMS_BY_ID.get(id))
      .filter((item): item is NavItem => Boolean(item))
    return { id: section.id, ...meta, items }
  })
}

export interface RenderedNavSection {
  id: NavigationSectionId
  title: string
  titleKey: string
  items: NavItem[]
}

export interface RenderedNavigation {
  pinned: NavItem[]
  sections: RenderedNavSection[]
  density: NavigationDensity
}

/**
 * Apply the company's saved layout to this user's entitlement.
 *
 * This is the single call the shell makes: entitlement first (a layout can
 * only hide, never reveal), then order/visibility/pins from the saved layout.
 */
export function resolveAccountingNav(
  layout: NavigationLayout | null | undefined,
  ctx: NavEntitlementContext,
): RenderedNavigation {
  const resolved = resolveNavigationLayout(layout, entitledItemIds(ctx))

  const pinned = resolved.pinned
    .map((id) => ITEMS_BY_ID.get(id))
    .filter((item): item is NavItem => Boolean(item) && isItemEntitled(item as NavItem, ctx))

  const sections: RenderedNavSection[] = []
  for (const section of resolved.sections) {
    const meta = NAV_SECTION_TITLES[section.id]
    const items: NavItem[] = []
    for (const id of section.items) {
      const item = ITEMS_BY_ID.get(id)
      if (item) items.push(item)
    }
    if (items.length === 0) continue
    sections.push({ id: section.id, ...meta, items })
  }

  return { pinned, sections, density: resolved.density }
}

/* ── Payroll workspace ─────────────────────────────────────────── */

/**
 * The payroll rail replaces the accounting rail on `/payroll` routes. It is
 * deliberately outside the company layout: payroll is a separate workspace
 * with its own fixed set of screens, so the customizer does not apply.
 */
export interface PayrollNavItem {
  to: string
  label: string
  labelKey: string
  icon: LucideIcon
  end?: boolean
}

export interface PayrollNavSection {
  title?: string
  titleKey?: string
  items: PayrollNavItem[]
}

export const PAYROLL_NAV: readonly PayrollNavSection[] = [
  {
    items: [
      { to: '/payroll', label: 'Payroll Runs', labelKey: 'nav.payrollRuns', icon: Banknote, end: true },
    ],
  },
  {
    title: 'Payroll',
    titleKey: 'nav.payroll',
    items: [
      { to: '/payroll', label: 'Payroll Runs', labelKey: 'nav.payrollRuns', icon: Banknote, end: true },
      { to: '/payroll/groups', label: 'Payroll Groups', labelKey: 'nav.payrollGroups', icon: RefreshCw },
      { to: '/payroll/batch', label: 'Payroll Batch', labelKey: 'nav.payrollBatch', icon: Banknote },
      { to: '/payroll/employees', label: 'Employees', labelKey: 'nav.employees', icon: Users },
      {
        to: '/payroll/registers',
        label: 'Statutory Registers',
        labelKey: 'nav.statutoryRegisters',
        icon: ClipboardList,
      },
      { to: '/payroll/reports', label: 'Payroll Reports', labelKey: 'nav.payrollReports', icon: FileText },
      { to: '/payroll/settings', label: 'Payroll Settings', labelKey: 'nav.payrollSettings', icon: SettingsIcon },
    ],
  },
  {
    items: [
      {
        to: '/',
        label: 'Switch to Accounting',
        labelKey: 'nav.switchToAccounting',
        icon: ArrowLeftRight,
        end: true,
      },
    ],
  },
]
