/**
 * Payroll Reports — payslips list/preview, statutory registers (SSF/PF/CIT), variance reports.
 *
 * Route: /payroll/reports
 */
import { useCallback, useEffect, useState } from 'react'
import { FileText, Printer, Clock, Banknote } from 'lucide-react'
import { api, fmt, list } from '../lib/api'
import { useTenantQuery } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import { useT } from '../lib/i18n'
import { useSortSearch } from '../lib/useSortSearch'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'

/** Salary-slip row as returned by /payroll-slips. */
type Slip = {
  slipNumber?: string
  employeeName?: string
  employeeCode?: string
  empCode?: string
  department?: string
  period?: string
  grossPay?: number
  totalDeductionsAmount?: number
  netPay?: number
  status?: string
}

export default function PayrollReports() {
  const t = useT()
  const tenantQuery = useTenantQuery()
  const [slips, setSlips] = useState<Slip[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await list<any>('/payroll-slips', {
        ...tenantQuery,
        sort: '-period',
      })
      setSlips(res.docs || [])
    } catch {
      /* api() toasted */
    } finally {
      setLoading(false)
    }
  }, [JSON.stringify(tenantQuery)])

  useEffect(() => { load() }, [load])

  // Search over employee name/code/department; newest period first by default.
  const { query, setQuery, sort, toggleSort, visible } = useSortSearch<Slip>(slips, {
    searchable: (s) =>
      `${s.employeeName ?? ''} ${s.employeeCode ?? s.empCode ?? ''} ${s.department ?? ''}`,
    valueOf: (s, key) => {
      switch (key) {
        case 'slipNumber': return s.slipNumber ?? ''
        case 'employee': return s.employeeName ?? ''
        case 'period': return s.period ?? ''
        case 'gross': return s.grossPay ?? 0
        case 'deductions': return s.totalDeductionsAmount ?? 0
        case 'net': return s.netPay ?? 0
        case 'status': return s.status ?? ''
        default: return ''
      }
    },
    defaultSort: { key: 'period', dir: 'desc' },
  })

  return (
    <div className="p-4 sm:p-6 w-full">
      <div className="mb-4 sm:mb-6 flex items-center justify-between">
        <h1 className="text-lg sm:text-xl font-semibold text-slate-900">
          <FileText size={20} className="mr-2 text-crimson-600" />
          {t('payroll.reportsTitle', 'Payroll Reports')}
        </h1>
        <div className="flex gap-1 sm:gap-2">
          <button className="flex items-center gap-1 sm:gap-1.5 rounded border border-slate-300 px-2 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm text-slate-600 hover:bg-slate-50 whitespace-nowrap">
            <Printer size={13} className="h-3 sm:h-4 w-3 sm:w-4" /> {t('common.print', 'Print')}
          </button>
        </div>
      </div>

      {/* Statutory register summary cards */}
      <div className="mb-4 sm:mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <div className="p-2 sm:p-3 rounded-lg border border-slate-200 bg-white">
          <div className="text-xs font-medium text-slate-500 uppercase">
            {t('payroll.ssfRegister', 'SSF Register')}
          </div>
          <div className="mt-1 text-lg font-mono text-slate-900">{fmt(0)}</div>
          <div className="mt-1 text-xs text-slate-500">
            {t('payroll.employeePlusEmployer', 'Employee + employer contributions')}
          </div>
        </div>
        <div className="p-2 sm:p-3 rounded-lg border border-slate-200 bg-white">
          <div className="text-xs font-medium text-slate-500 uppercase">
            {t('payroll.pfRegister', 'PF Register')}
          </div>
          <div className="mt-1 text-lg font-mono text-slate-900">{fmt(0)}</div>
          <div className="mt-1 text-xs text-slate-500">
            {t('payroll.pfContributions', 'Provident Fund contributions')}
          </div>
        </div>
        <div className="p-2 sm:p-3 rounded-lg border border-slate-200 bg-white">
          <div className="text-xs font-medium text-slate-500 uppercase">
            {t('payroll.citWithheld', 'CIT Withheld')}
          </div>
          <div className="mt-1 text-lg font-mono text-slate-900">{fmt(0)}</div>
          <div className="mt-1 text-xs text-slate-500">
            {t('payroll.incomeTaxThisPeriod', 'Income tax this period')}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-2 sm:px-4 py-2 sm:py-3 border-b border-slate-200 bg-slate-50 flex justify-between items-center">
          <h2 className="text-xs sm:text-sm font-medium text-slate-800">
            {t('payroll.payslips', 'Payslips')}
          </h2>
          <div className="flex items-center gap-1 sm:gap-2">
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('payroll.searchSlips', 'Search employee, code or department…')}
            />
            <span className="text-xs text-slate-500">
              {loading
                ? t('common.loading', 'Loading…')
                : query.trim()
                  ? t('payroll.slipsShown', '{shown} of {total} slip(s)')
                      .replace('{shown}', String(visible.length))
                      .replace('{total}', String(slips.length))
                  : t('payroll.slipsTotal', '{total} slip(s)').replace(
                      '{total}',
                      String(slips.length),
                    )}
            </span>
          </div>
        </div>
        {loading ? (
          <div className="p-4 sm:p-8 text-center text-sm text-slate-500">
            {t('common.loading', 'Loading…')}
          </div>
        ) : slips.length === 0 ? (
          <div className="p-4 sm:p-8 text-center text-sm text-slate-500">
            {t('payroll.noPayslips', 'No payslips yet — generate and post a payroll batch first.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <SortableTh label={t('payroll.colSlipNo', 'Slip #')} sortKey="slipNumber" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('payroll.colEmployee', 'Employee')} sortKey="employee" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('payroll.period', 'Period')} sortKey="period" sort={sort} onSort={toggleSort} />
                  <SortableTh label={t('payroll.colGross', 'Gross')} sortKey="gross" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('payroll.colDeductions', 'Deductions')} sortKey="deductions" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('payroll.colNet', 'Net')} sortKey="net" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label={t('common.status', 'Status')} sortKey="status" sort={sort} onSort={toggleSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-2 sm:px-4 py-6 text-center text-sm text-slate-500">
                      {t('payroll.noSlipsMatch', 'No payslips match your search.')}
                    </td>
                  </tr>
                ) : (
                  visible.map((s, i) => (
                    <tr key={s.slipNumber || i} className="border-b border-slate-100 last:border-0">
                      <td className="px-2 sm:px-4 py-2 sm:py-3 font-mono text-xs">{s.slipNumber || `SS-${i + 1}`}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3">{s.employeeName || '—'}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3">{s.period || '—'}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3 text-right">{fmt(s.grossPay)}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3 text-right text-slate-600">−{fmt(s.totalDeductionsAmount)}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3 text-right font-medium">{fmt(s.netPay)}</td>
                      <td className="px-2 sm:px-4 py-2 sm:py-3">
                        <span
                          className={`rounded px-1 sm:px-2 py-0.5 text-xs font-medium ${
                            s.status === 'Posted'
                              ? 'bg-emerald-100 text-emerald-700'
                              : s.status === 'Cancelled'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {s.status || t('status.draft', 'Draft')}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-4 sm:mt-6 rounded-lg border border-slate-200 bg-white p-3 sm:p-6">
        <h2 className="text-xs sm:text-sm font-medium text-slate-800 mb-2 sm:mb-4">
          {t('nav.statutoryRegisters', 'Statutory Registers')}
        </h2>
        <p className="text-sm text-slate-500 mb-3 sm:mb-4">
          {t('payroll.registersHint', 'Export SSF, PF, and CIT registers for statutory filing. Registers are generated from posted payroll runs and grouped by employee.')}
        </p>
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
          <button
            onClick={() =>
              pushToast('info', t('payroll.ssfExportSoon', 'SSF register export — coming in next release'))
            }
            className="w-full sm:w-auto flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 rounded border border-slate-300 px-2 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-600 hover:bg-slate-50 whitespace-nowrap"
          >
            <Clock size={13} className="h-3 sm:h-4 w-3 sm:w-4" />{' '}
            {t('payroll.exportSsfCsv', 'Export SSF (CSV)')}
          </button>
          <button
            onClick={() =>
              pushToast('info', t('payroll.pfExportSoon', 'PF register export — coming in next release'))
            }
            className="w-full sm:w-auto flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 rounded border border-slate-300 px-2 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-600 hover:bg-slate-50 whitespace-nowrap"
          >
            <Clock size={13} className="h-3 sm:h-4 w-3 sm:w-4" />{' '}
            {t('payroll.exportPfCsv', 'Export PF (CSV)')}
          </button>
          <button
            onClick={() =>
              pushToast('info', t('payroll.citExportSoon', 'CIT statement export — coming in next release'))
            }
            className="w-full sm:w-auto flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 rounded border border-slate-300 px-2 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-600 hover:bg-slate-50 whitespace-nowrap"
          >
            <Banknote size={13} className="h-3 sm:h-4 w-3 sm:w-4" />{' '}
            {t('payroll.exportCitCsv', 'Export CIT (CSV)')}
          </button>
        </div>
      </div>
    </div>
  )
}
