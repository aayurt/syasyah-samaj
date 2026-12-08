import { useEffect, useMemo, useState } from 'react'
import Drawer from '../../../../components/Drawer'
import { useT } from '../../../../lib/i18n'
import AccountClassificationFields, {
  defaultNormalFor,
  type ClassificationValue,
} from './AccountClassificationFields'
import {
  hasErrors,
  lockedFieldsFor,
  validateAccountDraft,
  type CoaIssue,
} from '../lib/coaValidation'
import { descendantIds, refId, sortedGroups } from '../lib/directory'
import type { AccountIntegrity, CoaAccount, CoaGroup, CoaTaxonomy, CoaType } from '../lib/types'

export interface AccountFormProps {
  isOpen: boolean
  onClose: () => void
  /** null → create mode. */
  account?: CoaAccount | null
  accounts: CoaAccount[]
  groups: CoaGroup[]
  taxonomy?: CoaTaxonomy | null
  integrity?: AccountIntegrity | null
  canManageSystem?: boolean
  onSave: (payload: Record<string, unknown>) => Promise<void>
}

interface Draft extends ClassificationValue {
  code: string
  name: string
  description: string
  parent: string
  group: string
  closingRole: string
  postingAllowed: boolean
  allowManualPosting: boolean
  controlAccount: boolean
  reconciliationRequired: boolean
  currencyCode: string
  effectiveFrom: string
  status: string
  isSystem: boolean
}

const field =
  'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500'

function draftFrom(account?: CoaAccount | null): Draft {
  return {
    code: String(account?.code ?? ''),
    name: account?.name ?? '',
    description: account?.description ?? '',
    type: String(account?.type ?? ''),
    class: String(account?.class ?? ''),
    financialStatement: String(account?.financialStatement ?? ''),
    statementSection: String(account?.statementSection ?? ''),
    normalBalance: String(account?.normalBalance ?? ''),
    parent: refId(account?.parent) ?? '',
    group: refId(account?.group) ?? '',
    closingRole: String(account?.closingRole ?? 'none'),
    postingAllowed: account?.postingAllowed !== false,
    allowManualPosting: account?.allowManualPosting !== false,
    controlAccount: Boolean(account?.controlAccount),
    reconciliationRequired: Boolean(account?.reconciliationRequired),
    currencyCode: String(account?.currencyCode ?? 'NPR'),
    effectiveFrom: account?.effectiveFrom ? String(account.effectiveFrom).slice(0, 10) : '',
    status: String(account?.status ?? (account?.active === false ? 'inactive' : 'active')),
    isSystem: Boolean(account?.isSystem),
  }
}

const EDITABLE_WHEN_LOCKED = new Set(['name', 'description'])

/**
 * Create/edit form for one GL account. Protected fields are locked (never
 * hidden or silently dropped) and only changed fields are sent on edit.
 */
