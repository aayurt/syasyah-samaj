import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  TrendingDown,
  Wallet,
  XCircle,
} from 'lucide-react'
import { LiquidButton } from '../components/ui/LiquidButton'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import AccountSelect from '../components/AccountSelect'
import AssetFormDrawer, {
  type AssetDrawerSeed,
} from '../components/fixedAssets/AssetFormDrawer'
import { api, fmt, useSyncState } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { pushToast } from '../lib/toast'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import ActionMenu from '../components/ActionMenu'
import { TableSkeleton } from '../components/Skeleton'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import type { Account } from '../lib/types'
import {
  ASSET_TYPE_LABELS,
  DEPRECIATION_FREQUENCIES,
  assetTypeLabel,
  approveDepreciationRun,
  deriveGoodwillPolicy,
  fetchAssetCategories,
  fetchDepreciationRunHistory,
  methodLabel,
  policyFromConfiguration,
  postDepreciationRun,
  previewDepreciationRun,
  voidDepreciationRun,
  type AssetCategoryRecord,
  type AssetType,
  type DepreciationBook,
  type DepreciationFrequency,
  type DepreciationRunLine,
  type DepreciationRunPreview,
  type DepreciationRunRecord,
} from '../lib/fixedAssetsApi'

import PageGuide from '../components/PageGuide'

/** One row of the asset register, as returned by GET /fixed-assets/register. */
export interface FixedAssetRegisterRow {
  id: number
  code?: string
  name: string
  category: string
  assetType?: AssetType
  location?: string
  status: 'active' | 'disposed'
  purchaseDate?: string
  purchaseCost: number
  salvageValue: number
  usefulLifeYears: number
  accumulatedDepreciation: number
  netBookValue: number
  depreciatedPct: number
  taxAccumulatedDepreciation?: number
  taxNetBookValue?: number
  method?: string | null
  annualRatePercent?: number | null
  taxClass?: string | null
  taxRatePercent?: number | null
}

export interface FixedAssetRegisterTotals {
  cost: number
  accumulatedDepreciation: number
  netBookValue: number
}

const CATEGORY_OPTIONS = [
  { value: 'vehicle', label: 'Vehicle' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'furniture', label: 'Furniture' },
  { value: 'computer', label: 'Computer' },
  { value: 'building', label: 'Building' },
  { value: 'land', label: 'Land' },
  { value: 'other', label: 'Other' },
] as const

const DISPOSAL_TYPE_OPTIONS = [
  { value: 'sale', label: 'Sale' },
  { value: 'retirement', label: 'Retirement' },
  { value: 'write_off', label: 'Write-off' },
  { value: 'donation', label: 'Donation' },
] as const

function categoryLabel(value: string): string {
  return CATEGORY_OPTIONS.find((c) => c.value === value)?.label ?? value
}

const today = () => new Date().toISOString().slice(0, 10)

function dateOnly(value: unknown): string {
  return value ? String(value).slice(0, 10) : '—'
}

/** Monthly straight-line depreciation, mirroring the server engine. */
export function monthlyDepreciation(
  cost: number,
  salvage: number,
  usefulLifeYears: number,
): number | null {
  const life = Number(usefulLifeYears)
  if (!Number.isFinite(life) || life <= 0) return null
  const base = Math.max(0, (Number(cost) || 0) - (Number(salvage) || 0))
  if (base <= 0) return null
  return base / (life * 12)
}

/* ================================================================
 * Tab navigation
 * ================================================================ */

type Tab = 'register' | 'depreciation' | 'intangibles' | 'reports' | 'disposal'

const TABS: { key: Tab; labelKey: string; label: string; icon: React.ElementType }[] = [
  { key: 'register', labelKey: 'fa.tabRegister', label: 'Register', icon: Building2 },
  { key: 'depreciation', labelKey: 'fa.tabRuns', label: 'Depreciation runs', icon: TrendingDown },
  { key: 'intangibles', labelKey: 'fa.tabIntangibles', label: 'Intangibles & goodwill', icon: Wallet },
  { key: 'reports', labelKey: 'fa.tabReconciliation', label: 'Reports', icon: Calendar },
  { key: 'disposal', labelKey: 'fixedAssets.tabDisposals', label: 'Disposals', icon: Trash2 },
]

const ASSET_TYPE_BADGE: Record<string, string> = {
  tangible: 'bg-slate-100 text-slate-700',
  intangible: 'bg-indigo-50 text-indigo-700',
  goodwill: 'bg-amber-50 text-amber-800',
}

const RUN_STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  approved: 'bg-sky-50 text-sky-700',
  posted: 'bg-emerald-50 text-emerald-700',
  void: 'bg-rose-50 text-rose-700',
}

function TypeBadge({ type }: { type?: string }) {
  const t = useT()
  const key = type || 'tangible'
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
        ASSET_TYPE_BADGE[key] ?? ASSET_TYPE_BADGE.tangible
      }`}
    >
      {t(`fa.assetType_${key}`, ASSET_TYPE_LABELS[key as AssetType] ?? key)}
    </span>
  )
}

function RunStatusBadge({ status }: { status: string }) {
  const t = useT()
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
        RUN_STATUS_BADGE[status] ?? 'bg-slate-100 text-slate-600'
      }`}
    >
      {t(`fa.runStatus_${status}`, status)}
    </span>
  )
}

function TabButton({
  tabKey,
  label,
  icon: Icon,
  active,
  onClick,
}: {
  tabKey: Tab
  label: string
  icon: React.ElementType
  active: boolean
  onClick: (k: Tab) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onClick(tabKey)}
      data-testid={`tab-${tabKey}`}
      className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
        active
          ? 'border border-slate-200 bg-slate-100 text-slate-900'
          : 'border border-transparent bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700'
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  )
}

/* ================================================================
 * Fixed Assets Page
 * ================================================================ */

