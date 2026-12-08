import { useCallback, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  aiEntityTarget,
  buildEntityImportPrompt,
  entityFields,
  fetchEntityExisting,
  findEntityDuplicates,
  parseEntityImport,
  type AIEntityRow,
  type EntityDuplicate,
  type EntityImportIssue,
} from '../lib/ai/entityImport'
import { executeImport, normalizeEntityDocs } from '../lib/importExport'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { useT } from '../lib/i18n'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'

/**
 * "AI Import" wizard for master-data pages (Parties, Members, Inventory,
 * Fixed Assets, Chart of Accounts, Membership Types).
 *
 * The app has no AI provider of its own: the user copies a prompt into an
 * external assistant, pastes the JSON/CSV it returns back here, reviews an
 * editable table (duplicates and validation errors flagged) and imports the
 * selected rows through the same pipeline as CSV import
 * (`importExport.executeImport`), so tenant scoping, FK resolution and
 * per-collection coercion are identical.
 */

type Step = 'prompt' | 'data' | 'review' | 'done'

export type AIImportEntitiesModalProps = {
  /** Payload collection slug, e.g. 'parties' / 'gl-accounts'. */
  collection: string
  onClose: () => void
  onImported: () => void
}

type SaveResult = {
  created: number
  updated: number
  skipped: number
  failed: string[]
}

const EXAMPLE_DATA = `{
  "records": [
    {
      "name": "Example record",
      "type": "customer"
    }
  ]
}`

