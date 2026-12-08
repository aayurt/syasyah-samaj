import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import {
  DATA_COLLECTIONS,
  RESET_COLLECTIONS,
  runCleanup,
  runReset,
  runSeedDemo,
} from '../lib/dataOps'
import { isAdminUser, useOfflineSession } from '../lib/auth'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import type { BillingSettings } from '../lib/types'
import { fetchAllDocs, buildExportJson, downloadBlob, parseImportFile, type ImportWarning } from '../lib/importExport'
import { buildEntityExcel, buildTemplate, makeTemplateRefLoader } from '../lib/excel/entityIo'
import { buildMasterWorkbook } from '../lib/excel/masterWorkbook'
import { parseMasterWorkbook, importMasterWorkbook } from '../lib/excel/masterWorkbook.import'
import { ENTITY_REGISTRY } from '../lib/excel/entities'
import ImportPreviewModal from '../components/ImportPreviewModal'
import PageGuide from '../components/PageGuide'

/**
 * Data Management — bulk operations that shape a tenant's books.
 *
 *  · Cleanup: wipe transaction-level data (vouchers, journal entries, opening
 *    balances…) while keeping masters (ilakas, accounts, parties, items…).
 *  · Demo data: bootstrap a starter chart + sample masters + draft vouchers.
 *
 * Both hit the server synchronously (bypassing the offline outbox) and are
 * recorded in the audit log. Demo seeding is gated by billing-settings
 * `demoSeedEnabled` (global switch in Settings → Feature Toggles).
 */

const CLEANUP_LABELS: Record<string, string> = {
  documents: 'Vouchers (transactions)',
  'journal-entries': 'Journal entries',
  'stock-movements': 'Stock movements',
  'bank-statements': 'Bank statements',
  'expense-claims': 'Expense claims',
  'recurring-schedules': 'Recurring billing',
  'opening-balances': 'Opening balances',
  'fixed-assets': 'Fixed assets',
}

const KEPT: { key: string; label: string }[] = [
  { key: 'dataManagement.keepIlakas', label: 'Ilakas / Tenants' },
  { key: 'dataManagement.keepAccounts', label: 'Accounts & groups' },
  { key: 'dataManagement.keepParties', label: 'Parties' },
  { key: 'dataManagement.keepItems', label: 'Items' },
  { key: 'dataManagement.keepMembers', label: 'Members & membership types' },
  { key: 'dataManagement.keepTaxTypes', label: 'Tax types' },
  { key: 'dataManagement.keepFiscalYears', label: 'Fiscal years' },
  { key: 'dataManagement.keepUsers', label: 'Users & roles' },
  { key: 'dataManagement.keepSettings', label: 'Settings & audit log' },
]

const RESET_LABELS: Record<string, string> = {
  'journal-entries': 'Journal entries',
  documents: 'Vouchers (transactions)',
  'stock-movements': 'Stock movements',
  'bank-statements': 'Bank statements',
  'expense-claims': 'Expense claims',
  'recurring-schedules': 'Recurring billing',
  'opening-balances': 'Opening balances',
  'fixed-assets': 'Fixed assets',
  'gl-accounts': 'Chart of accounts',
  'account-groups': 'Account groups',
  parties: 'Customers & suppliers',
  items: 'Products & services',
  'fiscal-years': 'Fiscal years',
}

const RESET_KEPT: { key: string; label: string }[] = [
  { key: 'dataManagement.keepUsers', label: 'Users & roles' },
  { key: 'dataManagement.keepSettings', label: 'Settings & audit log' },
  { key: 'dataManagement.keepIlakas', label: 'Ilakas / Tenants' },
  { key: 'dataManagement.keepMembers', label: 'Members & membership types' },
  { key: 'dataManagement.keepTaxTypes', label: 'Tax types' },
]

const TYPED_CONFIRMATION = 'DELETE ALL TRANSACTIONS'
const TYPED_RESET_CONFIRMATION = 'RESET ALL DATA'

