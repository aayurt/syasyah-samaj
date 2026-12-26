import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import {
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FolderTree,
  GripVertical,
  Hash,
  Heart,
  HelpCircle,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Save,
  ToggleLeft,
  Trash2,
  Unlock,
  Upload,
  Wallet,
  X,
  Type,
  CalendarDays,
  Users,
  ShieldCheck,
  SlidersHorizontal,
  Receipt,
  Boxes,
  Landmark,
  FileCheck2,
  History,
  GitBranch,
} from 'lucide-react'
import { api, fmt, getEngine, protectGlobalsFields, useSyncState } from '../lib/api'
import { authClient, clearCachedSession, isAdminUser, isSuperAdminUser } from '../lib/auth'
import { adToBsString, formatDate } from '../lib/nepaliDate'
import { useCalendar } from '../lib/calendar'
import { useFiscalYear, findOverlappingFiscalYear } from '../lib/fiscalYear'
import ExportModal from '../components/ExportModal'
import ImportPreviewModal from '../components/ImportPreviewModal'
import { parseImportFile } from '../lib/importExport'
import { nextSeriesNumber } from '../lib/numberSeries'
import { useTenant, useTenantQuery } from '../lib/tenant'
import AccountingPolicyPanel from '../components/fixedAssets/AccountingPolicyPanel'
import AssetCategoryManager from '../components/fixedAssets/AssetCategoryManager'
import { pushToast } from '../lib/toast'
import { CURRENCIES } from '../lib/types'
import {
  MODULES,
  TRANSACTIONS,
  TRANSACTION_LABELS,
  MODULE_LABELS,
  withModuleEnabled,
} from '@shared/capabilities'
import {
  COMPANY_ROLES,
  PERMISSION_ACTIONS,
  RESOURCES,
  ROLE_LABELS,
  COMPANY_ROLE_PRESETS,
} from '@shared/permissions'
import { isDefaultNavigationLayout, normaliseNavigationLayout } from '@shared/navigation'
import { SERIES_DOC_TYPE_OPTIONS } from '@shared/transactionCatalog'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import type { Account, AccountGroup, AccountType, BillingSettings, Currency, FiscalYear } from '../lib/types'
import { useLang, useT } from '../lib/i18n'
import { useTooltips } from '../hooks/useTooltips'
import NepaliDateInput from '../components/NepaliDateInput'
import AccountSelect from '../components/AccountSelect'
import SearchSelect from '../components/SearchSelect'
import SwitchOrganisationModal, { type OrganisationOption } from '../components/SwitchOrganisationModal'
import SidebarCustomizer from '../components/SidebarCustomizer'

