import React from 'react'
import { ArrowLeft, Clock } from 'lucide-react'
import { useT } from '../lib/i18n'

export interface ChooserType {
  icon: React.ReactNode
  shortLabel: string
  shortLabelKey?: string
  textClasses: string
  category: 'sales' | 'purchase' | 'cash' | 'stock' | 'journal'
}

interface NewTransactionChooserProps {
  types: [string, ChooserType][]
  onPick: (docType: string) => void
  onCancel: () => void
}

/** Category order + copy for the chooser. Labels come from i18n with an
 *  English fallback so the component stays useful before translations land. */
const CATEGORIES: { key: ChooserType['category']; labelKey: string; label: string; hintKey: string; hint: string }[] = [
  {
    key: 'sales',
    labelKey: 'voucherType.catSales',
    label: 'Sales',
    hintKey: 'voucherType.catSalesHint',
    hint: 'Quotes, orders, invoices and customer credits',
  },
  {
    key: 'purchase',
    labelKey: 'voucherType.catPurchase',
    label: 'Purchase',
    hintKey: 'voucherType.catPurchaseHint',
    hint: 'Supplier orders, bills and debit notes',
  },
  {
    key: 'cash',
    labelKey: 'voucherType.catCash',
    label: 'Cash & Bank',
    hintKey: 'voucherType.catCashHint',
    hint: 'Money in, money out and internal transfers',
  },
  {
    key: 'stock',
    labelKey: 'voucherType.catStock',
    label: 'Stock movement',
    hintKey: 'voucherType.catStockHint',
    hint: 'Goods received and delivery challans',
  },
  {
    key: 'journal',
    labelKey: 'voucherType.catJournal',
    label: 'Adjustments',
    hintKey: 'voucherType.catJournalHint',
    hint: 'Manual double-entry journal entries',
  },
]

/** The four types most entries start with — shown before the full catalogue. */
export const MOST_USED = ['receipt-voucher', 'payment-voucher', 'sales-invoice', 'journal-voucher']

/**
 * Decision step for "New transaction": which document type is this?
 *
 * The form used to open on Journal Entry with a 14-tile type grid inside it,
 * which pushed the actual fields below the fold on every entry. Type choice
 * now lives here (and in the compact header switcher once a type is known);
 * typed entry points (dashboard quick actions, invoice → receipt) skip this
 * screen entirely because their URL already names the type.
 */
export default function NewTransactionChooser({ types, onPick, onCancel }: NewTransactionChooserProps) {
  const t = useT()
  const metaOf = new Map(types)
  const mostUsed = MOST_USED.filter((key) => metaOf.has(key))

  return (
    <div className="w-full pb-16">
      <div className="flex flex-wrap items-center gap-3 py-4">
        <button
          onClick={onCancel}
          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label={t('common.back', 'Back')}
        >
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            {t('voucherType.chooseTitle', 'New transaction')}
          </h1>
          <p className="text-xs text-slate-500">
            {t('voucherType.chooseSubtitle', 'Pick the document type. You can change it later from the form header.')}
          </p>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Clock size={15} className="text-slate-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {t('voucherType.mostUsed', 'Most used')}
          </h2>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {mostUsed.map((key) => {
            const m = metaOf.get(key)!
            return (
              <button
                key={key}
                type="button"
                onClick={() => onPick(key)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 transition hover:border-crimson-300 hover:bg-crimson-50/40"
              >
                <span className={m.textClasses}>{m.icon}</span>
                {t(m.shortLabelKey ?? m.shortLabel, m.shortLabel)}
              </button>
            )
          })}
        </div>
      </section>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {CATEGORIES.map((cat) => {
          const group = types.filter(([, m]) => m.category === cat.key)
          if (group.length === 0) return null
          return (
            <section key={cat.key} className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-semibold text-slate-800">{t(cat.labelKey, cat.label)}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{t(cat.hintKey, cat.hint)}</p>
              <div className="mt-3 grid gap-2">
                {group.map(([key, m]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onPick(key)}
                    aria-label={t(m.shortLabelKey ?? m.shortLabel, m.shortLabel)}
                    className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                  >
                    <span className={m.textClasses}>{m.icon}</span>
                    <span className="font-medium">{t(m.shortLabelKey ?? m.shortLabel, m.shortLabel)}</span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
