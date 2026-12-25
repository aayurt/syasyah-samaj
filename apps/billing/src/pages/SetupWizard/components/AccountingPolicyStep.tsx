import { useEffect, useMemo, useState } from 'react'
import { Landmark, Layers, Loader2, ShieldCheck, Sparkles } from 'lucide-react'
import { useOptionalCompanyConfiguration } from '../../../lib/companyConfiguration'
import { useT } from '../../../lib/i18n'
import { pushToast } from '../../../lib/toast'
import {
  ACCOUNTING_FRAMEWORKS,
  DEPRECIATION_CONVENTIONS,
  DEPRECIATION_FREQUENCIES,
  DEPRECIATION_METHODS,
  TAX_RATE_DISCLAIMER,
  deriveGoodwillPolicy,
  fetchAssetCategories,
  frameworkDefinition,
  normaliseAccountingPolicy,
  policyFromConfiguration,
  seedDefaultAssetCategories,
  type DepreciationConvention,
  type DepreciationFrequency,
  type DepreciationMethod,
} from '../../../lib/fixedAssetsApi'

/**
 * Optional, non-blocking setup-wizard step for the accounting framework and
 * the company-wide fixed-asset policy. Everything here can be changed later in
 * Settings ▸ Billing Settings ▸ Fixed Assets, so the step never gates `Finish`.
 */