/* ─── Language toggle ──────────────────────────────────────── */
function LanguageToggle() {
  const { lang, setLang } = useLang()
  const t = useT()
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {(['en', 'ne'] as const).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${lang === l
                ? 'border-crimson-600 bg-crimson-50 ring-1 ring-crimson-600'
                : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
          >
            <div
              className={`flex h-5 w-5 items-center justify-center rounded-full border ${lang === l ? 'border-crimson-600 bg-crimson-600' : 'border-slate-300'
                }`}
            >
              {lang === l && <Check size={12} className="text-white" />}
            </div>
            <div>
              <div className="text-sm font-medium text-slate-900">
                {l === 'en' ? t('lang.english', 'English') : t('lang.nepali', 'नेपाली')}
              </div>
              <div className="text-xs text-slate-400">
                {l === 'en'
                  ? t('lang.english', 'English')
                  : `${t('lang.nepali', 'नेपाली')} (${t('lang.nepaliScript', 'Devanagari')})`}
              </div>
            </div>
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-400">
        {t('hint.langDescription')}{' '}
        <span className="font-medium">{t('hint.langDataStays')}</span> — {t('hint.langOnlyLabels')}
      </p>
    </div>
  )
}

/* ─── Company users panel ─────────────────────────────────── */
function CompanyUsersPanel({
  tenantId,
  t,
}: {
  tenantId: string | null
  t: (key: string, fallback?: string) => string
}) {
  const [users, setUsers] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const reload = () => setReloadToken((token) => token + 1)
    window.addEventListener('billing-users-changed', reload)
    return () => window.removeEventListener('billing-users-changed', reload)
  }, [])

  useEffect(() => {
    if (!tenantId) return
    let cancelled = false
    setLoading(true)
    setFailed(false)
    api<{ docs: any[] }>('/users', { query: { limit: 200, depth: 0 }, immediate: true })
      .then((res) => {
        if (cancelled) return
        const idOf = (v: any) => (v && typeof v === 'object' ? String(v.id) : String(v ?? ''))
        const scoped = (res.docs || []).filter((u) =>
          (u.tenants || []).some((row: any) => idOf(row?.tenant) === String(tenantId)),
        )
        setUsers(scoped)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tenantId, reloadToken])

  if (!tenantId) {
    return <p className="text-sm text-slate-500">{t('settings.selectCompanyFirst', 'Select a company first.')}</p>
  }
  if (loading && users.length === 0) {
    return <p className="text-sm text-slate-500">{t('common.loading', 'Loading…')}</p>
  }
  if (failed) {
    return (
      <p className="text-sm text-slate-500">
        {t('settings.usersUnavailable', 'You do not have permission to list users for this company.')}
      </p>
    )
  }
  if (users.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        {t('settings.noUsers', 'No users are assigned to this company yet.')}
      </p>
    )
  }

  return (
    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
      {users.map((user) => {
        const rows = (user.tenants || []).filter((row: any) => {
          const id = row?.tenant && typeof row.tenant === 'object' ? row.tenant.id : row?.tenant
          return String(id ?? '') === String(tenantId)
        })
        const roles = rows.flatMap((row: any) => row.roles || [])
        return (
          <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <div className="text-sm font-medium text-slate-800">
                {user.name || user.email || `User ${user.id}`}
              </div>
              <div className="text-xs text-slate-500">{user.email}</div>
            </div>
            <div className="flex flex-wrap gap-1">
              {roles.length > 0 ? (
                roles.map((role: string) => (
                  <span
                    key={role}
                    className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                  >
                    {ROLE_LABELS[role] ?? role}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-slate-400">
                  {t('settings.noCompanyRole', 'No company role')}
                </span>
              )}
            </div>
          </div>
        )
      })}
      <div className="px-4 py-3">
        {/* Payload Admin must load as a full document, not through the billing router. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/collections/users" className="text-xs font-medium text-crimson-600 hover:underline">
          {t('settings.manageUsers', 'Manage users and company roles →')}
        </a>
      </div>
    </div>
  )
}

/* ─── Add user dialog ──────────────────────────────────────── */
const NEW_USER_ROLES = COMPANY_ROLES.filter((role) => !role.startsWith('tenant-'))

function AddUserDialog({
  open,
  tenantId,
  t,
  onClose,
}: {
  open: boolean
  tenantId: string | null
  t: (key: string, fallback?: string) => string
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phoneNumber, setPhoneNumber] = useState('')
  const [password, setPassword] = useState('')
  const [roles, setRoles] = useState<string[]>(['data-entry'])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setEmail('')
    setPhoneNumber('')
    setPassword('')
    setRoles(['data-entry'])
    setError('')
    setSaving(false)
    const timer = window.setTimeout(() => nameRef.current?.focus(), 50)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, saving, onClose])

  if (!open) return null

  const toggleRole = (role: string) => {
    setRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    )
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    setError('')
    if (!tenantId) {
      setError(t('settings.selectCompanyFirst', 'Select a company first.'))
      return
    }
    setSaving(true)
    try {
      await api('/company-users', {
        method: 'POST',
        body: { tenantId, name, email, phoneNumber, password, roles },
        // User management writes must reach the server now: a queued outbox
        // create would show success while the login does not yet exist.
        immediate: true,
      })
      window.dispatchEvent(new CustomEvent('billing-users-changed', { detail: { tenantId } }))
      pushToast('success', t('settings.userCreated', 'User created successfully.'))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.userCreateFailed', 'Could not create user.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-user-title"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="add-user-title" className="text-lg font-semibold text-slate-900">
              {t('settings.addUserTitle', 'Add user')}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {t('settings.addUserSubtitle', 'Create a login and give this person access to the active company.')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t('common.close', 'Close')}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 px-5 py-4">
          {error && (
            <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              {t('settings.fullName', 'Full name')}
              <input
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                autoComplete="name"
                className={inputCls}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {t('settings.email', 'Email')}
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="email"
                className={inputCls}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {t('settings.phoneOptional', 'Phone (optional)')}
              <input
                type="tel"
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
                autoComplete="tel"
                className={inputCls}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {t('settings.temporaryPassword', 'Temporary password')}
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                className={inputCls}
              />
              <span className="mt-1 block text-[11px] font-normal text-slate-400">
                {t('settings.passwordHint', 'At least 8 characters. Share it securely; the user can change it later.')}
              </span>
            </label>
          </div>

          <fieldset>
            <legend className="text-xs font-medium text-slate-600">
              {t('settings.companyRoles', 'Company roles')}
            </legend>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {t('settings.companyRolesHint', 'Permissions come from these roles for the active company only.')}
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {NEW_USER_ROLES.map((role) => {
                const preset = COMPANY_ROLE_PRESETS[role]
                return (
                  <label
                    key={role}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 transition-colors ${roles.includes(role) ? 'border-crimson-300 bg-crimson-50' : 'border-slate-200 hover:bg-slate-50'}`}
                  >
                    <input
                      type="checkbox"
                      checked={roles.includes(role)}
                      onChange={() => toggleRole(role)}
                      className="mt-0.5 h-4 w-4 accent-crimson-600"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-800">
                        {ROLE_LABELS[role] ?? role}
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {preset?.description ?? ''}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded px-4 py-1.5 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || roles.length === 0}
              className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? t('settings.creatingUser', 'Creating…') : t('settings.createUser', 'Create user')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function AddUserButton({
  tenantId,
  t,
  className = '',
}: {
  tenantId: string | null
  t: (key: string, fallback?: string) => string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('settings.addUser', 'Add user')}
        className={`inline-flex items-center gap-1.5 rounded-md bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-crimson-700 ${className}`}
      >
        <Plus size={14} />
        {t('settings.add', 'Add')}
      </button>
      <AddUserDialog open={open} tenantId={tenantId} t={t} onClose={() => setOpen(false)} />
    </>
  )
}

/* ─── Donation & membership accounting policy ────────────────
   Mirrors the server BillingSettings.donationPolicy / membershipPolicy
   groups. The wording of every select option matches the server enum so a
   saved value is always one the posting engine understands. */
type DonationPolicyForm = {
  restrictedHandling: 'income' | 'deferred-liability' | 'refundable-advance'
  donatedServicesPolicy: 'memo-only' | 'income-and-expense'
  inKindAssetPolicy: 'capitalise' | 'expense'
  inKindConsumablePolicy: 'inventory' | 'expense'
  donationApprovalEnabled: boolean
  unrestrictedIncomeAccount: string
  restrictedIncomeAccount: string
  deferredLiabilityAccount: string
  refundableAdvanceAccount: string
  inKindAssetCostAccount: string
  inKindExpenseAccount: string
}

type MembershipPolicyForm = {
  deferralPolicy: 'recognise-immediately' | 'defer'
  membershipApprovalEnabled: boolean
  prorateRefunds: boolean
  membershipFeeIncomeAccount: string
  membershipDiscountAccount: string
  deferredMembershipIncomeAccount: string
}

const EMPTY_DONATION_POLICY: DonationPolicyForm = {
  restrictedHandling: 'income',
  donatedServicesPolicy: 'memo-only',
  inKindAssetPolicy: 'capitalise',
  inKindConsumablePolicy: 'expense',
  donationApprovalEnabled: false,
  unrestrictedIncomeAccount: '',
  restrictedIncomeAccount: '',
  deferredLiabilityAccount: '',
  refundableAdvanceAccount: '',
  inKindAssetCostAccount: '',
  inKindExpenseAccount: '',
}

const EMPTY_MEMBERSHIP_POLICY: MembershipPolicyForm = {
  deferralPolicy: 'recognise-immediately',
  membershipApprovalEnabled: false,
  prorateRefunds: false,
  membershipFeeIncomeAccount: '',
  membershipDiscountAccount: '',
  deferredMembershipIncomeAccount: '',
}

/** A relationship field arrives as an id, an {id} object (depth >= 1) or null. */
function relationId(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'object') {
    const id = (value as { id?: number | string }).id
    return id === undefined || id === null ? '' : String(id)
  }
  return String(value)
}

/** Labelled AccountSelect row used by the accounting-policy card. */
function PolicyAccountRow({
  label,
  hint,
  value,
  onChange,
  accounts,
}: {
  label: string
  hint?: string
  value: string
  onChange: (v: string) => void
  accounts: Account[]
}) {
  return (
    <div>
      <span className="block text-sm font-medium text-slate-600">{label}</span>
      <div className="mt-1">
        <AccountSelect accounts={accounts} value={value} onChange={onChange} postingOnly />
      </div>
      {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
    </div>
  )
}

/* ─── Accordion wrapper ────────────────────────────────────── */
function Section({
  title,
  subtitle,
  icon: Icon,
  children,
  hasChanges,
  saved,
  onSave,
  onCancel,
  action,
}: {
  title: string
  subtitle?: string
  icon: React.ElementType
  open?: boolean
  onToggle?: () => void
  children: React.ReactNode
  hasChanges?: boolean
  saved?: boolean
  onSave?: () => void
  onCancel?: () => void
  action?: React.ReactNode
}) {
  const t = useT()
  const navigate = useNavigate()
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
            title={t('settings.backToSettings', 'Back to Settings')}
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex items-center gap-2">
            <Icon size={18} className="text-crimson-600" />
            <div>
              <div className="text-base font-semibold text-slate-800">{title}</div>
              {subtitle && (
                <div className="text-xs text-slate-400">{subtitle}</div>
              )}
            </div>
          </div>
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      <div className="p-4 sm:p-5">
        {children}
        {onSave && (
          <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <div className="mr-auto flex items-center gap-2">
              {saved && <span className="text-sm text-emerald-600">{t('msg.saved')}</span>}
              {hasChanges && !saved && (
                <span className="text-sm text-amber-500">{t('msg.unsaved')}</span>
              )}
            </div>
            {onCancel && hasChanges && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded px-4 py-1.5 text-sm text-slate-500 hover:bg-slate-100"
              >
                {t('common.cancel')}
              </button>
            )}
            <button
              type="button"
              onClick={onSave}
              disabled={!hasChanges}
              className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t('common.save')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/* ─── Constants ────────────────────────────────────────────── */
// Number-series document types come from the canonical catalog in
// src/lib/transactionCatalog.ts (via `@shared`), so Settings offers every
// registered type — including those without a posting flow yet — without a
// second copy of the list drifting out of sync.

const ACCOUNT_FIELDS: { key: keyof BillingSettings; label: string }[] = [
  { key: 'receivableAccount', label: 'Accounts Receivable' },
  { key: 'payableAccount', label: 'Accounts Payable' },
  { key: 'revenueAccount', label: 'Sales Revenue' },
  { key: 'expenseAccount', label: 'Purchases / Expense' },
  { key: 'taxAccount', label: 'Output / Input Tax' },
  { key: 'cashAccount', label: 'Cash' },
  { key: 'bankAccount', label: 'Bank (default)' },
  { key: 'pettyCashAccount', label: 'Petty Cash' },
  { key: 'inventoryAccount', label: 'Inventory' },
  { key: 'cogsAccount', label: 'Cost of Goods Sold' },
  { key: 'returnsAccount', label: 'Sales / Purchase Returns' },
  { key: 'accruedPayableAccount', label: 'Accrued Payables' },
  { key: 'depreciationAccount', label: 'Depreciation Expense' },
  { key: 'accumulatedDepreciationAccount', label: 'Accumulated Depreciation' },
]

const inputCls =
  'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 h-[38px]'

/* ─── Component ────────────────────────────────────────────── */
export default function Settings() {
  const { cacheVersion } = useSyncState()
  const t = useT()
  const [settings, setSettings] = useState<BillingSettings | null>(null)
  const loaded = useRef(false)
  const navigate = useNavigate()
  const { section: activeSection } = useParams<{ section?: string }>()
  const { update: updateCalendar } = useCalendar()
  const { tenantId, tenants, setTenantId, isIllaka } = useTenant()
  const tenantQuery = useTenantQuery()
  const { data: session } = authClient.useSession()
  const userRole = (session?.user as any)?.role as string | undefined
  const isAdmin = isAdminUser(userRole)
  const isSuperAdmin = isSuperAdminUser(userRole)

  // Sub-companies / Ilakas state
  const [subCompanies, setSubCompanies] = useState<any[]>([])
  const [loadingTenants, setLoadingTenants] = useState(false)
  const [tenantModalOpen, setTenantModalOpen] = useState(false)
  const [editingTenant, setEditingTenant] = useState<any | null>(null)
  const [tenantName, setTenantName] = useState('')
  const [tenantCode, setTenantCode] = useState('')
  const [tenantSlug, setTenantSlug] = useState('')
  const [tenantPan, setTenantPan] = useState('')
  const [tenantType, setTenantType] = useState<'central' | 'illaka'>('central')
  const [tenantParentId, setTenantParentId] = useState<string>('')
  const [tenantPhone, setTenantPhone] = useState('')
  const [tenantEmail, setTenantEmail] = useState('')
  const [tenantActive, setTenantActive] = useState(true)
  const [savingTenant, setSavingTenant] = useState(false)
  const [tenantError, setTenantError] = useState('')
  const [multiCompanySaving, setMultiCompanySaving] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  const [switchOrgOpen, setSwitchOrgOpen] = useState(false)
  const [deletingCompanyId, setDeletingCompanyId] = useState<string | null>(null)

  const parentCompanies = useMemo(() => {
    return subCompanies.filter(
      (tn) => tn.type === 'central' || (!tn.parent && tn.code === 'C00') || !tn.parent,
    )
  }, [subCompanies])

  // The company list exists independently of the multi-company flag: a flag can
  // be switched off while several companies are already registered, so the page
  // must show them read-only instead of claiming single-company mode.
  const allCompanies = useMemo(
    () => (subCompanies.length ? subCompanies : tenants),
    [subCompanies, tenants],
  )
  const hasMultipleCompanies = allCompanies.length > 1

  // The non-profit / VAT profile is stored per parent organisation, so the
  // company settings edit the profile of the active company's parent (branches
  // inherit it). Documents read this profile, not a global setting.
  const activeOrgTenant = useMemo(() => {
    const list: any[] = (subCompanies.length ? subCompanies : tenants) || []
    const idOf = (v: any) => (v && typeof v === 'object' ? v.id : v)
    const active = list.find((t: any) => String(t.id) === String(tenantId))
    if (!active) return null
    const parentId = active.parentId ?? idOf(active.parent)
    return (parentId ? list.find((t: any) => String(t.id) === String(parentId)) : active) ?? active
  }, [subCompanies, tenants, tenantId])

  const getChildrenForParent = useCallback(
    (parentId: string | number) => {
      return subCompanies.filter((tn) => {
        const pId = tn.parent
          ? typeof tn.parent === 'object'
            ? String(tn.parent.id)
            : String(tn.parent)
          : null
        return String(pId) === String(parentId)
      })
    },
    [subCompanies],
  )

  const loadSubCompanies = useCallback((fresh = false) => {
    setLoadingTenants(true)
    api<{ docs: any[] }>('/tenants', {
      query: { limit: 100, depth: 0, sort: 'name' },
      // Destructive company actions run server-side immediately; the cached
      // collection list must not be served back or the deleted row stays put.
      immediate: fresh,
    })
      .then((res) => {
        setSubCompanies(res.docs || [])
      })
      .catch(() => { })
      .finally(() => setLoadingTenants(false))
  }, [])

  useEffect(() => {
    if (activeSection === 'company') {
      loadSubCompanies()
    }
  }, [activeSection, loadSubCompanies])

  const openCreateTenant = (parentId?: string | number, defaultType: 'central' | 'illaka' = 'central') => {
    setEditingTenant(null)
    setTenantName('')
    setTenantCode('')
    setTenantSlug('')
    setTenantPan('')
    setTenantType(parentId ? 'illaka' : defaultType)
    setTenantParentId(parentId ? String(parentId) : '')
    setTenantPhone('')
    setTenantEmail('')
    setTenantActive(true)
    setTenantError('')
    setTenantModalOpen(true)
  }

  const openEditTenant = (tDoc: any) => {
    setEditingTenant(tDoc)
    setTenantName(tDoc.name || '')
    setTenantCode(tDoc.code || '')
    setTenantSlug(tDoc.slug || '')
    setTenantPan(tDoc.pan || '')
    setTenantType(tDoc.type || (tDoc.parent ? 'illaka' : 'central'))
    const pId = tDoc.parent
      ? typeof tDoc.parent === 'object'
        ? String(tDoc.parent.id)
        : String(tDoc.parent)
      : ''
    setTenantParentId(pId)
    setTenantPhone(tDoc.contactInfo?.phone || '')
    setTenantEmail(tDoc.contactInfo?.email || '')
    setTenantActive(tDoc.active !== false)
    setTenantError('')
    setTenantModalOpen(true)
  }

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tenantName.trim()) {
      setTenantError('Name is required')
      return
    }

    if (tenantType === 'central') {
      const trimmed = tenantName.trim().toLowerCase()
      const isSameName = editingTenant && editingTenant.name.trim().toLowerCase() === trimmed
      const isDuplicate = !isSameName && tenants.some(
        (t) => (t.type === 'central' || !t.parentId) &&
               (!editingTenant || String(t.id) !== String(editingTenant.id)) &&
               t.name.trim().toLowerCase() === trimmed,
      )
      if (isDuplicate) {
        setTenantError(`A parent company with the name "${tenantName.trim()}" already exists. Parent company names must be unique.`)
        return
      }
    }

    const computedSlug = (tenantSlug.trim() || tenantName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''))
    if (!computedSlug) {
      setTenantError('Slug is required')
      return
    }
    setSavingTenant(true)
    setTenantError('')
    try {
      const payloadBody: any = {
        name: tenantName.trim(),
        code: tenantCode.trim() || undefined,
        slug: computedSlug,
        pan: tenantPan.trim() || undefined,
        type: tenantType,
        parent: tenantType === 'central' ? null : (tenantParentId ? Number(tenantParentId) : null),
        active: tenantActive,
        contactInfo: {
          phone: tenantPhone.trim() || undefined,
          email: tenantEmail.trim() || undefined,
        },
      }
      if (editingTenant) {
        await api(`/tenants/${editingTenant.id}`, { method: 'PATCH', body: payloadBody })
      } else {
        await api('/tenants', { method: 'POST', body: payloadBody })
      }
      setTenantModalOpen(false)
      loadSubCompanies()
      // The tenant list also feeds the header company switcher / tenant
      // context; notify them so a new or renamed company is selectable
      // without a page reload (same contract as the header create flow).
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err: any) {
      setTenantError(err.message || 'Failed to save company / sub-company')
    } finally {
      setSavingTenant(false)
    }
  }

  // Selected section from URL (/settings/:section)

  // ── Calendar state ──
  const [calendarType, setCalendarType] = useState<'AD' | 'BS'>('BS')
  const [dateFormat, setDateFormat] = useState('YYYY-MM-DD')
  const [timeFormat, setTimeFormat] = useState<'12h' | '24h'>('12h')
  const savedCalendar = useRef({ calendarType: 'BS', dateFormat: 'YYYY-MM-DD', timeFormat: '12h' })
  const calDirty =
    calendarType !== savedCalendar.current.calendarType ||
    dateFormat !== savedCalendar.current.dateFormat ||
    timeFormat !== savedCalendar.current.timeFormat
  const [calSaved, setCalSaved] = useState(false)


  // ── Company state ──
  const [companyName, setCompanyName] = useState('')
  const [companyPan, setCompanyPan] = useState('')
  const [companyContact, setCompanyContact] = useState('')
  const [companyEmail, setCompanyEmail] = useState('')
  const [companyAddress, setCompanyAddress] = useState('')
  const [companyLogo, setCompanyLogo] = useState('')
  const [isProfitMaking, setIsProfitMaking] = useState(true)
  const [companyCurrency, setCompanyCurrency] = useState<Currency>('NPR')
  // Company record fields (tenant-level identifiers). Edited in the same form
  // as the profile so there is one "Edit Organisation" surface rather than a
  // profile editor plus a separate tenant-record editor for the same company.
  const [companyCode, setCompanyCode] = useState('')
  const [companySlug, setCompanySlug] = useState('')
  const [companyActive, setCompanyActive] = useState(true)
  const savedCompany = useRef<{ name: string; pan: string; contact: string; email: string; address: string; logo: string; currency: Currency; isProfitMaking: boolean; code: string; slug: string; active: boolean }>({ name: '', pan: '', contact: '', email: '', address: '', logo: '', currency: 'NPR', isProfitMaking: true, code: '', slug: '', active: true })
  const companyDirty =
    companyName !== savedCompany.current.name ||
    companyPan !== savedCompany.current.pan ||
    companyContact !== savedCompany.current.contact ||
    companyEmail !== savedCompany.current.email ||
    companyAddress !== savedCompany.current.address ||
    companyLogo !== savedCompany.current.logo ||
    companyCurrency !== savedCompany.current.currency ||
    isProfitMaking !== savedCompany.current.isProfitMaking ||
    companyCode !== savedCompany.current.code ||
    companySlug !== savedCompany.current.slug ||
    companyActive !== savedCompany.current.active

  // Companies rendered by the Switch Organisation picker. Parent companies are
  // those without a parent reference; everything else nests under its parent.
  const orgOptions = useMemo<OrganisationOption[]>(() => {
    return allCompanies.map((tn: any) => {
      const rawParent = tn.parentId ?? tn.parent
      const parentId = rawParent
        ? typeof rawParent === 'object'
          ? String(rawParent.id)
          : String(rawParent)
        : null
      return {
        id: String(tn.id),
        name: tn.name || '',
        code: tn.code || '',
        type: tn.type === 'central' ? ('central' as const) : ('illaka' as const),
        parentId,
      }
    })
  }, [allCompanies])

  const activeChildren = useMemo(
    () => (activeOrgTenant ? getChildrenForParent(activeOrgTenant.id) : []),
    [activeOrgTenant, getChildrenForParent],
  )

  const activeTenantName = useMemo(() => {
    const found = allCompanies.find((tn: any) => String(tn.id) === String(tenantId))
    return found?.name || ''
  }, [allCompanies, tenantId])

  // Read-only profile values: prefer the parent tenant record (the canonical
  // company profile) and fall back to the globals mirror for legacy data.
  const profileDisplay = useMemo(() => {
    const tenant = activeOrgTenant as any
    const currencyLabel = CURRENCIES.find((c) => c.code === companyCurrency)?.label || companyCurrency || '—'
    return {
      name: tenant?.name || companyName || '—',
      code: tenant?.code || '',
      slug: tenant?.slug || '',
      pan: tenant?.pan || companyPan || '—',
      phone: tenant?.contactInfo?.phone || companyContact || '—',
      email: tenant?.contactInfo?.email || companyEmail || '—',
      address: tenant?.location?.address || companyAddress || '—',
      currencyLabel,
      profitMaking: tenant ? tenant.isNonProfit !== true : isProfitMaking,
      logo: companyLogo,
      isBranch: !!tenant && String(tenant.id) !== String(tenantId),
    }
  }, [
    activeOrgTenant,
    companyName,
    companyPan,
    companyContact,
    companyEmail,
    companyAddress,
    companyCurrency,
    isProfitMaking,
    companyLogo,
    tenantId,
  ])


  // The tenant list can arrive after the global settings load, so keep the
  // profile checkbox in step with the active parent company.
  useEffect(() => {
    if (!activeOrgTenant) return
    const pm = activeOrgTenant.isNonProfit !== true
    setIsProfitMaking(pm)
    savedCompany.current = { ...savedCompany.current, isProfitMaking: pm }
  }, [activeOrgTenant?.id, activeOrgTenant?.isNonProfit])


  // ── Fiscal year state (managed as a list, Manager.io-style) ──
  const {
    years: fiscalYears,
    selectedYear: selectedFiscalYear,
    activeYear: activeFiscalYear,
    selectYear: selectFiscalYear,
    setActiveYearOptimistic,
    loading: fiscalLoading,
    refresh: refreshFiscalYears,
    fyTenantId: fiscalTenantId,
  } = useFiscalYear()
  const [fyModalOpen, setFyModalOpen] = useState(false)
  const [fySaving, setFySaving] = useState(false)
  const [fyEditing, setFyEditing] = useState<number | null>(null)
  const [fyForm, setFyForm] = useState({
    label: '',
    startDate: '',
    endDate: '',
    status: 'open' as 'active' | 'open' | 'closed',
    makeActive: false,
  })
  // Shared confirmation/validation modal for fiscal-year state changes
  // (close / open / set-as-working). Enforces the single-active rule with an
  // explicit warning instead of a raw window.confirm.
  const [fyConfirm, setFyConfirm] = useState<{
    action: 'close' | 'open' | 'working'
    year: FiscalYear
    swap?: FiscalYear
    swapIsWorking?: boolean
  } | null>(null)
  // Inline row editing in the fiscal years table.
  const [fyEditRow, setFyEditRow] = useState<number | null>(null)
  const [fyRowDraft, setFyRowDraft] = useState<{ label: string; startDate: string; endDate: string }>({
    label: '', startDate: '', endDate: '',
  })
  // Reset the form every time the modal opens — the webview survives window
  // close (hide-to-tray) and modal cancels, so stale input must be cleared here.
  const openFyModal = () => {
    setFyForm({ label: '', startDate: '', endDate: '', status: 'active', makeActive: false })
    setFyEditing(null)
    setFyModalOpen(true)
  }
  const openFyEdit = (year: FiscalYear) => {
    setFyForm({
      label: year.label || '',
      startDate: (year.startDate || '').slice(0, 10),
      endDate: (year.endDate || '').slice(0, 10),
      status: year.status === 'closed' ? 'closed' : 'active',
      makeActive: !!year.isActive,
    })
    setFyEditing(year.id)
    setFyModalOpen(true)
  }


  // ── Feature toggles ──
  const [payrollEnabled, setPayrollEnabled] = useState(true)
  const [bankRecEnabled, setBankRecEnabled] = useState(false)
  const [simplifiedInvEnabled, setSimplifiedInvEnabled] = useState(true)
  const [simplifiedInvThreshold, setSimplifiedInvThreshold] = useState('5000')
  const [demoSeedEnabled, setDemoSeedEnabled] = useState(true)
  const [nepaliDigitsEnabled, setNepaliDigitsEnabled] = useState(false)
  const [nepaliWordsOnPrintEnabled, setNepaliWordsOnPrintEnabled] = useState(false)
  const [multiCompanyEnabled, setMultiCompanyEnabled] = useState(false)
  const { setEnabled: setContextTooltips } = useTooltips()
  const [tooltipEnabled, setTooltipEnabled] = useState(() => {
    const stored = localStorage.getItem('ui-tooltips-enabled')
    return stored !== 'false' // default ON
  })
  const savedFeatures = useRef({
    payroll: true,
    bankRec: false,
    simplifiedInv: true,
    threshold: '5000',
    demoSeed: true,
    nepaliDigits: false,
    nepaliWords: false,
    tooltipEnabled: true,
    multiCompany: false,
  })
  const featuresDirty =
    payrollEnabled !== savedFeatures.current.payroll ||
    bankRecEnabled !== savedFeatures.current.bankRec ||
    simplifiedInvEnabled !== savedFeatures.current.simplifiedInv ||
    simplifiedInvThreshold !== savedFeatures.current.threshold ||
    demoSeedEnabled !== savedFeatures.current.demoSeed ||
    nepaliDigitsEnabled !== savedFeatures.current.nepaliDigits ||
    nepaliWordsOnPrintEnabled !== savedFeatures.current.nepaliWords ||
    tooltipEnabled !== savedFeatures.current.tooltipEnabled ||
    multiCompanyEnabled !== savedFeatures.current.multiCompany
  const [featuresSaved, setFeaturesSaved] = useState(false)

  // ── Company configuration (Layers 1–3) ──
  const companyConfiguration = useOptionalCompanyConfiguration()
  // Sidebar layout summary for the settings card: the card is only offered to
  // users who can actually change it for this company.
  const sidebarLayout = normaliseNavigationLayout(companyConfiguration.configuration.navigation)
  const sidebarHiddenSections = sidebarLayout.sections.filter((s) => s.hidden).length
  const sidebarSummary =
    isDefaultNavigationLayout(sidebarLayout)
      ? t('settings.sidebarDefault', 'Default layout')
      : `${sidebarHiddenSections} ${t('settings.sidebarHidden', 'hidden')} · ${sidebarLayout.pinned.length} ${t('sidebar.pinned', 'pinned')}`
  const [moduleDraft, setModuleDraft] = useState<Record<string, boolean>>({})
  const [moduleSaving, setModuleSaving] = useState(false)
  const [transactionDraft, setTransactionDraft] = useState<Record<string, boolean>>({})
  const [transactionSaving, setTransactionSaving] = useState(false)
  const [approvalSaving, setApprovalSaving] = useState(false)
  const [approvalDraft, setApprovalDraft] = useState({
    expenseClaimsRequireApproval: false,
    expenseClaimsThreshold: 0,
  })
  const [roleDraft, setRoleDraft] = useState<Record<string, string[]>>({})
  const [roleSaving, setRoleSaving] = useState(false)
  const [selectedRole, setSelectedRole] = useState<string>('accountant')
  const [selectedResource, setSelectedResource] = useState<string>('sales-invoice')

  useEffect(() => {
    if (companyConfiguration.loading) return
    // BUG-16: use the stored module flags (not availability) so a toggle matches what is saved.
    setModuleDraft(
      Object.fromEntries(MODULES.map((m) => [m.key, !!companyConfiguration.configuration.modules[m.key]])),
    )
    setTransactionDraft(
      Object.fromEntries(
        TRANSACTIONS.map((tr) => [tr.key, companyConfiguration.isTransactionEnabled(tr.key)]),
      ),
    )
    setApprovalDraft(companyConfiguration.configuration.approvalRules)
    setRoleDraft(companyConfiguration.configuration.rolePermissions ?? {})
  }, [companyConfiguration.loading, companyConfiguration.tenantId, companyConfiguration.configuration])

  const moduleDirty = MODULES.some(
    (m) => !!moduleDraft[m.key] !== !!companyConfiguration.configuration.modules[m.key],
  )
  const transactionDirty = TRANSACTIONS.filter((tr) => !tr.hidden).some(
    (tr) => !!transactionDraft[tr.key] !== companyConfiguration.isTransactionEnabled(tr.key),
  )
  const approvalDirty =
    approvalDraft.expenseClaimsRequireApproval !==
      companyConfiguration.configuration.approvalRules.expenseClaimsRequireApproval ||
    Number(approvalDraft.expenseClaimsThreshold) !==
      Number(companyConfiguration.configuration.approvalRules.expenseClaimsThreshold)

  const saveModules = async () => {
    setModuleSaving(true)
    try {
      const stored = companyConfiguration.configuration.modules
      // BUG-16: cascade module dependencies before saving. Turning a module on
      // also turns its dependencies on; turning one off also turns its
      // dependents off. Without this, the server rejects the save with
      // DEPENDENCY_DISABLED.
      const desired: Record<string, boolean> = Object.fromEntries(
        MODULES.map((m) => [m.key, !!(moduleDraft[m.key] ?? stored[m.key])]),
      )
      for (const m of MODULES) {
        if (desired[m.key]) {
          for (const dep of m.dependencies) desired[dep] = true
        } else {
          for (const other of MODULES) {
            if (other.dependencies.includes(m.key)) desired[other.key] = false
          }
        }
      }
      let next = companyConfiguration.configuration
      for (const m of MODULES) {
        if (!!desired[m.key] !== !!stored[m.key]) {
          next = withModuleEnabled(next, m.key, !!desired[m.key])
        }
      }
      await companyConfiguration.saveConfiguration({
        modules: next.modules,
        transactions: next.transactions,
        preset: 'custom',
      })
      setModuleDraft(desired)
      pushToast('success', t('settings.modulesSaved', 'Modules updated for this company'))
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save modules')
    } finally {
      setModuleSaving(false)
    }
  }

  const saveTransactions = async () => {
    setTransactionSaving(true)
    try {
      await companyConfiguration.saveConfiguration({
        transactions: transactionDraft as any,
        preset: 'custom',
      })
      pushToast('success', t('settings.transactionsSaved', 'Transaction types updated'))
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save transaction types')
    } finally {
      setTransactionSaving(false)
    }
  }

  const saveApprovals = async () => {
    setApprovalSaving(true)
    try {
      await companyConfiguration.saveConfiguration({
        approvalRules: {
          expenseClaimsRequireApproval: approvalDraft.expenseClaimsRequireApproval,
          expenseClaimsThreshold: Number(approvalDraft.expenseClaimsThreshold) || 0,
        },
        preset: 'custom',
      })
      pushToast('success', t('settings.approvalsSaved', 'Approval rules updated'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save approval rules')
    } finally {
      setApprovalSaving(false)
    }
  }

  const rolePermissionsFor = (role: string): string[] =>
    roleDraft[role] ?? (COMPANY_ROLE_PRESETS[role]?.permissions ?? [])

  const toggleRolePermission = (role: string, resource: string, action: string) => {
    const current = new Set(rolePermissionsFor(role))
    const pattern = `${resource}:${action}`
    if (current.has(`${resource}:*`)) return
    if (current.has(pattern)) current.delete(pattern)
    else current.add(pattern)
    setRoleDraft((prev) => ({ ...prev, [role]: Array.from(current) }))
  }

  const saveRoles = async () => {
    setRoleSaving(true)
    try {
      // Materialise every role so a company never silently inherits a changed
      // global preset after its first explicit save.
      const next: Record<string, string[]> = {}
      for (const role of COMPANY_ROLES) {
        const list = roleDraft[role] ?? COMPANY_ROLE_PRESETS[role]?.permissions ?? []
        next[role] = Array.from(new Set(list))
      }
      await companyConfiguration.saveConfiguration({ rolePermissions: next, preset: 'custom' })
      setRoleDraft(next)
      pushToast('success', t('settings.rolesSaved', 'Company permissions updated'))
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save permissions')
    } finally {
      setRoleSaving(false)
    }
  }

  const toggleMultiCompany = async () => {
    if (!isSuperAdmin) {
      pushToast('error', 'Only Super Administrators can change the multi-company setting.')
      return
    }
    const nextVal = !multiCompanyEnabled
    setMultiCompanyEnabled(nextVal)
    setMultiCompanySaving(true)
    try {
      await api('/globals/billing-settings', {
        method: 'POST',
        body: { multiCompanyEnabled: nextVal },
      })
      savedFeatures.current.multiCompany = nextVal
      pushToast(
        'success',
        nextVal
          ? 'Multi-Company Mode Enabled'
          : 'Multi-Company Mode Disabled (Single Company: Syasyah Samaj)',
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err: any) {
      setMultiCompanyEnabled(!nextVal)
      pushToast('error', err.message || 'Failed to update multi-company setting')
    } finally {
      setMultiCompanySaving(false)
    }
  }


  // ── Chart of Accounts ──
  const [coaAccounts, setCoaAccounts] = useState<Account[]>([])
  const [coaGroups, setCoaGroups] = useState<AccountGroup[]>([])
  const [coaLoading, setCoaLoading] = useState(false)
  const [coaBalances, setCoaBalances] = useState<Record<number, number>>({})
  const [coaExpanded, setCoaExpanded] = useState<Record<number, boolean>>({})
  const [coaForm, setCoaForm] = useState({ name: '', code: '', type: 'asset' as AccountType, class: 'other', group: '' })
  const [coaSaving, setCoaSaving] = useState(false)
  const [showCoaForm, setShowCoaForm] = useState(false)
  const [coaEditingId, setCoaEditingId] = useState<number | null>(null)
  const [coaExportOpen, setCoaExportOpen] = useState(false)
  const [coaImportData, setCoaImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const coaFileInputRef = useRef<HTMLInputElement>(null)

  const openCoaNew = () => {
    setCoaForm({ name: '', code: '', type: 'asset', class: 'other', group: '' })
    setCoaEditingId(null)
    setShowCoaForm(true)
  }

  const openCoaEdit = (a: Account) => {
    setCoaForm({
      name: a.name,
      code: a.code || '',
      type: a.type,
      class: a.class || 'other',
      group: a.group && typeof a.group === 'object' ? String(a.group.id) : a.group ? String(a.group) : '',
    })
    setCoaEditingId(a.id)
    setShowCoaForm(true)
  }

  // ── Default account assignments (editable) ──
  const [defAccounts, setDefAccounts] = useState<Record<string, string>>({})
  const savedDefAccounts = useRef<Record<string, string>>({})
  const [defAccountOrder, setDefAccountOrder] = useState<string[]>(ACCOUNT_FIELDS.map((f) => f.key))
  const savedDefAccountOrder = useRef<string[]>(ACCOUNT_FIELDS.map((f) => f.key))
  const defAccountsDirty = JSON.stringify(defAccounts) !== JSON.stringify(savedDefAccounts.current) || JSON.stringify(defAccountOrder) !== JSON.stringify(savedDefAccountOrder.current)
  const [defAccountsSaved, setDefAccountsSaved] = useState(false)

  // ── Donation & membership accounting policy ──
  const [donationPolicyForm, setDonationPolicyForm] = useState<DonationPolicyForm>({ ...EMPTY_DONATION_POLICY })
  const savedDonationPolicy = useRef<DonationPolicyForm>({ ...EMPTY_DONATION_POLICY })
  const [membershipPolicyForm, setMembershipPolicyForm] = useState<MembershipPolicyForm>({ ...EMPTY_MEMBERSHIP_POLICY })
  const savedMembershipPolicy = useRef<MembershipPolicyForm>({ ...EMPTY_MEMBERSHIP_POLICY })
  const [policySaved, setPolicySaved] = useState(false)
  const policyDirty =
    JSON.stringify(donationPolicyForm) !== JSON.stringify(savedDonationPolicy.current) ||
    JSON.stringify(membershipPolicyForm) !== JSON.stringify(savedMembershipPolicy.current)

  // ── Doc sequences ──
  // Full series records (docType, prefix, fiscalYearId, name, key, lastNumber, id).
  // Used by the Number Series card for add/edit/delete.
  const [sequences, setSequences] = useState<{
    id: number
    key: string
    name: string
    docType: string
    prefix: string
    fiscalYearId: number | null
    fiscalYearLabel?: string | null
    lastNumber: number
    startNumber: number
    incremental: boolean
    status: 'enabled' | 'disabled'
  }[]>([])
  const [resetKey, setResetKey] = useState('')
  const [resetValue, setResetValue] = useState('')
  const [resetting, setResetting] = useState(false)

  // ── Series form (add/edit modal) ──
  const [seriesModalOpen, setSeriesModalOpen] = useState(false)
  const [seriesEditingId, setSeriesEditingId] = useState<number | null>(null)
  const [seriesSaving, setSeriesSaving] = useState(false)
  const [seriesForm, setSeriesForm] = useState({
    docType: '',
    prefix: '',
    fiscalYearId: '' as string,
    startNumber: '1',
    incremental: true,
    status: 'enabled' as 'enabled' | 'disabled',
  })

  const openSeriesNew = () => {
    setSeriesForm({ docType: '', prefix: '', fiscalYearId: '', startNumber: '1', incremental: true, status: 'enabled' })
    setSeriesEditingId(null)
    setSeriesModalOpen(true)
  }

  const openSeriesEdit = (s: (typeof sequences)[0]) => {
    setSeriesForm({
      docType: s.docType,
      prefix: s.prefix,
      fiscalYearId: s.fiscalYearId ? String(s.fiscalYearId) : '',
      startNumber: String(s.startNumber ?? 1),
      incremental: s.incremental !== false,
      status: s.status === 'disabled' ? 'disabled' : 'enabled',
    })
    setSeriesEditingId(s.id)
    setSeriesModalOpen(true)
  }

  const closeSeriesModal = () => {
    setSeriesModalOpen(false)
    setSeriesEditingId(null)
  }

  const seriesSave = async () => {
    if (!seriesForm.docType) {
      pushToast('error', 'Missing doc type', 'Select a document type for the series.')
      return
    }
    setSeriesSaving(true)
    try {
      const startNumber = Math.max(1, parseInt(seriesForm.startNumber, 10) || 1)
      const body: Record<string, unknown> = {
        docType: seriesForm.docType,
        prefix: seriesForm.prefix || undefined,
        // Series number — the floor automatic numbering may not go below.
        startNumber,
        incremental: seriesForm.incremental,
        status: seriesForm.status,
      }
      if (seriesForm.fiscalYearId) body.fiscalYear = Number(seriesForm.fiscalYearId)

      if (seriesEditingId != null) {
        // ── EDIT ──
        await api(`/doc-sequences/${seriesEditingId}`, { method: 'PATCH', body })
        pushToast('success', 'Series updated', SERIES_DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || seriesForm.docType)
      } else {
        // ── CREATE ──
        await api('/doc-sequences', { method: 'POST', body })
        pushToast('success', 'Series created', SERIES_DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || seriesForm.docType)
      }
      closeSeriesModal()
      await loadSequences()
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', seriesEditingId != null ? 'Failed to update series' : 'Failed to create series', err instanceof Error ? err.message : String(err))
    } finally {
      setSeriesSaving(false)
    }
  }

  // Enable/disable a series in place — the same switch the posting endpoint
  // honours: a disabled series stops issuing automatic numbers.
  const seriesToggleStatus = async (s: (typeof sequences)[0]) => {
    const next = s.status === 'disabled' ? 'enabled' : 'disabled'
    try {
      await api(`/doc-sequences/${s.id}`, { method: 'PATCH', body: { status: next } })
      pushToast(
        'success',
        next === 'disabled' ? 'Series disabled' : 'Series enabled',
        s.name,
      )
      await loadSequences()
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', 'Failed to update series', err instanceof Error ? err.message : String(err))
    }
  }

  const seriesDelete = async (s: (typeof sequences)[0]) => {
    if (s.lastNumber > 0) {
      pushToast('error', 'Cannot delete', 'Documents already posted using this series.')
      return
    }
    if (!window.confirm(`Delete series "${s.name}"? This cannot be undone.`)) return
    try {
      await api(`/doc-sequences/${s.id}`, { method: 'DELETE' })
      pushToast('success', 'Series deleted', s.name)
      await loadSequences()
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err) {
      pushToast('error', 'Failed to delete series', err instanceof Error ? err.message : String(err))
    }
  }

  // ── Error ──
  const [error, setError] = useState('')

  /* ── Load ── */
  const load = async () => {
    try {
      const res = await api<BillingSettings>('/globals/billing-settings', {
        query: { depth: 1 },
      })
      setSettings(res)
      const ct = res.calendarType || 'BS'
      const df = res.dateFormat || 'YYYY-MM-DD'
      const tf = res.timeFormat || '12h'
      setCalendarType(ct)
      setDateFormat(df)
      setTimeFormat(tf)
      savedCalendar.current = { calendarType: ct, dateFormat: df, timeFormat: tf }

      const cn = res.companyName || ''
      const cp = res.companyPan || ''
      const cc = res.companyContact || ''
      const ce = res.companyEmail || ''
      const ca = res.companyAddress || ''
      const cl = res.companyLogo || ''
      const ccy = (res.defaultCurrency === 'NPR' || res.defaultCurrency === 'USD') ? res.defaultCurrency : 'NPR'
      setCompanyName(cn)
      setCompanyPan(cp)
      setCompanyContact(cc)
      setCompanyEmail(ce)
      setCompanyAddress(ca)
      setCompanyLogo(cl)
      setCompanyCurrency(ccy)
      const pm = activeOrgTenant
        ? activeOrgTenant.isNonProfit !== true
        : res.isProfitMaking !== false
      setIsProfitMaking(pm)
      const tCode = activeOrgTenant ? (activeOrgTenant as any).code || '' : ''
      const tSlug = activeOrgTenant ? (activeOrgTenant as any).slug || '' : ''
      const tActive = activeOrgTenant ? (activeOrgTenant as any).active !== false : true
      setCompanyCode(tCode)
      setCompanySlug(tSlug)
      setCompanyActive(tActive)
      savedCompany.current = { name: cn, pan: cp, contact: cc, email: ce, address: ca, logo: cl, currency: ccy, isProfitMaking: pm, code: tCode, slug: tSlug, active: tActive }

      const py = res.payrollEnabled !== false
      const br = res.bankReconciliationEnabled || false
      const si = res.simplifiedInvoiceEnabled !== false
      const st = String(res.simplifiedInvoiceThreshold || 5000)
      const ds = res.demoSeedEnabled !== false
      const nd = !!res.nepaliDigitsEnabled
      const nw = !!res.nepaliWordsOnPrintEnabled
      const tt = res.tooltipEnabled !== false
      const mc = !!res.multiCompanyEnabled
      setPayrollEnabled(py)
      setBankRecEnabled(br)
      setSimplifiedInvEnabled(si)
      setSimplifiedInvThreshold(st)
      setDemoSeedEnabled(ds)
      setNepaliDigitsEnabled(nd)
      setNepaliWordsOnPrintEnabled(nw)
      setTooltipEnabled(tt)
      setMultiCompanyEnabled(mc)
      savedFeatures.current = {
        payroll: py,
        bankRec: br,
        simplifiedInv: si,
        threshold: st,
        demoSeed: ds,
        nepaliDigits: nd,
        nepaliWords: nw,
        tooltipEnabled: tt,
        multiCompany: mc,
      }

      // Default account assignments
      const da: Record<string, string> = {}
      for (const f of ACCOUNT_FIELDS) {
        const v = res[f.key]
        da[f.key] = v && typeof v === 'object' ? String((v as any).id) : v ? String(v) : ''
      }
      setDefAccounts(da)
      savedDefAccounts.current = { ...da }
      // Restore saved order if present
      const savedOrder = res.defAccountOrder as string[] | undefined
      if (savedOrder && Array.isArray(savedOrder)) {
        setDefAccountOrder(savedOrder)
        savedDefAccountOrder.current = [...savedOrder]
      }

      // Donation & membership accounting policy
      const dp = res.donationPolicy
      const donationForm: DonationPolicyForm = {
        restrictedHandling: dp?.restrictedHandling ?? EMPTY_DONATION_POLICY.restrictedHandling,
        donatedServicesPolicy: dp?.donatedServicesPolicy ?? EMPTY_DONATION_POLICY.donatedServicesPolicy,
        inKindAssetPolicy: dp?.inKindAssetPolicy ?? EMPTY_DONATION_POLICY.inKindAssetPolicy,
        inKindConsumablePolicy: dp?.inKindConsumablePolicy ?? EMPTY_DONATION_POLICY.inKindConsumablePolicy,
        donationApprovalEnabled: !!dp?.donationApprovalEnabled,
        unrestrictedIncomeAccount: relationId(dp?.unrestrictedIncomeAccount),
        restrictedIncomeAccount: relationId(dp?.restrictedIncomeAccount),
        deferredLiabilityAccount: relationId(dp?.deferredLiabilityAccount),
        refundableAdvanceAccount: relationId(dp?.refundableAdvanceAccount),
        inKindAssetCostAccount: relationId(dp?.inKindAssetCostAccount),
        inKindExpenseAccount: relationId(dp?.inKindExpenseAccount),
      }
      setDonationPolicyForm(donationForm)
      savedDonationPolicy.current = { ...donationForm }

      const mp = res.membershipPolicy
      const membershipForm: MembershipPolicyForm = {
        deferralPolicy: mp?.deferralPolicy ?? EMPTY_MEMBERSHIP_POLICY.deferralPolicy,
        membershipApprovalEnabled: !!mp?.membershipApprovalEnabled,
        prorateRefunds: !!mp?.prorateRefunds,
        membershipFeeIncomeAccount: relationId(mp?.membershipFeeIncomeAccount),
        membershipDiscountAccount: relationId(mp?.membershipDiscountAccount),
        deferredMembershipIncomeAccount: relationId(mp?.deferredMembershipIncomeAccount),
      }
      setMembershipPolicyForm(membershipForm)
      savedMembershipPolicy.current = { ...membershipForm }

      loaded.current = true
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load settings')
    }
  }

  // Series are company-scoped: the write path (POST /api/sync) rejects edits
  // to another company's series, so listing them here would offer saves that
  // silently never persist. Company-wide series (no tenant) are listed too
  // because numbering falls back to them.
  type SeriesApiDoc = {
    id: number
    key: string
    name: string
    docType: string
    prefix: string
    fiscalYear?: number | { id: number; label?: string | null } | null
    lastNumber: number
    startNumber?: number | null
    incremental?: boolean | null
    status?: 'enabled' | 'disabled' | null
  }
  const loadSequences = async () => {
    try {
      const listQuery = { limit: 100, sort: 'key', depth: 1 } as const
      const requests: Promise<{ docs: SeriesApiDoc[] }>[] = [
        api<{ docs: SeriesApiDoc[] }>('/doc-sequences', {
          query: {
            ...listQuery,
            where: JSON.stringify(
              tenantId == null ? { tenant: { exists: false } } : { tenant: { equals: tenantId } },
            ),
          },
        }),
      ]
      if (tenantId != null) {
        requests.push(
          api<{ docs: SeriesApiDoc[] }>('/doc-sequences', {
            query: { ...listQuery, where: JSON.stringify({ tenant: { exists: false } }) },
          }),
        )
      }
      const responses = await Promise.all(requests)
      const byId = new Map<number, SeriesApiDoc>()
      for (const res of responses) for (const doc of res.docs || []) byId.set(doc.id, doc)
      const docs = [...byId.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      setSequences(
        docs.map((d) => ({
          id: d.id,
          key: d.key,
          name: d.name || d.key,
          docType: d.docType || '',
          prefix: d.prefix || '',
          fiscalYearId: d.fiscalYear && typeof d.fiscalYear === 'object' ? d.fiscalYear.id : typeof d.fiscalYear === 'number' ? d.fiscalYear : null,
          fiscalYearLabel:
            d.fiscalYear && typeof d.fiscalYear === 'object' ? d.fiscalYear.label ?? null : null,
          lastNumber: d.lastNumber,
          startNumber: Number(d.startNumber ?? 1),
          incremental: d.incremental !== false,
          status: d.status === 'disabled' ? 'disabled' : 'enabled',
        })),
      )
    } catch { /* non-critical */ }
  }

  const loadCoa = async () => {
    setCoaLoading(true)
    try {
      const [a, g, b] = await Promise.all([
        api<{ docs: Account[] }>('/gl-accounts', { query: { depth: 1, sort: 'name', limit: 500, ...tenantQuery } }),
        api<{ docs: AccountGroup[] }>('/account-groups', { query: { depth: 0, sort: 'name', limit: 100, ...tenantQuery } }),
        api<{ docs: { account: { id: number }; balance: number }[] }>('/gl-accounts/balances', { query: { depth: 0, limit: 500, ...tenantQuery } }),
      ])
      setCoaAccounts(a.docs || [])
      setCoaGroups(g.docs || [])
      setCoaBalances(Object.fromEntries((b.docs || []).map((x) => [x.account.id, x.balance])))
    } catch { /* non-critical */ } finally { setCoaLoading(false) }
  }

  // Re-read when a background flush changes cached rows (a newly created
  // account/year gets its real server id) so tables never keep stale
  // `local-*` ids. Reads are cache-first, so this is cheap when nothing
  // changed and cannot loop.
  useEffect(() => {
    load()
  }, [])

  // Series are company-scoped — reload them when the active company changes.
  useEffect(() => {
    loadSequences()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId])

  // The COA summary (counts, default-account pickers) is company-scoped.
  useEffect(() => {
    loadCoa()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId])

  // Default groups to expanded once they first load; user collapses persist.
  useEffect(() => {
    if (coaGroups.length === 0) return
    setCoaExpanded((prev) => {
      const next = { ...prev }
      for (const g of coaGroups) if (!(g.id in prev)) next[g.id] = true
      return next
    })
  }, [coaGroups])

  /* ── Persist helpers ── */
  const persistCalendar = () => {
    const body = { calendarType, dateFormat, timeFormat }
    try {
      const cached = JSON.parse(localStorage.getItem('billing.settingsCache') || '{}')
      localStorage.setItem(
        'billing.settingsCache',
        JSON.stringify({ data: { ...(cached.data || {}), ...body }, ts: Date.now() }),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
      updateCalendar({ calendarType, dateFormat, timeFormat })
      protectGlobalsFields(['calendarType', 'dateFormat', 'timeFormat'])
    } catch { /* ignore */ }
    savedCalendar.current = { calendarType, dateFormat, timeFormat }
    setCalSaved(true)
    setTimeout(() => setCalSaved(false), 2000)
    // Fire-and-forget: sync to server in background
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
  }

  const cancelCalendar = () => {
    setCalendarType(savedCalendar.current.calendarType as 'AD' | 'BS')
    setDateFormat(savedCalendar.current.dateFormat)
    setTimeFormat(savedCalendar.current.timeFormat as '12h' | '24h')
  }

  const persistCompany = (): boolean => {
    // BUG-12: the company name is printed on every voucher header. Collapse
    // stray spaces and trim so the header reads cleanly from Company Profile.
    const cleanCompanyName = companyName.trim().replace(/\s+/g, ' ')
    if (!cleanCompanyName) {
      pushToast('error', 'Company name is required', 'Enter the organisation name before saving.')
      return false
    }
    if (cleanCompanyName !== companyName) setCompanyName(cleanCompanyName)
    // Slug drives URL paths; derive it from the name when left blank, matching
    // the company modal's behaviour.
    const computedSlug =
      (companySlug.trim() || cleanCompanyName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || String((activeOrgTenant as any)?.slug || '')
    if (!computedSlug) {
      pushToast('error', 'Slug is required', 'Enter a slug (letters, numbers and dashes).')
      return false
    }
    const profileCode = companyCode.trim().toUpperCase()
    const selfId = String((activeOrgTenant as any)?.id ?? '')
    if (profileCode && tenants.some((t: any) => String(t.id) !== selfId && String(t.code || '').toUpperCase() === profileCode)) {
      pushToast('error', 'Company code already in use', `Another company already uses the code ${profileCode}.`)
      return false
    }
    if (tenants.some((t: any) => String(t.id) !== selfId && String(t.slug || '') === computedSlug)) {
      pushToast('error', 'Slug already in use', `Another company already uses the slug ${computedSlug}.`)
      return false
    }
    const body = { companyName: cleanCompanyName, companyPan, companyContact, companyEmail, companyAddress, companyLogo, defaultCurrency: companyCurrency, isProfitMaking }
    try {
      const cached = JSON.parse(localStorage.getItem('billing.settingsCache') || '{}')
      localStorage.setItem(
        'billing.settingsCache',
        JSON.stringify({ data: { ...(cached.data || {}), ...body }, ts: Date.now() }),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
      protectGlobalsFields(Object.keys(body))
    } catch { /* ignore */ }
    savedCompany.current = {
      name: companyName,
      pan: companyPan,
      contact: companyContact,
      email: companyEmail,
      address: companyAddress,
      logo: companyLogo,
      currency: companyCurrency,
      isProfitMaking,
      code: companyCode,
      slug: companySlug,
      active: companyActive,
    }
    // Fire-and-forget: sync to server in background
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
    // The org profile itself lives on the parent company. Persist it there too
    // so the header company switcher / tenant list agree with this form instead
    // of silently keeping the old name, PAN and contact details.
    if (isSuperAdmin && activeOrgTenant) {
      api(`/tenants/${activeOrgTenant.id}`, {
        method: 'PATCH',
        immediate: true,
        body: {
          name: cleanCompanyName,
          code: profileCode || null,
          slug: computedSlug,
          active: companyActive,
          pan: companyPan.trim(),
          contactInfo: {
            phone: companyContact.trim(),
            email: companyEmail.trim(),
          },
          location: { address: companyAddress.trim() },
          isNonProfit: !isProfitMaking,
        },
      })
        .then(() => {
          window.dispatchEvent(new Event('billing-settings-changed'))
          loadSubCompanies()
        })
        .catch((err: unknown) => {
          pushToast(
            'error',
            t('settings.profileLocalOnly', 'Company profile saved locally, but the company record did not update'),
            err instanceof Error ? err.message : String(err),
          )
        })
    }
    return true
  }

  const cancelCompany = () => {
    const s = savedCompany.current
    setCompanyName(s.name)
    setCompanyPan(s.pan)
    setCompanyContact(s.contact)
    setCompanyEmail(s.email)
    setCompanyAddress(s.address)
    setCompanyLogo(s.logo)
    setCompanyCurrency(s.currency)
    setIsProfitMaking(s.isProfitMaking)
    setCompanyCode(s.code)
    setCompanySlug(s.slug)
    setCompanyActive(s.active)
  }

  const startEditProfile = () => {
    if (!isSuperAdmin) return
    const tenant = activeOrgTenant as any
    const seeded = {
      name: tenant?.name || companyName,
      pan: tenant?.pan || companyPan,
      contact: tenant?.contactInfo?.phone || companyContact,
      email: tenant?.contactInfo?.email || companyEmail,
      address: tenant?.location?.address || companyAddress,
      logo: companyLogo,
      currency: companyCurrency,
      isProfitMaking: tenant ? tenant.isNonProfit !== true : isProfitMaking,
      code: tenant?.code || '',
      slug: tenant?.slug || '',
      active: tenant ? tenant.active !== false : true,
    }
    setCompanyName(seeded.name)
    setCompanyPan(seeded.pan)
    setCompanyContact(seeded.contact)
    setCompanyEmail(seeded.email)
    setCompanyAddress(seeded.address)
    setCompanyLogo(seeded.logo)
    setCompanyCurrency(seeded.currency)
    setIsProfitMaking(seeded.isProfitMaking)
    setCompanyCode(seeded.code)
    setCompanySlug(seeded.slug)
    setCompanyActive(seeded.active)
    savedCompany.current = seeded
    setEditingProfile(true)
  }

  const saveProfile = () => {
    if (persistCompany()) setEditingProfile(false)
  }

  const cancelProfile = () => {
    cancelCompany()
    setEditingProfile(false)
  }

  // Escape closes the organisation editor like any dialog.
  useEffect(() => {
    if (!editingProfile) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelCompany()
        setEditingProfile(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // cancelCompany only reads the saved snapshot refs/state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingProfile])

  const handleSwitchCompany = (nextId: string) => {
    if (!nextId || nextId === String(tenantId)) {
      setSwitchOrgOpen(false)
      return
    }
    // Never keep half-edited profile values around across an organisation switch.
    setEditingProfile(false)
    setSwitchOrgOpen(false)
    setTenantId(nextId)
  }

  /**
   * Delete a sub-company and its books.
   *
   * Role gate (mirrors the server): only central admins (admin / super-admin)
   * can delete. Super-admins may clean up even while multi-company mode is off
   * (the hierarchy is otherwise read-only for them); plain admins only manage
   * companies while multi-company mode is enabled. The company you are working
   * in is never deletable — switch away first.
   *
   * Uses the resumable /data-ops/purge-tenant endpoint rather than a bare
   * DELETE /tenants/:id: it removes the tenant's rows in dependency order,
   * detaches users and only then deletes the tenant itself.
   */
  const canDeleteSubCompany = (sub: any) =>
    Boolean(sub) &&
    String(sub.id) !== String(tenantId) &&
    (isSuperAdmin || (isAdmin && multiCompanyEnabled))

  const handleDeleteSubCompany = async (sub: any) => {
    if (!canDeleteSubCompany(sub)) return
    const id = String(sub.id)
    const label = sub.name || sub.code || `company ${id}`
    const confirmed = window.confirm(
      `Delete "${label}"?\n\nThis permanently removes the sub-company and ALL of its accounting data.\nThis cannot be undone.`,
    )
    if (!confirmed) return

    setDeletingCompanyId(id)
    try {
      // A sub-company created moments ago may still be held in the offline
      // cache under a `local-*` id. The server purge needs the real tenant id;
      // resolve it once the outbox has mapped it.
      let targetId = id
      if (id.startsWith('local-')) {
        const serverId = await getEngine().resolveLocalId(id)
        if (serverId == null) {
          pushToast(
            'error',
            t('settings.subCompanyNotSynced', 'Sub-company not synced yet'),
            t('settings.subCompanyNotSyncedBody', 'It has not reached the server yet. Wait a moment and try deleting it again.'),
          )
          return
        }
        targetId = String(serverId)
      }

      const result = await api<{ ok?: boolean; remaining?: Record<string, number> }>(
        '/data-ops/purge-tenant',
        {
          method: 'POST',
          immediate: true,
          skipToast: true,
          body: { tenant: targetId, confirm: targetId },
        },
      )
      if (result && result.ok === false) {
        pushToast(
          'error',
          t('settings.subCompanyPartlyDeleted', 'Sub-company not fully deleted'),
          t('settings.subCompanyPartlyDeletedBody', 'Some of its data could not be removed. Retry the delete to finish the cleanup.'),
        )
      } else {
        // Drop the deleted tenant from the offline cache under both ids so
        // cache-first lists (header switcher, company picker) cannot resurrect
        // it before their next server pull.
        const engine = getEngine()
        await engine.removeDoc('tenants', id).catch(() => {})
        if (targetId !== id) await engine.removeDoc('tenants', targetId).catch(() => {})
        pushToast('success', 'Sub-company deleted', `"${label}" and its accounting data were removed.`)
      }
      // Refresh both this page's list and the shared tenant context (header
      // switcher, selection gate) so the deleted company disappears everywhere.
      window.dispatchEvent(new Event('billing-settings-changed'))
      loadSubCompanies(true)
    } catch (err) {
      pushToast(
        'error',
        t('settings.deleteFailed', 'Delete failed'),
        err instanceof Error ? err.message : 'The sub-company could not be deleted.',
      )
    } finally {
      setDeletingCompanyId(null)
    }
  }

  // ── Fiscal year actions ──
  // All state-changing actions funnel through a validation modal (fyConfirm)
  // so the single-active rule is surfaced before anything happens.

  const fyClose = (year: FiscalYear) => {
    setFyConfirm({ action: 'close', year })
  }

  const fyReopen = (year: FiscalYear) => {
    // Reopening sets status to open (not active working year unless explicitly set)
    api(`/fiscal-years/${year.id}`, {
      method: 'PATCH',
      immediate: true,
      body: { status: 'open', isActive: false },
    })
      .then(() => {
        pushToast('success', 'Fiscal year reopened', `${year.label} is now open for editing.`)
        void refreshFiscalYears()
      })
      .catch((err) => pushToast('error', 'Failed to reopen year', err instanceof Error ? err.message : String(err)))
  }

  const fySetActive = (year: FiscalYear) => {
    // Only an open or active year may become the working year.
    if (year.status === 'closed') {
      pushToast(
        'error',
        t('settings.cannotSetWorkingYear', 'Cannot set working year'),
        `${year.label} is closed. Only an open fiscal year can be the working year — reopen it first.`,
      )
      return
    }
    fyDoSetWorking(year)
  }

  const fyCloseNow = (year: FiscalYear) => {
    api(`/fiscal-years/${year.id}`, {
      method: 'PATCH',
      immediate: true,
      body: { status: 'closed', isActive: false },
    })
      .then(() => {
        pushToast('success', 'Fiscal year closed', `${year.label} — entries are now read-only.`)
        void refreshFiscalYears()
      })
      .catch((err) => pushToast('error', 'Failed to close year', err instanceof Error ? err.message : String(err)))
  }

  const fyOpenNow = (year: FiscalYear) => {
    api(`/fiscal-years/${year.id}`, {
      method: 'PATCH',
      immediate: true,
      body: { status: 'open', isActive: false },
    })
      .then(() => {
        pushToast('success', 'Fiscal year opened', `${year.label} — entries are editable again.`)
        void refreshFiscalYears()
      })
      .catch((err) => pushToast('error', 'Failed to open year', err instanceof Error ? err.message : String(err)))
  }

  const fyDoSetWorking = (year: FiscalYear) => {
    setActiveYearOptimistic(year.id)
    api(`/fiscal-years/${year.id}`, {
      method: 'PATCH',
      immediate: true,
      body: { isActive: true, status: 'active' },
    })
      .then(async () => {
        // Also point billing-settings at the new working year so numbering
        // and the period freeze follow the selection.
        await api('/globals/billing-settings', {
          method: 'POST',
          immediate: true,
          body: { activeFiscalYear: year.id },
        }).catch(() => { })
        pushToast('success', 'Working year set', `${year.label} is now the active fiscal year.`)
        void refreshFiscalYears()
      })
      .catch((err) => {
        void refreshFiscalYears()
        pushToast('error', 'Failed to set working year', err instanceof Error ? err.message : String(err))
      })
  }

  const fyConfirmGo = async () => {
    if (!fyConfirm) return
    const { action, year, swap } = fyConfirm
    setFyConfirm(null)
    // When opening/setting a year requires closing the currently open one,
    // close that other year first, then perform the requested action.
    if (swap && (action === 'open' || action === 'working')) {
      try {
        await api(`/fiscal-years/${swap.id}`, {
          method: 'PATCH',
          body: { status: 'closed' },
        })
      } catch {
        // best-effort — the action below still runs
      }
    }
    if (action === 'close') fyCloseNow(year)
    else if (action === 'open') fyOpenNow(year)
    else fyDoSetWorking(year)
  }

  const fyDelete = (year: FiscalYear) => {
    // Queued to the offline outbox — flushes on reconnect when offline.
    api(`/fiscal-years/${year.id}`, { method: 'DELETE' })
      .then(() => {
        pushToast('success', 'Fiscal year deleted', String(year.label || year.id))
        void refreshFiscalYears()
      })
      .catch((err) => pushToast('error', 'Failed to delete year', err instanceof Error ? err.message : String(err)))
  }

  // Inline save for a row edited directly in the table.
  const fyRowSave = async (year: FiscalYear) => {
    const d = fyRowDraft
    if (!d.startDate || !d.endDate) {
      pushToast('error', 'Missing dates', 'Both start and end date are required.')
      return
    }
    const overlapsExisting = fiscalYears.some((y) => {
      if (y.id === year.id) return false
      return d.startDate <= (y.endDate ?? '') && (y.startDate ?? '') <= d.endDate
    })
    if (overlapsExisting) {
      pushToast('error', 'Date range overlaps', 'This fiscal year overlaps an existing period. Pick non-overlapping dates.')
      return
    }
    setFySaving(true)
    try {
      await api(`/fiscal-years/${year.id}`, {
        method: 'PATCH',
        body: { label: d.label.trim(), startDate: d.startDate, endDate: d.endDate },
      })
      pushToast('success', 'Fiscal year updated', String(d.label || year.id))
      setFyEditRow(null)
      void refreshFiscalYears()
    } catch (err) {
      pushToast('error', 'Failed to update year', err instanceof Error ? err.message : String(err))
    } finally {
      setFySaving(false)
    }
  }

  const fySave = async () => {
    if (!fyForm.startDate || !fyForm.endDate) {
      pushToast('error', 'Missing dates', 'Both start and end date are required.')
      return
    }
    // Overlap check: new [start,end] must not intersect any existing period.
    const overlapsExisting = fiscalYears.some((y) => {
      if (fyEditing && y.id === fyEditing) return false
      return fyForm.startDate <= (y.endDate ?? '') && (y.startDate ?? '') <= fyForm.endDate
    })
    if (overlapsExisting) {
      pushToast('error', 'Date range overlaps', 'This fiscal year overlaps an existing period. Pick non-overlapping dates.')
      setFySaving(false)
      return
    }
    // A closed year cannot be the working year — override makeActive if so.
    const makeActive = fyForm.status === 'active' && fyForm.makeActive
    setFySaving(true)
    try {
      // Auto-generate a BS label (e.g. "2083-84") from the AD start date when
      // the user left the label blank.
      let label = fyForm.label.trim()
      if (!label && fyForm.startDate) {
        const bs = adToBsString(fyForm.startDate)
        const bsYear = Number(bs.slice(0, 4)) || 0
        if (bsYear) label = `${bsYear}-${String((bsYear + 1) % 100).padStart(2, '0')}`
      }
      const bsYearFromLabel = label ? Number(label.slice(0, 4)) || 0 : 0
      const body: Record<string, unknown> = {
        label: label || undefined,
        startDate: fyForm.startDate,
        endDate: fyForm.endDate,
        status: makeActive ? 'active' : fyForm.status,
        isActive: makeActive,
        bs_year: bsYearFromLabel || undefined,
      }
      if (fyEditing) {
        // ── EDIT ──
        await api(`/fiscal-years/${fyEditing}`, { method: 'PATCH', body })
        if (makeActive) {
          await api('/globals/billing-settings', {
            method: 'POST',
            body: { activeFiscalYear: fyEditing },
          }).catch(() => { })
        }
        pushToast('success', 'Fiscal year updated', fyForm.label || fyForm.startDate)
      } else {
        // ── CREATE ──
        if (fiscalTenantId ?? tenantId) body.tenant = Number(fiscalTenantId ?? tenantId)
        await api('/fiscal-years', { method: 'POST', body })
        pushToast('success', 'Fiscal year created', fyForm.label || fyForm.startDate)
        if (makeActive) {
          const res = await api<{ docs: FiscalYear[] }>('/fiscal-years', {
            query: { limit: 1, depth: 0, sort: '-startDate', where: JSON.stringify({ startDate: { equals: fyForm.startDate } }) },
          })
          const created = res.docs?.[0]
          if (created) {
            await api('/globals/billing-settings', {
              method: 'POST',
              body: { activeFiscalYear: created.id },
            }).catch(() => { })
          }
        }
      }
      setFyModalOpen(false)
      setFyForm({ label: '', startDate: '', endDate: '', status: 'active', makeActive: false })
      setFyEditing(null)
      void refreshFiscalYears()
    } catch (err) {
      pushToast('error', fyEditing ? 'Failed to update fiscal year' : 'Failed to create fiscal year', err instanceof Error ? err.message : String(err))
    } finally {
      setFySaving(false)
    }
  }

  const persistFeatures = () => {
    const body = {
      payrollEnabled,
      bankReconciliationEnabled: bankRecEnabled,
      simplifiedInvoiceEnabled: simplifiedInvEnabled,
      simplifiedInvoiceThreshold: parseFloat(simplifiedInvThreshold) || 5000,
      demoSeedEnabled,
      nepaliDigitsEnabled,
      nepaliWordsOnPrintEnabled,
      tooltipEnabled,
      multiCompanyEnabled: isSuperAdmin ? multiCompanyEnabled : savedFeatures.current.multiCompany,
    }
    try {
      const cached = JSON.parse(localStorage.getItem('billing.settingsCache') || '{}')
      localStorage.setItem(
        'billing.settingsCache',
        JSON.stringify({ data: { ...(cached.data || {}), ...body }, ts: Date.now() }),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
      protectGlobalsFields(Object.keys(body))
    } catch { /* ignore */ }
    savedFeatures.current = {
      payroll: payrollEnabled,
      bankRec: bankRecEnabled,
      simplifiedInv: simplifiedInvEnabled,
      threshold: simplifiedInvThreshold,
      demoSeed: demoSeedEnabled,
      nepaliDigits: nepaliDigitsEnabled,
      nepaliWords: nepaliWordsOnPrintEnabled,
      tooltipEnabled,
      multiCompany: isSuperAdmin ? multiCompanyEnabled : savedFeatures.current.multiCompany,
    }
    setFeaturesSaved(true)
    setTimeout(() => setFeaturesSaved(false), 2000)
    // Fire-and-forget: sync to server in background
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
  }

  const cancelFeatures = () => {
    const s = savedFeatures.current
    setPayrollEnabled(s.payroll)
    setBankRecEnabled(s.bankRec)
    setSimplifiedInvEnabled(s.simplifiedInv)
    setSimplifiedInvThreshold(s.threshold)
    setDemoSeedEnabled(s.demoSeed)
    setNepaliDigitsEnabled(s.nepaliDigits)
    setNepaliWordsOnPrintEnabled(s.nepaliWords)
    setTooltipEnabled(s.tooltipEnabled)
    setMultiCompanyEnabled(s.multiCompany)
  }

  // ── Default account assignments ──
  const persistDefAccounts = () => {
    // Build body with proper types: numbers for relationships, null to clear
    const body: Record<string, unknown> = { defAccountOrder: defAccountOrder }
    for (const f of ACCOUNT_FIELDS) {
      const val = defAccounts[f.key]
      body[f.key] = val ? Number(val) : null
    }
    try {
      const cached = JSON.parse(localStorage.getItem('billing.settingsCache') || '{}')
      localStorage.setItem(
        'billing.settingsCache',
        JSON.stringify({ data: { ...(cached.data || {}), ...body }, ts: Date.now() }),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
      protectGlobalsFields(Object.keys(body))
    } catch { /* ignore */ }
    savedDefAccounts.current = { ...defAccounts }
    savedDefAccountOrder.current = [...defAccountOrder]
    setDefAccountsSaved(true)
    setTimeout(() => setDefAccountsSaved(false), 2000)
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
  }

  const cancelDefAccounts = () => {
    setDefAccounts({ ...savedDefAccounts.current })
    setDefAccountOrder([...savedDefAccountOrder.current])
  }

  // ── Donation & membership accounting policy ──
  // Posts only the two policy groups, and carries the sibling fields this card
  // does not edit so a partial save cannot clear the accountant's other choices.
  const persistPolicy = () => {
    const rel = (v: string) => (v ? Number(v) : null)
    const donationBody = {
      restrictedHandling: donationPolicyForm.restrictedHandling,
      donatedServicesPolicy: donationPolicyForm.donatedServicesPolicy,
      inKindAssetPolicy: donationPolicyForm.inKindAssetPolicy,
      inKindConsumablePolicy: donationPolicyForm.inKindConsumablePolicy,
      donationApprovalEnabled: donationPolicyForm.donationApprovalEnabled,
      unrestrictedIncomeAccount: rel(donationPolicyForm.unrestrictedIncomeAccount),
      restrictedIncomeAccount: rel(donationPolicyForm.restrictedIncomeAccount),
      deferredLiabilityAccount: rel(donationPolicyForm.deferredLiabilityAccount),
      refundableAdvanceAccount: rel(donationPolicyForm.refundableAdvanceAccount),
      inKindAssetCostAccount: rel(donationPolicyForm.inKindAssetCostAccount),
      inKindExpenseAccount: rel(donationPolicyForm.inKindExpenseAccount),
      ...(settings?.donationPolicy?.allowFundOverdraw !== undefined
        ? { allowFundOverdraw: settings.donationPolicy.allowFundOverdraw }
        : {}),
    }
    const membershipBody = {
      deferralPolicy: membershipPolicyForm.deferralPolicy,
      membershipApprovalEnabled: membershipPolicyForm.membershipApprovalEnabled,
      prorateRefunds: membershipPolicyForm.prorateRefunds,
      membershipFeeIncomeAccount: rel(membershipPolicyForm.membershipFeeIncomeAccount),
      membershipDiscountAccount: rel(membershipPolicyForm.membershipDiscountAccount),
      deferredMembershipIncomeAccount: rel(membershipPolicyForm.deferredMembershipIncomeAccount),
    }
    const body: Record<string, unknown> = {
      donationPolicy: donationBody,
      membershipPolicy: membershipBody,
    }
    try {
      const cached = JSON.parse(localStorage.getItem('billing.settingsCache') || '{}')
      const cachedData = (cached.data || {}) as Record<string, unknown>
      localStorage.setItem(
        'billing.settingsCache',
        JSON.stringify({
          data: {
            ...cachedData,
            donationPolicy: { ...((cachedData.donationPolicy as Record<string, unknown>) || {}), ...donationBody },
            membershipPolicy: { ...((cachedData.membershipPolicy as Record<string, unknown>) || {}), ...membershipBody },
          },
          ts: Date.now(),
        }),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
      protectGlobalsFields(['donationPolicy', 'membershipPolicy'])
    } catch { /* ignore */ }
    savedDonationPolicy.current = { ...donationPolicyForm }
    savedMembershipPolicy.current = { ...membershipPolicyForm }
    setPolicySaved(true)
    setTimeout(() => setPolicySaved(false), 2000)
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
  }

  const cancelPolicy = () => {
    setDonationPolicyForm({ ...savedDonationPolicy.current })
    setMembershipPolicyForm({ ...savedMembershipPolicy.current })
  }

  // Accounts the accountant still has to map. Posting engines refuse deferred /
  // restricted / in-kind cases until these are set, so surface the gap here.
  const policyMappingGaps = [
    donationPolicyForm.unrestrictedIncomeAccount,
    donationPolicyForm.restrictedIncomeAccount,
    donationPolicyForm.deferredLiabilityAccount,
    donationPolicyForm.refundableAdvanceAccount,
    donationPolicyForm.inKindAssetCostAccount,
    donationPolicyForm.inKindExpenseAccount,
    membershipPolicyForm.membershipFeeIncomeAccount,
    membershipPolicyForm.membershipDiscountAccount,
    membershipPolicyForm.deferredMembershipIncomeAccount,
  ].filter((v) => !v).length

  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [overIdx, setOverIdx] = useState<number | null>(null)

  const onDragStart = (idx: number) => {
    setDragIdx(idx)
  }

  const onDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault()
    setOverIdx(idx)
  }

  const onDragEnd = () => {
    if (dragIdx !== null && overIdx !== null && dragIdx !== overIdx) {
      setDefAccountOrder((prev) => {
        const next = [...prev]
        const [moved] = next.splice(dragIdx, 1)
        next.splice(overIdx, 0, moved)
        return next
      })
    }
    setDragIdx(null)
    setOverIdx(null)
  }

  const onDragLeave = () => {
    setOverIdx(null)
  }

  // ── Chart of Accounts CRUD ──
  const saveCoaAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    setCoaSaving(true)
    try {
      const body = {
        name: coaForm.name,
        code: coaForm.code || undefined,
        type: coaForm.type,
        class: coaForm.class,
        group: coaForm.group ? Number(coaForm.group) : undefined,
        // Strict tenant isolation: never let the server pick a company.
        ...(tenantId ? { tenant: tenantId } : {}),
      }
      if (coaEditingId != null) {
        await api(`/gl-accounts/${coaEditingId}`, { method: 'PATCH', body })
      } else {
        await api('/gl-accounts', { method: 'POST', body })
      }
      setCoaForm({ name: '', code: '', type: 'asset', class: 'other', group: '' })
      setCoaEditingId(null)
      setShowCoaForm(false)
      await loadCoa()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save account')
    }
    setCoaSaving(false)
  }

  const removeCoaAccount = async (id: number) => {
    if (!window.confirm('Delete this account?')) return
    try {
      await api(`/gl-accounts/${id}`, { method: 'DELETE' })
      await loadCoa()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete account')
    }
  }

  const accountName = (v: BillingSettings[keyof BillingSettings]) =>
    v && typeof v === 'object' ? (v as Account).name : '—'

  // Nested tree: type → group → sub-group → accounts.
  interface CoaGroupNode {
    group: AccountGroup
    children: CoaGroupNode[]
    accounts: Account[]
  }
  const coaTreeFor = (type: AccountType): { roots: CoaGroupNode[]; ungrouped: Account[] } => {
    const accountsByGroup = new Map<number, Account[]>()
    const ungrouped: Account[] = []
    for (const a of coaAccounts) {
      if (a.type !== type) continue
      const gid = a.group && typeof a.group === 'object' ? a.group.id : Number(a.group)
      if (gid && !Number.isNaN(gid)) {
        const arr = accountsByGroup.get(gid) ?? []
        arr.push(a)
        accountsByGroup.set(gid, arr)
      } else {
        ungrouped.push(a)
      }
    }
    const childrenByParent = new Map<number, AccountGroup[]>()
    const roots: AccountGroup[] = []
    for (const g of coaGroups) {
      if (g.type !== type) continue
      const pid = g.parent && typeof g.parent === 'object' ? g.parent.id : Number(g.parent || 0)
      if (pid && !Number.isNaN(pid)) {
        const arr = childrenByParent.get(pid) ?? []
        arr.push(g)
        childrenByParent.set(pid, arr)
      } else {
        roots.push(g)
      }
    }
    const build = (g: AccountGroup): CoaGroupNode => ({
      group: g,
      children: (childrenByParent.get(g.id) ?? [])
        .map(build)
        .sort((x, y) => x.group.name.localeCompare(y.group.name)),
      accounts: (accountsByGroup.get(g.id) ?? []).sort((x, y) => x.name.localeCompare(y.name)),
    })
    ungrouped.sort((x, y) => x.name.localeCompare(y.name))
    return { roots: roots.map(build).sort((x, y) => x.group.name.localeCompare(y.group.name)), ungrouped }
  }

  const countCoaAccounts = (node: CoaGroupNode): number =>
    node.accounts.length + node.children.reduce((n, c) => n + countCoaAccounts(c), 0)

  const toggleCoaGroup = (id: number) => setCoaExpanded((prev) => ({ ...prev, [id]: !prev[id] }))

  /* ── Calendar summary ── */
  const calSummary = `${calendarType} • ${dateFormat} • ${timeFormat === '12h' ? '12h' : '24h'}`

  const settingsCards = [
    {
      id: 'company',
      group: 'company' as const,
      title: t('settings.companyProfile', 'Company Profile'),
      subtitle: companyName || t('hint.company', 'Name, PAN and contact details'),
      icon: Building2,
    },
    {
      id: 'features',
      group: 'company' as const,
      title: t('settings.featuresModules', 'Features & Modules'),
      subtitle: t('settings.featuresModulesSubtitle', 'Turn modules on or off for this company'),
      icon: SlidersHorizontal,
    },
    // Only offered to users who may change the company-wide layout; everyone
    // else still sees the sidebar itself, just not the controls.
    ...(companyConfiguration.canConfigure
      ? [
          {
            id: 'sidebar',
            group: 'company' as const,
            title: t('settings.sidebar', 'Sidebar & Navigation'),
            subtitle: sidebarSummary,
            icon: SlidersHorizontal,
          },
        ]
      : []),
    {
      id: 'transactions',
      group: 'company' as const,
      title: t('settings.transactionTypes', 'Transaction Types'),
      subtitle: t('settings.transactionTypesSubtitle', 'Choose which vouchers and documents exist'),
      icon: Receipt,
    },
    {
      id: 'accounting',
      group: 'company' as const,
      title: t('settings.accountingConfiguration', 'Accounting Configuration'),
      subtitle: t('settings.accountingConfigurationSubtitle', 'Chart of accounts, posting defaults and numbering'),
      icon: FolderTree,
    },
    {
      id: 'donation-membership',
      group: 'company' as const,
      title: t('settings.donationMembershipPolicy', 'Donation & Membership Accounting Policy'),
      subtitle: t('settings.donationMembershipPolicySubtitle', 'Recognition policy and GL mappings for donations, funds and fees'),
      icon: Heart,
    },
    {
      id: 'fiscal',
      group: 'company' as const,
      title: t('settings.fiscalSettings', 'Fiscal Year'),
      subtitle: selectedFiscalYear
        ? `${t('fy.workingYear', 'Working year')}: ${selectedFiscalYear.label || selectedFiscalYear.startDate}${selectedFiscalYear.status === 'closed' ? ` (${t('hint.fyStatusClosed', 'closed')})` : ''}`
        : t('hint.fiscalYears', 'Define and close fiscal years'),
      icon: Wallet,
    },
    {
      id: 'calendar',
      group: 'company' as const,
      title: t('settings.calendar', 'Calendar'),
      subtitle: calSummary,
      icon: Calendar,
    },
    {
      id: 'tax',
      group: 'company' as const,
      title: t('settings.taxBilling', 'Tax & Billing'),
      subtitle: t('settings.taxBillingSubtitle', 'VAT registration, tax types and invoice behaviour'),
      icon: Landmark,
    },
    {
      id: 'inventory',
      group: 'company' as const,
      title: t('settings.inventorySettings', 'Inventory'),
      subtitle: t('settings.inventorySettingsSubtitle', 'Items, stock movements and valuation'),
      icon: Boxes,
    },
    {
      id: 'fixed-assets',
      group: 'company' as const,
      title: t('settings.fixedAssetsSettings', 'Fixed Assets'),
      subtitle: t('settings.fixedAssetsSettingsSubtitle', 'Asset register, depreciation and disposal'),
      icon: Building2,
    },
    {
      id: 'users',
      group: 'access' as const,
      title: t('settings.users', 'Users'),
      subtitle: t('settings.usersSubtitle', 'People with access to this company'),
      icon: Users,
    },
    {
      id: 'roles',
      group: 'access' as const,
      title: t('settings.rolesPermissions', 'Roles & Permissions'),
      subtitle: t('settings.rolesPermissionsSubtitle', 'Granular, company-specific access control'),
      icon: ShieldCheck,
    },
    {
      id: 'approvals',
      group: 'access' as const,
      title: t('settings.approvalWorkflows', 'Approval Workflows'),
      subtitle: t('settings.approvalWorkflowsSubtitle', 'Who must approve expenses and claims'),
      icon: GitBranch,
    },
    {
      id: 'default-accounts',
      group: 'accounting' as const,
      title: t('settings.defaultAccounts', 'Default Accounts'),
      subtitle: t('settings.accountsSubtitle', 'Map GL accounts to posting roles'),
      icon: Wallet,
    },
    {
      id: 'coa',
      group: 'accounting' as const,
      title: t('settings.chartOfAccounts', 'Chart of Accounts'),
      subtitle: t('settings.coaSummary', '{a} accounts · {g} groups')
        .replace('{a}', String(coaAccounts.length))
        .replace('{g}', String(coaGroups.length)),
      icon: FolderTree,
    },
    {
      id: 'sequences',
      group: 'accounting' as const,
      title: t('settings.numberSeries', 'Number Series'),
      subtitle: sequences.length
        ? t('settings.seriesCount', '{n} series').replace('{n}', String(sequences.length))
        : t('settings.noSeriesYet', 'No series yet'),
      icon: Hash,
    },
    {
      id: 'language',
      group: 'personal' as const,
      title: t('settings.language', 'Language'),
      subtitle: 'English / नेपाली',
      icon: Type,
    },
    {
      id: 'account',
      group: 'personal' as const,
      title: t('settings.myAccount', 'My Account'),
      subtitle: t('settings.tutorialAndSignOut', 'Tutorial & sign out'),
      icon: HelpCircle,
    },
  ]

  // Root view grouping: company configuration, then access management, then
  // personal/system preferences. Accounting details live beneath the
  // Accounting Configuration landing card.
  const settingsGroups = [
    {
      id: 'company' as const,
      title: t('settings.groups.companyConfig', 'Company Configuration'),
      description: t('settings.groups.companyConfigDesc', 'Company identity, modules, transactions and accounting rules.'),
    },
    {
      id: 'access' as const,
      title: t('settings.groups.access', 'Access Management'),
      description: t('settings.groups.accessDesc', 'Users, company roles, permissions and approval rules.'),
    },
    {
      id: 'accounting' as const,
      title: t('settings.groups.accountingConfig', 'Accounting Configuration'),
      description: t('settings.groups.accountingConfigDesc', 'Chart of accounts, default posting accounts and document numbering.'),
    },
    {
      id: 'personal' as const,
      title: t('settings.groups.personal', 'System & Personal'),
      description: t('settings.groups.personalDesc', 'Your language, account, help and audit history.'),
    },
  ]

  return (
    <div data-tour="settings" className="w-full space-y-4 p-4">
      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {/* ── Settings Grid (Root view) ── */}
      {!activeSection && (
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('settings.pageTitle')}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('settings.pageSubtitle', 'Manage organization preferences, ledger defaults, and system configuration.')}
          </p>
          {settingsGroups.map((group) => (
            <section key={group.id} className="mt-6">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {group.title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">{group.description}</p>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                {settingsCards
                  .filter((card) => card.group === group.id)
                  .map((card) => {
                    const Icon = card.icon
                    return (
                      <div
                        key={card.id}
                        className="group relative flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:border-crimson-300 hover:shadow-md"
                      >
                        <Link
                          to={`/settings/${card.id}`}
                          aria-label={card.title}
                          className="absolute inset-0 z-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-crimson-500"
                        />
                        <div className="pointer-events-none relative z-10">
                          <div className="flex items-center justify-between">
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-50 text-slate-600 transition-colors group-hover:bg-crimson-50 group-hover:text-crimson-600">
                              <Icon size={20} />
                            </div>
                            <ChevronRight size={16} className="text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-crimson-600" />
                          </div>
                          <h3 className="mt-4 text-base font-semibold text-slate-800 group-hover:text-crimson-600 transition-colors">
                            {card.title}
                          </h3>
                          <p className="mt-1 text-xs text-slate-400 line-clamp-2">
                            {card.subtitle}
                          </p>
                        </div>
                        {card.id === 'users' && (
                          <div className="pointer-events-auto relative z-20 mt-4 flex justify-end">
                            <AddUserButton tenantId={tenantId} t={t} />
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* ── Features & Modules (per company) ─────────────────── */}
      {activeSection === 'features' && (
        <Section
          title={t('settings.featuresModules', 'Features & Modules')}
          subtitle={t(
            'settings.featuresModulesSubtitle',
            t('settings.modulesDesc', 'Turn modules on or off for this company. Dependencies are enforced automatically.'),
          )}
          icon={SlidersHorizontal}
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-800">
                    {t('settings.companyModules', 'Modules for this company')}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(
                      'settings.companyModulesHint',
                      t('settings.modulesCoreNote', 'Core accounting always stays on. Disabling a parent module disables the modules that depend on it.'),
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void saveModules()}
                  disabled={!moduleDirty || moduleSaving || !companyConfiguration.canConfigure}
                  className="rounded-md bg-crimson-600 px-3 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {moduleSaving ? t('common.saving', 'Saving…') : t('common.save', 'Save')}
                </button>
              </div>
              <div className="grid gap-2 p-4 sm:grid-cols-2">
                {MODULES.map((m) => {
                  const resolved = companyConfiguration.modules[m.key]
                  const locked = !!m.core
                  return (
                    <label
                      key={m.key}
                      className={`flex items-start gap-3 rounded-lg border p-3 ${
                        locked ? 'border-slate-100 bg-slate-50' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={!!moduleDraft[m.key]}
                        disabled={locked || !companyConfiguration.canConfigure}
                        onChange={(e) => {
                          const checked = e.target.checked
                          setModuleDraft((prev) => {
                            const next = { ...prev, [m.key]: checked }
                            if (checked) {
                              for (const dep of m.dependencies) next[dep] = true
                            } else {
                              for (const other of MODULES) {
                                if (other.dependencies.includes(m.key)) next[other.key] = false
                              }
                            }
                            return next
                          })
                        }}
                        className="mt-0.5 h-4 w-4 accent-crimson-600"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-slate-800">{m.label}</span>
                          {locked && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                              {t('settings.core', 'Core')}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{m.description}</p>
                        {!locked && m.dependencies.length > 0 && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            {t('settings.requires', 'Requires')}:{' '}
                            {m.dependencies.map((d) => MODULE_LABELS[d]).join(', ')}
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-slate-400">
                          {resolved?.available
                            ? t('settings.enabled', 'Enabled')
                            : t('settings.disabled', 'Disabled')}
                        </p>
                      </div>
                    </label>
                  )
                })}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-800">
                    {t('settings.globalPreferences', 'Organisation-wide preferences')}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(
                      'settings.globalPreferencesHint',
                      t('settings.orgWideNote', 'These apply to the whole organisation, not just this company.'),
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void persistFeatures()}
                  disabled={!featuresDirty}
                  className="rounded-md bg-crimson-600 px-3 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t('common.save', 'Save')}
                </button>
              </div>
              <div className="space-y-4 p-4">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simplifiedInvEnabled}
                    onChange={(e) => setSimplifiedInvEnabled(e.target.checked)}
                    className="h-4 w-4 accent-crimson-600"
                  />
                  <div>
                    <div className="text-sm text-slate-700">
                      {t('settings.simplifiedInvoice', 'Simplified invoice (VAT inclusive)')}
                    </div>
                    <div className="text-xs text-slate-400">
                      {simplifiedInvEnabled
                        ? `${t('settings.simplifiedInvoiceOn', 'Shows VAT-inclusive totals under Rs.')} ${simplifiedInvThreshold}`
                        : t('settings.simplifiedInvoiceOff', 'Always show the full tax breakdown')}
                    </div>
                  </div>
                </label>
                {simplifiedInvEnabled && (
                  <div className="ml-7">
                    <label className="text-xs text-slate-500">{t('settings.threshold', 'Threshold amount (Rs.)')}</label>
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={simplifiedInvThreshold}
                      onChange={(e) => setSimplifiedInvThreshold(e.target.value)}
                      className="mt-1 w-32 rounded border border-slate-300 px-3 h-9 font-mono text-sm outline-none focus:border-slate-500"
                    />
                  </div>
                )}
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={demoSeedEnabled}
                    onChange={(e) => setDemoSeedEnabled(e.target.checked)}
                    className="h-4 w-4 accent-crimson-600"
                  />
                  <div>
                    <div className="text-sm text-slate-700">{t('settings.demoSeed', 'Demo seed')}</div>
                    <div className="text-xs text-slate-400">
                      {t('settings.demoSeedHint', 'Allow the setup wizard and data management to add demo data')}
                    </div>
                  </div>
                </label>
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={nepaliDigitsEnabled}
                    onChange={(e) => setNepaliDigitsEnabled(e.target.checked)}
                    className="h-4 w-4 accent-crimson-600"
                  />
                  <div>
                    <div className="text-sm text-slate-700">{t('settings.nepaliDigits', 'Nepali digits (०१२३)')}</div>
                    <div className="text-xs text-slate-400">
                      {t('settings.nepaliDigitsHint', 'Show amounts with Devanagari digits and Indian-style grouping')}
                    </div>
                  </div>
                </label>
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={nepaliWordsOnPrintEnabled}
                    onChange={(e) => setNepaliWordsOnPrintEnabled(e.target.checked)}
                    className="h-4 w-4 accent-crimson-600"
                  />
                  <div>
                    <div className="text-sm text-slate-700">
                      {t('settings.nepaliWords', 'Amount in words in Nepali (on print)')}
                    </div>
                    <div className="text-xs text-slate-400">
                      {t('settings.nepaliWordsHint', 'Show the amount in Nepali words on previews and prints')}
                    </div>
                  </div>
                </label>
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tooltipEnabled}
                    onChange={(e) => {
                      const next = e.target.checked
                      setTooltipEnabled(next)
                      setContextTooltips(next)
                    }}
                    className="h-4 w-4 accent-crimson-600"
                  />
                  <div>
                    <div className="text-sm text-slate-700">
                      {t('settings.contextGuidance', 'Contextual guidance, helpers & tooltips')}
                    </div>
                    <div className="text-xs text-slate-400">
                      {t('settings.contextGuidanceOff', 'Disabled — hides tutorial banners and extra contextual tooltips')}
                    </div>
                  </div>
                </label>
              </div>
            </div>
          </div>
        </Section>
      )}

      {/* ── Sidebar & Navigation (per company) ────────────────── */}
      {activeSection === 'sidebar' && (
        <Section
          title={t('settings.sidebar', 'Sidebar & Navigation')}
          subtitle={t(
            'settings.sidebarSubtitle',
            t('settings.navLayoutDesc', 'Reorder sections and pages, hide what this company does not use'),
          )}
          icon={SlidersHorizontal}
        >
          <SidebarCustomizer variant="inline" />
        </Section>
      )}

      {/* ── Transaction Types (per company) ──────────────────── */}
      {activeSection === 'transactions' && (
        <Section
          title={t('settings.transactionTypes', 'Transaction Types')}
          subtitle={t(
            'settings.transactionTypesSubtitle',
            t('settings.docTypesDesc', 'Choose which vouchers and documents this company can create. Core vouchers stay enabled.'),
          )}
          icon={Receipt}
          hasChanges={transactionDirty}
          saved={false}
          onSave={() => void saveTransactions()}
          onCancel={() =>
            setTransactionDraft(
              Object.fromEntries(
                TRANSACTIONS.map((tr) => [tr.key, companyConfiguration.isTransactionEnabled(tr.key)]),
              ),
            )
          }
        >
          <div className="space-y-3">
            {TRANSACTIONS.filter((tr) => !tr.hidden).map((tr) => (
              <label
                key={tr.key}
                className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
                  tr.core ? 'border-slate-100 bg-slate-50' : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">
                      {TRANSACTION_LABELS[tr.key]}
                    </span>
                    {tr.core && (
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {t('settings.core', 'Core')}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">{tr.description}</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t('settings.module', 'Module')}: {MODULE_LABELS[tr.module]}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={!!transactionDraft[tr.key]}
                  disabled={tr.core || !companyConfiguration.canConfigure}
                  onChange={(e) =>
                    setTransactionDraft((prev) => ({ ...prev, [tr.key]: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-crimson-600"
                />
              </label>
            ))}
            {transactionSaving && (
              <p className="text-xs text-slate-500">{t('common.saving', 'Saving…')}</p>
            )}
          </div>
        </Section>
      )}

      {/* ── Accounting Configuration landing ─────────────────── */}
      {activeSection === 'accounting' && (
        <Section
          title={t('settings.accountingConfiguration', 'Accounting Configuration')}
          subtitle={t(
            'settings.accountingConfigurationSubtitle',
            t('settings.accountingDesc', 'Chart of accounts, default posting accounts and document numbering.'),
          )}
          icon={FolderTree}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                to: '/settings/default-accounts',
                title: t('settings.defaultAccounts', 'Default Accounts'),
                subtitle: t('settings.accountsSubtitle', 'Map GL accounts to posting roles'),
              },
              {
                to: '/settings/coa',
                title: t('settings.chartOfAccounts', 'Chart of Accounts'),
                subtitle: t('settings.coaSummary', '{a} accounts · {g} groups')
                  .replace('{a}', String(coaAccounts.length))
                  .replace('{g}', String(coaGroups.length)),
              },
              {
                to: '/settings/sequences',
                title: t('settings.numberSeries', 'Number Series'),
                subtitle: t('settings.numberSeriesSubtitle', 'Voucher numbering per document type'),
              },
              {
                to: '/settings/fiscal',
                title: t('settings.fiscalSettings', 'Fiscal Year'),
                subtitle: t('settings.fiscalSettingsSubtitle', 'Working year, closure and freeze date'),
              },
              {
                to: '/settings/calendar',
                title: t('settings.calendar', 'Calendar'),
                subtitle: calSummary,
              },
              {
                to: '/settings/donation-membership',
                title: t('settings.donationMembershipPolicy', 'Donation & Membership Accounting Policy'),
                subtitle: t('settings.donationMembershipPolicySubtitle', 'Recognition policy and GL mappings for donations, funds and fees'),
              },
            ].map((item) => (
              <button
                key={item.to}
                type="button"
                onClick={() => navigate(item.to)}
                className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-left hover:border-crimson-300"
              >
                <span>
                  <span className="block text-sm font-medium text-slate-800">{item.title}</span>
                  <span className="block text-xs text-slate-500">{item.subtitle}</span>
                </span>
                <ChevronRight size={16} className="text-slate-400" />
              </button>
            ))}
          </div>
        </Section>
      )}

      {/* ── Tax & Billing ────────────────────────────────────── */}
      {activeSection === 'tax' && (
        <Section
          title={t('settings.taxBilling', 'Tax & Billing')}
          subtitle={t(
            'settings.taxBillingSubtitle',
            t('settings.taxDesc', 'VAT registration, tax types and invoice behaviour.'),
          )}
          icon={Landmark}
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="text-sm font-medium text-slate-800">
                {t('settings.vatRegistered', 'VAT registered')}
              </div>
              <p className="text-xs text-slate-500">
                {activeOrgTenant?.vatEnabled !== false
                  ? t('settings.vatOn', 'VAT is charged on taxable sales and purchases for this organisation.')
                  : t('settings.vatOff', 'VAT is not charged for this organisation.')}
              </p>
              {activeOrgTenant?.isNonProfit && (
                <p className="mt-1 text-xs text-slate-400">
                  {t('settings.nonProfitVat', 'Non-profit organisations only charge VAT when registered.')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                to="/admin/collections/tax-types"
                className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('settings.manageTaxTypes', 'Manage tax types')}
              </Link>
              <button
                type="button"
                onClick={() => navigate('/settings/features')}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('settings.salesSettings', 'Sales & purchase modules')}
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* ── Inventory ────────────────────────────────────────── */}
      {activeSection === 'inventory' && (
        <Section
          title={t('settings.inventorySettings', 'Inventory')}
          subtitle={t(
            'settings.inventorySettingsSubtitle',
            t('settings.inventoryDesc', 'Items, stock movements and valuation for this company.'),
          )}
          icon={Boxes}
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              {companyConfiguration.isModuleEnabled('inventory')
                ? t('settings.inventoryOn', 'Inventory is enabled for this company.')
                : t('settings.inventoryOff', 'Inventory is disabled. Enable it under Features & Modules to use items and stock.')}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('settings.openInventory', 'Open inventory')}
              </button>
              <button
                type="button"
                onClick={() => navigate('/settings/transactions')}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                {t('settings.stockDocuments', 'Stock documents')}
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* ── Fixed Assets ─────────────────────────────────────── */}
      {activeSection === 'fixed-assets' && (
        <Section
          title={t('settings.fixedAssetsSettings', 'Fixed Assets')}
          subtitle={t(
            'settings.fixedAssetsSettingsSubtitle',
            t('settings.fixedAssetsDesc', 'Asset register, depreciation and disposal.'),
          )}
          icon={Building2}
        >
          <div className="space-y-6">
            <div className="space-y-3">
              <p className="text-sm text-slate-600">
                {companyConfiguration.isModuleEnabled('fixedAssets')
                  ? t('settings.fixedAssetsOn', 'Fixed assets are enabled for this company.')
                  : t('settings.fixedAssetsOff', 'Fixed assets are disabled. Enable the module to register and depreciate assets.')}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/fixed-assets')}
                  className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  {t('settings.openFixedAssets', 'Asset register')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/reports/depreciation-schedule')}
                  className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  {t('settings.depreciationSchedule', 'Depreciation schedule')}
                </button>
              </div>
            </div>
            <div className="border-t border-slate-100 pt-5">
              <AccountingPolicyPanel accounts={coaAccounts} />
            </div>
            <div className="border-t border-slate-100 pt-5">
              <AssetCategoryManager tenantId={tenantId} accounts={coaAccounts} />
            </div>
          </div>
        </Section>
      )}

      {/* ── Users ────────────────────────────────────────────── */}
      {activeSection === 'users' && (
        <Section
          title={t('settings.users', 'Users')}
          subtitle={t('settings.usersSubtitle', 'People with access to this company.')}
          icon={Users}
          action={<AddUserButton tenantId={tenantId} t={t} />}
        >
          <CompanyUsersPanel tenantId={tenantId} t={t} />
        </Section>
      )}

      {/* ── Roles & Permissions ──────────────────────────────── */}
      {activeSection === 'roles' && (
        <Section
          title={t('settings.rolesPermissions', 'Roles & Permissions')}
          subtitle={t(
            'settings.rolesPermissionsSubtitle',
            t('settings.permissionsDesc', 'Granular, company-specific access control. Company Administrators can configure their own company.'),
          )}
          icon={ShieldCheck}
          hasChanges={false}
          onSave={() => void saveRoles()}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-500">
                  {t('settings.role', 'Role')}
                </label>
                <select
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value)}
                  className="mt-1 h-9 w-full rounded border border-slate-300 px-3 text-sm"
                >
                  {COMPANY_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role] ?? role}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">
                  {t('settings.resource', 'Resource')}
                </label>
                <select
                  value={selectedResource}
                  onChange={(e) => setSelectedResource(e.target.value)}
                  className="mt-1 h-9 w-full rounded border border-slate-300 px-3 text-sm"
                >
                  {RESOURCES.map((resource) => (
                    <option key={resource} value={resource}>
                      {resource.replace(/-/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200">
              <div className="border-b border-slate-100 px-4 py-3">
                <h3 className="text-sm font-semibold text-slate-800">
                  {ROLE_LABELS[selectedRole] ?? selectedRole} · {selectedResource.replace(/-/g, ' ')}
                </h3>
                <p className="text-xs text-slate-500">
                  {t(
                    'settings.permissionHint',
                    t('settings.permissionsServerNote', 'Allowed actions are enforced on the server for this company, regardless of what the UI shows.'),
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 p-4">
                {PERMISSION_ACTIONS.map((action) => {
                  const list = rolePermissionsFor(selectedRole)
                  const active = list.includes(`${selectedResource}:*`) || list.includes(`${selectedResource}:${action}`)
                  return (
                    <button
                      key={action}
                      type="button"
                      disabled={!companyConfiguration.canConfigure}
                      onClick={() => toggleRolePermission(selectedRole, selectedResource, action)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-medium capitalize ${
                        active
                          ? 'border-crimson-600 bg-crimson-600 text-white'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {action}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">
                {t('settings.permissionSummary', 'Current permissions for this role')}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {rolePermissionsFor(selectedRole).length === 0 ? (
                  <span className="text-xs text-slate-400">
                    {t('settings.noPermissions', 'No permissions granted.')}
                  </span>
                ) : (
                  rolePermissionsFor(selectedRole).map((pattern) => (
                    <span
                      key={pattern}
                      className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                    >
                      {pattern}
                    </span>
                  ))
                )}
              </div>
            </div>
            {roleSaving && <p className="text-xs text-slate-500">{t('common.saving', 'Saving…')}</p>}
          </div>
        </Section>
      )}

      {/* ── Approval Workflows ───────────────────────────────── */}
      {activeSection === 'approvals' && (
        <Section
          title={t('settings.approvalWorkflows', 'Approval Workflows')}
          subtitle={t(
            'settings.approvalWorkflowsSubtitle',
            t('settings.approvalsDesc', 'Only rules with a real workflow are configurable here. Expense claims are the current approval workflow.'),
          )}
          icon={GitBranch}
          hasChanges={approvalDirty}
          onSave={() => void saveApprovals()}
          onCancel={() =>
            setApprovalDraft(companyConfiguration.configuration.approvalRules)
          }
        >
          <div className="space-y-4">
            <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-4">
              <input
                type="checkbox"
                checked={approvalDraft.expenseClaimsRequireApproval}
                onChange={(e) =>
                  setApprovalDraft((prev) => ({
                    ...prev,
                    expenseClaimsRequireApproval: e.target.checked,
                  }))
                }
                className="mt-0.5 h-4 w-4 accent-crimson-600"
              />
              <span>
                <span className="block text-sm font-medium text-slate-800">
                  {t('settings.expenseApproval', 'Expense claims require approval')}
                </span>
                <span className="block text-xs text-slate-500">
                  {t(
                    'settings.expenseApprovalHint',
                    t('settings.approvalsNote', 'Submitted claims must be approved before they can be reimbursed or posted.'),
                  )}
                </span>
              </span>
            </label>
            <div>
              <label className="text-xs font-medium text-slate-500">
                {t('settings.approvalThreshold', 'Approval threshold (Rs.)')}
              </label>
              <input
                type="number"
                min="0"
                step="100"
                value={approvalDraft.expenseClaimsThreshold}
                onChange={(e) =>
                  setApprovalDraft((prev) => ({
                    ...prev,
                    expenseClaimsThreshold: Number(e.target.value) || 0,
                  }))
                }
                className="mt-1 h-9 w-40 rounded border border-slate-300 px-3 font-mono text-sm"
              />
              <p className="mt-1 text-xs text-slate-400">
                {t('settings.approvalThresholdHint', '0 means every claim requires approval.')}
              </p>
            </div>
            {approvalSaving && <p className="text-xs text-slate-500">{t('common.saving', 'Saving…')}</p>}
          </div>
        </Section>
      )}

      {/* ── 1. Calendar ──────────────────────────────────────── */}
      {activeSection === 'calendar' && (
        <Section
          title={t('settings.calendar')}
          subtitle={calSummary}
          icon={Calendar}
          hasChanges={calDirty}
          saved={calSaved}
          onSave={() => void persistCalendar()}
          onCancel={cancelCalendar}
        >
          <div className="flex items-center gap-3 mb-4">
            <span className="text-sm text-slate-600">{t('cal.type')}</span>
            <div className="flex gap-2">
              {(['AD', 'BS'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setCalendarType(t)}
                  className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ring-1 ring-inset ${calendarType === t
                      ? 'bg-crimson-600 text-white ring-crimson-600'
                      : 'bg-slate-100 text-slate-500 ring-slate-200 hover:bg-slate-200'
                    }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm text-slate-600">{t('cal.dateFormat')}</label>
              <div className="mt-1">
                <SearchSelect
                  value={dateFormat}
                  onChange={setDateFormat}
                  options={[
                    { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
                    { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
                    { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
                    { value: 'YYYY/MM/DD', label: 'YYYY/MM/DD' },
                    { value: 'DD MMMM YYYY', label: 'DD MMMM YYYY', sublabel: '15 Asar 2083' },
                    { value: 'MMMM DD, YYYY', label: 'MMMM DD, YYYY' },
                    { value: 'DD MMM YYYY', label: 'DD MMM YYYY' },
                  ]}
                />
              </div>
              <div className="mt-2 rounded bg-slate-50 px-3 py-2 text-sm text-slate-700">
                <span className="text-xs text-slate-400">{t('cal.preview')}: </span>
                <span className="font-medium">
                  {formatDate(new Date().toISOString(), calendarType, dateFormat)}
                </span>
              </div>
            </div>
            <div>
              <label className="text-sm text-slate-600">{t('cal.timeFormat')}</label>
              <div className="mt-1">
                <SearchSelect
                  value={timeFormat}
                  onChange={(v) => setTimeFormat(v as '12h' | '24h')}
                  options={[
                    { value: '12h', label: t('cal.h12'), sublabel: '1:30 PM' },
                    { value: '24h', label: t('cal.h24'), sublabel: '13:30' },
                  ]}
                />
              </div>
              <div className="mt-2 rounded bg-slate-50 px-3 py-2 text-sm text-slate-700">
                <span className="text-xs text-slate-400">{t('cal.preview')}: </span>
                <span className="font-medium">
                  {formatDate(new Date().toISOString(), calendarType, 'HH:mm', timeFormat)}
                </span>
              </div>
            </div>
          </div>
        </Section>
      )}

      {/* ── 2. Company Profile ───────────────────────────────── */}
      {activeSection === 'company' && (
        <>
          <Section
            title={t('settings.companyProfile')}
            subtitle={
              activeOrgTenant
                ? t('settings.orgProfileSubtitle', 'Organisation profile — applies to all sub-companies')
                : companyName || t('hint.company')
            }
            icon={Building2}
            action={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {!isIllaka && orgOptions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSwitchOrgOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 hover:text-crimson-700"
                  >
                    <GitBranch size={13} />
                    <span>{t('settings.switchOrganisation', 'Switch Organisation')}</span>
                  </button>
                )}
                {isSuperAdmin && !editingProfile && (
                  <button
                    type="button"
                    onClick={startEditProfile}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-crimson-700"
                  >
                    <Pencil size={13} />
                    <span>{t('settings.editOrganisation', 'Edit Organisation')}</span>
                  </button>
                )}
              </div>
            }
          >
            <div className="space-y-4">
                {profileDisplay.isBranch && (
                  <div className="flex items-start gap-2 rounded-lg border border-indigo-100 bg-indigo-50/70 p-3 text-xs text-indigo-800">
                    <GitBranch size={14} className="mt-0.5 shrink-0" />
                    <p>
                      {t('settings.viewingAsBranch', 'Viewing as')}{' '}
                      <strong>{activeTenantName || 'this branch'}</strong>.{' '}
                      {t(
                        'settings.parentProfileNote',
                        t('settings.parentProfileNote', 'The profile below belongs to the parent organisation and applies to every sub-company.'),
                      )}
                    </p>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Building2 size={11} />
                      <span>{t('settings.organisationName', 'Organisation Name')}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900" title={profileDisplay.name}>
                      {profileDisplay.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {profileDisplay.isBranch ? 'Parent organisation' : 'Parent company'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Hash size={11} />
                      <span>{t('settings.panNumber')}</span>
                    </div>
                    <p className="mt-1 truncate font-mono text-sm font-semibold text-slate-900">
                      {profileDisplay.pan}
                    </p>
                    {profileDisplay.code && (
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">Code: {profileDisplay.code}</p>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Phone size={11} />
                      <span>{t('settings.contactNumber')}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900">{profileDisplay.phone}</p>
                    <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-400" title={profileDisplay.email}>
                      <Mail size={10} className="shrink-0" />
                      <span className="truncate">{profileDisplay.email}</span>
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <MapPin size={11} />
                      <span>{t('settings.address')}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm font-medium text-slate-700" title={profileDisplay.address}>
                      {profileDisplay.address}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500">
                  {profileDisplay.slug && <span className="font-mono">/{profileDisplay.slug}</span>}
                  <span>
                    {t('settings.defaultCurrency')}:{' '}
                    <strong className="text-slate-700">{profileDisplay.currencyLabel}</strong>
                  </span>
                  <span>
                    {t('settings.orgType', 'Organisation type')}:{' '}
                    <strong className="text-slate-700">
                      {profileDisplay.profitMaking
                        ? t('settings.isProfitMaking')
                        : t('settings.nonProfitOrg', 'Non-profit organisation')}
                    </strong>
                  </span>
                  {activeOrgTenant && (
                    <span>
                      {t('settings.status', 'Status')}:{' '}
                      <strong
                        className={
                          (activeOrgTenant as any).active !== false
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {(activeOrgTenant as any).active !== false
                          ? t('settings.active', 'Active')
                          : t('settings.inactive', 'Inactive')}
                      </strong>
                    </span>
                  )}
                </div>

                {profileDisplay.logo && (
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-400">{t('cal.preview')}:</span>
                    <img
                      src={profileDisplay.logo}
                      alt={t('settings.logoAlt', 'Logo')}
                      className="h-10 w-auto rounded border border-slate-200 bg-white object-contain p-1"
                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                    />
                  </div>
                )}
              </div>


            {/* ── Sub-Companies / Branches of the current parent organisation ── */}
            <div className="mt-8 border-t border-slate-200 pt-6" data-testid="children-companies">
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800">
                    {t('settings.subCompanies', 'Sub-Companies & Branches')}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {activeChildren.length}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {activeOrgTenant
                      ? `Companies registered under ${activeOrgTenant.name}. Switch to a branch to work in its books.`
                      : 'Select a parent company to see its sub-companies.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isAdmin && multiCompanyEnabled && activeOrgTenant && activeOrgTenant.allowSubCompanies !== false && (
                    <button
                      type="button"
                      onClick={() => openCreateTenant(activeOrgTenant.id, 'illaka')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
                    >
                      <Plus size={13} />
                      <span>{t('settings.addSubCompany', 'Add Sub-Company')}</span>
                    </button>
                  )}
                  {isSuperAdmin && multiCompanyEnabled && (
                    <button
                      type="button"
                      onClick={() => openCreateTenant(undefined, 'central')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-crimson-700"
                    >
                      <Plus size={14} />
                      <span>{t('settings.addParentCompany', 'Add Parent Company')}</span>
                    </button>
                  )}
                </div>
              </div>

              {!multiCompanyEnabled && !hasMultipleCompanies ? (
                <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/40 p-6 text-center">
                  <Building2 size={24} className="mx-auto mb-2 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700">{t('settings.singleCompanyActive', 'Single-Company Mode Active')}</p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                    The system is currently operating in single-company mode for{' '}
                    <strong>{companyName || 'Syasyah Samaj'}</strong>.
                    {isSuperAdmin
                      ? ' Enable multi-company below to add sub-companies.'
                      : ' Only a Super Administrator can enable multi-company mode.'}
                  </p>
                </div>
              ) : (
                <>
                  {!multiCompanyEnabled && (
                    <div className="mt-4 flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-2">
                        <Lock size={14} className="mt-0.5 shrink-0" />
                        <p>
                          Multi-Company is <strong>disabled</strong>, but this organisation already has{' '}
                          {allCompanies.length} companies. The hierarchy is shown read-only. Switching
                          between companies still works.
                          {isSuperAdmin
                            ? ' Enable multi-company to add or edit companies.'
                            : ' Only a Super Administrator can enable multi-company mode.'}
                        </p>
                      </div>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => void toggleMultiCompany()}
                          disabled={multiCompanySaving}
                          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 sm:self-center"
                        >
                          <Unlock size={12} />
                          <span>{t('settings.enableMultiCompany', 'Enable Multi-Company')}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {loadingTenants ? (
                    <div className="py-6 text-center text-sm text-slate-400">Loading companies & branches…</div>
                  ) : !activeOrgTenant ? (
                    <div className="mt-4 rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                      No active company selected.
                    </div>
                  ) : activeChildren.length === 0 ? (
                    <p className="py-4 text-xs italic text-slate-400">
                      {multiCompanyEnabled
                        ? `No sub-companies under ${activeOrgTenant.name} yet. Click "Add Sub-Company" above to add one.`
                        : `No sub-companies under ${activeOrgTenant.name} yet.`}
                    </p>
                  ) : (
                    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-100">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-100 bg-slate-50/50 text-[11px] font-semibold uppercase text-slate-500">
                          <tr>
                            <th className="px-3 py-2">{t('settings.thCode', 'Code')}</th>
                            <th className="px-3 py-2">{t('settings.thSubCompanyName', 'Sub-Company Name')}</th>
                            <th className="px-3 py-2">{t('settings.thPan', 'PAN')}</th>
                            <th className="px-3 py-2">{t('settings.thContact', 'Contact')}</th>
                            <th className="px-3 py-2">{t('settings.thStatus', 'Status')}</th>
                            <th className="px-3 py-2 text-right">{t('settings.thActions', 'Actions')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeChildren.map((sub: any) => (
                            <tr
                              key={sub.id}
                              className={`transition-colors hover:bg-slate-50/60 ${
                                String(sub.id) === String(tenantId) ? 'bg-crimson-50/60' : ''
                              }`}
                            >
                              <td className="px-3 py-2 font-mono font-medium text-slate-700">
                                {sub.code || '—'}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                  <span className="text-slate-300">↳</span>
                                  {sub.name}
                                  {String(sub.id) === String(tenantId) && (
                                    <span className="rounded bg-crimson-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                                      Current
                                    </span>
                                  )}
                                </div>
                                <div className="pl-3.5 font-mono text-[10px] text-slate-400">/{sub.slug}</div>
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600">{sub.pan || '—'}</td>
                              <td className="px-3 py-2 text-slate-600">
                                {sub.contactInfo?.phone && <div>📞 {sub.contactInfo.phone}</div>}
                                {sub.contactInfo?.email && <div className="text-slate-400">✉️ {sub.contactInfo.email}</div>}
                                {!sub.contactInfo?.phone && !sub.contactInfo?.email && <span className="text-slate-400">—</span>}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.2 text-[10px] font-medium ${
                                    sub.active !== false
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : 'bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  {sub.active !== false ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right">
                                {String(sub.id) !== String(tenantId) && (
                                  <button
                                    type="button"
                                    onClick={() => handleSwitchCompany(String(sub.id))}
                                    className="mr-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                                    title={t('settings.switchSubCompany', 'Switch to this sub-company')}
                                  >
                                    Switch
                                  </button>
                                )}
                                {isAdmin && multiCompanyEnabled && (
                                  <button
                                    type="button"
                                    onClick={() => openEditTenant(sub)}
                                    className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                                    title={t('settings.editSubCompany', 'Edit Sub-Company')}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                )}
                                {canDeleteSubCompany(sub) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSubCompany(sub)}
                                    disabled={deletingCompanyId === String(sub.id)}
                                    className="rounded p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                                    title={`Delete ${sub.name || 'sub-company'} permanently`}
                                    aria-label={`Delete ${sub.name || sub.code || 'sub-company'}`}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* ── Super Admin Multi-Company Toggle Card ── */}
            <div className="mt-8 border-t border-slate-200 pt-6">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 shadow-2xs">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Building2 size={18} className="text-crimson-600" />
                      <h3 className="text-sm font-semibold text-slate-800">
                        {t('settings.multiCompanyToggle', 'Multi-Company & Sub-Companies')}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-semibold text-purple-700">
                        <Lock size={10} />
                        {t('settings.superAdminOnly', 'Super Admin Only')}
                      </span>
                    </div>
                    <p className="max-w-xl text-xs text-slate-500">
                      {t(
                        'settings.multiCompanyDesc',
                        t(
                          'settings.multiCompanyDesc',
                          'Enable multiple sub-companies, branches, and multi-tenant accounting under Syasyah Samaj. When disabled, the system operates in single-company mode for Syasyah Samaj (default).',
                        ),
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    {isSuperAdmin ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={multiCompanyEnabled}
                        disabled={multiCompanySaving}
                        onClick={toggleMultiCompany}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-crimson-500 focus:ring-offset-2 ${
                          multiCompanyEnabled ? 'bg-crimson-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            multiCompanyEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500">
                        <Lock size={12} className="text-slate-400" />
                        <span>{multiCompanyEnabled ? 'Enabled' : 'Disabled'}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </Section>

          {editingProfile && (
            <div className="fixed inset-0 z-50 flex justify-end" data-testid="edit-organisation-drawer">
              <div
                data-testid="edit-organisation-backdrop"
                className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1px]"
                onClick={cancelProfile}
                aria-hidden="true"
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-label={t('settings.editOrganisation', 'Edit Organisation')}
                className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
              >
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {t('settings.editOrganisation', 'Edit Organisation')}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {t(
                        'settings.editOrganisationHint',
                        t('settings.profileDesc', 'Profile details for this organisation, plus its internal company record.'),
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={cancelProfile}
                    aria-label={t('common.close', 'Close')}
                    className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="text-sm text-slate-600">{t('settings.companyName')}</label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={t('settings.namePlaceholder', 'e.g. Syasyah Samaj')}
                      className={inputCls}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="text-sm text-slate-600">{t('settings.defaultCurrency')}</label>
                    <select
                      value={companyCurrency}
                      onChange={(e) => setCompanyCurrency(e.target.value as Currency)}
                      className={inputCls}
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm text-slate-600">{t('settings.panNumber')}</label>
                    <input
                      type="text"
                      value={companyPan}
                      onChange={(e) => setCompanyPan(e.target.value)}
                      placeholder="e.g. 123456789"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-slate-600">{t('settings.contactNumber')}</label>
                    <input
                      type="tel"
                      value={companyContact}
                      onChange={(e) => setCompanyContact(e.target.value)}
                      placeholder="e.g. +977-1-4567890"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-slate-600">{t('common.email')}</label>
                    <input
                      type="email"
                      value={companyEmail}
                      onChange={(e) => setCompanyEmail(e.target.value)}
                      placeholder="e.g. info@syasyahsamaj.com"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-slate-600">{t('settings.logoUrl')}</label>
                    <input
                      type="text"
                      value={companyLogo}
                      onChange={(e) => setCompanyLogo(e.target.value)}
                      placeholder="https://example.com/logo.png"
                      className={inputCls}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-sm text-slate-600">{t('settings.address')}</label>
                    <textarea
                      value={companyAddress}
                      onChange={(e) => setCompanyAddress(e.target.value)}
                      rows={2}
                      placeholder={t('settings.addressPlaceholder', 'Registered address')}
                      className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-center gap-3">
                    {isSuperAdmin ? (
                      <label className="text-sm text-slate-600 cursor-pointer flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isProfitMaking}
                          onChange={(e) => setIsProfitMaking(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        {t('settings.isProfitMaking')} — {t('settings.isProfitMakingHint')}
                      </label>
                    ) : (
                      <p className="text-sm text-slate-600">
                        {t('settings.orgProfile', 'Organisation profile')}:{' '}
                        {isProfitMaking
                          ? t('settings.isProfitMaking')
                          : t('settings.nonProfitOrg', 'Non-profit organisation')}
                        {' — '}
                        {t('settings.orgProfileSuperAdmin', 'Only a super-admin can change this.')}
                      </p>
                    )}
                  </div>
                </div>
                {companyLogo && (
                  <div className="mt-3 flex items-center gap-3">
                    <span className="text-xs text-slate-400">{t('cal.preview')}:</span>
                    <img
                      src={companyLogo}
                      alt={t('settings.logoAlt', 'Logo')}
                      className="h-10 w-auto rounded border border-slate-200 bg-white object-contain p-1"
                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                    />
                  </div>
                )}

                <div className="mt-5 border-t border-slate-200 pt-4">
                  <h4 className="text-sm font-semibold text-slate-800">
                    {t('settings.companyRecord', 'Company record')}
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {t(
                      'settings.companyRecordHint',
                      'Internal identifiers and status. The slug is used in URL paths; inactive companies stay in the list but are marked as not in use.',
                    )}
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="text-sm text-slate-600">{t('settings.companyCode', 'Code')}</label>
                      <input
                        type="text"
                        value={companyCode}
                        onChange={(e) => setCompanyCode(e.target.value)}
                        placeholder="e.g. C00"
                        className={`${inputCls} font-mono uppercase`}
                      />
                    </div>
                    <div>
                      <label className="text-sm text-slate-600">{t('settings.slug', 'Slug')}</label>
                      <input
                        type="text"
                        value={companySlug}
                        onChange={(e) => setCompanySlug(e.target.value)}
                        placeholder={t('settings.slugPlaceholder', 'e.g. syasyah-samaj')}
                        className={`${inputCls} font-mono`}
                      />
                      <p className="mt-1 text-[11px] text-slate-400">
                        {t('settings.slugHint', 'Leave blank to derive from the name.')}
                      </p>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                        <input
                          type="checkbox"
                          checked={companyActive}
                          onChange={(e) => setCompanyActive(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        {t('settings.companyActive', 'Active company')}
                        <span className="text-xs font-normal text-slate-400">
                          {t('settings.companyActiveHint', '— untick to keep the record but mark it inactive.')}
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
                  <span className="text-xs text-slate-400">
                    {companyDirty
                      ? t('settings.unsavedChanges', 'Unsaved changes')
                      : t('settings.noChanges', 'No changes yet')}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cancelProfile}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
                    >
                      {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={saveProfile}
                      disabled={!companyDirty}
                      className="rounded-lg bg-crimson-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {t('common.save', 'Save')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <SwitchOrganisationModal
            open={switchOrgOpen}
            onClose={() => setSwitchOrgOpen(false)}
            companies={orgOptions}
            currentId={String(tenantId || '')}
            onSwitch={handleSwitchCompany}
            canAddParent={isSuperAdmin && multiCompanyEnabled}
            onAddParent={() => {
              setSwitchOrgOpen(false)
              openCreateTenant(undefined, 'central')
            }}
          />
        </>
      )}

      {/* ── 3. Fiscal Settings ───────────────────────────────── */}
      {activeSection === 'fiscal' && (
        <Section
          title={t('settings.fiscalSettings')}
          subtitle={
            selectedFiscalYear
              ? `${t('fy.workingYear')}: ${selectedFiscalYear.label || selectedFiscalYear.startDate}${selectedFiscalYear.status === 'closed' ? ` (${t('hint.fyStatusClosed')})` : ''}`
              : t('hint.fiscalYears')
          }
          icon={Wallet}
        >
          <div className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700">{t('settings.fiscalYears')}</p>
                <p className="text-xs text-slate-400">
                  Active years are editable · Closed years are read-only · The working year drives transaction numbering.
                </p>
              </div>
              <button
                type="button"
                onClick={openFyModal}
                className="flex items-center gap-1.5 rounded-md bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
              >
                <Plus size={14} /> {t('settings.addYear')}
              </button>
            </div>

            {fiscalLoading ? (
              <div className="py-6 text-center text-sm text-slate-400">{t('hint.loadingFiscal')}</div>
            ) : fiscalYears.length === 0 ? (
              <div className="rounded border border-dashed border-slate-300 py-6 text-center text-sm text-slate-400">
                {t('settings.noFiscalYearsPrefix', 'No fiscal years defined. Click')}{' '}
                <span className="font-medium">{t('settings.addYearLabel', 'Add Year')}</span>{' '}
                {t('settings.noFiscalYearsSuffix', 'to create the first period.')}
              </div>
            ) : (
              <div className="overflow-x-auto rounded border border-slate-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">{t('settings.working')}</th>
                      <th className="px-3 py-2">{t('settings.label')}</th>
                      <th className="px-3 py-2">{t('settings.start')}</th>
                      <th className="px-3 py-2">{t('settings.end')}</th>
                      <th className="px-3 py-2">{t('common.status')}</th>
                      <th className="px-3 py-2 text-right">{t('settings.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const singleActive =
                        activeFiscalYear ||
                        fiscalYears.find((y) => y.status === 'active' || y.isActive) ||
                        null
                      const activeId = singleActive ? singleActive.id : null

                      return fiscalYears.map((y) => {
                        const isSelected = selectedFiscalYear?.id === y.id
                        const isActiveFlag = y.id === activeId
                        return (
                        <tr
                          key={y.id}
                          className={`border-b border-slate-100 last:border-0 ${isSelected ? 'bg-crimson-50/60' : ''}`}
                        >
                          <td className="px-3 py-2">
                            {y.status === 'closed' ? (
                              <span
                                title={t("settings.closedTooltip")}
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-300"
                              >
                                <Check size={12} />
                              </span>
                            ) : (
                              <button
                                type="button"
                                title={t("settings.setWorkingYear")}
                                onClick={() => fySetActive(y)}
                                className={`flex h-5 w-5 items-center justify-center rounded-full border ${isActiveFlag
                                    ? 'border-crimson-600 bg-crimson-600 text-white'
                                    : 'border-slate-300 text-transparent hover:border-crimson-400'
                                  }`}
                              >
                                <Check size={12} />
                              </button>
                            )}
                          </td>
                          {fyEditRow === y.id ? (
                            <td className="px-3 py-2">
                              <input
                                defaultValue={fyRowDraft.label || y.label || ''}
                                className="w-full text-sm font-medium border border-slate-300 rounded px-1 py-0.5 focus:ring-2 focus:ring-crimson-500 outline-none"
                                onChange={(e) => setFyRowDraft({ ...fyRowDraft, label: e.target.value })}
                                autoFocus
                              />
                            </td>
                          ) : (
                            <td className="px-3 py-2 font-medium text-slate-800">{y.label || `FY ${y.startDate}`}</td>
                          )}
                          {fyEditRow === y.id ? (
                            <td className="px-3 py-2">
                              <input
                                type="date"
                                defaultValue={fyRowDraft.startDate || String(y.startDate || '').slice(0, 10)}
                                className="w-full text-xs text-slate-500 border border-slate-300 rounded px-1 py-0.5 focus:ring-2 focus:ring-crimson-500 outline-none"
                                onChange={(e) => setFyRowDraft({ ...fyRowDraft, startDate: e.target.value })}
                              />
                            </td>
                          ) : (
                            <td className="px-3 py-2 font-mono text-xs text-slate-500">{String(y.startDate || '').slice(0, 10)}</td>
                          )}
                          {fyEditRow === y.id ? (
                            <td className="px-3 py-2">
                              <input
                                type="date"
                                defaultValue={fyRowDraft.endDate || String(y.endDate || '').slice(0, 10)}
                                className="w-full text-xs text-slate-500 border border-slate-300 rounded px-1 py-0.5 focus:ring-2 focus:ring-crimson-500 outline-none"
                                onChange={(e) => setFyRowDraft({ ...fyRowDraft, endDate: e.target.value })}
                              />
                            </td>
                          ) : (
                            <td className="px-3 py-2 font-mono text-xs text-slate-500">{String(y.endDate || '').slice(0, 10)}</td>
                          )}
                          <td className="px-3 py-2">
                            {y.status === 'closed' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
                                <Lock size={10} /> {t("hint.closedLabel")}
                              </span>
                            ) : isActiveFlag ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">
                                <Unlock size={10} /> {t("hint.activeLabel")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-700">
                                <Unlock size={10} /> Open
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {fyEditRow === y.id ? (
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => fyRowSave(y)}
                                  disabled={fySaving}
                                  title={t("settings.saveYear")}
                                  className={`rounded p-1 ${fySaving ? 'opacity-50 cursor-not-allowed' : 'text-slate-400 hover:bg-slate-100 hover:text-crimson-600'}`}
                                >
                                  <Save size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFyEditRow(null)}
                                  title={t("settings.cancelEdit")}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-1">
                                {y.status === 'closed' ? (
                                  <button
                                    type="button"
                                    onClick={() => fyReopen(y)}
                                    title={t("settings.openThisYear")}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-emerald-600"
                                  >
                                    <Unlock size={14} />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => fyClose(y)}
                                    title={t("settings.closeThisYear")}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-amber-600"
                                  >
                                    <Lock size={14} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFyRowDraft({ label: y.label || '', startDate: String(y.startDate || '').slice(0, 10), endDate: String(y.endDate || '').slice(0, 10) })
                                    setFyEditRow(y.id)
                                  }}
                                  title={t("settings.editFiscalYear")}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => fyDelete(y)}
                                  title={t("settings.deleteFiscalYear")}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  })()}
                  </tbody>
                </table>
              </div>
            )}

            <p className="mt-3 text-xs text-slate-400">
              Selecting a fiscal year in the header filters the transactions, journal and reports to that period.
              Entries dated inside a <span className="font-medium">closed</span> year are rejected on the server.
            </p>
          </div>
        </Section>
      )}

      {/* ── Add / Edit Fiscal Year Modal ──────────────────── */}
      {fyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-800">{fyEditing ? t("settings.editFiscalYear") : t("settings.addYear")}</h3>
              <button type="button" onClick={() => { setFyModalOpen(false); setFyEditing(null) }} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm text-slate-600">{t("settings.labelExample")}</label>
                <input
                  value={fyForm.label}
                  onChange={(e) => setFyForm((f) => ({ ...f, label: e.target.value }))}
                  placeholder={t("settings.autoFromStart")}
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm text-slate-600">
                    {t("settings.startDate")} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <NepaliDateInput compact value={fyForm.startDate} onChange={(v) => setFyForm((f) => ({ ...f, startDate: v }))} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm text-slate-600">
                    {t("settings.endDate")} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <NepaliDateInput compact value={fyForm.endDate} onChange={(v) => setFyForm((f) => ({ ...f, endDate: v }))} />
                </div>
              </div>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="radio"
                    name="fyStatus"
                    checked={fyForm.status === 'open' || fyForm.status === 'active'}
                    onChange={() => setFyForm((f) => ({ ...f, status: 'open' }))}
                  />
                  Open
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="radio"
                    name="fyStatus"
                    checked={fyForm.status === 'closed'}
                    onChange={() => setFyForm((f) => ({ ...f, status: 'closed', makeActive: false }))}
                  />
                  {t("hint.fyStatusClosed")}
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={fyForm.makeActive}
                    disabled={fyForm.status === 'closed'}
                    onChange={(e) => setFyForm((f) => ({ ...f, makeActive: e.target.checked, status: e.target.checked ? 'active' : 'open' }))}
                  />
                  {t("hint.setWorking")}
                </label>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setFyModalOpen(false); setFyEditing(null) }}
                className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void fySave()}
                disabled={fySaving || !fyForm.startDate || !fyForm.endDate}
                className="rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
              >
                {fySaving ? t("hint.savingLabel") : fyEditing ? t("hint.saveChangesLabel") : t("hint.createYearLabel")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Fiscal Year Action Confirmation Modal ───────────── */}
      {fyConfirm && (() => {
        const { action, year, swap, swapIsWorking } = fyConfirm
        const isWorkingYear = activeFiscalYear?.id === year.id
        const title =
          action === 'close' ? 'Close Fiscal Year' :
            action === 'open' ? 'Open Fiscal Year' :
              t('settings.setAsWorkingYear', 'Set as Working Year')
        const confirmLabel =
          action === 'close' ? 'Close Year' :
            action === 'open' ? 'Open Year' :
              t('settings.setAsWorkingYear', 'Set as Working Year')
        const swapNote = swap
          ? `Only one fiscal year can be active at a time. ${action === 'open' ? `Opening ${year.label}` : `Setting ${year.label} as the working year`} will close ${swap.label}${swapIsWorking ? ' — the current working year' : ''}.`
          : null
        const closeWarn =
          action === 'close' && isWorkingYear
            ? `${year.label} is the current working year. After closing it, no fiscal year will be active for new entries.`
            : null
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-800">{title}</h3>
                <button type="button" onClick={() => setFyConfirm(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                  <X size={16} />
                </button>
              </div>
              <div className="space-y-3 text-sm text-slate-600">
                <p>
                  {action === 'close'
                    ? `Close ${year.label}? Entries dated in this year will become read-only.`
                    : action === 'open'
                      ? `Open ${year.label}? Entries dated in this year will be editable again.`
                      : `Set ${year.label} as the working year for new entries and transaction numbering?`}
                </p>
                {swapNote && (
                  <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                    {swapNote}
                  </p>
                )}
                {closeWarn && (
                  <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                    {closeWarn}
                  </p>
                )}
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFyConfirm(null)}
                  className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void fyConfirmGo()}
                  className={`rounded px-4 py-2 text-sm font-medium text-white hover:opacity-90 ${action === 'close' ? 'bg-amber-600' : 'bg-crimson-600'
                    }`}
                >
                  {confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {activeSection === 'default-accounts' && (
        <Section
          title={t('settings.defaultAccounts', 'Default Accounts')}
          subtitle={t('settings.accountsSubtitle', 'Map GL accounts to posting roles — drag to reorder')}
          icon={Wallet}
          hasChanges={defAccountsDirty}
          saved={defAccountsSaved}
          onSave={() => void persistDefAccounts()}
          onCancel={cancelDefAccounts}
        >
          <div className="space-y-1">
            {defAccountOrder.map((key, idx) => {
              const f = ACCOUNT_FIELDS.find((af) => af.key === key)
              if (!f) return null
              const isDragging = dragIdx === idx
              const isOver = overIdx === idx && dragIdx !== null && dragIdx !== idx
              return (
                <div
                  key={f.key}
                  draggable
                  onDragStart={() => onDragStart(idx)}
                  onDragOver={(e) => onDragOver(e, idx)}
                  onDragEnd={onDragEnd}
                  onDragLeave={onDragLeave}
                  className={`group flex items-center gap-2 rounded-md px-2 py-1.5 transition-all ${isDragging
                      ? 'opacity-40 scale-[0.98] bg-crimson-50 ring-1 ring-crimson-200'
                      : isOver
                        ? 'bg-crimson-50 ring-1 ring-crimson-300 ring-dashed -my-0.5'
                        : 'hover:bg-slate-50'
                    }`
                  }
                >
                  {/* Drag handle */}
                  <div className="shrink-0 cursor-grab text-slate-300 transition-colors hover:text-slate-500 active:cursor-grabbing">
                    <GripVertical size={14} />
                  </div>

                  {/* Role label */}
                  <label className="w-48 shrink-0 text-sm font-medium text-slate-600">
                    {f.label}
                  </label>

                  {/* Custom account select */}
                  <div className="flex-1">
                    <AccountSelect
                      accounts={coaAccounts}
                      value={defAccounts[f.key] || ''}
                      onChange={(v) => setDefAccounts((prev) => ({ ...prev, [f.key]: v }))}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-3 text-xs text-slate-400">
            These defaults are used when posting transactions. Missing accounts block posting until configured.
            Drag rows to reorder posting roles.
          </p>
        </Section>
      )}

      {/* ── 5a. Donation & membership accounting policy ─────────── */}
      {activeSection === 'donation-membership' && (
        <Section
          title={t('settings.donationMembershipPolicy', 'Donation & Membership Accounting Policy')}
          subtitle={t('settings.donationMembershipPolicySubtitle', 'Recognition policy and GL mappings for donations, funds and fees')}
          icon={Heart}
          hasChanges={policyDirty}
          saved={policySaved}
          onSave={persistPolicy}
          onCancel={cancelPolicy}
        >
          <p className="mb-3 rounded border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {t('settings.policyRequiredHint', 'These mappings are required before posting deferred / restricted / in-kind cases; they are set by the accountant.')}
          </p>
          <p className="mb-5 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {t('settings.centralCompanyOnlyHint', 'Donation and membership receipts are recorded in the central company\'s books only. Branch (illaka) companies cannot post these receipts — switch to the central company before recording.')}
          </p>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Donation policy */}
            <div>
              <h3 className="text-sm font-semibold text-slate-700">
                {t('settings.donationPolicyHeading', 'Donation policy')}
              </h3>
              <div className="mt-3 space-y-3">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-600">
                    {t('settings.restrictedHandling', 'Restricted donations')}
                  </span>
                  <select
                    value={donationPolicyForm.restrictedHandling}
                    onChange={(e) =>
                      setDonationPolicyForm((prev) => ({
                        ...prev,
                        restrictedHandling: e.target.value as DonationPolicyForm['restrictedHandling'],
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-crimson-400 focus:outline-none"
                  >
                    <option value="income">{t('settings.restrictedHandlingIncome', 'Income (tagged to the fund)')}</option>
                    <option value="deferred-liability">{t('settings.restrictedHandlingDeferred', 'Deferred liability (recognise later)')}</option>
                    <option value="refundable-advance">{t('settings.restrictedHandlingRefundable', 'Refundable advance')}</option>
                  </select>
                  <span className="mt-1 block text-[11px] text-slate-400">
                    {t('settings.restrictedHandlingHint', 'How a restricted donation is credited — restricted does not automatically mean liability.')}
                  </span>
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-600">
                    {t('settings.donatedServicesPolicy', 'Donated services')}
                  </span>
                  <select
                    value={donationPolicyForm.donatedServicesPolicy}
                    onChange={(e) =>
                      setDonationPolicyForm((prev) => ({
                        ...prev,
                        donatedServicesPolicy: e.target.value as DonationPolicyForm['donatedServicesPolicy'],
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-crimson-400 focus:outline-none"
                  >
                    <option value="memo-only">{t('settings.donatedServicesMemoOnly', 'Register only — no GL effect')}</option>
                    <option value="income-and-expense">{t('settings.donatedServicesIncomeExpense', 'Recognise as income and expense')}</option>
                  </select>
                  <span className="mt-1 block text-[11px] text-slate-400">
                    {t('settings.donatedServicesPolicyHint', 'Donated services are not automatically recognised as GL income.')}
                  </span>
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-600">
                    {t('settings.inKindAssetPolicy', 'Donated assets')}
                  </span>
                  <select
                    value={donationPolicyForm.inKindAssetPolicy}
                    onChange={(e) =>
                      setDonationPolicyForm((prev) => ({
                        ...prev,
                        inKindAssetPolicy: e.target.value as DonationPolicyForm['inKindAssetPolicy'],
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-crimson-400 focus:outline-none"
                  >
                    <option value="capitalise">{t('settings.inKindCapitalise', 'Capitalise to the fixed-asset register')}</option>
                    <option value="expense">{t('settings.inKindExpense', 'Expense immediately')}</option>
                  </select>
                  <span className="mt-1 block text-[11px] text-slate-400">
                    {t('settings.inKindAssetPolicyHint', 'Treatment for donated assets such as equipment, vehicles and property.')}
                  </span>
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-600">
                    {t('settings.inKindConsumablePolicy', 'Donated consumables')}
                  </span>
                  <select
                    value={donationPolicyForm.inKindConsumablePolicy}
                    onChange={(e) =>
                      setDonationPolicyForm((prev) => ({
                        ...prev,
                        inKindConsumablePolicy: e.target.value as DonationPolicyForm['inKindConsumablePolicy'],
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-crimson-400 focus:outline-none"
                  >
                    <option value="inventory">{t('settings.inKindConsumableInventory', 'Hold as inventory')}</option>
                    <option value="expense">{t('settings.inKindConsumableExpense', 'Expense on receipt')}</option>
                  </select>
                  <span className="mt-1 block text-[11px] text-slate-400">
                    {t('settings.inKindConsumablePolicyHint', 'Treatment for donated consumables.')}
                  </span>
                </label>

                <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                  <input
                    type="checkbox"
                    checked={donationPolicyForm.donationApprovalEnabled}
                    onChange={(e) =>
                      setDonationPolicyForm((prev) => ({ ...prev, donationApprovalEnabled: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-crimson-600"
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">
                      {t('settings.donationApprovalEnabled', 'Require approval before posting donations')}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      {t('settings.donationApprovalHint', 'When on, a donation receipt must be submitted and approved before it can be posted.')}
                    </span>
                  </span>
                </label>
              </div>
            </div>

            {/* Membership policy */}
            <div>
              <h3 className="text-sm font-semibold text-slate-700">
                {t('settings.membershipPolicyHeading', 'Membership policy')}
              </h3>
              <div className="mt-3 space-y-3">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-600">
                    {t('settings.deferralPolicy', 'Membership fee recognition')}
                  </span>
                  <select
                    value={membershipPolicyForm.deferralPolicy}
                    onChange={(e) =>
                      setMembershipPolicyForm((prev) => ({
                        ...prev,
                        deferralPolicy: e.target.value as MembershipPolicyForm['deferralPolicy'],
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-crimson-400 focus:outline-none"
                  >
                    <option value="recognise-immediately">{t('settings.deferralImmediate', 'Recognise fee income on receipt')}</option>
                    <option value="defer">{t('settings.deferralDefer', 'Defer — recognise over the membership period')}</option>
                  </select>
                  <span className="mt-1 block text-[11px] text-slate-400">
                    {t('settings.deferralPolicyHint', 'Lifetime fees are always recognised on receipt.')}
                  </span>
                </label>

                <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                  <input
                    type="checkbox"
                    checked={membershipPolicyForm.membershipApprovalEnabled}
                    onChange={(e) =>
                      setMembershipPolicyForm((prev) => ({ ...prev, membershipApprovalEnabled: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-crimson-600"
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">
                      {t('settings.membershipApprovalEnabled', 'Require approval before posting membership fees')}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      {t('settings.membershipApprovalHint', 'When on, a membership receipt must be submitted and approved before it can be posted.')}
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                  <input
                    type="checkbox"
                    checked={membershipPolicyForm.prorateRefunds}
                    onChange={(e) =>
                      setMembershipPolicyForm((prev) => ({ ...prev, prorateRefunds: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-crimson-600"
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">
                      {t('settings.prorateRefunds', 'Suggest a pro-rated refund on cancellation')}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      {t('settings.prorateRefundsHint', 'Advisory only — the refund voucher is still entered manually.')}
                    </span>
                  </span>
                </label>
              </div>
            </div>
          </div>

          <h3 className="mt-6 text-sm font-semibold text-slate-700">
            {t('settings.accountsMappingHeading', 'Account mappings')}
          </h3>
          {policyMappingGaps > 0 && (
            <p className="mt-2 rounded border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {t(
                'settings.policyUnmappedHint',
                '{n} account mappings are still unset — the accountant must map them before deferred, restricted or in-kind cases can be posted.',
              ).replace('{n}', String(policyMappingGaps))}
            </p>
          )}
          <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.unrestrictedIncomeAccount', 'Unrestricted donation income')}
              hint={t('settings.unrestrictedIncomeAccountHint', 'Falls back to the Donation account.')}
              value={donationPolicyForm.unrestrictedIncomeAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, unrestrictedIncomeAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.restrictedIncomeAccount', 'Restricted donation income')}
              hint={t('settings.restrictedIncomeAccountHint', 'Used when restricted donations are recognised as income.')}
              value={donationPolicyForm.restrictedIncomeAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, restrictedIncomeAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.deferredLiabilityAccount', 'Deferred donation liability')}
              hint={t('settings.deferredLiabilityAccountHint', 'Used when restricted donations are deferred.')}
              value={donationPolicyForm.deferredLiabilityAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, deferredLiabilityAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.refundableAdvanceAccount', 'Refundable donation advance')}
              hint={t('settings.refundableAdvanceAccountHint', 'Liability for donations that may be refunded.')}
              value={donationPolicyForm.refundableAdvanceAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, refundableAdvanceAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.inKindAssetCostAccount', 'In-kind asset at cost')}
              hint={t('settings.inKindAssetCostAccountHint', 'Falls back to Fixed Asset at Cost.')}
              value={donationPolicyForm.inKindAssetCostAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, inKindAssetCostAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.inKindExpenseAccount', 'In-kind expense')}
              hint={t('settings.inKindExpenseAccountHint', 'Donated consumables and donated services.')}
              value={donationPolicyForm.inKindExpenseAccount}
              onChange={(v) => setDonationPolicyForm((prev) => ({ ...prev, inKindExpenseAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.membershipFeeIncomeAccount', 'Membership fee income')}
              hint={t('settings.membershipFeeIncomeAccountHint', 'Falls back to the global Membership Fees account.')}
              value={membershipPolicyForm.membershipFeeIncomeAccount}
              onChange={(v) => setMembershipPolicyForm((prev) => ({ ...prev, membershipFeeIncomeAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.membershipDiscountAccount', 'Membership discount / concession')}
              hint={t('settings.membershipDiscountAccountHint', 'Optional. Receives the discount portion of a fee receipt.')}
              value={membershipPolicyForm.membershipDiscountAccount}
              onChange={(v) => setMembershipPolicyForm((prev) => ({ ...prev, membershipDiscountAccount: v }))}
            />
            <PolicyAccountRow
              accounts={coaAccounts}
              label={t('settings.deferredMembershipIncomeAccount', 'Deferred membership income')}
              hint={t('settings.deferredMembershipIncomeAccountHint', 'Used when membership income is deferred.')}
              value={membershipPolicyForm.deferredMembershipIncomeAccount}
              onChange={(v) => setMembershipPolicyForm((prev) => ({ ...prev, deferredMembershipIncomeAccount: v }))}
            />
          </div>
        </Section>
      )}

      {/* ── 5b. Chart of Accounts — summary card ───────────────── */}
      {/* Full account CRUD lives in the unified Chart of Accounts module;
          Settings keeps only the summary and the default posting accounts. */}
      {activeSection === 'coa' && (
        <Section
          title={t('settings.chartOfAccounts', 'Chart of Accounts')}
          subtitle={t('settings.coaSummary', '{a} accounts · {g} groups')
            .replace('{a}', String(coaAccounts.length))
            .replace('{g}', String(coaGroups.length))}
          icon={FolderTree}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/60 px-4 py-3">
            <div className="text-sm text-slate-600">
              <p className="font-medium text-slate-700">
                {coaLoading
                  ? 'Loading…'
                  : t('settings.coaSummaryHeadings', '{a} accounts · {g} headings')
                      .replace('{a}', String(coaAccounts.length))
                      .replace('{g}', String(coaGroups.length))}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Accounts, headings, templates and consolidation mappings are managed in one place.
                Default posting accounts below are separate: they tell the app which account to use
                for sales, receipts and other automatic postings.
              </p>
            </div>
            <Link
              to="/accounts"
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <FolderTree size={12} /> Manage chart of accounts
            </Link>
          </div>

          {!coaLoading && coaAccounts.length === 0 && (
            <p className="mt-3 text-xs text-slate-500">
              This company has no accounts yet. Open the Chart of Accounts module to create the
              standard chart first.
            </p>
          )}
        </Section>
      )}

      {/* ── 6. Language / भाषा ─────────────────────────────────── */}
      {activeSection === 'language' && (
        <Section
          title={t('lang.title', 'Language')}
          subtitle={t('lang.subtitle', 'Choose the interface language')}
          icon={Type}
        >
          <LanguageToggle />
        </Section>
      )}

      {/* ── 7. Number Series / क्रमांक शृंखला ─────────────────────── */}
      {activeSection === 'sequences' && (
        <Section
          title={t('settings.numberSeries', 'Number series')}
          subtitle={sequences.length
            ? t('settings.seriesCount', '{n} series').replace('{n}', String(sequences.length))
            : t('settings.noSeriesYet', 'No series yet — add one below')}
          icon={Hash}
        >
          {/* Add button */}
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs text-slate-400">
              {sequences.length} {t('settings.seriesSummary', 'series · Prefix per document type · FY-scoped series reset each year')}
            </span>
            <button
              type="button"
              onClick={openSeriesNew}
              className="flex items-center gap-1.5 rounded-md bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
            >
              <Plus size={14} /> {t('settings.addSeries', 'Add Series')}
            </button>
          </div>

          {/* Series table */}
          {sequences.length === 0 ? (
            <div className="rounded border border-dashed border-slate-300 py-6 text-center text-sm text-slate-400">
              {t('settings.noSeriesDefined', 'No number series defined yet. Click')}{' '}
              <span className="font-medium">{t('settings.addSeries', 'Add Series')}</span>{' '}
              {t('settings.noSeriesHint', 'to create one. Each series assigns a prefix to a document type — e.g.')}{' '}
              <span className="font-mono">SI-</span>{' '}
              {t('settings.forSalesInvoice', 'for Sales Invoice.')}
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">{t('settings.thName', 'Name')}</th>
                    <th className="px-3 py-2">{t('settings.thDocType', 'Doc Type')}</th>
                    <th className="px-3 py-2">{t('settings.thPrefix', 'Prefix')}</th>
                    <th className="px-3 py-2 text-right">{t('settings.seriesNumber', 'Series #')}</th>
                    <th className="px-3 py-2">{t('settings.columnStatus', 'Status')}</th>
                    <th className="px-3 py-2">FY</th>
                    <th className="px-3 py-2 text-right">Last #</th>
                    <th className="px-3 py-2 text-right">Next #</th>
                    <th className="px-3 py-2 text-right">{t('settings.thActions', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sequences.map((s) => {
                    // The series never issues a number below its series number.
                    const next = nextSeriesNumber(s)
                    const enabled = s.status !== 'disabled'
                    return (
                      <tr key={s.id} className="border-b border-slate-100 last:border-0">
                        <td className="px-3 py-2 font-medium text-slate-800">{s.name}</td>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            <Type size={10} />
                            {SERIES_DOC_TYPE_OPTIONS.find((o) => o.value === s.docType)?.label || s.docType}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600">
                          {s.prefix || '<none>'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-700">
                          {s.startNumber || 1}
                          {!s.incremental && (
                            <span className="ml-1 rounded bg-amber-50 px-1 text-[10px] font-sans font-medium text-amber-700">
                              {t('settings.seriesManual', 'manual')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => void seriesToggleStatus(s)}
                            title={
                              enabled
                                ? t('settings.disableSeriesHint', 'Click to disable — the series stops issuing automatic numbers.')
                                : t('settings.enableSeriesHint', 'Click to enable automatic numbering again.')
                            }
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                              enabled
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                            }`}
                          >
                            {enabled
                              ? t('settings.seriesEnabled', 'Enabled')
                              : t('settings.seriesDisabled', 'Disabled')}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {s.fiscalYearLabel || s.fiscalYearId ? (
                            <span className="inline-flex items-center gap-1 text-xs">
                              <CalendarDays size={10} className="text-slate-400" />
                              {s.fiscalYearLabel || `FY ${s.fiscalYearId}`}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">{t('settings.globalBadge', 'Global')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800">{s.lastNumber}</td>
                        <td className="px-3 py-2 text-right font-mono font-medium text-emerald-700">{next}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openSeriesEdit(s)}
                              title={t('settings.editSeries', 'Edit series')}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => seriesDelete(s)}
                              disabled={s.lastNumber > 0}
                              title={s.lastNumber > 0 ? 'Cannot delete — documents already posted using this series.' : 'Delete series'}
                              className={`rounded p-1 transition-colors ${s.lastNumber > 0
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : 'text-slate-400 hover:bg-red-50 hover:text-red-500'
                                }`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Reset bar (existing functionality) */}
          {resetKey && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <span className="text-sm text-slate-700">
                Reset <span className="font-mono font-medium">{resetKey}</span> to:
              </span>
              <input
                type="number"
                min="0"
                value={resetValue}
                onChange={(e) => setResetValue(e.target.value)}
                className="w-24 rounded border border-slate-300 px-2 py-1 text-sm font-mono outline-none focus:border-slate-500"
              />
              <button
                onClick={async () => {
                  const val = parseInt(resetValue) || 0
                  if (!window.confirm(`Reset ${resetKey} to ${val}? The next transaction will use ${val + 1}.`)) return
                  setResetting(true)
                  try {
                    await api(`/doc-sequences/${sequences.find((s) => s.key === resetKey)?.id}`, {
                      method: 'PATCH',
                      body: { lastNumber: val },
                    })
                    setResetKey('')
                    await loadSequences()
                  } catch (err: unknown) {
                    setError(err instanceof Error ? err.message : 'Failed to reset')
                  }
                  setResetting(false)
                }}
                disabled={resetting}
                className="rounded bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-40"
              >
                {resetting ? 'Saving…' : 'Confirm'}
              </button>
              <button
                onClick={() => setResetKey('')}
                className="text-xs text-slate-400 hover:text-slate-700"
              >
                Cancel
              </button>
            </div>
          )}

          <p className="mt-3 text-xs text-slate-400">
            {t('settings.seriesDetermineNumbers', 'Series determine document numbers like')}{' '}
            <span className="font-mono">SI-2083-84-0001</span>. {t('settings.fyResetNote', 'FY-scoped series reset each fiscal year.')}{' '}
            {t('settings.postedSeriesLock', 'Series with posted documents cannot be deleted.')}
          </p>
        </Section>
      )}

      {/* ── Add / Edit Series Modal ─────────────────────────── */}
      {seriesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-800">
                {seriesEditingId != null ? t('settings.editSeries', 'Edit Series') : t('settings.addSeries', 'Add Series')}
              </h3>
              <button
                type="button"
                onClick={closeSeriesModal}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-4">
              {/* Doc Type — required */}
              <div>
                <label className="mb-1.5 block text-sm text-slate-600">
                  Document Type <span className="text-crimson-600 font-bold ml-0.5">*</span>
                </label>
                <SearchSelect
                  value={seriesForm.docType}
                  onChange={(v) => setSeriesForm((f) => ({ ...f, docType: v }))}
                  placeholder="— select document type —"
                  options={SERIES_DOC_TYPE_OPTIONS}
                />
              </div>

              {/* Prefix */}
              <div>
                <label className="mb-1.5 block text-sm text-slate-600">{t('settings.prefixLabel', 'Prefix')}</label>
                <input
                  type="text"
                  value={seriesForm.prefix}
                  onChange={(e) => setSeriesForm((f) => ({ ...f, prefix: e.target.value }))}
                  placeholder={SERIES_DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || ''}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 h-[38px]"
                />
                {seriesForm.docType && (
                  <p className="mt-1 text-xs text-slate-400">
                    Example:{' '}
                    <span className="font-mono">
                      {seriesForm.prefix || 'SI-'}{' '}
                      {SERIES_DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label}
                    </span>
                  </p>
                )}
              </div>

              {/* Series Number + Incremental */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="series-start-number"
                    className="mb-1.5 block text-sm text-slate-600"
                  >
                    {t('settings.seriesNumberLabel', 'Series Number')}
                  </label>
                  <input
                    id="series-start-number"
                    type="number"
                    min={1}
                    value={seriesForm.startNumber}
                    onChange={(e) => setSeriesForm((f) => ({ ...f, startNumber: e.target.value }))}
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono outline-none focus:border-slate-500 h-[38px]"
                  />
                  <p className="mt-1 text-xs text-slate-400">
                    {t('settings.seriesNumberHint', 'First number this series may issue — numbering never goes below it.')}
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="series-status"
                    className="mb-1.5 block text-sm text-slate-600"
                  >
                    {t('settings.seriesStatusLabel', 'Status')}
                  </label>
                  <select
                    id="series-status"
                    value={seriesForm.status}
                    onChange={(e) =>
                      setSeriesForm((f) => ({ ...f, status: e.target.value as 'enabled' | 'disabled' }))
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 h-[38px]"
                  >
                    <option value="enabled">{t('settings.seriesEnabled', 'Enabled')}</option>
                    <option value="disabled">{t('settings.seriesDisabled', 'Disabled')}</option>
                  </select>
                  <p className="mt-1 text-xs text-slate-400">
                    {t('settings.seriesStatusHint', 'Disabled series stop issuing automatic numbers.')}
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-2 rounded border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={seriesForm.incremental}
                  onChange={(e) => setSeriesForm((f) => ({ ...f, incremental: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-crimson-600"
                />
                <span className="text-sm text-slate-700">
                  {t('settings.seriesIncremental', 'Incremental (auto-number)')}
                  <span className="mt-0.5 block text-xs text-slate-400">
                    {t(
                      'settings.seriesIncrementalHint',
                      'On: each document takes the next number automatically. Off: type the number on the voucher (manual series).',
                    )}
                  </span>
                </span>
              </label>

              {/* Fiscal Year — optional */}
              <div>
                <label className="mb-1.5 block text-sm text-slate-600">
                  Fiscal Year <span className="text-slate-300">(optional)</span>
                </label>
                <div className="mt-1">
                  <SearchSelect
                    value={seriesForm.fiscalYearId}
                    onChange={(v) => setSeriesForm((f) => ({ ...f, fiscalYearId: v }))}
                    placeholder="— global counter (no FY) —"
                    options={fiscalYears.map((fy) => ({
                      value: String(fy.id),
                      label: fy.label || `FY ${fy.startDate}`,
                      sublabel: fy.status === 'closed' ? 'closed' : 'active',
                    }))}
                  />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {t('settings.fySeriesResetHint', 'If set, this series resets each fiscal year. Leave empty for a global counter that never resets.')}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeSeriesModal}
                className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void seriesSave()}
                disabled={seriesSaving}
                className="rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
              >
                {seriesSaving ? t('settings.saving', 'Saving…') : seriesEditingId != null ? t('settings.saveChanges', 'Save Changes') : t('settings.createSeries', 'Create Series')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 8. Account ───────────────────────────────────────── */}
      {activeSection === 'account' && (
        <Section
          title={t('settings.accountTitle', 'Account')}
          subtitle={t('settings.tutorialAndSignOut', 'Tutorial & sign out')}
          icon={HelpCircle}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem('tour-seen')
                window.location.reload()
              }}
              className="flex items-center gap-2 rounded border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50"
            >
              <HelpCircle size={14} />
              {t('hint.showTutorial', 'Show Tutorial')}
            </button>
            <button
              type="button"
              onClick={async () => {
                await authClient.signOut()
                await clearCachedSession()
                navigate('/')
              }}
              className="flex items-center gap-2 rounded border border-red-200 px-4 py-2 text-sm text-red-600 hover:bg-red-50"
            >
              <LogOut size={14} />
              Sign Out
            </button>
          </div>
        </Section>
      )}

      {coaExportOpen && (
        <ExportModal
          defaultCollection="gl-accounts"
          onClose={() => setCoaExportOpen(false)}
        />
      )}

      {coaImportData && (
        <ImportPreviewModal
          collection={coaImportData.collection}
          docs={coaImportData.docs}
          onClose={() => setCoaImportData(null)}
          onImported={() => {
            setCoaImportData(null)
            loadCoa()
          }}
        />
      )}

      {/* ── Add / Edit Sub-Company (Tenant) Modal ─────────── */}
      {tenantModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-800">
                {editingTenant
                  ? tenantType === 'central'
                    ? 'Edit Parent Company'
                    : 'Edit Sub-Company'
                  : tenantType === 'central'
                  ? 'Add Parent Company'
                  : 'Add Sub-Company'}
              </h3>
              <button
                type="button"
                onClick={() => setTenantModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            {tenantError && (
              <div className="mb-4 rounded border border-red-200 bg-red-50 p-2.5 text-xs text-red-600">
                {tenantError}
              </div>
            )}

            <form onSubmit={handleSaveTenant} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  Name <span className="text-crimson-600 font-bold ml-0.5">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={tenantName}
                  onChange={(e) => {
                    setTenantName(e.target.value)
                    if (!editingTenant && !tenantSlug) {
                      setTenantSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''))
                    }
                  }}
                  placeholder={tenantType === 'central' ? 'e.g. ABC Company' : 'e.g. ABC sub-company -1'}
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">{t('settings.entityLevel', 'Entity Level')}</label>
                  <select
                    value={tenantType}
                    onChange={(e) => {
                      const next = e.target.value as 'central' | 'illaka'
                      setTenantType(next)
                      if (next === 'central') setTenantParentId('')
                    }}
                    className={inputCls}
                  >
                    <option value="central">{t('settings.entityParent', 'Parent Company')}</option>
                    <option value="illaka">{t('settings.entityBranch', 'Sub-Company / Branch')}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">{t('settings.codeLabel', 'Code')}</label>
                  <input
                    type="text"
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value.toUpperCase())}
                    placeholder={tenantType === 'central' ? 'e.g. ABC' : 'e.g. ABC-01'}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>

              {tenantType === 'illaka' && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">
                    Parent Company <span className="text-crimson-600 font-bold ml-0.5">*</span>
                  </label>
                  <select
                    value={tenantParentId}
                    onChange={(e) => setTenantParentId(e.target.value)}
                    className={inputCls}
                    required
                  >
                    <option value="">— Select Parent Company —</option>
                    {parentCompanies
                      .filter((p: any) => !editingTenant || p.id !== editingTenant.id)
                      .map((p: any) => (
                        <option key={p.id} value={p.id}>
                          🏢 {p.name} {p.code ? `(${p.code})` : ''}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  Slug (URL identifier) <span className="text-crimson-600 font-bold ml-0.5">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={tenantSlug}
                  onChange={(e) => setTenantSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, ''))}
                  placeholder="e.g. ilaka-01"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">{t('settings.panLabel', 'PAN / Tax ID')}</label>
                <input
                  type="text"
                  value={tenantPan}
                  onChange={(e) => setTenantPan(e.target.value)}
                  placeholder="e.g. 600123456"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">{t('settings.phoneLabel', 'Phone')}</label>
                  <input
                    type="tel"
                    value={tenantPhone}
                    onChange={(e) => setTenantPhone(e.target.value)}
                    placeholder="e.g. 01-5544332"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">{t('settings.emailLabel', 'Email')}</label>
                  <input
                    type="email"
                    value={tenantEmail}
                    onChange={(e) => setTenantEmail(e.target.value)}
                    placeholder="e.g. ilaka01@syasyahsamaj.com"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="tenantActiveCheck"
                  checked={tenantActive}
                  onChange={(e) => setTenantActive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <label htmlFor="tenantActiveCheck" className="text-sm font-medium text-slate-700">
                  Active for accounting & operations
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setTenantModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTenant}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {savingTenant
                    ? 'Saving…'
                    : editingTenant
                    ? 'Save Changes'
                    : tenantType === 'central'
                    ? 'Create Parent Company'
                    : 'Create Sub-Company'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
