/* ================================================================
 * Membership fee receipt — printable on A4 and exportable to PDF.
 *
 * Reads the posted membership transaction (the authoritative amounts) and
 * renders a receipt that can be handed to the member. Printing is done by the
 * browser so the browser locale / paper settings stay under the operator's
 * control.
 * ================================================================ */

import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import type { BillingSettings } from '../lib/types'
import { adToBsString } from '../lib/nepaliDate'
import { relName, toNumber, type MembershipTransaction } from '../lib/membership'
import { exportReportPdf } from '../lib/pdf'
import { Sk } from '../components/Skeleton'

const PRINT_CSS = `
@media print {
  body * { visibility: hidden; }
  #membership-receipt-print, #membership-receipt-print * { visibility: visible; }
  #membership-receipt-print { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 0; }
  .no-print { display: none !important; }
  @page { size: A4; margin: 12mm; }
}
`

function amountInWords(value: number): string {
  /* Minimal English integer words — enough for receipt amounts. */
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
  const whole = Math.floor(Math.abs(value))
  const paise = Math.round((Math.abs(value) - whole) * 100)
  const chunk = (n: number): string => {
    if (n < 20) return ones[n]
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? `-${ones[n % 10]}` : ''}`
    if (n < 1000) return `${ones[Math.floor(n / 100)]} hundred${n % 100 ? ` ${chunk(n % 100)}` : ''}`
    if (n < 100000) return `${chunk(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${chunk(n % 1000)}` : ''}`
    if (n < 10000000) return `${chunk(Math.floor(n / 100000))} lakh${n % 100000 ? ` ${chunk(n % 100000)}` : ''}`
    return `${chunk(Math.floor(n / 10000000))} crore${n % 10000000 ? ` ${chunk(n % 10000000)}` : ''}`
  }
  const words = whole === 0 ? 'zero' : chunk(whole)
  return `${words.replace(/^\w/, (c) => c.toUpperCase())} rupees${paise ? ` and ${chunk(paise)} paise` : ''} only`
}

export default function MembershipReceipt() {
  const { id } = useParams()
  const t = useT()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')
  const [txn, setTxn] = useState<MembershipTransaction | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!id) return
    setLoading(true)
    setError('')
    api<{ doc: MembershipTransaction }>(`/membership-transactions/${id}?depth=2`)
      .then((res) => {
        if (cancelled) return
        if (!res?.doc) throw new Error(t('membership.receiptNotFound', 'Receipt not found.'))
        setTxn(res.doc)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, t])

  const gross = toNumber(txn?.grossFee ?? txn?.grossAmount)
  const discount = toNumber(txn?.discount ?? txn?.discountAmount)
  const net = toNumber(txn?.netAmount ?? gross - discount)

  const company = useMemo(
    () => ({
      name: (settings as unknown as { companyName?: string })?.companyName || 'Syasya Samaj',
      address: (settings as unknown as { companyAddress?: string })?.companyAddress || '',
      pan: (settings as unknown as { companyPan?: string })?.companyPan || '',
      phone: (settings as unknown as { companyPhone?: string })?.companyPhone || '',
    }),
    [settings],
  )

  const handlePdf = () => {
    if (!txn) return
    try {
      exportReportPdf({
        filename: `membership-receipt-${txn.receiptNumber || txn.id}.pdf`,
        title: t('membership.receiptTitle', 'Membership fee receipt'),
        subtitle: `${company.name}${company.address ? ` · ${company.address}` : ''}`,
        meta: [
          ['Receipt no.', txn.receiptNumber || '—'],
          ['Payment date', txn.paymentDate || '—'],
          ['Member', relName(txn.member) || txn.memberCode || '—'],
          ['Fee type', (txn.feeType ?? '').replace('-', ' ')],
        ],
        tables: [
          {
            title: t('membership.feeDetails', 'Fee'),
            columns: [t('membership.description', 'Description'), t('common.amount', 'Amount')],
            rows: [
              [t('membership.grossFee', 'Gross fee'), fmt(gross)],
              ...(discount ? [[t('membership.discount', 'Discount'), `- ${fmt(discount)}`] as [string, string]] : []),
            ],
            totals: [t('membership.netAmount', 'Net payable'), fmt(net)],
          },
        ],
        foot: [{ label: t('membership.netAmount', 'Net payable'), value: net }],
        refs: [
          txn.receiptNumber ? { code: txn.receiptNumber, name: relName(txn.member) || txn.memberCode || '', kind: 'receipt' } : null,
        ].filter(Boolean) as { code: string; name: string; kind: string }[],
      })
    } catch (err) {
      pushToast('error', t('common.exportFailed', 'Export failed'), err instanceof Error ? err.message : String(err))
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <Sk className="h-8 w-40" />
        <Sk className="h-[520px] w-full" />
      </div>
    )
  }

  if (error || !txn) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
        {error || t('membership.receiptNotFound', 'Receipt not found.')}
        <div className="mt-3">
          <Link to="/membership/transactions" className="text-sky-700 underline">
            {t('membership.transactionsTitle', 'Membership payments')}
          </Link>
        </div>
      </div>
    )
  }

  const memberId = typeof txn.member === 'object' && txn.member ? txn.member.id : txn.member

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <style>{PRINT_CSS}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link
          to={memberId ? `/members/${memberId}` : '/membership/transactions'}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {t('membership.member', 'Member')}
        </Link>
        <div className="flex items-center gap-2">
          <button
            onClick={handlePdf}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Download size={14} /> {t('common.exportPdf', 'Export PDF')}
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Printer size={14} /> {t('common.print', 'Print')}
          </button>
        </div>
      </div>

      <div id="membership-receipt-print" className="rounded-xl border border-slate-300 bg-white p-8 font-serif text-slate-900">
        <header className="border-b-2 border-slate-800 pb-3 text-center">
          <h1 className="text-xl font-bold tracking-wide">{company.name}</h1>
          {company.address ? <p className="mt-1 text-xs text-slate-600">{company.address}</p> : null}
          <p className="mt-0.5 text-xs text-slate-600">
            {company.pan ? `PAN: ${company.pan}` : ''} {company.phone ? ` · Tel: ${company.phone}` : ''}
          </p>
          <h2 className="mt-3 inline-block border border-slate-800 px-4 py-1 text-sm font-semibold uppercase tracking-widest">
            {t('membership.receiptTitle', 'Membership fee receipt')}
          </h2>
        </header>

        <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
          <div className="space-y-1">
            <p>
              <span className="text-slate-500">{t('membership.member', 'Member')}: </span>
              <span className="font-semibold">{relName(txn.member) || '—'}</span>
            </p>
            <p>
              <span className="text-slate-500">{t('membership.memberCode', 'Member code')}: </span>
              {txn.memberCode || '—'}
            </p>
            <p>
              <span className="text-slate-500">{t('membership.category', 'Category')}: </span>
              {relName(txn.category) || '—'}
            </p>
          </div>
          <div className="space-y-1 text-right">
            <p>
              <span className="text-slate-500">{t('membership.receiptNo', 'Receipt no.')}: </span>
              <span className="font-mono font-semibold">{txn.receiptNumber || '—'}</span>
            </p>
            <p>
              <span className="text-slate-500">{t('membership.paymentDate', 'Payment date')}: </span>
              {txn.paymentDate || '—'}
            </p>
            <p>
              <span className="text-slate-500">BS: </span>
              {txn.paymentDateBs || (txn.paymentDate ? adToBsString(txn.paymentDate) : '—')}
            </p>
          </div>
        </div>

        <table className="mt-5 w-full border-collapse text-sm">
          <thead>
            <tr className="border-y border-slate-400">
              <th className="py-1.5 text-left font-semibold">{t('membership.description', 'Description')}</th>
              <th className="py-1.5 text-right font-semibold">{t('common.amount', 'Amount')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-200">
              <td className="py-1.5">
                {t('membership.feeType', 'Fee type')}: {(txn.feeType ?? '').replace('-', ' ')}
                {txn.isLifetime ? ` (${t('membership.lifetime', 'Lifetime')})` : ''}
              </td>
              <td className="py-1.5 text-right tabular-nums">{fmt(gross)}</td>
            </tr>
            {discount ? (
              <tr className="border-b border-slate-200">
                <td className="py-1.5">
                  {t('membership.discount', 'Discount')}
                  {txn.discountReason ? ` — ${txn.discountReason}` : ''}
                </td>
                <td className="py-1.5 text-right tabular-nums">- {fmt(discount)}</td>
              </tr>
            ) : null}
            <tr className="border-b-2 border-slate-800">
              <td className="py-2 font-semibold">{t('membership.netAmount', 'Net payable')}</td>
              <td className="py-2 text-right font-bold tabular-nums">{fmt(net)}</td>
            </tr>
          </tbody>
        </table>

        <p className="mt-2 text-xs italic text-slate-600">
          {t('common.inWords', 'In words')}: {amountInWords(net)}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-4 text-xs">
          <div>
            <p>
              <span className="text-slate-500">{t('membership.paymentMethod', 'Payment mode')}: </span>
              {txn.paymentMethod ?? '—'}
            </p>
            <p>
              <span className="text-slate-500">{t('membership.validity', 'Validity')}: </span>
              {txn.isLifetime ? t('membership.lifetime', 'Lifetime') : `${txn.validFrom ?? '—'} → ${txn.validTo ?? '—'}`}
            </p>
            {txn.referenceNo ? (
              <p>
                <span className="text-slate-500">{t('membership.referenceNo', 'Reference')}: </span>
                {txn.referenceNo}
              </p>
            ) : null}
          </div>
          <div className="text-right">
            <p>
              <span className="text-slate-500">{t('common.status', 'Status')}: </span>
              <span className="font-semibold uppercase">{txn.status ?? '—'}</span>
            </p>
          </div>
        </div>

        {txn.narration ? (
          <p className="mt-3 border-t border-slate-200 pt-2 text-xs text-slate-600">{txn.narration}</p>
        ) : null}

        <div className="mt-10 grid grid-cols-2 gap-8 text-center text-xs">
          <div>
            <div className="mx-auto w-40 border-t border-slate-500 pt-1">{t('common.receivedBy', 'Received by')}</div>
          </div>
          <div>
            <div className="mx-auto w-40 border-t border-slate-500 pt-1">{t('common.authorisedSignatory', 'Authorised signatory')}</div>
          </div>
        </div>

        <p className="mt-6 text-center text-[10px] text-slate-400">
          {t('membership.receiptFooter', 'This is a computer-generated receipt. Generated on {date}.').replace('{date}', new Date().toISOString().slice(0, 10))}
        </p>
      </div>
    </div>
  )
}