export default function FixedAssetsPage() {
  const navigate = useNavigate()
  const { cacheVersion } = useSyncState()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const rowSync = useRowSyncStates('fixed-assets')
  const companyConfiguration = useOptionalCompanyConfiguration()
  const can = companyConfiguration.can

  const policy = useMemo(
    () => policyFromConfiguration(companyConfiguration.configuration),
    [companyConfiguration.configuration],
  )
  const goodwillPolicy = useMemo(() => deriveGoodwillPolicy(policy), [policy])

  const [activeTab, setActiveTab] = useState<Tab>('register')

  /* ── Register state ── */
  const [rows, setRows] = useState<FixedAssetRegisterRow[]>([])
  const [totals, setTotals] = useState<FixedAssetRegisterTotals | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const [typeFilter, setTypeFilter] = useState<'all' | AssetType>('all')

  /* ── Shared lookups (categories + posting accounts) ── */
  const [categories, setCategories] = useState<AssetCategoryRecord[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])

  /* ── Asset drawer ── */
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [drawerSeed, setDrawerSeed] = useState<AssetDrawerSeed | null>(null)

  /* ── Depreciation runs ── */
  const [runAsOf, setRunAsOf] = useState(today)
  const [runBook, setRunBook] = useState<DepreciationBook>('financial')
  const [runFrequency, setRunFrequency] = useState<DepreciationFrequency>('annual')
  const [preview, setPreview] = useState<DepreciationRunPreview | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [runAction, setRunAction] = useState<'approve' | 'post' | null>(null)
  const [runs, setRuns] = useState<DepreciationRunRecord[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [voidTarget, setVoidTarget] = useState<DepreciationRunRecord | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidBusy, setVoidBusy] = useState(false)

  /* ── Disposal state ── */
  const [disposingId, setDisposingId] = useState<number | null>(null)
  const [disposalDialog, setDisposalDialog] = useState<FixedAssetRegisterRow | null>(null)
  const [disposalForm, setDisposalForm] = useState({
    disposalDate: '',
    disposalType: 'sale' as (typeof DISPOSAL_TYPE_OPTIONS)[number]['value'],
    proceeds: '',
    proceedsAccount: '',
    remarks: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await api<{ docs: FixedAssetRegisterRow[]; totals: FixedAssetRegisterTotals }>(
        '/fixed-assets/register',
        { query: { ...tenantQuery } },
      )
      setRows(res.docs ?? [])
      setTotals(res.totals ?? null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load fixed assets')
    } finally {
      setLoading(false)
    }
  }, [tenantQuery])

  const loadRuns = useCallback(async () => {
    if (!tenantId) return
    setRunsLoading(true)
    try {
      setRuns(await fetchDepreciationRunHistory(tenantId))
    } catch (err: unknown) {
      pushToast('error', t('common.error', 'Error'), err instanceof Error ? err.message : String(err))
    } finally {
      setRunsLoading(false)
    }
  }, [tenantId, t])

  const loadLookups = useCallback(async () => {
    if (!tenantId) return
    try {
      const [cats, coa] = await Promise.all([
        fetchAssetCategories(tenantId),
        api<{ docs: Account[] }>('/gl-accounts', {
          query: { depth: 0, sort: 'name', limit: 500, ...tenantQuery },
        }),
      ])
      setCategories(cats)
      setAccounts(coa.docs ?? [])
    } catch {
      /* non-critical: forms fall back to company defaults */
    }
  }, [tenantId, tenantQuery])

  useEffect(() => {
    void load()
  }, [tenantId, load])

  useEffect(() => {
    void loadLookups()
  }, [loadLookups])

  useEffect(() => {
    void loadRuns()
  }, [loadRuns, cacheVersion])

  useEffect(() => {
    const onSettings = () => void loadLookups()
    window.addEventListener('fixed-assets-categories-changed', onSettings)
    return () => window.removeEventListener('fixed-assets-categories-changed', onSettings)
  }, [loadLookups])

  const [searchParams, setSearchParams] = useSearchParams()
  const urlSortKey = searchParams.get('sort') || 'name'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'asc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback(
    (_q: string, s: SortState) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (_q) params.set('q', _q)
          else params.delete('q')
          if (s.key && s.key !== 'name') params.set('sort', s.key)
          else params.delete('sort')
          if (s.key && s.dir !== 'asc') params.set('dir', s.dir)
          else params.delete('dir')
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const typeScopedRows = useMemo(
    () => (typeFilter === 'all' ? rows : rows.filter((r) => (r.assetType ?? 'tangible') === typeFilter)),
    [rows, typeFilter],
  )

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(typeScopedRows, {
    searchable: (r) =>
      `${r.name} ${r.code || ''} ${r.category} ${r.location || ''} ${r.assetType || ''}`,
    valueOf: (r, key) => {
      switch (key) {
        case 'name':
          return r.name
        case 'category':
          return categoryLabel(r.category)
        case 'purchaseCost':
          return r.purchaseCost
        case 'accumulatedDepreciation':
          return r.accumulatedDepreciation
        case 'netBookValue':
          return r.netBookValue
        case 'depreciatedPct':
          return r.depreciatedPct
        default:
          return (r as unknown as Record<string, unknown>)[key] as
            | string
            | number
            | undefined
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
    initialQuery: urlQuery,
    initialSort: { key: urlSortKey, dir: urlSortDir },
    onChange: syncToUrl,
  })

  const intangibleRows = useMemo(
    () =>
      visible.filter((r) => {
        const type = r.assetType ?? 'tangible'
        return type === 'intangible' || type === 'goodwill'
      }),
    [visible],
  )

  const openNew = (assetType: AssetType = 'tangible') => {
    setEditingId(null)
    setDrawerSeed({ assetType })
    setDrawerOpen(true)
  }

  const openEdit = (row: FixedAssetRegisterRow) => {
    setEditingId(row.id)
    setDrawerSeed({
      name: row.name,
      code: row.code,
      category: row.category,
      location: row.location,
      status: row.status,
      purchaseDate: row.purchaseDate,
      purchaseCost: row.purchaseCost,
      salvageValue: row.salvageValue,
      usefulLifeYears: row.usefulLifeYears,
      assetType: row.assetType ?? 'tangible',
    })
    setDrawerOpen(true)
  }

  const remove = async (row: FixedAssetRegisterRow) => {
    try {
      await api(`/fixed-assets/${row.id}`, { method: 'DELETE', immediate: true })
      pushToast('success', t('common.deleted', 'Deleted'), row.name)
      await load()
    } catch (err: unknown) {
      pushToast('error', t('common.error', 'Error'), err instanceof Error ? err.message : String(err))
    }
  }

  /* ── Depreciation run workflow ── */

  const runPreview = async () => {
    if (!tenantId) return
    setPreviewBusy(true)
    try {
      const res = await previewDepreciationRun(tenantId, {
        asOf: runAsOf,
        book: runBook,
        frequency: runFrequency,
      })
      setPreview(res)
      if ((res.lines?.length ?? 0) === 0) {
        pushToast('info', t('fa.noLines', 'Nothing to depreciate'), t('fa.noLinesDetail', 'No eligible assets for this date.'))
      }
      await loadRuns()
    } catch (err: unknown) {
      pushToast('error', t('common.error', 'Error'), err instanceof Error ? err.message : String(err))
    } finally {
      setPreviewBusy(false)
    }
  }

  const approvePreview = async () => {
    if (!preview) return
    setRunAction('approve')
    try {
      await approveDepreciationRun(preview.runId)
      setPreview({ ...preview, status: 'approved' })
      pushToast(
        'success',
        t('fa.runApproved', 'Run approved'),
        t('fa.runApprovedDetail', 'Review the lines, then post to the ledger.'),
      )
      await loadRuns()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      pushToast('error', t('fa.approveFailed', 'Could not approve the run'), message)
    } finally {
      setRunAction(null)
    }
  }

  const postPreview = async () => {
    if (!preview) return
    setRunAction('post')
    try {
      const res = await postDepreciationRun(preview.runId)
      pushToast(
        'success',
        t('fa.runPosted', 'Depreciation posted'),
        `${preview.lineCount} ${t('fa.lines', 'lines')} · ${fmt(preview.totalAmount)}`,
      )
      setPreview(null)
      await Promise.all([load(), loadRuns()])
      if (res.journalEntries?.length) {
        pushToast('info', t('fa.journalEntries', 'Journal entries'), String(res.journalEntries.length))
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      pushToast(
        'error',
        t('fa.postFailed', 'Could not post the run'),
        message,
      )
    } finally {
      setRunAction(null)
    }
  }

  const submitVoid = async () => {
    if (!voidTarget) return
    if (!voidReason.trim()) return
    setVoidBusy(true)
    try {
      await voidDepreciationRun(voidTarget.id, voidReason.trim())
      pushToast('success', t('fa.runVoided', 'Run voided'), voidTarget.runNumber)
      setVoidTarget(null)
      setVoidReason('')
      if (preview && String(preview.runId) === String(voidTarget.id)) setPreview(null)
      await Promise.all([load(), loadRuns()])
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      pushToast('error', t('fa.voidFailed', 'Could not void the run'), message)
    } finally {
      setVoidBusy(false)
    }
  }

  /* ── CSV export ── */

  const exportRegisterCsv = () => {
    downloadCsv(
      'fixed-assets.csv',
      [
        t('fixedAssets.colCode', 'Code'),
        t('fixedAssets.colName', 'Name'),
        t('fa.colAssetType', 'Asset type'),
        t('fixedAssets.colCategory', 'Category'),
        t('fixedAssets.colLocation', 'Location'),
        t('fixedAssets.colStatus', 'Status'),
        t('fixedAssets.colPurchaseDate', 'Purchase Date'),
        t('fixedAssets.colPurchaseCost', 'Purchase Cost'),
        t('fixedAssets.colSalvageValue', 'Salvage Value'),
        t('fixedAssets.colUsefulLife', 'Useful Life (Years)'),
        t('fixedAssets.colAccumulatedDep', 'Accumulated Depreciation'),
        t('fixedAssets.colNetBookValue', 'Net Book Value'),
        t('fixedAssets.colDepreciatedPct', 'Depreciated %'),
        t('fa.taxAccumulated', 'Tax accumulated depreciation'),
      ],
      visible.map((r) => [
        r.code || '',
        r.name,
        assetTypeLabel(r.assetType),
        categoryLabel(r.category),
        r.location || '',
        r.status,
        r.purchaseDate || '',
        r.purchaseCost,
        r.salvageValue,
        r.usefulLifeYears,
        r.accumulatedDepreciation,
        r.netBookValue,
        r.depreciatedPct,
        r.taxAccumulatedDepreciation ?? '',
      ]),
    )
  }

  const exportReconciliationCsv = () => {
    downloadCsv(
      'fixed-assets-financial-vs-tax.csv',
      [
        t('fixedAssets.colCode', 'Code'),
        t('fixedAssets.colName', 'Name'),
        t('fa.colAssetType', 'Asset type'),
        t('fa.financialCost', 'Financial cost'),
        t('fa.financialAccumulated', 'Financial accumulated'),
        t('fa.financialNbv', 'Financial NBV'),
        t('fa.taxAccumulated', 'Tax accumulated depreciation'),
        t('fa.taxNbv', 'Tax NBV'),
        t('fa.difference', 'Difference (financial − tax)'),
      ],
      reconciliation.map((r) => [
        r.row.code || '',
        r.row.name,
        assetTypeLabel(r.row.assetType),
        r.cost,
        r.financialAccumulated,
        r.financialNbv,
        r.taxAccumulated,
        r.taxNbv,
        r.difference,
      ]),
    )
  }

  /* ── Disposal ── */

  const openDisposal = (row: FixedAssetRegisterRow) => {
    setDisposalDialog(row)
    setDisposalForm({
      disposalDate: today(),
      disposalType: 'sale',
      proceeds: '',
      proceedsAccount: '',
      remarks: '',
    })
  }

  const closeDisposal = () => {
    setDisposalDialog(null)
    setDisposalForm({
      disposalDate: '',
      disposalType: 'sale',
      proceeds: '',
      proceedsAccount: '',
      remarks: '',
    })
  }

  const submitDisposal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!disposalDialog) return
    setDisposingId(disposalDialog.id)
    try {
      await api(`/fixed-assets/${disposalDialog.id}/dispose`, {
        method: 'POST',
        body: {
          disposalDate: disposalForm.disposalDate || undefined,
          disposalType: disposalForm.disposalType,
          proceeds: Number(disposalForm.proceeds) || 0,
          proceedsAccount: disposalForm.proceedsAccount || undefined,
          remarks: disposalForm.remarks || undefined,
        },
        immediate: true,
      })
      pushToast('success', t('fixedAssets.disposed', 'Asset disposed'), disposalDialog.name)
      closeDisposal()
      await load()
    } catch (err: unknown) {
      pushToast('error', t('common.error', 'Error'), err instanceof Error ? err.message : String(err))
    } finally {
      setDisposingId(null)
    }
  }

  /* ── Derived report data ── */

  const reconciliation = useMemo(
    () =>
      visible.map((row) => {
        const cost = Number(row.purchaseCost) || 0
        const financialAccumulated = Number(row.accumulatedDepreciation) || 0
        const financialNbv = Number(row.netBookValue) || 0
        const taxAccumulated = Number(row.taxAccumulatedDepreciation ?? 0) || 0
        const taxNbv = row.taxNetBookValue != null ? Number(row.taxNetBookValue) : Math.max(0, cost - taxAccumulated)
        return {
          row,
          cost,
          financialAccumulated,
          financialNbv,
          taxAccumulated,
          taxNbv,
          difference: financialAccumulated - taxAccumulated,
        }
      }),
    [visible],
  )

  const reconciliationTotals = useMemo(
    () =>
      reconciliation.reduce(
        (acc, r) => ({
          cost: acc.cost + r.cost,
          financialAccumulated: acc.financialAccumulated + r.financialAccumulated,
          financialNbv: acc.financialNbv + r.financialNbv,
          taxAccumulated: acc.taxAccumulated + r.taxAccumulated,
          taxNbv: acc.taxNbv + r.taxNbv,
          difference: acc.difference + r.difference,
        }),
        { cost: 0, financialAccumulated: 0, financialNbv: 0, taxAccumulated: 0, taxNbv: 0, difference: 0 },
      ),
    [reconciliation],
  )

  const cards = useMemo(
    () => [
      {
        label: t('fixedAssets.totalCost', 'Total Cost'),
        value: fmt(totals?.cost),
        icon: Building2,
        tone: 'text-slate-900',
      },
      {
        label: t('fa.financialAccumulated', 'Financial accumulated depreciation'),
        value: fmt(totals?.accumulatedDepreciation),
        icon: TrendingDown,
        tone: 'text-amber-700',
      },
      {
        label: t('fixedAssets.netBookValue', 'Net Book Value'),
        value: fmt(totals?.netBookValue),
        icon: Wallet,
        tone: 'text-emerald-700',
      },
    ],
    [totals, t],
  )

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { tangible: 0, intangible: 0, goodwill: 0 }
    for (const r of rows) counts[r.assetType ?? 'tangible'] = (counts[r.assetType ?? 'tangible'] ?? 0) + 1
    return counts
  }, [rows])

  /* ================================================================
   * Tabs
   * ================================================================ */

  const renderRegister = () => (
    <>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <c.icon size={14} className="text-slate-400" />
              {c.label}
            </div>
            <div className={`mt-1 text-xl font-semibold tabular-nums ${c.tone}`}>{c.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('fixedAssets.search', 'Search assets…')}
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('fa.filterByType', 'Filter by type')}>
          {(
            [
              { key: 'all', label: t('fa.filterAll', 'All'), count: rows.length },
              { key: 'tangible', label: t('fa.assetType_tangible', 'Tangible'), count: typeCounts.tangible },
              { key: 'intangible', label: t('fa.assetType_intangible', 'Intangible'), count: typeCounts.intangible },
              { key: 'goodwill', label: t('fa.assetType_goodwill', 'Goodwill'), count: typeCounts.goodwill },
            ] as const
          ).map((chip) => (
            <button
              key={chip.key}
              type="button"
              data-testid={`type-filter-${chip.key}`}
              onClick={() => setTypeFilter(chip.key as 'all' | AssetType)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                typeFilter === chip.key
                  ? 'bg-slate-800 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {chip.label}
              <span className="ml-1 opacity-60">{chip.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {loading && rows.length === 0 ? (
          <TableSkeleton rows={8} />
        ) : visible.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-400">
            {t('fixedAssets.empty', 'No fixed assets yet.')}
          </div>
        ) : (
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <SortableTh label={t('fixedAssets.code', 'Code')} sortKey="code" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('fixedAssets.name', 'Name')} sortKey="name" sort={sort} onSort={toggleSort} />
                <th className="px-3 py-2">{t('fa.colAssetType', 'Type')}</th>
                <SortableTh
                  label={t('fixedAssets.category', 'Category')}
                  sortKey="category"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortableTh
                  label={t('fixedAssets.purchaseCost', 'Cost')}
                  sortKey="purchaseCost"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <SortableTh
                  label={t('fixedAssets.accumulated', 'Accum. Depreciation')}
                  sortKey="accumulatedDepreciation"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <th className="px-3 py-2 text-right">{t('fa.taxAccumulated', 'Tax accumulated')}</th>
                <SortableTh
                  label={t('fixedAssets.netBookValue', 'Net Book Value')}
                  sortKey="netBookValue"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <SortableTh
                  label={t('fixedAssets.depreciatedPct', 'Depreciated %')}
                  sortKey="depreciatedPct"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <th className="px-3 py-2 text-right">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{r.code || '—'}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-800">{r.name}</span>
                      <RowSyncPill state={rowSync(r.id)} collection="fixed-assets" rowId={r.id} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.location && <span className="text-xs text-slate-400">{r.location}</span>}
                      {r.method && (
                        <span className="text-[10px] text-slate-400">{methodLabel(r.method)}</span>
                      )}
                    </div>
                    {r.status === 'disposed' && (
                      <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {t('fixedAssets.disposed', 'Disposed')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <TypeBadge type={r.assetType} />
                  </td>
                  <td className="px-3 py-2 text-slate-600">{categoryLabel(r.category)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">{fmt(r.purchaseCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                    {fmt(r.accumulatedDepreciation)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    {r.taxAccumulatedDepreciation == null ? '—' : fmt(r.taxAccumulatedDepreciation)}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                    {fmt(r.netBookValue)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {r.depreciatedPct.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      {can('fixed-assets', 'edit') && r.status === 'active' && (
                        <LiquidButton
                          onClick={() => openDisposal(r)}
                          variant="outline"
                          size="sm"
                          disabled={disposingId === r.id}
                          title={t('fixedAssets.disposeAsset', 'Dispose asset')}
                        >
                          <Trash2 size={14} />
                          {t('fixedAssets.dispose', 'Dispose')}
                        </LiquidButton>
                      )}
                                              {(can('fixed-assets', 'edit') || can('fixed-assets', 'delete')) && (
                        <ActionMenu
                        items={[
                          ...(can('fixed-assets', 'edit')
                            ? [{
                                label: t('common.edit', 'Edit'),
                                icon: <Pencil size={13} />,
                                onClick: () => openEdit(r),
                              }]
                            : []),
                          ...(can('fixed-assets', 'delete')
                            ? [{
                                label: t('common.delete', 'Delete'),
                                danger: true,
                                icon: <Trash2 size={13} />,
                                onClick: () => void remove(r),
                              }]
                            : []),
                        ]}
                      />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )

  const renderRunLines = (lines: DepreciationRunLine[]) => (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full min-w-[800px] text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
          <tr>
            <th className="px-3 py-2">{t('fixedAssets.asset', 'Asset')}</th>
            <th className="px-3 py-2">{t('fa.colAssetType', 'Type')}</th>
            <th className="px-3 py-2">{t('fa.method', 'Method')}</th>
            <th className="px-3 py-2 text-right">{t('fa.rate', 'Rate %')}</th>
            <th className="px-3 py-2 text-right">{t('fa.opening', 'Opening')}</th>
            <th className="px-3 py-2 text-right">{t('fa.amount', 'Amount')}</th>
            <th className="px-3 py-2 text-right">{t('fa.closing', 'Closing')}</th>
            <th className="px-3 py-2">{t('fa.lineWarning', 'Note')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((line, idx) => (
            <tr key={String(line.asset ?? idx)} className="hover:bg-slate-50">
              <td className="px-3 py-2">
                <div className="font-medium text-slate-800">{line.name ?? '—'}</div>
                {line.code && <div className="font-mono text-[10px] text-slate-400">{line.code}</div>}
              </td>
              <td className="px-3 py-2">
                <TypeBadge type={String(line.assetType ?? 'tangible')} />
              </td>
              <td className="px-3 py-2 text-slate-600">{methodLabel(String(line.method ?? ''))}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                {line.ratePercent == null ? '—' : line.ratePercent}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                {fmt(line.openingAccumulated ?? 0)}
              </td>
              <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                {fmt(line.amount)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                {line.closingAccumulated == null ? '—' : fmt(line.closingAccumulated)}
              </td>
              <td className="px-3 py-2 text-[11px] text-amber-700">{line.warning || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  const renderDepreciationRuns = () => (
    <div className="mt-4 space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5" data-testid="run-panel">
        <h3 className="mb-1 text-sm font-semibold text-slate-700">
          {t('fa.runsTitle', 'New depreciation run')}
        </h3>
        <p className="mb-4 text-xs text-slate-500">
          {t(
            'fa.runsSubtitle',
            'Preview first — nothing is written to the ledger until the run is approved and posted.',
          )}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm text-slate-700">
            {t('fixedAssets.asOfDate', 'As-of date')} <span className="font-bold text-crimson-600 ml-0.5">*</span>
            <input
              type="date"
              required
              value={runAsOf}
              onChange={(e) => setRunAsOf(e.target.value)}
              data-testid="run-as-of"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
            />
          </label>
          <label className="text-sm text-slate-700">
            {t('fa.book', 'Book')}
            <select
              value={runBook}
              onChange={(e) => {
                setRunBook(e.target.value as DepreciationBook)
                setPreview(null)
              }}
              data-testid="run-book"
              className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
            >
              <option value="financial">{t('fa.bookFinancial', 'Financial reporting')}</option>
              <option value="tax">{t('fa.bookTax', 'Tax')}</option>
            </select>
          </label>
          <label className="text-sm text-slate-700">
            {t('fa.frequency', 'Frequency')}
            <select
              value={runFrequency}
              onChange={(e) => setRunFrequency(e.target.value as DepreciationFrequency)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
            >
              {DEPRECIATION_FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {t(`fa.frequency_${f.value}`, f.label)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <LiquidButton
              onClick={() => void runPreview()}
              variant="outline"
              size="sm"
              disabled={previewBusy || !runAsOf}
              data-testid="run-preview"
            >
              <RefreshCw size={14} className={previewBusy ? 'animate-spin' : ''} />
              {previewBusy ? t('common.calculating', 'Calculating…') : t('fixedAssets.preview', 'Preview')}
            </LiquidButton>
          </div>
        </div>

        {preview && (
          <div className="mt-5 space-y-3">
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="font-mono font-medium text-slate-800">{preview.runNumber}</span>
              <RunStatusBadge status={preview.status} />
              <span>
                {preview.periodStart} → {preview.periodEnd}
              </span>
              <span>
                {t('fa.assets', 'Assets')}: <b>{preview.assetCount}</b>
              </span>
              <span>
                {t('fa.lines', 'Lines')}: <b>{preview.lineCount}</b>
              </span>
              <span>
                {t('fa.total', 'Total')}: <b>{fmt(preview.totalAmount)}</b>
              </span>
            </div>

            {preview.policy?.goodwill && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {t('fa.runPolicy', 'Framework: {framework} · goodwill {treatment}').replace(
                  '{framework}',
                  String(preview.policy.goodwill.frameworkLabel ?? preview.policy.framework ?? ''),
                ).replace(
                  '{treatment}',
                  preview.policy.goodwill.treatment === 'amortise'
                    ? t('fa.goodwillAmortise', 'Amortise over useful life')
                    : t('fa.goodwillImpairmentOnly', 'No amortisation — impairment only'),
                )}
              </p>
            )}

            {preview.warnings.length > 0 && (
              <ul
                className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
                data-testid="run-warnings"
              >
                {preview.warnings.map((w) => (
                  <li key={w}>• {w}</li>
                ))}
              </ul>
            )}

            {renderRunLines(preview.lines ?? [])}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <LiquidButton
                variant="outline"
                size="sm"
                onClick={() => setPreview(null)}
                disabled={runAction != null}
              >
                {t('common.discard', 'Discard')}
              </LiquidButton>
              <LiquidButton
                variant="secondary"
                size="sm"
                onClick={() => void approvePreview()}
                disabled={runAction != null || preview.status !== 'draft'}
                data-testid="run-approve"
              >
                <CheckCircle2 size={14} />
                {runAction === 'approve'
                  ? t('common.processing', 'Processing…')
                  : t('fa.approve', 'Approve run')}
              </LiquidButton>
              <LiquidButton
                variant="accent"
                size="sm"
                onClick={() => void postPreview()}
                disabled={runAction != null || preview.status !== 'approved'}
                data-testid="run-post"
              >
                <FileText size={14} />
                {runAction === 'post' ? t('common.posting', 'Posting…') : t('fa.post', 'Post to ledger')}
              </LiquidButton>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-700">{t('fa.runHistory', 'Run history')}</h3>
          <button
            type="button"
            onClick={() => void loadRuns()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={12} className={runsLoading ? 'animate-spin' : ''} />
            {t('common.refresh', 'Refresh')}
          </button>
        </div>
        {runs.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-slate-400">
            {t('fa.noRuns', 'No depreciation runs yet.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm" data-testid="run-history">
              <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t('fa.runNumber', 'Run')}</th>
                  <th className="px-3 py-2">{t('fa.book', 'Book')}</th>
                  <th className="px-3 py-2">{t('fa.frequency', 'Frequency')}</th>
                  <th className="px-3 py-2">{t('fa.period', 'Period')}</th>
                  <th className="px-3 py-2 text-right">{t('fa.assets', 'Assets')}</th>
                  <th className="px-3 py-2 text-right">{t('fa.total', 'Total')}</th>
                  <th className="px-3 py-2">{t('fa.status', 'Status')}</th>
                  <th className="px-3 py-2">{t('fa.notes', 'Notes')}</th>
                  <th className="px-3 py-2 text-right">{t('common.actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((run) => {
                  const warnings = (run.warnings ?? [])
                    .map((w) => (typeof w === 'string' ? w : w?.message))
                    .filter(Boolean) as string[]
                  return (
                    <tr key={String(run.id)} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono text-xs text-slate-700">{run.runNumber}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {run.book === 'tax'
                          ? t('fa.bookTax', 'Tax')
                          : t('fa.bookFinancial', 'Financial reporting')}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {DEPRECIATION_FREQUENCIES.find((f) => f.value === run.frequency)?.label ??
                          run.frequency}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-500">
                        {dateOnly(run.periodStart)} → {dateOnly(run.periodEnd)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                        {run.assetCount ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-800">
                        {fmt(run.totalAmount ?? 0)}
                      </td>
                      <td className="px-3 py-2">
                        <RunStatusBadge status={run.status} />
                      </td>
                      <td className="max-w-[220px] px-3 py-2 text-[11px] text-amber-700">
                        {warnings.length > 0 ? warnings.join('; ') : '—'}
                        {run.voidReason && (
                          <span className="block text-slate-400">
                            {t('fa.voidReasonLabel', 'Void reason')}: {run.voidReason}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {(run.status === 'draft' || run.status === 'posted') && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget(run)
                              setVoidReason('')
                            }}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                          >
                            <XCircle size={12} />
                            {t('fa.void', 'Void')}
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
    <PageGuide
      storageKey="fixedAssets-page"
      title={t('fixedAssets.guideTitle', 'Fixed Assets Guide')}
      description="Register, depreciate and track fixed assets and intangibles."
      tips={[
        "Add assets with cost, date and depreciation method.",
        "Run depreciation schedules and reports.",
      ]}
    />
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">
              {t('fa.voidRun', 'Void depreciation run')} — {voidTarget.runNumber}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t(
                'fa.voidRunHint',
                'Voiding reverses the journal entries for this run. Posted runs are reversed; draft runs are simply cancelled.',
              )}
            </p>
            <label className="mt-4 block text-sm text-slate-700">
              {t('fa.voidReason', 'Reason (required)')}
              <textarea
                className="mt-1 min-h-[80px] w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                value={voidReason}
                data-testid="void-reason"
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <LiquidButton variant="outline" size="sm" onClick={() => setVoidTarget(null)}>
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
              <LiquidButton
                variant="danger"
                size="sm"
                onClick={() => void submitVoid()}
                disabled={voidBusy || !voidReason.trim()}
                data-testid="void-confirm"
              >
                {voidBusy ? t('common.processing', 'Processing…') : t('fa.void', 'Void')}
              </LiquidButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  const renderIntangibles = () => (
    <div className="mt-4 space-y-4">
      <div
        className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4"
        data-testid="goodwill-banner"
      >
        <div className="flex items-start gap-3">
          <Wallet size={16} className="mt-0.5 shrink-0 text-indigo-500" />
          <div className="text-xs leading-relaxed text-indigo-900">
            <p className="text-sm font-semibold">
              {t('fa.goodwillBannerTitle', 'Goodwill under {framework}').replace(
                '{framework}',
                goodwillPolicy.frameworkLabel,
              )}
            </p>
            <p className="mt-1">
              {goodwillPolicy.treatment === 'amortise'
                ? t('fa.goodwillBannerAmortise', 'Goodwill is amortised over {years} years.').replace(
                    '{years}',
                    String(goodwillPolicy.lifeYears),
                  )
                : t(
                    'fa.goodwillBannerImpairment',
                    'Goodwill is not amortised; it is tested for impairment annually.',
                  )}
            </p>
            {goodwillPolicy.requiresImpairmentTest && (
              <p className="mt-1">{t('fa.impairmentTestRequired', 'Annual impairment test required')}</p>
            )}
            {goodwillPolicy.frameworkNotes && (
              <p className="mt-1 text-indigo-700/80">{goodwillPolicy.frameworkNotes}</p>
            )}
            <button
              type="button"
              onClick={() => navigate('/settings/fixed-assets')}
              className="mt-2 font-medium text-indigo-700 underline underline-offset-2"
            >
              {t('fa.changePolicy', 'Change accounting policy')}
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">
            {t('fa.intangiblesTitle', 'Intangible assets & goodwill')}
          </h3>
          <p className="text-xs text-slate-500">
            {t(
              'fa.intangiblesSubtitle',
              'Software, licences, patents and goodwill — each keeps its own method, life and tax treatment.',
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LiquidButton
            variant="outline"
            size="sm"
            onClick={() => openNew('intangible')}
            data-testid="new-intangible"
          >
            <Plus size={13} />
            {t('fa.newIntangible', 'New intangible')}
          </LiquidButton>
          <LiquidButton
            variant="outline"
            size="sm"
            onClick={() => openNew('goodwill')}
            data-testid="new-goodwill"
          >
            <Plus size={13} />
            {t('fa.newGoodwill', 'New goodwill')}
          </LiquidButton>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {intangibleRows.length === 0 ? (
          <p className="px-4 py-10 text-center text-xs text-slate-400">
            {t('fa.intangiblesEmpty', 'No intangible assets or goodwill registered yet.')}
          </p>
        ) : (
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">{t('fixedAssets.code', 'Code')}</th>
                <th className="px-3 py-2">{t('fixedAssets.name', 'Name')}</th>
                <th className="px-3 py-2">{t('fa.colAssetType', 'Type')}</th>
                <th className="px-3 py-2">{t('fa.method', 'Method')}</th>
                <th className="px-3 py-2">{t('fa.usefulLife', 'Life (years)')}</th>
                <th className="px-3 py-2 text-right">{t('fixedAssets.purchaseCost', 'Cost')}</th>
                <th className="px-3 py-2 text-right">{t('fixedAssets.accumulated', 'Accum. Depreciation')}</th>
                <th className="px-3 py-2 text-right">{t('fixedAssets.netBookValue', 'Net Book Value')}</th>
                <th className="px-3 py-2 text-right">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {intangibleRows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{r.code || '—'}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                  <td className="px-3 py-2">
                    <TypeBadge type={r.assetType} />
                  </td>
                  <td className="px-3 py-2 text-slate-600">{methodLabel(r.method ?? '')}</td>
                  <td className="px-3 py-2 text-slate-600">{r.usefulLifeYears || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">{fmt(r.purchaseCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                    {fmt(r.accumulatedDepreciation)}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-800">
                    {fmt(r.netBookValue)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                    >
                      <Pencil size={12} />
                      {t('common.edit', 'Edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )

  const renderReports = () => (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">
            {t('fa.reconciliationTitle', 'Financial vs tax reconciliation')}
          </h3>
          <p className="text-xs text-slate-500">
            {policy.taxDepreciation.enabled
              ? t(
                  'fa.reconciliationSubtitle',
                  'Differences arise from the separate tax book (declining balance, Schedule 2 rates).',
                )
              : t(
                  'fa.reconciliationNoTax',
                  'Tax depreciation is disabled in the accounting policy, so the tax book is not maintained.',
                )}
          </p>
        </div>
        <LiquidButton variant="outline" size="sm" onClick={exportReconciliationCsv} disabled={reconciliation.length === 0}>
          <Download size={14} />
          {t('common.csv', 'CSV')}
        </LiquidButton>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('fa.financialNbv', 'Financial NBV')}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
            {fmt(reconciliationTotals.financialNbv)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('fa.taxNbv', 'Tax NBV')}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
            {fmt(reconciliationTotals.taxNbv)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t('fa.netDifference', 'Difference')}</p>
          <p
            className={`mt-1 text-xl font-semibold tabular-nums ${
              Math.abs(reconciliationTotals.difference) > 0.005 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {fmt(reconciliationTotals.difference)}
          </p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[900px] text-sm" data-testid="reconciliation-table">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-3 py-2">{t('fixedAssets.name', 'Asset')}</th>
              <th className="px-3 py-2">{t('fa.colAssetType', 'Type')}</th>
              <th className="px-3 py-2 text-right">{t('fa.financialCost', 'Cost')}</th>
              <th className="px-3 py-2 text-right">{t('fa.financialAccumulated', 'Financial accumulated')}</th>
              <th className="px-3 py-2 text-right">{t('fa.financialNbv', 'Financial NBV')}</th>
              <th className="px-3 py-2 text-right">{t('fa.taxAccumulated', 'Tax accumulated')}</th>
              <th className="px-3 py-2 text-right">{t('fa.taxNbv', 'Tax NBV')}</th>
              <th className="px-3 py-2 text-right">{t('fa.difference', 'Difference')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {reconciliation.map((r) => (
              <tr key={r.row.id} className="hover:bg-slate-50">
                <td className="px-3 py-2">
                  <div className="font-medium text-slate-800">{r.row.name}</div>
                  {r.row.code && <div className="font-mono text-[10px] text-slate-400">{r.row.code}</div>}
                </td>
                <td className="px-3 py-2">
                  <TypeBadge type={r.row.assetType} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-700">{fmt(r.cost)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(r.financialAccumulated)}</td>
                <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-800">{fmt(r.financialNbv)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                  {policy.taxDepreciation.enabled ? fmt(r.taxAccumulated) : '—'}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                  {policy.taxDepreciation.enabled ? fmt(r.taxNbv) : '—'}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${
                    Math.abs(r.difference) > 0.005 ? 'text-amber-700' : 'text-slate-500'
                  }`}
                >
                  {policy.taxDepreciation.enabled ? fmt(r.difference) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
            <tr>
              <td className="px-3 py-2" colSpan={2}>
                {t('fa.totals', 'Totals')}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(reconciliationTotals.cost)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(reconciliationTotals.financialAccumulated)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(reconciliationTotals.financialNbv)}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {policy.taxDepreciation.enabled ? fmt(reconciliationTotals.taxAccumulated) : '—'}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {policy.taxDepreciation.enabled ? fmt(reconciliationTotals.taxNbv) : '—'}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {policy.taxDepreciation.enabled ? fmt(reconciliationTotals.difference) : '—'}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h4 className="mb-1 text-sm font-semibold text-slate-800">
            {t('fixedAssets.assetSummary', 'Fixed Asset Summary')}
          </h4>
          <p className="mb-3 text-xs text-slate-500">
            {t('fixedAssets.assetSummaryDesc', 'Cost, accumulated depreciation, and NBV by category.')}
          </p>
          <LiquidButton variant="outline" size="sm" onClick={() => navigate('/reports/fixed-asset-summary')}>
            {t('common.view', 'View')}
          </LiquidButton>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h4 className="mb-1 text-sm font-semibold text-slate-800">
            {t('fixedAssets.depreciationSchedule', 'Depreciation Schedule')}
          </h4>
          <p className="mb-3 text-xs text-slate-500">
            {t('fixedAssets.depreciationScheduleDesc', 'Monthly posted depreciation per asset.')}
          </p>
          <LiquidButton
            variant="outline"
            size="sm"
            onClick={() => navigate('/reports/depreciation-schedule')}
          >
            {t('common.view', 'View')}
          </LiquidButton>
        </div>
      </div>
    </div>
  )

  const renderDisposal = () => (
    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-5">
      <h3 className="mb-4 text-sm font-semibold text-slate-700">
        {t('fixedAssets.disposalTitle', 'Asset Disposal')}
      </h3>
      <p className="mb-4 text-sm text-slate-500">
        {t(
          'fixedAssets.disposalDesc',
          'Dispose of an asset: sale, retirement, write-off, or donation. The system calculates depreciation up to the disposal date, net book value, and gain or loss.',
        )}
      </p>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {loading && <TableSkeleton rows={5} />}
        {!loading && (
          <table className="w-full min-w-[700px] text-sm">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-semibold text-slate-500">{t('fixedAssets.code', 'Code')}</th>
                <th className="px-3 py-2 text-left text-xs font-semibold text-slate-500">{t('fixedAssets.name', 'Name')}</th>
                <th className="px-3 py-2 text-left text-xs font-semibold text-slate-500">{t('fixedAssets.category', 'Category')}</th>
                <th className="px-3 py-2 text-right text-xs font-semibold text-slate-500">{t('fixedAssets.purchaseCost', 'Cost')}</th>
                <th className="px-3 py-2 text-right text-xs font-semibold text-slate-500">{t('fixedAssets.netBookValue', 'Net Book Value')}</th>
                <th className="px-3 py-2 text-right">{t('common.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows
                .filter((r) => r.status === 'active')
                .map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono text-xs text-slate-500">{r.code || '—'}</td>
                    <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                    <td className="px-3 py-2 text-slate-600">{categoryLabel(r.category)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(r.purchaseCost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(r.netBookValue)}</td>
                    <td className="px-3 py-2 text-right">
                      <LiquidButton
                        onClick={() => openDisposal(r)}
                        variant="outline"
                        size="sm"
                        disabled={disposingId === r.id}
                      >
                        {disposingId === r.id ? '…' : t('fixedAssets.dispose', 'Dispose')}
                      </LiquidButton>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>

      {disposalDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-slate-900">
              {t('fixedAssets.disposeAsset', 'Dispose Asset')} — {disposalDialog.name}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{t('fixedAssets.disposalPreview', 'Disposal preview')}</p>
            <form onSubmit={submitDisposal} className="mt-4 space-y-3">
              <label className="text-sm text-slate-700">
                {t('fixedAssets.disposalDate', 'Disposal date')} <span className="font-bold text-crimson-600 ml-0.5">*</span>
                <input
                  type="date"
                  required
                  value={disposalForm.disposalDate}
                  onChange={(e) => setDisposalForm({ ...disposalForm, disposalDate: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                />
              </label>
              <label className="text-sm text-slate-700">
                {t('fixedAssets.disposalType', 'Disposal type')}
                <select
                  value={disposalForm.disposalType}
                  onChange={(e) =>
                    setDisposalForm({
                      ...disposalForm,
                      disposalType: e.target.value as (typeof DISPOSAL_TYPE_OPTIONS)[number]['value'],
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
                >
                  {DISPOSAL_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-slate-700">
                {t('fixedAssets.proceeds', 'Proceeds')}
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={disposalForm.proceeds}
                  onChange={(e) => setDisposalForm({ ...disposalForm, proceeds: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                />
              </label>
              <div className="text-sm text-slate-700">
                {t('fixedAssets.proceedsAccount', 'Proceeds account (cash/bank)')}
                <div className="mt-1">
                  <AccountSelect
                    accounts={accounts}
                    value={disposalForm.proceedsAccount}
                    onChange={(id) => setDisposalForm({ ...disposalForm, proceedsAccount: id })}
                    types={['asset']}
                    postingOnly
                  />
                </div>
              </div>
              <label className="text-sm text-slate-700">
                {t('fixedAssets.remarks', 'Remarks')}
                <input
                  value={disposalForm.remarks}
                  onChange={(e) => setDisposalForm({ ...disposalForm, remarks: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                />
              </label>
              <div className="mt-4 rounded border border-slate-100 bg-slate-50 p-3">
                <div className="flex justify-between text-sm">
                  <span>{t('fixedAssets.cost', 'Cost')}</span>
                  <span className="text-right font-mono">{fmt(disposalDialog.purchaseCost)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span>{t('fixedAssets.accumulatedDepreciation', 'Accumulated Depreciation')}</span>
                  <span className="text-right font-mono text-amber-700">
                    {fmt(disposalDialog.accumulatedDepreciation)}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span>{t('fixedAssets.netBookValue', 'Net Book Value')}</span>
                  <span className="text-right font-mono font-medium">{fmt(disposalDialog.netBookValue)}</span>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <LiquidButton type="button" variant="outline" size="sm" onClick={closeDisposal}>
                  {t('common.cancel', 'Cancel')}
                </LiquidButton>
                <LiquidButton
                  type="submit"
                  variant="accent"
                  size="sm"
                  disabled={disposingId === disposalDialog.id || !disposalForm.proceedsAccount}
                >
                  {disposingId === disposalDialog.id
                    ? t('common.processing', 'Processing…')
                    : t('fixedAssets.confirmDispose', 'Confirm Disposal')}
                </LiquidButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )

  const canCreateHere = activeTab === 'register' || activeTab === 'intangibles'

  return (
    <div className="w-full">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-900">{t('fixedAssets.title', 'Fixed Assets')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <LiquidButton onClick={() => void load()} variant="outline" size="sm" disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh', 'Refresh')}
          </LiquidButton>
          {can('fixed-assets', 'export') && (
            <LiquidButton
              onClick={activeTab === 'reports' ? exportReconciliationCsv : exportRegisterCsv}
              variant="outline"
              size="sm"
              disabled={activeTab === 'reports' ? reconciliation.length === 0 : visible.length === 0}
            >
              <Download size={14} /> {t('common.csv', 'CSV')}
            </LiquidButton>
          )}
          {can('fixed-assets', 'create') && (
            <LiquidButton
              onClick={() => setAiImportOpen(true)}
              variant="outline"
              size="sm"
              disabled={activeTab !== 'register'}
              title={t('fixedAssets.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
            >
              <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
            </LiquidButton>
          )}
          {can('fixed-assets', 'create') && (
            <LiquidButton
              onClick={() => openNew(activeTab === 'intangibles' ? 'intangible' : 'tangible')}
              variant="accent"
              size="sm"
              disabled={!canCreateHere}
              data-testid="new-asset"
            >
              <Plus size={14} />
              {t('fixedAssets.newAsset', 'New asset')}
            </LiquidButton>
          )}
        </div>
      </div>

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection="fixed-assets"
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            setAiImportOpen(false)
            void load()
          }}
        />
      )}

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <div className="mb-4 flex flex-wrap gap-1">
        {TABS.map((tab) => (
          <TabButton
            key={tab.key}
            tabKey={tab.key}
            label={t(tab.labelKey, tab.label)}
            icon={tab.icon}
            active={activeTab === tab.key}
            onClick={setActiveTab}
          />
        ))}
      </div>

      {activeTab === 'register' && renderRegister()}
      {activeTab === 'depreciation' && renderDepreciationRuns()}
      {activeTab === 'intangibles' && renderIntangibles()}
      {activeTab === 'reports' && renderReports()}
      {activeTab === 'disposal' && renderDisposal()}

      <AssetFormDrawer
        open={drawerOpen}
        editingId={editingId}
        seed={drawerSeed}
        tenantId={tenantId ?? ''}
        categories={categories}
        accounts={accounts}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  )
}
