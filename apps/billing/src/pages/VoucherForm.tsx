import React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { pushToast } from '../lib/toast'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Coins,
  FileCheck2,
  FilePenLine,
  HandCoins,
  ListCollapse,
  ListPlus,
  Minus,
  Package,
  Plus,
  RefreshCcw,
  Repeat,
  Settings2,
  ShoppingCart,
  Truck,
  Trash2,
  Undo2,
  Lock,
  Warehouse,
} from 'lucide-react'
import NepaliDateInput from '../components/NepaliDateInput'
import OutstandingInvoices from '../components/OutstandingInvoices'
import AccountSelect from '../components/AccountSelect'
import TransactionLine, { subledgerSelectorForAccount } from '../components/TransactionLine'
import EntryCard from '../components/EntryCard'
import VoucherNotesCard from '../components/VoucherNotesCard'
import PageGuide from '../components/PageGuide'
import NewTransactionChooser from '../components/NewTransactionChooser'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import { useBalanceSnap } from '../components/BalanceBar'
import { api, fmt, useSyncState } from '../lib/api'
import { useT } from '../lib/i18n'
import { pickGoverningSeries, nextSeriesNumber, seriesNeedsManualNumber } from '../lib/numberSeries'
import { useCachedList } from '../lib/useCachedList'
import { useCalendar } from '../lib/calendar'
import { calcEval } from '../lib/calcEval'
import { focusCell, handleGridKeyDown } from '../lib/gridNav'
import { calcDoc, type LineInput } from '../lib/transactionCalc'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useFiscalYear } from '../lib/fiscalYear'
import { todayAD, getDateLocale } from '../lib/nepaliDate'
import { useSetupStatus } from '../lib/setup'
import { numberToNepaliWords } from '../lib/nepaliNumbers'
import { isImplementedType, prefixFor } from '@shared/transactionCatalog'
import {
  DOC_TYPE_LABELS,
  type Account,
  type BillingSettings,
  type Currency,
  CURRENCIES,
  type DocSequence,
  type DocType,
  type Document,
  type Item,
  type Party,
  type StockLevel,
  type TaxNature,
  type TaxType,
  normalizeDocType,
} from '../lib/types'

/* ── Types ─────────────────────────────────────────────────────── */

type LineDraft = LineInput
interface JLineDraft {
  key: string; id?: string; account: string; debit: string; credit: string; memo: string
}
interface TaxLineDraft {
  key: string; id?: string; taxType: string; nature: TaxNature; rate: string
}

const emptyLine = (): LineInput => ({
  key: crypto.randomUUID(), item: '', description: '', unit: '', qty: '', rate: '', taxType: '', taxRate: '', amount: '',
  discountPct: '', discountAmt: '', account: '', subAccount: '',
})
const emptyJLine = (): JLineDraft => ({
  key: crypto.randomUUID(), account: '', debit: '', credit: '', memo: '',
})

/* ── Helpers ───────────────────────────────────────────────────── */

const INVENTORY_TYPES = ['sales-invoice', 'delivery-challan', 'grn', 'purchase-invoice', 'credit-note', 'debit-note']
const CASH_TYPES = ['payment-voucher', 'receipt-voucher']
/** Order document types — confirmed, never posted (see the server's /post handler). */
const ORDER_TYPES = ['sales-order', 'purchase-order']

/** Document types that render the item line table (Item / Account / Sub-account / Qty / Rate).
 * Receipt / payment are cash types and use the cash panel instead; journal / contra use their own UI. */
export function isItemDocType(docType: string): boolean {
  return ['sales-quote', 'sales-order', 'sales-invoice', 'purchase-order', 'purchase-invoice',
    'credit-note', 'debit-note', 'petty-cash-voucher', 'grn', 'delivery-challan'].includes(docType)
}
const fmtQty = (n: number) =>
  Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '0'

function safeRelId(v: unknown): number | string | undefined {
  if (v == null || v === '') return undefined
  if (typeof v === 'object' && 'id' in v) return safeRelId((v as { id: unknown }).id)
  const n = Number(v)
  if (!Number.isNaN(n) && Number.isFinite(n)) return n
  const str = String(v).trim()
  return str || undefined
}

export const DOC_TYPE_META: Record<string, {
  icon: React.ReactNode
  activeClasses: string
  inactiveClasses: string
  textClasses: string
  shortLabel: string
  /** Dictionary key for `shortLabel` — resolves through `t()` so the chips
   *  in the transaction picker render in the active language. */
  shortLabelKey: string
  category: 'sales' | 'purchase' | 'cash' | 'journal' | 'stock'
}> = {
  'sales-quote': {
    icon: <ClipboardList size={20} className="shrink-0" />,
    activeClasses: 'border-indigo-500 bg-indigo-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-indigo-700',
    shortLabel: 'Quote',
    shortLabelKey: 'docType.quote',
    category: 'sales',
  },
  'sales-order': {
    icon: <FileCheck2 size={20} className="shrink-0" />,
    activeClasses: 'border-indigo-500 bg-indigo-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-indigo-700',
    shortLabel: 'Sales Order',
    shortLabelKey: 'docType.salesOrder',
    category: 'sales',
  },
  'sales-invoice': {
    icon: <ShoppingCart size={20} className="shrink-0" />,
    activeClasses: 'border-crimson-500 bg-crimson-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-crimson-700',
    shortLabel: 'Sales Invoice',
    shortLabelKey: 'docType.salesInvoice',
    category: 'sales',
  },
  'purchase-invoice': {
    icon: <Package size={20} className="shrink-0" />,
    activeClasses: 'border-blue-500 bg-blue-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-blue-700',
    shortLabel: 'Purchase Invoice',
    shortLabelKey: 'docType.purchaseInvoice',
    category: 'purchase',
  },
  'purchase-order': {
    icon: <FileCheck2 size={20} className="shrink-0" />,
    activeClasses: 'border-blue-500 bg-blue-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-blue-700',
    shortLabel: 'Purchase Order',
    shortLabelKey: 'docType.purchaseOrder',
    category: 'purchase',
  },
  'payment-voucher': {
    icon: <HandCoins size={20} className="shrink-0" />,
    activeClasses: 'border-amber-500 bg-amber-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-amber-700',
    shortLabel: 'Payment',
    shortLabelKey: 'docType.paymentVoucher',
    category: 'cash',
  },
  'receipt-voucher': {
    icon: <ClipboardList size={20} className="shrink-0" />,
    activeClasses: 'border-emerald-500 bg-emerald-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-emerald-700',
    shortLabel: 'Receipt',
    shortLabelKey: 'docType.receiptVoucher',
    category: 'cash',
  },
  'credit-note': {
    icon: <Undo2 size={20} className="shrink-0 text-amber-600" />,
    activeClasses: 'border-amber-500 bg-amber-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-amber-700',
    shortLabel: 'Credit Note',
    shortLabelKey: 'docType.creditNote',
    category: 'sales',
  },
  'debit-note': {
    icon: <RefreshCcw size={20} className="shrink-0 text-slate-600" />,
    activeClasses: 'border-slate-500 bg-slate-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-slate-700',
    shortLabel: 'Debit Note',
    shortLabelKey: 'docType.debitNote',
    category: 'sales',
  },
  'petty-cash-voucher': {
    icon: <Coins size={20} className="shrink-0" />,
    activeClasses: 'border-amber-500 bg-amber-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-amber-700',
    shortLabel: 'Petty Cash',
    shortLabelKey: 'docType.pettyCashVoucher',
    category: 'cash',
  },
  grn: {
    icon: <Warehouse size={20} className="shrink-0" />,
    activeClasses: 'border-blue-500 bg-blue-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-blue-700',
    shortLabel: 'Goods Receipt',
    shortLabelKey: 'docType.grn',
    category: 'stock',
  },
  'delivery-challan': {
    icon: <Truck size={20} className="shrink-0" />,
    activeClasses: 'border-emerald-500 bg-emerald-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-emerald-700',
    shortLabel: 'Delivery Challan',
    shortLabelKey: 'docType.deliveryChallan',
    category: 'stock',
  },
  'journal-voucher': {
    icon: <FilePenLine size={20} className="shrink-0" />,
    activeClasses: 'border-violet-500 bg-violet-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-violet-700',
    shortLabel: 'Journal Entry',
    shortLabelKey: 'docType.journalVoucher',
    category: 'journal',
  },
  contra: {
    icon: <ArrowLeftRight size={20} className="shrink-0 text-orange-600" />,
    activeClasses: 'border-orange-500 bg-orange-50',
    inactiveClasses: 'border-slate-200 hover:border-slate-300 hover:bg-slate-50',
    textClasses: 'text-orange-700',
    shortLabel: 'Contra Entry',
    shortLabelKey: 'docType.contra',
    category: 'cash',
  },
}

export const DOC_TYPE_GUIDES: Record<string, { title: string; description: string; tips: string[] }> = {
  'sales-invoice': {
    title: 'Sales Invoice Form',
    description: 'Issue tax-compliant sales invoices to customers or members. Posting debits Accounts Receivable or Cash, credits Sales Revenue, and tracks 13% VAT output where applicable.',
    tips: [
      'Select a customer/party to automatically track their ledger balance and outstanding receivables.',
      'Add items, specify quantities and unit rates, and assign VAT or discount if applicable.',
      'Click "Save draft" to prepare without affecting General Ledger, or "Save & post" to finalize.',
    ],
  },
  'sales-order': {
    title: 'Sales Order Form',
    description: 'Acknowledge confirmed customer purchase commitments before billing or dispatching inventory.',
    tips: [
      'Orders do not post to the General Ledger until converted to a Sales Invoice.',
      'Confirming an order reserves inventory and generates delivery tracking lines.',
    ],
  },
  'sales-quote': {
    title: 'Sales Quotation Form',
    description: 'Draft price estimates and formal quotations for prospective clients or members without financial commitment.',
    tips: [
      'Quotations never post to the General Ledger.',
      'Once accepted by the client, easily convert into a Sales Order or Sales Invoice.',
    ],
  },
  'purchase-invoice': {
    title: 'Purchase Bill Form',
    description: 'Record vendor bills for inventory, supplies, or services. Debits expense/inventory accounts and credits Accounts Payable or Cash.',
    tips: [
      'Attach a photo or scan of the physical vendor bill using the camera upload in Notes for audit compliance.',
      'Enter the vendor bill reference number in the Reference field for bank reconciliation.',
      'Apply TDS deduction if required under Nepal IRD withholding tax regulations.',
    ],
  },
  'purchase-order': {
    title: 'Purchase Order Form',
    description: 'Issue procurement orders to suppliers and vendors specifying items, expected prices, and terms.',
    tips: [
      'Does not create accounting liabilities until goods are received and billed.',
      'Track fulfillment against Goods Received Notes (GRN).',
    ],
  },
  'receipt-voucher': {
    title: 'Receipt Voucher Form',
    description: 'Record money received into Cash in Hand or Bank accounts from members, customers, donors, or other income sources.',
    tips: [
      'Choose the receiving Cash or Bank account where funds were deposited.',
      'Select the paying customer or member party to settle outstanding invoices.',
      'Record cheque number, mobile banking transaction ID, or bank reference in transaction notes.',
    ],
  },
  'payment-voucher': {
    title: 'Payment Voucher Form',
    description: 'Disburse funds from Cash or Bank to pay vendor bills, office expenses, utilities, or reimbursements.',
    tips: [
      'Select the source payment account (Cash Drawer or Bank Account).',
      'Select the payee party or target expense account (e.g., Office Rent, Electricity).',
      'Attach payment receipt or signed voucher slip for internal audit.',
    ],
  },
  'contra': {
    title: 'Contra Voucher Form',
    description: 'Internal transfer of funds strictly between Cash and Bank accounts (e.g. depositing cash to bank, bank-to-bank transfer).',
    tips: [
      'Contra vouchers never affect Profit & Loss (Income or Expenses) — only cash/bank balances.',
      'Select the Source Account (money out) and Destination Account (money in).',
      'For third-party payments or receipts, use Payment or Receipt vouchers instead.',
    ],
  },
  'contra-voucher': {
    title: 'Contra Voucher Form',
    description: 'Internal transfer of funds strictly between Cash and Bank accounts (e.g. depositing cash to bank, bank-to-bank transfer).',
    tips: [
      'Contra vouchers never affect Profit & Loss (Income or Expenses) — only cash/bank balances.',
      'Select the Source Account (money out) and Destination Account (money in).',
      'For third-party payments or receipts, use Payment or Receipt vouchers instead.',
    ],
  },
  'journal-voucher': {
    title: 'Journal Voucher Form',
    description: 'Manual double-entry adjusting entries for depreciation, accruals, prepayments, correction of errors, or opening balances.',
    tips: [
      'Accounting Golden Rule: Total Debits (Dr) must exactly equal Total Credits (Cr) before posting.',
      'Each line must specify an account and either a Debit or Credit amount.',
      'Use the memo field on individual lines for detailed audit context.',
    ],
  },
  'credit-note': {
    title: 'Credit Note Form',
    description: 'Issue credit notes for sales returns, overbilling corrections, or customer discounts.',
    tips: [
      'Reduces customer accounts receivable and reverses previously recognized sales revenue and VAT.',
    ],
  },
  'debit-note': {
    title: 'Debit Note Form',
    description: 'Issue debit notes to vendors for returned goods or supplier price adjustments.',
    tips: [
      'Reduces vendor accounts payable and reverses inventory or expense balances.',
    ],
  },
  'delivery-challan': {
    title: 'Delivery Challan Form',
    description: 'Generate physical delivery slips accompanying shipped goods to verify delivery receipt.',
    tips: [
      'Tracks physical movement of inventory across locations or to customer sites.',
    ],
  },
  'grn': {
    title: 'Goods Received Note (GRN) Form',
    description: 'Record incoming physical inventory shipments at the warehouse before bill receipt.',
    tips: [
      'Increases warehouse stock levels and verifies shipment quantities against the purchase order.',
    ],
  },
}

/* ── Document type switcher (compact, in the page header) ─────── */

const CATEGORY_ORDER: { key: string; labelKey: string; label: string; dot: string }[] = [
  { key: 'sales', labelKey: 'voucherType.catSales', label: 'Sales', dot: 'bg-crimson-500' },
  { key: 'purchase', labelKey: 'voucherType.catPurchase', label: 'Purchase', dot: 'bg-blue-500' },
  { key: 'cash', labelKey: 'voucherType.catCash', label: 'Cash & Bank', dot: 'bg-amber-500' },
  { key: 'stock', labelKey: 'voucherType.catStock', label: 'Stock', dot: 'bg-emerald-500' },
  { key: 'journal', labelKey: 'voucherType.catJournal', label: 'Adjustments', dot: 'bg-violet-500' },
]

const CATEGORY_DOT: Record<string, string> = Object.fromEntries(
  CATEGORY_ORDER.map((c) => [c.key, c.dot]),
)

/** True when the form holds input that only makes sense for the currently
 *  selected document type (item lines / journal lines). Switching type then
 *  needs a confirmation before the type-specific drafts are cleared. */
type TypeDependentLine = Partial<Record<
  'item' | 'description' | 'unit' | 'qty' | 'rate' | 'amount' | 'account' | 'subAccount',
  string | number | null | undefined
>>
type TypeDependentJLine = Partial<Record<
  'account' | 'debit' | 'credit' | 'memo',
  string | number | null | undefined
>>

export function hasTypeDependentInput(
  lines: readonly TypeDependentLine[],
  journalLines: readonly TypeDependentJLine[],
): boolean {
  const filled = (v: unknown) => String(v ?? '').trim() !== ''
  return (
    lines.some((l) => [l.item, l.description, l.unit, l.qty, l.rate, l.amount, l.account, l.subAccount].some(filled)) ||
    journalLines.some((l) => [l.account, l.debit, l.credit, l.memo].some(filled))
  )
}

/**
 * Normalize a fiscal-year label the way the server's `nextNumber()` does, so
 * the preview reads exactly like the posted document number.
 */