export default function AccountForm({
  isOpen,
  onClose,
  account = null,
  accounts,
  groups,
  taxonomy,
  integrity,
  canManageSystem = false,
  onSave,
}: AccountFormProps) {
  const t = useT()
  const [draft, setDraft] = useState<Draft>(() => draftFrom(account))
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [warningsOpen, setWarningsOpen] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setDraft(draftFrom(account))
    setTouched(false)
    setSaving(false)
    setServerError(null)
  }, [isOpen, account?.id])

  const locked = useMemo(() => {
    // Identity fields are only locked on existing records (has activity or
    // system-owned). A brand-new account starts fully editable.
    const set = lockedFieldsFor(account, {
      protectedFields: account ? (integrity?.protectedFields ?? taxonomy?.protectedFields) : [],
      hasActivity: account ? integrity?.hasActivity : false,
      isSystem: account ? (integrity?.isSystem ?? account?.isSystem ?? false) : false,
    })
    for (const field of EDITABLE_WHEN_LOCKED) set.delete(field)
    return set
  }, [account, integrity, taxonomy])

  const issues: CoaIssue[] = useMemo(() => {
    const existingCodes = accounts
      .filter((a) => String(a.id) !== String(account?.id ?? ''))
      .map((a) => String(a.code ?? ''))
    return validateAccountDraft(
      {
        code: draft.code,
        name: draft.name,
        type: draft.type as CoaType | '',
        parentId: draft.parent || null,
        normalBalance: draft.normalBalance as 'debit' | 'credit' | '',
        financialStatement: draft.financialStatement,
        statementSection: draft.statementSection,
        class: draft.class,
      },
      {
        existingCodes,
        parentType: draft.parent
          ? String(accounts.find((a) => String(a.id) === draft.parent)?.type ?? '')
          : null,
        taxonomy: taxonomy ?? {
          types: ['asset', 'liability', 'equity', 'income', 'expense'],
          classes: [],
          sectionMeta: {},
        },
      },
    )
  }, [draft, accounts, account?.id, taxonomy])

  const warnings = issues.filter((i) => i.severity === 'warning')
  const errors = issues.filter((i) => i.severity === 'error')
  const blocked = hasErrors(issues)

  const excluded = useMemo(
    () => (account ? descendantIds(accounts, account.id) : new Set<string>()),
    [accounts, account],
  )
  const parentOptions = accounts.filter(
    (candidate) =>
      String(candidate.id) !== String(account?.id ?? '') && !excluded.has(String(candidate.id)),
  )
  const groupOptions = sortedGroups(groups)

  const set = (patch: Partial<Draft>) => {
    setTouched(true)
    setDraft((current) => ({ ...current, ...patch }))
  }

  const toPayload = (source: Draft, includeSystem: boolean): Record<string, unknown> => {
    const base: Record<string, unknown> = {
      code: source.code.trim(),
      name: source.name.trim(),
      description: source.description.trim() || null,
      type: source.type,
      class: source.class || null,
      financialStatement: source.financialStatement || null,
      statementSection: source.statementSection || null,
      normalBalance: source.normalBalance || defaultNormalFor(source.type) || null,
      parent: source.parent || null,
      group: source.group || null,
      closingRole: source.closingRole || 'none',
      postingAllowed: source.postingAllowed,
      allowManualPosting: source.allowManualPosting,
      controlAccount: source.controlAccount,
      reconciliationRequired: source.reconciliationRequired,
      currencyCode: source.currencyCode || 'NPR',
      effectiveFrom: source.effectiveFrom || null,
      status: source.status,
    }
    if (includeSystem) base.isSystem = source.isSystem
    return base
  }

  const payload = (): Record<string, unknown> => {
    const base = toPayload(draft, canManageSystem)
    if (!account) return base
    // Edit: send only dirty fields so unchanged protected fields never trip
    // the server's identity lock.
    const original = toPayload(draftFrom(account), false)
    const changed: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(base)) {
      if (key === 'isSystem') continue
      if (original[key] !== value) changed[key] = value
    }
    return changed
  }

  const submit = async () => {
    setTouched(true)
    if (blocked) return
    setSaving(true)
    setServerError(null)
    try {
      await onSave(payload())
      onClose()
    } catch (err: unknown) {
      setServerError(
        err instanceof Error ? err.message : t('coa.saveAccountFailed', 'Could not save the account.'),
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={
        account
          ? t('coa.editAccountTitle', 'Edit {code} · {name}')
              .replace('{code}', account.code ?? '')
              .replace('{name}', account.name)
          : t('coa.newAccount', 'New account')
      }
      subtitle={account ? undefined : t('coa.companyFixedHint', 'The company is fixed by your active scope.')}
    >
      <div className="space-y-4">
        {serverError && (
          <p
            role="alert"
            className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700"
          >
            {serverError}
          </p>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">{t('coa.fieldCode', 'Code')}</span>
            <input
              aria-label={t('coa.fieldCode', 'Code')}
              value={draft.code}
              disabled={locked.has('code')}
              onChange={(e) => set({ code: e.target.value })}
              className={field}
            />
            {errors.find((i) => i.field === 'code') && (
              <span className="mt-1 block text-xs text-red-600">
                {errors.find((i) => i.field === 'code')!.message}
              </span>
            )}
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">{t('coa.fieldName', 'Name')}</span>
            <input
              aria-label={t('coa.fieldName', 'Name')}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              className={field}
            />
          </label>
        </section>

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">
            {t('coa.fieldDescription', 'Description')}
          </span>
          <textarea
            aria-label={t('coa.fieldDescription', 'Description')}
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            rows={2}
            className={field}
          />
        </label>

        <AccountClassificationFields
          value={draft}
          onChange={(patch) => set(patch as Partial<Draft>)}
          taxonomy={taxonomy}
          locked={locked}
          issues={issues}
        />

        <section className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">
              {t('coa.fieldParentAccount', 'Parent account')}
            </span>
            <select
              aria-label={t('coa.fieldParentAccount', 'Parent account')}
              value={draft.parent}
              disabled={locked.has('parent')}
              onChange={(e) => set({ parent: e.target.value })}
              className={field}
            >
              <option value="">{t('coa.noneTopLevel', '— none (top level) —')}</option>
              {parentOptions.map((option) => (
                <option key={option.id} value={String(option.id)}>
                  {option.code ? `${option.code} · ` : ''}
                  {option.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">{t('coa.fieldHeading', 'Heading')}</span>
            <select
              aria-label={t('coa.fieldHeading', 'Heading')}
              value={draft.group}
              disabled={locked.has('group')}
              onChange={(e) => set({ group: e.target.value })}
              className={field}
            >
              <option value="">{t('coa.ungrouped', '— ungrouped —')}</option>
              {groupOptions.map(({ group, depth, path }) => (
                <option key={group.id} value={String(group.id)}>
                  {'　'.repeat(depth)}
                  {path}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">
              {t('coa.fieldClosingRole', 'Closing role')}
            </span>
            <select
              aria-label={t('coa.fieldClosingRole', 'Closing role')}
              value={draft.closingRole}
              onChange={(e) => set({ closingRole: e.target.value })}
              className={field}
            >
              <option value="none">{t('coa.closingNone', 'None')}</option>
              <option value="retained_earnings">{t('coa.closingRetained', 'Retained earnings')}</option>
              <option value="accumulated_fund">{t('coa.closingAccumulated', 'Accumulated fund')}</option>
            </select>
            <span className="mt-1 block text-[11px] text-slate-500">
              {t('coa.closingRoleHint', 'Used by year-end closing.')}
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">{t('coa.fieldStatus', 'Status')}</span>
            <select
              aria-label={t('coa.fieldStatus', 'Status')}
              value={draft.status}
              onChange={(e) => set({ status: e.target.value })}
              className={field}
            >
              <option value="active">{t('coa.statusActive', 'Active')}</option>
              <option value="inactive">{t('coa.statusInactive', 'Inactive')}</option>
              <option value="blocked">{t('coa.statusBlocked', 'Blocked')}</option>
              <option value="archived">{t('coa.statusArchived', 'Archived')}</option>
            </select>
          </label>
        </section>

        <section className="grid gap-2 rounded border border-slate-200 p-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.postingAllowed}
              disabled={locked.has('postingAllowed')}
              onChange={(e) => set({ postingAllowed: e.target.checked })}
            />
            <span>
              {t('coa.postingAllowedLabel', 'Posting allowed')}{' '}
              <span className="text-[11px] text-slate-500">
                {t('coa.postingAllowedHint', '(used by mapping validation)')}
              </span>
            </span>
          </label>
          {[
            ['controlAccount', t('coa.controlAccount', 'Control (subledger) account')],
            ['reconciliationRequired', t('coa.reconciliationRequired', 'Reconciliation required')],
          ].map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(draft[key as 'controlAccount' | 'reconciliationRequired'])}
                onChange={(e) => set({ [key]: e.target.checked } as Partial<Draft>)}
              />
              <span>{label}</span>
            </label>
          ))}
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-slate-500">
              {t('coa.advanced', 'Advanced')}
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.allowManualPosting}
                  onChange={(e) => set({ allowManualPosting: e.target.checked })}
                />
                <span>{t('coa.allowManualPostings', 'Allow manual postings')}</span>
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-slate-500">{t('coa.fieldCurrency', 'Currency')}</span>
                <input
                  aria-label={t('coa.fieldCurrency', 'Currency')}
                  value={draft.currencyCode}
                  onChange={(e) => set({ currencyCode: e.target.value })}
                  className={field}
                />
              </label>
              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block text-slate-500">
                  {t('coa.fieldEffectiveFrom', 'Effective from')}
                </span>
                <input
                  aria-label={t('coa.fieldEffectiveFrom', 'Effective from')}
                  type="date"
                  value={draft.effectiveFrom}
                  onChange={(e) => set({ effectiveFrom: e.target.value })}
                  className={field}
                />
              </label>
            </div>
          </details>
        </section>

        {warnings.length > 0 && (
          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            <button
              type="button"
              onClick={() => setWarningsOpen((open) => !open)}
              className="font-medium"
            >
              {warnings.length === 1
                ? t('coa.warningsOne', '1 warning — review before saving')
                : t('coa.warningsMany', '{n} warnings — review before saving').replace(
                    '{n}',
                    String(warnings.length),
                  )}
            </button>
            {warningsOpen && (
              <ul className="mt-1 list-disc pl-4">
                {warnings.map((warning) => (
                  <li key={warning.code}>{warning.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {errors.length > 0 && touched && (
          <ul className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
            {errors.map((error) => (
              <li key={`${error.code}-${error.field}`}>{error.message}</li>
            ))}
          </ul>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={saving || (touched && blocked)}
            className="rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {saving ? t('common.saving', 'Saving…') : t('coa.saveAccount', 'Save account')}
          </button>
        </div>
      </div>
    </Drawer>
  )
}
