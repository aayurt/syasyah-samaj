import { useEffect, useState } from 'react'
import Drawer from '../../../../components/Drawer'
import { api } from '../../../../lib/api'
import type { AccountIntegrity, CoaAccount, CoaTaxonomy } from '../lib/types'
import AccountStatusBadge from './AccountStatusBadge'
import { useT } from '../../../../lib/i18n'

type Tab = 'overview' | 'balance' | 'activity' | 'mapping' | 'dependencies'

interface LedgerRow {
  date?: string
  entryNumber?: string | number
  description?: string
  debit?: number
  credit?: number
}

interface Props {
  isOpen: boolean
  onClose: () => void
  account: CoaAccount | null
  taxonomy?: CoaTaxonomy | null
  tenantId?: string | number | null
}

const TABS: { key: Tab; label: string; i18nKey: string }[] = [
  { key: 'overview', label: 'Overview', i18nKey: 'coa.tabOverview' },
  { key: 'balance', label: 'Balance', i18nKey: 'coa.tabBalance' },
  { key: 'activity', label: 'Activity', i18nKey: 'coa.tabActivity' },
  { key: 'mapping', label: 'Mapping', i18nKey: 'coa.tabMapping' },
  { key: 'dependencies', label: 'Dependencies', i18nKey: 'coa.tabDependencies' },
]

const money = (value?: number | null) =>
  typeof value === 'number'
    ? value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—'

/**
 * Read-only account drill-down. Every data source is a server endpoint so the
 * drawer never invents balances or dependencies client-side.
 */