function cleanFyLabel(label?: string | null): string {
  if (!label) return ''
  return label
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
}

/**
 * The number the Auto field will show: `<prefix>-<fiscal year>-<serial>`, e.g.
 * `SI-2081-82-0001`. Prefixes come from the canonical transaction catalog
 * (`@shared/transactionCatalog`), the serial from the governing number series
 * (one past the last issued number, never below its series number).
 *
 * Display only — in Auto mode the server assigns the number on post; the form
 * never submits this preview.
 */
export function formatVoucherNumberPreview(
  docType: string,
  series: Pick<DocSequence, 'startNumber' | 'lastNumber'> | null | undefined,
  fyLabel?: string | null,
): string {
  const prefix = prefixFor(docType)
  // Mirrors the server: fall back to the AD year when the fiscal year has no
  // label (only while fiscal years are still loading).
  const label = cleanFyLabel(fyLabel) || String(new Date().getFullYear())
  const serial = String(nextSeriesNumber(series)).padStart(4, '0')
  return `${prefix}-${label}-${serial}`
}

/**
 * True when a type may be offered in the voucher type switcher: it has a
 * posting flow (planned types are registered for numbering only, never as
 * selectable vouchers) and the company enabled it.
 */
export function isSelectableVoucherType(dt: string, enabled: (dt: string) => boolean): boolean {
  return isImplementedType(dt) && enabled(dt)
}

/** Grouped type select used in the header (and as a compact row in embedded
 *  mode). Replaces the 14-tile grid that used to sit above the form fields. */
