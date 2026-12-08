import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { Download, FolderTree, Pencil, Plus, Sparkles, Trash2, Upload } from 'lucide-react'
import { api, getEngine, list, useSyncState } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { activityAccountIds, filterInUseAccounts, type TrialBalanceRow } from '../lib/coaInUse'
import { parseImportFile, validateImportRows, type ValidationError } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import ExportModal from '../components/ExportModal'
import AccountGroupModal from '../components/AccountGroupModal'
import AccountFormModal from '../components/AccountFormModal'
import { pushToast } from '../lib/toast'
import { runSeedSelective } from '../lib/dataOps'
import DataStatus from '../components/DataStatus'
import AccountsTable from '../components/AccountsTable'
import CoaSetupModal from '../components/CoaSetupModal'
import PageGuide from '../components/PageGuide'
import { useT } from '../lib/i18n'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useFiscalYear } from '../lib/fiscalYear'
import { Account, AccountGroup, AccountType, Currency, CURRENCIES, OpeningBalance } from '../lib/types'

const TYPES: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense']
const TYPE_I18N_KEYS: Record<AccountType, string> = {
  asset: 'trialBalance.typeAssets',
  liability: 'trialBalance.typeLiabilities',
  equity: 'trialBalance.typeEquity',
  income: 'trialBalance.typeIncome',
  expense: 'trialBalance.typeExpenses',
}

const emptyForm = {
  name: '',
  code: '',
  type: 'asset' as AccountType,
  class: 'other',
  group: '',
  description: '',
  parent: '',
  currency: 'NPR' as Currency,
}

export default function Accounts() {
  const t = useT()
  const { cacheVersion } = useSyncState()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [groups, setGroups] = useState<AccountGroup[]>([])
  const [openings, setOpenings] = useState<Record<number, number>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [groupToEdit, setGroupToEdit] = useState<AccountGroup | undefined>(undefined)
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[]; rowErrors: ValidationError[] } | null>(null)
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [showCoaSetup, setShowCoaSetup] = useState(false)
  const [seedingCoa, setSeedingCoa] = useState(false)
  const [seedingHeadings, setSeedingHeadings] = useState(false)
  const [view, setView] = useState<'tree' | 'table'>('tree')
  // "Only with balances or activity" view — display-only, persisted per user.
  const [inUseOnly, setInUseOnly] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem('billing.coa.inUseOnly') === '1'
  })
  const [activityIds, setActivityIds] = useState<Set<number> | null>(null)
  const [loadingActivity, setLoadingActivity] = useState(false)

  // Account form modal state
  const [accountFormModal, setAccountFormModal] = useState<{
    isOpen: boolean
    mode: 'create' | 'edit'
    initialData?: Account
  } | null>(null)

// Hierarchy selection state for New / Edit Account form
const [formClass, setFormClass] = useState<AccountType>('asset')
const [formCategory, setFormCategory] = useState<string>('')
const [formGroup, setFormGroup] = useState<string>('')
const [formSubgroup, setFormSubgroup] = useState<string>('')

// Unified modal state for Category/Group/Subgroup create & edit
const [modalState, setModalState] = useState<{
  isOpen: boolean
  mode: 'create' | 'edit'
  level: 'category' | 'group' | 'subgroup'
  parentId?: number | null
  parentName?: string
  initialData?: AccountGroup | Account
  accountType?: AccountType
} | null>(null)

// Class root names for each type (must be before typeLabels useMemo)
const CLASS_ROOT_NAMES: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
}

// Resolve parent id from a group (Payload may return object at depth:1 or raw id)
const groupParentId = (g: AccountGroup): number | null => {
  const p = g.parent
  if (p === null || p === undefined) return null
  return typeof p === 'object' ? p.id : p
}

