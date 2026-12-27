import React, { useState, useEffect } from 'react'
import { Check, FolderTree, X, AlertCircle, Search, Shield } from 'lucide-react'
import { LiquidButton } from './ui/LiquidButton'
import { api, getEngine } from '../lib/api'
import { runSeedSelective } from '../lib/dataOps'
import { AccountType, AccountGroup } from '../lib/types'
import { useTenant } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import { useT } from '../lib/i18n'

const STARTER_GROUPS = [
  { code: '1000', name: 'Current Assets', type: 'asset' as const },
  { code: '2000', name: 'Fixed Assets', type: 'asset' as const },
  { code: '3000', name: 'Current Liabilities', type: 'liability' as const },
  { code: '4000', name: 'Long-term Liabilities', type: 'liability' as const },
  { code: '5000', name: 'Capital & Reserves / Accumulated Funds', type: 'equity' as const },
  { code: '6000', name: 'Direct Income', type: 'income' as const },
  { code: '7000', name: 'Indirect Income', type: 'income' as const },
  { code: '8000', name: 'Direct Expenses', type: 'expense' as const },
  { code: '9000', name: 'Indirect Expenses', type: 'expense' as const },
]

export interface CoaSetupModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
  groupToEdit?: {
    id: number
    name: string
    code?: string
    type: AccountType
    parent?: number | AccountGroup | null | undefined
  }
  onEditGroup?: (group: {
    id: number
    name: string
    code?: string
    type: AccountType
    parent?: number | AccountGroup | null | undefined
  }) => void
}

