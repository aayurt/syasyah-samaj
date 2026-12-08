import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, Pause, Play, Plus, Trash2, Zap } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useCalendar } from '../lib/calendar'
import { todayAD } from '../lib/nepaliDate'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import type { RecurringSchedule, RecurringFrequency, RecurringStatus, DocType, Party } from '../lib/types'
import { useSortSearch } from '../lib/useSortSearch'
import Drawer from '../components/Drawer'
import SearchBox from '../components/SearchBox'
import SearchSelect from '../components/SearchSelect'
import SortableTh from '../components/SortableTh'

const FREQ_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Bi-weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
]

const DOCTYPES: { value: DocType; label: string }[] = [
  { value: 'sales-invoice', label: 'Sales Invoice' },
  { value: 'purchase-invoice', label: 'Purchase Invoice' },
  { value: 'membership-receipt', label: 'Membership Receipt' },
  { value: 'donation-receipt', label: 'Donation Receipt' },
]

/** Sort rank for frequencies (shortest cycle first) rather than alphabetical. */
const FREQ_ORDER: Record<RecurringFrequency, number> = {
  weekly: 1,
  biweekly: 2,
  monthly: 3,
  quarterly: 4,
  yearly: 5,
}

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-700',
  paused: 'bg-amber-100 text-amber-700',
  completed: 'bg-slate-100 text-slate-500',
}

const today = todayAD

type LineDraft = { description: string; qty: string; rate: string; item?: string }

