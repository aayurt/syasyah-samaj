import NepaliDateInput from '../components/NepaliDateInput'
import { todayAD } from '../lib/nepaliDate'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { Download, Plus, Trash2 } from 'lucide-react'
import { api, fmt, list, useSyncState } from '../lib/api'
import { focusCell, handleGridKeyDown } from '../lib/gridNav'
import { downloadCsv } from '../lib/csv'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import ActionMenu from '../components/ActionMenu'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import { TableSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import BalanceBar from '../components/BalanceBar'
import { useCalendar } from '../lib/calendar'
import { useSearchParams } from 'react-router-dom'
import { useT } from '../lib/i18n'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useFiscalYear } from '../lib/fiscalYear'
import type { Account, Document, JournalEntry } from '../lib/types'
import VoucherViewModal from '../components/VoucherViewModal'
import { StatusPill } from './Dashboard'

interface LineDraft {
  key: string
  account: string
  debit: string
  credit: string
  memo: string
}

const emptyLine = (): LineDraft => ({
  key: crypto.randomUUID(),
  account: '',
  debit: '',
  credit: '',
  memo: '',
})

const emptyForm = {
  date: todayAD(),
  narration: '',
  lines: [emptyLine(), emptyLine()],
}

export default function Journal() {
  const { cacheVersion } = useSyncState()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const { selectedYear, activeYear } = useFiscalYear()
  const [entries, setEntries] = useState<JournalEntry[]>([])
  const [voucher, setVoucher] = useState<Document | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const t = useT()
  const { formatDate } = useCalendar()

  const load = async () => {
    setLoading(true)
    try {
      const [e, a] = await Promise.all([
        list<JournalEntry>('journal-entries', {
          sort: '-date',
          ...tenantQuery,
        }),
        list<Account>('gl-accounts', { depth: 0, sort: 'name', ...tenantQuery }),
      ])
      setEntries(e.docs)
      setAccounts(a.docs)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load journal')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [tenantId])

  const totals = useMemo(() => {
    let debit = 0
    let credit = 0
    for (const l of form.lines) {
      debit += parseFloat(l.debit) || 0
      credit += parseFloat(l.credit) || 0
    }
    return { debit, credit, diff: debit - credit }
  }, [form.lines])

  const setLine = (key: string, patch: Partial<LineDraft>) => {
    setForm((f) => ({
      ...f,
      lines: f.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))
  }

  // An entry needs at least 2 lines. Above that, remove the row. At 2 lines,
  // clear the row's data so the user can still empty it.
  const removeLine = (key: string) => {
    setForm((f) => ({
      ...f,
      lines:
        f.lines.length > 2
          ? f.lines.filter((l) => l.key !== key)
          : f.lines.map((l) =>
              l.key === key
                ? { ...l, account: '', debit: '', credit: '', memo: '' }
                : l,
            ),
    }))
  }

  // Keyboard grid nav: Enter in the last column appends a row and focuses its
  // first input on the next render (the row doesn't exist yet at keypress time).
  const pendingCell = useRef<[number, number] | null>(null)
  useEffect(() => {
    if (!pendingCell.current) return
    const [r, c] = pendingCell.current
    pendingCell.current = null
    focusCell(r, c)
  }, [form.lines])

  const appendLine = () => {
    setForm((f) => ({ ...f, lines: [...f.lines, emptyLine()] }))
    pendingCell.current = [form.lines.length, 0]
  }

  // Ctrl/Cmd+Enter triggers the primary action (Post when balanced, else draft).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return
      e.preventDefault()
      if (saving || selectedYear?.status === 'closed') return
      if (Math.abs(totals.diff) < 0.001) submit('posted')
      else submit('draft')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const submit = async (status: 'draft' | 'posted') => {
    if (status === 'draft' && Math.abs(totals.diff) >= 0.001) return
    if (status === 'posted' && Math.abs(totals.diff) >= 0.001) return
    const freezeDate = activeYear?.startDate ? String(activeYear.startDate).slice(0, 10) : null
    if (status === 'posted' && freezeDate && form.date && form.date < freezeDate) {
      setError(t('vouchers.freezeDateHint', 'Entries cannot be posted before the freeze date ({d}).').replace('{d}', freezeDate))
      return
    }
    setSaving(true)
    setError('')
    try {
      await api('/journal-entries', {
        method: 'POST',
        body: {
          date: form.date,
          narration: form.narration || undefined,
          status,
          ...(tenantId ? { tenant: tenantId } : {}),
          lines: form.lines.map((l) => ({
            account: Number(l.account),
            debit: l.debit ? parseFloat(l.debit) : undefined,
            credit: l.credit ? parseFloat(l.credit) : undefined,
            memo: l.memo || undefined,
          })),
        },
      })
      setForm({ ...emptyForm, date: form.date })
      setShowForm(false)
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save entry')
    }
    setSaving(false)
  }

  const openVoucher = async (docId: number | string | null | undefined) => {
    if (!docId) return
    try {
      const d = await api<Document>(`/documents/${docId}`, {
        query: { ...tenantQuery },
      })
      setVoucher(d)
    } catch {
      setError('Could not load the source transaction.')
    }
  }

  const voidEntry = async (id: number) => {
    if (!window.confirm('Void this posted entry? This cannot be undone.')) return
    try {
      await api(`/journal-entries/${id}`, {
        method: 'PATCH',
        body: { status: 'void' },
      })
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to void entry')
    }
  }

  const fyFrom = selectedYear?.startDate ? String(selectedYear.startDate).slice(0, 10) : ''
  const fyTo = selectedYear?.endDate ? String(selectedYear.endDate).slice(0, 10) : ''
  const filtered = entries.filter(
    (e) =>
      (!filter || e.status === filter) &&
      (!fyFrom || (e.date && e.date >= fyFrom)) &&
      (!fyTo || (e.date && e.date <= fyTo + 'T23:59:59')),
  )

  const entryLines = (e: JournalEntry) =>
    Array.isArray(e.lines) ? e.lines : []

  // Source voucher doc (populated object at depth 1, or bare id in older
  // cache rows). Returns { id, number } when resolvable.
  const srcDoc = (e: JournalEntry) =>
    e.referenceDoc && typeof e.referenceDoc === 'object'
      ? e.referenceDoc
      : null
  const entryNumber = (e: JournalEntry) =>
    srcDoc(e)?.number || e.docNumber || null
  const entryDocId = (e: JournalEntry) =>
    typeof e.referenceDoc === 'object'
      ? (e.referenceDoc as { id?: number } | null)?.id ?? null
      : (e.referenceDoc ?? null)

  const [searchParams, setSearchParams] = useSearchParams()
  const urlSortKey = searchParams.get('sort') || 'date'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'desc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback((_q: string, s: SortState) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (_q) params.set('q', _q); else params.delete('q')
      if (s.key && s.key !== 'date') params.set('sort', s.key); else params.delete('sort')
      if (s.key && s.dir !== 'desc') params.set('dir', s.dir); else params.delete('dir')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(filtered, {
    searchable: (e) => `${e.narration || ''} ${e.status} ${entryNumber(e) || ''}`,
    valueOf: (e, key) => {
      switch (key) {
        case 'debit':
          return entryLines(e).reduce((s, l) => s + (Number(l.debit) || 0), 0)
        case 'credit':
          return entryLines(e).reduce((s, l) => s + (Number(l.credit) || 0), 0)
        case 'docNumber':
          return entryNumber(e) || ''
        default:
          return (e as unknown as Record<string, unknown>)[key] as
            | string
            | number
            | undefined
      }
    },
    defaultSort: { key: 'date', dir: 'desc' },
    initialQuery: urlQuery,
    initialSort: { key: urlSortKey, dir: urlSortDir },
    onChange: syncToUrl,
  })

  return (
    <div className={`w-full ${showForm ? 'pb-24' : ''}`}>
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">{t('journal.title', 'Journal')}</h1>
        <div className="flex items-center gap-2">
          <LiquidButton
            onClick={() => downloadCsv('journal.csv', [t('journal.columnNumber'), t('journal.columnDate'), t('journal.columnNarration'), t('journal.columnDebit'), t('journal.columnCredit'), t('journal.columnStatus')],
              filtered.map((e) => {
                const lines = Array.isArray(e.lines) ? e.lines : []
                const debit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)
                const credit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0)
                return [entryNumber(e) || '', e.date, e.narration || '', debit, credit, e.status]
              }))
            }
            disabled={filtered.length === 0}
            variant="outline"
            size="sm"
          >
            <Download size={14} /> CSV
          </LiquidButton>
          <LiquidButton
            onClick={() => setShowForm((s) => !s)}
            variant="accent"
            size="sm"
          >
            <Plus size={14} />
            {t('common.add', 'New entry')}
          </LiquidButton>
        </div>
      </div>

      <div className="mt-2">
        <DataStatus />
      </div>

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {showForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit('draft')
          }}
          className="mt-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <NepaliDateInput
              label={t('vouchers.dateLabel', 'Date')}
              required
              value={form.date}
              onChange={(v) => setForm({ ...form, date: v })}
            />
            <label className="col-span-2 text-sm text-slate-700 md:col-span-3">
              {t('journal.columnNarration', 'Narration')}
              <input
                value={form.narration}
                onChange={(e) => setForm({ ...form, narration: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                placeholder={t('journal.searchPlaceholder', 'Search narration…')}
              />
            </label>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-2">{t('common.account', 'Account')}</th>
                  <th className="w-28 py-2 pr-2 text-right">{t('journal.columnDebit', 'Debit')}</th>
                  <th className="w-28 py-2 pr-2 text-right">{t('journal.columnCredit', 'Credit')}</th>
                  <th className="py-2 pr-2">{t('common.memo', 'Memo')}</th>
                  <th className="w-8 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {form.lines.map((l, lIdx) => (
                  <tr key={l.key}>
                    <td className="py-1.5 pr-2">
                      <select
                        required
                        value={l.account}
                        onChange={(e) =>
                          setLine(l.key, { account: e.target.value })
                        }
                        onKeyDown={(e) =>
                          handleGridKeyDown(e, {
                            row: lIdx,
                            col: 0,
                            rows: form.lines.length,
                            cols: 4,
                            onAppendRow: appendLine,
                          })
                        }
                        data-grid-cell={`${lIdx}:0`}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
                      >
                        <option value="">{t('vouchers.selectAccount', '— select account —')}</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code ? `${a.code} · ` : ''}
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={l.debit}
                        onChange={(e) =>
                          setLine(l.key, {
                            debit: e.target.value,
                            credit: l.credit ? '' : l.credit,
                          })
                        }
                        onKeyDown={(e) =>
                          handleGridKeyDown(e, {
                            row: lIdx,
                            col: 1,
                            rows: form.lines.length,
                            cols: 4,
                            onAppendRow: appendLine,
                          })
                        }
                        data-grid-cell={`${lIdx}:1`}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono outline-none focus:border-slate-500"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={l.credit}
                        onChange={(e) =>
                          setLine(l.key, {
                            credit: e.target.value,
                            debit: l.debit ? '' : l.debit,
                          })
                        }
                        onKeyDown={(e) =>
                          handleGridKeyDown(e, {
                            row: lIdx,
                            col: 2,
                            rows: form.lines.length,
                            cols: 4,
                            onAppendRow: appendLine,
                          })
                        }
                        data-grid-cell={`${lIdx}:2`}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono outline-none focus:border-slate-500"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        value={l.memo}
                        onChange={(e) => setLine(l.key, { memo: e.target.value })}
                        onKeyDown={(e) =>
                          handleGridKeyDown(e, {
                            row: lIdx,
                            col: 3,
                            rows: form.lines.length,
                            cols: 4,
                            onAppendRow: appendLine,
                          })
                        }
                        data-grid-cell={`${lIdx}:3`}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
                      />
                    </td>
                    <td className="py-1.5">
                      <button
                        type="button"
                        onClick={() => removeLine(l.key)}
                        className="text-slate-400 hover:text-red-600"
                        aria-label={t('common.delete', 'Remove')}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-100">
                  <td className="py-2 pr-2 text-xs uppercase tracking-wide text-slate-500">
                    {t('vouchers.totals', 'Totals')}
                  </td>
                  <td className="py-2 pr-2 text-right font-mono text-slate-800">
                    {fmt(totals.debit)}
                  </td>
                  <td className="py-2 pr-2 text-right font-mono text-slate-800">
                    {fmt(totals.credit)}
                  </td>
                  <td
                    className={`py-2 pl-4 text-xs font-medium ${Math.abs(totals.diff) < 0.001
                        ? 'text-emerald-600'
                        : 'text-red-600'
                      }`}
                  >
                    {Math.abs(totals.diff) < 0.001
                      ? t('vouchers.balanced', '✓ balanced')
                      : `${t('vouchers.difference', 'difference')} ${fmt(totals.diff)}`}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="mt-2">
            <button
              type="button"
              onClick={() =>
                setForm((f) => ({ ...f, lines: [...f.lines, emptyLine()] }))
              }
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              {t('vouchers.addLine', 'Add line')}
            </button>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => submit('draft')}
              disabled={saving || Math.abs(totals.diff) >= 0.001 || selectedYear?.status === 'closed'}
              className="rounded border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {saving ? t('msg.saving', 'Saving…') : t('vouchers.saveDraft', 'Save draft')}
            </button>
            <button
              type="button"
              onClick={() => submit('posted')}
              disabled={saving || Math.abs(totals.diff) >= 0.001 || selectedYear?.status === 'closed'}
              className="rounded bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
              title={
                Math.abs(totals.diff) >= 0.001
                  ? t('journal.title', 'Journal')
                  : t('vouchers.post', 'Post')
              }
            >
              {t('vouchers.post', 'Post')}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded border border-slate-300 px-4 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        </form>
      )}

      {loading && entries.length === 0 ? (
        <TableSkeleton />
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase tracking-wide text-slate-500">
                {t('common.filter', 'Filter')}
              </span>
              {['', 'draft', 'posted', 'void'].map((s) => (
                <button
                  key={s}
                  onClick={() => setFilter(s)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${filter === s
                      ? 'bg-crimson-600 text-white'
                      : 'border border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                >
                  {s === '' ? t('common.all', 'All') : s === 'draft' ? t('status.draft', 'Draft') : s === 'posted' ? t('status.posted', 'Posted') : s === 'void' ? t('status.void', 'Void') : s}
                </button>
              ))}
            </div>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('journal.searchPlaceholder', 'Search narration…')}
            />
          </div>

          <div className="mt-3 rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                  <SortableTh label={t('journal.columnNumber', 'Number')} sortKey="docNumber" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('journal.columnDate', 'Date')} sortKey="date" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('journal.columnNarration', 'Narration')} sortKey="narration" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('journal.columnDebit', 'Debit')} sortKey="debit" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('journal.columnCredit', 'Credit')} sortKey="credit" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('journal.columnStatus', 'Status')} sortKey="status" sort={sort} onSort={toggleSort} />
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                      {t('journal.noEntries', 'No journal entries yet.')}
                    </td>
                  </tr>
                )}
                {visible.map((e) => {
                  // Guard against stale cached rows that lack the `lines` array
                  // (e.g. ledger rows cached before the read-cache was scoped to
                  // plain collection lists) — render zeros instead of crashing.
                  const lines = Array.isArray(e.lines) ? e.lines : []
                  const debit = lines.reduce(
                    (s, l) => s + (Number(l.debit) || 0),
                    0,
                  )
                  const credit = lines.reduce(
                    (s, l) => s + (Number(l.credit) || 0),
                    0,
                  )
                  return (
                    <tr key={e.id} className="border-b border-slate-50">
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">
                        {entryNumber(e) ? (
                          <button
                            type="button"
                            onClick={() => openVoucher(entryDocId(e))}
                            className="text-blue-600 hover:underline"
                            title={t('common.openSourceTx', 'Open source transaction')}
                          >
                            {entryNumber(e)}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {formatDate(e.date)}
                      </td>
                      <td className="px-4 py-2 text-slate-800">
                        {e.narration || '—'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700">
                        {fmt(debit)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700">
                        {fmt(credit)}
                      </td>
                      <td className="px-4 py-2">
                        <StatusPill status={e.status} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        {e.status === 'posted' && (
                          <ActionMenu
                            items={[
                              {
                                label: t('status.void', 'Void'),
                                danger: true,
                                onClick: () => voidEntry(e.id),
                              },
                            ]}
                          />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <VoucherViewModal voucher={voucher} onClose={() => setVoucher(null)} />

      {/* ── Sticky balance bar (while the entry form is open) ── */}
      {showForm && (
        <BalanceBar
          debit={totals.debit}
          credit={totals.credit}
          actions={
            <>
              <LiquidButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() => submit('draft')}
                disabled={saving || Math.abs(totals.diff) >= 0.001 || selectedYear?.status === 'closed'}
                title={
                  Math.abs(totals.diff) >= 0.001
                    ? t('vouchers.unbalancedHint', 'Debit and credit must match before saving')
                    : undefined
                }
              >
                {saving ? t('msg.saving', 'Saving…') : t('vouchers.saveDraft', 'Save draft')}
              </LiquidButton>
              <LiquidButton
                type="button"
                variant="primary"
                size="sm"
                onClick={() => submit('posted')}
                disabled={saving || Math.abs(totals.diff) >= 0.001 || selectedYear?.status === 'closed'}
                title={
                  Math.abs(totals.diff) >= 0.001
                    ? t('vouchers.unbalancedHint', 'Debit and credit must match before saving')
                    : undefined
                }
                className="!bg-emerald-600 hover:!bg-emerald-700 !border-emerald-600"
              >
                {saving ? t('vouchers.posting', 'Posting…') : t('vouchers.savePost', 'Save & post')}
              </LiquidButton>
            </>
          }
        />
      )}
    </div>
  )
}
