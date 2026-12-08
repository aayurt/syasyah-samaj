import { useEffect, useMemo, useRef } from 'react'
import { Account, AccountGroup, AccountType } from '../lib/types'
import { useT } from '../lib/i18n'

const TYPE_I18N_KEYS: Record<AccountType, string> = {
  asset: 'trialBalance.typeAssets',
  liability: 'trialBalance.typeLiabilities',
  equity: 'trialBalance.typeEquity',
  income: 'trialBalance.typeIncome',
  expense: 'trialBalance.typeExpenses',
}

type AccountClassificationFormProps = {
  accounts: Account[]
  groups: AccountGroup[]
  formClass: AccountType
  formCategory: string
  formGroup: string
  formSubgroup: string
  onClassChange: (type: AccountType) => void
  onCategoryChange: (e: React.ChangeEvent<HTMLSelectElement>) => void
  onGroupChange: (e: React.ChangeEvent<HTMLSelectElement>) => void
  onSubgroupChange: (e: React.ChangeEvent<HTMLSelectElement>) => void
  onAddGroup: () => void
  onAddSubgroup: () => void
  onAddCategory: () => void
  disabled?: boolean
  // Popover state for inline creation
  showAddCategory?: boolean
  setShowAddCategory?: (show: boolean) => void
  newCategoryName?: string
  setNewCategoryName?: (name: string) => void
  onCreateCategory?: () => void
  showAddGroup?: boolean
  setShowAddGroup?: (show: boolean) => void
  newGroupName?: string
  setNewGroupName?: (name: string) => void
  onCreateGroup?: () => void
  showAddSubgroup?: boolean
  setShowAddSubgroup?: (show: boolean) => void
  newSubgroupName?: string
  setNewSubgroupName?: (name: string) => void
  onCreateSubgroup?: () => void
}

function groupParentId(g: AccountGroup): number | null {
  const p = g.parent
  if (p === null || p === undefined) return null
  return typeof p === 'object' ? p.id : p
}

function accountParentId(a: Account): number | null {
  const p = a.parent
  if (p === null || p === undefined) return null
  return typeof p === 'object' ? p.id : p
}

function accountGroupId(a: Account): number | null {
  const g = a.group
  if (g === null || g === undefined) return null
  return typeof g === 'object' ? g.id : g
}

/**
 * Account Classification hierarchy matching the COA tree view:
 *
 *   Assets (Class)
 *     └─ Current Assets (Category = root AccountGroup under class)
 *            └─ Bank Account (Group = root Account under category, no parent)
 *                   └─ Nabil Bank (Subgroup = child Account under group)
 *
 * Counts at each level mirror AccountsTable.tsx tree badges.
 */
