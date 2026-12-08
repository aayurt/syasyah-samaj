import { useMemo, useRef, useState } from 'react'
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
  buildTransactionDocument,
  buildTransactionImportPrompt,
  findTransactionDuplicates,
  issuesByRow,
  parseTransactionImport,
  transactionCommitMode,
  type AITransactionRow,
  type TransactionDuplicate,
  type TransactionImportIssue,
} from '../lib/ai/transactionsImport'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import type { Account, Document, Party } from '../lib/types'
import type { TransactionExportRow } from '../lib/transactionCsv'

/**
 * "AI Import" wizard for the All Transactions page.
 *
 * The app has no AI provider of its own: the user copies a prompt into an
 * external assistant, pastes the JSON/CSV it returns back here, reviews an
 * editable table (duplicates and per-row validation flagged) and either saves
 * drafts or submits (posts / confirms orders) the rows.
 *
 * All parsing, duplicate detection and document-body building live in
 * lib/ai/transactionsImport — this component only edits rows and calls it.
 */

type Step = 'prompt' | 'data' | 'review' | 'done'

export type AIImportTransactionsModalProps = {
  /** Enabled document types from the page (already filtered by Settings). */
  docTypes: { value: string; label: string }[]
  parties: Party[]
  accounts: Account[]
  companyName?: string
  fiscalYear?: {
    label?: string | null
    startDate?: string | null
    endDate?: string | null
    status?: string | null
  } | null
  isClosedYear?: boolean
  onClose: () => void
  onImported: () => void
}

type SaveResult = {
  created: number
  posted: number
  savedDraft: number
  failed: string[]
}

const EXAMPLE_DATA = `{
  "docs": [
    {
      "date": "2026-04-01",
      "docType": "receipt-voucher",
      "number": "",
      "party": "Ram Shrestha",
      "narration": "Membership fee",
      "amount": 1000,
      "taxRate": 13,
      "journalLines": []
    }
  ]
}`

