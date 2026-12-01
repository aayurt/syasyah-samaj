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
  HelpCircle,
  Lock,
  LogOut,
  Pencil,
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
} from 'lucide-react'
import { api, fmt, protectGlobalsFields, useSyncState } from '../lib/api'
import { authClient, clearCachedSession, isAdminUser, isSuperAdminUser } from '../lib/auth'
import { adToBsString, formatDate } from '../lib/nepaliDate'
import { useCalendar } from '../lib/calendar'
import { useFiscalYear, findOverlappingFiscalYear } from '../lib/fiscalYear'
import ExportModal from '../components/ExportModal'
import ImportPreviewModal from '../components/ImportPreviewModal'
import { parseImportFile } from '../lib/importExport'
import { useTenant } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import { CURRENCIES } from '../lib/types'
import type { Account, AccountGroup, AccountType, BillingSettings, Currency, FiscalYear } from '../lib/types'
import { useLang, useT } from '../lib/i18n'
import { useTooltips } from '../hooks/useTooltips'
import NepaliDateInput from '../components/NepaliDateInput'
import AccountSelect from '../components/AccountSelect'
import SearchSelect from '../components/SearchSelect'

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
            title="Back to Settings"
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
// Document type options for number series.
// Duplicated from src/collections/DocSequences/index.ts (DOC_TYPE_OPTIONS).
// Keep in sync with the backend source.
const DOC_TYPE_OPTIONS = [
  { label: 'Sales Invoice', value: 'sales-invoice' },
  { label: 'Purchase Invoice', value: 'purchase-invoice' },
  { label: 'Receipt Voucher', value: 'receipt-voucher' },
  { label: 'Payment Voucher', value: 'payment-voucher' },
  { label: 'Journal Voucher', value: 'journal-voucher' },
  { label: 'Contra Voucher', value: 'contra-voucher' },
  { label: 'Credit Note', value: 'credit-note' },
  { label: 'Debit Note', value: 'debit-note' },
  { label: 'GRN', value: 'grn' },
  { label: 'Delivery Challan', value: 'delivery-challan' },
]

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
  const { tenantId, tenants, setTenantId } = useTenant()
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

  const parentCompanies = useMemo(() => {
    return subCompanies.filter(
      (tn) => tn.type === 'central' || (!tn.parent && tn.code === 'C00') || !tn.parent,
    )
  }, [subCompanies])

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

  const loadSubCompanies = useCallback(() => {
    setLoadingTenants(true)
    api<{ docs: any[] }>('/tenants', { query: { limit: 100, depth: 0, sort: 'name' } })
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
  const savedCompany = useRef<{ name: string; pan: string; contact: string; email: string; address: string; logo: string; currency: Currency; isProfitMaking: boolean }>({ name: '', pan: '', contact: '', email: '', address: '', logo: '', currency: 'NPR', isProfitMaking: true })
  const companyDirty =
    companyName !== savedCompany.current.name ||
    companyPan !== savedCompany.current.pan ||
    companyContact !== savedCompany.current.contact ||
    companyEmail !== savedCompany.current.email ||
    companyAddress !== savedCompany.current.address ||
    companyLogo !== savedCompany.current.logo ||
    companyCurrency !== savedCompany.current.currency ||
    isProfitMaking !== savedCompany.current.isProfitMaking
  const [companySaved, setCompanySaved] = useState(false)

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
  })

  const openSeriesNew = () => {
    setSeriesForm({ docType: '', prefix: '', fiscalYearId: '' })
    setSeriesEditingId(null)
    setSeriesModalOpen(true)
  }

  const openSeriesEdit = (s: (typeof sequences)[0]) => {
    setSeriesForm({
      docType: s.docType,
      prefix: s.prefix,
      fiscalYearId: s.fiscalYearId ? String(s.fiscalYearId) : '',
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
      const body: Record<string, unknown> = {
        docType: seriesForm.docType,
        prefix: seriesForm.prefix || undefined,
      }
      if (seriesForm.fiscalYearId) body.fiscalYear = Number(seriesForm.fiscalYearId)

      if (seriesEditingId != null) {
        // ── EDIT ──
        await api(`/doc-sequences/${seriesEditingId}`, { method: 'PATCH', body })
        pushToast('success', 'Series updated', DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || seriesForm.docType)
      } else {
        // ── CREATE ──
        await api('/doc-sequences', { method: 'POST', body })
        pushToast('success', 'Series created', DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || seriesForm.docType)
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
      savedCompany.current = { name: cn, pan: cp, contact: cc, email: ce, address: ca, logo: cl, currency: ccy, isProfitMaking: pm }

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

      loaded.current = true
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load settings')
    }
  }

  const loadSequences = async () => {
    try {
      const res = await api<{
        docs: {
          id: number
          key: string
          name: string
          docType: string
          prefix: string
          fiscalYear?: number | { id: number; label?: string | null } | null
          lastNumber: number
        }[]
      }>('/doc-sequences', { query: { limit: 100, sort: 'key', depth: 1 } })
      const docs = res.docs || []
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
        })),
      )
    } catch { /* non-critical */ }
  }

  const loadCoa = async () => {
    setCoaLoading(true)
    try {
      const [a, g, b] = await Promise.all([
        api<{ docs: Account[] }>('/gl-accounts', { query: { depth: 1, sort: 'name', limit: 500 } }),
        api<{ docs: AccountGroup[] }>('/account-groups', { query: { depth: 0, sort: 'name', limit: 100 } }),
        api<{ docs: { account: { id: number }; balance: number }[] }>('/gl-accounts/balances', { query: { depth: 0, limit: 500 } }),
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
    loadSequences()
    loadCoa()
  }, [])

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

  const persistCompany = () => {
    const body = { companyName, companyPan, companyContact, companyEmail, companyAddress, companyLogo, defaultCurrency: companyCurrency, isProfitMaking }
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
    }
    setCompanySaved(true)
    setTimeout(() => setCompanySaved(false), 2000)
    // Fire-and-forget: sync to server in background
    api('/globals/billing-settings', { method: 'POST', body }).catch(() => { })
    // The org profile itself lives on the parent company.
    if (isSuperAdmin && activeOrgTenant) {
      api(`/tenants/${activeOrgTenant.id}`, {
        method: 'PATCH',
        immediate: true,
        body: { isNonProfit: !isProfitMaking },
      })
        .then(() => window.dispatchEvent(new Event('billing-settings-changed')))
        .catch(() => { })
    }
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
        'Cannot set working year',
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
      id: 'calendar',
      title: t('settings.calendar'),
      subtitle: calSummary,
      icon: Calendar,
    },
    {
      id: 'company',
      title: t('settings.companyProfile'),
      subtitle: companyName || t('hint.company'),
      icon: Building2,
    },
    {
      id: 'fiscal',
      title: t('settings.fiscalSettings'),
      subtitle: selectedFiscalYear
        ? `${t('fy.workingYear')}: ${selectedFiscalYear.label || selectedFiscalYear.startDate}${selectedFiscalYear.status === 'closed' ? ` (${t('hint.fyStatusClosed')})` : ''}`
        : t('hint.fiscalYears'),
      icon: Wallet,
    },
    {
      id: 'features',
      title: t('settings.featureToggles', 'Feature Toggles'),
      subtitle: `${payrollEnabled ? 'Payroll ON' : 'Payroll OFF'} · ${bankRecEnabled ? 'Bank Rec ON' : 'Bank Rec OFF'}`,
      icon: ToggleLeft,
    },
    {
      id: 'default-accounts',
      title: t('settings.defaultAccounts', 'Default Accounts'),
      subtitle: t('settings.accountsSubtitle', 'Map GL accounts to posting roles'),
      icon: Wallet,
    },
    {
      id: 'coa',
      title: t('settings.chartOfAccounts', 'Chart of Accounts'),
      subtitle: `${coaAccounts.length} accounts · ${coaGroups.length} groups`,
      icon: FolderTree,
    },
    {
      id: 'language',
      title: t('settings.language', 'Language'),
      subtitle: 'English / नेपाली',
      icon: Type,
    },
    {
      id: 'sequences',
      title: t('settings.numberSeries', 'Number Series'),
      subtitle: sequences.length ? `${sequences.length} series` : t('settings.noSeriesYet', 'No series yet'),
      icon: Hash,
    },
    {
      id: 'account',
      title: 'Account',
      subtitle: t('settings.tutorialAndSignOut', 'Tutorial & sign out'),
      icon: HelpCircle,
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
          <p className="mt-1 text-sm text-slate-500">Manage organization preferences, ledger defaults, and system configuration.</p>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            {settingsCards.map((card) => {
              const Icon = card.icon
              return (
                <Link
                  key={card.id}
                  to={`/settings/${card.id}`}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:border-crimson-300 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-50 text-slate-600 transition-colors group-hover:bg-crimson-50 group-hover:text-crimson-600">
                        <Icon size={20} />
                      </div>
                      <ChevronRight size={16} className="text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-crimson-600" />
                    </div>
                    <h2 className="mt-4 text-base font-semibold text-slate-800 group-hover:text-crimson-600 transition-colors">
                      {card.title}
                    </h2>
                    <p className="mt-1 text-xs text-slate-400 line-clamp-2">
                      {card.subtitle}
                    </p>
                  </div>
                </Link>
              )
            })}
          </div>
        </div>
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
        <Section
          title={t('settings.companyProfile')}
          subtitle={companyName || t('hint.company')}
          icon={Building2}
          hasChanges={companyDirty}
          saved={companySaved}
          onSave={() => void persistCompany()}
          onCancel={cancelCompany}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="text-sm text-slate-600">{t('settings.companyName')}</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Syasyah Samaj"
                className={inputCls}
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
                placeholder="Registered address"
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
                alt="Logo"
                className="h-10 w-auto rounded border border-slate-200 bg-white object-contain p-1"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
            </div>
          )}

          {/* ── Sub-Companies / Multi-Company Section ── */}
          <div className="mt-8 border-t border-slate-200 pt-6">
            {/* ── Super Admin Multi-Company Toggle Card ── */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 mb-6 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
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
                  <p className="text-xs text-slate-500 max-w-xl">
                    {t(
                      'settings.multiCompanyDesc',
                      'Enable multiple sub-companies, branches, and multi-tenant accounting under Syasyah Samaj. When disabled, the system operates in single-company mode for Syasyah Samaj (default).',
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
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

            {/* If Multi-Company is OFF, show clear informational state */}
            {!multiCompanyEnabled ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/40 p-6 text-center">
                <Building2 size={24} className="mx-auto text-slate-400 mb-2" />
                <p className="text-sm font-medium text-slate-700">
                  Single-Company Mode Active
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  The system is currently operating in single-company mode for <strong>{companyName || 'Syasyah Samaj'}</strong>.
                  {isSuperAdmin
                    ? ' Toggle the switch above to enable multiple companies and sub-companies.'
                    : ' Only a Super Administrator can enable multi-company mode.'}
                </p>
              </div>
            ) : (
              /* If Multi-Company is ON, show full multi-company hierarchy */
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-800">
                      Companies & Sub-Companies Hierarchy
                    </h3>
                    <p className="text-xs text-slate-500">
                      Manage parent companies and their respective sub-companies, branches, and business units.
                    </p>
                  </div>
                  {isSuperAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openCreateTenant(undefined, 'central')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-crimson-700 transition-colors w-fit"
                      >
                        <Plus size={14} />
                        <span>Add Parent Company</span>
                      </button>
                    </div>
                  )}
                </div>

                {loadingTenants ? (
                  <div className="py-6 text-center text-sm text-slate-400">Loading companies & branches…</div>
                ) : parentCompanies.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                    No companies configured yet. Click "Add Parent Company" to set up your first organization.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {parentCompanies.map((parent: any) => {
                      const children = getChildrenForParent(parent.id)
                      return (
                        <div
                          key={parent.id}
                          className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
                        >
                          {/* Parent Company Header */}
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 p-4">
                            <div className="flex items-start sm:items-center gap-3">
                              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-crimson-100 text-crimson-700 font-bold text-sm">
                                <Building2 size={18} />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-slate-900 text-sm">{parent.name}</span>
                                  <span className="rounded bg-crimson-100 px-1.5 py-0.2 text-[10px] font-bold text-crimson-700">
                                    Parent Company
                                  </span>
                                  <span
                                    className={`inline-flex items-center rounded-full px-2 py-0.2 text-[10px] font-medium ${
                                      parent.active !== false
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : 'bg-slate-100 text-slate-500'
                                    }`}
                                  >
                                    {parent.active !== false ? 'Active' : 'Inactive'}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                                  {parent.code && <span className="font-mono">Code: {parent.code}</span>}
                                  {parent.pan && <span className="font-mono">PAN: {parent.pan}</span>}
                                  {parent.contactInfo?.phone && <span>📞 {parent.contactInfo.phone}</span>}
                                  {parent.contactInfo?.email && <span>✉️ {parent.contactInfo.email}</span>}
                                </div>
                              </div>
                            </div>

                            {isAdmin && (
                              <div className="flex items-center gap-2 self-end sm:self-center">
                                <button
                                  type="button"
                                  onClick={() => openCreateTenant(parent.id, 'illaka')}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                                >
                                  <Plus size={13} />
                                  <span>Add Sub-Company</span>
                                </button>
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => openEditTenant(parent)}
                                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors"
                                    title="Edit Company (super-admin only)"
                                  >
                                    <Pencil size={13} />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Sub-Companies Section */}
                          <div className="p-4 bg-white">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center justify-between">
                              <span>Sub-Companies & Branches ({children.length})</span>
                            </div>

                            {children.length === 0 ? (
                              <p className="text-xs text-slate-400 italic py-2">
                                No sub-companies under {parent.name} yet. Click "Add Sub-Company" above to add one.
                              </p>
                            ) : (
                              <div className="overflow-x-auto rounded-lg border border-slate-100">
                                <table className="w-full text-left text-xs">
                                  <thead className="border-b border-slate-100 bg-slate-50/50 text-[11px] font-semibold uppercase text-slate-500">
                                    <tr>
                                      <th className="px-3 py-2">Code</th>
                                      <th className="px-3 py-2">Sub-Company Name</th>
                                      <th className="px-3 py-2">PAN</th>
                                      <th className="px-3 py-2">Contact</th>
                                      <th className="px-3 py-2">Status</th>
                                      {isAdmin && <th className="px-3 py-2 text-right">Actions</th>}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {children.map((sub) => (
                                      <tr key={sub.id} className="hover:bg-slate-50/60 transition-colors">
                                        <td className="px-3 py-2 font-mono font-medium text-slate-700">
                                          {sub.code || '—'}
                                        </td>
                                        <td className="px-3 py-2">
                                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                                            <span className="text-slate-300">↳</span>
                                            {sub.name}
                                          </div>
                                          <div className="text-[10px] text-slate-400 font-mono pl-3.5">
                                            /{sub.slug}
                                          </div>
                                        </td>
                                        <td className="px-3 py-2 font-mono text-slate-600">
                                          {sub.pan || '—'}
                                        </td>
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
                                        {isAdmin && (
                                          <td className="px-3 py-2 text-right">
                                            <button
                                              type="button"
                                              onClick={() => openEditTenant(sub)}
                                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                                              title="Edit Sub-Company"
                                            >
                                              <Pencil size={13} />
                                            </button>
                                          </td>
                                        )}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </Section>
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
                No fiscal years defined. Click <span className="font-medium">Add Year</span> to create the first period.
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
              'Set as Working Year'
        const confirmLabel =
          action === 'close' ? 'Close Year' :
            action === 'open' ? 'Open Year' :
              'Set as Working Year'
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

      {/* ── 4. Feature Toggles ───────────────────────────────── */}
      {activeSection === 'features' && (
        <Section
          title={t('settings.featureToggles', 'Feature Toggles')}
          subtitle={
            `${payrollEnabled ? 'Payroll ON' : 'Payroll OFF'} · ${bankRecEnabled ? 'Bank Rec ON' : 'Bank Rec OFF'}`
          }
          icon={ToggleLeft}
          hasChanges={featuresDirty}
          saved={featuresSaved}
          onSave={() => void persistFeatures()}
          onCancel={cancelFeatures}
        >
          <div className="space-y-4">
            {/* Payroll System Toggle */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={payrollEnabled}
                  onChange={(e) => setPayrollEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm font-medium text-slate-800">{t('settings.payrollSystem', 'Payroll System')}</div>
                <div className="text-xs text-slate-500">
                  {payrollEnabled
                    ? t('settings.payrollEnabledHint', 'Enabled — visible in header switcher and sidebar')
                    : t('settings.payrollDisabledHint', 'Disabled — hidden from header switcher and sidebar')}
                </div>
              </div>
            </label>

            {/* Bank Reconciliation */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={bankRecEnabled}
                  onChange={(e) => setBankRecEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm text-slate-700">Bank Reconciliation</div>
                <div className="text-xs text-slate-400">
                  {bankRecEnabled ? 'Enabled — visible in sidebar' : 'Disabled — hidden from sidebar'}
                </div>
              </div>
            </label>

            {/* Simplified Invoice */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={simplifiedInvEnabled}
                  onChange={(e) => setSimplifiedInvEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm text-slate-700">Simplified Invoice (VAT Inclusive)</div>
                <div className="text-xs text-slate-400">
                  {simplifiedInvEnabled
                    ? `Shows VAT-inclusive for totals under Rs. ${simplifiedInvThreshold}`
                    : 'Always show full tax breakdown'}
                </div>
              </div>
            </label>
            {simplifiedInvEnabled && (
              <div className="ml-14">
                <label className="text-xs text-slate-500">Threshold amount (Rs.)</label>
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

            {/* Demo seed */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={demoSeedEnabled}
                  onChange={(e) => setDemoSeedEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm text-slate-700">Demo seed</div>
                <div className="text-xs text-slate-400">
                  {demoSeedEnabled
                    ? 'Enabled — Setup wizard & Data Management can add demo data'
                    : 'Disabled — demo data seeding is rejected'}
                </div>
              </div>
            </label>

            {/* Nepali digits */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={nepaliDigitsEnabled}
                  onChange={(e) => setNepaliDigitsEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm text-slate-700">{t('settings.nepaliDigits', 'Nepali digits (०१२३)')}</div>
                <div className="text-xs text-slate-400">
                  {nepaliDigitsEnabled
                    ? t(
                      'settings.nepaliDigitsHintOn',
                      'Enabled — amounts show Devanagari digits with Indian-style grouping (११,५५,५३८)',
                    )
                    : t('settings.nepaliDigitsHint', 'Show amounts with Devanagari digits and Indian-style grouping')}
                </div>
              </div>
            </label>

            {/* Nepali amount-in-words on print */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={nepaliWordsOnPrintEnabled}
                  onChange={(e) => setNepaliWordsOnPrintEnabled(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm text-slate-700">{t('settings.nepaliWords', 'Amount in words in Nepali (on print)')}</div>
                <div className="text-xs text-slate-400">
                  {nepaliWordsOnPrintEnabled
                    ? t(
                      'settings.nepaliWordsHintOn',
                      'Enabled — voucher previews and prints show the amount in Nepali words',
                    )
                    : t('settings.nepaliWordsHint', 'Amount in words on voucher previews and prints stays in English')}
                </div>
              </div>
            </label>

            {/* Contextual Guidance & Tooltips toggle */}
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={tooltipEnabled}
                  onChange={(e) => {
                    const next = e.target.checked
                    setTooltipEnabled(next)
                    setContextTooltips(next)
                  }}
                  className="peer sr-only"
                />
                <div className="h-6 w-11 rounded-full bg-slate-200 peer-checked:bg-crimson-600 transition-colors" />
                <div className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </div>
              <div>
                <div className="text-sm font-medium text-slate-800">
                  {t('settings.contextGuidance', 'Contextual Guidance, Helpers & Tooltips')}
                </div>
                <div className="text-xs text-slate-500">
                  {tooltipEnabled
                    ? t('settings.contextGuidanceOn', 'Enabled by default — displays tutorial banners, workflow tips, and field tooltips across each page.')
                    : t('settings.contextGuidanceOff', 'Disabled — hides tutorial banners and extra contextual tooltips for an expert-only view.')}
                </div>
              </div>
            </label>
          </div>
        </Section>
      )}

      {/* ── 5. Default Account Assignments (editable) ────────── */}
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

      {/* ── 5b. Chart of Accounts ─────────────────────────────── */}
      {activeSection === 'coa' && (
        <Section
          title={t('settings.chartOfAccounts', 'Chart of Accounts')}
          subtitle={t('settings.coaSummary', '{a} accounts · {g} groups').replace('{a}', String(coaAccounts.length)).replace('{g}', String(coaGroups.length))}
          icon={FolderTree}
        >
          {/* Create form */}
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs text-slate-400">
              {coaLoading ? 'Loading…' : `${coaAccounts.length} accounts`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => coaFileInputRef.current?.click()}
                className="flex items-center gap-1 rounded border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
              >
                <Upload size={12} /> {t('import.button', 'Import')}
              </button>
              <button
                type="button"
                onClick={() => setCoaExportOpen(true)}
                className="flex items-center gap-1 rounded border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
              >
                <Download size={12} /> {t('export.button', 'Export')}
              </button>
              <button
                type="button"
                onClick={() => openCoaNew()}
                className="flex items-center gap-1 rounded border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
              >
                <Plus size={12} /> New Account
              </button>
              {coaImportData && (
                <button
                  type="button"
                  onClick={() => setCoaImportData(null)}
                  className="flex items-center gap-1 rounded border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors"
                  title="Clear pending import"
                >
                  <RotateCcw size={12} /> Clear
                </button>
              )}
            </div>
          </div>

          <input
            ref={coaFileInputRef}
            type="file"
            accept=".json,.csv,.xlsx,.xls"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                const parsed = await parseImportFile<Record<string, unknown>>(file)
                setCoaImportData({ collection: parsed.collection, docs: parsed.docs })
              } catch (err) {
                pushToast('error', 'Parse failed', err instanceof Error ? err.message : String(err))
              }
              e.target.value = ''
            }}
          />

          {showCoaForm && (
            <form onSubmit={saveCoaAccount} className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 text-xs font-medium text-slate-600">{coaEditingId != null ? 'Edit Account' : 'New Account'}</div>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <input required value={coaForm.name} onChange={(e) => setCoaForm({ ...coaForm, name: e.target.value })}
                  placeholder="Account name" className="rounded border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-slate-500" />
                <input value={coaForm.code} onChange={(e) => setCoaForm({ ...coaForm, code: e.target.value })}
                  placeholder="Code" className="rounded border border-slate-300 px-3 py-1.5 text-sm font-mono outline-none focus:border-slate-500" />
                <SearchSelect
                  value={coaForm.type}
                  onChange={(v) =>
                    setCoaForm((f) => ({
                      ...f,
                      type: v as AccountType,
                      // Clear the group when it no longer belongs to the type.
                      group:
                        f.group &&
                          coaGroups.find((g) => g.id === Number(f.group))?.type ===
                          v
                          ? f.group
                          : '',
                    }))
                  }
                  options={[
                    { value: 'asset', label: 'Asset' },
                    { value: 'liability', label: 'Liability' },
                    { value: 'equity', label: 'Equity' },
                    { value: 'income', label: 'Income' },
                    { value: 'expense', label: 'Expense' },
                  ]}
                />
                <SearchSelect
                  value={coaForm.class}
                  onChange={(v) => setCoaForm({ ...coaForm, class: v })}
                  options={[
                    { value: 'other', label: 'Other' },
                    { value: 'cash', label: 'Cash' },
                    { value: 'bank', label: 'Bank' },
                  ]}
                />
              </div>
              <div className="mt-2 flex items-end gap-2">
                <div className="flex-1">
                  <SearchSelect
                    value={coaForm.group}
                    onChange={(v) => setCoaForm({ ...coaForm, group: v })}
                    placeholder="— no group —"
                    options={coaGroups
                      .filter((g) => g.type === coaForm.type)
                      .map((g) => ({ value: g.id, label: g.name }))}
                  />
                </div>
                <button type="submit" disabled={coaSaving}
                  className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50">
                  {coaSaving ? 'Saving…' : coaEditingId != null ? 'Save Changes' : 'Save'}</button>
                <button type="button" onClick={() => { setCoaEditingId(null); setShowCoaForm(false) }} className="text-xs text-slate-400 hover:text-slate-700">Cancel</button>
              </div>
            </form>
          )}

          {/* Accounts grouped by type → nested tree */}
          {(['asset', 'liability', 'equity', 'income', 'expense'] as AccountType[]).map((type) => {
            const tree = coaTreeFor(type)
            if (tree.roots.length === 0 && tree.ungrouped.length === 0) return null
            const labels: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' }
            const total = tree.roots.reduce((n, r) => n + countCoaAccounts(r), 0) + tree.ungrouped.length

            const renderCoaAccount = (a: Account, depth: number) => {
              const bal = coaBalances[a.id] ?? 0
              const isInventory = defAccounts.inventoryAccount === String(a.id)
              return (
                <div key={`a${a.id}`}
                  className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50"
                  style={{ paddingLeft: `${10 + depth * 22}px` }}>
                  <span className="w-24 shrink-0 truncate font-mono text-xs text-slate-400">{a.code || '—'}</span>
                  <span className="flex-1 truncate text-slate-800">{a.name}</span>
                  {isInventory && (
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700" title="Inventory is valued at weighted-average cost (AVCO)">AVCO</span>
                  )}
                  {a.class === 'bank' && (
                    <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-600">Bank</span>
                  )}
                  {a.class === 'cash' && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-600">Cash</span>
                  )}
                  <span className={`hidden shrink-0 font-mono text-xs sm:inline ${bal === 0 ? 'text-slate-300' : bal < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                    {fmt(bal)}
                  </span>
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button onClick={() => openCoaEdit(a)} title="Edit"
                      className="rounded p-1 text-slate-300 hover:bg-slate-100 hover:text-slate-700">
                      <Pencil size={12} />
                    </button>
                    <button onClick={() => removeCoaAccount(a.id)} title="Delete"
                      className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-500">
                      <Trash2 size={12} />
                    </button>
                  </span>
                </div>
              )
            }

            const renderCoaGroup = (node: CoaGroupNode, depth: number) => {
              const hasChildren = node.accounts.length + node.children.length > 0
              const expanded = !!coaExpanded[node.group.id]
              const count = node.accounts.length + node.children.reduce((n, c) => n + c.accounts.length, 0)
              return (
                <div key={`g${node.group.id}`}>
                  <button type="button" onClick={() => hasChildren && toggleCoaGroup(node.group.id)}
                    className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-sm ${hasChildren ? 'hover:bg-slate-50' : 'cursor-default'}`}
                    style={{ paddingLeft: `${8 + depth * 22}px` }}>
                    {hasChildren ? (
                      expanded
                        ? <ChevronDown size={13} className="shrink-0 text-slate-400" />
                        : <ChevronRight size={13} className="shrink-0 text-slate-400" />
                    ) : (
                      <span className="w-[13px] shrink-0" />
                    )}
                    <span className="font-medium text-slate-700">{node.group.name}</span>
                    <span className="text-xs text-slate-400">({count} account{count === 1 ? '' : 's'})</span>
                  </button>
                  {(!hasChildren || expanded) && (
                    <div className="ml-[20px] border-l border-slate-100">
                      {node.children.map((c) => renderCoaGroup(c, depth + 1))}
                      {node.accounts.map((a) => renderCoaAccount(a, depth + 1))}
                    </div>
                  )}
                </div>
              )
            }

            return (
              <div key={type} className="mb-3">
                <div className="mb-1 flex items-baseline gap-2 text-xs font-medium uppercase tracking-wide text-slate-500">
                  <span>{labels[type]} <span className="text-slate-400">({total})</span></span>
                  {(() => {
                    const typeBalance = coaAccounts
                      .filter((x) => x.type === type)
                      .reduce((s, x) => s + (coaBalances[x.id] || 0), 0)
                    if (typeBalance === 0) return null
                    return (
                      <span className={`font-mono text-[11px] ${typeBalance < 0 ? 'text-red-500' : 'text-slate-600'}`}>
                        {fmt(typeBalance)}
                      </span>
                    )
                  })()}
                </div>
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="divide-y divide-slate-50">
                    {tree.roots.map((n) => renderCoaGroup(n, 0))}
                    {tree.ungrouped.length > 0 && (
                      <div className="bg-slate-50/60">
                        {tree.ungrouped.map((a) => renderCoaAccount(a, 1))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}

          {coaAccounts.length === 0 && !coaLoading && (
            <p className="py-6 text-center text-sm text-slate-400">
              No accounts yet. Add your first account above.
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
          subtitle={sequences.length ? `${sequences.length} series` : t('settings.noSeriesYet', 'No series yet — add one below')}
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
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Doc Type</th>
                    <th className="px-3 py-2">Prefix</th>
                    <th className="px-3 py-2">FY</th>
                    <th className="px-3 py-2 text-right">Last #</th>
                    <th className="px-3 py-2 text-right">Next #</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sequences.map((s) => {
                    const next = s.lastNumber + 1
                    return (
                      <tr key={s.id} className="border-b border-slate-100 last:border-0">
                        <td className="px-3 py-2 font-medium text-slate-800">{s.name}</td>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            <Type size={10} />
                            {DOC_TYPE_OPTIONS.find((o) => o.value === s.docType)?.label || s.docType}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600">
                          {s.prefix || '<none>'}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {s.fiscalYearLabel || s.fiscalYearId ? (
                            <span className="inline-flex items-center gap-1 text-xs">
                              <CalendarDays size={10} className="text-slate-400" />
                              {s.fiscalYearLabel || `FY ${s.fiscalYearId}`}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">Global</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800">{s.lastNumber}</td>
                        <td className="px-3 py-2 text-right font-mono font-medium text-emerald-700">{next}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openSeriesEdit(s)}
                              title="Edit series"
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
            <span className="font-mono">{DOC_TYPE_OPTIONS[0].label}</span> →{' '}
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
                  options={DOC_TYPE_OPTIONS}
                />
              </div>

              {/* Prefix */}
              <div>
                <label className="mb-1.5 block text-sm text-slate-600">Prefix</label>
                <input
                  type="text"
                  value={seriesForm.prefix}
                  onChange={(e) => setSeriesForm((f) => ({ ...f, prefix: e.target.value }))}
                  placeholder={DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label || ''}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 h-[38px]"
                />
                {seriesForm.docType && (
                  <p className="mt-1 text-xs text-slate-400">
                    Example:{' '}
                    <span className="font-mono">
                      {seriesForm.prefix || 'SI-'}{' '}
                      {DOC_TYPE_OPTIONS.find((o) => o.value === seriesForm.docType)?.label}
                    </span>
                  </p>
                )}
              </div>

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
          title="Account"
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
                  <label className="mb-1 block text-sm font-medium text-slate-700">Entity Level</label>
                  <select
                    value={tenantType}
                    onChange={(e) => {
                      const next = e.target.value as 'central' | 'illaka'
                      setTenantType(next)
                      if (next === 'central') setTenantParentId('')
                    }}
                    className={inputCls}
                  >
                    <option value="central">Parent Company</option>
                    <option value="illaka">Sub-Company / Branch</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Code</label>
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
                <label className="mb-1 block text-sm font-medium text-slate-700">PAN / Tax ID</label>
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
                  <label className="mb-1 block text-sm font-medium text-slate-700">Phone</label>
                  <input
                    type="tel"
                    value={tenantPhone}
                    onChange={(e) => setTenantPhone(e.target.value)}
                    placeholder="e.g. 01-5544332"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Email</label>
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
