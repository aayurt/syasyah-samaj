import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Building2,
  Download,
  Loader2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react'
import { useTenant, isParentCompany } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { downloadBlob } from '../lib/importExport'
import { ENTITY_REGISTRY, type EntityExcelConfig } from '../lib/excel/entities'
import {
  buildCompanyBooksWorkbook,
  collectCompanyDocs,
  resolveBooks,
  type BooksCompany,
  type CompanyBooksOptions,
} from '../lib/excel/companyBooks'
import {
  importCompanyBooks,
  parseCompanyBooks,
  planCompanyImports,
  type CompanyBooksPlan,
  type CompanyBooksImportSummary,
  type ParsedCompanyBooks,
} from '../lib/excel/companyBooks.import'

/**
 * Company Books — export a parent company and/or its child companies into one
 * linked Excel workbook, and import such a workbook back into the company each
 * sheet group belongs to.
 *
 * The workbook is the "books": one sheet per accounting book per company,
 * linked with formulas (`_Group Summary` counts and totals point at the
 * company sheets), plus `_Manifest` so an import knows which sheet belongs to
 * which company. Export always reads past the cache — a backup must never
 * contain rows the app only remembered.
 */

const KIND_LABEL: Record<string, string> = { master: 'Masters', transaction: 'Transactions' }

