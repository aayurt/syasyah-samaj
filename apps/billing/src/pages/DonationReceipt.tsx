/* ================================================================
 * Printable donation receipt. Uses the browser print dialog (like the
 * member receipt in Members.tsx) and can also export a PDF through the
 * shared report exporter.
 * ================================================================ */

import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { useCachedGlobals } from '../lib/useCachedGlobals'
import { adToBsString } from '../lib/nepaliDate'
import { exportReportPdf } from '../lib/pdf'
import type { BillingSettings } from '../lib/types'
import { relId, relName, toDonationRow, type DonationDocument } from '../lib/donations'
import { Sk } from '../components/Skeleton'

const PRINT_CSS = `
@media print {
  body * { visibility: hidden; }
  #donation-receipt-print, #donation-receipt-print * { visibility: visible; }
  #donation-receipt-print { position: absolute; inset: 0; margin: 0; padding: 24px; width: 100%; }
  .no-print { display: none !important; }
}
@page { size: A4; margin: 14mm; }
`

export default function DonationReceipt() {
  const { id } = useParams()
  const t = useT()
  const { data: settings } = useCachedGlobals<BillingSettings>('/globals/billing-settings')
  const [doc, setDoc] = useState<DonationDocument | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError('')
    try {
      const res = await api<{ doc: DonationDocument }>(`/documents/${id}?depth=2`)
      setDoc(res?.doc ?? null)
      if (!res?.doc) setError(t('donations.notFound', 'Donation not found.'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('donations.loadFailed', 'Could not load donation.'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useEffect(() => {
    void load()
  }, [load])

  const print = () => {
    requestAnimationFrame(() => {
      setTimeout(() => window.print(), 150)
    })
  }

  const exportPdf = () => {
    if (!doc) return
    const row = toDonationRow(doc)
    exportReportPdf({
      filename: `donation-${doc.number || doc.id}.pdf`,
      title: t('donations.receiptTitle', 'DONATION RECEIPT'),
      subtitle: doc.number || undefined,
      meta: [
        [t('common.date', 'Date'), doc.date ? (doc.dateBs || adToBsString(doc.date)) : ''],
        [t('donations.donor', 'Donor'), row.donorName],
        [t('donations.paymentMethod', 'Mode'), doc.paymentMethod ?? ''],
      ],
      tables: [
        {
          columns: [t('donations.description', 'Description'), t('common.amount', 'Amount')],
          rows: [
            [doc.narration || t('donations.generalDonation', 'Donation'), row.amount],
          ],
          totals: [t('common.total', 'Total'), row.amount],
        },
      ],

    })
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 p-6">
        <Sk className="h-8 w-64" />
        <Sk className="h-64 w-full" />
      </div>
    )
  }

  if (error || !doc) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
          {error || t('donations.notFound', 'Donation not found.')}
        </div>
      </div>
    )
  }

  const row = toDonationRow(doc)
  const inKind = doc.donation?.inKind
  const isInKind = doc.donation?.type === 'in-kind'
  const org = settings?.companyName || 'स्यस्यः धुकू'
  const orgAddress = settings?.companyAddress || ''
  const orgPan = settings?.companyPan ? `PAN: ${settings.companyPan}` : ''

  return (
    <div className="mx-auto max-w-3xl p-4">
      <style>{PRINT_CSS}</style>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link to={`/donations/${doc.id}`} className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft size={15} /> {t('donations.backToDetail', 'Back to donation')}
        </Link>
        <div className="flex items-center gap-2">
          <button
            onClick={exportPdf}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Download size={14} /> PDF
          </button>
          <button
            onClick={print}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            <Printer size={14} /> {t('common.print', 'Print')}
          </button>
        </div>
      </div>

      <div id="donation-receipt-print" className="rounded-xl border border-slate-300 bg-white p-8">
        <div className="flex items-start justify-between gap-6 border-b border-slate-300 pb-4">
          <div>
            <h1 className="text-lg font-bold tracking-wide text-slate-900">{org}</h1>
            {orgAddress ? <p className="text-xs text-slate-500">{orgAddress}</p> : null}
            {orgPan ? <p className="text-xs text-slate-500">{orgPan}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold uppercase tracking-widest text-slate-700">
              {t('donations.receiptTitle', 'Donation Receipt')}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t('donations.receiptNo', 'Receipt No.')}: <strong>{doc.number || '—'}</strong>
            </p>
            <p className="text-xs text-slate-500">
              {t('common.date', 'Date')}: <strong>{doc.date ? (doc.dateBs || adToBsString(doc.date)) : '—'}</strong>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 py-4 text-sm">
          <div>
            <p className="text-[10px] uppercase tracking-wide text-slate-400">{t('donations.donor', 'Donor')}</p>
            <p className="font-medium text-slate-800">{row.donorName || '—'}</p>
            {typeof doc.party === 'object' && doc.party ? (
              <>
                {(doc.party as { donorCode?: string }).donorCode ? (
                  <p className="text-xs text-slate-500">
                    {t('donors.code', 'Code')}: {(doc.party as { donorCode?: string }).donorCode}
                  </p>
                ) : null}
                {(doc.party as { taxId?: string }).taxId ? (
                  <p className="text-xs text-slate-500">PAN: {(doc.party as { taxId?: string }).taxId}</p>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">{t('donations.paymentMethod', 'Payment mode')}</p>
            <p className="font-medium capitalize text-slate-800">{doc.paymentMethod || '—'}</p>
            {doc.referenceNo ? <p className="text-xs text-slate-500">Ref: {doc.referenceNo}</p> : null}
          </div>
        </div>

        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-y border-slate-300 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-2 py-2 font-medium">{t('donations.description', 'Description')}</th>
              <th className="px-2 py-2 text-right font-medium">{t('donations.qty', 'Qty')}</th>
              <th className="px-2 py-2 text-right font-medium">{t('common.amount', 'Amount')}</th>
            </tr>
          </thead>
          <tbody>
            {isInKind ? (
              <tr className="border-b border-slate-200">
                <td className="px-2 py-2">
                  <p className="font-medium text-slate-800">{inKind?.description || 'In-kind contribution'}</p>
                  <p className="text-xs capitalize text-slate-500">
                    {inKind?.category}
                    {inKind?.valuationMethod ? ` · ${inKind.valuationMethod}` : ''}
                  </p>
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                  {inKind?.qty ?? ''} {inKind?.unit ?? ''}
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-800">
                  {fmt(Number(inKind?.totalValuation ?? row.amount))}
                </td>
              </tr>
            ) : (
              <tr className="border-b border-slate-200">
                <td className="px-2 py-2">
                  <p className="font-medium text-slate-800">{doc.narration || t('donations.generalDonation', 'General donation')}</p>
                  <p className="text-xs capitalize text-slate-500">
                    {row.category} · {row.restriction}
                    {row.fundName ? ` · ${row.fundName}` : ''}
                  </p>
                </td>
                <td className="px-2 py-2 text-right text-slate-400">1</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-800">{fmt(row.amount)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-300 font-semibold text-slate-900">
              <td className="px-2 py-2" colSpan={2}>
                {t('common.total', 'Total')}
              </td>
              <td className="px-2 py-2 text-right tabular-nums">
                {fmt(isInKind ? Number(inKind?.totalValuation ?? row.amount) : row.amount)}
              </td>
            </tr>
          </tfoot>
        </table>

        {row.purpose ? (
          <p className="mt-3 text-xs text-slate-500">
            {t('donations.purpose', 'Purpose')}: {row.purpose}
          </p>
        ) : null}
        {relId(doc.fund) ? (
          <p className="mt-1 text-xs text-slate-500">
            {t('donations.fund', 'Fund')}: {relName(doc.fund, '')}
          </p>
        ) : null}

        <div className="mt-10 flex items-end justify-between gap-8 text-xs text-slate-500">
          <div className="w-40 border-t border-slate-400 pt-1 text-center">
            {t('donations.donorSignature', 'Donor signature')}
          </div>
          <div className="w-40 border-t border-slate-400 pt-1 text-center">
            {t('donations.receivedBy', 'Received by')}
          </div>
        </div>
        <p className="mt-6 text-center text-[10px] text-slate-400">
          {t('donations.receiptFooter', 'This receipt is computer generated. Thank you for your contribution.')}
          {doc.number ? ` · ${doc.number}` : ''}
        </p>
      </div>
    </div>
  )
}
