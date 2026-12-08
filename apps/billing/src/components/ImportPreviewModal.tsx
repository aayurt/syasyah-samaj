import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, X, Loader2 } from 'lucide-react'
import {
  classifyRecords,
  executeImport,
  fetchAllDocs,
  type DedupResult,
  type ImportAction,
  type ValidationError,
} from '../lib/importExport'
import { useT } from '../lib/i18n'
import { useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'

type AnyDoc = Record<string, unknown>

type Step = 'classify' | 'review' | 'executing' | 'done'

export default function ImportPreviewModal({
  collection,
  docs,
  rowErrors = [],
  label,
  onClose,
  onImported,
}: {
  collection: string
  docs: AnyDoc[]
  rowErrors?: ValidationError[]
  /** Heading label; defaults to the collection slug (e.g. 'documents' → 'Transactions'). */
  label?: string
  onClose: () => void
  onImported: () => void
}) {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const [step, setStep] = useState<Step>('classify')
  const [dedup, setDedup] = useState<DedupResult<AnyDoc> | null>(null)
  const [actions, setActions] = useState<Map<number, ImportAction>>(new Map())
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; errors: string[] } | null>(null)
  const [loading, setLoading] = useState(true)

  // Row → validation errors (row = data-row number, header is row 1)
  const errorsByRow = useMemo(() => {
    const m = new Map<number, ValidationError[]>()
    for (const e of rowErrors) {
      const bucket = m.get(e.row) ?? []
      bucket.push(e)
      m.set(e.row, bucket)
    }
    return m
  }, [rowErrors])

  const docRow = (doc: AnyDoc) => docs.indexOf(doc) + 2
  const docErrors = (doc: AnyDoc) => errorsByRow.get(docRow(doc)) ?? []
  const hasDocErrors = (doc: AnyDoc) => docErrors(doc).some((e) => e.severity === 'error')

  /** Row label inside the preview: names for masters, voucher number + narration for transactions. */
  const labelOf = (doc: AnyDoc, fallback = ''): string => {
    const number = doc.number ? String(doc.number) : ''
    const narration = doc.narration ? String(doc.narration) : ''
    const labelled = number ? (narration ? `${number} — ${narration}` : number) : narration
    return String(doc.fullName || doc.name || doc.email || labelled || fallback)
  }

  // Fetch existing records and classify
  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchAllDocs<AnyDoc>(collection, tenantQuery)
      .then((existing) => {
        if (!alive) return
        const dedupResult = classifyRecords(docs, existing, collection)
        setDedup(dedupResult)
        // Default actions: new→create, exact→skip, similar→skip (user decides)
        const map = new Map<number, ImportAction>()
        dedupResult.newRecords.forEach((_, i) => map.set(i, 'create'))
        dedupResult.exactDuplicates.forEach((_, i) => map.set(docs.length + i, 'skip'))
        dedupResult.similarRecords.forEach((_, i) => map.set(docs.length * 2 + i, 'skip'))
        setActions(map)
        setStep('review')
      })
      .catch(() => {
        if (alive) setStep('review') // proceed anyway
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [collection, tenantQuery])

  const setAction = (key: number, action: ImportAction) => {
    setActions((prev) => new Map(prev).set(key, action))
  }

  const handleImport = async () => {
    if (!dedup) return
    setStep('executing')

    // Build the records list with their actions
    const records: { doc: AnyDoc; action: ImportAction }[] = []

    dedup.newRecords.forEach((doc, i) => {
      records.push({ doc, action: hasDocErrors(doc) ? 'skip' : (actions.get(i) || 'create') })
    })
    dedup.exactDuplicates.forEach((pair, i) => {
      const key = docs.length + i
      records.push({ doc: pair.imported, action: actions.get(key) || 'skip' })
    })
    dedup.similarRecords.forEach((pair, i) => {
      const key = docs.length * 2 + i
      records.push({ doc: pair.imported, action: actions.get(key) || 'skip' })
    })

    const res = await executeImport(collection, records, (done, total) => {
      setProgress({ done, total })
    })

    setResult(res)
    setStep('done')
    if (res.errors.length === 0) {
      pushToast('success', 'Import complete', `${res.created} created, ${res.updated} updated, ${res.skipped} skipped`)
    } else {
      pushToast('error', 'Import completed with errors', `${res.errors.length} errors`)
    }
    onImported()
  }

  const totalNew = dedup?.newRecords.length || 0
  const totalExact = dedup?.exactDuplicates.length || 0
  const totalSimilar = dedup?.similarRecords.length || 0
  const willImport = [...actions.values()].filter((a) => a !== 'skip').length

  return (
    <div className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-y-contain bg-black/40 p-4 pt-[6vh]">
      <div className="anim-modal-in w-full max-w-2xl max-h-[88vh] flex flex-col rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
          <h2 className="text-sm font-semibold text-slate-800">
            {t('importPreview.title')} — {label || collection} ({docs.length} records)
          </h2>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X size={16} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto overscroll-y-contain flex-1">
          {loading && (
            <div className="flex items-center gap-3 py-8 text-sm text-slate-500">
              <Loader2 size={16} className="animate-spin" /> {t('importPreview.analyzing')}
            </div>
          )}

          {step === 'review' && dedup && (
            <>
              {/* Summary */}
              <div className="mb-4 space-y-1 text-sm">
                {totalNew > 0 && (
                  <div className="flex items-center gap-2 text-emerald-700">
                    <CheckCircle2 size={14} /> {t('importPreview.newWillBeCreated').replace('{n}', String(totalNew))}
                  </div>
                )}
                {totalSimilar > 0 && (
                  <div className="flex items-center gap-2 text-amber-700">
                    <AlertTriangle size={14} /> {t('importPreview.similarReview').replace('{n}', String(totalSimilar))}
                  </div>
                )}
                {totalExact > 0 && (
                  <div className="flex items-center gap-2 text-red-600">
                    <AlertTriangle size={14} /> {t('importPreview.exactDuplicatesSkip').replace('{n}', String(totalExact))}
                  </div>
                )}
              </div>

              {/* New records */}
              {totalNew > 0 && (
                <div className="mb-4 max-h-40 overflow-y-auto overscroll-y-contain rounded border border-slate-200">
                  <div className="bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600">
                    {t('importPreview.newRecords').replace('{n}', String(totalNew))}
                  </div>
                  {dedup.newRecords.slice(0, 10).map((doc, i) => (
                    <div key={i} className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs">
                      <span className="text-slate-700">{labelOf(doc, `Record ${i + 1}`)}</span>
                      <span className="text-emerald-600">{t('importPreview.willCreate')}</span>
                    </div>
                  ))}
                  {totalNew > 10 && <div className="px-3 py-1.5 text-xs text-slate-400">{t('importPreview.andMore').replace('{n}', String(totalNew - 10))}</div>}
                </div>
              )}

              {/* Similar records */}
              {totalSimilar > 0 && (
                <div className="mb-4 max-h-60 overflow-y-auto overscroll-y-contain rounded border border-amber-200">
                  <div className="bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700">
                    {t('importPreview.similarRecords').replace('{n}', String(totalSimilar))}
                  </div>
                  {dedup.similarRecords.map((pair, i) => {
                    const key = docs.length * 2 + i
                    const action = actions.get(key) || 'skip'
                    return (
                      <div key={i} className="border-t border-amber-100 px-3 py-2">
                        <div className="flex items-center justify-between text-xs">
                          <div>
                            <span className="font-medium text-slate-700">
                              {labelOf(pair.imported)}
                            </span>
                            <span className="ml-2 text-slate-400">
                              matches "{labelOf(pair.existing)}"
                            </span>
                          </div>
                          <div className="flex gap-1">
                            {(['skip', 'update', 'create'] as ImportAction[]).map((a) => (
                              <button
                                key={a}
                                onClick={() => setAction(key, a)}
                                className={`rounded px-2 py-0.5 text-[10px] font-medium ${action === a
                                    ? a === 'skip' ? 'bg-slate-200 text-slate-700' : a === 'update' ? 'bg-amber-200 text-amber-800' : 'bg-emerald-200 text-emerald-800'
                                    : 'bg-slate-50 text-slate-400 hover:bg-slate-100'
                                  }`}
                              >
                                {a === 'skip' ? t('importPreview.skip') : a === 'update' ? t('importPreview.update') : t('importPreview.createNew')}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Exact duplicates */}
              {totalExact > 0 && (
                <div className="mb-4 max-h-40 overflow-y-auto overscroll-y-contain rounded border border-red-200">
                  <div className="bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700">
                    {t('importPreview.exactDuplicates').replace('{n}', String(totalExact))}
                  </div>
                  {dedup.exactDuplicates.slice(0, 5).map((pair, i) => (
                    <div key={i} className="flex items-center justify-between border-t border-red-100 px-3 py-2 text-xs">
                      <span className="text-slate-700">
                        {labelOf(pair.imported)}
                      </span>
                      <span className="text-red-500">{t('importPreview.duplicateSkip')}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Import button */}
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-slate-500">{t('importPreview.recordsWillBeImported').replace('{n}', String(willImport))}</span>
                <div className="flex gap-2">
                  <button onClick={onClose} className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
                    {t('common.cancel', 'Cancel')}
                  </button>
                  <button
                    onClick={handleImport}
                    disabled={willImport === 0}
                    className="rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
                  >
                    {t('importPreview.importRecords').replace('{n}', String(willImport))}
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 'executing' && (
            <div className="py-8 text-center text-sm text-slate-500">
              <Loader2 size={20} className="mx-auto mb-3 animate-spin text-crimson-600" />
              {t('importPreview.importing').replace('{done}', String(progress.done)).replace('{total}', String(progress.total))}
            </div>
          )}

          {step === 'done' && result && (
            <div className="space-y-3 py-4 text-sm">
              <div className="flex items-center gap-2 text-emerald-700">
                <CheckCircle2 size={14} /> {t('importPreview.recordsCreated').replace('{n}', String(result.created))}
              </div>
              <div className="flex items-center gap-2 text-blue-700">
                <CheckCircle2 size={14} /> {t('importPreview.recordsUpdated').replace('{n}', String(result.updated))}
              </div>
              <div className="flex items-center gap-2 text-slate-500">
                {t('importPreview.recordsSkipped').replace('{n}', String(result.skipped))}
              </div>
              {result.errors.length > 0 && (
                <div className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {result.errors.map((e, i) => <div key={i}>{e}</div>)}
                </div>
              )}
              <button onClick={onClose} className="mt-2 rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700">
                {t('common.done', 'Done')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
