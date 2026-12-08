import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { LiquidButton } from './ui/LiquidButton'
import { api } from '../lib/api'
import { pushToast } from '../lib/toast'
import { useT } from '../lib/i18n'
import type { AccountType, AccountGroup, Account } from '../lib/types'

export interface AccountFormModalProps {
  isOpen: boolean
  onClose: () => void
  mode: 'create' | 'edit'
  initialData?: Account
  groups: AccountGroup[]
  accounts: Account[]
  onSuccess?: (data: Account) => void
  tenantId?: string | number
  saving?: boolean
}

const TYPES: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense']

const CLASS_ROOT_NAMES: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
}

const groupParentId = (g: AccountGroup): number | null => {
  const p = g.parent
  if (p === null || p === undefined) return null
  return typeof p === 'object' ? p.id : p
}

export default function AccountFormModal({
  isOpen,
  onClose,
  mode,
  initialData,
  groups,
  accounts,
  onSuccess,
  tenantId,
  saving: externalSaving,
}: AccountFormModalProps) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Form state
  const [formClass, setFormClass] = useState<AccountType>(initialData?.type ?? 'asset')
  const [formCategory, setFormCategory] = useState<string>('')
  const [formGroup, setFormGroup] = useState<string>('')
  const [formSubgroup, setFormSubgroup] = useState<string>('')
  const [name, setName] = useState(initialData?.name ?? '')
  const [code, setCode] = useState(initialData?.code ?? '')
  const [description, setDescription] = useState(initialData?.description ?? '')
  const [openingBalance, setOpeningBalance] = useState(initialData?.openingBalance ?? 0)
  const [active, setActive] = useState(initialData?.active ?? true)
  const [allowManualPosting, setAllowManualPosting] = useState(initialData?.allowManualPosting ?? true)

  // Focus input on open
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
      // Populate form from initialData if editing
      if (mode === 'edit' && initialData) {
        const p = initialData.parent && typeof initialData.parent !== 'number'
          ? (initialData.parent as Account).id
          : initialData.parent
        const groupId = initialData.group
          ? (typeof initialData.group === 'object' ? (initialData.group as AccountGroup).id : initialData.group)
          : undefined
        const selectedGroup = groupId ? groups.find((g) => g.id === groupId) : undefined

        let categoryId = ''
        let groupHierarchyId = ''
        let subgroupId = ''

        if (selectedGroup) {
          const selLevel = selectedGroup.level ?? 0
          if (selLevel >= 2) {
            subgroupId = String(selectedGroup.id)
            const parentId =
              typeof selectedGroup.parent === 'number'
                ? selectedGroup.parent
                : selectedGroup.parent?.id
            const parentGroup = parentId ? groups.find((g) => g.id === parentId) : undefined
            if (parentGroup) {
              groupHierarchyId = String(parentGroup.id)
              const grandParentId =
                typeof parentGroup.parent === 'number'
                  ? parentGroup.parent
                  : parentGroup.parent?.id
              const grandParentGroup = grandParentId ? groups.find((g) => g.id === grandParentId) : undefined
              if (grandParentGroup) {
                categoryId = String(grandParentGroup.id)
              }
            }
          } else if (selLevel === 1) {
            groupHierarchyId = String(selectedGroup.id)
            const parentId =
              typeof selectedGroup.parent === 'number'
                ? selectedGroup.parent
                : selectedGroup.parent?.id
            const parentGroup = parentId ? groups.find((g) => g.id === parentId) : undefined
            if (parentGroup) {
              categoryId = String(parentGroup.id)
            }
          } else {
            categoryId = String(selectedGroup.id)
          }
        }

        setFormCategory(categoryId)
        setFormGroup(groupHierarchyId)
        setFormSubgroup(subgroupId)
      }
    }
  }, [isOpen, mode, initialData, groups])

  // Clean up on close
  useEffect(() => {
    if (!isOpen) {
      setName('')
      setCode('')
      setDescription('')
      setOpeningBalance(0)
      setActive(true)
      setAllowManualPosting(true)
      setError(null)
    }
  }, [isOpen])

  const handleClassChange = (type: AccountType) => {
    setFormClass(type)
    setFormCategory('')
    setFormGroup('')
    setFormSubgroup('')
  }

  const handleCategoryChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value
    setFormCategory(value)
    setFormGroup('')
    setFormSubgroup('')
    if (value) {
      // Auto-fill first root account under category
      const roots = accounts.filter(
        (a) => a.group && typeof a.group !== 'number' && a.group.id === Number(value) && !a.parent
      )
      if (roots.length > 0) {
        setFormGroup(String(roots[0].id))
      }
    }
  }

  const handleGroupChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value
    setFormGroup(value)
    setFormSubgroup('')
    if (value) {
      const children = accounts.filter((a) => a.parent && typeof a.parent !== 'number' && a.parent.id === Number(value))
      if (children.length > 0) {
        setFormSubgroup(String(children[0].id))
      }
    }
  }

  const handleSubgroupChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setFormSubgroup(e.target.value)
  }

  // Compute dropdown options
  const classRoot = groups.find(
    (g) => g.type === formClass && g.name === CLASS_ROOT_NAMES[formClass] && groupParentId(g) === null
  )

  const accountCategories = classRoot
    ? groups.filter((g) => groupParentId(g) === classRoot.id)
    : []

  const categoryChildCounts: Record<string, number> = {}
  accountCategories.forEach((cat) => {
    categoryChildCounts[String(cat.id)] = accounts.filter(
      (a) => a.group && typeof a.group !== 'number' && a.group.id === cat.id && !a.parent
    ).length
  })

  const accountGroups = formCategory
    ? accounts.filter((a) => a.group && typeof a.group !== 'number' && a.group.id === Number(formCategory) && !a.parent)
    : []

  const groupChildCounts: Record<string, number> = {}
  accountGroups.forEach((grp) => {
    groupChildCounts[String(grp.id)] = accounts.filter(
      (a) => a.parent && typeof a.parent !== 'number' && a.parent.id === grp.id
    ).length
  })

  const accountSubgroups = formGroup
    ? accounts.filter((a) => a.parent && typeof a.parent !== 'number' && a.parent.id === Number(formGroup))
    : []

  const subgroupChildCounts: Record<string, number> = {}
  accountSubgroups.forEach((sub) => {
    subgroupChildCounts[String(sub.id)] = accounts.filter(
      (a) => a.parent && typeof a.parent !== 'number' && a.parent.id === sub.id
    ).length
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSaving(true)

    try {
      const parentId =
        formSubgroup || formGroup || (initialData?.parent && typeof initialData.parent !== 'number'
          ? (initialData.parent as Account).id
          : initialData?.parent)

      const body = {
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        type: formClass,
        group: formCategory ? Number(formCategory) : undefined,
        parent: parentId ? Number(parentId) : undefined,
        openingBalance,
        active,
        allowManualPosting,
        ...(tenantId ? { tenant: tenantId } : {}),
      }

      const url = mode === 'create' ? '/gl-accounts' : `/gl-accounts/${initialData?.id}`
      const method = mode === 'create' ? 'POST' : 'PATCH'

      const result = await api(url, { method, body })

      setSaving(false)
      onSuccess?.(result as Account)
    } catch (err) {
      setSaving(false)
      setError(err instanceof Error ? err.message : 'Failed to save account')
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
  }

  if (!isOpen) return null

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-form-modal-title"
    >
      <div
        className="absolute inset-0 bg-black/50 transition-opacity"
        aria-hidden="true"
      />
      <div
        className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white rounded-xl shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="account-form-modal-title" className="text-lg font-semibold text-slate-900">
            {mode === 'create'
              ? t('accounts.newAccount', 'New Account')
              : t('accounts.editAccount', 'Edit Account')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            aria-label={t('common.close', 'Close')}
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <form id="account-form" onSubmit={handleSubmit} className="p-5 space-y-6">
          {/* Section 1: Account Classification */}
          <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('accounts.stepClassification', '1. Account Classification')}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Account Class */}
              <label className="text-sm text-slate-700">
                {t('accounts.accountClass', 'Account Class *')}
                <select
                  value={formClass}
                  onChange={(e) => handleClassChange(e.target.value as AccountType)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                >
                  {TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`accounts.classRoot.${type}`, CLASS_ROOT_NAMES[type])}
                    </option>
                  ))}
                </select>
              </label>

              {/* Account Category (level 0) */}
              <label className="text-sm text-slate-700">
                {t('accounts.accountCategory', 'Account Category *')}
                <div className="flex flex-col sm:flex-row items-end gap-2">
                  <select
                    value={formCategory}
                    onChange={handleCategoryChange}
                    disabled={!formClass}
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">{t('accounts.selectCategory', '— select category —')}</option>
                    {accountCategories.length === 0 ? (
                      <option value="__no-categories__" disabled>
                        {t('accounts.noCategoriesYet', 'No')}{' '}
                        {t(`accounts.classRoot.${formClass}`, CLASS_ROOT_NAMES[formClass]).toLowerCase()}{' '}
                        {t('accounts.categoriesYet', 'categories yet')}
                      </option>
                    ) : (
                      accountCategories.map((cat) => {
                        const childCount = categoryChildCounts[String(cat.id)] ?? 0
                        return (
                          <option key={cat.id} value={String(cat.id)}>
                            {cat.name} ({childCount})
                          </option>
                        )
                      })
                    )}
                  </select>
                  {formClass && (
                    <button
                      type="button"
                      onClick={() => {
                        // Open AccountGroupModal for category
                      }}
                      disabled={externalSaving || !formClass}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50 hover:border-slate-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('accounts.addShort', '+ Add')}
                    </button>
                  )}
                </div>
              </label>

              {/* Account Group (level 1) */}
              <label className="text-sm text-slate-700">
                {t('accounts.accountGroup', 'Account Group')}
                <div className="flex flex-col sm:flex-row items-end gap-2">
                  <select
                    value={formGroup}
                    onChange={handleGroupChange}
                    disabled={!formCategory}
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">{t('accounts.selectCategoryFirst', '— select category first —')}</option>
                    {accountGroups.length === 0 ? (
                      <option value="__no-groups__" disabled>
                        {t('accounts.noGroupsUnderCategory', 'No groups under this category')}
                      </option>
                    ) : (
                      accountGroups.map((grp) => (
                        <option key={grp.id} value={String(grp.id)}>
                          {grp.name} ({groupChildCounts[String(grp.id)] ?? 0})
                        </option>
                      ))
                    )}
                  </select>
                  {formCategory && (
                    <button
                      type="button"
                      onClick={() => {
                        // Open AccountGroupModal for group
                      }}
                      disabled={externalSaving || !formCategory}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50 hover:border-slate-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('accounts.addShort', '+ Add')}
                    </button>
                  )}
                </div>
              </label>

              {/* Account Subgroup (level 2+) */}
              <label className="text-sm text-slate-700">
                {t('accounts.accountSubgroup', 'Account Subgroup')}
                <div className="flex flex-col sm:flex-row items-end gap-2">
                  <select
                    value={formSubgroup}
                    onChange={handleSubgroupChange}
                    disabled={!formGroup}
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">{t('accounts.selectGroupFirst', '— select group first —')}</option>
                    {accountSubgroups.length === 0 ? (
                      <option value="__no-subgroups__" disabled>
                        {t('accounts.noSubgroupsUnderGroup', 'No subgroups under this group')}
                      </option>
                    ) : (
                      accountSubgroups.map((sub) => (
                        <option key={sub.id} value={String(sub.id)}>
                          {sub.name} ({subgroupChildCounts[String(sub.id)] ?? 0})
                        </option>
                      ))
                    )}
                  </select>
                  {formGroup && (
                    <button
                      type="button"
                      onClick={() => {
                        // Open AccountGroupModal for subgroup
                      }}
                      disabled={externalSaving || !formGroup}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50 hover:border-slate-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('accounts.addShort', '+ Add')}
                    </button>
                  )}
                </div>
              </label>
            </div>
          </section>

          {/* Section 2: Account Details */}
          <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('accounts.stepDetails', '2. Account Details')}
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="name" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('accounts.accountName', 'Account Name')} <span className="text-crimson-600">*</span>
                </label>
                <input
                  ref={inputRef}
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={externalSaving || saving}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50"
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="code" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('accounts.codeOptional', 'Code (optional)')}
                </label>
                <input
                  id="code"
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={externalSaving || saving}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50"
                  autoComplete="off"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="description" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('accounts.descriptionOptional', 'Description (optional)')}
                </label>
                <textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  disabled={externalSaving || saving}
                  className="w-full rounded-lg border border-slate-300 px-3 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50 resize-none"
                />
              </div>
            </div>
          </section>

          {/* Section 3: Opening Balance & Options */}
          <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('accounts.stepOpening', '3. Opening Balance & Options')}
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="openingBalance" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('accounts.openingBalance', 'Opening Balance')}
                </label>
                <input
                  id="openingBalance"
                  type="number"
                  step="0.01"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(Number(e.target.value) || 0)}
                  disabled={externalSaving || saving}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50"
                />
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    disabled={externalSaving || saving}
                    className="rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
                  />
                  <span className="text-sm text-slate-700">{t('accounts.active', 'Active')}</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowManualPosting}
                    onChange={(e) => setAllowManualPosting(e.target.checked)}
                    disabled={externalSaving || saving}
                    className="rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
                  />
                  <span className="text-sm text-slate-700">{t('accounts.allowManualPosting', 'Allow Manual Posting')}</span>
                </label>
              </div>
            </div>
          </section>

          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
              {error}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
          <LiquidButton
            type="button"
            onClick={onClose}
            disabled={externalSaving || saving}
            variant="outline"
            size="sm"
          >
            {t('common.cancel', 'Cancel')}
          </LiquidButton>
          <LiquidButton
            type="submit"
            form="account-form"
            disabled={externalSaving || saving}
            size="sm"
            className="bg-slate-900 hover:bg-slate-800"
          >
            {externalSaving || saving
              ? t('common.saving', 'Saving…')
              : mode === 'create'
                ? t('accounts.createAction', 'Create')
                : t('common.save', 'Save')}
          </LiquidButton>
        </div>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}