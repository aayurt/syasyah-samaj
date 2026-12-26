import NepaliDateInput from '../components/NepaliDateInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useNavigate } from 'react-router-dom'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Eye,
  FileText,
  FilePenLine,
  MoreVertical,
  Pencil,
  Plus,
  CalendarDays,
  ChevronDown,
  Download,
  Printer,
  RefreshCw,
  Sparkles,
  Upload,
  Trash2,
  ToggleLeft,
  ToggleRight,
  Lock,
  X,
} from 'lucide-react'
import { api, fmt, getEngine, list, useSyncState } from '../lib/api'
import { useT, docTypeLabel } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import PageGuide from '../components/PageGuide'
import { todayAD } from '../lib/nepaliDate'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import type { OutboxEntry } from '../lib/offline/types'
import {
  type Account,
  type BillingSettings,
  type DocType,
  effectiveAmount,
  type Document,
  type DocumentLine,
  type Item,
  type Party,
  type TaxLine,
  type TaxNature,
  type TaxType,
  normalizeDocType,
} from '../lib/types'
import { StatusPill } from './Dashboard'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import { TableSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { Pagination } from '../components/ui/Pagination'
import { useSetupStatus } from '../lib/setup'
import { usePagination } from '../lib/usePagination'
import { useCalendar } from '../lib/calendar'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import { useFiscalYear } from '../lib/fiscalYear'
import { exportInvoicePdf, isTemporaryReceipt } from '../lib/pdf'
import PrintVoucher from '../components/PrintVoucher'
import { DOC_TYPE_META } from './VoucherForm'
import { MOST_USED } from '../components/NewTransactionChooser'
import { downloadCsv } from '../lib/csv'
import { parseImportFile, type ValidationError } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportTransactionsModal from '../components/AIImportTransactionsModal'
import { AI_IMPORT_SUPPORTED_TYPES } from '../lib/ai/transactionsImport'
import {
  TRANSACTION_CSV_HEADERS,
  mapTransactionRows,
  transactionExportRows,
  transactionSignature,
} from '../lib/transactionCsv'
interface DocTypeMeta {
  value: DocType
  label: string
  direction: 'outbound' | 'inbound' | 'internal'
  needsParty: boolean
  cashMode: boolean
  lineMode: 'item' | 'journal' | 'contra'
  group: 'primary' | 'more'
}

const DOC_TYPES: DocTypeMeta[] = [
  { value: 'journal-voucher', label: 'Journal Entry', direction: 'internal', needsParty: false, cashMode: false, lineMode: 'journal', group: 'primary' },
  { value: 'payment-voucher', label: 'Payment', direction: 'outbound', needsParty: true, cashMode: true, lineMode: 'item', group: 'primary' },
  { value: 'receipt-voucher', label: 'Receipt', direction: 'inbound', needsParty: true, cashMode: true, lineMode: 'item', group: 'primary' },
  { value: 'sales-invoice', label: 'Sales Invoice', direction: 'outbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'primary' },
  { value: 'purchase-invoice', label: 'Purchase Invoice', direction: 'inbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'primary' },
  { value: 'contra', label: 'Contra Entry', direction: 'internal', needsParty: false, cashMode: false, lineMode: 'contra', group: 'primary' },
  { value: 'sales-order', label: 'Sales Order', direction: 'outbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'purchase-order', label: 'Purchase Order', direction: 'inbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'credit-note', label: 'Credit Note', direction: 'outbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'debit-note', label: 'Debit Note', direction: 'outbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'petty-cash-voucher', label: 'Petty Cash', direction: 'internal', needsParty: false, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'grn', label: 'Goods Received (GRN)', direction: 'inbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
  { value: 'delivery-challan', label: 'Delivery Challan', direction: 'outbound', needsParty: true, cashMode: false, lineMode: 'item', group: 'more' },
]


const DIRECTION_ICON: Record<string, typeof ArrowUpRight> = {
  outbound: ArrowUpRight,
  inbound: ArrowDownLeft,
  internal: FilePenLine,
}

interface LineDraft {
  key: string
  id?: string
  item: string
  description: string
  qty: string
  rate: string
  amount: string
}

const INVENTORY_TYPES = ['sales-invoice', 'delivery-challan', 'grn', 'purchase-invoice']

interface JLineDraft {
  key: string
  id?: string
  account: string
  debit: string
  credit: string
  memo: string
}

interface TaxLineDraft {
  key: string
  id?: string
  taxType: string
  nature: TaxNature
  rate: string
}

const emptyTaxLine = (): TaxLineDraft => ({
  key: crypto.randomUUID(),
  taxType: '',
  nature: 'additive',
  rate: '',
})

const emptyItemLine = (): LineDraft => ({
  key: crypto.randomUUID(),
  item: '',
  description: '',
  qty: '',
  rate: '',
  amount: '',
})

const emptyJLine = (): JLineDraft => ({
  key: crypto.randomUUID(),
  account: '',
  debit: '',
  credit: '',
  memo: '',
})

interface FormState {
  docType: DocType | ''
  date: string
  narration: string
  party: string
  taxRate: string
  paymentMethod: string
  bankAccount: string
  fromAccount: string
  toAccount: string
  contraAmount: string
  taxLines: TaxLineDraft[]
  lines: LineDraft[]
  journalLines: JLineDraft[]
}

const emptyForm = (): FormState => ({
  docType: 'payment-voucher',
  date: todayAD(),
  narration: '',
  party: '',
  taxRate: '0',
  paymentMethod: 'bank',
  bankAccount: '',
  fromAccount: '',
  toAccount: '',
  contraAmount: '',
  taxLines: [],
  lines: [emptyItemLine()],
  journalLines: [emptyJLine(), emptyJLine()],
})

export default function Vouchers() {
  const t = useT()
  const navigate = useNavigate()
  const { cacheVersion } = useSyncState()
  // Settings → Transactions decides which document types exist.
  const companyConfiguration = useOptionalCompanyConfiguration()
  const isTypeEnabled = companyConfiguration.isTransactionEnabled
  const enabledDocTypes = DOC_TYPES.filter((dt) => isTypeEnabled(dt.value))
  const { tenantId } = useTenant()
  const can = companyConfiguration.can
  const tenantQuery = useTenantQuery()
  const { selectedYear } = useFiscalYear()
  const isClosedYear = selectedYear?.status === 'closed'
  const [docs, setDocs] = useState<Document[]>([])
  const [parties, setParties] = useState<Party[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [taxTypes, setTaxTypes] = useState<TaxType[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState<FormState>(emptyForm())
  const [saving, setSaving] = useState(false)
  const [nextNumber, setNextNumber] = useState('')
  const [searchParams, setSearchParams] = useSearchParams()
  // URL is the source of truth for list filters. This keeps report/health
  // drill-downs, refresh, and browser Back/Forward in sync with the table.
  const typeFilter = searchParams.get('type') || ''
  const statusFilter = searchParams.get('status') || ''
  const dateFrom = searchParams.get('from') || ''
  const dateTo = searchParams.get('to') || ''
  const missingTax = searchParams.get('missingTax') === 'true'
  const missingAccount = searchParams.get('missingAccount') === 'true'
  const duplicates = searchParams.get('duplicates') === 'true'
  const highlightId = searchParams.get('highlight')
  const healthFilterActive = missingTax || missingAccount || duplicates
  const [loading, setLoading] = useState(false)
  // CSV import: parsed rows + per-row problems handed to the preview modal.
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const [importRowErrors, setImportRowErrors] = useState<ValidationError[]>([])
  const importInputRef = useRef<HTMLInputElement>(null)
  // AI Import wizard (prompt → paste → review → save).
  const [aiImportOpen, setAiImportOpen] = useState(false)

  const updateFilter = useCallback(
    (key: 'type' | 'status' | 'from' | 'to', value: string) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (value) params.set(key, value)
          else params.delete(key)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const clearHealthFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        params.delete('missingTax')
        params.delete('missingAccount')
        params.delete('duplicates')
        return params
      },
      { replace: true },
    )
  }, [setSearchParams])

  // Legacy links used `?tab=new`; the create form now lives on its own route.
  useEffect(() => {
    if (searchParams.get('tab') !== 'new') return
    const legacyType = normalizeDocType(searchParams.get('type'))
    navigate(legacyType ? `/vouchers/new/${legacyType}` : '/vouchers/new', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Open the new-transaction form for a doc type, straight from the list page. */
  const openNewType = (dt: DocType) => {
    if (isClosedYear) {
      pushToast('warning', 'Closed Fiscal Year', 'Transactions cannot be created in a closed fiscal year.')
      return
    }
    navigate(`/vouchers/new/${dt}`)
  }

  const { formatDate, formatDateTime } = useCalendar()
  const [printDoc, setPrintDoc] = useState<Document | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulkLoading, setBulkLoading] = useState(false)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 })
  const [editingId, setEditingId] = useState<number | null>(null)
  const [viewDoc, setViewDoc] = useState<Document | null>(null)
  const [voidDialogDoc, setVoidDialogDoc] = useState<Document | null>(null)
  const [voidItems, setVoidItems] = useState<Array<{ itemIndex: number; quantity: number; reason: string }>>([])
  const [voidLoading, setVoidLoading] = useState(false)
  const [receiptSortAsc, setReceiptSortAsc] = useState(true)
  const [dateOpen, setDateOpen] = useState(false)
  /** Outbox seq of a conflicted create being resumed into this form. */
  const resumedSeqRef = useRef<number | null>(null)
  // TDS toggle state (separate from tax lines for cleaner UX)
  const [tdsEnabled, setTdsEnabled] = useState(false)
  const [tdsAccountId, setTdsAccountId] = useState('')
  const [tdsTypeId, setTdsTypeId] = useState('')
  const [tdsAmountManual, setTdsAmountManual] = useState('')
  const [simplifiedInv, setSimplifiedInv] = useState({ enabled: true, threshold: 5000 })
  const [companyProfile, setCompanyProfile] = useState<{
    companyName?: string; companyPan?: string; companyContact?: string
    companyEmail?: string; companyAddress?: string; companyLogo?: string
  }>({})

  // Load billing settings (simplified invoice + company profile)
  useEffect(() => {
    api<BillingSettings>('/globals/billing-settings', { query: { depth: 0 } })
      .then((s) => {
        setSimplifiedInv({
          enabled: s.simplifiedInvoiceEnabled !== false,
          threshold: s.simplifiedInvoiceThreshold || 5000,
        })
        setCompanyProfile({
          companyName: s.companyName,
          companyPan: s.companyPan,
          companyContact: s.companyContact,
          companyEmail: s.companyEmail,
          companyAddress: s.companyAddress,
          companyLogo: s.companyLogo,
        })
      })
      .catch(() => { })
  }, [])

  const load = async () => {
    setLoading(true)
    try {
      const [d, p, a, it, tx] = await Promise.all([
        list<Document>('documents', { depth: 1, sort: '-date', ...tenantQuery }),
        list<Party>('parties', { depth: 0, sort: 'name', ...tenantQuery }),
        list<Account>('gl-accounts', { depth: 0, sort: 'name', ...tenantQuery }),
        list<Item>('items', { depth: 0, sort: 'name', ...tenantQuery }),
        list<TaxType>('tax-types', { depth: 0, sort: 'name', ...tenantQuery }),
      ])
      setDocs(d.docs)
      setParties(p.docs)
      setAccounts(a.docs)
      setItems(it.docs)
      setTaxTypes(tx.docs.filter((t) => t.active !== false))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load transactions')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [tenantId])

  // Resume a conflicted queued create into the entry form (dispatched by the
  // sync banner's "Edit" action). The queued entry is kept until the user
  // actually saves, so nothing is lost if they cancel.
  useEffect(() => {
    const onResume = (e: Event) => {
      const seq = (e as CustomEvent<{ seq?: number }>).detail?.seq
      if (seq == null) return
      void (async () => {
        const entry = await getEngine().getEntry(seq)
        if (!entry || !entry.body) return
        const b = entry.body as Record<string, unknown>
        const isJ = b.docType === 'journal-voucher'
        const idOf = (v: unknown): string =>
          v && typeof v === 'object'
            ? String((v as { id: unknown }).id)
            : String(v ?? '')
        resumedSeqRef.current = seq
        navigate('/vouchers/new')
        setViewDoc(null)
        setMenuFor(null)
        setError('')
        setEditingId(null)
        setForm({
          docType: ((b.docType as string) || '') as DocType,
          date: (b.date as string | undefined)?.slice(0, 10) || todayAD(),
          narration: (b.narration as string) || '',
          party: idOf(b.party),
          taxRate: String(b.taxRate ?? 0),
          paymentMethod: (b.paymentMethod as string) || 'bank',
          bankAccount: idOf(b.bankAccount),
          fromAccount: idOf(b.fromAccount),
          toAccount: idOf(b.toAccount),
          contraAmount:
            b.contraAmount !== undefined
              ? String(b.contraAmount)
              : b.grossTotal !== undefined
                ? String(b.grossTotal)
                : '',
          taxLines: ((b.taxLines as Record<string, unknown>[]) || []).map(
            (tl) => ({
              key: crypto.randomUUID(),
              id: undefined,
              taxType: idOf(tl.taxType),
              nature: (tl.nature as TaxNature) || 'additive',
              rate: tl.rate !== undefined ? String(tl.rate) : '',
            }),
          ),
          lines: isJ
            ? [emptyItemLine()]
            : ((b.lines as Record<string, unknown>[]) || []).map((l) => ({
              key: crypto.randomUUID(),
              id: undefined,
              item: idOf(l.item),
              description: (l.description as string) || '',
              qty: l.qty !== undefined ? String(l.qty) : '',
              rate: l.rate !== undefined ? String(l.rate) : '',
              amount: l.amount !== undefined ? String(l.amount) : '',
            })),
          journalLines: isJ
            ? ((b.journalLines as Record<string, unknown>[]) || []).map(
              (l) => ({
                key: crypto.randomUUID(),
                id: undefined,
                account: idOf(l.account),
                debit: l.debit !== undefined ? String(l.debit) : '',
                credit: l.credit !== undefined ? String(l.credit) : '',
                memo: (l.memo as string) || '',
              }),
            )
            : [emptyJLine(), emptyJLine()],
        })
        // Scroll the form into view.
        requestAnimationFrame(() => {
          document
            .querySelector('#voucher-form')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
      })()
    }
    window.addEventListener('afno:resume-queued', onResume)
    return () => window.removeEventListener('afno:resume-queued', onResume)
  }, [])

  // Preview the next voucher number for the selected type + date.
  useEffect(() => {
    if (!form.docType) {
      setNextNumber('')
      return
    }
    api<{ number: string }>('/documents/number/next', {
      query: { type: form.docType, date: form.date, ...tenantQuery },
    })
      .then((r) => setNextNumber(r.number))
      .catch(() => setNextNumber(''))
  }, [form.docType, form.date, tenantId])

  const meta = DOC_TYPES.find((t) => t.value === form.docType)
  const isItem = meta?.lineMode === 'item'
  const isJournal = meta?.lineMode === 'journal'
  const isContra = meta?.lineMode === 'contra'
  const isCash = meta?.cashMode
  const isInventory = form.docType !== '' && INVENTORY_TYPES.includes(form.docType)
  const bankAccounts = accounts.filter((a) => a.class === 'bank')
  const cashBankAccounts = accounts.filter(
    (a) => a.class === 'cash' || a.class === 'bank',
  )
  const isTaxable = [
    'sales-invoice',
    'purchase-invoice',
    'payment-voucher',
    'receipt-voucher',
  ].includes(form.docType)
  const taxOptions = taxTypes.filter((t) =>
    isCash ? t.nature === 'withholding' : true,
  )

  // TDS computed values
  const tdsTaxType = taxTypes.find((t) => String(t.id) === tdsTypeId)
  const tdsRate = tdsTaxType ? Number(tdsTaxType.rate) || 0 : 0
  const tdsAutoAmount = useMemo(() => {
    let lineSum = 0
    for (const l of form.lines) {
      lineSum +=
        l.amount !== ''
          ? parseFloat(l.amount) || 0
          : (parseFloat(l.qty) || 0) * (parseFloat(l.rate) || 0)
    }
    return lineSum > 0 && tdsRate > 0 ? (lineSum * tdsRate) / 100 : 0
  }, [form.lines, tdsRate])
  const tdsAmount = tdsAmountManual ? parseFloat(tdsAmountManual) || 0 : tdsAutoAmount
  const addTaxLine = () =>
    setForm((f) => ({
      ...f,
      taxLines: [...f.taxLines, emptyTaxLine()],
    }))
  const removeTaxLine = (key: string) =>
    setForm((f) => ({
      ...f,
      taxLines: f.taxLines.filter((x) => x.key !== key),
    }))
  const taxLineAmount = (tl: TaxLineDraft): number => {
    const rate = parseFloat(tl.rate) || 0
    if (rate <= 0) return 0
    let lineSum = 0
    for (const l of form.lines) {
      const amt =
        l.amount !== ''
          ? parseFloat(l.amount) || 0
          : (parseFloat(l.qty) || 0) * (parseFloat(l.rate) || 0)
      lineSum += amt
    }
    if (tl.nature === 'inclusive') {
      return lineSum - lineSum / (1 + rate / 100)
    }
    let inclusive = 0
    for (const x of form.taxLines) {
      if (x.nature === 'inclusive') {
        const r = parseFloat(x.rate) || 0
        if (r > 0) inclusive += lineSum - lineSum / (1 + r / 100)
      }
    }
    return ((lineSum - inclusive) * rate) / 100
  }

  const totals = useMemo(() => {
    if (isContra) {
      const amount = parseFloat(form.contraAmount) || 0
      return { net: amount, tax: 0, gross: amount }
    }
    let net = 0
    for (const l of form.lines) {
      const explicit = l.amount !== ''
      const amt = explicit
        ? parseFloat(l.amount) || 0
        : (parseFloat(l.qty) || 0) * (parseFloat(l.rate) || 0)
      net += amt
    }
    const lineSum = net
    if (form.taxLines.length > 0) {
      // Mirror the server semantics: inclusive strips from the line sum,
      // additive adds on top, withholding deducts.
      let inclusive = 0
      for (const tl of form.taxLines) {
        if (tl.nature === 'inclusive') {
          const rate = parseFloat(tl.rate) || 0
          if (rate > 0) inclusive += lineSum - lineSum / (1 + rate / 100)
        }
      }
      const base = lineSum - inclusive
      let addInc = inclusive
      let withheld = 0
      for (const tl of form.taxLines) {
        if (tl.nature === 'inclusive') continue
        const rate = parseFloat(tl.rate) || 0
        const amount = (base * rate) / 100
        if (tl.nature === 'withholding') withheld += amount
        else addInc += amount
      }
      return {
        net: base,
        tax: addInc - withheld,
        gross: base + addInc - withheld,
        base,
        addInc,
        withheld,
      }
    }
    const taxRate = parseFloat(form.taxRate) || 0
    const tax = (lineSum * taxRate) / 100
    return { net: lineSum, tax, gross: lineSum + tax, base: lineSum, addInc: tax, withheld: 0 }
  }, [form.lines, form.taxRate, form.contraAmount, isContra, form.taxLines])

  const jTotals = useMemo(() => {
    let debit = 0
    let credit = 0
    for (const l of form.journalLines) {
      debit += parseFloat(l.debit) || 0
      credit += parseFloat(l.credit) || 0
    }
    return { debit, credit, diff: debit - credit }
  }, [form.journalLines])

  const canPost = isContra
    ? totals.gross > 0 && !!form.fromAccount && !!form.toAccount
    : isItem
      ? totals.gross > 0
      : Math.abs(jTotals.diff) < 0.001 && jTotals.debit > 0
  const setup = useSetupStatus()
  const setupBlocked = !setup.loading && !setup.complete

  const setLine = (key: string, patch: Partial<LineDraft>) => {
    setForm((f) => ({
      ...f,
      lines: f.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))
  }

  const setJLine = (key: string, patch: Partial<JLineDraft>) => {
    setForm((f) => ({
      ...f,
      journalLines: f.journalLines.map((l) =>
        l.key === key ? { ...l, ...patch } : l,
      ),
    }))
  }

  const buildBody = () => {
    const base: Record<string, unknown> = {
      docType: form.docType,
      date: form.date,
      narration: form.narration || undefined,
      party: form.party ? Number(form.party) : undefined,
      status: 'draft',
      ...(tenantId ? { tenant: tenantId } : {}),
    }
    if (isItem) {
      base.lines = form.lines.map((l) => ({
        // Preserve the row id when editing so Payload updates existing lines
        // instead of treating them as new ones.
        ...(l.id ? { id: l.id } : {}),
        item: l.item ? Number(l.item) : undefined,
        description: l.description,
        qty: l.qty !== '' ? Number(l.qty) : undefined,
        rate: l.rate !== '' ? Number(l.rate) : undefined,
        amount: l.amount !== '' ? Number(l.amount) : undefined,
      }))
      base.taxRate = parseFloat(form.taxRate) || 0
      // Pre-supply totals so the server hook can skip recomputation
      // (Payload 3.x REST API doesn't flatten array data before hooks).
      base.netTotal = totals.net
      base.taxTotal = totals.tax
      base.grossTotal = totals.gross
    } else if (isContra) {
      base.fromAccount = form.fromAccount ? Number(form.fromAccount) : undefined
      base.toAccount = form.toAccount ? Number(form.toAccount) : undefined
      base.netTotal = totals.net
      base.grossTotal = totals.gross
      base.taxTotal = 0
      base.taxRate = 0
    } else {
      base.journalLines = form.journalLines.map((l) => ({
        ...(l.id ? { id: l.id } : {}),
        account: Number(l.account),
        debit: l.debit ? parseFloat(l.debit) : undefined,
        credit: l.credit ? parseFloat(l.credit) : undefined,
        memo: l.memo || undefined,
      }))
      // Pre-supply totals for journal vouchers so the server hook skips
      // recomputation (Payload 3.x REST API doesn't flatten array data before hooks).
      base.netTotal = jTotals.debit
      base.grossTotal = jTotals.debit
      base.taxTotal = 0
      base.taxRate = 0
    }
    // Merge manual tax lines + TDS toggle
    const allTaxLines = [...form.taxLines]
    if (tdsEnabled && tdsAmount > 0 && tdsTypeId) {
      allTaxLines.push({
        key: '__tds__',
        taxType: tdsTypeId,
        nature: 'withholding' as TaxNature,
        rate: String(tdsRate),
      })
    }
    if (allTaxLines.length > 0) {
      base.taxLines = allTaxLines.map((tl) => ({
        ...(tl.id ? { id: tl.id } : {}),
        taxType: Number(tl.taxType),
        nature: tl.nature,
        rate: parseFloat(tl.rate) || 0,
      }))
    }
    if (isCash) {
      base.paymentMethod = form.paymentMethod || 'bank'
      if (form.bankAccount) base.bankAccount = Number(form.bankAccount)
    }
    return base
  }

  const submit = async (post: boolean) => {
    if (post && setupBlocked) {
      setError(
        `Setup incomplete — finish the ${setup.missingCount} step${setup.missingCount === 1 ? '' : 's'} on the Dashboard checklist before posting. Drafts still save.`,
      )
      return
    }
    setSaving(true)
    setError('')
    try {
      if (editingId !== null) {
        // Editing an existing draft: patch it, then post if requested.
        // Queued to outbox — saves locally first, syncs in background.
        await api(`/documents/${editingId}`, {
          method: 'PATCH',
          body: buildBody(),
          query: tenantQuery,
        })
        if (post) {
          await api(`/documents/${editingId}/post`, { method: 'POST' })
        }
      } else {
        // Saves locally first, syncs in background.
        const created = await api<Document | { doc: Document }>('/documents', {
          method: 'POST',
          body: buildBody(),
          query: tenantQuery,
        })
        // Payload REST API returns doc directly; offline outbox returns { doc: { id } }
        const docId = 'doc' in created ? (created as { doc: Document }).doc.id : (created as Document).id
        if (post) {
          await api(`/documents/${docId}/post`, { method: 'POST' })
        }
      }
      const date = form.date
      // A resumed conflicted create was saved successfully — drop the queued
      // copy so the outbox doesn't push a duplicate.
      if (resumedSeqRef.current !== null) {
        const seq = resumedSeqRef.current
        resumedSeqRef.current = null
        await getEngine().discard(seq)
      }
      setForm(emptyForm())
      setForm((f) => ({ ...f, date }))
      setEditingId(null)
      setTdsEnabled(false)
      setTdsAccountId('')
      setTdsTypeId('')
      setTdsAmountManual('')
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction')
    }
    setSaving(false)
  }

  // Load a draft into the entry form for editing.
  const editDraft = (d: Document) => {
    navigate(`/vouchers/edit/${d.id}`)
  }

  const voidDoc = async (id: number) => {
    // Fetch the document to show in the void dialog
    try {
      const doc = await api<Document>(`/documents/${id}`, { query: { depth: 1 } })
      setVoidDialogDoc(doc)
      // Pre-select all items for full void
      const lines = doc.lines || []
      setVoidItems(lines.map((_: any, idx: number) => ({
        itemIndex: idx,
        quantity: 1,
        reason: '',
      })))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load document')
    }
  }

  const submitPartialVoid = async () => {
    if (!voidDialogDoc || voidItems.length === 0) return
    setVoidLoading(true); setError('')
    try {
      if (voidItems.length === (voidDialogDoc.lines || []).length) {
        // Full void
        const combinedReason = voidItems.map(vi => vi.reason).filter(Boolean).join('; ') || 'Full void'
        await api(`/documents/${voidDialogDoc.id}/void`, { method: 'POST', body: JSON.stringify({ reason: combinedReason }) })
      } else {
        // Partial void
        await api(`/documents/${voidDialogDoc.id}/partial-void`, {
          method: 'POST',
          body: JSON.stringify({ items: voidItems }),
        })
      }
      setVoidDialogDoc(null)
      setVoidItems([])
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to void document')
    }
    setVoidLoading(false)
  }

  const deleteDoc = async (id: number) => {
    if (!window.confirm(t('vouchers.confirmDeleteDraft', 'Delete this draft? It has not been posted and will be removed permanently.'))) return
    try {
      await api(`/documents/${id}`, { method: 'DELETE' })
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete document')
    }
  }

  // Bulk actions
  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    setSelected((prev) => {
      if (prev.size === visible.length) return new Set()
      return new Set(visible.map((d) => d.id))
    })
  }

  const bulkPost = async () => {
    if (isClosedYear) {
      setError('Transactions cannot be posted in a closed fiscal year.')
      return
    }
    const drafts = visible.filter((d) => selected.has(d.id) && d.status === 'draft')
    if (drafts.length === 0) return
    if (!window.confirm(`Post ${drafts.length} draft transaction(s)?`)) return
    setBulkLoading(true); setError('')
    try {
      for (const d of drafts) {
        await api(`/documents/${d.id}/post`, { method: 'POST' })
      }
      setSelected(new Set())
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to batch post')
    }
    setBulkLoading(false)
  }

  const bulkVoid = async () => {
    if (isClosedYear) {
      setError('Transactions cannot be voided in a closed fiscal year.')
      return
    }
    const posted = visible.filter((d) => selected.has(d.id) && d.status === 'posted')
    if (posted.length === 0) return
    if (!window.confirm(`Void ${posted.length} posted voucher(s)? This posts reversals and cannot be undone.`)) return
    setBulkLoading(true); setError('')
    try {
      for (const d of posted) {
        await api(`/documents/${d.id}/void`, { method: 'POST' })
      }
      setSelected(new Set())
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to batch void')
    }
    setBulkLoading(false)
  }

  const downloadPdf = async (doc: Document) => {
    try {
      // Un-synced (offline-created) doc: no server fetch — render straight
      // from the local cache with the temporary-receipt badge.
      if (isTemporaryReceipt(doc)) {
        const cached = await getEngine().readDoc('documents', String(doc.id))
        const full = ((cached ?? {}) as unknown as Document) || doc
        const party =
          full.party && typeof full.party === 'object'
            ? (full.party as Party)
            : parties.find((p) => p.id === Number(full.party))
        exportInvoicePdf(full, party)
        return
      }
      // Payload returns the single document directly (not wrapped in { doc }).
      const full = await api<Document>(`/documents/${doc.id}`, {
        query: { depth: 1 },
      })
      const party =
        full.party && typeof full.party === 'object'
          ? (full.party as Party)
          : parties.find((p) => p.id === full.party)
      exportInvoicePdf(full, party)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to export PDF')
    }
  }

  // Fiscal year range: when a year is selected in the header and no manual
  // from/to dates are set, constrain the list to that year's period.
  const fyFrom = !dateFrom && selectedYear?.startDate ? String(selectedYear.startDate).slice(0, 10) : dateFrom
  const fyTo = !dateTo && selectedYear?.endDate ? String(selectedYear.endDate).slice(0, 10) : dateTo

  const partyName = (d: Document) => {
    if (d.party && typeof d.party === 'object') return d.party.name
    // Optimistic (pre-sync) rows carry party as a raw id — fall back to the
    // loaded parties list instead of showing a blank party column.
    const pid = Number(d.party ?? -1)
    return (pid > 0 && parties.find((p) => p.id === pid)?.name) || '—'
  }

  /**
   * Orders are confirmed, never posted, so their `status` stays 'draft' for
   * the whole life. The real state lives in `orderStatus` — show that instead.
   */
  const orderStatusOf = (d: Document): string | undefined => {
    if (d.docType !== 'sales-order' && d.docType !== 'purchase-order') return undefined
    return d.orderStatus ?? 'draft'
  }

  /** The status a document is really in, for filtering and display. */
  const effectiveStatusOf = (d: Document): string => orderStatusOf(d) ?? d.status

  // Health drill-downs mirror the checks on the Transaction Health page.
  const duplicateKeys = useMemo(() => {
    const counts = new Map<string, number>()
    for (const d of docs) {
      if (!d.number) continue
      const key = `${d.docType}:${d.number}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return new Set(Array.from(counts.entries()).filter(([, n]) => n > 1).map(([key]) => key))
  }, [docs])

  const filtered = docs.filter(
    (d) =>
      (!typeFilter || d.docType === typeFilter) &&
      (!statusFilter || effectiveStatusOf(d) === statusFilter) &&
      (!fyFrom || (d.date && d.date >= fyFrom)) &&
      (!fyTo || (d.date && d.date <= fyTo + 'T23:59:59')) &&
      (!missingAccount || (d.status === 'posted' && (d.lines?.some((l) => !l.account) ?? false))) &&
      (!missingTax ||
        (d.status === 'posted' &&
          (d.docType === 'sales-invoice' || d.docType === 'purchase-invoice') &&
          (!d.taxRate || d.taxRate === 0))) &&
      (!duplicates || (!!d.number && duplicateKeys.has(`${d.docType}:${d.number}`))),
  )

  // Open the voucher a save or search result pointed at, then drop the param so
  // a refresh does not re-open the modal.
  useEffect(() => {
    if (!highlightId || docs.length === 0) return
    const target = docs.find((d) => String(d.id) === highlightId)
    if (!target) return
    setViewDoc(target)
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        params.delete('highlight')
        return params
      },
      { replace: true },
    )
  }, [highlightId, docs, setSearchParams])

  /** Calculate payment status for a sales/purchase invoice from loaded docs */
  const getPaymentStatus = (inv: Document): { status: 'paid' | 'partial' | 'unpaid'; paid: number; outstanding: number } => {
    const gross = effectiveAmount(inv)
    const invParty = inv.party && typeof inv.party === 'object' ? (inv.party as { id: number }).id : inv.party
    const invId = inv.id

    // Find linked receipts for this invoice
    const linkedPaid = docs
      .filter((d) => {
        if (d.status !== 'posted') return false
        if (d.docType !== 'receipt-voucher' && d.docType !== 'payment-voucher') return false
        const raw = (d as any).linkedInvoice
        const lid = raw && typeof raw === 'object' ? raw.id : raw
        return Number(lid) === invId
      })
      .reduce((sum, d) => sum + (Number(d.grossTotal) || 0), 0)

    // Find unlinked receipts for same party (pro-rate oldest-first)
    const unlinkedTotal = docs
      .filter((d) => {
        if (d.status !== 'posted') return false
        if (d.docType !== 'receipt-voucher' && d.docType !== 'payment-voucher') return false
        const raw = (d as any).linkedInvoice
        const lid = raw && typeof raw === 'object' ? raw.id : raw
        if (lid) return false
        const dParty = d.party && typeof d.party === 'object' ? (d.party as { id: number }).id : d.party
        return Number(dParty) === Number(invParty)
      })
      .reduce((sum, d) => sum + (Number(d.grossTotal) || 0), 0)

    const totalPaid = linkedPaid + Math.min(unlinkedTotal, gross - linkedPaid)
    const outstanding = Math.max(0, gross - totalPaid)
    const pct = gross > 0 ? (totalPaid / gross) * 100 : 0

    if (outstanding <= 0.01) return { status: 'paid', paid: totalPaid, outstanding: 0 }
    if (totalPaid > 0.01) return { status: 'partial', paid: totalPaid, outstanding }
    return { status: 'unpaid', paid: 0, outstanding }
  }

  // Parse initial sort/search from URL params
  const urlSortKey = searchParams.get('sort') || 'date'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'desc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback((q: string, s: SortState) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (q) params.set('q', q); else params.delete('q')
      if (s.key && s.key !== 'date') params.set('sort', s.key); else params.delete('sort')
      if (s.key && s.dir !== 'desc') params.set('dir', s.dir); else params.delete('dir')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(filtered, {
    searchable: (d) =>
      [
        d.number || '',
        d.narration || '',
        docTypeLabel(d.docType, t) || '',
        partyName(d),
      ].join(' '),
    valueOf: (d, key) => {
      switch (key) {
        case 'party':
          return partyName(d)
        case 'type':
          return docTypeLabel(d.docType, t)
        case 'amount':
          return Number(d.grossTotal) || 0
        default:
          return (d as unknown as Record<string, unknown>)[key] as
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

  // Paginate the filtered+sorted rows (page number, offset, per-page size).
  const { pageRows, state: pagState, actions: pagActions } = usePagination(visible, {
    pageSize: 25,
  })

  /* ── CSV export / import of the All Transactions list ────────── */

  const partyIdByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of parties) map.set(String(p.name ?? '').trim().toLowerCase(), p.id)
    return map
  }, [parties])

  /** Export the rows currently on screen (all filters applied, every page). */
  const exportTransactionsCsv = () => {
    if (visible.length === 0) return
    const rows = transactionExportRows(visible, (party) => {
      if (party && typeof party === 'object') return party.name ?? ''
      const pid = Number(party ?? -1)
      return (pid > 0 && parties.find((p) => p.id === pid)?.name) || ''
    })
    downloadCsv(`transactions-${new Date().toISOString().slice(0, 10)}.csv`, [...TRANSACTION_CSV_HEADERS], rows)
    pushToast(
      'success',
      t('vouchers.exportCsvDone', 'CSV exported'),
      t('vouchers.exportCsvRows', '{n} transactions written to CSV').replace('{n}', String(rows.length)),
    )
  }

  /**
   * Read a CSV/JSON file into draft documents and hand it to the shared
   * import preview (dedupe by voucher number, per-row review, then create).
   */
  const handleImportFile = async (file: File) => {
    try {
      const parsed = await parseImportFile<Record<string, unknown>>(file, 'documents')
      // Duplicate guard needs the company's real documents, not the (possibly
      // stale) cache-first list this page rendered from — read past the cache.
      const existing = await api<{ docs: Document[] }>('/documents', {
        query: { limit: 500, depth: 0, ...tenantQuery },
        immediate: true,
      }).catch(() => ({ docs }))
      const { docs: txDocs, errors, skipped } = mapTransactionRows(parsed.docs, {
        docTypes: DOC_TYPES.map((dt) => ({ value: dt.value, label: dt.label })),
        partyIdByName,
        existingKeys: new Set(existing.docs.map((d) => transactionSignature(d))),
      })
      if (skipped > 0) {
        pushToast(
          'warning',
          t('vouchers.importSkippedTitle', 'Duplicates skipped'),
          t('vouchers.importSkipped', '{n} rows already exist and were skipped').replace(
            '{n}',
            String(skipped),
          ),
        )
      }
      if (txDocs.length === 0) {
        pushToast(
          'error',
          t('vouchers.importEmptyTitle', 'Nothing to import'),
          errors.find((e) => e.severity === 'error')?.message ||
            t(
              'vouchers.importEmpty',
              t('vouchers.importNoUsableRows', 'No usable rows found. The file needs at least a Date (YYYY-MM-DD) and a Transaction Type column.'),
            ),
        )
        return
      }
      setImportRowErrors(errors)
      setImportData({ collection: 'documents', docs: txDocs })
    } catch (err) {
      pushToast(
        'error',
        t('vouchers.importFailedTitle', 'Could not read the file'),
        err instanceof Error ? err.message : String(err),
      )
    }
  }

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">{t('nav.allTransactions', 'All Transactions')}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('vouchers.listSubtitle', 'Browse, filter, and open every voucher in this fiscal year.')}
          </p>
        </div>
        {can('documents', 'create') && (
          <button
            data-tour="new-voucher"
            type="button"
            disabled={isClosedYear}
            onClick={() => !isClosedYear && navigate('/vouchers/new')}
            title={
              isClosedYear
                ? t(
                    'vouchers.closedYearCannotCreate',
                    t('vouchers.importClosedYear', 'Cannot create transactions in a closed fiscal year. Switch to an active year in the header or reopen it in Settings.'),
                  )
                : undefined
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-crimson-600 px-3.5 text-sm font-medium text-white shadow-sm hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus size={15} strokeWidth={2.5} />
            {t('vouchers.newTransaction', 'New transaction')}
          </button>
        )}
      </div>

      <div className="mt-3">
        <PageGuide
          storageKey="vouchers-page"
          guideKey="vouchers"
          title={t('vouchers.guideTitleAttr', 'All Transactions Guide')}
          description="Browse and manage every financial voucher including Sales Invoices, Purchase Bills, Receipts, Payments, Contra, and Journal entries. Posted vouchers immediately update the General Ledger, VAT Register, and Stock Ledgers."
          tips={[
            "Click 'New transaction' to pick a voucher type and record an entry.",
            "Switch the Fiscal Year in the top header to audit historical periods (closed years are read-only).",
            "Use Type, Status, or Date to narrow the list — the filters are part of the URL and can be bookmarked.",
            "Use the 3-dots menu on any row to View, Print, Export PDF, or Void posted transactions."
          ]}
        />
      </div>

      {selectedYear?.status === 'closed' && (
        <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
          {t('vouchers.closedYearNoticeLead', 'The fiscal year')}{' '}
          <span className="font-medium">{selectedYear.label || t('vouchers.selectedYearFallback', 'selected')}</span>{' '}
          <span className="font-medium">{t('vouchers.closedYearNoticeClosed', 'is closed')}</span>{' '}
          {t('vouchers.closedYearNoticeTail', '— transactions in this period are read-only. Switch to an active year in the header to create or edit entries.')}
        </p>
      )}

      <div className="mt-2">
        <DataStatus />
      </div>

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {/* Filters & Table */}
      {loading && docs.length === 0 ? (
        <TableSkeleton rows={7} />
      ) : (
        <>
          {/* Quick create — the four most-used types; the full chooser is behind "All types" */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Plus size={14} strokeWidth={2} />
              {t('vouchers.quickCreate', 'Quick create')}
            </span>
            <div className="flex flex-wrap gap-2">
              {MOST_USED.filter((dt) => isTypeEnabled(dt)).map((dt) => {
                const meta = DOC_TYPE_META[dt]
                if (!meta) return null
                return (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => openNewType(dt as DocType)}
                    aria-label={t(meta.shortLabelKey, meta.shortLabel)}
                    className="flex w-28 flex-col items-center gap-1.5 rounded border border-slate-200 px-3 py-2.5 text-sm transition-colors hover:border-slate-300 hover:bg-slate-50"
                  >
                    {meta.icon}
                    <span className={`text-xs font-medium leading-tight ${meta.textClasses}`}>
                      {t(meta.shortLabelKey, meta.shortLabel)}
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => navigate('/vouchers/new')}
                className="flex w-28 flex-col items-center gap-1.5 rounded border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-500 transition-colors hover:border-slate-400 hover:bg-slate-50 hover:text-slate-700"
              >
                <Plus size={16} />
                <span className="text-xs font-medium leading-tight">{t('vouchers.allTypes', 'All types')}</span>
              </button>
            </div>
          </div>

            {/* Filter toolbar — single row: status pills · search · type/date dropdowns */}
            <div data-tour="voucher-filters" className="mt-4 flex flex-wrap items-center gap-2">
              {/* Status pills */}
              <div className="flex items-center rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label={t('vouchers.filterByStatus', 'Filter by status')}>
                {[
                  { v: '', label: t('vouchers.filterAll', 'All') },
                  { v: 'draft', label: t('vouchers.filterDraft', 'Draft') },
                  { v: 'posted', label: t('vouchers.filterPosted', 'Posted') },
                  { v: 'confirmed', label: t('vouchers.filterConfirmed', 'Confirmed') },
                  { v: 'cancelled', label: t('vouchers.filterCancelled', 'Cancelled') },
                  { v: 'void', label: t('vouchers.filterVoid', 'Void') },
                ].map((s) => (
                  <button
                    key={s.v}
                    onClick={() => updateFilter('status', s.v)}
                    aria-pressed={statusFilter === s.v}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${statusFilter === s.v
                        ? 'bg-crimson-600 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100'
                      }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* Search */}
              <div className="min-w-40 flex-1 max-w-xs">
                <SearchBox
                  value={query}
                  onChange={setQuery}
                  placeholder={t('vouchers.searchPlaceholder', 'Search number, party, narration…')}
                />
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-2">
                {/* Type dropdown */}
                <select
                  value={typeFilter}
                  onChange={(e) => updateFilter('type', e.target.value)}
                  aria-label={t('vouchers.filterByType', 'Filter by transaction type')}
                  className="h-[34px] rounded-lg border border-slate-300 bg-white pl-2.5 pr-8 text-xs text-slate-700 outline-none focus:border-slate-500"
                >
                  <option value="">{t('vouchers.typeAll', 'Type: All')}</option>
                  {enabledDocTypes.map((dt) => (
                    <option key={dt.value} value={dt.value}>{t('vouchers.typePrefix', 'Type:')} {docTypeLabel(dt.value, t, dt.label)}</option>
                  ))}
                </select>

                {/* Date range dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setDateOpen((o) => !o)}
                    aria-expanded={dateOpen}
                    className={`flex h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${dateFrom || dateTo
                        ? 'border-crimson-300 bg-crimson-50 text-crimson-700'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                  >
                    <CalendarDays size={13} />
                    {dateFrom || dateTo
                      ? `${dateFrom || '…'} → ${dateTo || '…'}`
                      : t('common.date', 'Date')}
                    <ChevronDown size={12} className={`transition-transform ${dateOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {dateOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setDateOpen(false)} />
                      <div className="absolute right-0 z-40 mt-1 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
                        <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t('vouchers.dateRange', 'Date range')}</div>
                        <div className="mt-2 space-y-2">
                          <label className="block text-xs text-slate-600">
                            {t('vouchers.from', 'From')}
                            <div className="mt-1"><NepaliDateInput compact value={dateFrom} onChange={(v) => updateFilter('from', v)} /></div>
                          </label>
                          <label className="block text-xs text-slate-600">
                            {t('vouchers.to', 'To')}
                            <div className="mt-1"><NepaliDateInput compact value={dateTo} onChange={(v) => updateFilter('to', v)} /></div>
                          </label>
                        </div>
                        <div className="mt-3 flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => { updateFilter('from', ''); updateFilter('to', '') }}
                            className="text-xs font-medium text-crimson-600 hover:bg-crimson-50 rounded px-2 py-1"
                            disabled={!dateFrom && !dateTo}
                          >
                            {t('common.clear', 'Clear')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDateOpen(false)}
                            className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white hover:bg-slate-700"
                          >
                            {t('common.done', 'Done')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* CSV export / import */}
                {can('documents', 'export') && (
                  <button
                    type="button"
                    onClick={exportTransactionsCsv}
                    disabled={visible.length === 0}
                    title={t(
                      'vouchers.exportCsvHint',
                      t('vouchers.downloadCsvTitle', 'Download the filtered transactions as CSV'),
                    )}
                    className="flex h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Download size={13} /> {t('vouchers.exportCsv', 'Export CSV')}
                  </button>
                )}
                {can('documents', 'create') && (
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    title={t(
                      'vouchers.importCsvHint',
                      'Import transactions from a CSV file — rows are created as drafts',
                    )}
                    className="flex h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Upload size={13} /> {t('vouchers.importCsv', 'Import CSV')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAiImportOpen(true)}
                  title={t(
                    'vouchers.aiImportHint',
                    t('vouchers.aiImportTitle', 'Generate an AI prompt, then paste the JSON or CSV response back to import transactions'),
                  )}
                  className="flex h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Sparkles size={13} /> {t('vouchers.aiImport', 'AI Import')}
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) await handleImportFile(file)
                  }}
                />

                {/* Result count */}
                <span className="whitespace-nowrap text-xs text-slate-400">
                  {visible.length} of {filtered.length}
                </span>
              </div>
            </div>

            {healthFilterActive && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <span className="font-semibold">{t('vouchers.healthFilter', 'Health filter')}:</span>
                {missingTax && <span>{t('vouchers.healthMissingTax', 'missing tax code')}</span>}
                {missingAccount && <span>{t('vouchers.healthMissingAccount', 'missing GL account')}</span>}
                {duplicates && <span>{t('vouchers.healthDuplicates', 'duplicate numbers')}</span>}
                <button
                  type="button"
                  onClick={clearHealthFilters}
                  className="ml-auto rounded px-2 py-0.5 font-medium text-amber-900 underline-offset-2 hover:underline"
                >
                  {t('vouchers.clearFilters', 'Clear filters')}
                </button>
              </div>
            )}

            {/* Bulk actions bar */}
            {selected.size > 0 && (
              <div className="mt-3 flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2">
                <span className="text-sm font-medium text-blue-700">
                  {selected.size} {t('vouchers.selected', 'selected')}
                </span>
                {isClosedYear ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-amber-800 font-medium bg-amber-100/70 border border-amber-300 rounded px-2.5 py-1">
                    <Lock size={12} /> {t('vouchers.closedYearBatchOff', 'Closed Fiscal Year — batch operations disabled')}
                  </span>
                ) : (
                  <>
                    {visible.some((d) => selected.has(d.id) && d.status === 'draft') && (
                      <button
                        onClick={bulkPost}
                        disabled={bulkLoading}
                        className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
                      >
                        {bulkLoading
                          ? t('vouchers.posting', 'Posting…')
                          : `${t('vouchers.post', 'Post')} ${visible.filter((d) => selected.has(d.id) && d.status === 'draft').length} ${t('vouchers.drafts', 'Draft(s)')}`}
                      </button>
                    )}
                    {visible.some((d) => selected.has(d.id) && d.status === 'posted') && (
                      <button
                        onClick={bulkVoid}
                        disabled={bulkLoading}
                        className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40"
                      >
                        {bulkLoading
                          ? t('vouchers.voiding', 'Voiding…')
                          : `${t('vouchers.void', 'Void')} ${visible.filter((d) => selected.has(d.id) && d.status === 'posted').length} ${t('status.posted', 'Posted')}`}
                      </button>
                    )}
                  </>
                )}
                <button
                  onClick={() => setSelected(new Set())}
                  className="ml-auto text-xs text-blue-600 hover:underline"
                >
                  {t('vouchers.clearSelection', 'Clear selection')}
                </button>
              </div>
            )}

            {/* List */}
            <div className="mt-3 rounded-lg border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="w-10 px-4 py-2">
                      <input
                        type="checkbox"
                        checked={visible.length > 0 && selected.size === visible.length}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
                      />
                    </th>
                    <SortableTh label={t('vouchers.columnDate', 'Date')} sortKey="date" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('vouchers.columnUpdated', 'Updated')} sortKey="updatedAt" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('vouchers.columnNumber', 'Transaction No.')} sortKey="number" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('vouchers.columnType', 'Transaction Type')} sortKey="type" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('vouchers.columnParty', 'Party')} sortKey="party" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('vouchers.columnAmount', 'Amount')} sortKey="amount" sort={sort} onSort={toggleSort} align="right" />
                    <SortableTh label={t('vouchers.columnStatus', 'Status')} sortKey="status" sort={sort} onSort={toggleSort} />
                    <th className="px-4 py-2 text-center">{t('vouchers.columnPayment', 'Payment')}</th>
                    <th className="px-4 py-2 text-center">{t('vouchers.columnVoided', 'Voided')}</th>
                    <th className="px-4 py-2 text-right">{t('vouchers.columnActions', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 && (
                    <tr>
                      <td colSpan={11} className="px-4 py-10 text-center">
                        {docs.length === 0 ? (
                          <div>
                            <p className="text-sm font-medium text-slate-600">
                              {t('vouchers.emptyTitle', 'No transactions yet')}
                            </p>
                            <p className="mt-1 text-xs text-slate-400">
                              {t('vouchers.emptyBody', 'Record your first voucher to get started.')}
                            </p>
                            {!isClosedYear && (
                              <button
                                type="button"
                                onClick={() => navigate('/vouchers/new')}
                                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-crimson-700"
                              >
                                <Plus size={13} strokeWidth={2.5} />
                                {t('vouchers.emptyCta', 'Record your first transaction')}
                              </button>
                            )}
                          </div>
                        ) : (
                          <div>
                            <p className="text-sm font-medium text-slate-600">
                              {t('vouchers.noMatches', 'No transactions match these filters.')}
                            </p>
                            <button
                              type="button"
                              onClick={() => setSearchParams({}, { replace: true })}
                              className="mt-2 text-xs font-medium text-crimson-600 hover:underline"
                            >
                              {t('vouchers.clearFilters', 'Clear filters')}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                  {pageRows.map((d) => (
                    <tr key={d.id} className={`border-b border-slate-50 ${selected.has(d.id) ? 'bg-blue-50' : ''}`}>
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          checked={selected.has(d.id)}
                          onChange={() => toggleSelect(d.id)}
                          className="h-4 w-4 rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
                        />
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {formatDate(d.date)}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-400">
                        {d.updatedAt ? formatDateTime(d.updatedAt) : '—'}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-700">
                        {d.number || (
                          String(d.id ?? '').startsWith('local-') ? (
                            <span className="text-sky-600" title={t('vouchers.localNumberHint', 'Temporary local number — replaced by the official voucher number once synced')}>
                              #LOCAL-{String(d.id).slice(6)}
                            </span>
                          ) : (
                            <span className="text-slate-400">{t('vouchers.draft', '— draft —')}</span>
                          )
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {docTypeLabel(d.docType, t)}
                      </td>
                      <td className="px-4 py-2 text-slate-700">{partyName(d)}</td>
                      <td className="px-4 py-2 text-right font-mono text-slate-800">
                        {fmt(effectiveAmount(d))}
                      </td>
                      <td className="px-4 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          {String(d.id ?? '').startsWith('local-') && (
                            <span
                              title={t('vouchers.savedLocallyHint', 'Saved on this device — posted officially as soon as the device syncs')}
                              className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-medium text-sky-700"
                            >
                              {t('status.queuedForPosting', '⏳ Queued for posting')}
                            </span>
                          )}
                          <StatusPill status={orderStatusOf(d) ?? d.status} />
                          {'_pendingSync' in d && (d as { _pendingSync?: boolean })._pendingSync && (
                            <span title={t('vouchers.pendingSyncHint', 'Pending sync to server')} className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              <RefreshCw size={10} className="animate-spin" />
                              {t('vouchers.syncShort', 'sync')}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-center">
                        {(d.docType === 'sales-invoice' || d.docType === 'purchase-invoice') && d.status === 'posted' ? (() => {
                          const ps = getPaymentStatus(d)
                          return (
                            <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${ps.status === 'paid' ? 'bg-emerald-100 text-emerald-700' :
                                ps.status === 'partial' ? 'bg-amber-100 text-amber-700' :
                                  'bg-slate-100 text-slate-500'
                              }`}>
                              {ps.status === 'paid' ? t('vouchers.paid', 'Paid') : ps.status === 'partial' ? `${t('vouchers.partialPaid', 'Partial')} (${Math.round((ps.paid / (effectiveAmount(d) || 1)) * 100)}%)` : t('vouchers.unpaid', 'Unpaid')}
                            </span>
                          )
                        })() : '—'}
                      </td>
                      <td className="px-4 py-2 text-center">
                        {d.voidedItems && d.voidedItems.length > 0 ? (
                          <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                            {d.voidedItems.length} {d.voidedItems.length > 1 ? t('vouchers.itemsVoidedPlural', 'items voided') : t('vouchers.itemsVoidedSingular', 'item voided')}
                          </span>
                        ) : d.status === 'void' ? (
                          <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                            {t('vouchers.fullVoid', 'Full Void')}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="relative inline-block">
                          <button
                            onClick={(e) => {
                              if (menuFor === d.id) { setMenuFor(null); return }
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                              setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
                              setMenuFor(d.id)
                            }}
                            className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                            aria-label={t('common.actions', 'Actions')}
                            aria-expanded={menuFor === d.id}
                          >
                            <MoreVertical size={14} />
                          </button>
                          {menuFor === d.id && (
                            <>
                              <div
                                className="fixed inset-0 z-10"
                                onClick={() => setMenuFor(null)}
                              />
                              <div className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg" style={{ top: menuPos.top, right: menuPos.right }}>
                                <button
                                  onClick={() => {
                                    setMenuFor(null)
                                    setViewDoc(d)
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye size={13} />
                                  {t('vouchers.view', 'View')}
                                </button>
                                {isClosedYear && (
                                  <div className="border-t border-slate-100 bg-amber-50/60 px-3 py-1.5 text-xs text-amber-800 font-medium italic">
                                    {t('vouchers.closedPeriodReadOnly', 'Closed Period (Read-Only)')}
                                  </div>
                                )}
                                {!isClosedYear && d.status === 'draft' && (
                                  <button
                                    onClick={() => editDraft(d)}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                  >
                                    <Pencil size={13} />
                                    {t('vouchers.editDraft', 'Edit draft')}
                                  </button>
                                )}
                                {!isClosedYear && d.status === 'draft' && (
                                  <button
                                    onClick={() => {
                                      setMenuFor(null)
                                      deleteDoc(d.id)
                                    }}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
                                  >
                                    <Trash2 size={13} />
                                    {t('vouchers.deleteDraft', 'Delete draft')}
                                  </button>
                                )}
                                {d.status === 'posted' && d.docType === 'sales-invoice' && (
                                  <button
                                    onClick={() => {
                                      setMenuFor(null)
                                      downloadPdf(d)
                                    }}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                  >
                                    <Printer size={13} />
                                    {t('vouchers.exportPdf', 'Export PDF')}
                                  </button>
                                )}
                                {!isClosedYear && d.status === 'posted' && (
                                  <>
                                    <button
                                      onClick={() => {
                                        setMenuFor(null)
                                        voidDoc(d.id)
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
                                    >
                                      {t('vouchers.void', 'Void')}
                                    </button>
                                    <button
                                      onClick={async () => {
                                        setMenuFor(null)
                                        if (!window.confirm(t('vouchers.confirmReopen', 'Reopen (unpost) this transaction? This will delete the journal entry and clear the transaction number. You can then edit and re-post it.'))) return
                                        try {
                                          await api(`/documents/${d.id}/reopen`, { method: 'POST' })
                                          pushToast('success', t('vouchers.reopened', 'Transaction reopened — edit and re-post when ready'))
                                          navigate(`/vouchers/edit/${d.id}`)
                                        } catch (err) {
                                          pushToast('error', t('vouchers.reopenFailed', 'Reopen failed'), err instanceof Error ? err.message : String(err))
                                        }
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-amber-600 hover:bg-amber-50"
                                    >
                                      {t('vouchers.reopen', 'Reopen')}
                                    </button>
                                  </>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination controls */}
            {pagState.total > 0 && (
              <div className="mt-4 flex items-center justify-between gap-2">
                <Pagination state={pagState} actions={pagActions} />
              </div>
            )}

          </>
        )}

      {/* Print modal */}
      {printDoc && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-white">
          <PrintVoucher
            doc={printDoc}
            accounts={accounts}
            partyName={partyName(printDoc)}
            orgName={companyProfile.companyName}
            orgAddress={companyProfile.companyAddress}
            orgPan={companyProfile.companyPan}
            orgContact={companyProfile.companyContact}
            orgEmail={companyProfile.companyEmail}
            orgLogo={companyProfile.companyLogo}
          />
        </div>
      )}

      {/* Voucher detail modal */}
      {viewDoc && (() => {
        const additiveTaxLines = (viewDoc.taxLines || []).filter((tl: TaxLine) => tl.nature === 'additive')
        const withholdingTaxLines = (viewDoc.taxLines || []).filter((tl: TaxLine) => tl.nature === 'withholding')
        const totalAdditiveTax = additiveTaxLines.reduce((s: number, tl: TaxLine) => s + (tl.amount || 0), 0)
        const totalWithholding = withholdingTaxLines.reduce((s: number, tl: TaxLine) => s + (tl.amount || 0), 0)
        const subTotal = viewDoc.netTotal || viewDoc.grossTotal || 0
        const discountAmt = viewDoc.discountTotal || 0
        const taxable = subTotal - discountAmt
        const grandTotal = viewDoc.grossTotal || 0

        function numWords(n: number): string {
          if (n === 0) return 'Zero'
          const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
            'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
          const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
          const conv = (v: number): string => {
            if (v === 0) return ''
            if (v < 20) return ones[v]
            if (v < 100) return tens[Math.floor(v / 10)] + (v % 10 ? ' ' + ones[v % 10] : '')
            if (v < 1000) return ones[Math.floor(v / 100)] + ' Hundred' + (v % 100 ? ' and ' + conv(v % 100) : '')
            if (v < 100000) return conv(Math.floor(v / 1000)) + ' Thousand' + (v % 1000 ? ' ' + conv(v % 1000) : '')
            if (v < 10000000) return conv(Math.floor(v / 100000)) + ' Lakh' + (v % 100000 ? ' ' + conv(v % 100000) : '')
            return conv(Math.floor(v / 10000000)) + ' Crore' + (v % 10000000 ? ' ' + conv(v % 10000000) : '')
          }
          const whole = Math.floor(Math.abs(n))
          const dec = Math.round((Math.abs(n) - whole) * 100)
          let r = conv(whole) + ' Rupees'
          if (dec > 0) r += ' and ' + conv(dec) + ' Paisa'
          return r + ' Only'
        }

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/50" />
            <div className="relative z-10 max-h-[90vh] w-full overflow-y-auto rounded-xl bg-white shadow-2xl print:shadow-none print:max-w-full print:max-h-full print:rounded-none">

              {/* ── Header ──────────────────────────────────── */}
              {(() => {
                const isSimplified = simplifiedInv.enabled && grandTotal > 0 && grandTotal < simplifiedInv.threshold
                return (
                  <div className="border-b border-slate-200 bg-slate-50 px-8 py-5 text-center rounded-t-xl print:bg-white print:rounded-none">
                    <h1 className="text-xl font-bold tracking-tight text-slate-900">
                      {companyProfile.companyName?.trim().replace(/\s+/g, ' ') || t('sidebar.orgName', 'स्यस्यः धुकू')}
                    </h1>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {isSimplified ? t('vouchers.taxInvoiceSimplified', 'Tax Invoice (VAT Inclusive)') : t('vouchers.taxInvoice', 'Tax Invoice / Transaction')}
                    </p>
                  </div>
                )
              })()}

              {/* ── Voucher Info Bar ────────────────────────── */}
              <div className="flex items-center justify-between border-b border-slate-200 px-8 py-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {docTypeLabel(viewDoc.docType, t)}
                  </h2>
                  <div className="mt-0.5 font-mono text-sm text-slate-500">
                    {viewDoc.number || t('vouchers.draft', '— draft —')}
                  </div>
                </div>
                <div className="text-right">
                  <div className={`inline-block rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide ${viewDoc.status === 'posted' ? 'bg-emerald-100 text-emerald-700' :
                      viewDoc.status === 'void' ? 'bg-red-100 text-red-700' :
                        'bg-slate-100 text-slate-600'
                    }`}>
                    {viewDoc.status}
                  </div>
                  <div className="mt-1 text-sm text-slate-600">{formatDate(viewDoc.date)}</div>
                </div>
              </div>

              {/* ── Party Info ──────────────────────────────── */}
              <div className="border-b border-slate-200 px-8 py-4">
                <div className="grid grid-cols-2 gap-6 text-sm">
                  <div>
                    <span className="text-xs font-medium uppercase tracking-wide text-slate-400">{t('vouchers.billTo', 'Bill To')}</span>
                    <p className="mt-1 font-semibold text-slate-900">{partyName(viewDoc) || '—'}</p>
                  </div>
                  {viewDoc.paymentMethod && (
                    <div className="text-right">
                      <span className="text-xs font-medium uppercase tracking-wide text-slate-400">{t('vouchers.payment', 'Payment')}</span>
                      <p className="mt-1 capitalize text-slate-700">{viewDoc.paymentMethod}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* ── Items Table ─────────────────────────────── */}
              {viewDoc.lines && viewDoc.lines.length > 0 ? (
                <div className="px-8 py-4">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b-2 border-slate-300 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="w-8 py-2.5">#</th>
                        <th className="py-2.5">{t('vouchers.description', 'Description')}</th>
                        <th className="w-16 py-2.5 text-right">{t('vouchers.qty', 'Qty')}</th>
                        <th className="w-24 py-2.5 text-right">{t('vouchers.rate', 'Rate')}</th>
                        <th className="w-28 py-2.5 text-right">{t('common.amount', 'Amount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewDoc.lines.map((l, i) => (
                        <tr key={l.id || i} className="border-b border-slate-100">
                          <td className="py-2.5 text-center text-slate-400">{i + 1}</td>
                          <td className="py-2.5">
                            <span className="font-medium text-slate-800">
                              {l.item && typeof l.item === 'object' ? l.item.name : l.description || '—'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-mono text-slate-700">{l.qty ?? '—'}</td>
                          <td className="py-2.5 text-right font-mono text-slate-700">{l.rate !== undefined ? fmt(l.rate) : '—'}</td>
                          <td className="py-2.5 text-right font-mono font-medium text-slate-800">{fmt(l.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* ── Summary ──────────────────────────── */}
                  <div className="mt-4 px-0 py-0">
                    {simplifiedInv.enabled && grandTotal > 0 && grandTotal < simplifiedInv.threshold ? (
                      /* ── Simplified: VAT Inclusive ────────── */
                      <div className="text-center">
                        <div className="text-sm text-slate-500">{t('vouchers.totalAmountVatInclusive', 'Total Amount (VAT Inclusive)')}</div>
                        <div className="mt-1 font-mono text-2xl font-bold text-slate-900">Rs. {fmt(grandTotal)}</div>
                        <p className="mt-2 text-sm font-medium text-slate-600">
                          {t('vouchers.inWords', 'In words:')} {numWords(grandTotal)}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">{t('vouchers.includesAllTaxes', 'Includes all applicable taxes')}</p>
                      </div>
                    ) : (
                      /* ── Full breakdown ──────────────────── */
                      <div className="ml-auto w-72 space-y-1.5 text-sm">
                        <div className="flex justify-between">
                          <span className="text-slate-500">{t('vouchers.subTotal', 'Sub Total')}</span>
                          <span className="font-mono text-slate-700">{fmt(subTotal)}</span>
                        </div>
                        {discountAmt > 0 && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">{t('vouchers.discount', 'Discount')}</span>
                            <span className="font-mono text-red-600">−{fmt(discountAmt)}</span>
                          </div>
                        )}
                        {discountAmt > 0 && (
                          <div className="flex justify-between border-t border-slate-200 pt-1.5">
                            <span className="text-slate-500">{t('vouchers.taxableAmount', 'Taxable Amount')}</span>
                            <span className="font-mono text-slate-700">{fmt(taxable)}</span>
                          </div>
                        )}
                        {totalAdditiveTax > 0 && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">{t('vouchers.tax', 'Tax')}</span>
                            <span className="font-mono text-slate-700">+{fmt(totalAdditiveTax)}</span>
                          </div>
                        )}
                        {totalWithholding > 0 && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">TDS</span>
                            <span className="font-mono text-red-600">−{fmt(totalWithholding)}</span>
                          </div>
                        )}
                        <div className="flex justify-between border-t-2 border-slate-300 pt-2 text-base">
                          <span className="font-bold text-slate-900">{t('vouchers.total', 'Total')}</span>
                          <span className="font-mono font-bold text-slate-900">Rs. {fmt(grandTotal)}</span>
                        </div>
                        <p className="pt-1 text-sm font-medium text-slate-600">
                          {t('vouchers.inWords', 'In words:')} {numWords(grandTotal)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ) : viewDoc.journalLines && viewDoc.journalLines.length > 0 ? (
                <div className="px-8 py-4">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b-2 border-slate-300 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="py-2.5">{t('common.account', 'Account')}</th>
                        <th className="w-28 py-2.5 text-right">{t('common.debit', 'Debit')}</th>
                        <th className="w-28 py-2.5 text-right">{t('common.credit', 'Credit')}</th>
                        <th className="py-2.5">{t('common.memo', 'Memo')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewDoc.journalLines.map((l, i) => {
                        const accId = l.account && typeof l.account === 'object' ? (l.account as { id: unknown }).id : l.account
                        const a = accounts.find((x) => x.id === Number(accId))
                        return (
                          <tr key={l.id || i} className="border-b border-slate-100">
                            <td className="py-2.5 text-slate-700">{a ? `${a.code ? a.code + ' · ' : ''}${a.name}` : accId ? `#${String(accId)}` : '—'}</td>
                            <td className="py-2.5 text-right font-mono text-slate-800">{l.debit ? fmt(l.debit) : ''}</td>
                            <td className="py-2.5 text-right font-mono text-slate-800">{l.credit ? fmt(l.credit) : ''}</td>
                            <td className="py-2.5 text-slate-500">{l.memo || ''}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                    {(() => {
                      const db = (viewDoc.journalLines || []).reduce((s: number, l: { debit?: number }) => s + (l.debit || 0), 0)
                      const cr = (viewDoc.journalLines || []).reduce((s: number, l: { credit?: number }) => s + (l.credit || 0), 0)
                      const balanced = Math.abs(db - cr) < 0.001
                      return (
                        <tfoot>
                          <tr className="border-t-2 border-slate-300">
                            <td className="py-2.5 text-xs font-medium uppercase tracking-wide text-slate-500">{t('vouchers.totals', 'Totals')}</td>
                            <td className="py-2.5 text-right font-mono font-medium text-slate-800">{fmt(db)}</td>
                            <td className="py-2.5 text-right font-mono font-medium text-slate-800">{fmt(cr)}</td>
                            <td className={`py-2.5 text-xs font-medium ${balanced ? 'text-emerald-600' : 'text-red-600'}`}>
                              {balanced ? t('vouchers.balanced', '✓ balanced') : `${t('vouchers.diffLabel', 'diff')} ${fmt(db - cr)}`}
                            </td>
                          </tr>
                        </tfoot>
                      )
                    })()}
                  </table>
                </div>
              ) : null}

              {/* ── Narration ──────────────────────────────── */}
              {viewDoc.narration && (
                <div className="border-t border-slate-200 px-8 py-3">
                  <span className="text-xs font-medium uppercase tracking-wide text-slate-400">{t('vouchers.remarks', 'Remarks')}</span>
                  <p className="mt-0.5 text-sm text-slate-600">{viewDoc.narration}</p>
                </div>
              )}

              {/* ── Linked Receipts (sales/purchase invoices only) ── */}
              {viewDoc.status === 'posted' && (viewDoc.docType === 'sales-invoice' || viewDoc.docType === 'purchase-invoice') && (() => {
                const invId = viewDoc.id
                const invParty = viewDoc.party && typeof viewDoc.party === 'object' ? (viewDoc.party as { id: number }).id : viewDoc.party
                const receipts = docs.filter((d) => {
                  if (d.status !== 'posted') return false
                  if (d.docType !== 'receipt-voucher' && d.docType !== 'payment-voucher') return false
                  const raw = (d as any).linkedInvoice
                  const lid = raw && typeof raw === 'object' ? raw.id : raw
                  return Number(lid) === invId
                })
                const unlinkedReceipts = docs.filter((d) => {
                  if (d.status !== 'posted') return false
                  if (d.docType !== 'receipt-voucher' && d.docType !== 'payment-voucher') return false
                  const raw = (d as any).linkedInvoice
                  const lid = raw && typeof raw === 'object' ? raw.id : raw
                  if (lid) return false
                  const dParty = d.party && typeof d.party === 'object' ? (d.party as { id: number }).id : d.party
                  return Number(dParty) === Number(invParty)
                })
                const allReceipts = [...receipts, ...unlinkedReceipts].sort((a, b) => {
                  const cmp = (a.date || '').localeCompare(b.date || '')
                  return receiptSortAsc ? cmp : -cmp
                })
                const totalPaid = allReceipts.reduce((s, d) => s + (Number(d.grossTotal) || 0), 0)
                const ps = getPaymentStatus(viewDoc)

                return (
                  <>
                    <div className="border-t border-slate-200 px-8 py-4">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-slate-700">
                          Receipts & Payments ({allReceipts.length})
                        </h3>
                        <button
                          onClick={() => {
                            const type = viewDoc.docType === 'sales-invoice' ? 'receipt-voucher' : 'payment-voucher'
                            const params = new URLSearchParams()
                            if (invParty) params.set('party', String(invParty))
                            params.set('linkedInvoice', String(invId))
                            setViewDoc(null)
                            navigate(`/vouchers/new/${type}?${params.toString()}`)
                          }}
                          className="flex items-center gap-1 rounded bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-crimson-700"
                        >
                          <span>{t('vouchers.createReceipt', '+ Create Receipt')}</span>
                        </button>
                      </div>

                      {allReceipts.length === 0 ? (
                        <p className="text-sm text-slate-400">{t('vouchers.noReceipts', 'No receipts recorded yet.')}</p>
                      ) : (
                        <>
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                                <th className="py-2 cursor-pointer select-none hover:text-slate-700" onClick={() => setReceiptSortAsc(!receiptSortAsc)}>
                                  {t('common.date', 'Date')} {receiptSortAsc ? '↑' : '↓'}
                                </th>
                                <th className="py-2">{t('vouchers.columnNumber', 'Transaction No.')}</th>
                                <th className="py-2 text-right">{t('common.amount', 'Amount')}</th>
                                <th className="py-2 text-center">{t('common.type', 'Type')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {allReceipts.map((r) => {
                                const raw = (r as any).linkedInvoice
                                const lid = raw && typeof raw === 'object' ? raw.id : raw
                                const isLinked = Number(lid) === invId
                                return (
                                  <tr key={r.id} className="border-b border-slate-50">
                                    <td className="py-2 text-slate-600">{formatDate(r.date)}</td>
                                    <td className="py-2 font-mono text-slate-700">{r.number || `#${r.id}`}</td>
                                    <td className="py-2 text-right font-mono font-medium text-slate-800">Rs. {fmt(Number(r.grossTotal) || 0)}</td>
                                    <td className="py-2 text-center">
                                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${isLinked ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-500'
                                        }`}>
                                        {isLinked ? t('vouchers.linked', 'Linked') : t('vouchers.general', 'General')}
                                      </span>
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                            <tfoot>
                              <tr className="border-t-2 border-slate-300 font-medium">
                                <td colSpan={2} className="py-2 text-xs uppercase text-slate-500">{t('vouchers.totalPaid', 'Total Paid')}</td>
                                <td className="py-2 text-right font-mono text-slate-800">Rs. {fmt(totalPaid)}</td>
                                <td />
                              </tr>
                            </tfoot>
                          </table>
                          <div className="mt-2 flex items-center gap-3 text-xs">
                            <span className={`rounded-full px-2 py-0.5 font-bold ${ps.status === 'paid' ? 'bg-emerald-100 text-emerald-700' :
                                ps.status === 'partial' ? 'bg-amber-100 text-amber-700' :
                                  'bg-slate-100 text-slate-500'
                              }`}>
                              {ps.status === 'paid' ? t('vouchers.fullyPaid', 'Fully Paid') : ps.status === 'partial' ? `${t('vouchers.partialPaid', 'Partial')} (${Math.round((ps.paid / (effectiveAmount(viewDoc) || 1)) * 100)}%)` : t('vouchers.unpaid', 'Unpaid')}
                            </span>
                            <span className="text-slate-500">
                              {t('vouchers.outstanding', 'Outstanding:')} Rs. {fmt(ps.outstanding)} {t('vouchers.ofAmount', 'of')} Rs. {fmt(effectiveAmount(viewDoc))}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )
              })()}

              {/* ── Voided Items Section ──────────────────── */}
              {viewDoc.voidedItems && viewDoc.voidedItems.length > 0 && (
                <div className="border-t border-slate-200 px-8 py-4 bg-red-50/50">
                  <h3 className="text-sm font-semibold text-red-700 mb-3">
                    {t('vouchers.voidedItemsTitle', 'Voided Items')} ({viewDoc.voidedItems.length})
                  </h3>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-red-200 text-left text-xs uppercase tracking-wide text-red-600">
                        <th className="py-2">#</th>
                        <th className="py-2">{t('vouchers.item', 'Item')}</th>
                        <th className="py-2 text-right">{t('vouchers.qtyToVoid', 'Qty to void')}</th>
                        <th className="py-2 text-right">{t('common.amount', 'Amount')}</th>
                        <th className="py-2">{t('vouchers.reason', 'Reason')}</th>
                        <th className="py-2">{t('vouchers.creditDebitNote', 'Credit/Debit Note')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewDoc.voidedItems.map((vi: any, idx: number) => {
                        const line = viewDoc.lines?.[vi.itemIndex]
                        const amt = (Number(line?.rate) || 0) * vi.quantity
                        return (
                          <tr key={idx} className="border-b border-red-100">
                            <td className="py-2 text-red-600">{vi.itemIndex + 1}</td>
                            <td className="py-2 text-red-700 line-through">{line?.description || 'Item'}</td>
                            <td className="py-2 text-right text-red-600">{vi.quantity} / {line?.qty || 1}</td>
                            <td className="py-2 text-right font-mono text-red-700">Rs. {fmt(amt)}</td>
                            <td className="py-2 text-red-600 text-xs">{vi.reason || '—'}</td>
                            <td className="py-2">
                              {vi.noteNumber ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                                  {vi.noteNumber}
                                </span>
                              ) : vi.creditNoteId ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-medium text-red-700">
                                  CN/DN #{vi.creditNoteId}
                                </span>
                              ) : '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-red-300 font-medium">
                        <td colSpan={3} className="py-2 text-xs uppercase text-red-600">{t('vouchers.totalVoidAmountLabel', 'Total Void Amount')}</td>
                        <td className="py-2 text-right font-mono text-red-700">Rs. {fmt(viewDoc.voidedAmount || 0)}</td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {/* ── Action Bar ─────────────────────────────── */}
              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-8 py-4 rounded-b-xl print:hidden">
                <div>
                  {isClosedYear ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">
                      <Lock size={12} /> {t('vouchers.closedReadOnly', 'Closed Fiscal Year · Read-Only')}
                    </span>
                  ) : (
                    viewDoc.status === 'draft' && (
                      <div className="flex gap-2">
                        <button onClick={() => { setViewDoc(null); deleteDoc(viewDoc.id) }}
                          className="rounded border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50">
                          {t('common.delete', 'Delete')}
                        </button>
                        <button onClick={() => editDraft(viewDoc)}
                          className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                          {t('vouchers.editDraft', 'Edit Draft')}
                        </button>
                      </div>
                    )
                  )}
                </div>
                <div className="flex gap-2">
                  {viewDoc.status === 'posted' && (
                    <>
                      <button onClick={() => setPrintDoc(viewDoc)}
                        className="flex items-center gap-1.5 rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                        <Printer size={14} /> {t('common.print', 'Print')}
                      </button>
                      {!isClosedYear && (
                        <button
                          onClick={async () => {
                            if (!window.confirm(t('vouchers.confirmReopen', 'Reopen (unpost) this transaction? This will delete the journal entry and clear the transaction number. You can then edit and re-post it.'))) return
                            try {
                              await api(`/documents/${viewDoc.id}/reopen`, { method: 'POST' })
                              pushToast('success', t('vouchers.reopened', 'Transaction reopened — edit and re-post when ready'))
                              setViewDoc(null)
                              navigate(`/vouchers/edit/${viewDoc.id}`)
                            } catch (err) {
                              pushToast('error', t('vouchers.reopenFailed', 'Reopen failed'), err instanceof Error ? err.message : String(err))
                            }
                          }}
                          className="flex items-center gap-1.5 rounded border border-amber-300 px-3 py-1.5 text-sm font-medium text-amber-700 hover:bg-amber-50"
                        >
                          {t('vouchers.reopen', 'Reopen')}
                        </button>
                      )}
                    </>
                  )}
                  {viewDoc.docType === 'sales-quote' && !isClosedYear && (
                    <button
                      onClick={async () => {
                        try {
                          const res = await api<{ invoiceId: number; grossTotal: number }>(
                            `/documents/${viewDoc.id}/copy-to-invoice`,
                            { method: 'POST', immediate: true }, // server-side copy; needs the created id back
                          )
                          pushToast(
                            'success',
                            t('vouchers.invoiceFromQuote', 'Invoice created from quote'),
                            `${t('vouchers.draftInvoiceBody', 'Draft sales invoice')} #${res.invoiceId} — ${t('vouchers.draftInvoiceHint', 'review and post it.')}`,
                          )
                          setViewDoc(null)
                          navigate(`/vouchers/edit/${res.invoiceId}`)
                        } catch (err) {
                          pushToast('error', t('vouchers.copyFailed', 'Copy failed'), err instanceof Error ? err.message : String(err))
                        }
                      }}
                      className="flex items-center gap-1.5 rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                    >
                      <FileText size={14} /> {t('vouchers.copyToInvoice', 'Copy to Invoice')}
                    </button>
                  )}
                  <button onClick={() => setViewDoc(null)}
                    className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700">
                    {t('common.close', 'Close')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Void Items Dialog ──────────────────────────── */}
      {voidDialogDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 print:hidden">
          <div className="mx-4 w-full rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{t('vouchers.voidItems', 'Void Items')}</h2>
                <p className="text-sm text-slate-500">
                  {voidDialogDoc.number || t('status.draft', 'Draft')} — {voidDialogDoc.docType}
                </p>
              </div>
              <button onClick={() => { setVoidDialogDoc(null); setVoidItems([]) }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto px-6 py-4">
              <p className="mb-3 text-sm text-slate-600">
                {t('vouchers.selectItemsToVoid', 'Select items to void. A credit/debit note will be created for the voided amounts.')}
              </p>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="w-10 py-2"></th>
                    <th className="py-2">{t('vouchers.item', 'Item')}</th>
                    <th className="w-20 py-2 text-right">{t('vouchers.qty', 'Qty')}</th>
                    <th className="w-24 py-2 text-right">{t('common.amount', 'Amount')}</th>
                    <th className="w-24 py-2 text-right">{t('vouchers.qtyToVoid', 'Qty to void')}</th>
                    <th className="w-40 py-2">{t('vouchers.reason', 'Reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(voidDialogDoc.lines || []).map((line: any, idx: number) => {
                    const isSelected = voidItems.some(vi => vi.itemIndex === idx)
                    const voidItem = voidItems.find(vi => vi.itemIndex === idx)
                    return (
                      <tr key={idx} className={"border-b border-slate-100 " + (isSelected ? 'bg-amber-50' : '')}>
                        <td className="py-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {
                              if (isSelected) {
                                setVoidItems(prev => prev.filter(vi => vi.itemIndex !== idx))
                              } else {
                                setVoidItems(prev => [...prev, {
                                  itemIndex: idx,
                                  quantity: Number(line.qty) || 1,
                                  reason: '',
                                }])
                              }
                            }}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                        </td>
                        <td className="py-2 text-slate-700">{line.description || t('vouchers.itemN', 'Item ') + (idx + 1)}</td>
                        <td className="py-2 text-right text-slate-600">{line.qty || 1}</td>
                        <td className="py-2 text-right text-slate-700">Rs. {fmt(Number(line.amount) || 0)}</td>
                        <td className="py-2 text-right">
                          {isSelected && (
                            <input
                              type="number"
                              min={1}
                              max={Number(line.qty) || 1}
                              value={voidItem?.quantity || 1}
                              onChange={(e) => {
                                const qty = Math.min(Number(e.target.value) || 1, Number(line.qty) || 1)
                                setVoidItems(prev => prev.map(vi =>
                                  vi.itemIndex === idx ? { ...vi, quantity: qty } : vi
                                ))
                              }}
                              className="w-16 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                            />
                          )}
                        </td>
                        <td className="py-2">
                          {isSelected && (
                            <input
                              type="text"
                              value={voidItem?.reason || ''}
                              onChange={(e) => {
                                setVoidItems(prev => prev.map(vi =>
                                  vi.itemIndex === idx ? { ...vi, reason: e.target.value } : vi
                                ))
                              }}
                              placeholder={t('vouchers.reasonForVoid', 'Reason for void')}
                              className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                            />
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              {voidItems.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-amber-800">{t('vouchers.totalVoidAmount', 'Total void amount:')}</span>
                    <span className="font-semibold text-amber-900">
                      Rs. {fmt(voidItems.reduce((sum, vi) => {
                        const line = voidDialogDoc.lines?.[vi.itemIndex]
                        return sum + (Number(line?.rate) || 0) * vi.quantity
                      }, 0))}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-amber-700">
                    A {voidItems.length === (voidDialogDoc.lines || []).length ? t('vouchers.fullVoidNote', 'full void') : t('vouchers.creditDebitNote', 'credit/debit note')} {t('vouchers.voidAmountNote', 'will be created for this amount.')}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
              <button onClick={() => { setVoidDialogDoc(null); setVoidItems([]) }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={submitPartialVoid}
                disabled={voidItems.length === 0 || voidLoading}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {voidLoading ? t('vouchers.voiding', 'Voiding…') : voidItems.length === (voidDialogDoc.lines || []).length ? t('vouchers.fullVoid', 'Full Void') : t('vouchers.createNoteAndVoid', 'Create Credit/Debit Note & Void')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── AI import wizard (prompt → paste → review → save) ───── */}
      {aiImportOpen && (
        <AIImportTransactionsModal
          docTypes={enabledDocTypes
            .filter((dt) => AI_IMPORT_SUPPORTED_TYPES.has(dt.value))
            .map((dt) => ({ value: dt.value, label: dt.label }))}
          parties={parties}
          accounts={accounts}
          companyName={companyProfile.companyName}
          fiscalYear={selectedYear}
          isClosedYear={isClosedYear}
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            load()
          }}
        />
      )}

      {/* ── CSV import preview (creates drafts only) ───── */}
      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          rowErrors={importRowErrors}
          label={t('vouchers.importPreviewLabel', 'Transactions')}
          onClose={() => {
            setImportData(null)
            setImportRowErrors([])
          }}
          onImported={() => {
            setImportRowErrors([])
            load()
          }}
        />
      )}
    </div>
  )
}