export default function CoaSetupModal({
  isOpen,
  onClose,
  onSuccess,
  groupToEdit,
  onEditGroup,
}: CoaSetupModalProps) {
  if (!isOpen) return null

  const [tab, setTab] = useState<'standard' | 'manual' | 'templates'>('standard')
  const [groupName, setGroupName] = useState('')
  const [groupType, setGroupType] = useState<AccountType>('asset')
  const [accountName, setAccountName] = useState('')
  const [accountCode, setAccountCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingGroup, setEditingGroup] = useState(false)
  const [editGroup, setEditGroup] = useState<{
    id: number
    name: string
    code?: string
    type: AccountType
    parent?: number | AccountGroup | null | undefined
  } | null>(null)

  const { tenantId } = useTenant()
  const t = useT()
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('')
  const [templateOptions, setTemplateOptions] = useState<{ label: string; value: string }[]>([])

  useEffect(() => {
    // Fetch templates when modal opens, scoped to the active tenant
    if (tenantId) {
      api('/coa-template-groups', {
        method: 'GET',
        body: { tenant: String(tenantId) },
      }).then((res: any) => {
        const groups = res.docs || []
        const options = groups.map((g: any) => ({ label: g.name, value: String(g.id) }))
        setTemplateOptions(options)
      }).catch(() => {/* non-fatal; templates may not yet be seeded */})
    }
  }, [tenantId])

  const handleApplyStandard = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await runSeedSelective(String(tenantId), ['accountGroups', 'accounts', 'taxTypes'])
      if (!res.ok) {
        setError(res.error || t('coa.applyStandardFailed', 'Failed to apply standard structure.'))
        return
      }
      if (tenantId) {
        const engine = getEngine()
        const tenant = String(tenantId)
        await Promise.all([
          engine.invalidate('gl-accounts', tenant),
          engine.invalidate('account-groups', tenant),
          engine.invalidate('tax-types', tenant),
        ])
      }
      pushToast(
        'success',
        t('coa.initializedTitle', 'Chart of Accounts Initialized'),
        t(
          'coa.initializedBody',
          t('coa.setupCompleteToast', 'Standard account headings, subheadings, and default settings mappings have been configured.'),
        ),
      )
      onSuccess()
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('coa.applyStandardFailed', 'Failed to apply standard structure.'),
      )
    } finally {
      setLoading(false)
    }
  }

  // If groupToEdit prop is provided, start editing mode
  useState(() => {
    if (groupToEdit) {
      setGroupName(groupToEdit.name)
      setGroupType(groupToEdit.type)
      setEditGroup(groupToEdit)
      setEditingGroup(true)
    }
  })

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    // Headings are company-owned; the server rejects tenant-less creates.
    // Fail fast with a clear message when no company is active.
    if (tenantId == null || String(tenantId).trim() === '') {
      setError(t('coa.selectCompanyFirst', 'Select a company before creating an account heading.'))
      return
    }
    setLoading(true)
    try {
      await api('/account-groups', {
        method: 'POST',
        body: {
          name: groupName.trim(),
          code: groupCode.trim() || undefined,
          type: groupType,
          tenant: tenantId,
        },
      })
      onSuccess()
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('coa.createStructureFailed', 'Failed to create account structure.'),
      )
    } finally {
      setLoading(false)
    }
  }

  const handleEditGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      // Tenant ownership is immutable: never send it on update.
      await api(`/account-groups/${editGroup!.id}`, {
        method: 'PATCH',
        body: {
          name: groupName.trim(),
          code: groupCode.trim() || undefined,
          type: groupType,
        },
      })
      onSuccess()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('coa.updateGroupFailed', 'Failed to update group.'))
    } finally {
      setLoading(false)
      setEditingGroup(false)
    }
  }

  const groupCode = editGroup?.code || ''

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-crimson-50 text-crimson-600">
              <FolderTree size={20} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {t('coa.configureTitle', 'Configure Chart of Accounts')}
              </h2>
              <p className="text-xs text-slate-500">
                {t(
                  'coa.configureSubtitle',
                  t('coa.setupIntro', 'Establish account headings and subheadings before setting opening balances'),
                )}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X size={16} />
          </button>
        </div>

        <div className="flex border-b border-slate-100 bg-slate-50 px-6 pt-3">
          <button type="button" onClick={() => setTab('standard')} className={`pb-2.5 text-xs font-medium border-b-2 transition-all ${tab === 'standard' ? 'border-crimson-600 text-crimson-600 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {t('coa.tabStandard', 'Standard Chart (Recommended)')}
          </button>
          <button type="button" onClick={() => setTab('manual')} className={`ml-6 pb-2.5 text-xs font-medium border-b-2 transition-all ${tab === 'manual' ? 'border-crimson-600 text-crimson-600 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {t('coa.tabManual', 'Custom Heading & Subheading')}
          </button>
          <button type="button" onClick={() => setTab('templates')} className={`ml-6 pb-2.5 text-xs font-medium border-b-2 transition-all ${tab === 'templates' ? 'border-crimson-600 text-crimson-600 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {t('coa.tabTemplates', 'Templates')}
          </button>
        </div>

        {error && (
          <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <AlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Tab Body */}
        {editingGroup ? (
          <form onSubmit={handleEditGroup} className="p-6 space-y-4">
            <input type="hidden" value={editGroup!.id} name="groupId" />
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('coa.editHeadingGroup', 'Edit Account Heading (Group)')}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs text-slate-600">
                    {t('coa.headingName', 'Heading Name')}{' '}
                    <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <input
                    required
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder={t('coa.headingNamePlaceholder', 'e.g. Current Assets')}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-slate-500"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-600">
                    {t('coa.fieldType', 'Type')}{' '}
                    <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <select
                    value={editGroup!.type}
                    onChange={(e) => setGroupType(e.target.value as AccountType)}
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-slate-500"
                  >
                    <option value="asset">{t('coa.typeAsset', 'Asset')}</option>
                    <option value="liability">{t('coa.typeLiability', 'Liability')}</option>
                    <option value="equity">{t('coa.typeEquity', 'Equity')}</option>
                    <option value="income">{t('coa.typeIncome', 'Income')}</option>
                    <option value="expense">{t('coa.typeExpense', 'Expense')}</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <LiquidButton variant="outline" size="sm" type="button" onClick={() => setEditingGroup(false)} disabled={loading}>
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
              <LiquidButton variant="accent" size="sm" type="submit" disabled={loading}>
                {loading ? t('common.saving', 'Saving…') : t('coa.updateButton', 'Update')}
              </LiquidButton>
            </div>
          </form>
        ) : tab === 'standard' ? (
          <div className="p-6">
            <p className="text-sm text-slate-600 leading-relaxed">
              {t(
                'coa.standardIntro',
                'Initialize a complete standard Chart of Accounts structure tailored for organizations and non-profits, including all core headings:',
              )}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 font-medium">
              {STARTER_GROUPS.map((g) => (
                <div key={g.code} className="flex items-center gap-1.5 rounded bg-slate-50 px-2.5 py-1.5 border border-slate-100">
                  <Check size={12} className="text-emerald-500" />
                  <span>{g.name} ({g.type})</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-slate-400">
              {t(
                'coa.standardIncludes',
                t('coa.stdStructureDesc', 'Includes cash, banks, receivables, payables, expenses, equity, and revenues. Subheadings can be edited or customized anytime.'),
              )}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <LiquidButton variant="outline" size="sm" onClick={onClose} disabled={loading}>
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
              <LiquidButton
                type="button"
                variant="accent"
                size="sm"
                onClick={handleApplyStandard}
                disabled={loading}
                className="gap-1.5"
              >
                {loading
                  ? t('coa.configuring', 'Configuring…')
                  : t('coa.applyStandardStructure', 'Apply Standard Structure')}
              </LiquidButton>
            </div>
          </div>
        ) : tab === 'manual' ? (
          <form onSubmit={handleCreateCustom} className="p-6 space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('coa.step1HeadingGroup', '1. Account Heading (Group)')}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs text-slate-600">
                    {t('coa.headingName', 'Heading Name')}{' '}
                    <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <input
                    required
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder={t('coa.headingNamePlaceholder', 'e.g. Current Assets')}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-slate-500"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-600">
                    {t('coa.fieldType', 'Type')}{' '}
                    <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <select
                    value={groupType}
                    onChange={(e) => setGroupType(e.target.value as AccountType)}
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-slate-500"
                  >
                    <option value="asset">{t('coa.typeAsset', 'Asset')}</option>
                    <option value="liability">{t('coa.typeLiability', 'Liability')}</option>
                    <option value="equity">{t('coa.typeEquity', 'Equity')}</option>
                    <option value="income">{t('coa.typeIncome', 'Income')}</option>
                    <option value="expense">{t('coa.typeExpense', 'Expense')}</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('coa.step2Subheading', '2. Subheading (Account)')}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs text-slate-600">
                    {t('coa.accountName', 'Account Name')}{' '}
                    <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <input
                    required
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    placeholder={t('coa.accountNamePlaceholder', 'e.g. Cash in Hand')}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-slate-500"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-600">{t('coa.fieldCode', 'Code')}</label>
                  <input
                    value={accountCode}
                    onChange={(e) => setAccountCode(e.target.value)}
                    placeholder="1010"
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono outline-none focus:border-slate-500"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <LiquidButton variant="outline" size="sm" type="button" onClick={onClose} disabled={loading}>
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
              <LiquidButton variant="accent" size="sm" type="submit" disabled={loading}>
                {loading ? t('common.saving', 'Saving…') : t('coa.saveAndConfigure', 'Save & Configure')}
              </LiquidButton>
            </div>
          </form>
        ) : tab === 'templates' ? (
          <div className="p-6">
            <p className="text-sm text-slate-600 leading-relaxed">
              {t(
                'coa.templatesIntro',
                t('coa.cloneTemplateDesc', 'Clone a template account to create a new GL account for this tenant. Templates are parent-owned and can be reused across sub-companies.'),
              )}
            </p>

            {/* Template Groups Section */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 mb-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('coa.templateGroups', 'Template Groups')}
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 font-medium">
                {[
                  ['asset', t('trialBalance.typeAssets', 'Assets')],
                  ['liability', t('trialBalance.typeLiabilities', 'Liabilities')],
                  ['equity', t('trialBalance.typeEquity', 'Equity')],
                  ['income', t('trialBalance.typeIncome', 'Income')],
                  ['expense', t('trialBalance.typeExpenses', 'Expenses')],
                ].map(([key, label]) => (
                  <div key={key} className="flex items-center gap-1.5 rounded bg-slate-50 px-2.5 py-1.5 border border-slate-100">
                    <Shield size={12} className="text-crimson-500" />
                    <span>{label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-400">
                {t(
                  'coa.templateGroupsHint',
                  t('coa.templateGroupsDesc', 'Template groups classify template accounts. One group per parent tenant.'),
                )}
              </p>
            </div>

            {/* Template selection */}
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 mb-4 max-h-96 overflow-y-auto">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('coa.myTemplates', 'My Templates')}
              </span>
              <div id="template-groups-list">
                {templateOptions.map((opt, idx) => (
                  <div key={opt.value} className="flex items-center gap-1.5 rounded bg-slate-50 px-2.5 py-1.5 border border-slate-100">
                    <Shield size={12} className="text-crimson-500" />
                    <span>{opt.label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-400">
                {t(
                  'coa.myTemplatesHint',
                  'Templates are scoped to the active parent tenant. Use "Clone from Parent" in the Accounts page to create new accounts from a template.',
                )}
              </p>
            </div>

            {/* Clone from Parent section */}
            <div className="rounded-lg border border-crimson-300 bg-crimson-50 p-3.5 mb-4">
              <Shield size={14} className="text-crimson-400 mr-2" />
              <span className="text-xs font-medium text-crimson-400">
                {t('coa.cloneFromParent', 'Clone from Parent Template')}
              </span>
              <Select
                label={t('coa.selectTemplate', 'Select template')}
                value={selectedTemplateId}
                options={[
                  { label: t('coa.selectTemplatePlaceholder', '— Select a template —'), value: '' },
                  ...templateOptions,
                ]}
                onChange={setSelectedTemplateId}
                disabled={loading}
              />
              <LiquidButton
                variant="outline"
                size="sm"
                type="button"
                onClick={() => alert(t('coa.featureComingSoon', 'Feature coming soon'))}
                disabled={loading}
                className="flex items-center gap-1.5 mt-2"
              >
                {t('coa.createAccount', 'Create Account')}
              </LiquidButton>
              <p className="mt-1 text-xs text-slate-400">
                {t(
                  'coa.createAccountHint',
                  "Creates a new GL account inheriting the template's code/name/type. The account is scoped to this tenant and source_template_account_id is set for auditability.",
                )}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <LiquidButton variant="outline" size="sm" type="button" onClick={onClose} disabled={loading}>
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
              <LiquidButton variant="accent" size="sm" type="submit" disabled={loading}>
                {loading ? t('common.saving', 'Saving…') : t('coa.saveAndConfigure', 'Save & Configure')}
              </LiquidButton>
            </div>
          </div>
        ) : null}

        {/* Template group form (super-admin) */}
        {tenantId && (
          <div className="mt-4 p-3 border-t border-slate-100">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('coa.superAdminAddTemplateGroup', 'Super-admin: Add Template Group')}
            </span>
            <div className="grid grid-cols-3 gap-2 mt-2">
              <input
                placeholder={t('coa.groupNamePlaceholder', 'Group name')}
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-slate-500"
              />
              <select className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-crimson-500">
                <option value="asset">{t('coa.typeAsset', 'Asset')}</option>
                <option value="liability">{t('coa.typeLiability', 'Liability')}</option>
                <option value="equity">{t('coa.typeEquity', 'Equity')}</option>
                <option value="income">{t('coa.typeIncome', 'Income')}</option>
                <option value="expense">{t('coa.typeExpense', 'Expense')}</option>
              </select>
              <LiquidButton
                variant="outline"
                size="sm"
                type="button"
                onClick={() => api('/coa-template-groups', { method: 'POST', immediate: true })}
                disabled={loading}
                className="gap-1.5"
              >
                {t('coa.createButton', 'Create')}
              </LiquidButton>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Simple select component for the modal */
function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { label: string; value: string }[]
  onChange: (v: string) => void; disabled?: boolean
}) {
  return (
    <div className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-slate-500">
      <label className="text-xs text-slate-600 mb-1 block">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded border border-slate-300 px-1 py-1 text-xs outline-none focus:border-crimson-500"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  )
}