export default function AccountDetailsDrawer({
  isOpen,
  onClose,
  account,
  taxonomy,
  tenantId,
}: Props) {
  const t = useT()
  const [tab, setTab] = useState<Tab>('overview')
  const [balance, setBalance] = useState<number | null>(null)
  const [ledger, setLedger] = useState<LedgerRow[]>([])
  const [integrity, setIntegrity] = useState<AccountIntegrity | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen || !account) return
    setTab('overview')
    setBalance(null)
    setLedger([])
    setIntegrity(null)
    setError(null)
  }, [isOpen, account?.id])

  useEffect(() => {
    if (!isOpen || !account) return
    let cancelled = false
    const needsIntegrity = tab === 'mapping' || tab === 'dependencies'
    const load = async () => {
      try {
        if (tab === 'balance') {
          const res = await api<{ docs: { account: { id: number }; balance: number }[] }>(
            '/gl-accounts/balances',
            { query: { ...(tenantId != null ? { tenant: tenantId } : {}), limit: 500 } },
          )
          const row = res.docs?.find((r) => String(r.account?.id) === String(account.id))
          if (!cancelled) setBalance(row?.balance ?? 0)
        } else if (tab === 'activity') {
          const res = await api<{ docs: LedgerRow[] }>('/journal-entries/ledger', {
            query: {
              account: account.id,
              ...(tenantId != null ? { tenant: tenantId } : {}),
            } as never,
          })
          if (!cancelled) setLedger(res.docs ?? [])
        } else if (needsIntegrity && !integrity) {
          const res = await api<AccountIntegrity>(`/gl-accounts/${account.id}/integrity`, {
            immediate: true,
          })
          if (!cancelled) setIntegrity(res)
        }
      } catch (err: unknown) {
        if (!cancelled)
          setError(
            err instanceof Error
              ? err.message
              : t('coa.loadDetailsFailed', 'Could not load account details.'),
          )
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [isOpen, account, tab, tenantId, integrity])

  if (!account) {
    return (
      <Drawer
        isOpen={isOpen}
        onClose={onClose}
        title={t('coa.detailsTitle', 'Account details')}
      >
        <p className="text-sm text-slate-500">
          {t('coa.selectAccountHint', 'Select an account to see its details.')}
        </p>
      </Drawer>
    )
  }

  const section = account.statementSection
    ? (taxonomy?.sectionMeta[account.statementSection]?.label ?? account.statementSection)
    : '—'

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={`${account.code ?? '—'} · ${account.name}`}
      subtitle={section}
    >
      <div
        className="mb-3 flex flex-wrap gap-1"
        role="tablist"
        aria-label={t('coa.detailSections', 'Account detail sections')}
      >
        {TABS.map(({ key, label, i18nKey }) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              tab === key
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t(i18nKey, label)}
          </button>
        ))}
      </div>

      {error && <p className="mb-2 rounded bg-red-50 p-2 text-xs text-red-700">{error}</p>}

      {tab === 'overview' && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {[
            [t('coa.fieldType', 'Type'), account.type],
            [t('coa.fieldClass', 'Class'), account.class || '—'],
            [t('coa.fieldSection', 'Section'), section],
            [t('coa.fieldNormalBalance', 'Normal balance'), account.normalBalance || '—'],
            [t('coa.fieldClosingRole', 'Closing role'), account.closingRole || 'none'],
            [t('coa.fieldCurrency', 'Currency'), account.currencyCode || '—'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs uppercase tracking-wide text-slate-400">{label}</dt>
              <dd className="text-slate-700">{value}</dd>
            </div>
          ))}
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-400">
              {t('coa.fieldStatus', 'Status')}
            </dt>
            <dd>
              <AccountStatusBadge status={account.status} active={account.active} />
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-400">
              {t('coa.fieldPosting', 'Posting')}
            </dt>
            <dd className="text-slate-700">
              {account.postingAllowed === false
                ? t('coa.postingBlockedByMappings', 'Blocked by mappings')
                : t('coa.postingAllowed', 'Allowed')}
            </dd>
          </div>
        </dl>
      )}

      {tab === 'balance' && (
        <p className="text-2xl font-semibold text-slate-800">
          {balance == null ? t('common.loading', 'Loading…') : money(balance)}
        </p>
      )}

      {tab === 'activity' && (
        <div className="space-y-1 text-sm">
          {ledger.length === 0 ? (
            <p className="text-slate-500">
              {t('coa.noLedgerActivity', 'No ledger activity for this account.')}
            </p>
          ) : (
            ledger.slice(0, 50).map((row, index) => (
              <div key={index} className="flex justify-between border-b border-slate-100 py-1">
                <span className="text-slate-600">{row.description ?? row.entryNumber ?? '—'}</span>
                <span className="font-mono text-xs text-slate-500">
                  {money(row.debit)} / {money(row.credit)}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {(tab === 'mapping' || tab === 'dependencies') && (
        <div className="space-y-3 text-sm">
          {!integrity ? (
            <p className="text-slate-500">{t('common.loading', 'Loading…')}</p>
          ) : tab === 'mapping' ? (
            integrity.mappings.length === 0 ? (
              <p className="text-slate-500">
                {t('coa.notMappedToTemplate', 'This account is not mapped to a parent template.')}
              </p>
            ) : (
              integrity.mappings.map((mapping) => (
                <div key={mapping.id} className="rounded border border-slate-200 p-2">
                  <p className="font-medium text-slate-700">
                    {mapping.templateCode ?? mapping.id} ·{' '}
                    {mapping.templateName ?? t('coa.templateFallback', 'Template')}
                  </p>
                  <p className="text-xs text-slate-500">
                    {mapping.status ?? t('coa.unknown', 'unknown')} ·{' '}
                    {mapping.scope ?? t('coa.scopeUnknown', 'scope?')}
                  </p>
                </div>
              ))
            )
          ) : (
            <>
              <p className="text-slate-600">
                {integrity.hasActivity
                  ? t('coa.usedInPostings', 'Used in postings.')
                  : t('coa.noPostingActivity', 'No posting activity.')}{' '}
                {integrity.isSystem ? t('coa.systemAccount', 'System account.') : ''}
              </p>
              {integrity.references.map((ref) => (
                <p key={ref.collection} className="text-xs text-slate-500">
                  {ref.label}: {ref.count}
                </p>
              ))}
              {integrity.deleteReasons.length > 0 && (
                <ul className="list-disc pl-4 text-xs text-amber-700">
                  {integrity.deleteReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </Drawer>
  )
}