export default function AccountClassificationForm({
  accounts,
  groups,
  formClass,
  formCategory,
  formGroup,
  formSubgroup,
  onClassChange,
  onCategoryChange,
  onGroupChange,
  onSubgroupChange,
  onAddGroup,
  onAddSubgroup,
  onAddCategory,
  disabled = false,
  // Popover state for inline creation
  showAddCategory,
  setShowAddCategory,
  newCategoryName,
  setNewCategoryName,
  onCreateCategory,
  showAddGroup,
  setShowAddGroup,
  newGroupName,
  setNewGroupName,
  onCreateGroup,
  showAddSubgroup,
  setShowAddSubgroup,
  newSubgroupName,
  setNewSubgroupName,
  onCreateSubgroup,
}: AccountClassificationFormProps) {
  const trans = useT()

  const classRootNames: Record<AccountType, string> = {
    asset: 'Assets',
    liability: 'Liabilities',
    equity: 'Equity',
    income: 'Income',
    expense: 'Expenses',
  }

  // Root groups under each class (parent = class root) — these are Categories
  const accountCategories = useMemo(() => {
    const classRootName = classRootNames[formClass]
    // Find the class root group
    const classRoot = groups.find((g) => g.type === formClass && g.name === classRootName && groupParentId(g) === null)
    if (!classRoot) return []
    // Categories are groups whose parent is the class root
    const categories = groups.filter((g) => g.type === formClass && groupParentId(g) === classRoot.id)
    return categories
  }, [groups, formClass])

  // Count of root accounts under each category (groupRoots count, matches tree view)
  const categoryChildCounts = useMemo(
    () =>
      Object.fromEntries(
        accountCategories.map((cat) => [
          String(cat.id),
          accounts.filter((a) => {
            const gid = accountGroupId(a)
            const pid = accountParentId(a)
            return gid === cat.id && pid === null
          }).length,
        ]),
      ),
    [accountCategories, accounts],
  )

  // Root accounts under selected category — these are Groups
  const accountGroups = useMemo(
    () =>
      accounts.filter((a) => {
        const gid = accountGroupId(a)
        const pid = accountParentId(a)
        const catId = formCategory ? Number(formCategory) : null
        return gid === catId && pid === null
      }),
    [accounts, formCategory],
  )

  // Count of child accounts under each group (matches tree view child badge)
  const groupChildCounts = useMemo(
    () =>
      Object.fromEntries(
        accountGroups.map((grp) => [
          String(grp.id),
          accounts.filter((a) => accountParentId(a) === grp.id).length,
        ]),
      ),
    [accountGroups, accounts],
  )

  // Child accounts under selected group — these are Subgroups
  const accountSubgroups = useMemo(
    () =>
      accounts.filter((a) => {
        const pid = accountParentId(a)
        const grpId = formGroup ? Number(formGroup) : null
        return pid === grpId
      }),
    [accounts, formGroup],
  )

  // Count of grandchild accounts under each subgroup
  const subgroupChildCounts = useMemo(
    () =>
      Object.fromEntries(
        accountSubgroups.map((sub) => [
          String(sub.id),
          accounts.filter((a) => accountParentId(a) === sub.id).length,
        ]),
      ),
    [accountSubgroups, accounts],
  )

  const TYPES: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense']
  const typeLabel = trans(TYPE_I18N_KEYS[formClass])

  // Popover refs for positioning
  const categoryPopoverRef = useRef<HTMLDivElement>(null)
  const groupPopoverRef = useRef<HTMLDivElement>(null)
  const subgroupPopoverRef = useRef<HTMLDivElement>(null)

  // Close popovers when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (categoryPopoverRef.current && !categoryPopoverRef.current.contains(e.target as Node)) {
        setShowAddCategory?.(false)
      }
      if (groupPopoverRef.current && !groupPopoverRef.current.contains(e.target as Node)) {
        setShowAddGroup?.(false)
      }
      if (subgroupPopoverRef.current && !subgroupPopoverRef.current.contains(e.target as Node)) {
        setShowAddSubgroup?.(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Handle enter key in popover inputs
  const handleCategoryKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onCreateCategory?.()
  }
  const handleCategoryCreateClick = () => {
    onCreateCategory?.()
  }
  const handleGroupKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onCreateGroup?.()
  }
  const handleSubgroupKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onCreateSubgroup?.()
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-4">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {trans('accounts.stepClassification', '1. Account Classification')}
      </h4>

      {/* Account Class — full row */}
      <div className="grid grid-cols-1 gap-3 mb-2">
        <label className="text-sm text-slate-700">
          {trans('accounts.accountClass', 'Account Class *')}
          <select
            value={formClass}
            onChange={(e) => onClassChange(e.target.value as AccountType)}
            disabled={disabled}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
          >
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {trans(TYPE_I18N_KEYS[type])} ({groups.filter((g) => g.type === type && groupParentId(g) === null).length})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Account Category — full row with popover */}
      <div className="grid grid-cols-1 gap-3 mb-2 relative">
        <label className="text-sm text-slate-700">
          {trans('accounts.accountCategory', 'Account Category *')}
          <div className="relative">
            <select
              value={formCategory}
              onChange={(e) => onCategoryChange(e)}
              disabled={disabled || !formClass}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500 pr-10"
            >
              <option value="">{trans('accounts.selectCategory', '— select category —')}</option>
              {accountCategories.length === 0 ? (
                <option value="__no-categories__" disabled>
                  {trans('accounts.noCategoriesYet', 'No')} {typeLabel.toLowerCase()}{' '}
                  {trans('accounts.categoriesYet', 'categories yet')}
                </option>
              ) : (
                accountCategories.map((cat) => (
                  <option key={cat.id} value={String(cat.id)}>
                    {cat.name} ({categoryChildCounts[String(cat.id)] ?? 0})
                  </option>
                ))
              )}
            </select>
            {!disabled && formClass && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowAddCategory?.(true)}
                  className="absolute right-2 top-8 px-2 py-1.5 rounded-md bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {trans('accounts.addShort', '+ Add')}
                </button>
                {showAddCategory && (
                  <div
                    ref={categoryPopoverRef}
                    className="absolute z-50 right-0 mt-1 min-w-[200px] rounded-lg border border-slate-300 bg-white p-2 shadow-lg"
                  >
                    <input
                      type="text"
                      value={newCategoryName || ''}
                      onChange={(e) => setNewCategoryName?.(e.target.value)}
                      onKeyDown={handleCategoryKeyDown}
                      placeholder={trans('accounts.newCategoryName', 'New category name')}
                      autoFocus
                      className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
                    />
                    <div className="flex justify-end gap-1 mt-2">
                      <button
                        type="button"
                        onClick={() => setShowAddCategory?.(false)}
                        className="px-2 py-1 rounded text-xs text-slate-600 hover:bg-slate-100"
                      >
                        {trans('common.cancel', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={handleCategoryCreateClick}
                        disabled={!newCategoryName?.trim()}
                        className="px-2 py-1 rounded bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 disabled:opacity-50"
                      >
                        {trans('accounts.createAction', 'Create')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </label>
      </div>

      {/* Account Group — full row with popover */}
      <div className="grid grid-cols-1 gap-3 mb-2 relative">
        <label className="text-sm text-slate-700">
          {trans('accounts.accountGroup', 'Account Group')}
          <div className="flex flex-col sm:flex-row items-end gap-2 relative">
            <select
              value={formGroup}
              onChange={(e) => { console.log("[AccountClassificationForm] Group changed", { value: e.target.value, formClass, formCategory }); onGroupChange(e); }}
              disabled={disabled || !formCategory}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500 pr-10"
            >
              <option value="">{trans('accounts.selectCategoryFirst', '— select category first —')}</option>
              {accountGroups.length === 0 ? (
                <option value="__no-groups__" disabled>
                  {trans('accounts.noAccountsUnderCategory', 'No accounts under this category')}
                </option>
              ) : (
                accountGroups.map((grp) => (
                  <option key={grp.id} value={String(grp.id)}>
                    {grp.name} ({groupChildCounts[String(grp.id)] ?? 0})
                  </option>
                ))
              )}
            </select>
            {formCategory && !disabled && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowAddGroup?.(true)}
                  className="px-3 py-2 rounded-md bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {trans('accounts.addGroupShort', '+ Add Group')}
                </button>
                {showAddGroup && (
                  <div
                    ref={groupPopoverRef}
                    className="absolute z-50 right-0 mt-1 min-w-[200px] rounded-lg border border-slate-300 bg-white p-2 shadow-lg"
                  >
                    <input
                      type="text"
                      value={newGroupName || ''}
                      onChange={(e) => setNewGroupName?.(e.target.value)}
                      onKeyDown={handleGroupKeyDown}
                      placeholder={trans('accounts.newGroupName', 'New group name')}
                      autoFocus
                      className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
                    />
                    <div className="flex justify-end gap-1 mt-2">
                      <button
                        type="button"
                        onClick={() => setShowAddGroup?.(false)}
                        className="px-2 py-1 rounded text-xs text-slate-600 hover:bg-slate-100"
                      >
                        {trans('common.cancel', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={onCreateGroup}
                        disabled={!newGroupName?.trim()}
                        className="px-2 py-1 rounded bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 disabled:opacity-50"
                      >
                        {trans('accounts.createAction', 'Create')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </label>
      </div>

      {/* Account Subgroup — full row with popover */}
      <div className="grid grid-cols-1 gap-3 relative">
        <label className="text-sm text-slate-700">
          {trans('accounts.accountSubgroup', 'Account Subgroup')}
          <div className="flex flex-col sm:flex-row items-end gap-2 relative">
            <select
              value={formSubgroup}
              onChange={(e) => { console.log("[AccountClassificationForm] Subgroup changed", { value: e.target.value, formClass, formCategory, formGroup }); onSubgroupChange(e); }}
              disabled={disabled || !formGroup}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500 pr-10"
            >
              <option value="">{trans('accounts.selectGroupFirst', '— select group first —')}</option>
              {accountSubgroups.length === 0 ? (
                <option value="__no-subgroups__" disabled>
                  {trans('accounts.noChildAccounts', 'No child accounts under this group')}
                </option>
              ) : (
                accountSubgroups.map((sub) => (
                  <option key={sub.id} value={String(sub.id)}>
                    {sub.name} ({subgroupChildCounts[String(sub.id)] ?? 0})
                  </option>
                ))
              )}
            </select>
            {formGroup && !disabled && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowAddSubgroup?.(true)}
                  className="px-3 py-2 rounded-md bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {trans('accounts.addSubgroupShort', '+ Add Subgroup')}
                </button>
                {showAddSubgroup && (
                  <div
                    ref={subgroupPopoverRef}
                    className="absolute z-50 right-0 mt-1 min-w-[200px] rounded-lg border border-slate-300 bg-white p-2 shadow-lg"
                  >
                    <input
                      type="text"
                      value={newSubgroupName || ''}
                      onChange={(e) => setNewSubgroupName?.(e.target.value)}
                      onKeyDown={handleSubgroupKeyDown}
                      placeholder={trans('accounts.newSubgroupName', 'New subgroup name')}
                      autoFocus
                      className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
                    />
                    <div className="flex justify-end gap-1 mt-2">
                      <button
                        type="button"
                        onClick={() => setShowAddSubgroup?.(false)}
                        className="px-2 py-1 rounded text-xs text-slate-600 hover:bg-slate-100"
                      >
                        {trans('common.cancel', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={onCreateSubgroup}
                        disabled={!newSubgroupName?.trim()}
                        className="px-2 py-1 rounded bg-crimson-600 text-white text-xs font-semibold hover:bg-crimson-700 disabled:opacity-50"
                      >
                        {trans('accounts.createAction', 'Create')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </label>
      </div>
    </section>
  )
}
