import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Database,
  Edit2,
  Eye,
  GitBranch,
  Hourglass,
  Landmark,
  Layers,
  Loader2,
  Mail,
  MapPin,
  Package,
  Phone,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  Users,
  Wand2,
} from 'lucide-react'
import { api, list } from '../lib/api'
import { useDataEpochWatcher } from '../lib/dataOps'
import { useFiscalYear, findOverlappingFiscalYear } from '../lib/fiscalYear'
import {
  useTenant,
  getParentCompanies,
  getSubCompaniesForParent,
  isParentCompany,
  type TenantOption,
} from '../lib/tenant'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { adToBsString, bsToAdString } from '../lib/nepaliDate'
import type { Account, BillingSettings, Document, FiscalYear, OpeningBalance } from '../lib/types'
import type { AIModel } from '../lib/ai/schemas'
import AIWorkspaceModal from '../components/AIWorkspaceModal'

// Modularized Setup Wizard Subcomponents
import type {
  StepDef,
  CompanyFormData,
  SubCompanyFormData,
  NewParentCompanyFormData,
} from './SetupWizard/types'
import { SetupContextBar } from './SetupWizard/components/SetupContextBar'
import { SetupRail } from './SetupWizard/components/SetupRail'
import { SetupMetrics } from './SetupWizard/components/SetupMetrics'
import { SetupBoard } from './SetupWizard/components/SetupBoard'
import { CompanyDirectory } from './SetupWizard/components/CompanyDirectory'
import { CompanyCreatorModal } from './SetupWizard/components/CompanyCreatorModal'
import { SubCompanyModal } from './SetupWizard/components/SubCompanyModal'
import { CompanySelector } from '../features/company'
import { SeedTableStep } from './SetupWizard/components/SeedTableStep'
import { FiscalYearStep } from './SetupWizard/components/FiscalYearStep'
import { ChildrenCompanySection } from './SetupWizard/components/ChildrenCompanySection'
import { SetupFlowChoiceModal } from './SetupWizard/components/SetupFlowChoiceModal'
import { stepTitle, stepBlurb } from './SetupWizard/components/stepLabels'
import { AccountingPolicyStep } from './SetupWizard/components/AccountingPolicyStep'

const REQUIRED_STEPS: StepDef[] = [
  { key: 'company', title: 'Company Profile', titleKey: 'setup.stepCompanyTitle', blurb: 'Enter the org name and contact details shown on invoices.', blurbKey: 'setup.stepCompanyBlurb', icon: Building2 },
  { key: 'seed-account-groups', title: 'Account Types & Groups', titleKey: 'setup.stepGroupsTitle', blurb: 'Asset, liability, equity, income, expense — common parent structure accounts belong to.', blurbKey: 'setup.stepGroupsBlurb', icon: Layers },
  { key: 'seed-accounts', title: 'Chart of Accounts', titleKey: 'setup.stepChartTitle', blurb: 'Common starter chart — groups, accounts, and default-account mappings.', blurbKey: 'setup.stepChartBlurb', icon: Database },
  { key: 'fiscalYear', title: 'Fiscal Year', titleKey: 'setup.stepFiscalYearTitle', blurb: 'Define the accounting period that drives voucher numbering.', blurbKey: 'setup.stepFiscalYearBlurb', icon: CalendarDays },
  { key: 'seed-taxTypes', title: 'Tax Types', titleKey: 'setup.stepTaxTitle', blurb: 'VAT @ 13% plus its sales/purchase ledger wiring.', blurbKey: 'setup.stepTaxBlurb', icon: Tag },
]

const OPTIONAL_STEPS: StepDef[] = [
  { key: 'seed-parties', title: 'Parties', titleKey: 'setup.stepPartiesTitle', blurb: 'Sample customers and vendors (still editable).', blurbKey: 'setup.stepPartiesBlurb', icon: UserPlus },
  { key: 'seed-items', title: 'Items', titleKey: 'setup.stepItemsTitle', blurb: 'Sample stock items with rates (still editable).', blurbKey: 'setup.stepItemsBlurb', icon: Package },
  { key: 'seed-members', title: 'Members', titleKey: 'setup.stepMembersTitle', blurb: 'Membership types plus sample members.', blurbKey: 'setup.stepMembersBlurb', icon: Users },
  {
    key: 'accounting-policy',
    title: 'Accounting Policy',
    titleKey: 'setup.stepPolicyTitle',
    blurb: 'Reporting framework, depreciation defaults and asset categories — optional, changeable later.',
    blurbKey: 'setup.stepPolicyBlurb',
    icon: Landmark,
    optional: true,
  },
  { key: 'openings', title: 'Opening Balances', titleKey: 'setup.stepOpeningsTitle', blurb: 'Enter opening balances per account for the year.', blurbKey: 'setup.stepOpeningsBlurb', icon: Hourglass, optional: true },
]

const STEPS = [...REQUIRED_STEPS, ...OPTIONAL_STEPS]