export default function CompanyBooks() {
  const t = useT()
  const { tenantId, tenants, isCentral } = useTenant()

  const options = useMemo<BooksCompany[]>(() => {
    const list = tenants.length > 0 ? tenants : []
    return list.map((tn) => ({
      id: String(tn.id),
      code: tn.code || String(tn.id),
      name: tn.name || tn.code || String(tn.id),
      type: (isParentCompany(tn) ? 'parent' : 'child') as 'parent' | 'child',
      parentId: tn.parentId ? String(tn.parentId) : undefined,
    }))
  }, [tenants])

  const parents = useMemo(() => options.filter((c) => c.type === 'parent'), [options])
  const activeCompany = options.find((c) => c.id === tenantId)
  const defaultParentId =
    activeCompany?.type === 'parent'
      ? activeCompany.id
      : activeCompany?.parentId || parents[0]?.id || ''

  const [mode, setMode] = useState<'single' | 'group'>('single')
  const [parentId, setParentId] = useState(defaultParentId)
  const [companyId, setCompanyId] = useState(tenantId || activeCompany?.id || '')
  const [childIds, setChildIds] = useState<string[]>([])
  const [bookSlugs, setBookSlugs] = useState<string[]>([...ENTITY_REGISTRY].map((e) => e.slug))

  useEffect(() => {
    if (!parentId && defaultParentId) setParentId(defaultParentId)
  }, [defaultParentId, parentId])

  useEffect(() => {
    if (!companyId && tenantId) setCompanyId(tenantId)
  }, [companyId, tenantId])

  const childrenOfParent = useMemo(
    () =>
      options.filter(
        (c) => c.type === 'child' && (!parentId || String(c.parentId ?? '') === String(parentId)),
      ),
    [options, parentId],
  )

  useEffect(() => {
    // Default the group selection to "every child of the chosen parent".
    if (childIds.length === 0 && childrenOfParent.length > 0) {
      setChildIds(childrenOfParent.map((c) => c.id))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childrenOfParent])

  const selectedCompanies = useMemo<BooksCompany[]>(() => {
    if (!isCentral) {
      return options.filter((c) => c.id === tenantId)
    }
    if (mode === 'single') {
      const one = options.find((c) => c.id === companyId)
      return one ? [one] : []
    }
    const parent = options.find((c) => c.id === parentId)
    const children = childrenOfParent.filter((c) => childIds.includes(c.id))
    return [...(parent ? [parent] : []), ...children]
  }, [options, isCentral, tenantId, mode, companyId, parentId, childrenOfParent, childIds])

  const effectiveBooks = useMemo(() => resolveBooks(bookSlugs), [bookSlugs])
  const autoAdded = effectiveBooks.length - bookSlugs.length

  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState('')

  const [parsed, setParsed] = useState<ParsedCompanyBooks | null>(null)
  const [plan, setPlan] = useState<CompanyBooksPlan | null>(null)
  const [planning, setPlanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importNote, setImportNote] = useState('')
  const [summary, setSummary] = useState<CompanyBooksImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const canExport = selectedCompanies.length > 0 && effectiveBooks.length > 0 && !exporting

  const doExport = async () => {
    if (!canExport) return
    setExporting(true)
    setExportNote(t('companyBooks.exportStarting', 'Reading the books…'))
    try {
      const books = effectiveBooks
      const docsByCompany = await collectCompanyDocs(selectedCompanies, books, (done, total, label) => {
        setExportNote(
          label
            ? `${t('companyBooks.exportReading', 'Reading')} ${label} (${done}/${total})`
            : t('companyBooks.exportBuilding', 'Building the workbook…'),
        )
      })
      setExportNote(t('companyBooks.exportBuilding', 'Building the workbook…'))
      const opts: CompanyBooksOptions = {
        books: books.map((b) => b.slug),
        groupName: selectedCompanies.length > 1
          ? options.find((c) => c.id === parentId)?.name
          : selectedCompanies[0].name,
      }
      const blob = await buildCompanyBooksWorkbook(selectedCompanies, docsByCompany, opts)
      const label =
        selectedCompanies.length === 1
          ? selectedCompanies[0].code
          : options.find((c) => c.id === parentId)?.code || 'group'
      const filename = `books_${label}_${new Date().toISOString().slice(0, 10)}.xlsx`
      downloadBlob(filename, blob)
      pushToast(
        'success',
        t('companyBooks.exportDone', 'Workbook ready'),
        t(
          'companyBooks.exportDoneDetail',
          '{companies} companies · {sheets} sheets · {filename}',
        )
          .replace('{companies}', String(selectedCompanies.length))
          .replace('{sheets}', String(selectedCompanies.length * books.length + 2))
          .replace('{filename}', filename),
      )
      setExportNote('')
    } catch (err) {
      pushToast(
        'error',
        t('companyBooks.exportFailed', 'Export failed'),
        err instanceof Error ? err.message : String(err),
      )
      setExportNote('')
    } finally {
      setExporting(false)
    }
  }

  const handleFile = async (file: File) => {
    setSummary(null)
    setPlanning(true)
    setParsed(null)
    setPlan(null)
    try {
      const read = await parseCompanyBooks(file)
      setParsed(read)
      if (read.groups.length === 0) {
        pushToast(
          'error',
          t('companyBooks.importEmpty', 'Nothing to import'),
          t('companyBooks.importEmptyDetail', 'No company sheets were found in this workbook.'),
        )
        return
      }
      const planned = await planCompanyImports(read, options, {
        fallbackCompanyId: selectedCompanies.length === 1 ? selectedCompanies[0].id : undefined,
        onProgress: (label) => setImportNote(`${t('companyBooks.importChecking', 'Checking')} ${label}`),
      })
      setPlan(planned)
      if (planned.skippedGroups > 0) {
        pushToast(
          'warning',
          t('companyBooks.importUnmatched', 'Some companies were skipped'),
          t(
            'companyBooks.importUnmatchedDetail',
            '{n} sheet groups belong to companies that do not exist here.',
          ).replace('{n}', String(planned.skippedGroups)),
        )
      }
    } catch (err) {
      pushToast(
        'error',
        t('companyBooks.importReadFailed', 'Could not read the file'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setPlanning(false)
      setImportNote('')
    }
  }

  const doImport = async () => {
    if (!plan || importing) return
    setImporting(true)
    try {
      const result = await importCompanyBooks(plan, {
        onProgress: (label) => setImportNote(`${t('companyBooks.importWriting', 'Writing')} ${label}`),
      })
      setSummary(result)
      setParsed(null)
      setPlan(null)
      if (result.errors.length === 0) {
        pushToast(
          'success',
          t('companyBooks.importDone', 'Import complete'),
          t('companyBooks.importDoneDetail', '{created} rows created · {skipped} duplicates skipped')
            .replace('{created}', String(result.created))
            .replace('{skipped}', String(result.skipped)),
        )
      } else {
        pushToast(
          'error',
          t('companyBooks.importPartial', 'Import finished with errors'),
          result.errors[0],
        )
      }
    } catch (err) {
      pushToast(
        'error',
        t('companyBooks.importFailed', 'Import failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setImporting(false)
      setImportNote('')
    }
  }

  const toggleBook = (slug: string) => {
    setBookSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    )
  }

  const groupedBooks = useMemo(() => {
    const byKind = new Map<string, EntityExcelConfig[]>()
    for (const book of ENTITY_REGISTRY) {
      const kind = book.kind || 'master'
      byKind.set(kind, [...(byKind.get(kind) ?? []), book])
    }
    return [...byKind.entries()]
  }, [])

  return (
    <div className="w-full py-4">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-800">
          <FileSpreadsheet size={20} className="text-slate-400" />
          {t('companyBooks.title', 'Company Books')}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {t(
            'companyBooks.subtitle',
            t('companyBooks.exportDesc', 'Export a parent company or its child companies as one linked Excel workbook, and import it back into the company each sheet belongs to.'),
          )}
        </p>
      </div>

      {/* ── Scope ───────────────────────────────────────────── */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-indigo-50 p-3 text-indigo-600">
            <Building2 size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">
              {t('companyBooks.scope', 'Which company’s books?')}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t(
                'companyBooks.scopeHint',
                t('companyBooks.pickScopeDesc', 'Pick one company, or the parent plus its children to get one workbook with a book per company.'),
              )}
            </p>
          </div>
        </div>

        {options.length === 0 ? (
          <div className="mt-4 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle size={15} />
            {t('companyBooks.noCompanies', 'No company is available for this user.')}
          </div>
        ) : (
          <>
            {isCentral && (
              <div className="mt-4 inline-flex rounded-lg border border-slate-300 p-0.5">
                {(['single', 'group'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      mode === m ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {m === 'single'
                      ? t('companyBooks.modeSingle', 'Single company')
                      : t('companyBooks.modeGroup', 'Parent + children')}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {mode === 'group' || !isCentral ? (
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    {t('companyBooks.parentCompany', 'Parent company')}
                  </label>
                  <select
                    value={parentId}
                    onChange={(e) => {
                      setParentId(e.target.value)
                      setChildIds([])
                    }}
                    className="mt-1 h-9 w-full rounded border border-slate-300 px-2 text-sm"
                  >
                    {parents.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {mode === 'single' && (
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    {t('companyBooks.childCompany', 'Company')}
                  </label>
                  <select
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className="mt-1 h-9 w-full rounded border border-slate-300 px-2 text-sm"
                  >
                    {options.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code}){c.type === 'parent' ? ' · parent' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {mode === 'group' && (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-600">
                  {t('companyBooks.children', 'Child companies')}
                </p>
                {childrenOfParent.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-500">
                    {t('companyBooks.noChildren', 'This parent has no child companies.')}
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {childrenOfParent.map((c) => {
                      const on = childIds.includes(c.id)
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setChildIds((prev) =>
                              prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                            )
                          }
                          className={`rounded-full border px-3 py-1 text-xs font-medium ${
                            on
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                              : 'border-slate-300 bg-white text-slate-500'
                          }`}
                        >
                          {on ? '✓ ' : ''}
                          {c.name} ({c.code})
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Books */}
            <div className="mt-4">
              <p className="text-xs font-semibold text-slate-600">
                {t('companyBooks.books', 'Books to include')}
              </p>
              <div className="mt-2 space-y-2">
                {groupedBooks.map(([kind, books]) => (
                  <div key={kind} className="flex flex-wrap items-center gap-2">
                    <span className="w-24 text-[11px] uppercase tracking-wide text-slate-400">
                      {KIND_LABEL[kind] || kind}
                    </span>
                    {books.map((book) => {
                      const on = bookSlugs.includes(book.slug)
                      return (
                        <button
                          key={book.slug}
                          type="button"
                          onClick={() => toggleBook(book.slug)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                            on
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              : 'border-slate-300 bg-white text-slate-500'
                          }`}
                        >
                          {on ? '✓ ' : ''}
                          {book.sheetName}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                {t(
                  'companyBooks.booksHint',
                  t('companyBooks.referencedBooksNote', 'Referenced books are added automatically so sheet links never break.'),
                )}
                {autoAdded > 0 ? ` (${autoAdded} ${t('companyBooks.booksAdded', 'added')})` : ''}
              </p>
            </div>

            <p className="mt-3 text-xs text-slate-500">
              {selectedCompanies.length} {t('companyBooks.companiesSelected', 'companies')} ×{' '}
              {effectiveBooks.length} {t('companyBooks.booksSelected', 'books')} →{' '}
              <span className="font-medium text-slate-700">
                {selectedCompanies.length * effectiveBooks.length + 2}
              </span>{' '}
              {t('companyBooks.sheets', 'sheets')}
            </p>
          </>
        )}
      </section>

      {/* ── Export ──────────────────────────────────────────── */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-emerald-50 p-3 text-emerald-600">
            <Download size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">
              {t('companyBooks.exportTitle', 'Export the books')}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t(
                'companyBooks.exportHint',
                'One .xlsx: a summary sheet with live formulas, then "<code> · <book>" sheets for every company. Formulas calculate when the file opens. Nothing is posted or changed.',
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void doExport()}
            disabled={!canExport}
            className="inline-flex items-center gap-2 rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            {exporting
              ? t('companyBooks.exporting', 'Exporting…')
              : t('companyBooks.exportCta', 'Export all books (.xlsx)')}
          </button>
          {exportNote && <span className="text-xs text-slate-500">{exportNote}</span>}
        </div>
      </section>

      {/* ── Import ──────────────────────────────────────────── */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-sky-50 p-3 text-sky-600">
            <Upload size={20} />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-800">
              {t('companyBooks.importTitle', 'Import books')}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t(
                'companyBooks.importHint',
                t('companyBooks.importDesc', 'Upload a workbook produced here. Each sheet group is written into its own company, masters before transactions, duplicates skipped.'),
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Upload size={14} />
            {t('companyBooks.importChoose', 'Choose .xlsx')}
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) await handleFile(file)
              }}
            />
          </label>
          {planning && <span className="text-xs text-slate-500">{importNote || t('companyBooks.importReading', 'Reading…')}</span>}
          {importing && <span className="text-xs text-slate-500">{importNote || t('companyBooks.importWriting', 'Writing')}</span>}
        </div>

        {plan && (
          <div className="mt-4 rounded-lg border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-xs font-semibold text-slate-600">
                {t('companyBooks.importPreview', 'Import preview')}
                {parsed?.format === 'group'
                  ? ` · ${t('companyBooks.groupFile', 'group workbook')}`
                  : ` · ${t('companyBooks.singleFile', 'single-company workbook')}`}
              </p>
              <p className="text-xs text-slate-500">
                {plan.create} {t('companyBooks.toCreate', 'to create')} · {plan.skip}{' '}
                {t('companyBooks.toSkip', 'duplicates')}
              </p>
            </div>
            <div className="divide-y divide-slate-100">
              {plan.groups.map((group) => (
                <div key={group.fileCompanyCode || group.fileCompanyName || 'group'} className="px-3 py-2">
                  <p className="text-xs font-medium text-slate-700">
                    {group.matched ? (
                      <CheckCircle2 size={12} className="mr-1 inline text-emerald-500" />
                    ) : (
                      <AlertTriangle size={12} className="mr-1 inline text-amber-500" />
                    )}
                    {group.fileCompanyName || group.fileCompanyCode || '—'}
                    {group.fileCompanyCode ? ` (${group.fileCompanyCode})` : ''}
                    {group.matched ? ` → ${group.targetLabel}` : ` — ${group.note || ''}`}
                  </p>
                  {group.books.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {group.books.map((book) => (
                        <span key={book.slug} className="text-[11px] text-slate-500">
                          {book.label}: {book.create} {t('companyBooks.createShort', 'new')} /{' '}
                          {book.skip} {t('companyBooks.skipShort', 'dup')}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3 border-t border-slate-200 bg-slate-50 px-3 py-2">
              <button
                type="button"
                onClick={() => void doImport()}
                disabled={importing || plan.create === 0}
                className="inline-flex items-center gap-2 rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-50"
              >
                {importing ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                {importing
                  ? t('companyBooks.importing', 'Importing…')
                  : t('companyBooks.importCta', 'Import {n} rows')
                      .replace('{n}', String(plan.create))}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlan(null)
                  setParsed(null)
                }}
                disabled={importing}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          </div>
        )}

        {summary && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <p className="text-sm font-medium text-emerald-800">
              {t('companyBooks.importSummary', '{created} rows created · {skipped} skipped')
                .replace('{created}', String(summary.created))
                .replace('{skipped}', String(summary.skipped))}
            </p>
            {summary.groups.map((group) => (
              <p key={group.targetId} className="mt-1 text-xs text-emerald-700">
                {group.targetLabel}: {group.created} {t('companyBooks.createdShort', 'created')}
                {group.errors.length > 0 ? ` · ${group.errors.length} ${t('companyBooks.errorsShort', 'errors')}` : ''}
              </p>
            ))}
            {summary.errors.length > 0 && (
              <ul className="mt-2 space-y-1">
                {summary.errors.slice(0, 5).map((err, i) => (
                  <li key={i} className="text-xs text-red-700">
                    {err}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
