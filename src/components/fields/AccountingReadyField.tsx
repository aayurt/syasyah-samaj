/**
 * Client-side component for AccountingReadyField
 */
import { CheckCircle, AlertCircle } from "lucide-react"
import * as React from "react"

export function AccountingReadyFieldClient({
  value,
  field,
}: {
  value?: boolean
  field: {
    data?: {
      accountGroupsConfigured?: boolean
      chartOfAccountsConfigured?: boolean
      fiscalYearConfigured?: boolean
    }
  }
}) {
  const accountGroupsConfigured = field.data?.accountGroupsConfigured ?? false
  const chartOfAccountsConfigured = field.data?.chartOfAccountsConfigured ?? false
  const fiscalYearConfigured = field.data?.fiscalYearConfigured ?? false

  const isReady = accountGroupsConfigured && chartOfAccountsConfigured && fiscalYearConfigured
  const completedCount = [accountGroupsConfigured, chartOfAccountsConfigured, fiscalYearConfigured].filter(Boolean).length

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 p-3 rounded-lg border">
        <div className={isReady ? 'text-emerald-600' : 'text-stone-500'}>
          {isReady ? (
            <CheckCircle className="w-6 h-6" />
          ) : (
            <AlertCircle className="w-6 h-6" />
          )}
        </div>
        <div>
          <p className="font-medium text-sm text-stone-900 dark:text-white">
            {isReady ? 'Accounting Ready' : 'Accounting Setup Incomplete'}
          </p>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {completedCount} of 3 steps completed
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <SetupStep
          icon={CheckCircle}
          label="Account Groups"
          completed={accountGroupsConfigured}
        />
        <SetupStep
          icon={CheckCircle}
          label="Chart of Accounts"
          completed={chartOfAccountsConfigured}
        />
        <SetupStep
          icon={CheckCircle}
          label="Fiscal Year"
          completed={fiscalYearConfigured}
        />
      </div>
    </div>
  )
}

function SetupStep({
  icon: Icon,
  label,
  completed,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  completed: boolean
}) {
  return (
    <div
      className={`flex flex-col items-center gap-1 p-3 rounded-lg border transition-colors ${
        completed
          ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
          : 'bg-stone-50 dark:bg-stone-900/50 border-stone-200 dark:border-stone-800'
      }`}
    >
      <div
        className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
          completed
            ? 'bg-emerald-600 text-white'
            : 'bg-stone-200 dark:bg-stone-800 text-stone-400'
        }`}
      >
        <Icon className="w-4 h-4" />
      </div>
      <span className={`text-xs font-medium ${completed ? 'text-emerald-700 dark:text-emerald-300' : 'text-stone-500 dark:text-stone-400'}`}>
        {label}
      </span>
    </div>
  )
}

/**
 * AccountingReadyField
 *
 * Displays the computed accounting readiness status for a tenant.
 * Shows whether account groups, chart of accounts, and fiscal year are all configured.
 */
export const AccountingReadyField = {
  name: 'accountingReady',
  type: 'ui',
  admin: {
    description: 'Computed field: true when account groups, chart of accounts, and fiscal year are all configured.',
    position: 'sidebar',
    components: {
      Field: '@/components/fields/AccountingReadyField#AccountingReadyFieldClient',
    },
  },
}

// Default export for Payload admin dynamic import
export default AccountingReadyField