/** Tolerant numeric parse for editable strings ("1,200.50", " 13 "). */
function num(value: unknown): number | null {
  if (value == null || value === '') return null
  const cleaned = String(value).replace(/[^0-9.-]/g, '')
  if (!cleaned) return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

function todayIso(): string {
  try {
    return new Date().toISOString().slice(0, 10)
  } catch {
    return ''
  }
}

export default function AIImportTransactionsModal({
  docTypes,
  parties,
  accounts,
  companyName,
  fiscalYear,
  isClosedYear,
  onClose,
  onImported,
}: AIImportTransactionsModalProps) {
  const t = useT()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()

  const [step, setStep] = useState<Step>('prompt')
  const [raw, setRaw] = useState('')
  const [format, setFormat] = useState<'json' | 'csv' | null>(null)
  const [parseError, setParseError] = useState('')
  const [parsing, setParsing] = useState(false)
  const [rows, setRows] = useState<AITransactionRow[]>([])
  const [rowIssues, setRowIssues] = useState<Map<string, TransactionImportIssue[]>>(new Map())
  const [duplicates, setDuplicates] = useState<Map<string, TransactionDuplicate>>(new Map())
  const [include, setInclude] = useState<Record<string, boolean>>({})
  const [saveErrors, setSaveErrors] = useState<Map<string, string[]>>(new Map())
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<SaveResult | null>(null)
  const newRowSeq = useRef(0)

  // Reference data (company profile, fiscal year, parties, accounts) arrives
  // asynchronously on the page; recompute so the prompt picks it up. It is
  // only ever displayed on step 1, so this never rewrites a copied prompt
  // mid-review.
  const prompt = useMemo(
    () =>
      buildTransactionImportPrompt({
        companyName,
        fiscalYear: fiscalYear ?? null,
        docTypes,
        parties: parties.map((p) => ({ name: p.name })),
        accounts: accounts
          .filter((a) => String(a.code ?? '').trim())
          .map((a) => ({
            id: a.id,
            code: String(a.code),
            name: a.name,
            class: a.class ?? null,
          })),
      }),
    [companyName, fiscalYear, docTypes, parties, accounts],
  )

  const partyIdByName = useMemo(() => {
    const map = new Map<string, number | string>()
    for (const p of parties) map.set(String(p.name ?? '').trim().toLowerCase(), p.id)
    return map
  }, [parties])

  const accountsByCode = useMemo(() => {
    const map = new Map<
      string,
      { id: number | string; code: string; name: string; class?: string | null }
    >()
    for (const a of accounts) {
      const code = String(a.code ?? '').trim()
      if (code) map.set(code, { id: a.id, code, name: a.name, class: a.class ?? null })
    }
    return map
  }, [accounts])

  const docTypeLabelOf = (value: string): string =>
    docTypes.find((dt) => dt.value === value)?.label ?? value

  const rowErrorMessages = (row: AITransactionRow): string[] => {
    const messages: string[] = []
    for (const issue of rowIssues.get(row.key) ?? []) {
      if (issue.severity === 'error') messages.push(issue.message)
    }
    for (const message of saveErrors.get(row.key) ?? []) messages.push(message)
    return messages
  }

  const rowWarningMessages = (row: AITransactionRow): string[] =>
    (rowIssues.get(row.key) ?? [])
      .filter((issue) => issue.severity === 'warning')
      .map((issue) => issue.message)

  const rowHasError = (row: AITransactionRow): boolean => rowErrorMessages(row).length > 0

  const selectedRows = rows.filter((row) => include[row.key] === true && !rowHasError(row))
  const selectedCount = selectedRows.length
  const errorCount = rows.filter(rowHasError).length
  const duplicateCount = rows.filter((row) => duplicates.has(row.key)).length

  /** Local header checks on top of buildTransactionDocument (which validates
   * party/accounts). Keeps edited rows from slipping through with a bad date,
   * an unknown type or a zero amount. */
  const validateRowInputs = (row: AITransactionRow): string[] => {
    const errors: string[] = []
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
      errors.push('Date must be a valid YYYY-MM-DD date.')
    } else if (Number.isNaN(new Date(`${row.date}T00:00:00`).getTime())) {
      errors.push(`Date "${row.date}" is not a valid calendar date.`)
    }
    if (!docTypes.some((dt) => dt.value === row.docType)) {
      errors.push('Pick a transaction type from the list.')
    }
    if (row.docType !== 'journal-voucher') {
      const net = num(row.amount)
      if (net == null || net <= 0) errors.push('Amount must be greater than zero.')
      const taxRate = num(row.taxRate)
      if (taxRate != null && (taxRate < 0 || taxRate > 100)) {
        errors.push('Tax rate must be between 0 and 100.')
      }
    }
    return errors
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

  const updateRow = (key: string, patch: Partial<AITransactionRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
    // The user is editing this row — stale parse errors no longer apply. The
    // row is re-validated (local checks + buildTransactionDocument) on save.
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
    const fallbackDate = fiscalYear?.startDate
      ? String(fiscalYear.startDate).slice(0, 10)
      : todayIso()
    const key = `ai-row-new-${newRowSeq.current}`
    setRows((prev) => [
      ...prev,
      {
        key,
        date: fallbackDate,
        docType: docTypes[0]?.value ?? '',
        number: '',
        party: '',
        narration: '',
        amount: '',
        taxRate: '0',
        journalLines: [],
      },
    ])
    setInclude((prev) => ({ ...prev, [key]: true }))
  }

  const copyPrompt = async () => {
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        throw new Error('Clipboard API unavailable')
      }
      await clipboard.writeText(prompt)
      pushToast(
        'success',
        t('vouchers.aiImportPromptCopied', 'Prompt copied'),
        t('vouchers.aiImportPromptCopiedHint', 'Paste it into your AI assistant with the source data.'),
      )
    } catch {
      pushToast(
        'warning',
        t('vouchers.aiImportCopyFailed', 'Could not copy automatically'),
        t('vouchers.aiImportCopyFailedHint', 'Select the prompt text and copy it manually.'),
      )
    }
  }

  /** Parse the pasted AI output, check duplicates against the company's real
   * documents (bypassing the cache-first list) and move to the review table. */
  const handleParse = async () => {
    setParseError('')
    setParsing(true)
    try {
      const parsed = parseTransactionImport(raw, {
        docTypes,
        parties: parties.map((p) => ({ name: p.name })),
        fiscalYear: fiscalYear ?? null,
      })

      const issuesByIndex = issuesByRow(parsed.issues)
      const nextRowIssues = new Map<string, TransactionImportIssue[]>()
      parsed.rows.forEach((row, index) => {
        const list = issuesByIndex.get(index)
        if (list && list.length > 0) nextRowIssues.set(row.key, list)
      })

      // Duplicate guard needs the company's real documents, not the (possibly
      // stale) cache-first list this page rendered from — read past the cache.
      let existing: TransactionExportRow[] = []
      try {
        const fetched = await api<{ docs: TransactionExportRow[] }>('/documents', {
          query: { limit: 500, depth: 0, ...tenantQuery },
          immediate: true,
        })
        existing = fetched?.docs ?? []
      } catch {
        existing = [] // network/cache failure — review still proceeds
      }
      const nextDuplicates = findTransactionDuplicates(parsed.rows, existing, {
        partyIdByName,
      })

      const nextInclude: Record<string, boolean> = {}
      for (const row of parsed.rows) {
        const hasError = (nextRowIssues.get(row.key) ?? []).some(
          (issue) => issue.severity === 'error',
        )
        // Error rows can never be saved; duplicates start excluded so a paste
        // of already-imported data cannot silently double the ledger.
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

  const save = async (submit: boolean) => {
    if (saving || isClosedYear) return
    setSaving(true)
    setSaveErrors(new Map())

    const failed: string[] = []
    const nextSaveErrors = new Map<string, string[]>()
    const succeeded = new Set<string>()
    let created = 0
    let posted = 0
    let savedDraft = 0

    // Snapshot the included rows: edits/network failures must not shift the loop.
    const snapshot = rows.filter((row) => include[row.key] === true && !rowHasError(row))

    for (const row of snapshot) {
      const label = row.number.trim()
        ? row.number.trim()
        : `${row.date || '—'} ${docTypeLabelOf(row.docType)}`
      const built = buildTransactionDocument(row, { partyIdByName, accountsByCode })
      const buildErrors = built.issues
        .filter((issue) => issue.severity === 'error')
        .map((issue) => issue.message)
      const errors = [...validateRowInputs(row), ...buildErrors]
      if (errors.length > 0) {
        nextSaveErrors.set(row.key, errors)
        failed.push(`${label}: ${errors[0]}`)
        setInclude((prev) => ({ ...prev, [row.key]: false }))
        continue
      }

      try {
        // `immediate` bypasses the offline outbox so a rejected row is reported
        // here (and never syncs later); the CSV importer uses the same mode.
        // The tenant must travel in the body: an outbox sync would have filled
        // it, but a direct write has to name the company that owns the record.
        const tenantNumber = tenantId && Number.isFinite(Number(tenantId)) ? Number(tenantId) : undefined
        const createdRes = await api<Document | { doc: Document }>('/documents', {
          method: 'POST',
          body: tenantNumber ? { ...built.body, tenant: tenantNumber } : built.body,
          immediate: true,
          skipToast: true,
        })
        const docId =
          createdRes && typeof createdRes === 'object' && 'doc' in createdRes
            ? createdRes.doc.id
            : (createdRes as Document).id
        created += 1

        const commitMode = submit ? transactionCommitMode(row.docType) : 'none'
        if (commitMode === 'post') {
          await api(`/documents/${docId}/post`, { method: 'POST', immediate: true, skipToast: true })
          posted += 1
        } else if (commitMode === 'confirm') {
          await api(`/documents/${docId}/confirm`, { method: 'POST', immediate: true, skipToast: true })
          posted += 1
        } else {
          savedDraft += 1
        }
        succeeded.add(row.key)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        nextSaveErrors.set(row.key, [message])
        failed.push(`${label}: ${message}`)
        setInclude((prev) => ({ ...prev, [row.key]: false }))
      }
    }

    const summary: SaveResult = { created, posted, savedDraft, failed }
    setResult(summary)
    setSaveErrors(nextSaveErrors)

    // Successful rows leave the table; failures stay for the user to fix.
    if (succeeded.size > 0) {
      setRows((prev) => prev.filter((row) => !succeeded.has(row.key)))
      setInclude((prev) => {
        const next = { ...prev }
        for (const key of succeeded) delete next[key]
        return next
      })
      setDuplicates((prev) => {
        if (prev.size === 0) return prev
        const next = new Map(prev)
        for (const key of succeeded) next.delete(key)
        return next
      })
    }

    setSaving(false)
    setStep('done')

    if (created > 0) {
      pushToast(
        'success',
        submit
          ? t('vouchers.aiImportSubmittedTitle', 'Transactions saved')
          : t('vouchers.aiImportDraftsTitle', 'Drafts saved'),
        t('vouchers.aiImportSavedHint', '{n} transaction(s) created').replace(
          '{n}',
          String(created),
        ),
      )
    } else {
      pushToast(
        'error',
        t('vouchers.aiImportNothingSaved', 'Nothing was saved'),
        failed[0] ?? '',
      )
    }
  }

  const finish = () => {
    if ((result?.created ?? 0) > 0) onImported()
    onClose()
  }

  const rowActionsDisabled = saving || Boolean(isClosedYear)

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-y-contain bg-black/40 p-4 pt-[6vh]">
      <div
        className="anim-modal-in flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <Sparkles size={15} className="text-crimson-600" />
              {t('vouchers.aiImport', 'AI Import')}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(
                'vouchers.aiImportSubtitle',
                t('aiImport.intro', 'Generate a prompt, paste the AI response, review and save.'),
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
                    'vouchers.aiImportStep1',
                    t('aiImport.promptDesc', 'Copy the prompt below and paste it into your AI assistant with the source data.'),
                  )}
                </li>
                <li>
                  {t(
                    'vouchers.aiImportStep2',
                    t('aiImport.pasteDesc', 'Paste the JSON or CSV it returns in the next step.'),
                  )}
                </li>
                <li>
                  {t(
                    'vouchers.aiImportStep3',
                    t('aiImport.reviewDesc', 'Review every row, then save as drafts or submit them.'),
                  )}
                </li>
              </ol>
              <textarea
                readOnly
                aria-label={t('vouchers.aiImportPrompt', 'AI import prompt')}
                value={prompt}
                className="h-56 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 px-6 py-3">
              <button
                type="button"
                onClick={copyPrompt}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy size={13} /> {t('vouchers.aiImportCopyPrompt', 'Copy prompt')}
              </button>
              <button
                type="button"
                onClick={() => setStep('data')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700"
              >
                {t('vouchers.aiImportNext', 'Next: paste data')}
              </button>
            </div>
          </>
        )}

        {step === 'data' && (
          <>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
                {t(
                  'vouchers.aiImportFormatHint',
                  'JSON ({"docs":[…]}) or CSV — AI output only.',
                )}
              </p>
              <textarea
                aria-label={t('vouchers.aiImportData', 'AI response data')}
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
                {t('vouchers.aiImportParse', 'Parse rows')}
              </button>
            </div>
          </>
        )}

        {step === 'review' && (
          <>
            {/* Summary chips + add row */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 px-6 py-2 text-xs text-slate-600">
              <span className="font-medium text-slate-700">
                {rows.length} {t('vouchers.aiImportRows', 'rows')}
              </span>
              <span className="text-slate-300">·</span>
              <span>
                {selectedCount} {t('vouchers.aiImportSelected', 'selected')}
              </span>
              <span className="text-slate-300">·</span>
              <span className={duplicateCount > 0 ? 'text-amber-700' : undefined}>
                {duplicateCount} {t('vouchers.aiImportDuplicates', 'duplicates')}
              </span>
              <span className="text-slate-300">·</span>
              <span className={errorCount > 0 ? 'text-red-600' : undefined}>
                {errorCount} {t('vouchers.aiImportErrors', 'errors')}
              </span>
              {format && (
                <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                  {format}
                </span>
              )}
              <button
                type="button"
                onClick={addRow}
                disabled={rowActionsDisabled}
                className="ml-auto inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Plus size={11} /> {t('vouchers.aiImportAddRow', 'Add row')}
              </button>
            </div>

            {isClosedYear && (
              <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-800">
                <AlertTriangle size={13} />
                {t(
                  'vouchers.aiImportClosedYear',
                  'This fiscal year is closed — saving is disabled. Close this dialog and switch to an open year.',
                )}
              </div>
            )}

            <div className="flex-1 overflow-auto overscroll-y-contain">
              <table className="w-full min-w-[980px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-8 px-2 py-2 text-left">
                      <Check size={12} aria-hidden />
                    </th>
                    <th className="w-8 px-1 py-2 text-right">#</th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportDate', 'Date')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportType', 'Type')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportNumber', 'Voucher No')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportParty', 'Party')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportNarration', 'Narration')}
                    </th>
                    <th className="px-2 py-2 text-right">
                      {t('vouchers.aiImportAmount', 'Amount')}
                    </th>
                    <th className="px-2 py-2 text-right">
                      {t('vouchers.aiImportTax', 'Tax %')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {t('vouchers.aiImportFlags', 'Flags')}
                    </th>
                    <th className="w-8 px-1 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const errors = rowErrorMessages(row)
                    const warnings = rowWarningMessages(row)
                    const duplicate = duplicates.get(row.key)
                    const blocked = errors.length > 0
                    const lineDebit = row.journalLines.reduce(
                      (sum, line) => sum + (num(line.debit) ?? 0),
                      0,
                    )
                    const lineCredit = row.journalLines.reduce(
                      (sum, line) => sum + (num(line.credit) ?? 0),
                      0,
                    )
                    const balanced = Math.abs(lineDebit - lineCredit) <= 0.01
                    const typeOptions = docTypes.some((dt) => dt.value === row.docType)
                      ? docTypes
                      : [{ value: row.docType, label: row.docType }, ...docTypes]
                    const inputClass =
                      'w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-800 focus:border-crimson-500 focus:outline-none'
                    return (
                      <tr
                        key={row.key}
                        className={`border-t border-slate-100 align-top ${
                          blocked ? 'bg-red-50/40' : ''
                        }`}
                      >
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Include row ${index + 1}`}
                            checked={include[row.key] === true && !blocked}
                            disabled={blocked || rowActionsDisabled}
                            title={
                              blocked
                                ? t(
                                    'vouchers.aiImportRowBlocked',
                                    t('aiImport.rowsWithErrors', 'Rows with errors cannot be saved.'),
                                  )
                                : undefined
                            }
                            onChange={(e) => toggleInclude(row.key, e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
                          />
                        </td>
                        <td className="px-1 py-2 text-right tabular-nums text-slate-400">
                          {index + 1}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            aria-label={`Date row ${index + 1}`}
                            value={row.date}
                            placeholder="YYYY-MM-DD"
                            onChange={(e) => updateRow(row.key, { date: e.target.value })}
                            className={`${inputClass} w-[104px] font-mono`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            aria-label={`Transaction type row ${index + 1}`}
                            value={row.docType}
                            onChange={(e) => updateRow(row.key, { docType: e.target.value })}
                            className={`${inputClass} w-[132px]`}
                          >
                            {typeOptions.map((dt) => (
                              <option key={dt.value} value={dt.value}>
                                {dt.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            aria-label={`Voucher number row ${index + 1}`}
                            value={row.number}
                            onChange={(e) => updateRow(row.key, { number: e.target.value })}
                            className={`${inputClass} w-[88px]`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            aria-label={`Party row ${index + 1}`}
                            value={row.party}
                            list="ai-import-party-names"
                            onChange={(e) => updateRow(row.key, { party: e.target.value })}
                            className={`${inputClass} w-[150px]`}
                          />
                          <datalist id="ai-import-party-names">
                            {parties.map((party) => (
                              <option key={party.id} value={party.name} />
                            ))}
                          </datalist>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            aria-label={`Narration row ${index + 1}`}
                            value={row.narration}
                            onChange={(e) => updateRow(row.key, { narration: e.target.value })}
                            className={`${inputClass} min-w-[170px]`}
                          />
                          {row.journalLines.length > 0 && (
                            <div
                              className={`mt-1 text-[10px] ${
                                balanced ? 'text-emerald-600' : 'text-red-600'
                              }`}
                            >
                              {row.journalLines.length}{' '}
                              {t('vouchers.aiImportJournalLines', 'journal lines')} ·{' '}
                              {balanced
                                ? t('vouchers.aiImportBalanced', 'balanced')
                                : t('vouchers.aiImportUnbalanced', 'unbalanced')}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Amount row ${index + 1}`}
                            value={row.amount}
                            onChange={(e) => updateRow(row.key, { amount: e.target.value })}
                            className={`${inputClass} w-[84px] text-right tabular-nums`}
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Tax rate row ${index + 1}`}
                            value={row.taxRate}
                            maxLength={4}
                            onChange={(e) => updateRow(row.key, { taxRate: e.target.value })}
                            className={`${inputClass} w-[48px] text-right tabular-nums`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-col items-start gap-1">
                            {errors.length > 0 && (
                              <span
                                title={errors.join('\n')}
                                className="inline-flex w-fit items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700"
                              >
                                <AlertTriangle size={10} />
                                {errors.length === 1
                                  ? t('vouchers.aiImportError', 'Error')
                                  : t('vouchers.aiImportErrorCount', '{n} errors').replace(
                                      '{n}',
                                      String(errors.length),
                                    )}
                              </span>
                            )}
                            {warnings.length > 0 && (
                              <span
                                title={warnings.join('\n')}
                                className="inline-flex w-fit items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                              >
                                <AlertTriangle size={10} />
                                {warnings.length === 1
                                  ? t('vouchers.aiImportWarning', 'Warning')
                                  : t('vouchers.aiImportWarningCount', '{n} warnings').replace(
                                      '{n}',
                                      String(warnings.length),
                                    )}
                              </span>
                            )}
                            {duplicate && (
                              <span
                                title={duplicate.message}
                                className={`inline-flex w-fit items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  duplicate.kind === 'existing'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-blue-100 text-blue-700'
                                }`}
                              >
                                {t('vouchers.aiImportDuplicate', 'Duplicate')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-1 py-2">
                          <button
                            type="button"
                            aria-label={`Remove row ${index + 1}`}
                            onClick={() => removeRow(row.key)}
                            disabled={saving}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:opacity-40"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {rows.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400">
                  {t('vouchers.aiImportNoRows', 'No rows left — parse again or add a row.')}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-3">
              <span className="text-xs text-slate-500">
                {t("vouchers.aiImportErrorsCantSave", "Rows with errors can't be saved.")}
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
                  onClick={() => save(false)}
                  disabled={rowActionsDisabled || selectedCount === 0}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  {t('vouchers.aiImportSaveDraft', 'Save as draft')}
                </button>
                <button
                  type="button"
                  onClick={() => save(true)}
                  disabled={rowActionsDisabled || selectedCount === 0}
                  title={
                    isClosedYear
                      ? t(
                          'vouchers.aiImportClosedYearHint',
                          t('aiImport.closedFiscalYear', 'Cannot save transactions in a closed fiscal year.'),
                        )
                      : undefined
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  {t('vouchers.aiImportSubmit', 'Submit')}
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
                {t('vouchers.aiImportDoneTitle', 'AI import finished')}
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-700">
                <dt className="text-slate-500">{t('vouchers.aiImportCreated', 'Created')}</dt>
                <dd className="text-right tabular-nums">{result.created}</dd>
                {result.posted > 0 && (
                  <>
                    <dt className="text-slate-500">
                      {t('vouchers.aiImportPosted', 'Posted / confirmed')}
                    </dt>
                    <dd className="text-right tabular-nums">{result.posted}</dd>
                  </>
                )}
                {result.savedDraft > 0 && (
                  <>
                    <dt className="text-slate-500">
                      {t('vouchers.aiImportSavedDraftCount', 'Saved as draft')}
                    </dt>
                    <dd className="text-right tabular-nums">{result.savedDraft}</dd>
                  </>
                )}
                {result.failed.length > 0 && (
                  <>
                    <dt className="text-red-600">{t('vouchers.aiImportFailed', 'Failed')}</dt>
                    <dd className="text-right tabular-nums text-red-600">
                      {result.failed.length}
                    </dd>
                  </>
                )}
              </dl>
              {result.failed.length > 0 && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <div className="mb-1 font-medium">
                    {t('vouchers.aiImportNotSaved', 'These rows were not saved:')}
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