export function AccountingPolicyStep({
  tenantId,
  onDone,
}: {
  tenantId: string
  onDone: () => void
}) {
  const t = useT()
  const companyConfiguration = useOptionalCompanyConfiguration()
  const initial = useMemo(
    () => policyFromConfiguration(companyConfiguration.configuration),
    [companyConfiguration.configuration],
  )

  const [framework, setFramework] = useState(initial.framework)
  const [frameworkVersion, setFrameworkVersion] = useState(initial.frameworkVersion || '2024')
  const [method, setMethod] = useState<DepreciationMethod>(initial.defaultMethod)
  const [frequency, setFrequency] = useState<DepreciationFrequency>(initial.defaultFrequency)
  const [convention, setConvention] = useState<DepreciationConvention>(initial.defaultConvention)
  const [usefulLife, setUsefulLife] = useState(String(initial.defaultUsefulLifeYears ?? 5))
  const [residual, setResidual] = useState(String(initial.defaultResidualPercent ?? 0))
  const [taxEnabled, setTaxEnabled] = useState(initial.taxDepreciation.enabled)

  const [categoryCount, setCategoryCount] = useState<number | null>(null)
  const [busy, setBusy] = useState<'save' | 'seed' | null>(null)

  const frameworkDef = frameworkDefinition(framework)
  const goodwill = deriveGoodwillPolicy(
    normaliseAccountingPolicy({
      ...initial,
      framework,
      frameworkVersion,
      defaultMethod: method,
      defaultFrequency: frequency,
      defaultConvention: convention,
      defaultUsefulLifeYears: Number(usefulLife) || 0,
      defaultResidualPercent: Number(residual) || 0,
    }),
  )

  useEffect(() => {
    let alive = true
    if (!tenantId) return
    void (async () => {
      try {
        const docs = await fetchAssetCategories(tenantId)
        if (alive) setCategoryCount(docs.length)
      } catch {
        if (alive) setCategoryCount(null)
      }
    })()
    return () => {
      alive = false
    }
  }, [tenantId])

  const savePolicy = async () => {
    setBusy('save')
    try {
      const next = normaliseAccountingPolicy({
        ...initial,
        framework,
        frameworkVersion,
        frameworkName:
          framework === 'other-gaap' ? initial.frameworkName || frameworkDef.label : undefined,
        defaultMethod: method,
        defaultFrequency: frequency,
        defaultConvention: convention,
        defaultUsefulLifeYears: Number(usefulLife) || initial.defaultUsefulLifeYears,
        defaultResidualPercent: Number(residual) || 0,
        taxDepreciation: { ...initial.taxDepreciation, enabled: taxEnabled },
      })
      await companyConfiguration.saveConfiguration({ accountingPolicy: next })
      window.dispatchEvent(new Event('billing-settings-changed'))
      pushToast(
        'success',
        t('setup.policySaved', 'Accounting policy saved'),
        t('setup.policySavedHint', 'You can refine it later in Billing Settings.'),
      )
      onDone()
    } catch (err: unknown) {
      pushToast(
        'error',
        t('common.error', 'Error'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setBusy(null)
    }
  }

  const seedCategories = async () => {
    if (!tenantId) return
    setBusy('seed')
    try {
      const res = await seedDefaultAssetCategories(tenantId)
      setCategoryCount(res.total ?? null)
      window.dispatchEvent(new Event('fixed-assets-categories-changed'))
      pushToast(
        'success',
        t('fa.categoriesSeeded', 'Default categories seeded'),
        String(res.created ?? 0),
      )
      onDone()
    } catch (err: unknown) {
      pushToast(
        'error',
        t('common.error', 'Error'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5" data-testid="setup-accounting-policy">
      <div className="flex items-start gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
        <Landmark size={18} className="mt-0.5 shrink-0 text-indigo-600" />
        <div className="text-xs leading-relaxed text-indigo-900">
          <p className="text-sm font-semibold">
            {t('setup.policyTitle', 'Accounting framework & fixed-asset policy')}
          </p>
          <p className="mt-1">
            {t(
              'setup.policyDesc',
              'The framework decides how goodwill is treated; the policy sets the default depreciation method, useful life and tax book for every asset. It is optional here and can be changed any time.',
            )}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-slate-700">
          {t('fa.framework', 'Framework')}
          <select
            value={framework}
            onChange={(e) => setFramework(e.target.value as typeof framework)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
          >
            {ACCOUNTING_FRAMEWORKS.map((f) => (
              <option key={f.key} value={f.key}>
                {t(
                  `fa.framework${
                    f.key === 'full-nfrs-2024'
                      ? 'FullNfrs'
                      : f.key === 'nfrs-smes'
                        ? 'Smes'
                        : f.key === 'nas-npo'
                          ? 'NasNpo'
                          : 'Other'
                  }`,
                  f.label,
                )}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-slate-500">
            {t('fa.frameworkSubtitle', 'Framework determines goodwill treatment; depreciation defaults are your accounting policy.')}
          </span>
        </label>

        <label className="text-sm text-slate-700">
          {t('fa.frameworkVersion', 'Framework version')}
          <input
            value={frameworkVersion}
            onChange={(e) => setFrameworkVersion(e.target.value)}
            placeholder="2024"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
          />
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
        <div className="flex items-center gap-2 font-semibold text-slate-800">
          <ShieldCheck size={14} className="text-slate-500" />
          {t('fa.goodwillTitle', 'Goodwill treatment')}
        </div>
        <p className="mt-1">
          {goodwill.treatment === 'amortise'
            ? t('fa.goodwillBannerAmortise', 'Goodwill is amortised over {years} years.').replace(
                '{years}',
                String(goodwill.lifeYears),
              )
            : t(
                'fa.goodwillBannerImpairment',
                'Goodwill is not amortised; it is tested for impairment annually.',
              )}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-slate-700">
          {t('fa.defaultMethod', 'Default depreciation method')}
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as DepreciationMethod)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
          >
            {DEPRECIATION_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {t(`fa.method_${m.value}`, m.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-700">
          {t('fa.defaultFrequency', 'Default frequency')}
          <select
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as DepreciationFrequency)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
          >
            {DEPRECIATION_FREQUENCIES.map((f) => (
              <option key={f.value} value={f.value}>
                {t(`fa.frequency_${f.value}`, f.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-700">
          {t('fa.defaultLife', 'Default useful life (years)')}
          <input
            type="number"
            min="1"
            value={usefulLife}
            onChange={(e) => setUsefulLife(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
          />
        </label>
        <label className="text-sm text-slate-700">
          {t('fa.defaultResidual', 'Default residual value (%)')}
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={residual}
            onChange={(e) => setResidual(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
          />
        </label>
      </div>

      <label className="text-sm text-slate-700">
        {t('fa.defaultConvention', 'Depreciation start convention')}
        <select
          value={convention}
          onChange={(e) => setConvention(e.target.value as DepreciationConvention)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
        >
          {DEPRECIATION_CONVENTIONS.map((c) => (
            <option key={c.value} value={c.value}>
              {t(`fa.convention_${c.value}`, c.label)}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={taxEnabled}
          onChange={(e) => setTaxEnabled(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          {t('fa.taxEnabled', 'Keep a separate tax depreciation book')}
          <span className="mt-0.5 block text-[11px] text-slate-500">{t('fa.taxDisclaimer', TAX_RATE_DISCLAIMER)}</span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void savePolicy()}
          disabled={busy != null || !tenantId}
          data-testid="setup-save-policy"
          className="inline-flex items-center gap-1.5 rounded-lg bg-crimson-600 px-4 py-2 text-xs font-semibold text-white hover:bg-crimson-700 disabled:opacity-50"
        >
          {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {t('fa.savePolicy', 'Save accounting policy')}
        </button>
        <button
          type="button"
          onClick={() => void seedCategories()}
          disabled={busy != null || !tenantId}
          data-testid="setup-seed-categories"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {busy === 'seed' ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
          {categoryCount === 0
            ? t('fa.seedDefaults', 'Seed default categories')
            : t('fa.seedDefaultsAgain', 'Re-run default categories')}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="ml-auto text-xs font-medium text-slate-500 underline underline-offset-2 hover:text-slate-700"
        >
          {t('setup.skipForNow', 'Skip for now')}
        </button>
      </div>

      {categoryCount != null && (
        <p className="text-xs text-slate-500" data-testid="setup-category-count">
          {t('setup.categoryCount', '{count} asset categories configured').replace(
            '{count}',
            String(categoryCount),
          )}
        </p>
      )}
    </div>
  )
}