export default function RecurringBilling() {
  const tenantQuery = useTenantQuery()
  const { tenantId } = useTenant()
  const t = useT()
  const { formatDate } = useCalendar()

  // ── Schedule list ──────────────────────────────────────────────
  const [schedules, setSchedules] = useState<RecurringSchedule[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api<{ docs: RecurringSchedule[] }>(
        '/recurring-schedules',
        { query: { limit: 500, depth: 1, sort: '-nextRunDate', ...tenantQuery } },
      )
      setSchedules(res.docs || [])
    } catch {
      /* offline */
    } finally {
      setLoading(false)
    }
  }, [tenantQuery])
  useEffect(() => { load() }, [load])

  // ── Parties (for the form) ─────────────────────────────────────
  const [parties, setParties] = useState<Party[]>([])
  useEffect(() => {
    api<{ docs: Party[] }>('/parties', { query: { limit: 500, sort: 'name', ...tenantQuery } })
      .then((r) => setParties(r.docs || []))
      .catch(() => { })
  }, [tenantQuery])

  // ── Create form ────────────────────────────────────────────────
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [docType, setDocType] = useState<DocType>('sales-invoice')
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly')
  const [dayOfMonth, setDayOfMonth] = useState('1')
  const [partyId, setPartyId] = useState('')
  const [taxRate, setTaxRate] = useState('')
  const [narration, setNarration] = useState('')
  const [startDate, setStartDate] = useState(today())
  const [endDate, setEndDate] = useState('')
  const [lines, setLines] = useState<LineDraft[]>([{ description: '', qty: '1', rate: '' }])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const addLine = () => setLines([...lines, { description: '', qty: '1', rate: '' }])
  const removeLine = (i: number) => setLines(lines.filter((_, idx) => idx !== i))
  const updateLine = (i: number, field: keyof LineDraft, val: string) => {
    const next = [...lines]
    next[i] = { ...next[i], [field]: val }
    setLines(next)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!name.trim()) { setError('Name is required.'); return }
    if (!partyId) { setError('Select a party.'); return }
    if (lines.some((l) => !l.description.trim() || !Number(l.rate))) {
      setError('Each line needs a description and rate.'); return
    }
    setSubmitting(true)
    try {
      const body = {
        // The schedule must belong to the company that owns it: the run
        // endpoint resolves its fiscal year and stamps every generated
        // document with this tenant, so a null tenant breaks generation.
        tenant: tenantId ?? undefined,
        name: name.trim(),
        docType,
        frequency,
        dayOfMonth: dayOfMonth ? Number(dayOfMonth) : undefined,
        party: Number(partyId),
        taxRate: taxRate ? Number(taxRate) : 0,
        narration: narration || undefined,
        startDate,
        endDate: endDate || undefined,
        nextRunDate: startDate,
        lines: lines.map((l) => ({
          description: l.description.trim(),
          qty: Number(l.qty) || 1,
          rate: Number(l.rate),
          amount: (Number(l.qty) || 1) * Number(l.rate),
        })),
      }
      await api('/recurring-schedules', { method: 'POST', body })
      pushToast('success', 'Schedule created', `${name} — ${frequency}`)
      setShowForm(false)
      resetForm()
      load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed')
    } finally {
      setSubmitting(false)
    }
  }

  const resetForm = () => {
    setName(''); setDocType('sales-invoice'); setFrequency('monthly')
    setDayOfMonth('1'); setPartyId(''); setTaxRate(''); setNarration('')
    setStartDate(today()); setEndDate(''); setLines([{ description: '', qty: '1', rate: '' }])
  }

  // ── Actions ────────────────────────────────────────────────────
  const handleRunNow = async (id: string) => {
    setRunning(id)
    try {
      const res = await api<{ docId: number; number: string; grossTotal: number }>(
        `recurring-schedules/${id}/run-now`,
        { method: 'POST' },
      )
      pushToast('success', 'Invoice generated', `${res.number} — ${fmt(res.grossTotal)}`)
      load()
    } catch (err) {
      pushToast('error', 'Generation failed', err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(null)
    }
  }

  const handleToggle = async (id: string, currentStatus: string) => {
    const newStatus = currentStatus === 'active' ? 'paused' : 'active'
    try {
      await api(`/recurring-schedules/${id}`, {
        method: 'PATCH',
        body: { status: newStatus },
      })
      pushToast('info', `Schedule ${newStatus}`, '')
      load()
    } catch (err) {
      pushToast('error', 'Failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDelete = async (id: string, scheduleName: string) => {
    if (!confirm(`Delete schedule "${scheduleName}"? This cannot be undone.`)) return
    try {
      await api(`/recurring-schedules/${id}`, { method: 'DELETE' })
      pushToast('info', 'Deleted', scheduleName)
      load()
    } catch (err) {
      pushToast('error', 'Failed', err instanceof Error ? err.message : String(err))
    }
  }

  const partyName = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of parties) m.set(String(p.id), p.name)
    return (id: number | string) => m.get(String(id)) || `#${id}`
  }, [parties])

  // ── Search / status filter / column sort ───────────────────────
  const [statusFilter, setStatusFilter] = useState<'all' | RecurringStatus>('all')

  const partyLabel = (s: RecurringSchedule) =>
    s.party ? partyName(typeof s.party === 'object' ? s.party.id : s.party) : ''

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<RecurringSchedule>(schedules, {
    searchable: (s) =>
      [
        s.name,
        partyLabel(s),
        s.narration ?? '',
        ...(s.lines || []).map((l) => l.description),
      ].join(' '),
    valueOf: (s, key) => {
      switch (key) {
        case 'name': return s.name
        case 'docType': return DOCTYPES.find((d) => d.value === s.docType)?.label ?? s.docType
        case 'party': return partyLabel(s)
        case 'frequency': return FREQ_ORDER[s.frequency] ?? 0
        case 'nextRunDate': return s.nextRunDate
        case 'generatedCount': return Number(s.generatedCount) || 0
        case 'status': return s.status
        default: return ''
      }
    },
    defaultSort: { key: 'nextRunDate', dir: 'asc' },
  })

  const filtered = useMemo(
    () => (statusFilter === 'all' ? visible : visible.filter((s) => s.status === statusFilter)),
    [visible, statusFilter],
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-800">
          <CalendarClock size={18} className="mr-1.5 inline text-slate-400" />
          {t('recurringBilling.title', 'Recurring Billing')}
        </h1>
        <div className="flex items-center gap-2">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t('recurringBilling.searchPlaceholder', 'Search schedule or party…')}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | RecurringStatus)}
            aria-label={t('recurringBilling.filterStatus', 'Filter by status')}
            className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-50 focus:border-crimson-500 focus:outline-none"
          >
            <option value="all">{t('recurringBilling.filterAll', 'All statuses')}</option>
            <option value="active">{t('status.active', 'Active')}</option>
            <option value="paused">{t('recurringBilling.paused', 'Paused')}</option>
            <option value="completed">{t('recurringBilling.completed', 'Completed')}</option>
          </select>
          <button
            onClick={() => { setShowForm(true); resetForm(); setError('') }}
            className="flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
          >
            <Plus size={14} />
            {t('recurringBilling.newScheduleBtn', 'New Schedule')}
          </button>
        </div>
      </div>

      {/* ── Create form ────────────────────────────────────── */}
      <Drawer
        isOpen={showForm}
        onClose={() => { setShowForm(false); resetForm(); setError('') }}
        width="wide"
        title={t('recurringBilling.formTitle', 'New Recurring Schedule')}
        subtitle={t('recurringBilling.formSubtitle', 'Create a template that auto-generates invoices on a schedule.')}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.scheduleName', 'Schedule Name')}</label>
              <input
                value={name} onChange={(e) => setName(e.target.value)}
                placeholder={t('recurringBilling.scheduleNamePlaceholder', 'e.g. Monthly office rent')}
                className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.documentType', 'Document Type')}</label>
              <SearchSelect
                value={docType}
                onChange={(v) => setDocType(v as DocType)}
                options={DOCTYPES.map((d) => ({ value: d.value, label: d.label }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.frequencyLabel', 'Frequency')}</label>
              <SearchSelect
                value={frequency}
                onChange={(v) => setFrequency(v as RecurringFrequency)}
                options={FREQ_OPTIONS.map((f) => ({ value: f.value, label: f.label }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.dayOfMonth', 'Day of Month')}</label>
              <input type="number" min={1} max={31} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)}
                className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('vouchers.columnParty', 'Party')}</label>
              <SearchSelect
                value={partyId}
                onChange={setPartyId}
                placeholder={t('recurringBilling.selectParty', 'Select party…')}
                options={parties.map((p) => ({ value: p.id, label: p.name }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.startDate', 'Start Date')}</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)}
                className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.endDate', 'End Date')} ({t('common.optional', 'optional')})</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)}
                className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">{t('recurringBilling.taxRatePercent', 'Tax Rate %')}</label>
              <input type="number" min={0} max={100} step={0.1} value={taxRate} onChange={(e) => setTaxRate(e.target.value)}
                placeholder="0" className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500" />
            </div>
          </div>

          {/* Line items */}
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-500">{t('recurringBilling.templateLines', 'Template Lines')}</label>
              <button type="button" onClick={addLine}
                className="text-xs text-crimson-600 hover:underline">{t('vouchers.addLine', 'Add line')}</button>
            </div>
            <div className="space-y-2">
              {lines.map((line, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2 last:border-0 last:pb-0 sm:flex-nowrap sm:border-0 sm:pb-0">
                  <input value={line.description} onChange={(e) => updateLine(i, 'description', e.target.value)}
                    placeholder={t('vouchers.description', 'Description')} className="min-w-0 basis-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 sm:flex-1 sm:basis-auto" />
                  <input type="number" min={1} value={line.qty} onChange={(e) => updateLine(i, 'qty', e.target.value)}
                    aria-label={t('recurringBilling.quantity', 'Quantity')}
                    className="w-16 shrink-0 rounded border border-slate-300 px-2 py-2 text-right text-sm outline-none focus:border-crimson-500" />
                  <input type="number" min={0} step={0.01} value={line.rate} onChange={(e) => updateLine(i, 'rate', e.target.value)}
                    placeholder={t('vouchers.rate', 'Rate')} aria-label={t('vouchers.rate', 'Rate')}
                    className="w-20 shrink-0 rounded border border-slate-300 px-2 py-2 text-right text-sm outline-none focus:border-crimson-500 sm:w-24" />
                  <span className="min-w-0 flex-1 text-right text-sm font-mono text-slate-600 sm:w-24 sm:flex-none">
                    {fmt((Number(line.qty) || 1) * Number(line.rate || 0))}
                  </span>
                  {lines.length > 1 && (
                    <button type="button" onClick={() => removeLine(i)} aria-label={t('vouchers.removeLine', 'Remove line')} className="shrink-0 text-slate-400 hover:text-red-500">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-3">
            <label className="mb-1 block text-xs font-medium text-slate-500">{t('journal.columnNarration', 'Narration')}</label>
            <input value={narration} onChange={(e) => setNarration(e.target.value)}
              placeholder={t('transfers.narrationPlaceholder', 'Optional note…')}
              className="h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500" />
          </div>

          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:gap-3">
            <button type="submit" disabled={submitting}
              className="inline-flex h-[42px] w-full items-center justify-center gap-1.5 rounded bg-crimson-600 px-4 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50 sm:w-auto">
              {submitting ? t('recurringBilling.creating', 'Creating…') : t('recurringBilling.createScheduleBtn', 'Create Schedule')}
            </button>
            <button type="button" onClick={() => { setShowForm(false); resetForm(); setError('') }}
              className="inline-flex h-[42px] w-full items-center justify-center rounded border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-800 sm:w-auto sm:border-0 sm:bg-transparent sm:px-1 sm:text-slate-500 sm:hover:bg-transparent">
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        </form>
      </Drawer>

      {/* ── Schedule list ──────────────────────────────────── */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-sm text-slate-500">
          {t('recurringBilling.schedules', 'Schedules')}{loading ? '' : ` (${filtered.length})`}
        </div>
        {loading && schedules.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-400">{t('common.loading', 'Loading…')}</p>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <CalendarClock size={32} className="mx-auto mb-2 text-slate-300" />
            {query.trim() || statusFilter !== 'all' ? (
              <p className="text-sm text-slate-400">
                {t('recurringBilling.noSchedulesMatch', 'No schedules match your search.')}
              </p>
            ) : (
              <>
                <p className="text-sm text-slate-400">{t('recurringBilling.noSchedules', 'No recurring schedules yet.')}</p>
                <p className="mt-1 text-xs text-slate-400">
                  {t('recurringBilling.noSchedulesHint', 'Create one to auto-generate invoices on a schedule.')}
                </p>
              </>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <SortableTh label={t('common.name', 'Name')} sortKey="name" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('common.type', 'Type')} sortKey="docType" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('vouchers.columnParty', 'Party')} sortKey="party" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('recurringBilling.frequency', 'Frequency')} sortKey="frequency" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('recurringBilling.nextRun', 'Next Run')} sortKey="nextRunDate" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('recurringBilling.generated', 'Generated')} sortKey="generatedCount" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('common.status', 'Status')} sortKey="status" sort={sort} onSort={toggleSort} />
                <th className="px-4 py-3 text-right">{t('settings.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-800">{s.name}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {DOCTYPES.find((d) => d.value === s.docType)?.label || s.docType}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {s.party ? partyName(typeof s.party === 'object' ? s.party.id : s.party) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600 capitalize">{s.frequency}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(s.nextRunDate)}</td>
                  <td className="px-4 py-3 text-slate-600">{s.generatedCount || 0}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[s.status] || ''}`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {s.status === 'active' && (
                        <button onClick={() => handleRunNow(String(s.id))} disabled={running === String(s.id)}
                          title={t('recurringBilling.generateNow', 'Generate invoice now')}
                          className="inline-flex items-center gap-1 rounded p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-600 disabled:opacity-50">
                          <Zap size={14} />
                        </button>
                      )}
                      <button onClick={() => handleToggle(String(s.id), s.status)} title={s.status === 'active' ? t('recurringBilling.pause', 'Pause') : t('recurringBilling.resume', 'Resume')}
                        className={`inline-flex items-center gap-1 rounded p-1.5 ${s.status === 'active' ? 'text-amber-500 hover:bg-amber-50' : 'text-emerald-500 hover:bg-emerald-50'}`}>
                        {s.status === 'active' ? <Pause size={14} /> : <Play size={14} />}
                      </button>
                      <button onClick={() => handleDelete(String(s.id), s.name)} title={t('common.delete', 'Delete')}
                        className="inline-flex items-center gap-1 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