function DocTypeSwitcher({
  docType,
  labels,
  enabled,
  onChange,
}: {
  docType: DocType
  labels: Record<string, string>
  /** Transaction types the company has enabled (Settings → Transactions). */
  enabled: (dt: string) => boolean
  onChange: (dt: DocType) => void
}) {
  const t = useT()
  return (
    <label className="flex items-center gap-2">
      <span className="hidden text-xs font-medium text-slate-500 sm:inline">
        {t('voucherType.label', 'Type')}
      </span>
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[DOC_TYPE_META[docType]?.category || 'journal']}`}
        aria-hidden="true"
      />
      <select
        aria-label={t('voucherType.selectLabel', 'Transaction type')}
        value={docType}
        onChange={(e) => onChange(e.target.value as DocType)}
        className="max-w-[220px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800 outline-none focus:border-slate-500"
      >
        {CATEGORY_ORDER.map((cat) => {
          // Hide transaction types disabled for this company (Settings →
          // Transactions) and planned types that have no posting flow yet.
          // The current type stays visible so existing documents remain editable.
          const options = Object.entries(DOC_TYPE_META).filter(
            ([dt, m]) => m.category === cat.key && (dt === docType || isSelectableVoucherType(dt, enabled)),
          )
          if (options.length === 0) return null
          return (
            <optgroup key={cat.key} label={t(cat.labelKey, cat.label)}>
              {options.map(([dt, m]) => (
                <option key={dt} value={dt}>{labels[dt] || m.shortLabel}</option>
              ))}
            </optgroup>
          )
        })}
      </select>
    </label>
  )
}

type Props = {
  mode: 'create' | 'edit'
  embedded?: boolean
  onSuccess?: () => void
}

/* ── Collapsible Section ──────────────────────────────────────── */

function CollapsibleSection({
  title, open, onToggle, badge, children,
}: {
  title: string; open: boolean; onToggle: () => void; badge?: string; children: React.ReactNode
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-slate-700">{title}</span>
          {badge && (
            <span className="rounded-full bg-crimson-50 px-2 py-0.5 text-[10px] font-medium text-crimson-600">
              {badge}
            </span>
          )}
        </div>
        <ChevronDown
          size={16}
          className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <div className="border-t border-slate-100 px-5 pb-5 pt-4">{children}</div>}
    </div>
  )
}

/* ── Required Field Checklist ─────────────────────────────────── */

function amountInWords(n: number): string {
  if (n === 0) return 'Zero Rupees Only'
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const convert = (num: number): string => {
    if (num === 0) return ''
    if (num < 20) return ones[num]
    if (num < 100) return tens[Math.floor(num / 10)] + (num % 10 ? ' ' + ones[num % 10] : '')
    if (num < 1000) return ones[Math.floor(num / 100)] + ' Hundred' + (num % 100 ? ' and ' + convert(num % 100) : '')
    if (num < 100000) return convert(Math.floor(num / 1000)) + ' Thousand' + (num % 1000 ? ' ' + convert(num % 1000) : '')
    if (num < 10000000) return convert(Math.floor(num / 100000)) + ' Lakh' + (num % 100000 ? ' ' + convert(num % 100000) : '')
    return convert(Math.floor(num / 10000000)) + ' Crore' + (num % 10000000 ? ' ' + convert(num % 10000000) : '')
  }
  const whole = Math.floor(Math.abs(n))
  const dec = Math.round((Math.abs(n) - whole) * 100)
  let result = convert(whole) + ' Rupees'
  if (dec > 0) result += ' and ' + convert(dec) + ' Paisa'
  return result + ' Only'
}

function RequiredChecklist({ items }: { items: { label: string; filled: boolean }[] }) {
  const t = useT()
  const filled = items.filter((i) => i.filled).length
  return (
    <div className="flex items-center gap-3 text-xs text-slate-500">
      <span className="font-medium">{t('vouchers.requiredLabel', 'Required:')}</span>
      {items.map((item) => (
        <span key={item.label} className={`flex items-center gap-1 ${item.filled ? 'text-emerald-600' : 'text-slate-400'}`}>
          <Check size={12} className={item.filled ? 'text-emerald-500' : 'text-slate-300'} />
          {item.label}
        </span>
      ))}
      <span className="ml-auto text-slate-400">{filled}/{items.length}</span>
    </div>
  )
}

/* ── Component ─────────────────────────────────────────────────── */

/**
 * Keep a new voucher's default date inside the selected fiscal year.
 *
 * The default was plain "today", which fails on save with "Date is outside all
 * configured fiscal years." whenever the calendar has moved past the last
 * configured year (e.g. the 2081/82 demo books while the machine clock says
 * 2086). Clamping the default to the FY end keeps the first save working; the
 * user can still pick any date inside the period.
 */
export function clampDateToFiscalYear(
  date: string,
  year: { startDate?: string | null; endDate?: string | null } | null | undefined,
): string {
  if (!year) return date
  const start = year.startDate ? String(year.startDate).slice(0, 10) : null
  const end = year.endDate ? String(year.endDate).slice(0, 10) : null
  if (start && date < start) return start
  if (end && date > end) return end
  return date
}

/**
 * Default date for a new voucher. Use today when either the selected or the
 * active fiscal year contains it; otherwise clamp to the active year (the
 * server's posting period) before the selected year. Clamping to an old
 * selected year produced the last day of a frozen year (e.g. 2026-07-16),
 * which the server then rejected on posting.
 */
export function defaultVoucherDate(
  today: string,
  selectedYear: { startDate?: string | null; endDate?: string | null } | null | undefined,
  activeYear: { startDate?: string | null; endDate?: string | null } | null | undefined,
): string {
  const fits = (y: { startDate?: string | null; endDate?: string | null } | null | undefined) => {
    if (!y?.startDate || !y?.endDate) return false
    const s = String(y.startDate).slice(0, 10)
    const e = String(y.endDate).slice(0, 10)
    return today >= s && today <= e
  }
  if (fits(selectedYear) || fits(activeYear)) return today
  return clampDateToFiscalYear(today, activeYear || selectedYear)
}

export default function VoucherForm({ mode, embedded = false, onSuccess }: Props) {
  const t = useT()
  const navigate = useNavigate()
  const { id, docType: urlDocType } = useParams()
  const [searchParams] = useSearchParams()
  const { tenantId, tenants } = useTenant()
  const activeTenant = tenants.find((t) => String(t.id) === String(tenantId))
  const tenantQuery = useTenantQuery()
  const { formatDate } = useCalendar()
  const docTypeLabels: Record<string, string> = {
    'sales-quote': t('docType.quote', 'Quote'),
    'sales-order': t('docType.salesOrder', 'Sales Order'),
    'sales-invoice': t('docType.salesInvoice', 'Sales Invoice'),
    'purchase-order': t('docType.purchaseOrder', 'Purchase Order'),
    'purchase-invoice': t('docType.purchaseInvoice', 'Purchase Invoice'),
    'payment-voucher': t('docType.paymentVoucher', 'Payment'),
    'receipt-voucher': t('docType.receiptVoucher', 'Receipt'),
    'credit-note': t('docType.creditNote', 'Credit Note'),
    'debit-note': t('docType.debitNote', 'Debit Note'),
    'petty-cash-voucher': t('docType.pettyCashVoucher', 'Petty Cash'),
    grn: t('docType.grn', 'Goods Received (GRN)'),
    'delivery-challan': t('docType.deliveryChallan', 'Delivery Challan'),
    'journal-voucher': t('docType.journalVoucher', 'Journal Entry'),
    contra: t('docType.contra', 'Contra Entry'),
  }
  const { selectedYear, activeYear } = useFiscalYear()
  const isClosedYear = selectedYear?.status === 'closed'
  // Earliest date the server allows posting: the active fiscal year's start
  // (the legacy global freeze date falls back to the same rule).
  const freezeDate = activeYear?.startDate ? String(activeYear.startDate).slice(0, 10) : null
  const setup = useSetupStatus()
  const setupBlocked = !setup.loading && !setup.complete
  const { cacheVersion } = useSyncState()
  // Company configuration — Settings → Transactions decides which document
  // types exist. Optional hook so isolated tests render without a provider.
  const companyConfiguration = useOptionalCompanyConfiguration()
  const enabledDocTypes = useMemo(
    () =>
      Object.entries(DOC_TYPE_META).filter(
        ([dt]) => companyConfiguration.isTransactionEnabled(dt),
      ),
    [companyConfiguration],
  )

  // Data
  const { docs: parties, setDocs: setParties } = useCachedList<Party>('parties', { sort: 'name', ...tenantQuery })
  const { docs: accounts, setDocs: setAccounts } = useCachedList<Account>('gl-accounts', { sort: 'name', ...tenantQuery })
  const { docs: items, setDocs: setItems } = useCachedList<Item>('items', { sort: 'name', ...tenantQuery })
  const { docs: taxTypesRaw, setDocs: setTaxTypesRaw } = useCachedList<TaxType>('tax-types', tenantQuery)
  const taxTypes = taxTypesRaw.filter((t) => t.active !== false)
  // Number series are loaded below, once docType/tenantId are known.
  // Per-item stock levels (on-hand + AVCO) so each line can show its cost and
  // profit margin / "→ Inventory" hint live, without a server round-trip.
  const [levels, setLevels] = useState<StockLevel[]>([])
  useEffect(() => {
    let alive = true
    api<{ docs: StockLevel[] }>('/items/stock-levels', { query: { ...tenantQuery } })
      .then((l) => { if (alive) setLevels(l.docs) })
      .catch(() => { })
    return () => { alive = false }
  }, [tenantId])
  // BUG-01: active sub-ledgers for the payee dropdown — members and employees.
  const [memberPayees, setMemberPayees] = useState<{ id: number; name: string; code?: string; phone?: string; email?: string }[]>([])
  const [employeePayees, setEmployeePayees] = useState<{ id: number; name: string; code?: string; phone?: string }[]>([])
  useEffect(() => {
    let alive = true
    api<{ docs: any[] }>('/members', { query: { limit: 100, depth: 0, ...tenantQuery } })
      .then((res) => {
        if (!alive) return
        setMemberPayees(
          (res.docs || [])
            .map((m) => ({
              id: m.id,
              name: m.fullName || '',
              code: m.memberCode || m.memberId || '',
              phone: m.phoneNumber || m.application?.mobile || '',
              email: m.email || '',
            }))
            .filter((m) => m.name),
        )
      })
      .catch(() => { })
    api<{ docs: any[] }>('/employees', { query: { limit: 100, depth: 0, ...tenantQuery } })
      .then((res) => {
        if (!alive) return
        setEmployeePayees(
          (res.docs || [])
            .map((e) => ({ id: e.id, name: e.name || '', code: e.employeeId || '', phone: e.phone || '' }))
            .filter((e) => e.name),
        )
      })
      .catch(() => { })
    return () => { alive = false }
  }, [tenantId])
  const [saving, setSaving] = useState(false)
  const [posted, setPosted] = useState(false)
  const [error, setError] = useState('')
  const [simplifiedInv, setSimplifiedInv] = useState({ enabled: true, threshold: 5000 })
  // Amount-in-words in Nepali (print/preview) — from BillingSettings.
  const [nepaliWordsOnPrint, setNepaliWordsOnPrint] = useState(false)
  // The non-profit / VAT profile is stored on the parent organisation, so VAT
  // gating follows the active company's parent instead of global settings.
  const orgTenant = activeTenant?.parentId
    ? tenants.find((t) => String(t.id) === String(activeTenant.parentId)) ?? activeTenant
    : activeTenant
  const vatApplies = !(orgTenant?.isNonProfit === true && orgTenant?.vatEnabled === false)
  /**
   * In-words line. Uses Nepali when either the company enables
   * `nepaliWordsOnPrintEnabled` or the UI language is Nepali, so a Nepali
   * session never shows an English amount phrase.
   */
  const amountInWordsFor = (n: number): string =>
    nepaliWordsOnPrint || getDateLocale() === 'ne' ? numberToNepaliWords(n) : amountInWords(n)

  // Form state
  const urlType = normalizeDocType(searchParams.get('type'))
  const [docType, setDocType] = useState<DocType>(
    urlType || normalizeDocType(urlDocType) || 'journal-voucher',
  )

  // Number series for this document type — decides whether the voucher numbers
  // itself (Auto) or asks for a typed number (Manual / disabled series).
  // Filtered by doc type so the read carries a `where` (cache-first reads with
  // a plain query would keep serving a pre-change series status, and the mode
  // shown here must match what posting enforces).
  const { docs: numberSeries } = useCachedList<DocSequence>('doc-sequences', {
    limit: 100,
    depth: 0,
    where: JSON.stringify({ docType: { equals: docType } }),
  })
  const governingSeries = useMemo(
    () => pickGoverningSeries(numberSeries, docType, safeRelId(tenantId)),
    [numberSeries, docType, tenantId],
  )
  const seriesNeedsManual = seriesNeedsManualNumber(governingSeries)
  const updateDocType = (dt: DocType) => {
    setDocType(dt)
    setInvoicePrefix(prefixFor(dt))
    setManualNumber('')
    setNumberManual(false)
    // Keep the choice in the URL as the canonical typed path, preserving any
    // params another surface passed in (party, linkedInvoice, returnTo).
    if (!id && !embedded) {
      const params = new URLSearchParams(searchParams)
      params.delete('type')
      const qs = params.toString()
      navigate(`/vouchers/new/${dt}${qs ? `?${qs}` : ''}`, { replace: true })
    }
  }

  const [date, setDate] = useState(() => defaultVoucherDate(todayAD(), selectedYear, activeYear))
  // The selected fiscal year is loaded asynchronously; if the form mounts before
  // it resolves, pull the default date into the period once it arrives — unless
  // the user already picked a date themselves.
  const dateTouched = useRef(false)
  useEffect(() => {
    if (id || dateTouched.current) return
    setDate((current) => defaultVoucherDate(current, selectedYear, activeYear))
  }, [id, selectedYear, activeYear])
  const [currency, setCurrency] = useState<Currency>('NPR')
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)
  const [party, setParty] = useState('')
  const [partySearch, setPartySearch] = useState('')
  const [narration, setNarration] = useState('')
  const [attachmentId, setAttachmentId] = useState<number | null>(null)
  const [attachmentUrl, setAttachmentUrl] = useState('')
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()])
  const [journalLines, setJournalLines] = useState<JLineDraft[]>([emptyJLine(), emptyJLine()])

  /** Changing type mid-entry used to silently strand the lines typed for the
   *  previous type. Confirm first, then clear the type-specific drafts. */
  const requestDocTypeChange = (next: DocType) => {
    if (next === docType) return
    if (hasTypeDependentInput(lines, journalLines)) {
      const ok = window.confirm(
        t('voucherType.discardLines', 'Switching type will discard the lines you entered. Continue?'),
      )
      if (!ok) return
      setLines([emptyLine()])
      setJournalLines([emptyJLine(), emptyJLine()])
    }
    updateDocType(next)
  }
  const [paymentMethod, setPaymentMethod] = useState('bank')
  const [bankAccount, setBankAccount] = useState('')
  const [cashAccountId, setCashAccountId] = useState('')
  const [fromAccount, setFromAccount] = useState('')
  const [toAccount, setToAccount] = useState('')
  const [contraAmount, setContraAmount] = useState('')
  const [linkedInvoiceId, setLinkedInvoiceId] = useState<string | null>(null)

  // Pre-fill from URL search params (e.g. from "Create Receipt" button)
  useEffect(() => {
    const p = searchParams.get('party')
    const li = searchParams.get('linkedInvoice')
    if (p) {
      setParty(p)
      // Find party name for display
      const found = parties.find((x) => String(x.id) === p)
      if (found) setPartySearch(found.name)
    }
    if (li) setLinkedInvoiceId(li)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [taxRate, setTaxRate] = useState('0')
  const [taxLines, setTaxLines] = useState<TaxLineDraft[]>([])

  // TDS toggle
  const [tdsEnabled, setTdsEnabled] = useState(false)
  const [tdsAccountId, setTdsAccountId] = useState('')
  const [tdsTypeId, setTdsTypeId] = useState('')
  const [tdsAmountManual, setTdsAmountManual] = useState('')

  // Global discount (invoice-level)
  const [globalDiscountEnabled, setGlobalDiscountEnabled] = useState(false)
  const [globalDiscountMode, setGlobalDiscountMode] = useState<'pct' | 'amt'>('pct')
  const [globalDiscountValue, setGlobalDiscountValue] = useState('')
  const [discountSectionOpen, setDiscountSectionOpen] = useState(false)

  // Invoice number. Default prefixes come from the canonical transaction
  // catalog (`prefixFor` in @shared/transactionCatalog) — the same table the
  // server's `nextNumber()` falls back to.
  const [invoicePrefix, setInvoicePrefix] = useState(() => prefixFor(docType))
  const [numberManual, setNumberManual] = useState(false)
  const [manualNumber, setManualNumber] = useState('')
  // Auto-mode number the server would assign next, e.g. `SI-2081-82-0007`.
  // Display only: the server assigns the real number when the voucher posts.
  const nextNumberPreview = useMemo(
    () => formatVoucherNumberPreview(docType, governingSeries, selectedYear?.label),
    [docType, governingSeries, selectedYear],
  )

  // A manual or disabled series cannot auto-number, so start these vouchers in
  // Manual mode: the number field is typeable and the posting endpoint receives
  // the number the user actually wrote instead of assigning the next one.
  useEffect(() => {
    if (mode === 'edit') return
    if (seriesNeedsManual) setNumberManual(true)
  }, [seriesNeedsManual, docType, mode])

  // The type chooser navigates /vouchers/new → /vouchers/new/<type> without
  // remounting this component, so adopt the type from the URL when it changes.
  // Deliberately NOT reacting to `docType`: legacy `?type=` URLs keep the param
  // while the user switches type in the form, and re-running on every docType
  // change would snap the select back to the URL's type.
  useEffect(() => {
    if (mode === 'edit') return
    const next = normalizeDocType(searchParams.get('type')) || normalizeDocType(urlDocType)
    if (!next || next === docType) return
    setDocType(next)
    setInvoicePrefix(prefixFor(next))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlDocType, searchParams, mode])

  // Add party popup
  const [showPartyPopup, setShowPartyPopup] = useState(false)
  const [newPartyName, setNewPartyName] = useState('')
  const [newPartyType, setNewPartyType] = useState<'customer' | 'vendor'>('customer')
  const [newPartyPhone, setNewPartyPhone] = useState('')
  const [newPartyEmail, setNewPartyEmail] = useState('')
  const [newPartySaving, setNewPartySaving] = useState(false)

  // Party search dropdown
  const [showPartyDropdown, setShowPartyDropdown] = useState(false)
  const [partyHighlight, setPartyHighlight] = useState(0)
  const partyListRef = useRef<HTMLDivElement>(null)
  const partyRef = useRef<HTMLDivElement>(null)

  // Discount mode
  const [discountMode, setDiscountMode] = useState<'pct' | 'amt'>('pct')

  // Collapsible sections state
  const [taxSectionOpen, setTaxSectionOpen] = useState(false)
  const [tdsSectionOpen, setTdsSectionOpen] = useState(false)
  const [notesSectionOpen, setNotesSectionOpen] = useState(false)
  const [paymentSectionOpen, setPaymentSectionOpen] = useState(false)

  // Simplified cash flow mode (receipt/payment): by default show a focused
  // 3-field layout (Party, Amount, Cash/Bank account); the line-item / tax
  // clutter is opt-in via the "Detailed Line Items" toggle.
  const [cashDetailed, setCashDetailed] = useState(false)
  // BUG-02: per-line posting choice in Detailed Line Items mode.
  const [lineKinds, setLineKinds] = useState<Record<string, 'ledger' | 'bill'>>({})
  // BUG-01: inline one-time / walk-in payee.
  const [walkInOpen, setWalkInOpen] = useState(false)
  const [walkInName, setWalkInName] = useState('')
  const [walkInSaving, setWalkInSaving] = useState(false)
  const cashAmountRef = useRef<HTMLInputElement>(null)
  // Counter-cashier flow: land the cursor straight in the Amount field.
  // isCash is declared later (derived from docType); compute it inline here.
  const focusAmount = useCallback(() => {
    if (cashAmountRef.current) cashAmountRef.current.focus()
  }, [])
  useEffect(() => {
    if (CASH_TYPES.includes(docType) && !cashDetailed && mode === 'create') focusAmount()
  }, [docType, cashDetailed, mode, focusAmount])

  /* ── Load billing settings (cache-first globals) ─────────────── */
  useEffect(() => {
    api<BillingSettings>('/globals/billing-settings', { query: { depth: 0 } })
      .then((s) => {
        setSimplifiedInv({
          enabled: s.simplifiedInvoiceEnabled !== false,
          threshold: s.simplifiedInvoiceThreshold || 5000,
        })
        setNepaliWordsOnPrint(!!s.nepaliWordsOnPrintEnabled)
      })
      .catch(() => { })
  }, [])

  /* ── Load existing doc for edit ─────────────────────────────── */
  useEffect(() => {
    if (mode !== 'edit' || !id) return
      ; (async () => {
        try {
          const d = await api<Document>(`/documents/${id}`, { query: { depth: 1, ...tenantQuery } })
          setDocType(d.docType); setInvoicePrefix(prefixFor(d.docType))
          setDate(d.date?.slice(0, 10) || todayAD())
          setNarration(d.narration || '')
          if (d.attachment) {
            const aId = typeof d.attachment === 'object' && d.attachment !== null ? Number(d.attachment.id) : Number(d.attachment)
            const aUrl = typeof d.attachment === 'object' && d.attachment !== null ? (d.attachment.url || '') : ''
            setAttachmentId(aId || null)
            setAttachmentUrl(aUrl)
          }
          setCurrency((d.currency || 'NPR') as Currency)
          setExchangeRate(d.exchangeRate ?? null)
          setTaxRate(String(d.taxRate ?? 0))
          setPaymentMethod(d.paymentMethod || 'bank')
          const idOf = (v: unknown): string => v && typeof v === 'object' ? String((v as { id: unknown }).id) : String(v ?? '')
          setParty(idOf(d.party))
          setBankAccount(idOf(d.bankAccount))
          setCashAccountId(idOf(d.bankAccount))
          setFromAccount(idOf(d.fromAccount))
          setToAccount(idOf(d.toAccount))
          setContraAmount(d.grossTotal !== undefined ? String(d.grossTotal) : '')
          if (d.lines?.length) {
            setLines(d.lines.map((l) => {
              const matchedTax = (d.taxLines || []).find((tl) => Number(tl.rate) === Number(l.taxRate))
              return {
                key: crypto.randomUUID(), id: l.id, item: idOf(l.item),
                description: l.description || '', unit: l.unit || '', qty: l.qty != null ? String(l.qty) : '',
                rate: l.rate != null ? String(l.rate) : '',
                taxType: matchedTax ? String(matchedTax.taxType) : '',
                taxRate: l.taxRate != null ? String(l.taxRate) : '',
                amount: l.amount != null ? String(l.amount) : '',
                discountPct: '', discountAmt: '',
                account: idOf(l.account) ?? '', subAccount: '',
              }
            }))
          }
          if (CASH_TYPES.includes(d.docType) && ((d.lines?.length || 0) > 1 || (d.taxLines?.length || 0) > 0)) {
            setCashDetailed(true)
          }
          if (d.journalLines?.length) {
            setJournalLines(d.journalLines.map((l) => ({
              key: crypto.randomUUID(), id: l.id, account: idOf(l.account),
              debit: l.debit != null ? String(l.debit) : '', credit: l.credit != null ? String(l.credit) : '',
              memo: l.memo || '',
            })))
          }
          if (d.taxLines?.length) {
            const wh = d.taxLines.find((tl) => tl.nature === 'withholding')
            if (wh) {
              setTdsEnabled(true); setTdsTypeId(idOf(wh.taxType)); setTdsAmountManual('')
            }
            setTaxLines(d.taxLines.filter((tl) => tl.nature !== 'withholding').map((tl) => ({
              key: crypto.randomUUID(), id: tl.id, taxType: idOf(tl.taxType),
              nature: tl.nature || 'additive', rate: tl.rate != null ? String(tl.rate) : '',
            })))
            if (taxLines.filter((tl) => tl.nature === 'additive').length > 0) setTaxSectionOpen(true)
            if (wh) setTdsSectionOpen(true)
          }
        } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Failed to load transaction') }
      })()
  }, [mode, id, tenantId])

  // Keyboard grid nav: Enter in the last column appends a row and focuses its
  // first input on the next render (the row doesn't exist yet at keypress time).
  const pendingCell = useRef<[number, number] | null>(null)
  useEffect(() => {
    if (!pendingCell.current) return
    const [r, c] = pendingCell.current
    pendingCell.current = null
    focusCell(r, c)
  }, [lines, journalLines])

  const appendJLine = () => {
    setJournalLines((ls) => [...ls, emptyJLine()])
    pendingCell.current = [journalLines.length, 0]
  }

  // Ctrl/Cmd+Enter triggers the primary action (Post when valid, else draft).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return
      if (showPartyPopup) return
      e.preventDefault()
      if (!saving && !(mode === 'edit' && isClosedYear)) {
        if (docType !== 'sales-quote' && allRequiredFilled && !setupBlocked) submit(true)
        else submit(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /* ── Close party dropdown on outside click ──────────────────── */
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (partyRef.current && !partyRef.current.contains(e.target as Node)) setShowPartyDropdown(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  /* ── Party picker keyboard highlight ────────────────────────── */
  // Start at the first match when the list opens or the search changes.
  useEffect(() => {
    setPartyHighlight(0)
  }, [partySearch, showPartyDropdown])

  // Keep the highlighted payee visible inside the scrollable list.
  useEffect(() => {
    if (!showPartyDropdown) return
    const el = partyListRef.current?.querySelector(`[data-payee-idx="${partyHighlight}"]`) as HTMLElement | null
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [partyHighlight, showPartyDropdown])

  /* ── Derived ────────────────────────────────────────────────── */
  const meta = docTypeLabels[docType] || DOC_TYPE_LABELS[docType] || docType
  // Item-based document types use the item line table (Item / Account / Sub-account / Qty / Rate).
  // Receipt / payment are cash types — they use the cash panel, not the item table.
  // Journal / contra use their own line-entry UI and are already excluded.
  const isItem = isItemDocType(docType)
  const isContra = docType === 'contra'
  const isJournal = docType === 'journal-voucher'
  const isCash = CASH_TYPES.includes(docType)
  // Orders (sales-order / purchase-order) are status-only documents: they
  // never touch the ledger. The server rejects POST /documents/:id/post for
  // them — they are confirmed with POST /documents/:id/confirm instead, which
  // assigns the order number and locks it.
  const isOrder = ORDER_TYPES.includes(docType)
  // Simplified cash mode: hide line/tax clutter unless the user opts into
  // "Detailed Line Items" — the default is the focused 3-field flow.
  const cashSimple = isCash && !cashDetailed
  const isInventory = INVENTORY_TYPES.includes(docType)

  // Derive transaction type for TransactionLine component.
  const resolvedTxType = useMemo(() => {
    switch (docType) {
      case 'sales-invoice':
      case 'sales-order':
      case 'sales-quote':
      case 'credit-note':
      case 'receipt-voucher':
        return 'sales'
      case 'purchase-invoice':
      case 'purchase-order':
      case 'debit-note':
      case 'payment-voucher':
        return 'purchase'
      default:
        return 'journal'
    }
  }, [docType])

  const isTaxable = ['sales-invoice', 'purchase-invoice', 'payment-voucher', 'receipt-voucher'].includes(docType)
  const dedupeAccounts = (list: typeof accounts) => {
    const seen = new Set<string>()
    return list.filter((a) => {
      const key = `${a.class || 'other'}|${a.name.trim().toLowerCase()}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const bankAccounts = dedupeAccounts(accounts.filter((a) => a.class === 'bank'))
  const cashAccounts = dedupeAccounts(accounts.filter((a) => a.class === 'cash'))
  const cashBankAccounts = dedupeAccounts(accounts.filter((a) => a.class === 'cash' || a.class === 'bank'))
  // BUG-02: ledgers a detailed cash line can post to (not cash/bank and not the AR/AP control accounts).
  const ledgerAccounts = dedupeAccounts(
    accounts.filter(
      (a) =>
        a.class !== 'cash' &&
        a.class !== 'bank' &&
        !/receivable|payable|debtor|creditor/i.test(a.name || ''),
    ),
  )
  // Account list follows the selected payment method (BUG-03).
  const paymentMethodAccounts = paymentMethod === 'cash' ? cashAccounts : bankAccounts
  const taxOptions = taxTypes.filter((t) => isCash ? t.nature === 'withholding' : true)

  const filteredParties = useMemo(() => {
    if (!partySearch) return parties
    const q = partySearch.toLowerCase()
    // Match on name, phone, address (locality) or PAN so a cashier can find
    // the right member without typing the exact name.
    return parties.filter((p) =>
      p.name.toLowerCase().includes(q) ||
      (p.phone || '').toLowerCase().includes(q) ||
      (p.address || '').toLowerCase().includes(q) ||
      (p.taxId || '').toLowerCase().includes(q))
  }, [parties, partySearch])

  /** BUG-01: payee category — Member/Donor and Statutory are derived from flags/names. */
  const payeeCategory = (p: Party): 'customer' | 'vendor' | 'both' | 'donor' | 'statutory' => {
    if ((p as Party & { donor?: boolean }).donor) return 'donor'
    if (/\b(ird|inland revenue|tax office|vat office|statutory|government|municipality|ward office)\b/i.test(p.name || '')) return 'statutory'
    return p.type === 'vendor' || p.type === 'both' ? p.type : 'customer'
  }
  const PAYEE_GROUPS: { key: ReturnType<typeof payeeCategory>; label: string; badge: string; cls: string }[] = [
    { key: 'vendor', label: t('payees.vendors', 'Vendors'), badge: 'Vendor', cls: 'bg-amber-50 text-amber-700' },
    { key: 'customer', label: t('payees.customers', 'Customers'), badge: 'Customer', cls: 'bg-blue-50 text-blue-700' },
    { key: 'both', label: t('payees.both', 'Customers & Vendors'), badge: 'Customer & Vendor', cls: 'bg-slate-100 text-slate-600' },
    { key: 'donor', label: t('payees.donors', 'Members / Donors'), badge: 'Member / Donor', cls: 'bg-emerald-50 text-emerald-700' },
    { key: 'statutory', label: t('payees.statutory', 'Statutory bodies'), badge: 'Tax / IRD', cls: 'bg-purple-50 text-purple-700' },
  ]
  const createWalkInPayee = async () => {
    const nm = walkInName.trim().replace(/\s+/g, ' ')
    if (!nm) return
    setWalkInSaving(true)
    try {
      const res = await api<{ doc: Party }>('/parties', {
        method: 'POST',
        body: { name: nm, type: 'vendor', ...(tenantId ? { tenant: tenantId } : {}) },
      })
      const created = res.doc
      setParties((prev) => [...prev, created].sort((a, b) => (a.name || '').localeCompare(b.name || '')))
      setParty(String(created.id))
      setPartySearch(created.name)
      setWalkInOpen(false)
      setWalkInName('')
      setShowPartyDropdown(false)
      pushToast('success', t('vouchers.walkInCreated', 'Payee added'), created.name)
    } catch (err) {
      pushToast('error', t('parties.createFailed', 'Failed to create party'), err instanceof Error ? err.message : String(err))
    } finally {
      setWalkInSaving(false)
    }
  }

  /** Locality hint for a party: first comma segment of the address. */
  // BUG-01: sub-ledger payees (members, employees, statutory bodies) are not
  // always party rows yet. Pick one and link or create its party record so
  // posting keeps a real sub-ledger.
  const STATUTORY_PAYEES: { name: string }[] = [
    { name: 'Inland Revenue Department (IRD)' },
    { name: 'VAT Office' },
  ]
  const selectExternalPayee = async (
    name: string,
    type: 'vendor' | 'customer' | 'both',
    extra: Record<string, unknown> = {},
  ) => {
    const nm = name.trim().replace(/\s+/g, ' ')
    if (!nm) return
    setWalkInSaving(true)
    try {
      const existing = parties.find((p) => (p.name || '').trim().toLowerCase() === nm.toLowerCase())
      let target: Party | undefined = existing
      if (!target) {
        const body: Record<string, unknown> = { name: nm, type, ...extra }
        if (tenantId) body.tenant = tenantId
        const res = await api<{ doc: Party }>('/parties', { method: 'POST', body })
        target = res.doc
        setParties((prev) => [...prev, target as Party].sort((a, b) => (a.name || '').localeCompare(b.name || '')))
      }
      setParty(String(target.id))
      setPartySearch(target.name)
      setShowPartyDropdown(false)
      setWalkInOpen(false)
      setWalkInName('')
    } catch (err) {
      pushToast('error', t('parties.createFailed', 'Failed to create party'), err instanceof Error ? err.message : String(err))
    } finally {
      setWalkInSaving(false)
    }
  }
  const partyNames = new Set(parties.map((p) => (p.name || '').trim().toLowerCase()))
  const payeeQuery = partySearch.trim().toLowerCase()
  const filteredMembers = memberPayees.filter((m) => {
    if (partyNames.has(m.name.trim().toLowerCase())) return false
    if (!payeeQuery) return true
    return m.name.toLowerCase().includes(payeeQuery) || (m.code || '').toLowerCase().includes(payeeQuery) || (m.phone || '').includes(payeeQuery)
  })
  const filteredEmployees = employeePayees.filter((e) => {
    if (partyNames.has(e.name.trim().toLowerCase())) return false
    if (!payeeQuery) return true
    return e.name.toLowerCase().includes(payeeQuery) || (e.code || '').toLowerCase().includes(payeeQuery) || (e.phone || '').includes(payeeQuery)
  })
  const filteredStatutory = STATUTORY_PAYEES.filter((s) => {
    if (partyNames.has(s.name.toLowerCase())) return false
    return !payeeQuery || s.name.toLowerCase().includes(payeeQuery)
  })

  const partyLocality = (p: Party): string => {
    const addr = (p.address || '').trim()
    if (!addr) return ''
    return addr.split(/[,\n]/)[0].trim()
  }

  const selectedParty = parties.find((p) => String(p.id) === party)

  // Line calculations via shared engine
  const docCalc = useMemo(() => calcDoc(lines), [lines])
  const lineTotals = docCalc.subtotal

  const showSubledgerCol = useMemo(() => {
    return lines.some((l) => {
      const acct = accounts.find((a) => String(a.id) === String(l.account))
      return subledgerSelectorForAccount(acct, true) !== null
    })
  }, [lines, accounts])

  const contraTotal = Number(contraAmount) || 0

  const tdsTaxType = taxTypes.find((t) => String(t.id) === tdsTypeId)
  const tdsRate = tdsTaxType ? Number(tdsTaxType.rate) || 0 : 0

  const jTotals = useMemo(() => {
    let debit = 0; let credit = 0
    for (const l of journalLines) { debit += Number(l.debit) || 0; credit += Number(l.credit) || 0 }
    return { debit, credit, diff: debit - credit }
  }, [journalLines])
  const journalBalanced = Math.abs(jTotals.diff) < 0.001
  const journalSnap = useBalanceSnap(jTotals.diff)

  const globalDiscountAmount = useMemo(() => {
    if (!globalDiscountEnabled) return 0
    const v = Number(globalDiscountValue) || 0
    if (globalDiscountMode === 'pct') {
      return lineTotals * (v / 100)
    }
    return v
  }, [globalDiscountEnabled, globalDiscountMode, globalDiscountValue, lineTotals])

  const vatTotal = useMemo(() => {
    // Non-profit organisations that are not VAT-registered do not charge VAT.
    if (!vatApplies) return 0
    let total = 0
    const taxable = lineTotals - globalDiscountAmount
    for (const tl of taxLines) {
      if (tl.nature === 'additive') {
        const txType = taxTypes.find((t) => String(t.id) === tl.taxType)
        const rate = txType ? Number(txType.rate) || Number(tl.rate) || 0 : Number(tl.rate) || 0
        total += (Math.max(taxable, 0) * rate) / 100
      }
    }
    // If no manual document-level additive tax lines are specified, use line-level tax total
    if (total === 0 && docCalc.taxTotal > 0) {
      return docCalc.taxTotal
    }
    return total
  }, [taxLines, taxTypes, lineTotals, globalDiscountAmount, docCalc.taxTotal, vatApplies])

  const tdsAutoAmount = lineTotals > 0 && tdsRate > 0 ? (lineTotals * tdsRate) / 100 : 0
  const tdsAmount = tdsAmountManual ? Number(tdsAmountManual) || 0 : tdsAutoAmount

  const grandTotal = isContra ? contraTotal : lineTotals + vatTotal - globalDiscountAmount - tdsAmount

  const effectiveBillingTotal = isItem
    ? docCalc.subtotal + docCalc.taxTotal
    : isContra
      ? contraTotal
      : isCash
        ? grandTotal
        : isJournal
          ? jTotals.debit
          : grandTotal

  const hasPositiveTotal = effectiveBillingTotal > 0

  // Required field checklist
  const requiredFields = useMemo(() => {
    if (isJournal) return [
      { label: 'Date', filled: !!date },
    ]
    if (isContra) return [
      { label: 'From Account', filled: !!fromAccount },
      { label: 'To Account', filled: !!toAccount },
      { label: 'Amount', filled: contraTotal > 0 },
    ]
    const items: { label: string; filled: boolean }[] = []
    // Petty cash posts Expense dr / Petty Cash cr — the party is optional
    // (the dataset and API accept it party-less), so don't gate posting on it.
    if (docType !== 'petty-cash-voucher') {
      items.push({ label: t('common.party', 'Party'), filled: !!party })
    }
    items.push({ label: t('common.date', 'Date'), filled: !!date })
    if (isItem) {
      // BUG-08: count valid non-empty lines so the counter matches Save & post gating.
      const validLines = lines.filter((l) => (l.item || l.description) && (Number(l.qty) || 0) > 0).length
      items.push({ label: `${t('vouchers.items', 'Items')} (${validLines})`, filled: validLines > 0 })
    }
    if (isCash) {
      items.push({ label: t('vouchers.paymentMethod', 'Payment Method'), filled: !!paymentMethod })
    }
    return items
  }, [docType, party, date, lines, fromAccount, toAccount, contraTotal, paymentMethod, isJournal, isContra, isItem, isCash])

  const allRequiredFilled = requiredFields.every((f) => f.filled)

  /* ── Line setters ───────────────────────────────────────────── */
  const setLine = (key: string, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => l.key === key ? { ...l, ...patch } : l))
  const setJLine = (key: string, patch: Partial<JLineDraft>) =>
    setJournalLines((ls) => ls.map((l) => l.key === key ? { ...l, ...patch } : l))

  // BUG-09: add a balancing line for the open difference (debit-heavy → credit line, and reverse).
  const autoBalanceJournal = () => {
    const diff = jTotals.debit - jTotals.credit
    if (Math.abs(diff) < 0.001) return
    if (diff > 0) {
      setJournalLines((ls) => [...ls, { ...emptyJLine(), credit: String(Number(diff.toFixed(2))), memo: 'Auto-balance' }])
    } else {
      setJournalLines((ls) => [...ls, { ...emptyJLine(), debit: String(Number(Math.abs(diff).toFixed(2))), memo: 'Auto-balance' }])
    }
  }
  const removeLine = (key: string) => setLines((ls) => ls.length > 1 ? ls.filter((l) => l.key !== key) : ls)
  // Journal needs at least 2 lines. Above that, remove the row. At 2 lines,
  // clear the row's data so the user can still empty it.
  const removeJLine = (key: string) => setJournalLines((ls) =>
    ls.length > 2
      ? ls.filter((l) => l.key !== key)
      : ls.map((l) => (l.key === key ? { ...l, account: '', debit: '', credit: '', memo: '' } : l)),
  )

  const toggleDiscountMode = () => {
    const next = discountMode === 'pct' ? 'amt' : 'pct'
    setLines((ls) => ls.map((l) => {
      const base = (Number(l.qty) || 0) * (Number(l.rate) || 0)
      if (next === 'amt') {
        const pct = Number(l.discountPct) || 0
        const amt = base > 0 && pct > 0 ? base * (pct / 100) : 0
        return { ...l, discountAmt: amt > 0 ? amt.toFixed(2) : '', discountPct: '' }
      } else {
        const amt = Number(l.discountAmt) || 0
        const pct = base > 0 && amt > 0 ? (amt / base) * 100 : 0
        return { ...l, discountPct: pct > 0 ? (Math.round(pct * 100) / 100) + '' : '', discountAmt: '' }
      }
    }))
    setDiscountMode(next)
  }

  /* ── Submit ─────────────────────────────────────────────────── */
  const buildBody = () => {
    // Auto numbering is assigned by the server from the governing series (the
    // preview above is display-only); manual mode submits the typed number.
    const finalNumber = numberManual ? manualNumber : ''
    const partyId = safeRelId(party)
    const tenantRelId = safeRelId(tenantId)
    const base: Record<string, unknown> = {
      docType, date, narration: narration || undefined,
      ...(partyId !== undefined ? { party: partyId } : {}),
      status: 'draft',
      number: finalNumber || undefined,
      ...(tenantRelId !== undefined ? { tenant: tenantRelId } : {}),
      ...(attachmentId ? { attachment: attachmentId } : {}),
      ...(currency && currency !== 'NPR' ? { currency } : {}),
      ...(exchangeRate != null && exchangeRate > 0 ? { exchangeRate } : {}),
    }
    if (isItem) {
      base.lines = lines.map((l) => {
        const itemId = safeRelId(l.item)
        const accId = safeRelId(l.account)
        const subAccId = safeRelId(l.subAccount)
        return {
          ...(l.key ? { id: l.key } : {}),
          ...(itemId !== undefined ? { item: itemId } : {}),
          description: l.description,
          unit: l.unit || undefined,
          qty: l.qty !== '' && !Number.isNaN(Number(l.qty)) ? Number(l.qty) : undefined,
          rate: l.rate !== '' && !Number.isNaN(Number(l.rate)) ? Number(l.rate) : undefined,
          taxRate: l.taxRate !== '' && !Number.isNaN(Number(l.taxRate)) ? Number(l.taxRate) : undefined,
          amount: l.amount !== '' && !Number.isNaN(Number(l.amount)) ? Number(l.amount) : undefined,
          ...(accId !== undefined ? { account: accId } : {}),
          ...(subAccId !== undefined ? { subAccount: subAccId } : {}),
        }
      })
      base.taxRate = Number(taxRate) || 0
      if (globalDiscountEnabled && globalDiscountAmount > 0) {
        base.discountTotal = globalDiscountAmount
        base.discountMode = globalDiscountMode
        base.discountValue = Number(globalDiscountValue) || 0
      }
    } else if (isContra) {
      const fromId = safeRelId(fromAccount)
      const toId = safeRelId(toAccount)
      if (fromId !== undefined) base.fromAccount = fromId
      if (toId !== undefined) base.toAccount = toId
      base.netTotal = contraTotal; base.grossTotal = contraTotal; base.taxTotal = 0; base.taxRate = 0
    } else if (isJournal) {
      base.journalLines = journalLines.map((l) => {
        const accId = safeRelId(l.account)
        return {
          ...(l.id ? { id: l.id } : {}),
          ...(accId !== undefined ? { account: accId } : {}),
          debit: l.debit && !Number.isNaN(Number(l.debit)) ? Number(l.debit) : undefined,
          credit: l.credit && !Number.isNaN(Number(l.credit)) ? Number(l.credit) : undefined,
          memo: l.memo || undefined,
        }
      })
    }
    const allTaxLines = [...taxLines]
    // Organisations without VAT — skip all tax lines.
    if (!vatApplies) {
      allTaxLines.length = 0
    }
    // If no explicit additive tax lines were added at document level, aggregate line-level taxes
    if (!allTaxLines.some((tl) => tl.nature === 'additive')) {
      const lineTaxGroup = new Map<string, { rate: number; taxType?: string }>()
      for (const l of lines) {
        const r = Number(l.taxRate) || 0
        if (r > 0) {
          const key = String(l.taxType ?? r)
          if (!lineTaxGroup.has(key)) {
            lineTaxGroup.set(key, { rate: r, taxType: String(l.taxType ?? '') })
          }
        }
      }
      for (const [, item] of lineTaxGroup.entries()) {
        const found = item.taxType
          ? taxTypes.find((tx) => String(tx.id) === item.taxType)
          : taxTypes.find((tx) => tx.nature === 'additive' && Number(tx.rate) === item.rate)
        if (found) {
          allTaxLines.push({
            key: crypto.randomUUID(),
            taxType: String(found.id),
            nature: 'additive' as TaxNature,
            rate: String(found.rate),
          })
        }
      }
    }
    if (tdsEnabled && tdsAmount > 0 && tdsTypeId) {
      allTaxLines.push({ key: '__tds__', taxType: tdsTypeId, nature: 'withholding' as TaxNature, rate: String(tdsRate) })
    }
    if (allTaxLines.length > 0) {
      base.taxLines = allTaxLines.map((tl) => {
        const tId = safeRelId(tl.taxType)
        return {
          ...(tl.id ? { id: tl.id } : {}),
          ...(tId !== undefined ? { taxType: tId } : {}),
          nature: tl.nature,
          rate: Number(tl.rate) || 0,
        }
      })
    }
    if (isCash) {
      base.paymentMethod = paymentMethod || 'bank'
      const bAccId = safeRelId(bankAccount)
      if (bAccId !== undefined) base.bankAccount = bAccId
      // For receipt/payment: send the amounts as line(s). Simple mode has a
      // single amount line; detailed mode sends every filled line so the
      // server's recompute (net = sum of line amounts) matches the form.
      if (!isItem && lines.length > 0) {
        const filled = cashSimple
          ? lines.slice(0, 1)
          : lines.filter((l) => l.amount !== '' && (Number(l.amount) || 0) > 0)
        if (filled.length > 0 && filled.some((l) => l.amount)) {
          const amt = filled.reduce((s, l) => s + (Number(l.amount) || 0), 0)
          base.lines = filled.map((l) => {
            const kind = lineKinds[l.key!] || 'ledger'
            const acctId = !cashSimple && kind === 'ledger' ? safeRelId(l.account) : undefined
            return {
              description: l.description || (docType === 'receipt-voucher' ? 'Receipt' : 'Payment'),
              amount: Number(l.amount), qty: 1, rate: Number(l.amount),
              // An explicit account makes the server post this line to that
              // ledger; a line without an account settles the party's AP/AR.
              ...(acctId !== undefined ? { account: acctId } : {}),
            }
          })
          // Pre-supply totals so the optimistic (pre-sync) row renders the real
          // amount — without them the offline cache row shows Rs 0 until the
          // server echo lands. Matches the server's recompute (net = sum of
          // line amounts; tax from taxLines when present, else 0).
          base.netTotal = amt
          base.grossTotal = cashSimple ? amt : grandTotal
          base.taxTotal = cashSimple ? 0 : Math.round((vatTotal - tdsAmount) * 100) / 100
          base.taxRate = 0
        }
      }
    }
    // Link receipt/payment to a specific invoice
    if (linkedInvoiceId && (docType === 'receipt-voucher' || docType === 'payment-voucher')) {
      base.linkedInvoice = Number(linkedInvoiceId)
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
    if (isClosedYear) {
      setError(`The fiscal year ${selectedYear?.label || 'selected'} is closed — transactions in this period are read-only.`)
      return
    }
    // Same rule as the server's journal-entry freeze guard. Block before the
    // write so the user does not get a stuck "Queued post" conflict later.
    if (post && freezeDate && date && date < freezeDate) {
      setError(t('vouchers.freezeDateHint', 'Entries cannot be posted before the freeze date ({d}).').replace('{d}', freezeDate))
      return
    }
    setSaving(true); setError('')
    // Validate: each line needs Item or Account; parent Account without Item needs Sub-account.
    // Only item-based document types use `lines` as their primary line entry with item/account.
    // Cash-simple receipt/payment carries description+amount (no item/account) — exempt.
    // Journal uses journalLines; contra uses fromAccount/toAccount — exempt.
    if (isItem) {
      for (const l of lines) {
        if (!l.item && !l.account) { setError('Each line needs an Item or Account'); setSaving(false); return }
        if (!l.item && l.account) {
          const hasChildren = accounts.some((a) => a.parent !== null && Number(a.parent) === Number(l.account))
          if (hasChildren && !l.subAccount) { setError('Select a Sub-account for this Account'); setSaving(false); return }
        }
      }
    }
    // BUG-02: detailed cash lines must say where they post. Ledger lines need
    // an account; bill settlement lines need a party to settle against.
    if (isCash && !isItem && !cashSimple) {
      for (const l of lines) {
        if (!l.amount || Number(l.amount) <= 0) continue
        const kind = lineKinds[l.key!] || 'ledger'
        if (kind === 'ledger' && !l.account) {
          setError('Select an expense / ledger account for each ledger line, or choose open bill / invoice settlement.')
          setSaving(false); return
        }
        if (kind === 'bill' && !party) {
          setError('Select a party for open bill / invoice settlement lines.')
          setSaving(false); return
        }
      }
    }
    try {
      // Orders are confirmed, not posted. The server's /post handler rejects
      // order document types outright, and /confirm assigns the order number
      // and locks the order — which is what "post" means for an order.
      const commit = async (docId: string | number) => {
        if (!post || !docId) return
        if (isOrder) {
          await api(`/documents/${docId}/confirm`, { method: 'POST' })
        } else {
          await api(`/documents/${docId}/post`, { method: 'POST' })
        }
      }
      // The saved document is needed to open it on the list after navigation.
      let savedId: string | number | null = null
      if (mode === 'edit' && id) {
        // Saves locally first, syncs in background.
        await api(`/documents/${id}`, { method: 'PATCH', body: buildBody(), query: tenantQuery })
        await commit(id)
        savedId = id
      } else {
        // Saves locally first, syncs in background.
        const created = await api<Document | { doc: Document }>('/documents', {
          method: 'POST',
          body: buildBody(),
          query: tenantQuery,
        })
        const docId = 'doc' in created ? (created as { doc: Document }).doc.id : (created as Document).id
        await commit(docId)
        savedId = docId
      }

      const leave = () => {
        pushToast(
          'success',
          post ? t('vouchers.postedTitle', 'Transaction posted') : t('vouchers.savedTitle', 'Draft saved'),
          t('vouchers.savedHint', 'Open it from the list any time.'),
        )
        if (onSuccess) onSuccess()
        else navigate(savedId ? `/vouchers?highlight=${savedId}` : '/vouchers')
      }

      if (post) {
        // Tactile confirmation: flip the button to "✓ Posted" for 1s before
        // navigating, so the success state is actually seen. Purely cosmetic —
        // the save is already committed to the local outbox.
        setPosted(true)
        setTimeout(leave, 1000)
      } else {
        leave()
      }
    } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Failed to save') }
    setSaving(false)
  }

  // Flat list of payees in the same order they render, so arrow keys and
  // Enter can move through the grouped list.
  const payeeOptions: { key: string; select: () => void }[] = [
    ...PAYEE_GROUPS.flatMap((group) =>
      filteredParties
        .filter((p) => payeeCategory(p) === group.key)
        .map((p) => ({
          key: `party-${p.id}`,
          select: () => { setParty(String(p.id)); setPartySearch(p.name); setShowPartyDropdown(false) },
        })),
    ),
    ...filteredMembers.map((m) => ({
      key: `member-${m.id}`,
      select: () => void selectExternalPayee(m.name, 'both', { phone: m.phone || undefined, email: m.email || undefined, donor: true }),
    })),
    ...filteredEmployees.map((e) => ({
      key: `employee-${e.id}`,
      select: () => void selectExternalPayee(e.name, 'vendor', { phone: e.phone || undefined }),
    })),
    ...filteredStatutory.map((s) => ({
      key: `statutory-${s.name}`,
      select: () => void selectExternalPayee(s.name, 'vendor'),
    })),
  ]
  const payeeIndexByKey = new Map(payeeOptions.map((o, i) => [o.key, i]))

  // BUG-01: one payee picker for both simple and detailed cash modes. It is
  // grouped by type, searchable, and includes active sub-ledgers (members,
  // employees, statutory bodies) plus inline add and walk-in payee actions.
  const renderPartyPicker = (label: string, required: boolean) => (
    <div ref={partyRef} className="relative">
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium text-slate-700">
          {label}{' '}
          {required && <span className="text-crimson-600 font-bold ml-0.5">*</span>}
        </label>
        {selectedParty && (
          <span className="text-xs text-slate-500 font-mono">
            {selectedParty.type === 'customer' ? 'Customer' : selectedParty.type === 'both' ? 'Customer & Vendor' : 'Vendor'}
            {selectedParty.taxId ? ` · PAN: ${selectedParty.taxId}` : ''}
          </span>
        )}
      </div>
      <div className="relative mt-1">
        <input
          type="text"
          value={showPartyDropdown ? partySearch : (selectedParty?.name || partySearch)}
          onChange={(e) => { setPartySearch(e.target.value); setShowPartyDropdown(true); setParty('') }}
          onFocus={() => { setShowPartyDropdown(true); setPartySearch('') }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              if (!showPartyDropdown) { setShowPartyDropdown(true); return }
              setPartyHighlight((i) => Math.min(i + 1, Math.max(0, payeeOptions.length - 1)))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setPartyHighlight((i) => Math.max(0, i - 1))
            } else if (e.key === 'Enter') {
              if (!showPartyDropdown) return
              const pick = payeeOptions[partyHighlight]
              if (pick) {
                e.preventDefault()
                pick.select()
              }
            } else if (e.key === 'Escape') {
              setShowPartyDropdown(false)
            }
          }}
          placeholder={t('vouchers.searchParty', 'Search payee by name, phone, PAN or code')}
          className="w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 pr-8 text-sm outline-none focus:border-slate-500"
        />
        <ChevronDown className="pointer-events-none absolute right-2.5 top-[11px] h-4 w-4 text-slate-400" />
      </div>
      {showPartyDropdown && (
        <div ref={partyListRef} className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto overscroll-y-contain rounded-lg border border-slate-200 bg-white shadow-lg">
          {filteredParties.length === 0 && filteredMembers.length === 0 && filteredEmployees.length === 0 && filteredStatutory.length === 0 && (
            <div className="px-3 py-2 text-sm text-slate-400">{t('vouchers.noPartiesFound', 'No payees found')}</div>
          )}
          {PAYEE_GROUPS.map((group) => {
            const groupParties = filteredParties.filter((p) => payeeCategory(p) === group.key)
            if (groupParties.length === 0) return null
            return (
              <div key={group.key}>
                <div className="px-3 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group.label}</div>
                {groupParties.map((p) => {
                  const oi = payeeIndexByKey.get(`party-${p.id}`) ?? -1
                  return (
                  <button
                    key={p.id}
                    type="button"
                    data-payee-idx={oi}
                    onMouseEnter={() => { if (oi >= 0) setPartyHighlight(oi) }}
                    onClick={() => { setParty(String(p.id)); setPartySearch(p.name); setShowPartyDropdown(false) }}
                    className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left ${oi === partyHighlight ? 'bg-slate-100' : 'hover:bg-slate-50'} ${String(p.id) === party ? 'bg-crimson-50' : ''}`}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-sm">
                      <span className={`truncate font-medium ${String(p.id) === party ? 'text-crimson-700' : 'text-slate-800'}`}>{p.name}</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${group.cls}`}>
                        [{group.badge}]
                      </span>
                    </span>
                    {(p.phone || partyLocality(p)) && (
                      <span className="flex w-full flex-wrap items-center gap-1.5">
                        {p.phone && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">📞 {p.phone}</span>
                        )}
                        {partyLocality(p) && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700">📍 {partyLocality(p)}</span>
                        )}
                      </span>
                    )}
                  </button>
                  )
                })}
              </div>
            )
          })}
          {filteredMembers.length > 0 && (
            <div>
              <div className="px-3 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{t('payees.members', 'Members')}</div>
              {filteredMembers.map((m) => {
                const oi = payeeIndexByKey.get(`member-${m.id}`) ?? -1
                return (
                <button
                  key={`member-${m.id}`}
                  type="button"
                  data-payee-idx={oi}
                  onMouseEnter={() => { if (oi >= 0) setPartyHighlight(oi) }}
                  onClick={() => void selectExternalPayee(m.name, 'both', { phone: m.phone || undefined, email: m.email || undefined, donor: true })}
                  className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left ${oi === partyHighlight ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm">
                    <span className="truncate font-medium text-slate-800">{m.name}</span>
                    <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700">{t('payees.memberBadge', 'Member')}</span>
                  </span>
                  {(m.code || m.phone) && (
                    <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      {m.code && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{m.code}</span>}
                      {m.phone && <span className="rounded bg-slate-100 px-1.5 py-0.5">📞 {m.phone}</span>}
                    </span>
                  )}
                </button>
                )
              })}
            </div>
          )}
          {filteredEmployees.length > 0 && (
            <div>
              <div className="px-3 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{t('payees.employees', 'Employees')}</div>
              {filteredEmployees.map((e) => {
                const oi = payeeIndexByKey.get(`employee-${e.id}`) ?? -1
                return (
                <button
                  key={`employee-${e.id}`}
                  type="button"
                  data-payee-idx={oi}
                  onMouseEnter={() => { if (oi >= 0) setPartyHighlight(oi) }}
                  onClick={() => void selectExternalPayee(e.name, 'vendor', { phone: e.phone || undefined })}
                  className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left ${oi === partyHighlight ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm">
                    <span className="truncate font-medium text-slate-800">{e.name}</span>
                    <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-indigo-700">{t('payees.employeeBadge', 'Employee')}</span>
                  </span>
                  {(e.code || e.phone) && (
                    <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      {e.code && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{e.code}</span>}
                      {e.phone && <span className="rounded bg-slate-100 px-1.5 py-0.5">📞 {e.phone}</span>}
                    </span>
                  )}
                </button>
                )
              })}
            </div>
          )}
          {filteredStatutory.length > 0 && (
            <div>
              <div className="px-3 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{t('payees.statutory', 'Statutory bodies')}</div>
              {filteredStatutory.map((s) => {
                const oi = payeeIndexByKey.get(`statutory-${s.name}`) ?? -1
                return (
                <button
                  key={`statutory-${s.name}`}
                  type="button"
                  data-payee-idx={oi}
                  onMouseEnter={() => { if (oi >= 0) setPartyHighlight(oi) }}
                  onClick={() => void selectExternalPayee(s.name, 'vendor')}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${oi === partyHighlight ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                >
                  <span className="truncate font-medium text-slate-800">{s.name}</span>
                  <span className="shrink-0 rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-purple-700">{t('payees.statutoryBadge', 'Tax / IRD')}</span>
                </button>
                )
              })}
            </div>
          )}
          <button type="button" onClick={() => { setShowPartyPopup(true); setShowPartyDropdown(false) }}
            className="w-full border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-emerald-600 hover:bg-emerald-50">
            {t('vouchers.addNewPayee', '+ Add new payee')}
          </button>
          <button type="button" onClick={() => setWalkInOpen((o) => !o)}
            className="w-full border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-slate-600 hover:bg-slate-50">
            {t('vouchers.walkInPayee', '+ One-time / walk-in payee')}
          </button>
          {walkInOpen && (
            <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2">
              <input
                autoFocus
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void createWalkInPayee() } }}
                placeholder={t('vouchers.walkInName', 'Payee name')}
                className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-500"
              />
              <button type="button" disabled={walkInSaving || !walkInName.trim()} onClick={() => void createWalkInPayee()}
                className="shrink-0 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
                {walkInSaving ? t('common.saving', 'Saving…') : t('common.save', 'Save')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )

  /* ── Render ─────────────────────────────────────────────────── */
  // No recognisable type in the URL: ask which transaction to create before
  // showing a form. Typed entry points (dashboard quick actions, invoice →
  // receipt) keep their direct URL and skip this screen.
  const hasTypeInUrl = !!normalizeDocType(urlDocType) || !!urlType
  if (mode === 'create' && !embedded && !id && (!hasTypeInUrl || !companyConfiguration.isTransactionEnabled(docType))) {
    return (
      <NewTransactionChooser
        types={enabledDocTypes}
        onPick={(dt) => navigate(`/vouchers/new/${dt}`, { replace: true })}
        onCancel={() => navigate('/vouchers')}
      />
    )
  }

  return (
    <div className="w-full pb-28">
      {/* ── Header ──────────────────────────────────────────── */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex items-center gap-3">
            <button type="button" aria-label={t('vouchers.backToVouchers', 'Back to vouchers')} onClick={() => navigate('/vouchers')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ArrowLeft size={18} /></button>
            <h1 className="text-lg font-semibold text-slate-900">
              {mode === 'edit' ? `${t('common.edit', 'Edit')} ${meta}` : t('vouchers.newTransaction', 'New Transaction')}
            </h1>
            {mode === 'create' ? (
              <DocTypeSwitcher docType={docType} labels={docTypeLabels} enabled={companyConfiguration.isTransactionEnabled} onChange={requestDocTypeChange} />
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
                <span
                  className={`h-2 w-2 rounded-full ${CATEGORY_DOT[DOC_TYPE_META[docType]?.category || 'journal']}`}
                  aria-hidden="true"
                />
                {meta}
              </span>
            )}
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-xs">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            {t('vouchers.postingInto', 'Posting into:')}{' '}
            <strong className="text-slate-900">{activeTenant ? `${activeTenant.name} (${activeTenant.code})` : (tenantId ? `Tenant #${tenantId}` : t('vouchers.consolidatedAll', 'Consolidated / All Illakas'))}</strong>
          </div>
        </div>
      )}

      {error && <p className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {isClosedYear && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-800">
          <Lock size={18} className="shrink-0 text-amber-600" />
          <div>
            <span className="font-semibold">Closed Period (Read-Only): </span>
            The fiscal year <span className="font-medium">{selectedYear?.label || 'selected'}</span> is closed. Entries in this period cannot be created, edited, or saved. To make changes, an administrator must reopen the fiscal year in <strong>Settings → Fiscal Years</strong>.
          </div>
        </div>
      )}

      {/* ── Contextual Page Guide for Transaction ── */}
      <div className="mb-4">
        <PageGuide
          storageKey={`voucher-form-${docType}`}
          defaultMinimized
          title={
            DOC_TYPE_GUIDES[docType]
              ? t(`vouchers.guide.${docType}.title`, DOC_TYPE_GUIDES[docType].title)
              : t('vouchers.guide.fallbackTitle', `${docTypeLabels[docType] || 'Transaction'} Helper`)
          }
          description={
            DOC_TYPE_GUIDES[docType]
              ? t(`vouchers.guide.${docType}.description`, DOC_TYPE_GUIDES[docType].description)
              : t(
                  'vouchers.guide.fallbackDescription',
                  'Create and record financial transactions with automated double-entry ledger posting and audit trails.',
                )
          }
          tips={
            DOC_TYPE_GUIDES[docType]
              ? DOC_TYPE_GUIDES[docType].tips.map((tip, index) =>
                  t(`vouchers.guide.${docType}.tip${index + 1}`, tip),
                )
              : [
                  t('vouchers.guide.fallbackTip1', 'Fill required fields marked with an asterisk (*).'),
                  t(
                    'vouchers.guide.fallbackTip2',
                    'Save draft to review later, or Save & post to update the General Ledger immediately.',
                  ),
                  t('vouchers.guide.fallbackTip3', 'Attach physical bills or receipts for audit compliance.'),
                ]
          }
          badge={t('vouchers.guideBadge', 'Voucher Guidance')}
        />
      </div>

      {/* ── Transaction type ── */}
      {/* The 14-tile type grid used to live here and pushed the fields below the
          fold. The type is chosen on /vouchers/new (or by the entry point's
          URL); once a form is open, the header switcher changes it. Embedded
          forms (All Transactions → New tab) get the compact row instead. */}
      {mode === 'create' && embedded && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {t('voucherType.label', 'Type')}
          </span>
          <DocTypeSwitcher docType={docType} labels={docTypeLabels} enabled={companyConfiguration.isTransactionEnabled} onChange={requestDocTypeChange} />
        </div>
      )}
      <>


        {/* ── Top Row: Invoice No / Date / Party / Currency ──────── */}
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            {/* Invoice No — full width on top */}
            <div className="sm:col-span-4">
              <label className="text-sm font-medium text-slate-700">{t('vouchers.invoiceNo', 'Invoice No')}</label>
              <div className="mt-1 grid grid-cols-[auto_1fr] gap-2">
                <input
                  type="text"
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                  // Auto numbering is assigned by the server from the series
                  // prefix, so the prefix is fixed; Manual mode lets the user
                  // type the whole reference themselves.
                  readOnly={!numberManual}
                  aria-readonly={!numberManual}
                  className={`w-20 rounded border px-3 min-h-[40px] py-2.5 text-center font-mono text-sm font-semibold uppercase outline-none ${numberManual
                    ? 'border-slate-300 focus:border-slate-500'
                    : 'cursor-default border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  maxLength={8}
                  placeholder={t('vouchers.prefixLabel', 'Prefix')}
                />
                <div className="flex items-center gap-2">
                  {numberManual ? (
                    <input
                      type="text"
                      value={manualNumber}
                      onChange={(e) => setManualNumber(e.target.value)}
                      placeholder={t('vouchers.typeInvoiceNumber', 'Type invoice number')}
                      className="w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm font-mono outline-none focus:border-slate-500"
                    />
                  ) : (
                    <div className="flex-1 rounded border border-slate-200 bg-slate-50 px-3 min-h-[40px] py-2.5 font-mono text-sm text-slate-600">
                      {nextNumberPreview || `${invoicePrefix}-...`}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => { setNumberManual((m) => !m); setManualNumber('') }}
                    className={`shrink-0 rounded px-2 min-h-[40px] py-2.5 text-xs font-medium transition-colors ${numberManual
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                      }`}
                  >
                    {numberManual ? t('vouchers.manualLabel', 'Manual') : t('vouchers.autoLabel', 'Auto')}
                  </button>
                </div>
              </div>
              {seriesNeedsManual && (
                <p className="mt-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {governingSeries?.status === 'disabled'
                    ? t(
                        'vouchers.seriesDisabledNotice',
                        'The number series for this document type is disabled — type the document number above.',
                      )
                    : t(
                        'vouchers.seriesManualNotice',
                        'This series uses manual numbering — type the document number above.',
                      )}
                </p>
              )}
            </div>

            {/* Date */}
            <div className="sm:col-span-2">
              <NepaliDateInput
                label={t('vouchers.dateLabel', 'Date')}
                required
                value={date}
                onChange={(v) => {
                  dateTouched.current = true
                  setDate(v)
                }}
              />
              {date && freezeDate && date < freezeDate && (
                <p className="mt-1 text-xs text-amber-700">
                  {t('vouchers.freezeDateHint', 'Entries cannot be posted before the freeze date ({d}).').replace('{d}', freezeDate)}
                </p>
              )}
            </div>

            {/* Party — hidden in simple cash mode (the cash panel has its own) */}
            {(isItem || isCash) && !cashSimple && (
              <div className="sm:col-span-2">
                {renderPartyPicker(t('vouchers.partyLabel', 'Party'), docType !== 'petty-cash-voucher')}
              </div>
            )}

            {/* Currency — full width below */}
            <div className="sm:col-span-4">
              <div>
                <label htmlFor="voucher-currency" className="text-sm font-medium text-slate-700">
                  {t('vouchers.currencyLabel', 'Currency')}
                </label>
                <select
                  id="voucher-currency"
                  value={currency}
                  onChange={(e) => { setCurrency(e.target.value as Currency); if (e.target.value === 'NPR') setExchangeRate(null) }}
                  className="w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>{c.label}</option>
                  ))}
                </select>
              </div>
              {currency !== 'NPR' && (
                <div>
                  <label htmlFor="voucher-exchange-rate" className="text-sm font-medium text-slate-700">
                    {t('vouchers.exchangeRateLabel', 'Exchange Rate')}
                  </label>
                  <input
                    id="voucher-exchange-rate"
                    type="number"
                    step="0.0001"
                    value={exchangeRate ?? ''}
                    onChange={(e) => setExchangeRate(Number(e.target.value) || null)}
                    placeholder="1.0000"
                    className="w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500"
                  />
                </div>
              )}
            </div>
          </div>

          {/* ── Item Lines Table ────────────────────────────────── */}
          {isItem && (
            <EntryCard title={t('vouchers.itemLines', 'Item Lines')} subtitle={meta}>
              <p className="px-4 pt-2 text-[11px] text-slate-400">{t('vouchers.scrollHint', 'Scroll sideways to see all columns. Name and Total stay pinned.')} →</p>
              <div className="overflow-x-auto overscroll-x-contain">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="w-10 px-2 py-3 text-center">#</th>
                        <th className="sticky left-0 z-10 min-w-[190px] bg-white px-2 py-3">{t('common.name', 'Name')} <span className="text-crimson-600 font-bold ml-0.5">*</span></th>
                        <th className="min-w-[150px] px-2 py-3 text-left">{t('vouchers.account', 'Account')}</th>
                        {showSubledgerCol && (
                          <th className="min-w-[110px] px-2 py-3 text-left">{t('vouchers.subAccount', 'Sub-account')}</th>
                        )}
                        <th className="w-20 px-2 py-3 text-right">{t('vouchers.qty', 'Qty')}</th>
                        <th className="w-28 px-2 py-3 text-right">{t('vouchers.rate', 'Rate')}</th>
                        <th className="w-28 px-2 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <span>{t('vouchers.discount', 'Discount')}</span>
                            <button type="button" onClick={toggleDiscountMode}
                              className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-100">
                              {discountMode === 'pct' ? 'Rs.' : '%'}
                              <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                            </button>
                          </div>
                        </th>
                        <th className="w-24 px-2 py-3 text-right">{t('common.amount', 'Amount')}</th>
                        <th className="min-w-[110px] px-2 py-3 text-left">{t('vouchers.taxCode', 'Tax Code')}</th>
                        <th className="w-20 px-2 py-3 text-right">{t('vouchers.taxRate', 'Tax %')}</th>
                        <th className="w-24 px-2 py-3 text-right">{t('vouchers.taxAmount', 'Tax Amt')}</th>
                        <th className="sticky right-10 z-10 w-24 bg-white px-2 py-3 text-right">{t('common.total', 'Total')}</th>
                        <th className="sticky right-0 z-10 w-10 bg-white px-2 py-3"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <TransactionLine
                          key={l.key}
                          line={l}
                          index={i}
                          items={items}
                          parties={parties}
                          accounts={accounts}
                          taxTypes={taxTypes}
                          transactionType={resolvedTxType}
                          showSubledger={showSubledgerCol}
                          stockLevels={levels}
                          onTabLast={i === lines.length - 1 ? () => setLines((ls) => [...ls, emptyLine()]) : undefined}
                          onChange={(key, patch) => key && setLine(key, patch)}
                          onRemove={(key) => key && removeLine(key)}
                        />
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50">
                        <td colSpan={showSubledgerCol ? 7 : 6} className="px-4 py-3 text-right text-sm font-medium text-slate-600">{t('vouchers.subTotal', 'Sub Total')}</td>
                        <td className="px-2 py-3 text-right font-mono font-semibold text-slate-800">{fmt(lineTotals)}</td>
                        <td colSpan={2}></td>
                        <td className="px-2 py-3 text-right font-mono font-semibold text-slate-800">{fmt(docCalc.taxTotal)}</td>
                        <td className="sticky right-10 z-10 bg-slate-50 px-2 py-3 text-right font-mono font-bold text-slate-900">{fmt(lineTotals + docCalc.taxTotal)}</td>
                        <td className="sticky right-0 z-10 bg-slate-50"></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div className="border-t border-slate-100 px-4 py-2">
                  <button type="button" onClick={() => setLines((ls) => [...ls, emptyLine()])}
                    className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 hover:text-emerald-700">
                    <Plus size={14} /> {t('vouchers.addItem', 'Add Item')}
                  </button>
                </div>

                {/* ── Discount / Tax / TDS toggles ──────────────── */}
                <div className="border-t border-slate-100 px-4 py-3 space-y-0">
                  {/* Discount */}
                  <div className="flex items-center justify-between py-2.5">
                    <button type="button" onClick={() => setGlobalDiscountEnabled((e) => !e)}
                      className="flex items-center gap-3 text-sm font-medium text-slate-700">
                      <div className={`relative h-6 w-10 rounded-full transition-colors ${globalDiscountEnabled ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                        <div className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${globalDiscountEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                      </div>
                      {t('vouchers.discountOnTotal', 'Discount on Total')}
                    </button>
                    {globalDiscountEnabled && globalDiscountAmount > 0 && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600">
                        −{fmt(globalDiscountAmount)}
                      </span>
                    )}
                  </div>
                  {globalDiscountEnabled && (
                    <div className="flex items-center gap-3 pb-3">
                      <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                        <button type="button" onClick={() => { setGlobalDiscountMode('pct'); setGlobalDiscountValue('') }}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${globalDiscountMode === 'pct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                          %
                        </button>
                        <button type="button" onClick={() => { setGlobalDiscountMode('amt'); setGlobalDiscountValue('') }}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${globalDiscountMode === 'amt' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                          Rs.
                        </button>
                      </div>
                      <div className="relative flex-1 max-w-[180px]">
                        {globalDiscountMode === 'pct' ? (
                          <>
                            <input type="number" min="0" max="100" step="0.01" value={globalDiscountValue}
                              onChange={(e) => setGlobalDiscountValue(e.target.value)}
                              placeholder="0"
                              className="w-full rounded border border-slate-300 px-3 h-9 pr-8 font-mono text-sm outline-none focus:border-slate-500" />
                            <span className="pointer-events-none absolute right-2.5 top-[7px] text-xs text-slate-400">%</span>
                          </>
                        ) : (
                          <>
                            <span className="pointer-events-none absolute left-2.5 top-[7px] text-xs text-slate-400">Rs.</span>
                            <input type="number" min="0" step="0.01" value={globalDiscountValue}
                              onChange={(e) => setGlobalDiscountValue(e.target.value)}
                              placeholder="0"
                              className="w-full rounded border border-slate-300 pl-8 h-9 font-mono text-sm outline-none focus:border-slate-500" />
                          </>
                        )}
                      </div>
                      <span className="text-xs text-slate-400">
                        = {fmt(globalDiscountMode === 'pct' ? lineTotals * ((Number(globalDiscountValue) || 0) / 100) : Number(globalDiscountValue) || 0)}
                      </span>
                    </div>
                  )}

                  {/* Tax — hidden for organisations that do not charge VAT */}
                  {vatApplies && (
                    <>
                      <div className="flex items-center justify-between py-2.5">
                        <button type="button" onClick={() => setTaxSectionOpen((o) => !o)}
                          className="flex items-center gap-3 text-sm font-medium text-slate-700">
                          <div className={`relative h-6 w-10 rounded-full transition-colors ${taxSectionOpen ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                            <div className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${taxSectionOpen ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                          </div>
                          {t('vouchers.taxVatGst', 'Tax (VAT / GST)')}
                        </button>
                        {taxSectionOpen && vatTotal > 0 && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600">
                            {fmt(vatTotal)}
                          </span>
                        )}
                      </div>
                      {taxSectionOpen && (
                        <div className="pb-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-slate-500">{t('vouchers.additiveTaxes', 'Additive taxes')}</span>
                            <button type="button" onClick={() => setTaxLines((ts) => [...ts, { key: crypto.randomUUID(), taxType: '', nature: 'additive' as TaxNature, rate: '' }])}
                              className="flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700">
                              <Plus size={12} /> {t('vouchers.addTax', '+ Add Tax Line')}
                            </button>
                          </div>
                          {taxLines.filter((tl) => tl.nature === 'additive').map((tl) => {
                            const txType = taxTypes.find((t) => String(t.id) === tl.taxType)
                            const rate = txType ? Number(txType.rate) || Number(tl.rate) || 0 : Number(tl.rate) || 0
                            const taxAmt = (lineTotals * rate) / 100
                            return (
                              <div key={tl.key} className="flex items-center gap-2">
                                <select value={tl.taxType}
                                  onChange={(e) => {
                                    const selected = taxTypes.find((t) => String(t.id) === e.target.value)
                                    setTaxLines((ts) => ts.map((t) => t.key === tl.key ? { ...t, taxType: e.target.value, rate: selected ? String(selected.rate) : t.rate } : t))
                                  }}
                                  className="flex-1 rounded border border-slate-300 px-2 h-9 text-sm outline-none focus:border-slate-500">
                                  <option value="">{t('vouchers.selectTaxType', 'Select tax type')}</option>
                                  {taxTypes.filter((t) => t.nature === 'additive' && t.active !== false)
                                    .map((t) => <option key={t.id} value={t.id}>{t.name} ({t.rate}%)</option>)}
                                </select>
                                <span className="w-12 text-right font-mono text-xs text-slate-500">{rate}%</span>
                                <span className="w-20 text-right font-mono text-xs font-medium text-slate-700">{fmt(taxAmt)}</span>
                                <button type="button" onClick={() => setTaxLines((ts) => ts.filter((t) => t.key !== tl.key))}
                                  className="text-red-400 hover:text-red-600"><Trash2 size={14} /></button>
                              </div>
                            )
                          })}
                          {vatTotal > 0 && (
                            <div className="flex justify-end border-t border-slate-100 pt-2 text-xs">
                              <span className="text-slate-500">{t('vouchers.totalTaxLabel', 'Total Tax:')} </span>
                              <span className="ml-2 font-mono font-medium text-slate-700">{fmt(vatTotal)}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* TDS */}
                  <div className="flex items-center justify-between py-2.5">
                    <button type="button" onClick={() => setTdsEnabled((e) => !e)}
                      className="flex items-center gap-3 text-sm font-medium text-slate-700">
                      <div className={`relative h-6 w-10 rounded-full transition-colors ${tdsEnabled ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                        <div className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${tdsEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                      </div>
                      {t('vouchers.tdsFullLabel', 'TDS (Tax Deducted at Source)')}
                    </button>
                    {tdsEnabled && tdsAmount > 0 && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600">
                        {fmt(tdsAmount)}
                      </span>
                    )}
                  </div>
                  {tdsEnabled && (
                    <div className="space-y-3 pb-3">
                      {/* TDS Type selector */}
                      <div className="flex items-center gap-3">
                        <select value={tdsTypeId}
                          onChange={(e) => { setTdsTypeId(e.target.value); setTdsAmountManual('') }}
                          className="h-9 flex-1 rounded border border-slate-300 px-2 text-sm outline-none focus:border-slate-500">
                          <option value="">{t('vouchers.selectTdsType', 'Select TDS type')}</option>
                          {taxTypes.filter((t) => t.nature === 'withholding' && t.active !== false)
                            .map((t) => <option key={t.id} value={t.id}>{t.name} ({t.rate}%)</option>)}
                        </select>
                      </div>
                      {/* %/Rs toggle + input */}
                      <div className="flex items-center gap-3">
                        <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                          <button type="button" onClick={() => setTdsAmountManual('')}
                            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${!tdsAmountManual ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            %
                          </button>
                          <button type="button" onClick={() => setTdsAmountManual(String(tdsAutoAmount.toFixed(2)))}
                            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${tdsAmountManual ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            Rs.
                          </button>
                        </div>
                        <div className="relative flex-1 max-w-[180px]">
                          {!tdsAmountManual ? (
                            <>
                              <input type="number" min="0" max="100" step="0.01"
                                value={tdsRate || ''}
                                onChange={(e) => {
                                  const val = e.target.value
                                  if (val === '') {
                                    setTdsTypeId('')
                                  } else {
                                    // Find or create a matching tax type
                                    const existing = taxTypes.find((t) => t.nature === 'withholding' && Number(t.rate) === Number(val))
                                    if (existing) setTdsTypeId(String(existing.id))
                                  }
                                }}
                                placeholder="0"
                                className="w-full rounded border border-slate-300 px-3 h-9 pr-8 font-mono text-sm outline-none focus:border-slate-500" />
                              <span className="pointer-events-none absolute right-2.5 top-[7px] text-xs text-slate-400">%</span>
                            </>
                          ) : (
                            <>
                              <span className="pointer-events-none absolute left-2.5 top-[7px] text-xs text-slate-400">Rs.</span>
                              <input type="number" min="0" step="0.01"
                                value={tdsAmountManual}
                                onChange={(e) => setTdsAmountManual(e.target.value)}
                                onBlur={(e) => { const r = calcEval(e.target.value); if (r !== e.target.value) setTdsAmountManual(r) }}
                                placeholder="0"
                                className="w-full rounded border border-slate-300 pl-8 h-9 font-mono text-sm outline-none focus:border-slate-500" />
                            </>
                          )}
                        </div>
                        <span className="text-xs text-slate-400">
                          = {fmt(tdsAmount)}
                        </span>
                      </div>
                      {/* TDS Account (compact) */}
                      <select value={tdsAccountId} onChange={(e) => setTdsAccountId(e.target.value)}
                        className="h-9 w-full rounded border border-slate-300 px-2 text-sm outline-none focus:border-slate-500">
                        <option value="">{t('vouchers.selectTdsAccount', 'Select TDS account')}</option>
                        {accounts.filter((a) => a.type === 'liability' || a.name.toLowerCase().includes('tds') || a.name.toLowerCase().includes('withhold'))
                          .map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </div>
                  )}
                </div>
            </EntryCard>
          )}
        </div>

        {/* ── Item Summary Card ─────────────────────────────── */}
        {isItem && (
          <EntryCard title={t('vouchers.itemSummary', 'Item Summary')}>
            <div className="border-b border-slate-100 px-5 py-3">
              <h3 className="text-sm font-semibold text-slate-700">{t('vouchers.itemSummary', 'Item Summary')}</h3>
            </div>
            <div className="px-5 py-4">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('vouchers.items', 'Items')} ({lines.filter((l) => l.item || l.description).length})</span>
                  <span className="font-mono text-slate-700">{fmt(lineTotals)}</span>
                </div>
                {globalDiscountEnabled && globalDiscountAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t('vouchers.discount', 'Discount')}</span>
                    <span className="font-mono text-red-600">−{fmt(globalDiscountAmount)}</span>
                  </div>
                )}
                {globalDiscountEnabled && globalDiscountAmount > 0 && (
                  <div className="flex justify-between border-t border-slate-100 pt-2">
                    <span className="text-slate-500">{t('vouchers.taxableAmount', 'Taxable Amount')}</span>
                    <span className="font-mono text-slate-700">{fmt(lineTotals - globalDiscountAmount)}</span>
                  </div>
                )}
                {vatTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t('vouchers.taxVat', 'Tax (VAT)')}</span>
                    <span className="font-mono text-slate-700">+{fmt(vatTotal)}</span>
                  </div>
                )}
                {tdsEnabled && tdsAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">TDS (Withholding)</span>
                    <span className="font-mono text-red-600">−{fmt(tdsAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t-2 border-slate-300 pt-3 mt-1">
                  <span className="text-base font-bold text-slate-900">{t('vouchers.grandTotal', 'Grand Total')}</span>
                  <span className="font-mono text-lg font-bold text-slate-900">Rs. {fmt(grandTotal)}</span>
                </div>
                {grandTotal > 0 && (
                  <p className="pt-2 text-sm font-medium text-slate-600 bg-slate-50 rounded px-3 py-2">
                    {t('vouchers.inWords', 'In words:')} {amountInWordsFor(grandTotal)}
                  </p>
                )}
              </div>
            </div>
          </EntryCard>
        )}

        {/* ── Journal Lines ───────────────────────────────────── */}
        {isJournal && (
          <EntryCard title={t('vouchers.journalLines', 'Journal Lines')}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">{t('common.account', 'Account')} <span className="text-crimson-600 font-bold ml-0.5">*</span></th>
                  <th className="w-32 px-4 py-3 text-right">{t('common.debit', 'Debit')}</th>
                  <th className="w-32 px-4 py-3 text-right">{t('common.credit', 'Credit')}</th>
                  <th className="px-4 py-3">{t('common.memo', 'Memo')}</th>
                  <th className="w-10 px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {journalLines.map((l, jIdx) => (
                  <tr key={l.key} className="anim-enter-row border-b border-slate-50">
                    <td className="px-2 py-2">
                      <select value={l.account} onChange={(e) => setJLine(l.key, { account: e.target.value })}
                        onKeyDown={(e) => handleGridKeyDown(e, { row: jIdx, col: 0, rows: journalLines.length, cols: 4, onAppendRow: appendJLine })}
                        aria-label={`Line ${jIdx + 1} account`}
                        data-grid-cell={`${jIdx}:0`}
                        className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                        <option value="">— select —</option>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.code ? `${a.code} · ` : ''}{a.name}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-2"><input type="number" step="0.01" min="0" value={l.debit}
                      onChange={(e) => setJLine(l.key, { debit: e.target.value, credit: '' })}
                      onKeyDown={(e) => handleGridKeyDown(e, { row: jIdx, col: 1, rows: journalLines.length, cols: 4, onAppendRow: appendJLine })}
                      aria-label={`Line ${jIdx + 1} debit`}
                      data-grid-cell={`${jIdx}:1`}
                      className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-right font-mono text-sm outline-none focus:border-slate-500" /></td>
                    <td className="px-2 py-2"><input type="number" step="0.01" min="0" value={l.credit}
                      onChange={(e) => setJLine(l.key, { credit: e.target.value, debit: '' })}
                      onKeyDown={(e) => handleGridKeyDown(e, { row: jIdx, col: 2, rows: journalLines.length, cols: 4, onAppendRow: appendJLine })}
                      aria-label={`Line ${jIdx + 1} credit`}
                      data-grid-cell={`${jIdx}:2`}
                      className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-right font-mono text-sm outline-none focus:border-slate-500" /></td>
                    <td className="px-2 py-2"><input type="text" value={l.memo}
                      onChange={(e) => setJLine(l.key, { memo: e.target.value })}
                      onKeyDown={(e) => handleGridKeyDown(e, { row: jIdx, col: 3, rows: journalLines.length, cols: 4, onAppendRow: appendJLine })}
                      aria-label={`Line ${jIdx + 1} memo`}
                      data-grid-cell={`${jIdx}:3`}
                      className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500" /></td>
                    <td className="px-2 py-2 text-center">
                      <button type="button" aria-label={`Remove line ${jIdx + 1}`} onClick={() => removeJLine(l.key)} className="text-red-400 hover:text-red-600"><Trash2 size={14} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-4 py-2">
              <button type="button" onClick={() => setJournalLines((ls) => [...ls, emptyJLine()])}
                className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 hover:text-emerald-700">
                <Plus size={14} /> {t('vouchers.addLine', 'Add line')}
              </button>
            </div>
            <div className="flex justify-between border-t border-slate-200 px-4 py-3 text-sm font-medium">
              <span className="text-slate-500">{t('vouchers.totals', 'Totals')}</span>
              <div className="flex gap-8 font-mono">
                <span>Dr {fmt(jTotals.debit)}</span>
                <span>Cr {fmt(jTotals.credit)}</span>
                <span className={journalBalanced ? 'text-emerald-600' : 'text-red-600'}>
                  {journalBalanced ? '✓ balanced' : `diff ${fmt(jTotals.diff)}`}
                </span>
                {!journalBalanced && (journalLines.some((l) => Number(l.debit) > 0 || Number(l.credit) > 0)) && (
                  <button type="button" onClick={autoBalanceJournal}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    {t('vouchers.autoBalance', 'Auto-balance')}
                  </button>
                )}
              </div>
            </div>
          </EntryCard>
        )}

        {/* ── Contra Fields ───────────────────────────────────── */}
        {isContra && (
          <EntryCard title={t('vouchers.contraEntry', 'Contra Entry')}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="text-sm text-slate-700">
                {t('vouchers.fromAccount', 'From account (credited)')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                <select value={fromAccount} onChange={(e) => setFromAccount(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                  <option value="">— select —</option>
                  {cashBankAccounts.filter((a) => String(a.id) !== String(toAccount)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="text-sm text-slate-700">
                {t('vouchers.toAccount', 'To account (debited)')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                <select value={toAccount} onChange={(e) => setToAccount(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                  <option value="">— select —</option>
                  {cashBankAccounts.filter((a) => String(a.id) !== String(fromAccount)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="text-sm text-slate-700">
                {t('common.amount', 'Amount')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                <input type="number" min="0" step="0.01" value={contraAmount}
                  onChange={(e) => setContraAmount(e.target.value)}
                  onBlur={(e) => { const r = calcEval(e.target.value); if (r !== e.target.value) setContraAmount(r) }}
                  className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 font-mono text-sm outline-none focus:border-slate-500" placeholder="0.00" />
              </label>
            </div>
          </EntryCard>
        )}

        {/* ── Outstanding Invoices (receipt/payment only) ────── */}
        {(docType === 'receipt-voucher' || docType === 'payment-voucher') && party && (
          <OutstandingInvoices
            partyId={party}
            docType={docType as 'receipt-voucher' | 'payment-voucher'}
            selectedInvoiceId={linkedInvoiceId}
            onSelect={(id, outstanding) => {
              setLinkedInvoiceId(id)
              // Auto-fill amount with remaining balance
              if (id && outstanding !== undefined) {
                const amt = String(outstanding)
                setLines([emptyLine()])
              }
            }}
          />
        )}

        {/* ── Cash Flow Panel (receipt/payment) ───────────────── */}
        {isCash && (
          <EntryCard title={t('vouchers.cashBank', 'Cash / Bank')}>
            {/* Simplified: one tactile 3-field strip for counter cashiers */}
            {cashSimple && (
              <div className="mt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {renderPartyPicker(
                    docType === 'receipt-voucher'
                      ? t('vouchers.receivedFrom', 'Received From')
                      : t('vouchers.paidTo', 'Paid To'),
                    true,
                  )}
                  <label className="text-sm text-slate-700">
                    {t('common.amount', 'Amount')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                    <div className="relative mt-1">
                      <span className="pointer-events-none absolute left-3 top-[13px] text-sm text-slate-400">Rs.</span>
                      <input ref={cashAmountRef} type="text" inputMode="decimal"
                        value={lines[0]?.amount || ''}
                        onChange={(e) => {
                          const val = e.target.value
                          setLines((prev) => {
                            if (prev.length === 0) {
                              return [{ ...emptyLine(), item: '', description: docType === 'receipt-voucher' ? 'Receipt' : 'Payment', qty: '1', rate: val, amount: val, discountPct: '', discountAmt: '' }]
                            }
                            return [{ ...prev[0], amount: val, rate: val }]
                          })
                        }}
                        onBlur={(e) => { const r = calcEval(e.target.value); if (r !== e.target.value) { setLines((prev) => prev.length ? [{ ...prev[0], amount: r, rate: r }] : prev) } }}
                        placeholder="0.00"
                        className="w-full rounded border border-slate-300 pl-10 pr-3 min-h-[40px] py-2.5 font-mono text-base font-semibold outline-none focus:border-slate-500" />
                    </div>
                  </label>
                  <label className="text-sm text-slate-700">
                    {t('vouchers.cashOrBankAccount', 'Cash / Bank Account')}
                    <select value={cashAccountId} onChange={(e) => {
                      const acctId = e.target.value
                      setCashAccountId(acctId)
                      const acct = accounts.find((a) => String(a.id) === acctId)
                      const cls = acct?.class
                      setPaymentMethod(cls === 'bank' ? 'bank' : 'cash')
                      if (cls === 'bank') setBankAccount(acctId)
                    }}
                      className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                      <option value="">{paymentMethod === 'bank' ? t('vouchers.defaultBankAccount', '— default bank —') : t('vouchers.cashInHandOption', 'Cash in hand')}</option>
                      {cashBankAccounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                    </select>
                  </label>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <button type="button" onClick={() => setCashDetailed(true)}
                    className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700">
                    <ListPlus size={14} /> {t('vouchers.detailedLineItems', 'Detailed Line Items')}
                  </button>
                  {grandTotal > 0 && (
                    <span className="text-sm text-slate-500">
                      {t('vouchers.inWords', 'In words:')} <span className="font-medium text-slate-700">{amountInWordsFor(grandTotal)}</span>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Detailed mode: full line-item table + tax/TDS for split accounting */}
            {!cashSimple && (
              <div className="mt-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
                    <ListCollapse size={14} /> {t('vouchers.detailedLineItemsMode', 'Detailed Line Items mode')}
                  </div>
                  <button type="button" onClick={() => setCashDetailed(false)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    {t('vouchers.backToSimple', '← Back to simple mode')}
                  </button>
                </div>
                <div className="mt-3">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 text-left text-xs uppercase tracking-wide text-slate-700">
                        <th className="w-10 px-2 py-2 text-center">#</th>
                        <th className="w-44 px-2 py-2">{t('vouchers.postTo', 'Post to')}</th>
                        <th className="w-48 px-2 py-2">{t('vouchers.accountOrBill', 'Account / Bill')}</th>
                        <th className="px-2 py-2">{t('common.description', 'Description')}</th>
                        <th className="w-28 px-2 py-2 text-right">{t('common.amount', 'Amount')}</th>
                        <th className="w-10 px-2 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={l.key} className="anim-enter-row border-b border-slate-100">
                          <td className="px-2 py-2 text-center text-slate-400">{i + 1}</td>
                          <td className="px-2 py-2">
                            <select
                              value={lineKinds[l.key!] || 'ledger'}
                              onChange={(e) => {
                                const kind = e.target.value as 'ledger' | 'bill'
                                setLineKinds((prev) => ({ ...prev, [l.key!]: kind }))
                                if (kind === 'bill') setLine(l.key!, { account: '' })
                              }}
                              aria-label={`Line ${i + 1} posting type`}
                              className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500"
                            >
                              <option value="ledger">{t('vouchers.lineKindLedger', 'Expense / CoA ledger')}</option>
                              <option value="bill">{t('vouchers.lineKindBill', 'Open bill / invoice settlement')}</option>
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            {(lineKinds[l.key!] || 'ledger') === 'ledger' ? (
                              <select
                                value={l.account || ''}
                                onChange={(e) => setLine(l.key!, { account: e.target.value })}
                                aria-label={`Line ${i + 1} ledger account`}
                                className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500"
                              >
                                <option value="">— {t('vouchers.selectAccount', 'select account')} —</option>
                                {ledgerAccounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                              </select>
                            ) : (
                              <span className="text-xs text-slate-400">
                                {t('vouchers.billSettledViaParty', 'AP / AR via party · bill ref in description')}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            <input type="text" value={l.description}
                              onChange={(e) => setLine(l.key!, { description: e.target.value })}
                              placeholder={(lineKinds[l.key!] || 'ledger') === 'bill'
                                ? t('vouchers.billRefPlaceholder', 'Bill / invoice no. or reference')
                                : t('vouchers.lineDescription', 'e.g. rent, salary, utility…')}
                              className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500" />
                          </td>
                          <td className="px-2 py-2">
                            <input type="text" inputMode="decimal" value={l.amount ?? ''}
                              onChange={(e) => setLine(l.key!, { amount: e.target.value })}
                              onBlur={(e) => { const r = calcEval(e.target.value); if (r !== e.target.value) setLine(l.key!, { amount: r }) }}
                              onKeyDown={(e) => {
                                if (e.key === 'Tab' && !e.shiftKey && i === lines.length - 1) {
                                  setLines((ls) => [...ls, emptyLine()])
                                }
                              }}
                              placeholder="0.00"
                              className="w-full rounded border border-slate-200 px-2 min-h-[40px] py-2.5 text-right font-mono text-sm outline-none focus:border-slate-500" />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button type="button" onClick={() => removeLine(l.key!)} className="text-red-400 hover:text-red-600"><Trash2 size={14} /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <button type="button" onClick={() => setLines((ls) => [...ls, emptyLine()])}
                    className="mt-2 flex items-center gap-1.5 text-sm font-medium text-emerald-600 hover:text-emerald-700">
                    <Plus size={14} /> {t('vouchers.addLine', 'Add line')}
                  </button>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-200/80 pt-3">
                  <span className="text-sm font-medium text-slate-600">
                    {t('vouchers.total', 'Total')}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      (lines {fmt(lineTotals)}
                      {globalDiscountAmount > 0 && <> − disc {fmt(globalDiscountAmount)}</>}
                      {vatTotal > 0 && <> + tax {fmt(vatTotal)}</>}
                      {tdsAmount > 0 && <> − TDS {fmt(tdsAmount)}</>})
                    </span>
                  </span>
                  <span className="font-mono text-base font-bold text-slate-900">Rs. {fmt(grandTotal)}</span>
                </div>
              </div>
            )}

            {/* Cash/Bank account strip for detailed mode (kept out of the table) */}
            {!cashSimple && (
              <div className="mt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="text-sm text-slate-700">
                    {t('vouchers.paymentMethod', 'Payment Method')}
                    <select value={paymentMethod} onChange={(e) => { setPaymentMethod(e.target.value); setCashAccountId(''); setBankAccount('') }}
                      className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                      <option value="bank">{t('vouchers.bankOption', 'Bank')}</option><option value="cash">{t('vouchers.cashOption', 'Cash')}</option>
                    </select>
                  </label>
                  <label className="text-sm text-slate-700">
                    {t('vouchers.cashOrBankAccount', 'Cash / Bank Account')}
                    <select value={cashAccountId} onChange={(e) => {
                      const acctId = e.target.value
                      setCashAccountId(acctId)
                      if (paymentMethod === 'bank') setBankAccount(acctId)
                    }}
                      className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                      <option value="">{paymentMethod === 'bank' ? t('vouchers.defaultBankAccount', '— default bank —') : t('vouchers.cashInHandOption', 'Cash in hand')}</option>
                      {paymentMethodAccounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                    </select>
                    {paymentMethodAccounts.length === 0 && (
                      <span className="mt-1 block text-xs text-amber-700">
                        {paymentMethod === 'cash'
                          ? t('vouchers.noCashAccounts', 'No cash accounts found. Add one in the Chart of Accounts.')
                          : t('vouchers.noBankAccounts', 'No bank accounts found. Add one in the Chart of Accounts.')}
                      </span>
                    )}
                  </label>
                  <label className="text-sm text-slate-700">
                    {t('vouchers.taxVatGst', 'Tax (VAT / GST)')}
                    <div className="mt-1 flex gap-2">
                      <select value={taxLines[0]?.taxType || ''}
                        onChange={(e) => {
                          const selected = taxTypes.find((tx) => String(tx.id) === e.target.value)
                          setTaxLines((ts) => {
                            const rest = ts.filter((tx) => tx.nature === 'withholding')
                            const next: TaxLineDraft[] = e.target.value
                              ? [{ key: crypto.randomUUID(), taxType: e.target.value, nature: 'additive' as TaxNature, rate: selected ? String(selected.rate) : '' }]
                              : []
                            return [...next, ...rest]
                          })
                        }}
                        className="w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                        <option value="">{t('vouchers.noTax', '— no tax —')}</option>
                        {taxTypes.filter((tx) => tx.nature === 'additive' && tx.active !== false)
                          .map((tx) => <option key={tx.id} value={String(tx.id)}>{tx.name} ({tx.rate}%)</option>)}
                      </select>
                      {vatTotal > 0 && (
                        <span className="flex items-center rounded border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-600">+{fmt(vatTotal)}</span>
                      )}
                    </div>
                  </label>
                </div>
              </div>
            )}
          </EntryCard>
        )}

        <VoucherNotesCard
          narration={narration}
          onChange={setNarration}
          attachmentId={attachmentId}
          attachmentUrl={attachmentUrl}
          onAttachmentChange={(id, url) => {
            setAttachmentId(id)
            setAttachmentUrl(url)
          }}
        />

        {/* ── Payment Fields (collapsible for cash types) ─────── */}
        {isCash && !cashSimple && (
          <CollapsibleSection
            title={t('vouchers.paymentDetails', 'Payment Details')}
            open={paymentSectionOpen}
            onToggle={() => setPaymentSectionOpen((o) => !o)}
            badge={paymentMethod ? `${paymentMethod === 'bank' ? 'Bank' : 'Cash'}` : undefined}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="text-sm text-slate-700">
                {t('vouchers.paymentMethod', 'Payment Method')}
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                  <option value="bank">{t('vouchers.bankOption', 'Bank')}</option><option value="cash">{t('vouchers.cashOption', 'Cash')}</option>
                </select>
              </label>
              {paymentMethod === 'bank' && (
                <label className="text-sm text-slate-700">
                  {t('vouchers.bankAccountLabel', 'Bank Account')}
                  <select value={bankAccount} onChange={(e) => setBankAccount(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                    <option value="">— default —</option>
                    {bankAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
              )}
            </div>
          </CollapsibleSection>
        )}






        {/* ── Floating Bottom Bar ─────────────────────────────── */}
        <div className="fixed bottom-0 left-0 right-0 border-t border-slate-200 bg-white/95 backdrop-blur px-6 py-3 print:hidden z-40">
          <div className="w-full flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="hidden max-w-[380px] lg:block">
                <RequiredChecklist items={requiredFields} />
              </div>
              <button type="button" onClick={() => navigate('/vouchers')}
                className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
                {t('common.cancel', 'Cancel')}
              </button>
              {/* Total summary */}
              {!isJournal && (
                <div className="hidden sm:block text-sm text-slate-500">
                  {t('vouchers.total', 'Total')}: <span className="font-mono font-semibold text-slate-800">Rs. {fmt(grandTotal)}</span>
                  <span className="ml-3 text-xs text-slate-400">
                    ({fmt(lineTotals)}
                    {globalDiscountAmount > 0 && <> − Disc {fmt(globalDiscountAmount)}</>}
                    {vatTotal > 0 && <> + Tax {fmt(vatTotal)}</>}
                    {tdsEnabled && tdsAmount > 0 && <> − TDS {fmt(tdsAmount)}</>}
                    )
                  </span>
                </div>
              )}
              {isJournal && (
                <div className="hidden sm:flex items-center gap-3 text-sm">
                  <span className="font-mono text-slate-500">
                    Dr <span className="font-semibold text-slate-800">{fmt(jTotals.debit)}</span>
                  </span>
                  <span className="font-mono text-slate-500">
                    Cr <span className="font-semibold text-slate-800">{fmt(jTotals.credit)}</span>
                  </span>
                  {journalBalanced ? (
                    <span
                      className={`rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ${journalSnap ? 'animate-balance-snap' : ''
                        }`}
                    >
                      ✓ {t('vouchers.balanced', 'balanced')}
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
                      {t('vouchers.difference', 'difference')} {fmt(jTotals.diff)}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3">
              {setupBlocked && (
                <span className="hidden max-w-[260px] text-xs text-amber-600 lg:block">
                  Finish setup first ({setup.missingCount} step{setup.missingCount === 1 ? '' : 's'} left) to
                  post — see the checklist on the Dashboard. Drafts still save.
                </span>
              )}
              <div className="flex gap-2">
                <LiquidButton
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={() => submit(false)}
                  disabled={isClosedYear || saving || (isJournal && !journalBalanced) || !hasPositiveTotal}
                  title={
                    isClosedYear
                      ? 'The fiscal year is closed — saving drafts is disabled'
                      : !hasPositiveTotal
                        ? 'Total amount must be greater than 0'
                        : isJournal && !journalBalanced
                          ? t('vouchers.unbalancedHint', 'Debit and credit must match before saving')
                          : undefined
                  }
                >
                  {saving
                    ? t('common.saving', 'Saving…')
                    : docType === 'sales-quote'
                      ? t('vouchers.saveQuote', 'Save Quote')
                      : isOrder
                        ? t('vouchers.saveOrder', 'Save Order')
                        : t('vouchers.saveDraft', 'Save draft')}
                </LiquidButton>
                {docType === 'sales-quote' ? (
                  <span className="hidden text-xs text-slate-400 sm:block">
                    {t('vouchers.quotesHint', "Quotes don't post — copy to an invoice when accepted")}
                  </span>
                ) : isOrder ? (
                  <LiquidButton
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => submit(true)}
                    disabled={isClosedYear || saving || !allRequiredFilled || !hasPositiveTotal || setupBlocked}
                    title={
                      isClosedYear
                        ? 'The fiscal year is closed — confirming orders is disabled'
                        : !hasPositiveTotal
                          ? 'Total amount must be greater than 0'
                          : setupBlocked
                            ? `Finish setup first (${setup.missingCount} step${setup.missingCount === 1 ? '' : 's'} left) — see the checklist on the Dashboard`
                            : !allRequiredFilled
                              ? 'Fill all required fields first'
                              : undefined
                    }
                    className="!bg-emerald-600 hover:!bg-emerald-700 !border-emerald-600"
                  >
                    {saving ? t('vouchers.confirming', 'Confirming…') : t('vouchers.confirmOrder', 'Confirm Order')}
                  </LiquidButton>
                ) : (
                  <LiquidButton
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => submit(true)}
                    disabled={isClosedYear || saving || !allRequiredFilled || !hasPositiveTotal || setupBlocked || (isJournal && !journalBalanced)}
                    title={
                      isClosedYear
                        ? 'The fiscal year is closed — posting transactions is disabled'
                        : !hasPositiveTotal
                          ? 'Total amount must be greater than 0'
                          : isJournal && !journalBalanced
                            ? t('vouchers.unbalancedHint', 'Debit and credit must match before saving')
                            : setupBlocked
                              ? `Finish setup first (${setup.missingCount} step${setup.missingCount === 1 ? '' : 's'} left) — see the checklist on the Dashboard`
                              : !allRequiredFilled
                                ? 'Fill all required fields first'
                                : undefined
                    }
                    className={
                      posted
                        ? 'anim-posted !bg-emerald-600 !border-emerald-600 shadow-md'
                        : '!bg-emerald-600 hover:!bg-emerald-700 !border-emerald-600'
                    }
                  >
                    {posted ? <span className="inline-flex items-center gap-1.5">✓ Posted</span> : saving ? t('vouchers.posting', 'Posting…') : t('vouchers.savePost', 'Save & post')}
                  </LiquidButton>
                )}
              </div>
            </div>
          </div>
        </div>
      </>

      {/* ── Add Party Popup ──────────────────────────────── */}
      {showPartyPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-slate-900">{t('vouchers.addNewPartyTitle', 'Add New Party')}</h2>
            <p className="mt-1 text-sm text-slate-500">{t('vouchers.addNewPartyDesc', 'Create a new customer or vendor')}</p>
            <div className="mt-4 space-y-3">
              <label className="text-sm text-slate-700">
                {t('common.name', 'Name')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                <input type="text" required value={newPartyName}
                  onChange={(e) => setNewPartyName(e.target.value)}
                  className="mt-1 h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-slate-500"
                  placeholder={t('vouchers.partyNamePlaceholder', 'Party name')} autoFocus />
              </label>
              <label className="text-sm text-slate-700">
                {t('common.type', 'Type')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
                <select value={newPartyType} onChange={(e) => setNewPartyType(e.target.value as 'customer' | 'vendor')}
                  className="mt-1 w-full rounded border border-slate-300 px-3 min-h-[40px] py-2.5 text-sm outline-none focus:border-slate-500">
                  <option value="customer">{t('parties.customer', 'Customer')}</option>
                  <option value="vendor">{t('parties.vendor', 'Vendor')}</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm text-slate-700">
                  {t('common.phone', 'Phone')}
                  <input type="tel" value={newPartyPhone}
                    onChange={(e) => setNewPartyPhone(e.target.value)}
                    className="mt-1 h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-slate-500" />
                </label>
                <label className="text-sm text-slate-700">
                  {t('common.email', 'Email')}
                  <input type="email" value={newPartyEmail}
                    onChange={(e) => setNewPartyEmail(e.target.value)}
                    className="mt-1 h-[42px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-slate-500" />
                </label>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => { setShowPartyPopup(false); setNewPartyName(''); setNewPartyPhone(''); setNewPartyEmail('') }}
                className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">{t('common.cancel', 'Cancel')}</button>
              <button type="button" disabled={!newPartyName || newPartySaving}
                onClick={async () => {
                  setNewPartySaving(true)
                  try {
                    const created = await api<{ doc: Party }>('/parties', {
                      method: 'POST',
                      body: { name: newPartyName, type: newPartyType, phone: newPartyPhone || undefined, email: newPartyEmail || undefined, ...(tenantId ? { tenant: tenantId } : {}) },
                    })
                    setParties((ps) => [...ps, created.doc])
                    setParty(String(created.doc.id))
                    setPartySearch(created.doc.name)
                    setShowPartyPopup(false)
                    setNewPartyName(''); setNewPartyPhone(''); setNewPartyEmail('')
                  } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Failed to create party') }
                  setNewPartySaving(false)
                }}
                className="rounded bg-crimson-600 px-4 py-2 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50">
                {newPartySaving ? t('vouchers.creating', 'Creating…') : t('vouchers.createParty', 'Create Party')}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
