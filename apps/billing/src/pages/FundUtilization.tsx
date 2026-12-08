/* ================================================================
 * Fund utilisation — spend from a designated fund.
 *
 * The client validates against the derived balance and blocks
 * over-utilisation before the request; the server enforces the same rule and
 * posts the journal voucher itself. The frontend never writes GL entries.
 * ================================================================ */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Banknote, CheckCircle2 } from 'lucide-react'
import { api, fmt } from '../lib/api'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { useCachedList } from '../lib/useCachedList'
import { useTenantQuery } from '../lib/tenant'
import { adToBsString, todayAD } from '../lib/nepaliDate'
import type { Account } from '../lib/types'
import {
  availableForUtilisation,
  normaliseFundBalance,
  validateUtilisation,
  type FundBalance,
  type FundRecord,
} from '../lib/donations'
import AccountSelect from '../components/AccountSelect'
import NepaliDateInput from '../components/NepaliDateInput'
import SearchSelect from '../components/SearchSelect'
import StatusPill from '../components/StatusPill'
import { Sk } from '../components/Skeleton'

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm'

export default function FundUtilization() {
  const { id } = useParams()
  const navigate = useNavigate()
  const t = useT()
  const tenantQuery = useTenantQuery()
  const fundsState = useCachedList<FundRecord>('funds', { sort: 'code', limit: 500, ...tenantQuery })
  const accountsState = useCachedList<Account>('gl-accounts', { sort: 'code', limit: 2000, ...tenantQuery })

  const [fundId, setFundId] = useState(id ?? '')
  const [balance, setBalance] = useState<FundBalance | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayAD())
  const [expenseAccount, setExpenseAccount] = useState('')
  const [settlementAccount, setSettlementAccount] = useState('')
  const [narration, setNarration] = useState('')
  const [referenceNo, setReferenceNo] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState<{ documentId?: number | string; balance?: number } | null>(null)

  const fund = useMemo(
    () => fundsState.docs.find((f) => String(f.id) === String(fundId)) ?? null,
    [fundsState.docs, fundId],
  )

  const loadBalance = useCallback(async () => {
    if (!fundId) {
      setBalance(null)
      return
    }
    setBalanceLoading(true)
    try {
      const res = await api<unknown>(`/funds/${fundId}/balance`)
      setBalance(normaliseFundBalance(res))
    } catch (err) {
      setBalance(null)
      pushToast(
        'error',
        t('funds.balanceFailed', 'Could not load fund balance'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setBalanceLoading(false)
    }
  }, [fundId, t])

  useEffect(() => {
    void loadBalance()
  }, [loadBalance])

  /* Default the GL accounts from the fund mapping when the fund changes. */
  useEffect(() => {
    if (!fund) return
    const idOf = (v: unknown): string => {
      if (v == null) return ''
      if (typeof v === 'object' && 'id' in (v as Record<string, unknown>)) {
        return String((v as { id: number | string }).id)
      }
      return String(v)
    }
    setExpenseAccount((prev) => prev || idOf(fund.utilizationAccount))
    setSettlementAccount((prev) => prev || idOf(fund.bankAccount))
  }, [fund])

  const numericAmount = Number(amount)
  const safeBalance: FundBalance =
    balance ?? { contributed: 0, utilised: 0, released: 0, balance: 0 }
  const balanceValue = availableForUtilisation(safeBalance)
  const amountError = validateUtilisation(numericAmount, safeBalance)

  const expectedBalance = Number.isFinite(numericAmount) && numericAmount > 0
    ? Math.round((balanceValue - numericAmount) * 100) / 100
    : balanceValue

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!fundId) {
      setError(t('funds.selectFundRequired', 'Select a fund to utilise.'))
      return
    }
    const check = validateUtilisation(numericAmount, safeBalance)
    if (check === 'amount-positive') {
      setError(t('funds.amountPositive', 'Enter an amount greater than zero.'))
      return
    }
    if (check === 'exceeds-balance') {
      setError(
        t('funds.exceedsBalance', 'The amount exceeds the available fund balance of {balance}.').replace(
          '{balance}',
          fmt(balanceValue),
        ),
      )
      return
    }
    if (!date) {
      setError(t('funds.dateRequired', 'Select a utilisation date.'))
      return
    }
    if (!expenseAccount) {
      setError(t('funds.expenseRequired', 'Select the expense account to debit.'))
      return
    }
    if (!settlementAccount) {
      setError(t('funds.bankRequired', 'Select the cash/bank account to pay from.'))
      return
    }
    if (!narration.trim()) {
      setError(t('funds.narrationRequired', 'Enter the purpose of this utilisation.'))
      return
    }
    setSaving(true)
    try {
      const res = await api<{
        document?: { id: number | string }
        fundBalance?: FundBalance
        message?: string
      }>(`/funds/${fundId}/utilize`, {
        method: 'POST',
        body: {
          amount: numericAmount,
          date,
          dateBs: adToBsString(date),
          expenseAccount: Number(expenseAccount) || expenseAccount,
          settlementAccount: Number(settlementAccount) || settlementAccount,
          narration: narration.trim(),
          referenceNo: referenceNo.trim() || undefined,
          idempotencyKey:
            typeof crypto !== 'undefined' && 'randomUUID' in crypto
              ? crypto.randomUUID()
              : `util-${Date.now()}`,
        },
      })
      setSuccess({ documentId: res?.document?.id, balance: res?.fundBalance?.balance })
      pushToast('success', res?.message || t('funds.utilised', 'Fund utilisation recorded'))
      setAmount('')
      setNarration('')
      setReferenceNo('')
      void loadBalance()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('funds.utiliseFailed', 'Could not record the utilisation.'))
    } finally {
      setSaving(false)
    }
  }

  const fundOptions = useMemo(
    () =>
      fundsState.docs
        .filter((f) => f.status !== 'closed')
        .map((f) => ({
          value: String(f.id),
          label: f.name,
          sublabel: f.code,
          badge: f.restriction,
        })),
    [fundsState.docs],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => navigate(id ? `/funds/${id}/ledger` : '/funds')}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft size={15} /> {t('funds.ledger', 'Fund ledger')}
        </button>
        <h1 className="text-lg font-semibold text-slate-800">{t('funds.utiliseTitle', 'Record fund utilisation')}</h1>
        <div className="w-24" />
      </div>

      {success ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <p className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 size={15} /> {t('funds.utilisedOk', 'Utilisation posted')}
          </p>
          <p className="mt-1 text-emerald-700">
            {t('funds.utilisedOkHint', 'A journal voucher was created and the fund balance updated.')}
            {success.balance != null ? ` ${t('funds.newBalance', 'New balance')}: ${fmt(success.balance)}` : ''}
          </p>
          <div className="mt-2 flex gap-3 text-xs">
            {success.documentId ? (
              <Link to={`/vouchers/edit/${success.documentId}`} className="text-sky-700 underline">
                {t('funds.openVoucher', 'Open journal voucher')}
              </Link>
            ) : null}
            <Link to={`/funds/${fundId}/ledger`} className="text-sky-700 underline">
              {t('funds.viewLedger', 'View fund ledger')}
            </Link>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <form onSubmit={handleSubmit} className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">{t('funds.utilisationDetails', 'Utilisation')}</h2>
            {error ? (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('funds.fund', 'Fund')} *
                </label>
                <SearchSelect
                  options={fundOptions}
                  value={fundId}
                  onChange={(v) => {
                    setFundId(v)
                    setSuccess(null)
                    setExpenseAccount('')
                    setSettlementAccount('')
                  }}
                  placeholder={t('funds.selectFund', 'Select a fund…')}
                  emptyLabel={t('funds.noFund', 'No fund found')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.amount', 'Amount (NPR)')} *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`${inputClass} ${
                    amountError ? 'border-rose-400' : ''
                  }`}
                  placeholder="0.00"
                />
                {amountError === 'exceeds-balance' ? (
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-600">
                    <AlertTriangle size={11} />
                    {t('funds.exceedsBalanceShort', 'Exceeds available balance')}
                  </p>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.date', 'Date')} *</label>
                <NepaliDateInput value={date} onChange={setDate} required />
                {date ? <p className="mt-1 text-[11px] text-slate-400">BS {adToBsString(date)}</p> : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('funds.expenseAccount', 'Expense account')} *
                </label>
                <AccountSelect
                  accounts={accountsState.docs}
                  value={expenseAccount}
                  onChange={setExpenseAccount}
                  types={['expense']}
                  placeholder={t('funds.selectAccount', 'Select account…')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('funds.bankAccount', 'Paid from (cash/bank)')} *
                </label>
                <AccountSelect
                  accounts={accountsState.docs.filter((a) => a.class === 'cash' || a.class === 'bank')}
                  value={settlementAccount}
                  onChange={setSettlementAccount}
                  placeholder={t('funds.selectAccount', 'Select account…')}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('common.narration', 'Narration / purpose')} *
                </label>
                <input
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  className={inputClass}
                  placeholder={t('funds.narrationPlaceholder', 'What was the fund spent on?')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('funds.referenceNo', 'Reference')}</label>
                <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} className={inputClass} />
              </div>
            </div>
          </section>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => navigate('/funds')}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !fundId}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              <Banknote size={14} />
              {saving ? t('common.saving', 'Saving…') : t('funds.postUtilisation', 'Record utilisation')}
            </button>
          </div>
        </form>

        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('funds.availableBalance', 'Available balance')}</h2>
            {balanceLoading ? (
              <Sk className="mt-2 h-8 w-32" />
            ) : (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{fmt(balanceValue)}</p>
                {fund ? (
                  <p className="mt-1 text-[11px] text-slate-400">
                    {fund.name} · <StatusPill status={fund.restriction === 'unrestricted' ? 'active' : 'pending'} label={String(fund.restriction ?? '')} />
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-slate-400">{t('funds.selectFundHint', 'Select a fund to see its balance')}</p>
                )}
                <dl className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">{t('funds.contributed', 'Contributed')}</dt>
                    <dd className="tabular-nums text-slate-700">{fmt(balance?.contributed ?? 0)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">{t('funds.utilised', 'Utilised')}</dt>
                    <dd className="tabular-nums text-slate-700">{fmt(balance?.utilised ?? 0)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">{t('funds.released', 'Released')}</dt>
                    <dd className="tabular-nums text-slate-700">{fmt(balance?.released ?? 0)}</dd>
                  </div>
                </dl>
              </>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-700">{t('funds.preview', 'After this utilisation')}</h2>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${expectedBalance < 0 ? 'text-rose-600' : 'text-slate-800'}`}>
              {fmt(expectedBalance)}
            </p>
            <div className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Dr · {t('funds.expenseAccount', 'Expense account')}</span>
                <span className="tabular-nums text-slate-700">{fmt(Number.isFinite(numericAmount) ? numericAmount : 0)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Cr · {t('funds.bankAccount', 'Cash / bank')}</span>
                <span className="tabular-nums text-slate-700">{fmt(Number.isFinite(numericAmount) ? numericAmount : 0)}</span>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-slate-400">
              {t(
                'funds.previewHint',
                'The server posts the journal voucher and records the fund event in one transaction.',
              )}
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
