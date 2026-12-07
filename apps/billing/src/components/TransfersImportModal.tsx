import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  FileSpreadsheet,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  buildTransferImportPrompt,
  findTransferDuplicates,
  normalizeTransferAmount,
  parseTransferImportText,
  parseTransferRecords,
  postTransfers,
  resolveTransferRows,
  validateTransferDraft,
  type AccountRef,
  type CalendarType,
  type ExistingTransfer,
  type TransferDraft,
  type TransferDuplicate,
  type TransferIssue,
  type TransferPostResult,
} from '../lib/transfersImport'
import { parseImportFile } from '../lib/importExport'
import { api, fmt } from '../lib/api'
import { todayAD } from '../lib/nepaliDate'
import { useCalendar } from '../lib/calendar'
import { clampDateToFiscalYear, useFiscalYear } from '../lib/fiscalYear'
import { useTenant } from '../lib/tenant'
import { useT } from '../lib/i18n'
import NepaliDateInput from './NepaliDateInput'

/**
 * Fields that `validateTransferDraft` re-derives from the row on every render.
 * Parse-time issues on these fields are only a snapshot of the pasted text, so
 * they must disappear as soon as the row is edited — otherwise a user who picks
 * the missing account would still see "Select a from account" forever.
 */
const LIVE_VALIDATED_FIELDS = new Set<TransferIssue['field']>([
  'date',
  'amount',
  'fromTenant',
  'toTenant',
  'fromAccount',
  'toAccount',
])

/**
 * Import wizard for cross-illaka transfers — opened by the page's "Import"
 * (spreadsheet/CSV/JSON) and "AI Import" (prompt → paste) buttons.
 *
 * Transfers are not collection rows: each one is two balanced journal legs
 * posted through `POST /journal-entries/transfers`. So this wizard parses and
 * validates locally, lets the user fix/deselect rows, then posts the approved
 * rows sequentially through that atomic endpoint (never through the outbox).
 */

type Step = 'input' | 'review' | 'executing' | 'done'

export type TransfersImportModalProps = {
  source: 'file' | 'ai'
  /** Existing transfers (originals only) for duplicate detection. */
  existing: ExistingTransfer[]
  onClose: () => void
  onImported: () => void
}

const CLEARING_CODE = '1999'

function accountsOfAll(list: AccountRef[]): AccountRef[] {
  return list
    .filter((a) => a.active !== false && String(a.code || '') !== CLEARING_CODE)
    .slice()
    .sort((a, b) =>
      String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true }),
    )
}