export default function DataManagement() {
  const navigate = useNavigate()
  const t = useT()
  const { tenantId, isCentral } = useTenant()
  const tenantQuery = useTenantQuery()

  const [settings, setSettings] = useState<BillingSettings | null>(null)
  const [settingsLoaded, setSettingsLoaded] = useState(false)

  const [confirmText, setConfirmText] = useState('')
  const [cleaning, setCleaning] = useState(false)
  const [cleanupResult, setCleanupResult] = useState<{ counts: Record<string, number>; failures: Record<string, number>; epoch?: number } | null>(null)

  const [seeding, setSeeding] = useState(false)
  const [seedResult, setSeedResult] = useState<{ chart?: { groups: number; accounts: number }; partyCount?: number; draftCount?: number } | null>(null)
  const [resetConfirmText, setResetConfirmText] = useState('')
  const [resetting, setResetting] = useState(false)
  const [resetResult, setResetResult] = useState<{
    counts: Record<string, number>
    failures: Record<string, number>
    sequencesReset?: number
    epoch?: number
  } | null>(null)
  const [importData, setImportData] = useState<{
    collection: string
    docs: Record<string, unknown>[]
    warnings?: ImportWarning[]
  } | null>(null)
  const { session } = useOfflineSession()

  useEffect(() => {
    api<BillingSettings>('/globals/billing-settings', { query: { depth: 0 } })
      .then((s) => { setSettings(s); setSettingsLoaded(true) })
      .catch(() => { setSettingsLoaded(true) })
  }, [])

  const demoEnabled = settingsLoaded && settings?.demoSeedEnabled !== false
  const confirmOk = confirmText.trim() === TYPED_CONFIRMATION
  const resetOk = resetConfirmText.trim() === TYPED_RESET_CONFIRMATION
  const isAdmin = isAdminUser(session?.user?.role)

  const doCleanup = async () => {
    if (!tenantId) {
      pushToast('error', 'Select an ilaka first', 'Pick the tenant from the header switcher.')
      return
    }
    if (!confirmOk) return
    setCleaning(true)
    setCleanupResult(null)
    try {
      const res = await runCleanup(tenantId)
      if (res.error) {
        pushToast('error', 'Cleanup failed', res.error)
      } else {
        setCleanupResult({ counts: res.counts || {}, failures: res.failures || {}, epoch: res.epoch })
        pushToast('success', 'Data cleaned', `${Object.values(res.counts || {}).reduce((a, b) => a + b, 0)} rows removed`)
        setConfirmText('')
      }
    } catch (e) {
      pushToast('error', 'Cleanup failed', e instanceof Error ? e.message : 'Unknown error')
    } finally {
      setCleaning(false)
    }
  }

  const doReset = async () => {
    if (!tenantId) {
      pushToast('error', 'Select a tenant first', 'Choose the ilaka from the header switcher before resetting.')
      return
    }
    if (!resetOk) {
      pushToast('error', 'Confirmation text required', `Type “${TYPED_RESET_CONFIRMATION}” exactly.`)
      return
    }
    if (!isAdmin) {
      pushToast('error', 'Admin only', 'Reset Application Data is restricted to administrators.')
      return
    }
    setResetting(true)
    setResetResult(null)
    try {
      const res = await runReset(tenantId)
      if (res?.error) {
        pushToast('error', 'Reset failed', res.error)
      } else {
        const total = Object.values(res.counts || {}).reduce((a, b) => a + b, 0)
        setResetResult({ counts: res.counts || {}, failures: res.failures || {}, sequencesReset: res.sequencesReset, epoch: res.epoch })
        pushToast('success', 'Reset complete', `${total} record(s) deleted · voucher counters reset`)
        setResetConfirmText('')
      }
    } catch (e) {
      pushToast('error', 'Reset failed', e instanceof Error ? e.message : 'Unknown error')
    } finally {
      setResetting(false)
    }
  }

  const doSeed = async () => {
    if (!tenantId) {
      pushToast('error', 'Select an ilaka first', 'Pick the tenant from the header switcher.')
      return
    }
    setSeeding(true)
    setSeedResult(null)
    try {
      const res = await runSeedDemo(tenantId, false)
      if (res.error) {
        pushToast('error', 'Demo data failed', res.error)
      } else {
        setSeedResult({ chart: res.chart, partyCount: res.partyCount, draftCount: res.draftCount })
        pushToast('success', 'Demo data added', `${res.partyCount ?? 0} parties, ${res.draftCount ?? 0} draft vouchers`)
      }
    } catch (e) {
      pushToast('error', 'Demo data failed', e instanceof Error ? e.message : 'Unknown error')
    } finally {
      setSeeding(false)
    }
  }

  const totalRemoved = cleanupResult
    ? Object.values(cleanupResult.counts).reduce((a, b) => a + b, 0)
    : 0

  return (
    <div className="w-full py-4">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-800">
          <Database size={20} className="text-slate-400" />
          {t('dataManagement.title', 'Data Management')}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {t('dataManagement.subtitle', "Destroy or bootstrap a tenant's transactional data. Masters (ilakas, accounts, parties, items, tax types, years) are never touched.")}
        </p>
      </div>

      <PageGuide
        storageKey="data-management-page"
        title={t('dataManagement.lifecycleGuideTitle', 'Data Lifecycle & Safety Guide')}
        description="Data Management provides tools to safely cleanup transaction rows or reset an Illaka back to initial state. The system is designed with strict data isolation and user safety."
        tips={[
          "User accounts, credentials, and passwords are NEVER touched by cleanup or reset operations.",
          "Operations are strictly isolated to the selected Illaka — central data and other branches are unaffected.",
          "Cleanup Transactions removes operational vouchers and resets numbering while preserving your Chart of Accounts.",
          "Full Reset wipes branch masters if you need to re-import accounts or start an Illaka completely fresh."
        ]}
      />

      {/* ── Cleanup ─────────────────────────────────────────────── */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-red-50 p-3 text-red-600">
            <Trash2 size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">{t('dataManagement.cleanup', 'Cleanup data')}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {t('dataManagement.cleanupDesc', 'Delete every voucher and ledger row for the selected tenant. Posted and voided documents are final (posting rules) and stay as history — void them in the Posting queue first if you need them gone.')}
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t('dataManagement.removes', 'Removes')}</p>
            <ul className="mt-2 space-y-1">
              {DATA_COLLECTIONS.map((c) => (
                <li key={c} className="flex items-center gap-2 text-sm text-slate-600">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                  {t(`dataManagement.cleanup.${c}`, CLEANUP_LABELS[c] || c)}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-500">{t('dataManagement.keeps', 'Keeps')}</p>
            <ul className="mt-2 space-y-1">
              {KEPT.map((k) => (
                <li key={k.key} className="flex items-center gap-2 text-sm text-emerald-700">
                  <CheckCircle2 size={13} className="shrink-0 text-emerald-500" />
                  {t(k.key, k.label)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {!tenantId && (
          <div className="mt-4 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle size={15} />
            {isCentral
              ? 'Select the tenant to clean up from the header switcher.'
              : 'Your tenant is auto-selected. Use the header switcher if you can reach another.'}
          </div>
        )}

        <div className="mt-5 rounded-lg border border-red-100 bg-red-50/50 p-5">
          <label className="flex items-center gap-2 text-sm font-medium text-red-700">
            <AlertTriangle size={15} />
            Type <span className="font-mono font-semibold">{TYPED_CONFIRMATION}</span> to confirm
          </label>
          <div className="mt-2 flex items-center gap-2">
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={TYPED_CONFIRMATION}
              className="h-10 flex-1 rounded border border-slate-300 px-3 font-mono text-sm outline-none focus:border-red-400"
            />
            <button
              onClick={() => void doCleanup()}
              disabled={!tenantId || !confirmOk || cleaning}
              className="inline-flex items-center gap-2 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              {cleaning ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
              {cleaning ? t('msg.saving', 'Cleaning…') : t('dataManagement.title', 'Cleanup data')}
            </button>
          </div>
        </div>

        {cleanupResult && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm">
            <p className="font-medium text-slate-700">
              Removed {totalRemoved} row(s) · voucher counters reset to 0
            </p>
            <div className="mt-2 grid gap-x-8 gap-y-1 sm:grid-cols-2">
              {DATA_COLLECTIONS.map((c) => {
                const n = cleanupResult.counts[c] ?? 0
                const f = cleanupResult.failures[c] ?? 0
                if (n === 0 && f === 0) return null
                return (
                  <div key={c} className="flex justify-between text-xs text-slate-500">
                    <span>{t(`dataManagement.cleanup.${c}`, CLEANUP_LABELS[c] || c)}</span>
                    <span>{n} deleted{f > 0 ? `, ${f} kept` : ''}</span>
                  </div>
                )
              })}
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Voucher numbering picks up again after the highest remaining number.
            </p>
          </div>
        )}
      </section>

      {/* ── Reset ─────────────────────────────────────────────── */}
      {isAdmin && (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-amber-50 p-3 text-amber-600">
              <AlertTriangle size={20} />
            </div>
            <div className="flex-1">
              <h2 className="text-base font-semibold text-slate-800">
                {t('dataManagement.reset', 'Reset Application Data')}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {t(
                  'dataManagement.resetDesc',
                  'Delete every business record for this tenant: vouchers, journal entries, chart of accounts, parties, items, fiscal years and more. User accounts, settings, ilakas, tax types and the audit log are kept.',
                )}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-red-200 bg-red-50 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                {t('dataManagement.resetRemoves', 'Removes')}
              </p>
              <ul className="mt-2 space-y-1">
                {RESET_COLLECTIONS.map((c) => (
                  <li key={c} className="flex items-center gap-2 text-sm text-slate-600">
                    <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                    {t(`dataManagement.reset.${c}`, RESET_LABELS[c] || c)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-500">
                {t('dataManagement.resetKeeps', 'Keeps')}
              </p>
              <ul className="mt-2 space-y-1">
                {RESET_KEPT.map((k) => (
                  <li key={k.key} className="flex items-center gap-2 text-sm text-emerald-700">
                    <CheckCircle2 size={13} className="shrink-0 text-emerald-500" />
                    {t(k.key, k.label)}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {!tenantId && (
            <div className="mt-4 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <AlertTriangle size={15} />
              {isCentral
                ? 'Select the tenant to reset from the header switcher.'
                : 'Your tenant is auto-selected.'}
            </div>
          )}

          {import.meta.env.PROD && (
            <div className="mt-4 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <AlertTriangle size={15} />
              {t('dataManagement.resetProdWarning', 'Production reset is blocked unless DATA_RESET_ENABLED is set on this instance.')}
            </div>
          )}

          <div className="mt-5 rounded-lg border border-red-100 bg-red-50/50 p-5">
            <label className="flex items-center gap-2 text-sm font-medium text-red-700">
              <AlertTriangle size={15} />
              Type <span className="font-mono font-semibold">{TYPED_RESET_CONFIRMATION}</span> to confirm
            </label>
            <div className="mt-2 flex items-center gap-2">
              <input
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder={TYPED_RESET_CONFIRMATION}
                className="h-10 flex-1 rounded border border-slate-300 px-3 font-mono text-sm outline-none focus:border-red-400"
              />
              <button
                onClick={() => void doReset()}
                disabled={!tenantId || !resetOk || resetting || !isAdmin}
                className="inline-flex items-center gap-2 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {resetting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                {resetting
                  ? t('msg.saving', 'Resetting…')
                  : t('dataManagement.reset', 'Reset Application Data')}
              </button>
              {!isAdmin && (
                <span className="text-xs text-slate-400">{t('dataManagement.adminOnly', 'Admin only')}</span>
              )}
            </div>
          </div>

          {resetResult && (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm">
              <p className="font-medium text-slate-700">
                Reset complete ·
                {Object.values(resetResult.counts).reduce((a, b) => a + b, 0)} record(s) deleted ·
                voucher counters reset
              </p>
              <div className="mt-2 grid gap-x-8 gap-y-1 sm:grid-cols-2">
                {RESET_COLLECTIONS.map((c) => {
                  const n = resetResult.counts[c] ?? 0
                  const f = resetResult.failures[c] ?? 0
                  if (n === 0 && f === 0) return null
                  return (
                    <div key={c} className="flex justify-between text-xs text-slate-500">
                      <span>{t(`dataManagement.reset.${c}`, RESET_LABELS[c] || c)}</span>
                      <span>
                        {n} deleted{f > 0 ? `, ${f} failed` : ''}
                      </span>
                    </div>
                  )
                })}
              </div>
              <p className="mt-2 text-xs text-slate-400">
                The setup wizard restarts on the next load: chart of accounts and fiscal year are cleared. Users, settings, ilakas, tax types, members and the audit log were not touched.
              </p>
            </div>
          )}
        </section>
      )}
      {/* ── Demo seed ───────────────────────────────────────────── */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-crimson-50 p-3 text-crimson-600">
            <Sparkles size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">{t('dataManagement.seedDemo', 'Demo data')}</h2>
            <p className="mt-1 text-sm text-slate-500">
              Bootstrap a starter chart of accounts, default mappings, a 13% VAT, sample parties
              and items, and 5 draft vouchers that land in the Posting queue — great for trying
              the app before your real data. Masters are created only when missing.
            </p>
          </div>
        </div>

        {!demoEnabled ? (
          <div className="mt-4 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle size={15} />
            Demo data is disabled in Settings → Feature Toggles → "Demo seed". Enable it to run the
            seeder.
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={() => void doSeed()}
              disabled={!tenantId || seeding}
              className="inline-flex items-center gap-2 rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
            >
              {seeding ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              {seeding ? t('msg.saving', 'Seeding…') : t('dataManagement.seedDemo', 'Add demo data')}
            </button>
            {!tenantId && (
              <span className="text-xs text-slate-400">
                Select a tenant from the header switcher first.
              </span>
            )}
          </div>
        )}

        {seedResult && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
            <p>
              Chart: {seedResult.chart?.groups ?? 0} groups, {seedResult.chart?.accounts ?? 0} accounts ·
              {seedResult.partyCount ?? 0} parties · {seedResult.draftCount ?? 0} draft vouchers.
            </p>
            <button
              onClick={() => navigate('/posting')}
              className="mt-2 font-medium text-crimson-600 hover:underline"
            >
              Review drafts in the Posting queue →
            </button>
          </div>
        )}
      </section>

      {/* ── Import / Export ─────────────────────────────────────── */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-blue-50 p-3 text-blue-600">
            <Database size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">{t('dataManagement.importExport', 'Import / Export')}</h2>
            <p className="mt-1 text-sm text-slate-500">
              Export your data as JSON for backup, or import data from another system.
              Imported records are compared against existing data — you choose what to keep.
            </p>
          </div>
        </div>

        {/* Company books — the parent/child workbook lives on its own page */}
        <button
          type="button"
          onClick={() => navigate('/data-management/company-books')}
          className="mt-4 flex w-full items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-left hover:bg-emerald-100"
        >
          <div className="rounded-lg bg-white p-2 text-emerald-600">
            <FileSpreadsheet size={18} />
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-emerald-900">
              {t('dataManagement.companyBooks', 'Company Books')}
            </p>
            <p className="mt-0.5 text-xs text-emerald-700">
              {t(
                'dataManagement.companyBooksDesc',
                t('dataManagement.exportDesc', 'Export a parent company and its children into one linked Excel workbook, or import it back company by company.'),
              )}
            </p>
          </div>
          <span className="text-sm font-medium text-emerald-700">→</span>
        </button>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {/* Export */}
                  <div className="rounded-lg border border-slate-200 p-5">
                    <h3 className="text-sm font-semibold text-slate-700">{t('dataManagement.exportData', 'Export Data')}</h3>
                    <p className="mt-1 text-xs text-slate-500">{t('dataManagement.exportDesc', 'Download all records for a collection as JSON or Excel.')}</p>
                    <div className="mt-3 rounded-lg border border-crimson-200 bg-crimson-50 p-3">
                      <button
                        onClick={async () => {
                          try {
                            pushToast('info', 'Building master workbook…', 'Fetching every entity')
                            const docsBySlug: Record<string, Record<string, unknown>[]> = {}
                            for (const { slug } of ENTITY_REGISTRY) {
                              docsBySlug[slug] = await fetchAllDocs<Record<string, unknown>>(slug, tenantQuery, 500, 1)
                            }
                            const blob = await buildMasterWorkbook(docsBySlug, { tenantName: tenantId || undefined })
                            downloadBlob(
                              `master-export_${tenantId || 'tenant'}_${new Date().toISOString().slice(0, 10)}.xlsx`,
                              blob,
                            )
                            pushToast('success', 'Master workbook ready', 'All sheets, linked formulas, re-importable')
                          } catch (err) {
                            pushToast('error', 'Export failed', err instanceof Error ? err.message : String(err))
                          }
                        }}
                        className="w-full rounded bg-crimson-600 px-3 py-2 text-xs font-medium text-white hover:bg-crimson-700"
                      >
                        🗂️ Export ALL data — master workbook (.xlsx)
                      </button>
                      <p className="mt-1.5 text-[11px] text-crimson-700">
                        One file · every sheet in dependency order · linked formulas · re-importable
                      </p>
                    </div>
                    <div className="mt-3 space-y-2">
                      {ENTITY_REGISTRY.map(({ slug, label }) => (
                        <div key={slug} className="flex flex-wrap gap-2 items-center">
                          <span className="text-xs font-medium text-slate-600 w-40" title={slug}>{label}</span>
                          <button
                            onClick={async () => {
                              try {
                                pushToast('info', 'Exporting…', `Fetching ${slug} (JSON)`)
                                const docs = await fetchAllDocs(slug, tenantQuery)
                                const blob = buildExportJson(slug, docs)
                                downloadBlob(`${slug}-export.json`, blob)
                                pushToast('success', 'Exported', `${docs.length} ${slug} records (JSON)`)
                              } catch (err) {
                                pushToast('error', 'Export failed', err instanceof Error ? err.message : String(err))
                              }
                            }}
                            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            📄 JSON
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                pushToast('info', 'Exporting…', `Fetching ${slug} (Excel)`)
                                const docs = await fetchAllDocs<Record<string, unknown>>(slug, tenantQuery, 500, 1)
                                const blob = await buildEntityExcel(slug, docs)
                                downloadBlob(`${slug}-export.xlsx`, blob)
                                pushToast('success', 'Exported', `${docs.length} ${slug} records (Excel)`)
                              } catch (err) {
                                pushToast('error', 'Export failed', err instanceof Error ? err.message : String(err))
                              }
                            }}
                            className="rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            📊 Excel (.xlsx)
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                const blob = await buildTemplate(slug, makeTemplateRefLoader(tenantQuery))
                                downloadBlob(`${slug}-template.xlsx`, blob)
                                pushToast('success', 'Template ready', `${slug} — blank template with example row`)
                              } catch (err) {
                                pushToast('error', 'Template failed', err instanceof Error ? err.message : String(err))
                              }
                            }}
                            className="rounded border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100"
                          >
                            📝 Template
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Import */}
                  <div className="rounded-lg border border-slate-200 p-5">
                    <h3 className="text-sm font-semibold text-slate-700">{t('dataManagement.importData', 'Import Data')}</h3>
                    <p className="mt-1 text-xs text-slate-500">{t('dataManagement.importDesc', 'Upload a JSON, CSV, or Excel export file. Duplicates are detected automatically.')}</p>
                    <div className="mt-3">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        <Database size={12} /> Choose file (JSON, CSV, Excel)
                        <input
                          type="file"
                          accept=".json,.csv,.xlsx,.xls"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0]
                            if (!file) return
                            try {
                              const parsed = await parseImportFile<Record<string, unknown>>(file)
                              setImportData({
                                collection: parsed.collection,
                                docs: parsed.docs,
                                warnings: parsed.warnings,
                              })
                              if (parsed.warnings?.length) {
                                pushToast(
                                  'warning',
                                  'Check reference columns',
                                  parsed.warnings[0].message,
                                )
                              }
                            } catch (err) {
                              pushToast('error', 'Parse failed', err instanceof Error ? err.message : String(err))
                            }
                            e.target.value = ''
                          }}
                      />
                      </label>
                    </div>
                    <div className="mt-3 rounded-lg border border-crimson-200 bg-crimson-50 p-3">
                      <label className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded bg-crimson-600 px-3 py-2 text-xs font-medium text-white hover:bg-crimson-700">
                        <Database size={12} /> Import ALL data (master workbook)
                        <input
                          type="file"
                          accept=".xlsx"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (!file) return
                            try {
                              pushToast('info', 'Reading master workbook…', file.name)
                              const parsed = await parseMasterWorkbook(file)
                              if (parsed.missingSheets.length > 0) {
                                pushToast(
                                  'warning',
                                  `Missing sheets: ${parsed.missingSheets.join(', ')}`,
                                  t('dataManagement.entitiesSkipped', 'Those entities were skipped.'),
                                )
                              }
                              if (parsed.orphans.length > 0) {
                                const first = parsed.orphans[0]
                                pushToast(
                                  'warning',
                                  `${parsed.orphans.length} linked rows may fail`,
                                  `e.g. ${first.sheet} row ${first.row}: ${first.field} “${first.value}” is not in ${first.refSheet}`,
                                )
                              }
                              pushToast(
                                'info',
                                'Importing in dependency order…',
                                `${parsed.manifest.entities.length} sheets`,
                              )
                              const summary = await importMasterWorkbook(parsed)
                              if (summary.totals.errors.length === 0) {
                                pushToast(
                                  'success',
                                  t('dataManagement.masterImportComplete', 'Master import complete'),
                                  `${summary.totals.created} created · ${summary.totals.skipped} duplicates skipped`,
                                )
                              } else {
                                pushToast(
                                  'error',
                                  t('dataManagement.masterImportErrors', 'Master import finished with errors'),
                                  `${summary.totals.errors.length} errors — e.g. ${summary.totals.errors[0]}`,
                                )
                              }
                            } catch (err) {
                              pushToast('error', 'Master import failed', err instanceof Error ? err.message : String(err))
                            }
                          }}
                        />
                      </label>
                      <p className="mt-1.5 text-[11px] text-crimson-700">
                        One .xlsx with every sheet · imports masters before transactions · duplicates skipped
                      </p>
                    </div>
                  </div>
                </div>
      </section>

      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          onClose={() => setImportData(null)}
          onImported={() => setImportData(null)}
        />
      )}
    </div>
  )
}