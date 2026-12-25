import { useEffect, useMemo, useState } from 'react'
import {
  BadgeCheck,
  ChevronDown,
  Info,
  RotateCcw,
  Save,
  Scale,
  ShieldAlert,
} from 'lucide-react'
import type { Account } from '../../lib/types'
import { useT } from '../../lib/i18n'
import { useTenant } from '../../lib/tenant'
import { useOptionalCompanyConfiguration } from '../../lib/companyConfiguration'
import { pushToast } from '../../lib/toast'
import AccountSelect from '../AccountSelect'
import { LiquidButton } from '../ui/LiquidButton'
import {
  ACCOUNTING_FRAMEWORKS,
  DEPRECIATION_METHODS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_CONVENTIONS,
  NEPAL_TAX_CLASSES,
  TAX_RATE_DISCLAIMER,
  ASSET_TYPE_LABELS,
  POLICY_ACCOUNT_FIELDS,
  deriveGoodwillPolicy,
  frameworkDefinition,
  policyFromConfiguration,
  validateAccountingPolicy,
  normaliseAccountingPolicy,
  DEFAULT_ACCOUNTING_POLICY,
  type AccountingFrameworkKey,
  type AccountingPolicy,
  type DepreciationMethod,
  type GoodwillTreatment,
} from '../../lib/fixedAssetsApi'

const inputCls =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-300 disabled:bg-slate-50 disabled:text-slate-400'
const labelCls = 'block text-xs font-medium text-slate-600 mb-1'
const sectionTitleCls = 'text-sm font-semibold text-slate-800'

/** Human label for a framework, translated when a key exists. */
function frameworkLabel(t: ReturnType<typeof useT>, key: AccountingFrameworkKey): string {
  const def = frameworkDefinition(key)
  const map: Record<AccountingFrameworkKey, string> = {
    'full-nfrs-2024': t('fa.frameworkFullNfrs', def.label),
    'nfrs-smes': t('fa.frameworkSmes', def.label),
    'nas-npo': t('fa.frameworkNasNpo', def.label),
    'other-gaap': t('fa.frameworkOther', def.label),
  }
  return map[key] ?? def.label
}

function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string
  hint?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint && <p className="mt-1 text-[11px] leading-snug text-slate-400">{hint}</p>}
    </div>
  )
}

export interface AccountingPolicyPanelProps {
  accounts: Account[]
}

/**
 * Company-scoped fixed-asset / intangible / goodwill accounting policy.
 *
 * Every framework rule (default goodwill treatment, override permissions, caps)
 * comes from `@shared/accountingFrameworks` — the same registry the server
 * validates against — so the form can never drift from the engine.
 */