// Translated label for each account type, with count of categories (level-1 groups) under that type
const typeLabels = useMemo(() => {
  const labels: Record<AccountType, string> = {} as Record<AccountType, string>
  for (const type of TYPES) {
    const label = t(TYPE_I18N_KEYS[type])
    // Find class root
    const classRootName = CLASS_ROOT_NAMES[type]
    const classRoot = groups.find((g) => g.type === type && g.name === classRootName && groupParentId(g) === null)
    // Count categories: groups whose parent is the class root
    const count = classRoot ? groups.filter((g) => g.type === type && groupParentId(g) === classRoot.id).length : 0
    labels[type] = `${label} (${count})`
  }
  return labels
}, [groups, t])

// Derived hierarchy options from loaded account groups

// Resolve group id from an account (Payload may return object at depth:1 or raw id)
const accountGroupId = (a: Account): number | null => {
  const g = a.group
  if (g === null || g === undefined) return null
  return typeof g === 'object' ? g.id : g
}

// Resolve parent id from an account
const accountParentId = (a: Account): number | null => {
  const p = a.parent
  if (p === null || p === undefined) return null
  return typeof p === 'object' ? p.id : p
}

const accountCategories = useMemo(
  () => {
    const classRootName = CLASS_ROOT_NAMES[formClass]
    // Find the class root group (level 0, parent === null)
    const classRoot = groups.find(
      (g) => g.type === formClass && g.name === classRootName && groupParentId(g) === null,
    )
    if (!classRoot) return []
    // Categories are groups whose parent is the class root
    return groups.filter(
      (g) => g.type === formClass && groupParentId(g) === classRoot.id,
    )
  },
  [groups, formClass],
)

// Count of root accounts under each category (matches tree view badge)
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