export default function SetupWizard() {
  useDataEpochWatcher()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const t = useT()
  const { tenantId, setTenantId, tenants, isIllaka, isCentral, isSuperAdmin, isAdmin: rawIsAdmin, isViewer } = useTenant()
  const isAdmin = rawIsAdmin ?? (isSuperAdmin || isCentral)
  const {
    years,
    selectedYear,
    activeYear,
    loading: yearsLoading,
    refresh: refreshYears,
    setActiveYearOptimistic,
  } = useFiscalYear()

  const [stepIdx, setStepIdx] = useState(0)
  const [settings, setSettings] = useState<BillingSettings | null>(null)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [syncing, setSyncing] = useState(true)

  // Children Company toggle and choice flow
  const [enableChildrenCompanies, setEnableChildrenCompanies] = useState<boolean>(false)
  const [showPostSaveChoiceModal, setShowPostSaveChoiceModal] = useState<boolean>(false)
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null)

  // Fact counts
  const [chartCount, setChartCount] = useState<number | null>(null)
  const [memberCount, setMemberCount] = useState<number | null>(null)
  const [accountGroupsCount, setAccountGroupsCount] = useState<number | null>(null)
  const [taxTypesCount, setTaxTypesCount] = useState<number | null>(null)
  const [partyCount, setPartyCount] = useState<number | null>(null)
  const [itemCount, setItemCount] = useState<number | null>(null)
  const [parentChartCount, setParentChartCount] = useState<number | null>(null)
  const [parentAccountGroupsCount, setParentAccountGroupsCount] = useState<number | null>(null)

  // Opening balances truth (Step 8) — derived from /opening-balances/for-year
  // plus the persisted "Start Fresh (0)" skip flag, never from seedDone.
  const [openingCount, setOpeningCount] = useState<number | null>(null)
  const [openingPostedCount, setOpeningPostedCount] = useState<number | null>(null)
  const [openingUnpostedCount, setOpeningUnpostedCount] = useState<number | null>(null)
  const [openingSkipped, setOpeningSkipped] = useState(false)

  // Sub-companies state
  const [subCompanies, setSubCompanies] = useState<TenantOption[]>([])
  const [selectedSubCompanies, setSelectedSubCompanies] = useState<Set<string>>(new Set())
  const [subCompanyForm, setSubCompanyForm] = useState<SubCompanyFormData>({
    name: '',
    code: '',
    type: 'illaka',
    active: true,
    slug: '',
    pan: '',
  })
  const [editingSubCompany, setEditingSubCompany] = useState<TenantOption | null>(null)
  const [subCompanyBusy, setSubCompanyBusy] = useState('')
  const [subCompanyError, setSubCompanyError] = useState('')
  const [subCompanyModalOpen, setSubCompanyModalOpen] = useState(false)

  // Parent Company Creator / Editor state
  const [showCompanyCreator, setShowCompanyCreator] = useState(false)
  const [editingCompany, setEditingCompany] = useState<TenantOption | null>(null)
  const [newCompany, setNewCompany] = useState<NewParentCompanyFormData>({
    name: '',
    code: '',
    pan: '',
    contact: '',
    email: '',
    address: '',
  })
  const [creatingCompany, setCreatingCompany] = useState(false)
  const [companyCreatorError, setCompanyCreatorError] = useState('')

  // AI Workspace import modal
  const [aiOpen, setAiOpen] = useState(false)
  const [aiInitialModel, setAiInitialModel] = useState<AIModel | null>(null)

  // Quick Starting Capital modal (Step 8: Opening Balances)
  const [quickCapitalOpen, setQuickCapitalOpen] = useState(false)
  const [quickCapitalForm, setQuickCapitalForm] = useState<{
    cashOnHand: string
    pettyCash: string
    bank: string
  }>({ cashOnHand: '', pettyCash: '', bank: '' })
  const [quickCapitalBusy, setQuickCapitalBusy] = useState(false)
  const [quickCapitalError, setQuickCapitalError] = useState('')

  // Company Profile form
  const [company, setCompany] = useState<CompanyFormData>({
    companyName: '',
    companyPan: '',
    companyContact: '',
    companyEmail: '',
    companyAddress: '',
  })

  // Fiscal Year form
  const [fy, setFy] = useState<{ label: string; startDate: string; endDate: string }>({
    label: '',
    startDate: '',
    endDate: '',
  })
  const [fyCal, setFyCal] = useState<'AD' | 'BS'>('AD')
  const [fyBs, setFyBs] = useState({ start: '', end: '' })
  const toggleFyCal = () => {
    setFyCal((c) => {
      const next = c === 'AD' ? 'BS' : 'AD'
      if (next === 'BS') {
        setFyBs({
          start: fy.startDate ? adToBsString(fy.startDate) : '',
          end: fy.endDate ? adToBsString(fy.endDate) : '',
        })
      }
      return next
    })
  }

  // Per-seed-step completion tracking
  const [seedDone, setSeedDone] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const tenantQuery = useMemo(() => (tenantId ? { tenant: tenantId } : {}), [tenantId])

  // Context tenant resolution
  const allTenantsList = useMemo(() => {
    return subCompanies.length > 0 ? subCompanies : tenants
  }, [subCompanies, tenants])

  const currentTenant = useMemo(() => {
    return allTenantsList.find((t) => String(t.id) === String(tenantId)) || null
  }, [allTenantsList, tenantId])

  const parentCompanies = useMemo(() => {
    return getParentCompanies(allTenantsList)
  }, [allTenantsList])

  const activeTenant = currentTenant
  const isSubCompany = Boolean(activeTenant && !isParentCompany(activeTenant))

  const parentOfActiveTenant = useMemo(() => {
    if (!activeTenant || isParentCompany(activeTenant)) return null
    return allTenantsList.find((t) => String(t.id) === String(activeTenant.parentId)) || null
  }, [activeTenant, allTenantsList])

  // Memoized sub-company tenant query — inline object literal in JSX would
  // create a new reference every render, tripping SeedTableStep's reload effect
  const subTenantQuery = useMemo(
    () => (isSubCompany && parentOfActiveTenant ? { tenant: parentOfActiveTenant.id } : tenantQuery),
    [isSubCompany, parentOfActiveTenant?.id, tenantQuery]
  )

  const currentCompanySubCompanies = useMemo(() => {
    if (!tenantId) return []
    return getSubCompaniesForParent(tenantId, allTenantsList)
  }, [allTenantsList, tenantId])

  // Auto-initialize children companies toggle: ON if parent already has children in DB, OFF otherwise
  useEffect(() => {
    if (currentCompanySubCompanies.length > 0) {
      setEnableChildrenCompanies(true)
    } else {
      setEnableChildrenCompanies(false)
    }
  }, [tenantId, currentCompanySubCompanies.length])

  const fyTenantId = useMemo(() => {
    if (!currentTenant) return tenantId
    if (isParentCompany(currentTenant)) return tenantId
    return currentTenant.parentId || tenantId
  }, [currentTenant, tenantId])

  const fyTenantQuery = useMemo(() => (fyTenantId ? { tenant: fyTenantId } : {}), [fyTenantId])

  // The fiscal year the Opening Balances step applies to. Mirrors the
  // Quick Starting Capital save path (settings.activeFiscalYear) and falls
  // back to the working year from the fiscal-year context so the wizard
  // still resolves a period before settings finish loading.
  const openingFiscalYearId = useMemo(() => {
    const active = settings?.activeFiscalYear
    const id = active
      ? typeof active === 'object'
        ? active.id
        : active
      : selectedYear?.id ?? activeYear?.id ?? null
    return id != null ? String(id) : ''
  }, [settings?.activeFiscalYear, selectedYear?.id, activeYear?.id])

  // Persisted "Start Fresh (0)" skip. The flag is explicit and per
  // tenant + fiscal year, so Opening Balances is only satisfied from a
  // real decision (or real rows) — never from an in-session seed click.
  const openingSkipKey = useMemo(
    () =>
      tenantId && openingFiscalYearId
        ? `billing.setup.openingSkip.${tenantId}.${openingFiscalYearId}`
        : '',
    [tenantId, openingFiscalYearId],
  )

  const initialFactsLoadedRef = useRef(false)
  const isRefreshingRef = useRef(false)

  // Fact refresh loader
  const refreshFacts = useCallback(async () => {
    if (isRefreshingRef.current) return
    isRefreshingRef.current = true
    try {
      const activeParentId = activeTenant && !isParentCompany(activeTenant) ? activeTenant.parentId : null
      const parentQ = activeParentId ? { tenant: activeParentId } : null

      const [s, chartRes, illakaRes, memberRes, agRes, ttRes, partyRes, itemRes, openingRes, parentChartRes, parentAgRes] = await Promise.all([
        api<BillingSettings>('/globals/billing-settings', { query: { depth: 1 } }).catch(() => null),
        list<Account>('gl-accounts', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null),
        list<TenantOption>('tenants', { depth: 0, limit: 100 }).catch(() => null),
        tenantId ? list<{ id: number }>('members', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null) : Promise.resolve(null),
        tenantId ? list<{ id: number }>('account-groups', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null) : Promise.resolve(null),
        tenantId ? list<{ id: number }>('tax-types', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null) : Promise.resolve(null),
        tenantId ? list<{ id: number }>('parties', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null) : Promise.resolve(null),
        tenantId ? list<{ id: number }>('items', { depth: 0, limit: 1, ...tenantQuery }).catch(() => null) : Promise.resolve(null),
        tenantId && openingFiscalYearId
          ? api<{ docs: OpeningBalance[] }>('/opening-balances/for-year', {
            query: { fiscalYear: openingFiscalYearId, ...tenantQuery },
          }).catch(() => null)
          : Promise.resolve(null),
        parentQ ? list<Account>('gl-accounts', { depth: 0, limit: 1, ...parentQ }).catch(() => null) : Promise.resolve(null),
        parentQ ? list<{ id: number }>('account-groups', { depth: 0, limit: 1, ...parentQ }).catch(() => null) : Promise.resolve(null),
      ])

      setSettings(s)
      setSettingsLoaded(true)
      setChartCount(chartRes?.totalDocs ?? 0)
      setMemberCount(memberRes?.totalDocs ?? 0)
      setAccountGroupsCount(agRes?.totalDocs ?? 0)
      setTaxTypesCount(ttRes?.totalDocs ?? 0)
      setPartyCount(partyRes?.totalDocs ?? 0)
      setItemCount(itemRes?.totalDocs ?? 0)
      setParentChartCount(parentChartRes?.totalDocs ?? null)
      setParentAccountGroupsCount(parentAgRes?.totalDocs ?? null)

      // Opening balances truth: count real rows + their statuses so the board
      // never reports Done from an in-session seed click alone.
      const openingDocs = (openingRes?.docs ?? []) as Array<OpeningBalance & { status?: string }>
      const openingPosted = openingDocs.filter((d) => d.status === 'posted').length
      setOpeningCount(openingDocs.length)
      setOpeningPostedCount(openingPosted)
      setOpeningUnpostedCount(openingDocs.length - openingPosted)

      // Start Fresh (0) is an explicit, persisted decision for this
      // tenant + fiscal year.
      let skipped = false
      if (openingSkipKey) {
        try {
          skipped = localStorage.getItem(openingSkipKey) === '1'
        } catch {
          /* storage unavailable — treat as not skipped */
        }
      }
      setOpeningSkipped(skipped)

      const rawTenants: any[] = illakaRes?.docs ?? []
      const mapped: TenantOption[] = rawTenants.map((t) => {
        const parentId = t.parent
          ? typeof t.parent === 'object'
            ? String(t.parent.id)
            : String(t.parent)
          : t.parentId
            ? String(t.parentId)
            : null
        return {
          id: String(t.id),
          code: t.code || '',
          name: t.name || t.slug || '',
          type: (t.type || 'illaka') as 'central' | 'illaka',
          active: t.active,
          slug: t.slug,
          pan: t.pan || '',
          parent: t.parent || null,
          parentId,
          contactInfo: t.contactInfo || null,
          location: t.location || null,
        }
      })
      setSubCompanies(mapped)

      if (s && !tenantId) {
        setCompany({
          companyName: s.companyName || '',
          companyPan: s.companyPan || '',
          companyContact: s.companyContact || '',
          companyEmail: s.companyEmail || '',
          companyAddress: s.companyAddress || '',
        })
      }
      initialFactsLoadedRef.current = true
    } finally {
      isRefreshingRef.current = false
      setSyncing(false)
    }
  }, [tenantId, tenantQuery, openingFiscalYearId, openingSkipKey])

  // Sync full company profile on tenant change
  useEffect(() => {
    if (activeTenant) {
      setCompany({
        companyName: activeTenant.name || '',
        companyPan: activeTenant.pan || '',
        companyContact: activeTenant.contactInfo?.phone || '',
        companyEmail: activeTenant.contactInfo?.email || '',
        companyAddress: activeTenant.location?.address || '',
      })
    }
  }, [activeTenant])

  // Initial load
  useEffect(() => {
    let alive = true
    const init = async () => {
      if (alive) {
        if (!initialFactsLoadedRef.current) {
          setSyncing(true)
        }
        await refreshFacts()
      }
    }
    void init()
    return () => {
      alive = false
    }
  }, [refreshFacts, tenantId])

  const step = STEPS[stepIdx]
  const isRequired = stepIdx < REQUIRED_STEPS.length

  // Deep-link step via ?step=<key>
  useEffect(() => {
    const urlStep = searchParams.get('step')
    const idx = STEPS.findIndex((s) => s.key === urlStep)
    if (urlStep && idx !== -1 && idx !== stepIdx) setStepIdx(idx)
  }, [])

  // Sync step to URL query param
  useEffect(() => {
    const key = step.key
    if (searchParams.get('step') !== key) {
      setSearchParams({ step: key }, { replace: true })
    }
  }, [step.key, searchParams, setSearchParams])

  const satisfied: Record<string, boolean> = {
    company: Boolean(
      activeTenant
        ? (company.companyName || activeTenant.name)?.trim()
        : settings?.companyName && String(settings.companyName).trim(),
    ),
    fiscalYear: (years?.length ?? 0) > 0 || Boolean(settings?.activeFiscalYear),
    'seed-account-groups':
      isSubCompany
        ? (parentAccountGroupsCount ?? 0) > 0 || (accountGroupsCount ?? 0) > 0
        : Boolean(seedDone['seed-account-groups'] || seedDone['accountGroups']) ||
        (accountGroupsCount ?? 0) > 0,
    'seed-accounts':
      isSubCompany
        ? (parentChartCount ?? 0) > 0 || (chartCount ?? 0) > 0
        : Boolean(seedDone['seed-accounts'] || seedDone['accounts']) ||
        (chartCount ?? 0) > 0,
    'seed-taxTypes':
      Boolean(seedDone['seed-taxTypes'] || seedDone['taxTypes']) ||
      (taxTypesCount ?? 0) > 0,
    'seed-parties':
      Boolean(seedDone['seed-parties'] || seedDone['parties']) ||
      (partyCount ?? 0) > 0,
    'seed-items':
      Boolean(seedDone['seed-items'] || seedDone['items']) ||
      (itemCount ?? 0) > 0,
    'seed-members':
      Boolean(seedDone['seed-members'] || seedDone['members']) ||
      (memberCount ?? 0) > 0,
    // Satisfied only by real rows (any status) for the selected fiscal year,
    // or by an explicit persisted "Start Fresh (0)" skip for this
    // tenant + fiscal year. Never from in-session seedDone.
    openings: Boolean(openingSkipped) || (openingCount ?? 0) > 0,
    // Optional and non-blocking: only flips once the policy has been saved or
    // the standard categories seeded from the wizard step itself.
    'accounting-policy': Boolean(seedDone['accounting-policy']),
  }

  const bumpGlobals = () => {
    window.dispatchEvent(new Event('billing-settings-changed'))
    void refreshFacts()
  }

  // Listen for seed completion from SetupBoard to refresh counts
  useEffect(() => {
    const onSeedComplete = () => {
      void refreshFacts()
    }
    window.addEventListener('setup:refresh-facts', onSeedComplete)
    return () => window.removeEventListener('setup:refresh-facts', onSeedComplete)
  }, [refreshFacts])

  // Check duplicate parent company name
  const isDuplicateParentName = useMemo(() => {
    if (isSubCompany || !company.companyName.trim()) return false
    const trimmed = company.companyName.trim().toLowerCase()
    // If the name is unchanged from the active company's current name, it is not a duplicate
    if (activeTenant && activeTenant.name.trim().toLowerCase() === trimmed) return false
    const currentCompanyId = activeTenant?.id || tenantId
    return parentCompanies.some(
      (p) => (!currentCompanyId || String(p.id) !== String(currentCompanyId)) && p.name.trim().toLowerCase() === trimmed,
    )
  }, [isSubCompany, company.companyName, parentCompanies, tenantId, activeTenant])

  // Check whether the parent company has Account Groups and Chart of Accounts configured
  const parentHasCoa = useMemo(() => {
    if (isSubCompany) return true
    return (accountGroupsCount ?? 0) > 0 && (chartCount ?? 0) > 0
  }, [isSubCompany, accountGroupsCount, chartCount])

  const parentCoaMissingReason = useMemo(() => {
    if (isSubCompany) return ''
    if ((accountGroupsCount ?? 0) === 0 && (chartCount ?? 0) === 0) {
      return t('setup.parentCoaMissingBoth', 'Account Types & Groups and Chart of Accounts must be seeded first on this parent company.')
    }
    if ((accountGroupsCount ?? 0) === 0) {
      return t('setup.parentCoaMissingGroups', 'Account Types & Groups must be seeded first on this parent company.')
    }
    if ((chartCount ?? 0) === 0) {
      return t('setup.parentCoaMissingChart', 'Chart of Accounts must be seeded first on this parent company.')
    }
    return ''
  }, [isSubCompany, accountGroupsCount, chartCount])

  // Save company profile
  const saveCompany = async () => {
    if (!isAdmin) {
      pushToast(
        'error',
        t('setup.adminRequired', 'Admin permission required'),
        t('setup.adminRequiredHint', 'Only administrators have permission to update the company profile.'),
      )
      return
    }
    const targetName = company.companyName.trim()
    if (!targetName) {
      setError(t('setup.orgNameRequired', 'Organization name is required.'))
      return
    }
    if (isDuplicateParentName) {
      const msg = t(
        'setup.duplicateParentName',
        'A parent company with the name "{name}" already exists. Parent company names must be unique.',
      ).replace('{name}', targetName)
      setError(msg)
      pushToast('error', t('setup.duplicateCompanyName', 'Duplicate company name'), msg)
      return
    }
    setBusy('company')
    setError('')
    try {
      if (activeTenant && !isParentCompany(activeTenant)) {
        await api(`/tenants/${tenantId}`, {
          method: 'PATCH',
          body: {
            name: company.companyName,
            pan: company.companyPan || undefined,
            contactInfo: {
              phone: company.companyContact || undefined,
              email: company.companyEmail || undefined,
            },
            location: {
              address: company.companyAddress || undefined,
            },
          },
        })
      } else if (activeTenant && isParentCompany(activeTenant)) {
        await api(`/tenants/${tenantId}`, {
          method: 'PATCH',
          body: {
            name: company.companyName,
            pan: company.companyPan || undefined,
            contactInfo: {
              phone: company.companyContact || undefined,
              email: company.companyEmail || undefined,
            },
            location: {
              address: company.companyAddress || undefined,
            },
          },
        })
        await api('/globals/billing-settings', {
          method: 'POST',
          body: {
            companyName: company.companyName,
            companyPan: company.companyPan || undefined,
            companyContact: company.companyContact || undefined,
            companyEmail: company.companyEmail || undefined,
            companyAddress: company.companyAddress || undefined,
          },
        })
      } else {
        await api('/globals/billing-settings', {
          method: 'POST',
          body: {
            companyName: company.companyName,
            companyPan: company.companyPan || undefined,
            companyContact: company.companyContact || undefined,
            companyEmail: company.companyEmail || undefined,
            companyAddress: company.companyAddress || undefined,
          },
        })
      }
      bumpGlobals()
      pushToast('success', t('setup.companySaved', 'Company profile saved'))
      if (!isSubCompany && enableChildrenCompanies && currentCompanySubCompanies.length > 0) {
        setShowPostSaveChoiceModal(true)
      } else {
        setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('setup.saveCompanyFailed', 'Failed to save company profile'))
    } finally {
      setBusy('')
    }
  }

  // Parent Company CRUD
  const handleCreateParentCompany = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = newCompany.name.trim()
    const trimmedCode = newCompany.code.trim().toUpperCase()
    if (!trimmedName || !trimmedCode) {
      setCompanyCreatorError(t('setup.companyNameCodeRequired', 'Company name and code are required.'))
      return
    }

    const isDuplicateName = parentCompanies.some(
      (p) => (!editingCompany || String(p.id) !== String(editingCompany.id)) &&
        p.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    )
    if (isDuplicateName && (!editingCompany || editingCompany.name.trim().toLowerCase() !== trimmedName.toLowerCase())) {
      setCompanyCreatorError(`A parent company with the name "${trimmedName}" already exists. Parent company names must be unique.`)
      return
    }

    const isDuplicateCode = parentCompanies.some(
      (p) => (!editingCompany || String(p.id) !== String(editingCompany.id)) &&
        p.code.trim().toUpperCase() === trimmedCode,
    )
    if (isDuplicateCode && (!editingCompany || editingCompany.code.trim().toUpperCase() !== trimmedCode)) {
      setCompanyCreatorError(`A company with the code "${trimmedCode}" already exists. Please choose a unique code.`)
      return
    }

    setCreatingCompany(true)
    setCompanyCreatorError('')

    try {
      if (editingCompany) {
        await api(`/tenants/${editingCompany.id}`, {
          method: 'PATCH',
          immediate: true,
          body: {
            name: newCompany.name.trim(),
            code: newCompany.code.trim().toUpperCase(),
            pan: newCompany.pan.trim() || undefined,
            contactInfo: {
              phone: newCompany.contact.trim() || undefined,
              email: newCompany.email.trim() || undefined,
            },
            location: {
              address: newCompany.address.trim() || undefined,
            },
          },
        })
        pushToast('success', `Parent company "${newCompany.name}" updated successfully!`)
      } else {
        const slug = newCompany.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '')

        const res = await api<{ doc: { id: string | number; name: string } }>('/tenants', {
          method: 'POST',
          immediate: true,
          body: {
            name: newCompany.name.trim(),
            code: newCompany.code.trim().toUpperCase(),
            type: 'central',
            active: true,
            slug: slug || newCompany.code.toLowerCase(),
            pan: newCompany.pan.trim() || undefined,
            parent: null,
            parentId: null,
            contactInfo: {
              phone: newCompany.contact.trim() || undefined,
              email: newCompany.email.trim() || undefined,
            },
            location: {
              address: newCompany.address.trim() || undefined,
            },
          },
        })

        if (parentCompanies.length === 0) {
          await api('/globals/billing-settings', {
            method: 'POST',
            body: {
              companyName: newCompany.name.trim(),
              companyPan: newCompany.pan.trim() || undefined,
              companyContact: newCompany.contact.trim() || undefined,
              companyEmail: newCompany.email.trim() || undefined,
              companyAddress: newCompany.address.trim() || undefined,
            },
          }).catch(() => { })
        }

        const newId = String(res.doc?.id ?? (res as any)?.id)
        const createdOption: TenantOption = {
          id: newId,
          code: newCompany.code.trim().toUpperCase(),
          name: newCompany.name.trim(),
          type: 'central',
          active: true,
          slug: slug || newCompany.code.toLowerCase(),
          pan: newCompany.pan.trim() || '',
          parent: null,
          parentId: null,
        }
        setSubCompanies((prev) => [...prev, createdOption])
        setTenantId(newId)
        setCompany({
          companyName: newCompany.name.trim(),
          companyPan: newCompany.pan.trim(),
          companyContact: newCompany.contact.trim(),
          companyEmail: newCompany.email.trim(),
          companyAddress: newCompany.address.trim(),
        })
        pushToast('success', `Parent company "${newCompany.name}" created successfully!`)
      }

      setNewCompany({ name: '', code: '', pan: '', contact: '', email: '', address: '' })
      setShowCompanyCreator(false)
      setEditingCompany(null)
      bumpGlobals()
    } catch (err: any) {
      setCompanyCreatorError(err?.message || t('setup.saveParentFailed', 'Failed to save parent company.'))
    } finally {
      setCreatingCompany(false)
    }
  }

  const deleteParentCompany = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete parent company "${name}" and all associated records?`)) {
      return
    }
    try {
      await api(`/tenants/${id}`, { method: 'DELETE', immediate: true })
      pushToast('success', `Deleted company "${name}"`)
      bumpGlobals()
    } catch (err: any) {
      pushToast('error', t('setup.deleteCompanyFailed', 'Failed to delete company'), err?.message)
    }
  }

  // Sub-company CRUD
  const saveSubCompany = async () => {
    if (!editingSubCompany && !parentHasCoa) {
      setSubCompanyError(
        t(
          'setup.childBlockedNoCoa',
          t('setup.parentCoaRequired', 'Cannot register child companies before the parent company has configured its Account Types and Chart of Accounts. Please complete those setup steps first.'),
        ),
      )
      return
    }

    const trimmedSubName = subCompanyForm.name.trim()
    const trimmedSubCode = subCompanyForm.code.trim().toUpperCase()
    if (!trimmedSubName || !trimmedSubCode) {
      setSubCompanyError(t('setup.subCompanyNameCodeRequired', 'Sub-company name and code are required.'))
      return
    }

    if (activeTenant && activeTenant.name.trim().toLowerCase() === trimmedSubName.toLowerCase()) {
      setSubCompanyError(`A child branch cannot have the same name as the parent company ("${activeTenant.name}").`)
      return
    }

    const isDuplicateChildName = currentCompanySubCompanies.some(
      (sc) => (!editingSubCompany || String(sc.id) !== String(editingSubCompany.id)) &&
        sc.name.trim().toLowerCase() === trimmedSubName.toLowerCase(),
    )
    if (isDuplicateChildName) {
      setSubCompanyError(`A child branch with the name "${trimmedSubName}" already exists under this parent company.`)
      return
    }

    const isDuplicateChildCode = allTenantsList.some(
      (t) => (!editingSubCompany || String(t.id) !== String(editingSubCompany.id)) &&
        t.code.trim().toUpperCase() === trimmedSubCode,
    )
    if (isDuplicateChildCode) {
      setSubCompanyError(`A company / branch with the code "${trimmedSubCode}" already exists. Please choose a unique code.`)
      return
    }

    setSubCompanyBusy(editingSubCompany ? 'update' : 'create')
    setSubCompanyError('')

    const currentParentId = tenantId || null
    const parentNum = currentParentId ? Number(currentParentId) : undefined
    const parentVal = parentNum && !isNaN(parentNum) ? parentNum : currentParentId || undefined

    try {
      if (editingSubCompany) {
        await api(`/tenants/${editingSubCompany.id}`, {
          method: 'PATCH',
          immediate: true,
          body: {
            name: subCompanyForm.name,
            code: subCompanyForm.code,
            active: subCompanyForm.active,
            slug: subCompanyForm.slug,
            pan: subCompanyForm.pan || undefined,
            type: 'illaka',
            parent: parentVal,
          },
        })
        setSubCompanies((prev) =>
          prev.map((sc) =>
            sc.id === editingSubCompany.id
              ? {
                ...sc,
                name: subCompanyForm.name,
                code: subCompanyForm.code,
                active: subCompanyForm.active,
                slug: subCompanyForm.slug,
                pan: subCompanyForm.pan || '',
              }
              : sc,
          ),
        )
        pushToast('success', t('setup.subCompanyUpdated', 'Sub-company updated'))
      } else {
        const res = await api<{ doc: { id: string | number; name: string } }>('/tenants', {
          method: 'POST',
          immediate: true,
          body: {
            name: subCompanyForm.name,
            code: subCompanyForm.code,
            type: 'illaka',
            active: subCompanyForm.active,
            slug: subCompanyForm.slug,
            pan: subCompanyForm.pan || undefined,
            parent: parentVal,
          },
        })
        const newSubId = String(res.doc?.id ?? (res as any)?.id ?? Date.now())
        setSubCompanies((prev) => [
          ...prev,
          {
            id: newSubId,
            name: subCompanyForm.name,
            code: subCompanyForm.code,
            type: 'illaka',
            active: subCompanyForm.active,
            slug: subCompanyForm.slug,
            pan: subCompanyForm.pan || '',
            parent: parentVal as any,
            parentId: currentParentId,
          },
        ])
        pushToast('success', t('setup.subCompanyCreated', 'Sub-company created'))
        setEnableChildrenCompanies(true)
      }
      setSubCompanyModalOpen(false)
      setEditingSubCompany(null)
      setSubCompanyForm({ name: '', code: '', type: 'illaka', active: true, slug: '', pan: '' })
      bumpGlobals()
    } catch (e) {
      setSubCompanyError(e instanceof Error ? e.message : t('setup.saveSubCompanyFailed', 'Failed to save sub-company'))
    } finally {
      setSubCompanyBusy('')
    }
  }

  const editSubCompany = (sc: TenantOption) => {
    setEditingSubCompany(sc)
    setSubCompanyForm({
      name: sc.name,
      code: sc.code,
      type: 'illaka',
      active: sc.active ?? true,
      slug: sc.slug ?? '',
      pan: sc.pan ?? '',
    })
    setSubCompanyError('')
    setSubCompanyModalOpen(true)
  }

  const deleteSubCompany = async (id: string, name?: string) => {
    if (!window.confirm(`Delete sub-company "${name || id}"?`)) return
    try {
      await api(`/tenants/${id}`, { method: 'DELETE', immediate: true })
      bumpGlobals()
      pushToast('success', t('setup.subCompanyDeleted', 'Sub-company deleted'))
    } catch (e) {
      pushToast(
        'error',
        t('setup.deleteSubCompanyFailed', 'Failed to delete sub-company'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const toggleSubCompanySelect = (id: string, checked: boolean) => {
    setSelectedSubCompanies((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const toggleSelectAllSubCompanies = (checked: boolean, ids: string[]) => {
    const next = new Set(selectedSubCompanies)
    if (checked) ids.forEach((id) => next.add(id))
    else ids.forEach((id) => next.delete(id))
    setSelectedSubCompanies(next)
  }

  const deleteSelectedSubCompanies = async () => {
    const ids = Array.from(selectedSubCompanies)
    if (ids.length === 0) return
    if (!window.confirm(`Delete ${ids.length} selected sub-companies?`)) return
    setSubCompanyBusy('delete')
    let failed = 0
    for (const id of ids) {
      try {
        await api(`/tenants/${id}`, { method: 'DELETE' })
      } catch {
        failed += 1
      }
    }
    setSubCompanyBusy('')
    setSelectedSubCompanies(new Set())
    bumpGlobals()
    if (failed === 0) pushToast('success', `Deleted ${ids.length} sub-companies`)
    else pushToast('warning', `Deleted ${ids.length - failed} of ${ids.length} sub-companies`, `${failed} failed`)
  }

  // Fiscal Year Handlers
  const createFiscalYear = async () => {
    setBusy('fiscalYear')
    setError('')
    try {
      if (!fy.startDate || !fy.endDate) {
        throw new Error(t('setup.fyDatesRequired', 'Both start date and end date are required.'))
      }

      if (fy.startDate > fy.endDate) {
        throw new Error(t('setup.fyEndAfterStart', 'Fiscal year end date must be after the start date.'))
      }

      const overlap = findOverlappingFiscalYear(fy.startDate, fy.endDate, years)
      if (overlap) {
        const overlapLabel = overlap.label || `FY ${overlap.startDate}`
        throw new Error(
          t(
              'setup.fyOverlap',
              'Fiscal year duration overlaps with existing fiscal year "{label}" ({start} to {end}). Fiscal year durations cannot overlap.',
            )
              .replace('{label}', overlapLabel)
              .replace('{start}', String(overlap.startDate))
              .replace('{end}', String(overlap.endDate))
        )
      }

      const label =
        fy.label.trim() ||
        (() => {
          const bs = adToBsString(fy.startDate)
          const bsYear = bs ? Number(bs.slice(0, 4)) : null
          const bsYearFromLabel = fy.label ? Number(fy.label.slice(0, 4)) || null : null
          const usedBsYear = bsYear || bsYearFromLabel
          if (usedBsYear) {
            return `${usedBsYear}-${String((usedBsYear + 1) % 100).padStart(2, '0')}`
          }
          return `FY ${fy.startDate}`
        })()
      let created
      {
        const bs = adToBsString(fy.startDate)
        const bsYear = bs ? Number(bs.slice(0, 4)) : null
        const bsYearFromLabel = fy.label ? Number(fy.label.slice(0, 4)) || null : null
                  const resolvedBsYear = bsYear || bsYearFromLabel
          created = await api<FiscalYear>('/fiscal-years', {
            method: 'POST',
            immediate: true,
            body: {
              label,
              startDate: fy.startDate,
              endDate: fy.endDate,
              status: 'active',
              isActive: true,
              bs_year: resolvedBsYear ?? undefined,
              ...(fyTenantId ? { tenant: Number(fyTenantId) } : {}),
            },
          })
      }
      if (!created) {
        setError(t('setup.fyCreateFailed', 'Failed to create fiscal year'))
        return
      }
      await api('/globals/billing-settings', {
        method: 'POST',
        immediate: true,
        body: { activeFiscalYear: created.id },
      })
      bumpGlobals()
      await refreshYears()
      setFy({ label: '', startDate: '', endDate: '' })
      setFyBs({ start: '', end: '' })
      pushToast('success', t('setup.fySaved', 'Fiscal year created & set active'))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('setup.fyCreateFailed', 'Failed to create fiscal year'))
    } finally {
      setBusy('')
    }
  }

  const fySetActive = async (id: string) => {
    try {
      setActiveYearOptimistic(id)
      setSettings((prev) => (prev ? { ...prev, activeFiscalYear: Number(id) } : prev))
      await api(`/fiscal-years/${id}`, {
        method: 'PATCH',
        immediate: true,
        body: { isActive: true, status: 'active' },
      })
      await api('/globals/billing-settings', {
        method: 'POST',
        immediate: true,
        body: { activeFiscalYear: Number(id) },
      })
      bumpGlobals()
      await refreshYears()
      pushToast('success', t('setup.fyActiveUpdated', 'Active working year updated'))
    } catch (e) {
      await refreshYears()
      pushToast(
        'error',
        t('setup.fySetActiveFailed', 'Failed to set working year'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const fyOpen = async (id: string) => {
    try {
      await api(`/fiscal-years/${id}`, {
        method: 'PATCH',
        immediate: true,
        body: { status: 'open', isActive: false },
      })
      bumpGlobals()
      await refreshYears()
      pushToast('success', 'Fiscal year reopened (status: open)')
    } catch (e) {
      pushToast(
        'error',
        t('setup.fyReopenFailed', 'Failed to reopen fiscal year'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const fyClose = async (id: string) => {
    if (!window.confirm(t('setup.fyCloseConfirm', 'Close this fiscal year? Transactions will be locked.'))) return
    try {
      await api(`/fiscal-years/${id}`, {
        method: 'PATCH',
        immediate: true,
        body: { status: 'closed', isActive: false },
      })
      bumpGlobals()
      await refreshYears()
      pushToast('success', t('setup.fyClosed', 'Fiscal year closed'))
    } catch (e) {
      pushToast(
        'error',
        t('setup.fyCloseFailed', 'Failed to close fiscal year'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const fyRowSave = async (id: string, draft: any) => {
    try {
      if (draft.startDate && draft.endDate) {
        if (draft.startDate > draft.endDate) {
          throw new Error(t('setup.fyEndAfterStart', 'Fiscal year end date must be after the start date.'))
        }
        const overlap = findOverlappingFiscalYear(draft.startDate, draft.endDate, years, id)
        if (overlap) {
          const overlapLabel = overlap.label || `FY ${overlap.startDate}`
          throw new Error(
            t(
              'setup.fyOverlap',
              'Fiscal year duration overlaps with existing fiscal year "{label}" ({start} to {end}). Fiscal year durations cannot overlap.',
            )
              .replace('{label}', overlapLabel)
              .replace('{start}', String(overlap.startDate))
              .replace('{end}', String(overlap.endDate))
          )
        }
      }
      await api(`/fiscal-years/${id}`, {
        method: 'PATCH',
        immediate: true,
        body: {
          label: draft.label,
          startDate: draft.startDate,
          endDate: draft.endDate,
          status: draft.status,
          bs_year: Number(draft.label.slice(0, 4)) || undefined,
        },
      })
      bumpGlobals()
      await refreshYears()
      pushToast('success', t('setup.fyUpdated', 'Fiscal year updated'))
    } catch (e) {
      pushToast(
        'error',
        t('setup.fyUpdateFailed', 'Failed to update fiscal year'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const fyDelete = async (id: string) => {
    if (!window.confirm(t('setup.fyDeleteConfirm', 'Delete this fiscal year?'))) return
    try {
      await api(`/fiscal-years/${id}`, { method: 'DELETE' })
      bumpGlobals()
      await refreshYears()
      pushToast('success', t('setup.fyDeleted', 'Fiscal year deleted'))
    } catch (e) {
      pushToast(
        'error',
        t('setup.fyDeleteFailed', 'Failed to delete fiscal year'),
        e instanceof Error ? e.message : String(e),
      )
    }
  }

  const finish = () => navigate('/app', { replace: true })

  // Quick Starting Capital modal submit handler (Step 8: Opening Balances)
  const handleQuickCapitalSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setQuickCapitalError('')
    setQuickCapitalBusy(true)

    try {
      // Validate at least one field has a value
      const cashOnHand = Number(quickCapitalForm.cashOnHand) || 0
      const pettyCash = Number(quickCapitalForm.pettyCash) || 0
      const bank = Number(quickCapitalForm.bank) || 0

      if (cashOnHand === 0 && pettyCash === 0 && bank === 0) {
        setQuickCapitalError(
          t('setup.quickCapitalNeedAmount', 'Please enter at least one amount (Cash on Hand, Petty Cash, or Bank).'),
        )
        return
      }

      // Get the fiscal year this openings step applies to
      const fiscalYearId = openingFiscalYearId

      if (!fiscalYearId) {
        setQuickCapitalError(
          t('setup.quickCapitalNoFy', 'No active fiscal year found. Please set up a fiscal year first.'),
        )
        return
      }

      // Fetch accounts to find the correct account IDs for the codes
      // Cash on Hand: 1001, Petty Cash: 1002, Bank: 1101, Capital: 4000 (or 3001 for new chart)
      const accountsRes = await list<Account>('gl-accounts', {
        depth: 0,
        limit: 200,
        ...tenantQuery,
      })

      const accounts = accountsRes?.docs ?? []

      // Find account IDs by code
      const cashOnHandAccount = accounts.find((a) => a.code === '1001')
      const pettyCashAccount = accounts.find((a) => a.code === '1002')
      const bankAccount = accounts.find((a) => a.code === '1101')
      // Try 4000 first (old chart), then 3001 (new chart), then any equity with capital/fund/reserve
      let capitalAccount = accounts.find((a) => a.code === '4000')
      if (!capitalAccount) capitalAccount = accounts.find((a) => a.code === '3001')
      if (!capitalAccount) {
        capitalAccount = accounts.find(
          (a) =>
            a.type === 'equity' &&
            (a.name.toLowerCase().includes('capital') ||
              a.name.toLowerCase().includes('fund') ||
              a.name.toLowerCase().includes('reserve'))
        )
      }

      const balances: Array<{ account: number; amount: number }> = []

      if (cashOnHand > 0 && cashOnHandAccount) {
        balances.push({ account: cashOnHandAccount.id, amount: cashOnHand })
      }
      if (pettyCash > 0 && pettyCashAccount) {
        balances.push({ account: pettyCashAccount.id, amount: pettyCash })
      }
      if (bank > 0 && bankAccount) {
        balances.push({ account: bankAccount.id, amount: bank })
      }

      // Auto-balance: calculate total assets and post difference to capital account
      const totalAssets = cashOnHand + pettyCash + bank
      if (totalAssets > 0 && capitalAccount) {
        balances.push({ account: capitalAccount.id, amount: -totalAssets }) // Credit to equity
      } else if (totalAssets > 0 && !capitalAccount) {
        setQuickCapitalError(
          t(
            'setup.quickCapitalNoCapital',
            'Could not find Capital/Equity account (code 4000 or 3001) to auto-balance. Please seed Chart of Accounts first.',
          ),
        )
        return
      }

      if (balances.length === 0) {
        setQuickCapitalError(
          t('setup.quickCapitalNoAccounts', 'No valid accounts found for the entered amounts. Please seed Chart of Accounts first.'),
        )
        return
      }

      // Save via wizard endpoint. Custom collection endpoint, not a plain
      // `opening-balances` create: queuing it to the outbox would replay the
      // wizard body as a bogus opening-balance row (or a permanent conflict),
      // so run it server-synchronously.
      await api('/opening-balances/save-wizard', {
        method: 'POST',
        immediate: true,
        body: {
          fiscalYear: Number(fiscalYearId),
          tenant: tenantId ? Number(tenantId) : undefined,
          balances,
        },
      })

      // Do NOT mark the step done here: the batch was saved as a draft and
      // still needs approval + posting. Refresh facts so the board reads the
      // real opening-balance rows from the server.
      await refreshFacts()
      setQuickCapitalForm({ cashOnHand: '', pettyCash: '', bank: '' })
      setQuickCapitalOpen(false)
      pushToast(
        'success',
        t(
          'setup.quickCapitalSaved',
          'Opening balances saved as draft — approve and post them from Opening Balances to update the books.',
        ),
      )
      bumpGlobals()
    } catch (err: any) {
      setQuickCapitalError(err?.message || t('setup.quickCapitalSaveFailed', 'Failed to save opening balances'))
      pushToast('error', t('setup.saveFailed', 'Failed to save'), err?.message)
    } finally {
      setQuickCapitalBusy(false)
    }
  }

  // 1. Initial sync and loading facts
  if (syncing && !settingsLoaded && tenants.length === 0) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-20 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-crimson-50 text-crimson-600 shadow-sm animate-pulse">
          <Database size={26} />
        </div>
        <h2 className="mt-4 text-base font-semibold text-slate-800">
          {t('setup.syncingTitle', 'Syncing & loading setup facts…')}
        </h2>
        <p className="mt-1 max-w-sm text-xs text-slate-400">
          {t('setup.syncingHint', 'Fetching the latest organization profile, fiscal periods, and chart of accounts from the server.')}
        </p>
        <div className="mt-5 flex items-center gap-2 text-xs font-medium text-slate-500">
          <Loader2 size={14} className="animate-spin text-crimson-600" />
          <span>{t('setup.pleaseWait', 'Please wait a moment…')}</span>
        </div>
      </div>
    )
  }

  // 2. Consolidated view / No tenant selected
  if (!isIllaka && !tenantId) {
    // Use the unified CompanySelector in embedded mode
    return (
      <CompanySelector
        mode="embedded"
        selectedCompanyId={selectedParentId}
        selectedParentId={selectedParentId}
        onSelect={(company) => {
          setTenantId(company.id)
          setStepIdx(1)
        }}
        onSelectParent={(parentId) => {
          // When a parent is selected, navigate into it to see children
          setSelectedParentId(parentId)
        }}
        showCreateButton={isSuperAdmin}
        allowCreateParent={isSuperAdmin}
        title={t('setup.selectCompany', 'Select Company to Onboard & Configure')}
        subtitle={t('setup.selectCompanyDesc', 'Choose a company below to configure its profile, fiscal periods, and accounts, or create a new parent company.')}
      />
    )
  }

  // 3. Loading check when tenant is selected (only on cold start before facts have loaded)
  if (!initialFactsLoadedRef.current && (syncing || !settingsLoaded || yearsLoading)) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-20 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-crimson-50 text-crimson-600 shadow-sm animate-pulse">
          <Database size={26} />
        </div>
        <h2 className="mt-4 text-base font-semibold text-slate-800">
          {t('setup.syncingTitle', 'Syncing & loading setup facts…')}
        </h2>
        <div className="mt-5 flex items-center gap-2 text-xs font-medium text-slate-500">
          <Loader2 size={14} className="animate-spin text-crimson-600" />
          <span>{t('setup.pleaseWait', 'Please wait a moment…')}</span>
        </div>
      </div>
    )
  }

  // 4. Main Setup Wizard View
  return (
    <div className="w-full py-6">
      {/* View-Only Demo Banner */}
      {isViewer && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 shadow-2xs">
          <Eye size={16} className="text-amber-600 shrink-0" />
          <span className="font-medium">
            {t(
              'setup.viewOnlyBanner',
              t('setup.viewOnlyModeNote', 'You are viewing the Setup Wizard in View-Only (Demo) mode. Modifications and seeding are disabled.'),
            )}
          </span>
        </div>
      )}

      {/* Escape hatch: a user sent here by the setup gate must be able to get
          back to the app (posting stays gated) instead of being trapped. */}
      <div className="mb-2 flex justify-end">
        <button
          type="button"
          onClick={finish}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <span>{t('setup.finishLater', "I'll finish later")}</span>
          <ArrowRight size={12} />
        </button>
      </div>

      {/* Active Organization Context Bar */}
      <SetupContextBar
        activeTenant={activeTenant}
        companyName={company.companyName}
        isCentral={isCentral}
        isSuperAdmin={isSuperAdmin}
        onSwitchAll={() => setTenantId('')}
      />

      {/* Progress: board layout */}
      <SetupBoard
        requiredSteps={REQUIRED_STEPS}
        optionalSteps={OPTIONAL_STEPS}
        satisfied={satisfied}
        stepIdx={stepIdx}
        busy={busy}
        onSelectStep={(idx) => setStepIdx(idx)}
        tenantId={tenantId}
      />

      {/* Metric cards */}
      <SetupMetrics
        isParent={!isSubCompany}
        subCompanyCount={currentCompanySubCompanies.length}
        memberCount={memberCount}
        chartCount={chartCount}
        taxTypesCount={taxTypesCount}
      />

      {/* Step Body */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4 pb-3 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">{stepTitle(step, t)}</h2>
            <p className="text-xs text-slate-500">{stepBlurb(step, t)}</p>
          </div>
          {isRequired && (
            <span className="rounded-full bg-crimson-50 px-2.5 py-0.5 text-[10px] font-bold text-crimson-700">
              {t('setup.requiredBadge', 'Required')}
            </span>
          )}
        </div>

        <div className="mt-6">
          {/* Step 0: Company Profile */}
          {step.key === 'company' && (
            <div className="space-y-6">
              {isSubCompany && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl bg-indigo-50/60 border border-indigo-100 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold shadow-xs">
                      <GitBranch size={16} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-indigo-950">{activeTenant?.name}</span>
                        <span className="rounded bg-indigo-200/70 px-1.5 py-0.2 text-[10px] font-bold text-indigo-800">
                          {t('setup.subCompanyChip', 'Sub-Company')}
                        </span>
                      </div>
                      <p className="text-xs text-indigo-800/80">
                        {t('setup.operatingBranchUnder', 'Operating branch under {parent}.').replace(
                          '{parent}',
                          parentOfActiveTenant?.name ||
                            t('setup.parentOrganization', 'Parent Organization'),
                        )}
                      </p>
                    </div>
                  </div>
                  {parentOfActiveTenant && isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => setTenantId(parentOfActiveTenant.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-2xs hover:bg-indigo-50 transition"
                    >
                      <Building2 size={13} />
                      <span>
                        {t('setup.switchToParent', 'Switch to Parent ({name})').replace(
                          '{name}',
                          parentOfActiveTenant.name,
                        )}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Organization Profile Overview Card (Read-only with Edit modal trigger) */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="mb-4 pb-3 border-b border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {isSubCompany
                        ? t('setup.branchProfileOverview', 'Branch Profile Overview')
                        : t('setup.companyProfileOverview', 'Company Profile Overview')}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {isSubCompany
                        ? t(
                            'setup.branchProfileHint',
                            t('setup.branchDetailsDesc', 'Registered details for this branch shown on branch vouchers and receipts.'),
                          )
                        : t(
                            'setup.companyProfileHint',
                            t('setup.orgDetailsDesc', 'Primary organization details shown on invoices, ledgers, and reports.'),
                          )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeTenant?.code && (
                      <span className="font-mono text-xs font-semibold bg-slate-100 text-slate-700 px-2.5 py-1 rounded-md">
                        {t('setup.codePrefix', 'Code:')} {activeTenant.code}
                      </span>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isSubCompany && activeTenant) {
                            editSubCompany(activeTenant)
                          } else if (activeTenant) {
                            setEditingCompany(activeTenant)
                            setNewCompany({
                              name: activeTenant.name || company.companyName,
                              code: activeTenant.code || '',
                              pan: activeTenant.pan || company.companyPan || '',
                              contact: activeTenant.contactInfo?.phone || company.companyContact || '',
                              email: activeTenant.contactInfo?.email || company.companyEmail || '',
                              address: activeTenant.location?.address || company.companyAddress || '',
                            })
                            setShowCompanyCreator(true)
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-crimson-600 transition shadow-2xs"
                      >
                        <Edit2 size={12} />
                        <span>{t('setup.editProfile', 'Edit Profile')}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg bg-slate-50/70 border border-slate-100 p-3">
                    <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
                      {t('setup.organizationName', 'Organization Name')}
                    </span>
                    <span className="text-sm font-bold text-slate-900 mt-1 block truncate">
                      {activeTenant?.name || company.companyName || '—'}
                    </span>
                  </div>

                  <div className="rounded-lg bg-slate-50/70 border border-slate-100 p-3">
                    <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
                      {t('setup.panTaxId', 'PAN / Tax ID')}
                    </span>
                    <span className="text-sm font-mono font-semibold text-slate-800 mt-1 block">
                      {activeTenant?.pan || company.companyPan || '—'}
                    </span>
                  </div>

                  <div className="rounded-lg bg-slate-50/70 border border-slate-100 p-3">
                    <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
                      {t('setup.contactEmail', 'Contact & Email')}
                    </span>
                    <div className="mt-1 space-y-0.5 text-xs text-slate-700">
                      <div className="flex items-center gap-1.5 truncate">
                        <Phone size={12} className="text-slate-400 shrink-0" />
                        <span>{activeTenant?.contactInfo?.phone || company.companyContact || '—'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 truncate">
                        <Mail size={12} className="text-slate-400 shrink-0" />
                        <span>{activeTenant?.contactInfo?.email || company.companyEmail || '—'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-50/70 border border-slate-100 p-3">
                    <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
                      {t('setup.registeredAddress', 'Registered Address')}
                    </span>
                    <div className="mt-1 flex items-start gap-1.5 text-xs text-slate-700">
                      <MapPin size={12} className="text-slate-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {activeTenant?.location?.address || company.companyAddress || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Children Companies Section (Parent Companies, Super-Admin controlled) */}
              {isCentral && !isSubCompany && (
                <ChildrenCompanySection
                  enabled={enableChildrenCompanies}
                  onToggle={setEnableChildrenCompanies}
                  subCompanies={currentCompanySubCompanies}
                  isSuperAdmin={isSuperAdmin}
                  companyName={activeTenant?.name || company.companyName}
                  canAddChild={parentHasCoa}
                  parentCoaMissingReason={parentCoaMissingReason}
                  onAddClick={() => {
                    setSubCompanyForm({ name: '', code: '', type: 'illaka', active: true, slug: '', pan: '' })
                    setEditingSubCompany(null)
                    setSubCompanyError('')
                    setSubCompanyModalOpen(true)
                  }}
                  onEditClick={(sc) => editSubCompany(sc)}
                  onDeleteClick={(id, name) => deleteSubCompany(id, name)}
                  subCompanyBusy={subCompanyBusy}
                  subCompanyError={subCompanyError}
                />
              )}
            </div>
          )}

          {/* Step 1: Fiscal Year */}
          {step.key === 'fiscalYear' && (
            <FiscalYearStep
              isSubCompany={isSubCompany}
              parentName={parentOfActiveTenant?.name}
              years={years}
              yearsLoading={yearsLoading}
              fy={fy}
              setFy={setFy}
              fyCal={fyCal}
              toggleFyCal={toggleFyCal}
              fyBs={fyBs}
              setFyBs={setFyBs}
              activeFiscalYearId={
                settings?.activeFiscalYear
                  ? String(
                    typeof settings.activeFiscalYear === 'object'
                      ? settings.activeFiscalYear.id
                      : settings.activeFiscalYear,
                  )
                  : undefined
              }
              onCreateYear={createFiscalYear}
              onSetActiveYear={fySetActive}
              onOpenYear={fyOpen}
              onCloseYear={fyClose}
              onSaveYear={fyRowSave}
              onDeleteYear={fyDelete}
              busy={busy}
              isViewer={isViewer}
            />
          )}

          {/* Step 2: Account Groups */}
          {step.key === 'seed-account-groups' && (
            <SeedTableStep
              collection="account-groups"
              title={t('setup.seedGroupsTitle', 'Account Types & Groups')}
              subtitle={
                isSubCompany
                  ? t(
                      'setup.seedGroupsInherited',
                      'Shared Account Types & Groups inherited from {parent}.',
                    ).replace(
                      '{parent}',
                      parentOfActiveTenant?.name || t('setup.parentCompany', 'Parent Company'),
                    )
                  : t(
                      'setup.seedGroupsSubtitle',
                      'Parent groups — Asset, Liability, Equity, Income, Expense. Seed first, then accounts.',
                    )
              }
              seedKey="accountGroups"
              stepKey={step.key}
              seedLabel={t('setup.seedGroupsButton', 'Seed types & groups')}
              icon={<Layers size={18} className="text-slate-600" />}
              aiModel="account-groups"
              aiLabel={t('setup.aiImportGroups', 'Import Account Types & Groups with AI')}
              columns={[
                { key: 'code', label: t('setup.colCode', 'Code'), type: 'readonly' },
                { key: 'name', label: t('setup.colGroup', 'Group'), type: 'text' },
                { key: 'type', label: t('setup.colType', 'Type'), type: 'select', options: ['asset', 'liability', 'equity', 'income', 'expense'] },
                { key: 'description', label: t('setup.colDescription', 'Description'), type: 'text' },
              ]}
              tenantId={isSubCompany && parentOfActiveTenant ? parentOfActiveTenant.id : tenantId}
              tenantQuery={subTenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
              isInherited={isSubCompany}
              inheritedFromParentName={parentOfActiveTenant?.name}
            />
          )}

          {/* Step 3: Chart of Accounts */}
          {step.key === 'seed-accounts' && (
            <SeedTableStep
              collection="gl-accounts"
              title={t('setup.seedChartTitle', 'Chart of Accounts')}
              subtitle={
                isSubCompany
                  ? t(
                      'setup.seedChartInherited',
                      'Shared Chart of Accounts inherited from {parent}.',
                    ).replace(
                      '{parent}',
                      parentOfActiveTenant?.name || t('setup.parentCompany', 'Parent Company'),
                    )
                  : t(
                      'setup.seedChartSubtitle',
                      'Starter chart — seed then edit inline. Edits persist to the ledger.',
                    )
              }
              seedKey="accounts"
              stepKey={step.key}
              seedLabel={t('setup.seedChartButton', 'Seed chart')}
              icon={<Database size={18} className="text-slate-600" />}
              columns={[
                { key: 'code', label: t('setup.colCode', 'Code'), type: 'readonly' },
                { key: 'name', label: t('setup.colAccount', 'Account'), type: 'text' },
                { key: 'type', label: t('setup.colType', 'Type'), type: 'select', options: ['asset', 'liability', 'equity', 'income', 'expense'] },
                { key: 'active', label: t('setup.colActive', 'Active'), type: 'boolean' },
                { key: 'parent', label: t('setup.colParent', 'Parent'), type: 'readonly' },
              ]}
              aiModel="gl-accounts"
              aiLabel={t('setup.aiImportChart', 'Import Chart of Accounts with AI')}
              depth={1}
              tenantId={isSubCompany && parentOfActiveTenant ? parentOfActiveTenant.id : tenantId}
              tenantQuery={subTenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
              isInherited={isSubCompany}
              inheritedFromParentName={parentOfActiveTenant?.name}
            />
          )}

          {/* Step 4: Tax Types */}
          {step.key === 'seed-taxTypes' && (
            <SeedTableStep
              collection="tax-types"
              title={t('setup.seedTaxTitle', 'Tax Types')}
              subtitle={t('setup.seedTaxSubtitle', 'VAT @ 13% plus sales/purchase ledger wiring.')}
              seedKey="taxTypes"
              stepKey={step.key}
              seedLabel={t('setup.seedTaxButton', 'Seed tax types')}
              icon={<Tag size={18} className="text-slate-600" />}
              columns={[
                { key: 'code', label: t('setup.colCode', 'Code'), type: 'readonly' },
                { key: 'name', label: t('setup.colTax', 'Tax'), type: 'text' },
                { key: 'rate', label: t('setup.colRate', 'Rate %'), type: 'number' },
                { key: 'active', label: t('setup.colActive', 'Active'), type: 'boolean' },
              ]}
              seedRows={[
                { code: 'VAT', name: 'Value Added Tax', nature: 'additive', rate: 13, active: true },
                { code: 'TDS', name: 'Tax Deducted at Source', nature: 'withholding', rate: 1.5, active: true },
                { code: 'GST', name: 'Goods and Services Tax', nature: 'additive', rate: 18, active: true },
                { code: 'LUX', name: 'Luxury Tax', nature: 'additive', rate: 40, active: true },
              ]}
              aiModel="tax-types"
              aiLabel={t('setup.aiImportTax', 'Import Tax Types with AI')}
              tenantId={tenantId}
              tenantQuery={tenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
            />
          )}

          {/* Step 5: Parties */}
          {step.key === 'seed-parties' && (
            <SeedTableStep
              collection="parties"
              title={t('setup.seedPartiesTitle', 'Parties')}
              subtitle={t('setup.seedPartiesSubtitle', 'Customers and vendors — still editable after setup.')}
              seedKey="parties"
              seedLabel={t('setup.seedPartiesButton', 'Seed parties')}
              icon={<UserPlus size={18} className="text-slate-600" />}
              aiModel="parties"
              aiLabel={t('setup.aiImportParties', 'Import Parties with AI')}
              columns={[
                { key: 'name', label: t('setup.colParty', 'Party'), type: 'text' },
                { key: 'type', label: t('setup.colType', 'Type'), type: 'select', options: ['customer', 'vendor', 'both'] },
                { key: 'email', label: t('setup.colEmail', 'Email'), type: 'text' },
                { key: 'phone', label: t('setup.colPhone', 'Phone'), type: 'text' },
              ]}
              tenantId={tenantId}
              tenantQuery={tenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
            />
          )}

          {/* Step 6: Items */}
          {step.key === 'seed-items' && (
            <SeedTableStep
              collection="items"
              title={t('setup.seedItemsTitle', 'Items')}
              subtitle={t('setup.seedItemsSubtitle', 'Stock items with rates — still editable after setup.')}
              seedKey="items"
              seedLabel={t('setup.seedItemsButton', 'Seed items')}
              icon={<Package size={18} className="text-slate-600" />}
              aiModel="items"
              aiLabel={t('setup.aiImportItems', 'Import Items with AI')}
              columns={[
                { key: 'code', label: t('setup.colCode', 'Code'), type: 'readonly' },
                { key: 'name', label: t('setup.colItem', 'Item'), type: 'text' },
                { key: 'unit', label: t('setup.colUnit', 'Unit'), type: 'text' },
                { key: 'salePrice', label: t('setup.colSalePrice', 'Sale Price'), type: 'number' },
              ]}
              tenantId={tenantId}
              tenantQuery={tenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
            />
          )}

          {/* Step 7: Members */}
          {step.key === 'seed-members' && (
            <SeedTableStep
              collection="members"
              title={t('setup.seedMembersTitle', 'Members')}
              subtitle={t('setup.seedMembersSubtitle', 'Membership types plus sample members.')}
              seedKey="members"
              seedLabel={t('setup.seedMembersButton', 'Seed members')}
              icon={<Users size={18} className="text-slate-600" />}
              aiModel="members"
              aiLabel={t('setup.aiImportMembers', 'Import Members with AI')}
              columns={[
                { key: 'fullName', label: t('setup.colMember', 'Member'), type: 'text' },
                { key: 'email', label: t('setup.colEmail', 'Email'), type: 'text' },
                { key: 'role', label: t('setup.colRole', 'Role'), type: 'text' },
                { key: 'status', label: t('setup.colStatus', 'Status'), type: 'select', options: ['active', 'inactive'] },
              ]}
              tenantId={tenantId}
              tenantQuery={tenantQuery}
              setSeedDone={setSeedDone}
              setAiOpen={setAiOpen}
              setAiInitialModel={setAiInitialModel}
              onSuccess={refreshFacts}
            />
          )}

          {/* Step 8: Opening Balances */}
          {step.key === 'openings' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('setup.openingsHow', 'How would you like to set up opening balances?')}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {t('setup.openingsChoose', 'Choose a quick-starter pathway or open the full trial balance grid.')}
                </p>
              </div>

              {/* Truthful state: rows exist but nothing has been posted yet. */}
              {(openingCount ?? 0) > 0 && (openingPostedCount ?? 0) === 0 && (
                <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-semibold text-amber-900">
                      {t(
                        'setup.openingBalancesPending',
                        t('setup.openingSavedNotPosted', 'Opening balances are saved but not posted yet.'),
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-amber-800/80">
                      {openingCount}{' '}
                      {openingCount === 1 ? t('setup.rowOne', 'row') : t('setup.rowMany', 'rows')}{' '}
                      {t('setup.savedAsDraft', 'saved as draft')}
                      {openingUnpostedCount
                        ? ` (${openingUnpostedCount} ${t('setup.unposted', 'unposted')})`
                        : ''}
                      . {t('setup.postToUpdateLedgers', 'Post them to update the ledgers.')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/app/opening-balances')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition shadow-2xs"
                  >
                    <span>{t('setup.reviewAndPost', 'Review & post')}</span>
                    <ArrowRight size={12} />
                  </button>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                {/* Option 1: Start Fresh (0) */}
                <button
                  type="button"
                  onClick={() => {
                    if (!openingSkipKey) {
                      pushToast(
                        'error',
                        t('setup.fyRequiredTitle', 'Fiscal year required'),
                        t(
                          'setup.fyRequiredHint',
                          t('setup.selectFyBeforeSkip', 'Select a fiscal year before skipping opening balances.'),
                        ),
                      )
                      return
                    }
                    try {
                      localStorage.setItem(openingSkipKey, '1')
                    } catch {
                      /* storage unavailable — still mark in-session */
                    }
                    setOpeningSkipped(true)
                    setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))
                  }}
                  disabled={isViewer}
                  className="group relative rounded-xl border border-slate-200 bg-white p-5 hover:border-crimson-300 hover:shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 group-hover:bg-crimson-50 transition">
                    <Hourglass size={20} className="text-slate-500 group-hover:text-crimson-600 transition" />
                  </div>
                  <h4 className="mt-3 font-semibold text-slate-900">
                    {t('setup.startFresh', 'Start Fresh (0)')}
                  </h4>
                  <p className="mt-1 text-xs text-slate-500">
                    {t('setup.startFreshHint', 'Skip opening balances for now. All accounts open at zero.')}
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-crimson-600 group-hover:underline">
                    {t('setup.markComplete', 'Mark complete')}
                    <ArrowRight size={12} />
                  </span>
                </button>

                {/* Option 2: Quick Starting Capital */}
                <button
                  type="button"
                  onClick={() => setQuickCapitalOpen(true)}
                  disabled={isViewer}
                  className="group relative rounded-xl border border-slate-200 bg-white p-5 hover:border-amber-300 hover:shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 group-hover:bg-amber-100 transition">
                    <Wand2 size={20} className="text-amber-600" />
                  </div>
                  <h4 className="mt-3 font-semibold text-slate-900">
                    {t('setup.quickCapital', 'Quick Starting Capital')}
                  </h4>
                  <p className="mt-1 text-xs text-slate-500">
                    {t(
                      'setup.quickCapitalHint',
                      'Enter cash & bank; we auto-balance the difference to Capital.',
                    )}
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-amber-600 group-hover:underline">
                    {t('setup.openModal', 'Open modal')}
                    <ArrowRight size={12} />
                  </span>
                </button>

                {/* Option 3: Full Trial Balance / Import */}
                <button
                  type="button"
                  onClick={() => navigate('/app/opening-balances')}
                  disabled={isViewer}
                  className="group relative rounded-xl border border-slate-200 bg-white p-5 hover:border-emerald-300 hover:shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 group-hover:bg-emerald-100 transition">
                    <Database size={20} className="text-emerald-600" />
                  </div>
                  <h4 className="mt-3 font-semibold text-slate-900">
                    {t('setup.fullTrialBalance', 'Full Trial Balance / Import')}
                  </h4>
                  <p className="mt-1 text-xs text-slate-500">
                    {t(
                      'setup.fullTrialBalanceHint',
                      t('setup.openGridHint', 'Open the full grid to enter any account, or import via AI.'),
                    )}
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 group-hover:underline">
                    {t('setup.openPage', 'Open page')}
                    <ArrowRight size={12} />
                  </span>
                </button>
              </div>

              {/* AI Import shortcut (kept from original) */}
              {!isViewer && (
                <button
                  type="button"
                  onClick={() => {
                    setAiInitialModel('opening-balances')
                    setAiOpen(true)
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <Sparkles size={14} className="text-amber-500" />
                  <span>{t('ai.importOpenings', 'Import Opening Balances with AI')}</span>
                </button>
              )}
            </div>
          )}
        </div>

          {/* Step 9: Accounting framework & fixed-asset policy (optional) */}
          {step.key === 'accounting-policy' && (
            <AccountingPolicyStep
              tenantId={tenantId}
              onDone={() => setSeedDone((prev) => ({ ...prev, 'accounting-policy': true }))}
            />
          )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        {/* Footer: unified single action per step */}
        <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={busy !== '' || stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(i - 1, 0))}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 disabled:opacity-40 transition"
          >
            <ArrowLeft size={14} /> <span>{t('setup.back', 'Back')}</span>
          </button>

          <div className="flex items-center gap-2">
            {/* AI helper shortcuts on specific steps */}
            {isAdmin && step.key === 'company' && (
              <button
                type="button"
                onClick={() => {
                  setAiInitialModel('company-profile')
                  setAiOpen(true)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 shadow-2xs"
              >
                <Sparkles size={13} className="text-amber-500" />
                <span>{t('ai.importCompanyProfile', 'Import Profile')}</span>
              </button>
            )}

            {/* Primary Action Button - ONE authoritative button */}
            {step.key === 'company' && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-semibold text-white hover:bg-crimson-700 transition shadow-2xs"
              >
                <span>{t('setup.continueToGroups', 'Continue to Account Types & Groups')}</span>
                <ArrowRight size={14} />
              </button>
            )}

            {step.key === 'fiscalYear' && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))}
                disabled={!satisfied.fiscalYear}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition shadow-2xs ${satisfied.fiscalYear
                  ? 'bg-crimson-600 text-white hover:bg-crimson-700'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
              >
                <span>{t('setup.next', 'Next Step')}</span>
                <ArrowRight size={14} />
              </button>
            )}

            {step.key.startsWith('seed-') && (
              <button
                type="button"
                onClick={() => {
                  if (!seedDone[step.key]) {
                    setSeedDone((p) => ({ ...p, [step.key]: true }))
                  }
                  setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition shadow-2xs ${satisfied[step.key]
                  ? 'bg-crimson-600 text-white hover:bg-crimson-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
              >
                <span>
                  {satisfied[step.key]
                    ? t('setup.nextStep', 'Next Step')
                    : t('setup.skipOrNext', 'Skip / Next')}
                </span>
                <ArrowRight size={14} />
              </button>
            )}

            {step.key === 'accounting-policy' && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))}
                data-testid="setup-policy-next"
                className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-semibold text-white hover:bg-crimson-700 transition shadow-2xs"
              >
                <span>{t('setup.next', 'Next Step')}</span>
                <ArrowRight size={14} />
              </button>
            )}

            {step.key === 'openings' && (
              <button
                type="button"
                onClick={finish}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition shadow-2xs"
              >
                <span>{t('setup.finish', 'Finish')}</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Completion Banner */}
      {REQUIRED_STEPS.every((s) => satisfied[s.key]) && (
        <div className="mt-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <CheckCircle2 size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-emerald-900">
                {t('setup.booksReady', 'Your books are ready — the required setup is complete.')}
              </p>
              <p className="text-xs text-emerald-700 mt-0.5">
                {t(
                  'setup.booksReadyHint',
                  t('setup.allConfigured', 'All essential configurations have been applied. You can now post vouchers, manage inventory, and invite team members.'),
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={finish}
            className="inline-flex items-center gap-1.5 shrink-0 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 transition shadow-2xs"
          >
            <span>{t('setup.startUsingBilling', 'Start using Billing')}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}

      {/* Choice Modal for Next Step after Company Profile Save */}
      <SetupFlowChoiceModal
        open={showPostSaveChoiceModal}
        onClose={() => setShowPostSaveChoiceModal(false)}
        parentCompany={activeTenant}
        parentName={company.companyName}
        childCompanies={currentCompanySubCompanies}
        canOnboardChildren={parentHasCoa}
        parentCoaMissingReason={parentCoaMissingReason}
        onContinueParent={() => {
          setShowPostSaveChoiceModal(false)
          setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))
        }}
        onSelectChild={(child) => {
          setShowPostSaveChoiceModal(false)
          setTenantId(child.id)
          setStepIdx(0)
        }}
      />

      {/* SubCompany Modal */}
      <SubCompanyModal
        open={subCompanyModalOpen}
        editingSubCompany={editingSubCompany}
        subCompanyForm={subCompanyForm}
        setSubCompanyForm={setSubCompanyForm}
        subCompanyBusy={subCompanyBusy}
        subCompanyError={subCompanyError}
        onClose={() => {
          setSubCompanyModalOpen(false)
          setEditingSubCompany(null)
          setSubCompanyError('')
        }}
        onSubmit={saveSubCompany}
        activeTenantName={activeTenant?.name}
        existingSubCompanies={currentCompanySubCompanies}
      />

      {/* Parent Company Editor Modal */}
      <CompanyCreatorModal
        open={showCompanyCreator}
        isFirstCompany={false}
        editingCompany={editingCompany}
        formData={newCompany}
        setFormData={setNewCompany}
        creating={creatingCompany}
        error={companyCreatorError}
        parentCompanies={parentCompanies}
        onClose={() => {
          setShowCompanyCreator(false)
          setEditingCompany(null)
          setCompanyCreatorError('')
        }}
        onSubmit={handleCreateParentCompany}
      />

      {/* AI Workspace Modal */}
      <AIWorkspaceModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        initialModel={aiInitialModel ?? undefined}
        onImported={() => {
          setAiOpen(false)
          bumpGlobals()
          void refreshYears()
        }}
      />

      {/* Quick Starting Capital Modal (Step 8: Opening Balances) */}
      <div className="fixed inset-0 z-50" style={{ display: quickCapitalOpen ? 'flex' : 'none' }}>
        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setQuickCapitalOpen(false)} />
        <div className="relative w-full max-w-md mx-auto mt-20 bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden animate-in fade-in-0 zoom-in-95 duration-200">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 bg-slate-50">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <Wand2 size={18} />
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {t('setup.quickCapital', 'Quick Starting Capital')}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setQuickCapitalOpen(false)}
              disabled={quickCapitalBusy}
              className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>

          <form onSubmit={handleQuickCapitalSubmit} className="p-5 space-y-4">
            {quickCapitalError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {quickCapitalError}
              </div>
            )}

            <div>
              <label htmlFor="cashOnHand" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('setup.cashOnHand', 'Cash on Hand')}
              </label>
              <input
                id="cashOnHand"
                type="number"
                step="0.01"
                min="0"
                value={quickCapitalForm.cashOnHand}
                onChange={(e) => setQuickCapitalForm((p) => ({ ...p, cashOnHand: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-crimson-500 focus:outline-none focus:ring-1 focus:ring-crimson-500"
                placeholder="0.00"
                disabled={quickCapitalBusy}
              />
            </div>

            <div>
              <label htmlFor="pettyCash" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('setup.pettyCash', 'Petty Cash')}
              </label>
              <input
                id="pettyCash"
                type="number"
                step="0.01"
                min="0"
                value={quickCapitalForm.pettyCash}
                onChange={(e) => setQuickCapitalForm((p) => ({ ...p, pettyCash: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-crimson-500 focus:outline-none focus:ring-1 focus:ring-crimson-500"
                placeholder="0.00"
                disabled={quickCapitalBusy}
              />
            </div>

            <div>
              <label htmlFor="bank" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('setup.bankBalance', 'Bank Balance')}
              </label>
              <input
                id="bank"
                type="number"
                step="0.01"
                min="0"
                value={quickCapitalForm.bank}
                onChange={(e) => setQuickCapitalForm((p) => ({ ...p, bank: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-crimson-500 focus:outline-none focus:ring-1 focus:ring-crimson-500"
                placeholder="0.00"
                disabled={quickCapitalBusy}
              />
            </div>

            <div className="rounded-lg bg-amber-50 border border-amber-100 p-3">
              <p className="text-xs text-amber-900">
                <span className="font-semibold">{t('setup.autoBalanceLabel', 'Auto-balance:')}</span>{' '}
                {t(
                  'setup.autoBalanceText',
                  'The difference between total assets (Cash + Petty Cash + Bank) and zero will be posted to',
                )}{' '}
                <strong>{t('setup.ownerCapital', "Owner's Capital / Opening Accumulated Fund")}</strong>{' '}
                {t(
                  'setup.autoBalanceTextEnd',
                  '(account 4000 or 3001) as the equity balancing entry.',
                )}
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setQuickCapitalForm({ cashOnHand: '', pettyCash: '', bank: '' })
                  setQuickCapitalError('')
                  setQuickCapitalOpen(false)
                }}
                disabled={quickCapitalBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={quickCapitalBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 transition shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {quickCapitalBusy ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>{t('common.saving', 'Saving…')}</span>
                  </>
                ) : (
                  <>
                    <Wand2 size={14} />
                    <span>{t('setup.saveAutoBalance', 'Save & Auto-Balance')}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
