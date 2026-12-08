import * as React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { docTypeLabel, useT } from '../../lib/i18n'
import { normalizeDocType } from '../../lib/types'

/**
 * Route segment → i18n key. Labels come from the `nav` namespace so the
 * breadcrumb always matches the active language (no bilingual strings).
 * Unknown segments fall back to the raw URL segment.
 */
const ROUTE_KEYS: Record<string, string> = {
  accounts: 'nav.accounts',
  'opening-balances': 'nav.openingBalances',
  vouchers: 'nav.allTransactions',
  'transaction-entry': 'nav.allTransactions',
  new: 'vouchers.newTransaction',
  edit: 'common.edit',
  parties: 'nav.parties',
  journal: 'nav.journal',
  'trial-balance': 'nav.trialBalance',
  aging: 'nav.aging',
  inventory: 'nav.inventory',
  reports: 'nav.reportsHub',
  members: 'nav.members',
  'membership-types': 'nav.membershipTypes',
  posting: 'nav.posting',
  audit: 'nav.auditLog',
  settings: 'nav.settings',
  calendar: 'settings.calendar',
  company: 'settings.companyProfile',
  fiscal: 'settings.fiscalSettings',
  features: 'settings.featureToggles',
  'default-accounts': 'settings.defaultAccounts',
  coa: 'settings.chartOfAccounts',
  language: 'settings.language',
  sequences: 'settings.numberSeries',
  account: 'settings.account',
  transfers: 'nav.transfers',
  daybooks: 'nav.daybook',
  payroll: 'nav.payroll',
  employees: 'nav.employees',
  registers: 'nav.statutoryRegisters',
  'balance-sheet': 'nav.balanceSheet',
  'profit-loss': 'nav.profitLoss',
  'cash-flow': 'nav.cashFlow',
  'fixed-assets': 'nav.fixedAssets',
  'expense-claims': 'nav.expenseClaims',
  expenses: 'nav.expenses',
  billing: 'nav.billing',
  items: 'nav.items',
  data: 'nav.dataManagement',
  setup: 'nav.setupWizard',
  'chart-of-accounts': 'settings.chartOfAccounts',
  'consolidated-trial-balance': 'nav.consolidatedTrialBalance',
  'consolidated-balance-sheet': 'nav.consolidatedBalanceSheet',
  'consolidated-profit-loss': 'nav.consolidatedProfitLoss',
  'recurring-billing': 'nav.recurringBilling',
  'bank-reconciliation': 'nav.bankReconciliation',
  'activity': 'nav.recentActivity',
  reconciliation: 'nav.bankReconciliation',
}

export function Breadcrumbs() {
  const location = useLocation()
  const t = useT()
  const segments = location.pathname.split('/').filter(Boolean)

  if (segments.length === 0) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-slate-700 font-medium">
        <span className="text-slate-900 font-semibold">{t('nav.dashboard', 'Dashboard')}</span>
      </div>
    )
  }

  let currentPath = ''

  return (
    <nav aria-label={t('common.breadcrumbLabel', 'Breadcrumb')} className="flex items-center gap-1.5 text-xs">
      <Link
        to="/"
        className="text-slate-400 hover:text-slate-700 transition-colors"
      >
        {t('nav.home', 'Home')}
      </Link>
      {segments.map((seg: string, idx: number) => {
        currentPath += `/${seg}`
        const isLast = idx === segments.length - 1
        const key = ROUTE_KEYS[seg]
        // `/vouchers/new/<docType>` and `/vouchers/edit/<id>` end in a document
        // segment; localize the doc-type label so the crumb reads "Receipt"
        // instead of "receipt-voucher". Unknown values fall back to the slug.
        const isDocumentSegment =
          idx === 2 && segments[0] === 'vouchers' && (segments[1] === 'new' || segments[1] === 'edit')
        const label = isDocumentSegment
          ? docTypeLabel(normalizeDocType(seg) ?? seg, t, seg)
          : key
            ? t(key, seg)
            : seg

        return (
          <React.Fragment key={currentPath}>
            <ChevronRight size={12} className="text-slate-300 shrink-0" />
            {isLast ? (
              <span className="font-semibold text-slate-900 truncate">
                {label}
              </span>
            ) : (
              <Link
                to={currentPath}
                className="text-slate-500 hover:text-slate-800 transition-colors truncate"
              >
                {label}
              </Link>
            )}
          </React.Fragment>
        )
      })}
    </nav>
  )
}