export default function AIImportEntitiesModal({
  collection,
  onClose,
  onImported,
}: AIImportEntitiesModalProps) {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const { tenantId } = useTenant()
  const { data: settings } = useCachedGlobals<{ companyName?: string }>('/globals/billing-settings')
  const target = aiEntityTarget(collection)
  const fields = useMemo(() => entityFields(collection), [collection])
  const label = target?.label ?? collection

  const [step, setStep] = useState<Step>('prompt')
  const [raw, setRaw] = useState('')
  const [parseError, setParseError] = useState('')
  const [parsing, setParsing] = useState(false)
  const [rows, setRows] = useState<AIEntityRow[]>([])
  const [rowIssues, setRowIssues] = useState<Map<string, EntityImportIssue[]>>(new Map())
  const [saveErrors, setSaveErrors] = useState<Map<string, string[]>>(new Map())
  const [duplicates, setDuplicates] = useState<Map<string, EntityDuplicate>>(new Map())
  const [include, setInclude] = useState<Record<string, boolean>>({})
  const [format, setFormat] = useState<'json' | 'csv' | null>(null)
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState<SaveResult | null>(null)
  const newRowSeq = useRef(0)

  const prompt = useMemo(
    () =>
      buildEntityImportPrompt(collection, {
        companyName: settings?.companyName?.trim() || undefined,
      }),
    [collection, settings?.companyName],
  )

  const issuesFor = useCallback(
    (key: string): EntityImportIssue[] => rowIssues.get(key) ?? [],
    [rowIssues],
  )
  const errorMessages = useCallback(
    (key: string) => [
      ...issuesFor(key)
        .filter((issue) => issue.severity === 'error')
        .map((issue) => issue.message),
      ...(saveErrors.get(key) ?? []),
    ],
    [issuesFor, saveErrors],
  )
  const warningMessages = useCallback(
    (key: string) => issuesFor(key).filter((issue) => issue.severity === 'warning').map((i) => i.message),
    [issuesFor],
  )

  const selectedCount = rows.filter((row) => include[row.key] === true).length
  const duplicateCount = duplicates.size
  const errorCount = rows.filter((row) => errorMessages(row.key).length > 0).length

  const copyPrompt = async () => {
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        throw new Error('Clipboard API unavailable')
      }
      await clipboard.writeText(prompt)
      pushToast(
        'success',
        t('aiImport.promptCopied', 'Prompt copied'),
        t('aiImport.promptCopiedHint', 'Paste it into your AI assistant with the source data.'),
      )
    } catch {
      pushToast(
        'warning',
        t('aiImport.copyFailed', 'Could not copy automatically'),
        t('aiImport.copyFailedHint', 'Select the prompt text and copy it manually.'),
      )
    }
  }

  const clearRowIssues = (key: string) => {
    setRowIssues((prev) => {
      if (!prev.has(key)) return prev
      const next = new Map(prev)
      next.delete(key)
      return next
    })
    setSaveErrors((prev) => {
      if (!prev.has(key)) return prev
      const next = new Map(prev)
      next.delete(key)
      return next
    })
  }

  const updateField = (key: string, fieldKey: string, value: string) => {
    setRows((prev) =>
      prev.map((row) =>
        row.key === key ? { ...row, doc: { ...row.doc, [fieldKey]: value } } : row,
      ),
    )
    clearRowIssues(key)
  }

  const toggleInclude = (key: string, next: boolean) => {
    setInclude((prev) => ({ ...prev, [key]: next }))
  }

  const removeRow = (key: string) => {
    setRows((prev) => prev.filter((row) => row.key !== key))
    setInclude((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setDuplicates((prev) => {
      if (!prev.has(key)) return prev
      const next = new Map(prev)
      next.delete(key)
      return next
    })
    setRowIssues((prev) => {
      if (!prev.has(key)) return prev
      const next = new Map(prev)
      next.delete(key)
      return next
    })
  }

  const addRow = () => {
    newRowSeq.current += 1
    const key = `ai-entity-new-${newRowSeq.current}`
    const doc: Record<string, unknown> = {}
    for (const field of fields) doc[field.key] = ''
    setRows((prev) => [...prev, { key, doc }])
    setInclude((prev) => ({ ...prev, [key]: true }))
  }

  /** Parse the pasted AI output, flag duplicates against saved records (read
   *  past the cache-first list) and move to the review table. */
  const handleParse = async () => {
    setParseError('')
    setParsing(true)
    try {
      const parsed = parseEntityImport(raw, collection)

      const nextRowIssues = new Map<string, EntityImportIssue[]>()
      for (const row of parsed.rows) {
        const issues = parsed.issues.filter((issue) => parsed.rows[issue.row]?.key === row.key)
        if (issues.length > 0) nextRowIssues.set(row.key, issues)
      }

      let existing: Record<string, unknown>[] = []
      try {
        existing = await fetchEntityExisting(collection, tenantQuery)
      } catch {
        existing = [] // network/cache failure — review still proceeds
      }
      const byIndex = findEntityDuplicates(
        parsed.rows.map((row) => row.doc),
        existing,
        collection,
      )
      const nextDuplicates = new Map<string, EntityDuplicate>()
      parsed.rows.forEach((row, index) => {
        const duplicate = byIndex.get(index)
        if (duplicate) nextDuplicates.set(row.key, duplicate)
      })

      const nextInclude: Record<string, boolean> = {}
      for (const row of parsed.rows) {
        const hasError = (nextRowIssues.get(row.key) ?? []).some(
          (issue) => issue.severity === 'error',
        )
        // Error rows can never be saved; duplicates start excluded so a paste
        // of already-imported data cannot silently double the master data.
        nextInclude[row.key] = !hasError && !nextDuplicates.has(row.key)
      }

      setRows(parsed.rows)
      setRowIssues(nextRowIssues)
      setDuplicates(nextDuplicates)
      setInclude(nextInclude)
      setSaveErrors(new Map())
      setFormat(parsed.format)
      setStep('review')
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err))
    } finally {
      setParsing(false)
    }
  }

  const save = async () => {
    if (saving || selectedCount === 0) return
    setSaving(true)
    setSaveErrors(new Map())

    const snapshot = rows.filter(
      (row) => include[row.key] === true && errorMessages(row.key).length === 0,
    )
    // Re-apply the registry coercion (numbers/booleans/headers) to edited cells
    // so the API gets the same shapes the CSV importer sends.
    const normalized = normalizeEntityDocs(
      collection,
      snapshot.map((row) => row.doc),
    )
    const records = normalized.map((doc) => ({ doc, action: 'create' as const }))

    const tenant = tenantId ?? undefined
    const res = await executeImport(collection, records, (done, total) => {
      setProgress({ done, total })
    }, tenant ? { tenant } : undefined)

    // Map returned error strings back onto rows is not possible; surface them
    // in the summary instead (CSV import behaves the same way).
    setResult({
      created: res.created,
      updated: res.updated,
      skipped: res.skipped,
      failed: res.errors,
    })
    setSaving(false)
    setStep('done')
  }

  const finish = () => {
    if ((result?.created ?? 0) + (result?.updated ?? 0) > 0) onImported()
    onClose()
  }

  const inputClass =
    'w-full min-w-[90px] rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-800 focus:border-crimson-500 focus:outline-none'

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-y-contain bg-black/40 p-4 pt-[6vh]">
      <div
        className="anim-modal-in flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <Sparkles size={15} className="text-crimson-600" />
              {t('aiImport.title', 'AI Import')} — {label}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(
                'aiImport.subtitle',
                t('aiImport.entitiesIntro', 'Generate a prompt, paste the AI response, review every row, then import the ones you keep.'),
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={16} />
          </button>
        </div>

        {step === 'prompt' && (
          <>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6">
              <ol className="mb-3 list-decimal space-y-1 pl-5 text-xs text-slate-600">
                <li>
                  {t(
                    'aiImport.step1',
                    t('aiImport.entitiesPromptDesc', 'Copy the prompt below and paste it into your AI assistant together with the source data.'),
                  )}
                </li>
                <li>
                  {t('aiImport.step2', 'Paste the JSON or CSV the assistant returns in the next step.')}
                </li>
                <li>
                  {t(
                    'aiImport.step3',
                    'Review the editable table: duplicates and invalid rows are flagged before anything is saved.',
                  )}
                </li>
              </ol>
              <textarea
                readOnly
                aria-label={t('aiImport.prompt', 'AI import prompt')}
                value={prompt}
                className="h-72 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 px-6 py-3">
              <button
                type="button"
                onClick={copyPrompt}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy size={13} /> {t('aiImport.copyPrompt', 'Copy prompt')}
              </button>
              <button
                type="button"
                onClick={() => setStep('data')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700"
              >
                {t('aiImport.next', 'Next: paste data')}
              </button>
            </div>
          </>
        )}

        {step === 'data' && (
          <>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
                {t('aiImport.formatHint', 'JSON ({"records":[…]}) or CSV — AI output only.')}
              </p>
              <textarea
                aria-label={t('aiImport.data', 'AI response data')}
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                placeholder={EXAMPLE_DATA}
                spellCheck={false}
                className="h-64 w-full resize-none rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-700 focus:border-crimson-500 focus:outline-none"
              />
              {parseError && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 px-6 py-3">
              <button
                type="button"
                onClick={() => setStep('prompt')}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50"
              >
                {t('common.back', 'Back')}
              </button>
              <button
                type="button"
                onClick={handleParse}
                disabled={parsing || !raw.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
              >
                {parsing && <Loader2 size={14} className="animate-spin" />}
                {t('aiImport.parse', 'Parse rows')}
              </button>
            </div>
          </>
        )}

        {step === 'review' && (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 px-6 py-2 text-xs text-slate-600">
              <span className="font-medium text-slate-700">
                {rows.length} {t('aiImport.rows', 'rows')}
              </span>
              <span className="text-slate-300">·</span>
              <span>
                {selectedCount} {t('aiImport.selected', 'selected')}
              </span>
              <span className="text-slate-300">·</span>
              <span className={duplicateCount > 0 ? 'text-amber-700' : undefined}>
                {duplicateCount} {t('aiImport.duplicates', 'duplicates')}
              </span>
              <span className="text-slate-300">·</span>
              <span className={errorCount > 0 ? 'text-red-600' : undefined}>
                {errorCount} {t('aiImport.errors', 'errors')}
              </span>
              {format && (
                <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                  {format}
                </span>
              )}
              <button
                type="button"
                onClick={addRow}
                disabled={saving}
                className="ml-auto inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Plus size={11} /> {t('aiImport.addRow', 'Add row')}
              </button>
            </div>

            <div className="flex-1 overflow-auto overscroll-y-contain">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-8 px-2 py-2 text-left">
                      <Check size={12} aria-hidden />
                    </th>
                    <th className="w-8 px-1 py-2 text-right">#</th>
                    {fields.map((field) => (
                      <th key={field.key} className="px-2 py-2 text-left whitespace-nowrap">
                        {field.header}
                        {field.required && <span className="ml-0.5 text-crimson-600">*</span>}
                      </th>
                    ))}
                    <th className="px-2 py-2 text-left">{t('aiImport.flags', 'Flags')}</th>
                    <th className="w-8 px-1 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const errors = errorMessages(row.key)
                    const warnings = warningMessages(row.key)
                    const duplicate = duplicates.get(row.key)
                    const blocked = errors.length > 0
                    return (
                      <tr
                        key={row.key}
                        className={`border-t border-slate-100 align-top ${
                          blocked ? 'bg-red-50/40' : duplicate ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={include[row.key] === true}
                            disabled={blocked}
                            onChange={(e) => toggleInclude(row.key, e.target.checked)}
                            aria-label={`Include row ${index + 1}`}
                            className="h-3.5 w-3.5 accent-crimson-600 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-1 py-2 text-right text-[10px] text-slate-400">
                          {index + 1}
                        </td>
                        {fields.map((field) => (
                          <td key={field.key} className="px-1.5 py-1.5">
                            <input
                              value={String(row.doc[field.key] ?? '')}
                              onChange={(e) => updateField(row.key, field.key, e.target.value)}
                              aria-label={`${field.header} row ${index + 1}`}
                              className={inputClass}
                            />
                          </td>
                        ))}
                        <td className="px-2 py-1.5">
                          <div className="flex flex-col gap-0.5">
                            {errors.map((message, i) => (
                              <span key={`e${i}`} className="text-[10px] text-red-600">
                                {message}
                              </span>
                            ))}
                            {warnings.map((message, i) => (
                              <span key={`w${i}`} className="text-[10px] text-amber-700">
                                {message}
                              </span>
                            ))}
                            {duplicate && (
                              <span
                                className={`text-[10px] ${
                                  duplicate.kind === 'existing' ? 'text-amber-700' : 'text-orange-700'
                                }`}
                                title={duplicate.message}
                              >
                                {duplicate.kind === 'existing'
                                  ? t('aiImport.duplicateExisting', 'Duplicate')
                                  : t('aiImport.duplicateBatch', 'Duplicate in paste')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-1 py-1.5">
                          <button
                            type="button"
                            onClick={() => removeRow(row.key)}
                            disabled={saving}
                            aria-label={`Remove row ${index + 1}`}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:opacity-40"
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-3">
              <span className="text-[11px] text-slate-500">
                {saving
                  ? `${t('aiImport.importing', 'Importing')} ${progress.done}/${progress.total}…`
                  : t('aiImport.errorsCantSave', "Rows with errors can't be saved.")}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep('data')}
                  disabled={saving}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  {t('common.back', 'Back')}
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || selectedCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  {t('aiImport.import', 'Import')} {selectedCount} {t('aiImport.rows', 'rows')}
                </button>
              </div>
            </div>
          </>
        )}

        {step === 'done' && result && (
          <>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6">
              <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                <CheckCircle2 size={16} />
                {t('aiImport.doneTitle', 'AI import finished')}
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-700">
                <dt className="text-slate-500">{t('aiImport.created', 'Created')}</dt>
                <dd className="text-right tabular-nums">{result.created}</dd>
                {result.updated > 0 && (
                  <>
                    <dt className="text-slate-500">{t('aiImport.updated', 'Updated')}</dt>
                    <dd className="text-right tabular-nums">{result.updated}</dd>
                  </>
                )}
                {result.skipped > 0 && (
                  <>
                    <dt className="text-slate-500">{t('aiImport.skipped', 'Skipped')}</dt>
                    <dd className="text-right tabular-nums">{result.skipped}</dd>
                  </>
                )}
                {result.failed.length > 0 && (
                  <>
                    <dt className="text-red-600">{t('aiImport.failed', 'Failed')}</dt>
                    <dd className="text-right tabular-nums text-red-600">
                      {result.failed.length}
                    </dd>
                  </>
                )}
              </dl>
              {result.failed.length > 0 && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <div className="mb-1 font-medium">
                    {t('aiImport.notSaved', 'These rows were not saved:')}
                  </div>
                  {result.failed.map((failure, index) => (
                    <div key={index}>{failure}</div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end border-t border-slate-200 px-6 py-3">
              <button
                type="button"
                onClick={finish}
                className="rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700"
              >
                {t('common.done', 'Done')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
