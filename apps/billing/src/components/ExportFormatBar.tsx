/**
 * The one export control used by every report.
 *
 * Reports previously hand-rolled their own `CSV` / `PDF` / `Print` buttons,
 * which drifted: some pages had all three, some had two, the order varied, and
 * none had Excel. One component keeps the set identical everywhere and is the
 * single place a new format gets added.
 *
 * All handlers are optional — a page that cannot produce a format simply omits
 * it and the button disappears.
 */
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react'
import { useT } from '../lib/i18n'

const BTN =
  'flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40'

export default function ExportFormatBar({
  onCsv,
  onExcel,
  onPdf,
  onPrint,
  disabled,
  busy,
}: {
  onCsv?: () => void
  onExcel?: () => void | Promise<void>
  onPdf?: () => void
  onPrint?: () => void
  /** Disables every button — pass the report's loading/no-data state. */
  disabled?: boolean
  /** Optional per-format busy flag, so Excel (async) can show progress. */
  busy?: boolean
}) {
  const t = useT()
  const off = disabled || busy

  return (
    <div className="print:hidden flex items-center gap-2">
      {onCsv && (
        <button
          type="button"
          onClick={onCsv}
          disabled={off}
          className={BTN}
          data-testid="export-csv"
          title={t('common.csvHint', 'Flat file for other accounting systems')}
        >
          <Download size={14} /> {t('common.csv', 'CSV')}
        </button>
      )}
      {onExcel && (
        <button
          type="button"
          onClick={() => void onExcel()}
          disabled={off}
          className={BTN}
          data-testid="export-excel"
          title={t('common.excelHint', 'Workbook with reference sheet and text-safe codes')}
        >
          <FileSpreadsheet size={14} /> {t('common.excel', 'Excel')}
        </button>
      )}
      {onPdf && (
        <button
          type="button"
          onClick={onPdf}
          disabled={off}
          className={BTN}
          data-testid="export-pdf"
          title={t('common.pdfHint', 'Print-ready document')}
        >
          <FileText size={14} /> {t('common.pdf', 'PDF')}
        </button>
      )}
      {onPrint && (
        <button
          type="button"
          onClick={onPrint}
          disabled={disabled}
          className={BTN}
          data-testid="export-print"
        >
          <Printer size={14} /> {t('common.print', 'Print')}
        </button>
      )}
    </div>
  )
}