// Most specific group selected (subgroup > group > category)
// For saving, the parent account is: subgroup > group > category (as fallback)
const selectedGroupId = formCategory ? Number(formCategory) : null

  const fileInputRef = useRef<HTMLInputElement>(null)
  const { selectedYear } = useFiscalYear()

  // Seeding runs server-side, so drop this company's cached collections and
  // pull fresh rows — otherwise the cache-first list keeps showing the
  // pre-seed counts (e.g. "2 of 2 accounts") until its TTL expires.
  const invalidateChartCache = useCallback(async () => {
    if (!tenantId) return
    const engine = getEngine()
    const tenant = String(tenantId)
    await Promise.all([
      engine.invalidate('gl-accounts', tenant),
      engine.invalidate('account-groups', tenant),
      engine.invalidate('tax-types', tenant),
    ])
  }, [tenantId])

  // Headings-only setup: standard headings are owned by this company, and
  // neither accounts, postings, nor opening balances are touched.
  const seedStandardHeadings = async () => {
    if (!tenantId) {
      pushToast(
        'error',
        t('coa.noCompanySelected', 'No company selected'),
        t('coa.selectCompanyForHeadings', 'Select a company before creating account headings.'),
      )
      return
    }
    setSeedingHeadings(true)
    try {
      const res = await runSeedSelective(String(tenantId), ['accountGroups'])
      if (!res.ok) throw new Error(res.error || t('coa.headingSetupFailed', 'Heading setup failed'))
      pushToast(
        'success',
        t('coa.headingsCreated', 'Account headings created'),
        t(
          'coa.headingsCreatedDetail',
          t('accounts.headingsAddedNotice', 'Standard headings were added for this company. Existing accounts and balances were not changed.'),
        ),
      )
      await invalidateChartCache()
      await load()
    } catch (err) {
      pushToast(
        'error',
        t('coa.headingSetupFailed', 'Heading setup failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setSeedingHeadings(false)
    }
  }

  const seedRecommendedCoa = async () => {
    setSeedingCoa(true)
    try {
      const target = tenantId ? String(tenantId) : ''
      if (!target) throw new Error(t('coa.selectCompanyForSeeding', 'Select a company before seeding the chart of accounts.'))
      const res = await runSeedSelective(target, [
        'accountGroups', 'accounts', 'taxTypes', 'parties', 'items', 'vouchers', 'fiscalYears',
      ])
      if (!res.ok) throw new Error(res.error || t('coa.initializationFailed', 'Initialization failed'))
      pushToast(
        'success',
        t('coa.demoDataInitialized', 'Demo Data Initialized'),
        t(
          'coa.demoDataInitializedDetail',
          t('accounts.demoLoadedNotice', 'Groups, accounts, tax types, parties, items, fiscal year, and draft vouchers loaded.'),
        ),
      )
      await invalidateChartCache()
      await load()
    } catch (err) {
      pushToast(
        'error',
        t('coa.initializationFailed', 'Initialization failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setSeedingCoa(false)
    }
  }

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [a, g, o] = await Promise.all([
        list<Account>('gl-accounts', { depth: 0, sort: 'name', ...tenantQuery }),
        list<AccountGroup>('account-groups', { depth: 1, sort: 'name', ...tenantQuery }),
        selectedYear
          ? api<{ docs: OpeningBalance[] }>('/opening-balances/for-year', {
              query: { fiscalYear: String(selectedYear.id), ...tenantQuery },
            })
          : Promise.resolve({ docs: [] }),
      ])
      setAccounts(a.docs)
      setGroups(g.docs)
      const map: Record<number, number> = {}
      for (const b of o.docs || []) {
        const id = typeof b.account === 'object' ? b.account.id : b.account
        map[id] = Number(b.amount || 0)
      }
      setOpenings(map)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('coa.loadAccountsFailed', 'Failed to load accounts'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // reload when the working fiscal year changes — the opening column is FY-scoped
  }, [cacheVersion, tenantId, selectedYear?.id])

  // "In use" = non-zero opening balance or any journal activity. Account
  // activity never changes shape of the data, so it is fetched lazily the
  // first time the user turns the filter on (all-time period, all fiscal
  // years) and cached until the company switches.
  const loadActivityIds = useCallback(async () => {
    const today = new Date().toISOString().slice(0, 10)
    const res = await api<{ docs?: TrialBalanceRow[] }>('/journal-entries/trial-balance', {
      query: { from: '1970-01-01', to: today, limit: 1000 },
    })
    const ids = activityAccountIds(res.docs)
    setActivityIds(ids)
    return ids
  }, [])

  const persistInUseOnly = (next: boolean) => {
    setInUseOnly(next)
    try {
      localStorage.setItem('billing.coa.inUseOnly', next ? '1' : '0')
    } catch {
      /* storage unavailable — filter still works for this session */
    }
  }

  useEffect(() => {
    setActivityIds(null)
  }, [tenantId])

  // Guard with a ref instead of effect cleanup: the effect re-runs when
  // `loadingActivity` flips, and a cleanup-based cancel flag would then stay
  // latched (leaving the toggle disabled forever). The ref survives re-runs
  // while the single in-flight fetch resolves.
  const activityFetchRef = useRef(false)
  useEffect(() => {
    if (!inUseOnly || activityIds !== null || activityFetchRef.current) return
    activityFetchRef.current = true
    setLoadingActivity(true)
    loadActivityIds()
      .catch((err: unknown) => {
        pushToast(
          'error',
          t('coa.loadActivityFailed', 'Could not load account activity'),
          err instanceof Error ? err.message : String(err),
        )
        persistInUseOnly(false)
      })
      .finally(() => {
        activityFetchRef.current = false
        setLoadingActivity(false)
      })
  }, [inUseOnly, activityIds, loadActivityIds])

  // Accounts with balances/activity plus their ancestors, and the headings
  // that still contain them. Never mutates data — only narrows what renders.
  const inUseChart = useMemo(
    () =>
      inUseOnly && activityIds !== null
        ? filterInUseAccounts(accounts, groups, activityIds, openings)
        : null,
    [inUseOnly, activityIds, accounts, groups, openings],
  )

  const openNew = () => {
    setForm(emptyForm)
    setEditing(null)
    setFormClass('asset')
    setFormCategory('')
    setFormGroup('')
    setFormSubgroup('')
    setModalState(null)
    setAccountFormModal({
      isOpen: true,
      mode: 'create',
    })
  }

  const startEdit = (a: Account) => {
    const p = a.parent && typeof a.parent !== 'number' ? (a.parent as Account).id : a.parent
    const groupId = a.group ? (typeof a.group === 'object' ? (a.group as AccountGroup).id : a.group) : undefined
    const selectedGroup = groupId ? groups.find((g) => g.id === groupId) : undefined

    // Walk up the group hierarchy to find category (level 0), group (level 1), subgroup (level 2+)
    let categoryId: string = ''
    let groupHierarchyId: string = ''
    let subgroupId: string = ''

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
          const catId =
            typeof parentGroup.parent === 'number'
              ? parentGroup.parent
              : parentGroup.parent?.id
          const category = catId ? groups.find((g) => g.id === catId) : undefined
          if (category) categoryId = String(category.id)
        }
      } else if (selLevel === 1) {
        groupHierarchyId = String(selectedGroup.id)
        const catId =
          typeof selectedGroup.parent === 'number'
            ? selectedGroup.parent
            : selectedGroup.parent?.id
        const category = catId ? groups.find((g) => g.id === catId) : undefined
        if (category) categoryId = String(category.id)
      } else if (selLevel === 0) {
        categoryId = String(selectedGroup.id)
      }
    }

    setForm({
      name: a.name,
      code: a.code || '',
      type: a.type,
      class: a.class || 'other',
      group: groupId ? String(groupId) : '',
      description: a.description || '',
      parent: p ? String(p) : '',
      currency: a.currency || 'NPR',
    })
    setFormClass(a.type)
    setFormCategory(categoryId)
    setFormGroup(groupHierarchyId)
    setFormSubgroup(subgroupId)
    setEditing(a.id)
    setAccountFormModal({
      isOpen: true,
      mode: 'edit',
      initialData: a,
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleEditGroup = (g: AccountGroup) => {
    setGroupToEdit(g)
    setShowCoaSetup(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const body = {
        name: form.name,
        code: form.code || undefined,
        type: formClass,
        class: form.class,
        group: selectedGroupId,
        currency: form.currency || undefined,
        ...(form.parent ? { parent: Number(form.parent) } : {}),
        ...(tenantId ? { tenant: tenantId } : {}),
      }
      if (editing) {
        await api(`/gl-accounts/${editing}`, { method: 'PATCH', body })
      } else {
        await api('/gl-accounts', { method: 'POST', body })
      }
      setForm(emptyForm)
      setEditing(null)
      setAccountFormModal(null)
      await load()
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : editing
            ? t('coa.updateAccountFailed', 'Failed to update account')
            : t('coa.createAccountFailed', 'Failed to create account'),
      )
    }
    setSaving(false)
  }

  const remove = async (id: number, isGroup = false) => {
    if (!window.confirm(t('confirm.deleteAccount', 'Delete this account?'))) return
    try {
      // The server owns these protections: it rejects deletions of accounts that
      // have children, journal activity, opening balances, document references
      // or a system role. Surface its explanation rather than guessing here.
      // Queued to the offline outbox — flushes on reconnect when offline.
      await api(isGroup ? `/account-groups/${id}` : `/gl-accounts/${id}`, { method: 'DELETE' })
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('coa.deleteAccountFailed', 'Failed to delete account'))
    }
  }

  // Resolve parent id from an account (Payload may return object at depth:1 or raw id)
  const parentIdOf = (a: Account): number | null => {
    const p = a.parent
    if (p === null || p === undefined) return null
    return typeof p === 'object' ? p.id : p
  }

  // Compute depth (level) of an account by walking up the parent chain.
  // Depth 0 = root, Depth 1 = child, Depth 2 = grandchild, etc.
  const accountDepth = useMemo(() => {
    const cache = new Map<number, number>()
    const getDepth = (id: number): number => {
      if (cache.has(id)) return cache.get(id)!
      const a = accounts.find((x) => x.id === id)
      if (!a) return 0
      const p = parentIdOf(a)
      const d = p === null ? 0 : getDepth(p) + 1
      cache.set(id, d)
      return d
    }
    const depths = new Map<number, number>()
    for (const a of accounts) {
      depths.set(a.id, getDepth(a.id))
    }
    return depths
  }, [accounts])

  // All descendant ids of the account being edited — excluded from parent options to prevent cycles
  const descendantIds = useMemo(() => {
    if (editing === null) return new Set<number>()
    const seen = new Set<number>()
    const queue = [editing]
    while (queue.length) {
      const cur = queue.shift()!
      if (seen.has(cur)) continue
      seen.add(cur)
      for (const a of accounts) {
        const p = parentIdOf(a)
        if (p === cur) {
          seen.add(a.id)
          queue.push(a.id)
        }
      }
    }
    seen.delete(editing)
    return seen
  }, [accounts, editing])

  const parentOptions = useMemo(() => {
    if (editing === null) return accounts
    return accounts.filter((a) => a.id !== editing && !descendantIds.has(a.id))
  }, [accounts, editing, descendantIds])
  const handleClassChange = (type: AccountType) => {
    console.log('[Accounts] handleClassChange', { type, currentFormClass: formClass, currentFormCategory: formCategory, currentFormGroup: formGroup, currentFormSubgroup: formSubgroup })
    setFormClass(type)
    setForm((f) => ({ ...f, type }))
    setFormCategory('')
    setFormGroup('')
    setFormSubgroup('')
  }

  const handleCategoryChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    console.log('[Accounts] handleCategoryChange', { selectedValue: e.target.value, formClass, formCategory, formGroup, formSubgroup, groups: groups.filter(g => g.type === formClass).map(g => ({ id: g.id, name: g.name, parent: g.parent, level: g.level, type: g.type })) })
    setFormCategory(e.target.value)
    setFormSubgroup('')
    // Auto-fill the account group with the first group under the chosen category
    const catId = Number(e.target.value)
    const firstGroup = groups.find(
      (g) => (g.level ?? 0) === 1 && g.type === formClass && groupParentId(g) === catId,
    )
    if (firstGroup) {
      setFormGroup(String(firstGroup.id))
    } else {
      setFormGroup('')
    }
  }

  const handleGroupChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    console.log('[Accounts] handleGroupChange', { selectedValue: e.target.value, formClass, formCategory, formGroup, formSubgroup, groups: groups.filter(g => g.type === formClass).map(g => ({ id: g.id, name: g.name, parent: g.parent, level: g.level, type: g.type })) })
    setFormGroup(e.target.value)
    setFormSubgroup('')
    // Auto-fill the account subgroup with the first subgroup under the chosen group
    const grpId = e.target.value ? Number(e.target.value) : null
    const firstSubgroup = grpId
      ? groups.find(
          (g) =>
            (g.level ?? 0) >= 2 && g.type === formClass && groupParentId(g) === grpId,
        )
      : undefined
    if (firstSubgroup) {
      setFormSubgroup(String(firstSubgroup.id))
    }
  }

  const handleSubgroupChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    console.log('[Accounts] handleSubgroupChange', { selectedValue: e.target.value, formClass, formCategory, formGroup, formSubgroup })
    setFormSubgroup(e.target.value)
  }

  // Handle modal success - refresh data and select the created/edited item
  const handleModalSuccess = useCallback(async (data: AccountGroup | Account) => {
    await load()
    // Optionally select the newly created/edited item in the form
    if (modalState?.mode === 'create') {
      if (modalState.level === 'category') {
        setFormCategory(String(data.id))
      } else if (modalState.level === 'group') {
        setFormGroup(String(data.id))
      } else if (modalState.level === 'subgroup') {
        setFormSubgroup(String(data.id))
      }
    }
    setModalState(null)
  }, [load, modalState?.level])

  // Handle Account Form Modal success
  const handleAccountFormSuccess = useCallback(async (data: Account) => {
    await load()
    setAccountFormModal(null)
    pushToast(
      'success',
      `${data.name} ${
        accountFormModal?.mode === 'create'
          ? t('coa.accountCreatedWord', 'created')
          : t('coa.accountUpdatedWord', 'updated')
      }`,
    )
  }, [load, accountFormModal?.mode])

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-900">{t('accounts.title', 'Chart of Accounts')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <LiquidButton
            onClick={() => fileInputRef.current?.click()}
            variant="outline"
            size="sm"
          >
            <Upload size={14} /> {t('import.button', 'Import')}
          </LiquidButton>
          <LiquidButton
            onClick={() => setAiImportOpen(true)}
            variant="outline"
            size="sm"
            title={t('accounts.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
          >
            <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
          </LiquidButton>
          <LiquidButton
            onClick={() => setShowExportModal(true)}
            variant="outline"
            size="sm"
          >
            <Download size={14} /> {t('export.button', 'Export')}
          </LiquidButton>
          <LiquidButton
            onClick={() => setShowCoaSetup(true)}
            variant="outline"
            size="sm"
            title={t('accounts.structureBtnTitle', 'Configure account headings, custom categories, or apply standard structure')}
          >
            <FolderTree size={14} /> {t('accounts.structureHeadings', 'Structure & Headings')}
          </LiquidButton>
          <LiquidButton
            onClick={openNew}
            variant="accent"
            size="sm"
          >
            <Plus size={14} />
            {t('coa.newAccount', 'New account')}
          </LiquidButton>
        </div>
      </div>

      <div className="mt-3">
        <PageGuide
          storageKey="accounts-page"
          title={t('coa.guideTitle', 'Chart of Accounts Guide')}
          description={t(
            'coa.guideDescription',
            'The Chart of Accounts organizes your financial records into 5 standard classes: Assets, Liabilities, Equity, Income, and Expenses. Groups define broad headings, while accounts track double-entry transaction balances.',
          )}
          tips={[
            t(
              'coa.guideTip1',
              'Use Structure & Headings to apply the standard chart structure; sample/demo data is seeded from the Setup wizard or Data Management.',
            ),
            t(
              'coa.guideTip2',
              t('accounts.guideTip1', 'Switch between Tree and Table view to inspect hierarchical account structures.'),
            ),
            t(
              'coa.guideTip3',
              t('accounts.guideTip2', 'Assign default accounts in Settings to enable automated posting for Sales, Purchases, and Receipts.'),
            ),
            t(
              'coa.guideTip4',
              t('accounts.guideTip3', 'Use Excel Import/Export to manage or backup your chart of accounts.'),
            ),
          ]}
        />
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs">
        <span className="text-slate-500">{t('accounts.view', 'View:')}</span>
        <div className="inline-flex rounded-lg border border-slate-300 bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setView('tree')}
            className={`px-3 py-1.5 rounded-l-lg text-sm font-medium transition-colors ${
              view === 'tree'
                ? 'bg-slate-100 text-slate-900 border-r border-slate-200'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t('accounts.viewTree', 'Tree')}
          </button>
          <button
            type="button"
            onClick={() => setView('table')}
            className={`px-3 py-1.5 rounded-r-lg text-sm font-medium transition-colors ${
              view === 'table'
                ? 'bg-slate-100 text-slate-900'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t('accounts.viewTable', 'Table')}
          </button>
        </div>
        <label
          className="ml-1 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-600 shadow-sm"
          title={t(
            'coa.inUseOnlyHint',
            'Show only accounts that have an opening balance or posted journal activity. Display-only — no account is hidden or changed in the database.',
          )}
        >
          <input
            type="checkbox"
            checked={inUseOnly}
            onChange={() => persistInUseOnly(!inUseOnly)}
            disabled={loadingActivity}
            className="h-3.5 w-3.5 rounded border-slate-300 accent-slate-700"
          />
          {t('accounts.inUseOnly', 'Only with balances or activity')}
          {loadingActivity && <span className="text-slate-400">…</span>}
        </label>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.csv,.xlsx,.xls"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          try {
            const parsed = await parseImportFile<Record<string, unknown>>(file, 'gl-accounts')
            const { errors: rowErrors } = validateImportRows(parsed.docs, parsed.collection)
            setImportData({ collection: parsed.collection, docs: parsed.docs, rowErrors })
          } catch (err) {
            pushToast(
              'error',
              t('coa.parseFailed', 'Parse failed'),
              err instanceof Error ? err.message : String(err),
            )
          }
          e.target.value = ''
        }}
      />

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="mt-2">
        <DataStatus />
      </div>

      {loading ? (
        <div className="h-64 flex items-center justify-center text-slate-400 text-sm">
          {t('coa.loadingAccounts', 'Loading accounts…')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <AccountsTable
            accounts={inUseChart ? inUseChart.accounts : accounts}
            groups={inUseChart ? inUseChart.groups : groups}
            openings={openings}
            onEdit={startEdit}
            onEditGroup={handleEditGroup}
            onDelete={remove}
            onConfigureCoa={() => setShowCoaSetup(true)}
            onSeedCoa={seedRecommendedCoa}
            onSeedHeadings={seedStandardHeadings}
            seeding={seedingCoa}
            seedingHeadings={seedingHeadings}
            view={view}
            inUseOnly={!!inUseChart}
            onClearInUseFilter={() => persistInUseOnly(false)}
          />
        </div>
      )}

      <CoaSetupModal
        isOpen={showCoaSetup}
        onClose={() => {
          setShowCoaSetup(false)
          setGroupToEdit(undefined)
        }}
        onEditGroup={handleEditGroup}
        groupToEdit={groupToEdit}
        onSuccess={() => {
          load()
          setGroupToEdit(undefined)
          pushToast('success', t('coa.coaConfigured', 'Chart of Accounts configured successfully'))
        }}
      />

      {showExportModal && (
        <ExportModal
          defaultCollection="gl-accounts"
          onClose={() => setShowExportModal(false)}
        />
      )}

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection="gl-accounts"
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            setAiImportOpen(false)
            load()
          }}
        />
      )}

      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          rowErrors={importData.rowErrors}
          onClose={() => setImportData(null)}
          onImported={() => {
            setImportData(null)
            load()
          }}
        />
      )}

      {/* Account Category/Group/Subgroup Modal */}
      {modalState && (
        <AccountGroupModal
          isOpen={modalState.isOpen}
          onClose={() => setModalState(null)}
          mode={modalState.mode}
          level={modalState.level}
          parentId={modalState.parentId}
          parentName={modalState.parentName}
          accountType={modalState.accountType}
          initialData={modalState.initialData}
          onSuccess={handleModalSuccess}
          tenantId={tenantId}
        />
      )}

      {/* Account Form Modal (New/Edit Account) */}
      {accountFormModal && (
        <AccountFormModal
          isOpen={accountFormModal.isOpen}
          onClose={() => setAccountFormModal(null)}
          mode={accountFormModal.mode}
          initialData={accountFormModal.initialData}
          groups={groups}
          accounts={accounts}
          onSuccess={handleAccountFormSuccess}
          tenantId={tenantId}
          saving={saving}
        />
      )}
    </div>
  )
}