export default function TransfersImportModal({
  source,
  existing,
  onClose,
  onImported,
}: TransfersImportModalProps) {
  const t = useT()
  const { tenants } = useTenant()

  /** t() with `{var}` interpolation. */
  const tx = useCallback(
    (key: string, fallback: string, vars?: Record<string, string | number>) => {
      let text = t(key, fallback)
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    },
    [t],
  )

  const { calendarType } = useCalendar()
  const { selectedYear } = useFiscalYear()

  const illakas = useMemo(
    () => tenants.filter((tn) => tn.type !== 'central' || tenants.length <= 1),
    [tenants],
  )

  const [step, setStep] = useState<Step>('input')
  const [raw, setRaw] = useState('')
  const [rows, setRows] = useState<TransferDraft[]>([])
  const [parseIssues, setParseIssues] = useState<TransferIssue[]>([])
  const [formatError, setFormatError] = useState('')
  const [copied, setCopied] = useState(false)
  const [include, setInclude] = useState<Record<string, boolean>>({})
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState<TransferPostResult | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  // ── Accounts for every illaka (needed for the per-row account pickers) ──
  const [accountsByTenant, setAccountsByTenant] = useState<Record<string, AccountRef[]>>({})
  const [accountsLoading, setAccountsLoading] = useState(true)
  const [accountsFailed, setAccountsFailed] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let alive = true
    setAccountsLoading(true)
    const load = async () => {
      const next: Record<string, AccountRef[]> = {}
      const failed: Record<string, boolean> = {}
      await Promise.all(
        illakas.map(async (tn) => {
          try {
            const res = await api<{ docs: AccountRef[] }>('/gl-accounts', {
              query: { tenant: tn.id, limit: 500, depth: 0, sort: 'code' },
            })
            next[String(tn.id)] = res.docs || []
          } catch {
            next[String(tn.id)] = []
            failed[String(tn.id)] = true
          }
        }),
      )
      if (!alive) return
      setAccountsByTenant(next)
      setAccountsFailed(failed)
      setAccountsLoading(false)
    }
    void load()
    return () => { alive = false }
  }, [illakas])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step !== 'executing') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, step])

  const prompt = useMemo(
    () =>
      buildTransferImportPrompt({
        tenants: illakas,
        calendarType: calendarType as CalendarType,
        exampleDate: clampDateToFiscalYear(todayAD(), selectedYear),
        exampleFrom: illakas[0]?.code || illakas[0]?.name,
        exampleTo: illakas[1]?.code || illakas[1]?.name,
      }),
    [illakas, calendarType, selectedYear],
  )

  const resolveCtx = useMemo(
    () => ({ tenants: illakas, accountsByTenant }),
    [illakas, accountsByTenant],
  )

  const duplicates = useMemo(() => {
    const map = new Map<string, TransferDuplicate>()
    for (const dup of findTransferDuplicates(rows, existing)) map.set(dup.key, dup)
    return map
  }, [rows, existing])

  const rowIssues = useMemo(() => {
    const map = new Map<string, TransferIssue[]>()
    for (const row of rows) {
      const live = validateTransferDraft(row, resolveCtx)
      const parsed = parseIssues.filter(
        (issue) =>
          issue.row === row.sourceRow &&
          issue.severity === 'error' &&
          !LIVE_VALIDATED_FIELDS.has(issue.field) &&
          !live.some((l) => l.field === issue.field),
      )
      map.set(row.key, [...parsed, ...live])
    }
    return map
  }, [rows, parseIssues, resolveCtx])

  const errorsFor = useCallback((key: string) => rowIssues.get(key) ?? [], [rowIssues])

  const isPostable = useCallback(
    (row: TransferDraft) => errorsFor(row.key).length === 0 && !duplicates.has(row.key),
    [duplicates, errorsFor],
  )

  const includeDefaults = useCallback(
    (list: TransferDraft[]) => {
      const next: Record<string, boolean> = {}
      for (const row of list) {
        const errs = validateTransferDraft(row, resolveCtx).length > 0 ||
          parseIssues.some(
            (i) =>
              i.row === row.sourceRow &&
              i.severity === 'error' &&
              !LIVE_VALIDATED_FIELDS.has(i.field),
          )
        const dup = findTransferDuplicates([row], existing).length > 0
        next[row.key] = !errs && !dup
      }
      return next
    },
    [resolveCtx, parseIssues, existing],
  )

  const enterReview = (parsed: { rows: TransferDraft[]; issues: TransferIssue[] }) => {
    const resolved = resolveTransferRows(parsed.rows, resolveCtx)
    const allIssues = [...parsed.issues, ...resolved.issues.filter(
      (issue) => !parsed.issues.some(
        (p) => p.row === issue.row && p.field === issue.field && p.severity === 'error',
      ),
    )]
    setRows(resolved.rows)
    setParseIssues(allIssues)
    setInclude(includeDefaults(resolved.rows))
    setResult(null)
    setStep('review')
  }

  const handlePaste = () => {
    setFormatError('')
    const parsed = parseTransferImportText(raw, { calendarType: calendarType as CalendarType })
    if (parsed.rows.length === 0) {
      setFormatError(
        parsed.issues.find((i) => i.severity === 'error')?.message ||
          t('transfers.importNoRows', 'No rows found in that data.'),
      )
      return
    }
    enterReview(parsed)
  }

  const handleFile = async (file: File) => {
    setFormatError('')
    try {
      const isExcel = /\.(xlsx|xls)$/i.test(file.name)
      if (isExcel) {
        const parsedFile = await parseImportFile<Record<string, unknown>>(file, 'transfers')
        enterReview(parseTransferRecords(parsedFile.docs || [], { calendarType: calendarType as CalendarType }))
      } else {
        const text = await file.text()
        handleText(text)
      }
    } catch (err) {
      setFormatError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleText = (text: string) => {
    const parsed = parseTransferImportText(text, { calendarType: calendarType as CalendarType })
    if (parsed.rows.length === 0) {
      setFormatError(
        parsed.issues.find((i) => i.severity === 'error')?.message ||
          t('transfers.importNoRows', 'No rows found in that data.'),
      )
      return
    }
    enterReview(parsed)
  }

  const updateRow = (key: string, patch: Partial<TransferDraft>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
    setInclude((inc) => {
      const edited = rows.find((row) => row.key === key)
      if (!edited) return inc
      const next = { ...edited, ...patch }
      const errs = validateTransferDraft(next, resolveCtx).length > 0
      const dup = findTransferDuplicates([next], existing).length > 0
      return { ...inc, [key]: !errs && !dup }
    })
  }

  const removeRow = (key: string) => {
    setRows((prev) => prev.filter((row) => row.key !== key))
    setInclude((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const selected = rows.filter((row) => include[row.key] && isPostable(row))
  const selectedTotal = selected.reduce(
    (sum, row) => sum + (normalizeTransferAmount(row.amount) ?? 0),
    0,
  )
  const duplicateCount = rows.filter((row) => duplicates.has(row.key)).length
  const errorCount = rows.filter((row) => errorsFor(row.key).length > 0).length
  const bannerIssues = parseIssues.filter((issue) => issue.row === 0)

  const runImport = async () => {
    if (saving || selected.length === 0) return
    setSaving(true)
    setStep('executing')
    setProgress({ done: 0, total: selected.length })
    const res = await postTransfers(selected, (done, total) => setProgress({ done, total }))
    setResult(res)
    setSaving(false)
    setStep('done')
  }

  const finish = () => {
    if ((result?.posted ?? 0) > 0) onImported()
    onClose()
  }

  const accountOptions = (tenantId: string) => accountsOfAll(accountsByTenant[tenantId] ?? [])

  const inputClass =
    'w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-800 outline-none focus:border-crimson-500'

  return (
    <div
      className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-y-contain bg-black/40 p-4 pt-[6vh]"
      onClick={() => step !== 'executing' && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('transfers.importTitle', 'Import transfers')}
        className="anim-modal-in flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              {source === 'ai' ? (
                <Sparkles size={15} className="text-crimson-600" />
              ) : (
                <FileSpreadsheet size={15} className="text-crimson-600" />
              )}
              {source === 'ai'
                ? t('transfers.aiImportTitle', 'AI Import — transfers')
                : t('transfers.importTitle', 'Import transfers')}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {source === 'ai'
                ? t('transfers.aiImportHint', 'Copy the prompt into your assistant, then paste its JSON answer back here.')
                : t('transfers.importHint', 'Upload a CSV, Excel or JSON file with date, illakas and amount columns.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => step !== 'executing' && onClose()}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label={t('common.close', 'Close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {/* ── Step 1: input ─────────────────────────────────────────── */}
          {step === 'input' && source === 'file' && (
            <div className="space-y-4">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.xlsx,.xls,.json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void handleFile(file)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center hover:border-crimson-400 hover:bg-slate-100"
              >
                <Upload size={22} className="text-slate-400" />
                <span className="text-sm font-medium text-slate-700">
                  {t('transfers.importChooseFile', 'Choose a file')}
                </span>
                <span className="text-xs text-slate-500">
                  {t('transfers.importFileHint', 'CSV, Excel (.xlsx) or JSON. Columns: date, from illaka, to illaka, amount — from account, to account and narration are optional.')}
                </span>
              </button>
              {accountsLoading && (
                <p className="flex items-center gap-1.5 text-xs text-slate-500">
                  <Loader2 size={13} className="animate-spin" />
                  {t('transfers.importLoadingAccounts', 'Loading charts of accounts…')}
                </p>
              )}
              {formatError && (
                <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formatError}
                </p>
              )}
              <p className="text-xs text-slate-500">
                {tx('transfers.importDateHint', 'Dates are read as {calendar} dates — matching the current calendar setting.', {
                  calendar: calendarType,
                })}
              </p>
              <button
                type="button"
                onClick={() => setStep('input')}
                className="hidden"
              />
            </div>
          )}

          {step === 'input' && source === 'ai' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('transfers.promptLabel', '1. Copy this prompt')}
                </label>
                <div className="relative">
                  <textarea
                    readOnly
                    value={prompt}
                    rows={7}
                    className="w-full resize-y rounded border border-slate-300 bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(prompt)
                      setCopied(true)
                      window.setTimeout(() => setCopied(false), 1500)
                    }}
                    className="absolute right-2 top-2 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? t('common.copied', 'Copied') : t('common.copy', 'Copy')}
                  </button>
                </div>
              </div>
              <div>
                <label
                  htmlFor="tf-import-paste"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  {t('transfers.pasteLabel', '2. Paste the JSON reply')}
                </label>
                <textarea
                  id="tf-import-paste"
                  value={raw}
                  onChange={(e) => setRaw(e.target.value)}
                  rows={6}
                  placeholder={'{ "transfers": [ … ] }'}
                  className="w-full resize-y rounded border border-slate-300 p-2 font-mono text-[11px] text-slate-800 outline-none focus:border-crimson-500"
                />
              </div>
              {formatError && (
                <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formatError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handlePaste}
                  disabled={!raw.trim() || accountsLoading}
                  className="inline-flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40"
                >
                  <ClipboardPaste size={14} />
                  {t('transfers.reviewRows', 'Review rows')}
                </button>
              </div>
            </div>
          )}

          {/* ── Step 2: review ────────────────────────────────────────── */}
          {step === 'review' && (
            <div className="space-y-3">
              {bannerIssues.length > 0 && (
                <div className="space-y-1 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {bannerIssues.map((issue, i) => (
                    <p key={i} className="flex items-start gap-1.5">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      {issue.message}
                    </p>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span>
                  {tx('transfers.reviewCounts', '{ok} of {total} rows ready', {
                    ok: selected.length,
                    total: rows.length,
                  })}
                </span>
                {duplicateCount > 0 && (
                  <span className="text-amber-700">
                    {tx('transfers.reviewDuplicates', '{n} duplicate(s) skipped', { n: duplicateCount })}
                  </span>
                )}
                {errorCount > 0 && (
                  <span className="text-red-700">
                    {tx('transfers.reviewErrors', '{n} row(s) need fixing', { n: errorCount })}
                  </span>
                )}
                {Object.values(accountsFailed).some(Boolean) && (
                  <span className="text-amber-700">
                    {t('transfers.accountsFailed', 'Could not load accounts. Retry in a moment.')}
                  </span>
                )}
              </div>

              <div className="overflow-x-auto rounded border border-slate-200">
                <table className="w-full min-w-[1100px] text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="w-8 px-2 py-2">#</th>
                      <th className="px-2 py-2">{t('common.date', 'Date')}</th>
                      <th className="px-2 py-2">{t('transfers.fromIllaka', 'From illaka')}</th>
                      <th className="px-2 py-2">{t('transfers.toIllaka', 'To illaka')}</th>
                      <th className="px-2 py-2 text-right">{t('common.amount', 'Amount')}</th>
                      <th className="px-2 py-2">{t('transfers.fromAccount', 'From account')}</th>
                      <th className="px-2 py-2">{t('transfers.toAccount', 'To account')}</th>
                      <th className="px-2 py-2">{t('journal.columnNarration', 'Narration')}</th>
                      <th className="px-2 py-2">{t('common.status', 'Status')}</th>
                      <th className="w-8 px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((row) => {
                      const errs = errorsFor(row.key)
                      const dup = duplicates.get(row.key)
                      const included = include[row.key] === true && errs.length === 0 && !dup
                      return (
                        <tr key={row.key} className={included ? '' : 'bg-slate-50/70'}>
                          <td className="px-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={included}
                              disabled={errs.length > 0 || Boolean(dup)}
                              onChange={(e) => setInclude((prev) => ({ ...prev, [row.key]: e.target.checked }))}
                              aria-label={tx('transfers.includeRow', 'Include row {n}', { n: row.sourceRow })}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <NepaliDateInput
                              compact
                              value={row.date}
                              onChange={(next) => updateRow(row.key, { date: next })}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.fromTenant}
                              onChange={(e) => updateRow(row.key, { fromTenant: e.target.value, fromAccount: '' })}
                              className={inputClass}
                            >
                              <option value="">—</option>
                              {illakas.map((tn) => (
                                <option key={tn.id} value={String(tn.id)}>
                                  {tn.code ? `${tn.code} · ` : ''}{tn.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.toTenant}
                              onChange={(e) => updateRow(row.key, { toTenant: e.target.value, toAccount: '' })}
                              className={inputClass}
                            >
                              <option value="">—</option>
                              {illakas.map((tn) => (
                                <option key={tn.id} value={String(tn.id)}>
                                  {tn.code ? `${tn.code} · ` : ''}{tn.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number"
                              min={0}
                              step={0.01}
                              value={row.amount}
                              onChange={(e) => updateRow(row.key, { amount: e.target.value })}
                              className="w-24 rounded border border-slate-300 px-1.5 py-1 text-right font-mono text-xs outline-none focus:border-crimson-500"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.fromAccount}
                              onChange={(e) => updateRow(row.key, { fromAccount: e.target.value })}
                              disabled={!row.fromTenant}
                              className={inputClass}
                            >
                              <option value="">—</option>
                              {accountOptions(row.fromTenant).map((a) => (
                                <option key={a.id} value={String(a.id)}>
                                  {a.code ? `${a.code} · ` : ''}{a.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.toAccount}
                              onChange={(e) => updateRow(row.key, { toAccount: e.target.value })}
                              disabled={!row.toTenant}
                              className={inputClass}
                            >
                              <option value="">—</option>
                              {accountOptions(row.toTenant).map((a) => (
                                <option key={a.id} value={String(a.id)}>
                                  {a.code ? `${a.code} · ` : ''}{a.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.narration}
                              onChange={(e) => updateRow(row.key, { narration: e.target.value })}
                              placeholder={t('transfers.narrationPlaceholder', 'Optional note…')}
                              className={inputClass}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            {errs.length > 0 ? (
                              <span className="block max-w-[220px] text-[11px] text-red-700">
                                {errs[0].message}
                                {errs.length > 1 ? ` (+${errs.length - 1})` : ''}
                              </span>
                            ) : dup ? (
                              <span className="text-[11px] text-amber-700">
                                {dup.kind === 'batch'
                                  ? t('transfers.duplicateBatch', 'Duplicate of an earlier row')
                                  : t('transfers.duplicateExisting', 'Already imported')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                                <CheckCircle2 size={12} /> {t('transfers.statusValid', 'Ready')}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => removeRow(row.key)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              aria-label={t('common.remove', 'Remove')}
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="text-xs text-slate-500">
                  {t('transfers.reviewTotal', 'Selected total')}: <span className="font-mono text-slate-800">{fmt(selectedTotal)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { setStep('input'); setRows([]); setParseIssues([]) }}
                    className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    {t('common.back', 'Back')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runImport()}
                    disabled={saving || selected.length === 0 || accountsLoading}
                    className="inline-flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-40"
                  >
                    <ArrowRight size={14} />
                    {tx('transfers.postSelected', 'Post {n} transfer(s)', { n: selected.length })}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Step 3: executing ────────────────────────────────────── */}
          {step === 'executing' && (
            <div className="flex flex-col items-center gap-3 py-16">
              <Loader2 size={26} className="animate-spin text-crimson-600" />
              <p className="text-sm font-medium text-slate-700">
                {tx('transfers.importProgress', 'Posting transfers… {done}/{total}', {
                  done: progress.done,
                  total: progress.total,
                })}
              </p>
              <div className="h-1.5 w-64 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-crimson-600 transition-all"
                  style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          )}

          {/* ── Step 4: done ─────────────────────────────────────────── */}
          {step === 'done' && result && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-medium">
                    {tx('transfers.importPosted', '{n} transfer(s) posted', { n: result.posted })}
                  </p>
                  <p className="text-xs text-emerald-700">
                    {t('transfers.importCounted', 'Each posted transfer is two balanced journal entries.')}
                  </p>
                </div>
              </div>
              {result.failed.length > 0 && (
                <div className="space-y-1 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <p className="font-medium">
                    {tx('transfers.importFailed', '{n} row(s) failed', { n: result.failed.length })}
                  </p>
                  {result.failed.map((failure) => (
                    <p key={failure.key}>
                      {tx('transfers.importFailedRow', 'Row {row}', { row: failure.sourceRow })}: {failure.message}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {step === 'done' && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-3">
            <button
              type="button"
              onClick={finish}
              className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
            >
              {t('common.done', 'Done')}
            </button>
          </div>
        )}
        {step === 'input' && source === 'file' && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