export default function AccountingPolicyPanel({ accounts }: AccountingPolicyPanelProps) {
  const t = useT()
  const { tenantId } = useTenant()
  const companyConfiguration = useOptionalCompanyConfiguration()
  const savedPolicy = useMemo(
    () => policyFromConfiguration(companyConfiguration.configuration),
    [companyConfiguration.configuration],
  )

  const [policy, setPolicy] = useState<AccountingPolicy>(savedPolicy)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [showAccounts, setShowAccounts] = useState(false)

  // Follow external updates (save elsewhere, company switch) unless the user is
  // mid-edit — a live configuration refresh must not discard typing.
  useEffect(() => {
    setPolicy((prev) => {
      const dirty = JSON.stringify(prev) !== JSON.stringify(savedPolicy)
      return dirty ? prev : savedPolicy
    })
  }, [savedPolicy])

  const dirty = JSON.stringify(policy) !== JSON.stringify(savedPolicy)
  const def = frameworkDefinition(policy.framework)
  const goodwill = deriveGoodwillPolicy(policy)
  const disabled = companyConfiguration.canConfigure === false

  const update = (patch: Partial<AccountingPolicy>) => {
    setPolicy((prev) => normaliseAccountingPolicy({ ...prev, ...patch }, prev))
    setErrors([])
    setError(null)
  }

  const updateTaxClassRate = (code: string, rate: number) => {
    setPolicy((prev) => ({
      ...prev,
      taxDepreciation: {
        ...prev.taxDepreciation,
        classes: prev.taxDepreciation.classes.map((c) =>
          c.code === code ? { ...c, ratePercent: rate } : c,
        ),
      },
    }))
    setErrors([])
  }

  const changeFramework = (key: AccountingFrameworkKey) => {
    const nextDef = frameworkDefinition(key)
    setPolicy((prev) => {
      const next: AccountingPolicy = {
        ...prev,
        framework: key,
        frameworkVersion: key === 'full-nfrs-2024' ? '2024' : prev.frameworkVersion || '2024',
        goodwillTreatmentOverride: false,
        goodwillOverrideReason: null,
        goodwillTreatment: nextDef.goodwillTreatment,
        goodwillUsefulLifeYears:
          nextDef.goodwillTreatment === 'amortise'
            ? nextDef.goodwillDefaultLifeYears || nextDef.goodwillMaxLifeYears || 10
            : 0,
      }
      return normaliseAccountingPolicy(next)
    })
    setErrors([])
    setError(null)
  }

  const changeGoodwillOverride = (checked: boolean) => {
    setPolicy((prev) => {
      const donor = frameworkDefinition(prev.framework)
      const next: AccountingPolicy = {
        ...prev,
        goodwillTreatmentOverride: checked,
        goodwillOverrideReason: checked ? prev.goodwillOverrideReason : null,
        goodwillTreatment: checked
          ? prev.goodwillTreatment
          : donor.goodwillTreatment,
        goodwillUsefulLifeYears: checked
          ? prev.goodwillUsefulLifeYears ||
            donor.goodwillDefaultLifeYears ||
            donor.goodwillMaxLifeYears ||
            10
          : donor.goodwillTreatment === 'amortise'
            ? donor.goodwillDefaultLifeYears || donor.goodwillMaxLifeYears || 10
            : 0,
      }
      return normaliseAccountingPolicy(next)
    })
    setErrors([])
  }

  const resetTaxRates = () => {
    setPolicy((prev) => ({
      ...prev,
      taxDepreciation: {
        ...prev.taxDepreciation,
        classes: NEPAL_TAX_CLASSES.map((c) => ({ ...c })),
      },
    }))
    setErrors([])
  }

  const resetWholePolicy = () => {
    setPolicy(DEFAULT_ACCOUNTING_POLICY)
    setErrors([])
    setError(null)
  }

  const save = async () => {
    const validation = validateAccountingPolicy(policy)
    setErrors(validation)
    if (validation.length) {
      setError(t('fa.fixErrorsBeforeSaving', 'Fix the highlighted policy issues before saving.'))
      return
    }
    if (!tenantId) {
      setError(t('fa.selectCompanyFirst', 'Select a company first.'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      await companyConfiguration.saveConfiguration({ accountingPolicy: policy })
      pushToast(
        'success',
        t('fa.policySaved', 'Accounting policy saved'),
        t('fa.policySavedDetail', 'New depreciation runs will follow this policy.'),
      )
      window.dispatchEvent(new Event('billing-settings-changed'))
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      pushToast('error', t('common.error', 'Error'), message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* ── Framework ── */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-4 flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Scale size={16} />
          </span>
          <div>
            <h3 className={sectionTitleCls}>{t('fa.frameworkTitle', 'Reporting framework')}</h3>
            <p className="text-xs text-slate-500">
              {t(
                'fa.frameworkSubtitle',
                'The framework decides how goodwill must be treated; depreciation defaults are your accounting policy choice.',
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('fa.framework', 'Framework')}>
            <select
              className={inputCls}
              data-testid="accounting-framework"
              value={policy.framework}
              disabled={disabled}
              onChange={(e) => changeFramework(e.target.value as AccountingFrameworkKey)}
            >
              {ACCOUNTING_FRAMEWORKS.map((fw) => (
                <option key={fw.key} value={fw.key}>
                  {frameworkLabel(t, fw.key)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('fa.frameworkVersion', 'Framework version / edition')}
            hint={t(
              'fa.frameworkVersionHint',
              'Stored so posted schedules can state the basis they were prepared under.',
            )}
          >
            <input
              className={inputCls}
              value={policy.frameworkVersion}
              disabled={disabled}
              onChange={(e) => update({ frameworkVersion: e.target.value })}
            />
          </Field>
          {policy.framework === 'other-gaap' && (
            <Field
              label={t('fa.frameworkName', 'Other GAAP name')}
              hint={t('fa.frameworkNameHint', 'Required so reports can state the basis used.')}
              className="sm:col-span-2"
            >
              <input
                className={inputCls}
                value={policy.frameworkName ?? ''}
                disabled={disabled}
                onChange={(e) => update({ frameworkName: e.target.value })}
                placeholder="e.g. IFRS as issued by IASB"
              />
            </Field>
          )}
        </div>

        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
          <p className="font-medium text-slate-700">{def.label}</p>
          <p>{def.description}</p>
          <p className="mt-1 text-slate-500">{def.notes}</p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t('fa.defaultMethod', 'Default depreciation method')}>
            <select
              className={inputCls}
              value={policy.defaultMethod}
              disabled={disabled}
              onChange={(e) => update({ defaultMethod: e.target.value as DepreciationMethod })}
            >
              {DEPRECIATION_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(`fa.method_${m.value}`, m.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fa.defaultFrequency', 'Default frequency')}>
            <select
              className={inputCls}
              value={policy.defaultFrequency}
              disabled={disabled}
              onChange={(e) => update({ defaultFrequency: e.target.value as never })}
            >
              {DEPRECIATION_FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {t(`fa.frequency_${f.value}`, f.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('fa.defaultConvention', 'Depreciation start convention')}
            hint={
              DEPRECIATION_CONVENTIONS.find((c) => c.value === policy.defaultConvention)?.description
            }
          >
            <select
              className={inputCls}
              value={policy.defaultConvention}
              disabled={disabled}
              onChange={(e) => update({ defaultConvention: e.target.value as never })}
            >
              {DEPRECIATION_CONVENTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {t(`fa.convention_${c.value}`, c.label)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fa.defaultLife', 'Default useful life (years)')}>
            <input
              type="number"
              min={0}
              max={100}
              className={inputCls}
              value={policy.defaultUsefulLifeYears}
              disabled={disabled}
              onChange={(e) => update({ defaultUsefulLifeYears: Number(e.target.value) })}
            />
          </Field>
          <Field label={t('fa.defaultResidual', 'Default residual value (%)')}>
            <input
              type="number"
              min={0}
              max={100}
              className={inputCls}
              value={policy.defaultResidualPercent}
              disabled={disabled}
              onChange={(e) => update({ defaultResidualPercent: Number(e.target.value) })}
            />
          </Field>
        </div>
      </section>

      {/* ── Goodwill ── */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-3 flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
            <BadgeCheck size={16} />
          </span>
          <div>
            <h3 className={sectionTitleCls}>{t('fa.goodwillTitle', 'Goodwill treatment')}</h3>
            <p className="text-xs text-slate-500">
              {t(
                'fa.goodwillSubtitle',
                'Derived from the reporting framework. Overrides are only offered where the framework allows them.',
              )}
            </p>
          </div>
        </div>

        <div
          className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
          data-testid="goodwill-derived"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-700">
              {goodwill.treatment === 'amortise'
                ? t('fa.goodwillAmortise', 'Amortise over useful life')
                : t('fa.goodwillImpairmentOnly', 'No amortisation — impairment only')}
            </span>
            {goodwill.treatment === 'amortise' && (
              <span>
                {t('fa.goodwillLifeYears', 'Useful life: {years} years').replace(
                  '{years}',
                  String(goodwill.lifeYears),
                )}
              </span>
            )}
            {goodwill.requiresImpairmentTest && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                {t('fa.impairmentTestRequired', 'Annual impairment test required')}
              </span>
            )}
          </div>
          <p className="mt-1">
            {t('fa.derivedFrom', 'Derived from {framework}.').replace(
              '{framework}',
              goodwill.frameworkLabel,
            )}
          </p>
        </div>

        <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={policy.goodwillTreatmentOverride}
            disabled={disabled || !goodwill.allowOverride}
            onChange={(e) => changeGoodwillOverride(e.target.checked)}
          />
          <span>
            {t('fa.goodwillOverride', 'Override the framework treatment')}
            {!goodwill.allowOverride && (
              <span className="ml-1 text-xs text-slate-400">
                ({t('fa.notPermittedByFramework', 'not permitted by this framework')})
              </span>
            )}
          </span>
        </label>

        {policy.goodwillTreatmentOverride && goodwill.allowOverride && (
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('fa.goodwillTreatment', 'Treatment')}>
              <select
                className={inputCls}
                value={policy.goodwillTreatment}
                disabled={disabled}
                onChange={(e) =>
                  update({ goodwillTreatment: e.target.value as GoodwillTreatment })
                }
              >
                <option value="amortise">{t('fa.goodwillAmortise', 'Amortise over useful life')}</option>
                <option value="impairment-only">
                  {t('fa.goodwillImpairmentOnly', 'No amortisation — impairment only')}
                </option>
              </select>
            </Field>
            {policy.goodwillTreatment === 'amortise' && (
              <Field
                label={t('fa.goodwillUsefulLife', 'Goodwill useful life (years)')}
                hint={
                  goodwill.maxLifeYears != null
                    ? t('fa.goodwillMaxLife', 'Framework presumes a maximum of {years} years.').replace(
                        '{years}',
                        String(goodwill.maxLifeYears),
                      )
                    : undefined
                }
              >
                <input
                  type="number"
                  min={1}
                  className={inputCls}
                  value={policy.goodwillUsefulLifeYears}
                  disabled={disabled}
                  onChange={(e) => update({ goodwillUsefulLifeYears: Number(e.target.value) })}
                />
              </Field>
            )}
            <Field
              label={t('fa.overrideReason', 'Reason for override (required)')}
              className="sm:col-span-2"
            >
              <textarea
                className={`${inputCls} min-h-[70px]`}
                value={policy.goodwillOverrideReason ?? ''}
                disabled={disabled}
                onChange={(e) => update({ goodwillOverrideReason: e.target.value })}
              />
            </Field>
          </div>
        )}
      </section>

      {/* ── Tax depreciation ── */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <ShieldAlert size={16} />
            </span>
            <div>
              <h3 className={sectionTitleCls}>{t('fa.taxTitle', 'Tax depreciation (separate book)')}</h3>
              <p className="text-xs text-slate-500">
                {t(
                  'fa.taxSubtitle',
                  'The tax book is calculated independently of financial reporting; rates are company-configurable.',
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={policy.taxDepreciation.enabled}
              disabled={disabled}
              onChange={(e) =>
                setPolicy((prev) => ({
                  ...prev,
                  taxDepreciation: { ...prev.taxDepreciation, enabled: e.target.checked },
                }))
              }
            />
            {t('fa.taxEnabled', 'Keep a tax depreciation book')}
          </label>
          <Field label={t('fa.taxMethod', 'Tax method')} className="min-w-[200px]">
            <select
              className={inputCls}
              value={policy.taxDepreciation.method}
              disabled={disabled || !policy.taxDepreciation.enabled}
              onChange={(e) =>
                setPolicy((prev) => ({
                  ...prev,
                  taxDepreciation: {
                    ...prev.taxDepreciation,
                    method: e.target.value as 'declining-balance' | 'straight-line',
                  },
                }))
              }
            >
              <option value="declining-balance">
                {t('fa.taxMethodDeclining', 'Declining balance (WDV)')}
              </option>
              <option value="straight-line">{t('fa.taxMethodStraight', 'Straight line')}</option>
            </select>
          </Field>
          <button
            type="button"
            onClick={resetTaxRates}
            disabled={disabled}
            className="mt-4 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw size={12} />
            {t('fa.resetTaxRates', 'Reset to Schedule 2 defaults')}
          </button>
        </div>

        <div className="mt-3 overflow-x-auto rounded-md border border-slate-200">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('fa.taxClass', 'Class')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.taxClassDescription', 'Description')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.taxBasis', 'Basis')}</th>
                <th className="px-3 py-2 font-medium">{t('fa.ratePercent', 'Rate %')}</th>
              </tr>
            </thead>
            <tbody>
              {policy.taxDepreciation.classes.map((c) => (
                <tr key={c.code} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium text-slate-700">{c.code}</td>
                  <td className="px-3 py-2 text-slate-600">{c.name}</td>
                  <td className="px-3 py-2 text-slate-500">
                    {c.basis === 'straight-line'
                      ? t('fa.taxMethodStraight', 'Straight line')
                      : t('fa.taxMethodDeclining', 'Declining balance (WDV)')}
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                      value={c.ratePercent}
                      disabled={disabled || !policy.taxDepreciation.enabled}
                      onChange={(e) => updateTaxClassRate(c.code, Number(e.target.value))}
                      aria-label={`${t('fa.ratePercent', 'Rate %')} ${c.code}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-2 flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-800">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span>{t('fa.taxDisclaimer', TAX_RATE_DISCLAIMER)}</span>
        </p>
      </section>

      {/* ── GL account overrides ── */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setShowAccounts((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left sm:px-5"
        >
          <div>
            <h3 className={sectionTitleCls}>{t('fa.glTitle', 'Default GL accounts')}</h3>
            <p className="text-xs text-slate-500">
              {t(
                'fa.glSubtitle',
                'Company-scoped overrides. Unset values fall back to the legacy global settings.',
              )}
            </p>
          </div>
          <ChevronDown
            size={16}
            className={`shrink-0 text-slate-400 transition-transform ${showAccounts ? 'rotate-180' : ''}`}
          />
        </button>
        {showAccounts && (
          <div className="grid grid-cols-1 gap-4 border-t border-slate-100 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
            {POLICY_ACCOUNT_FIELDS.map((field) => (
              <Field key={String(field.field)} label={t(field.labelKey, field.fallback)}>
                <AccountSelect
                  accounts={accounts}
                  value={(policy[field.field] as number | null | undefined) ?? ''}
                  onChange={(value) =>
                    setPolicy((prev) => ({
                      ...prev,
                      [field.field]: value ? Number(value) : null,
                    }))
                  }
                  types={field.types}
                  postingOnly
                />
              </Field>
            ))}
          </div>
        )}
      </section>

      {errors.length > 0 && (
        <ul className="space-y-1 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {errors.map((msg) => (
            <li key={msg}>{msg}</li>
          ))}
        </ul>
      )}
      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
        <button
          type="button"
          onClick={resetWholePolicy}
          disabled={disabled || saving}
          className="mr-auto text-xs font-medium text-slate-500 hover:text-slate-700 disabled:opacity-50"
        >
          {t('fa.resetPolicy', 'Reset to defaults')}
        </button>
        <button
          type="button"
          onClick={() => setPolicy(savedPolicy)}
          disabled={!dirty || saving}
          className="rounded-md px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
        >
          {t('common.cancel', 'Cancel')}
        </button>
        <LiquidButton
          variant="accent"
          size="sm"
          onClick={() => void save()}
          disabled={disabled || saving || !dirty}
          data-testid="save-accounting-policy"
        >
          <Save size={14} />
          {saving ? t('common.saving', 'Saving…') : t('fa.savePolicy', 'Save accounting policy')}
        </LiquidButton>
      </div>
    </div>
  )
}
