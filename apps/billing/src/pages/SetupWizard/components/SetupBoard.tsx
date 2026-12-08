import React, { useMemo } from 'react'
import { CheckCircle2, Circle, CircleDot, ArrowRight, Sparkles, Loader2 } from 'lucide-react'
import type { StepDef } from '../types'
import { useT } from '../../../lib/i18n'
import { stepTitle, stepBlurb } from './stepLabels'
import { SEED_KEYS } from '../../../lib/dataOps'

interface SetupBoardProps {
  requiredSteps: StepDef[]
  optionalSteps: StepDef[]
  satisfied: Record<string, boolean>
  stepIdx: number
  busy: string
  onSelectStep: (idx: number) => void
  tenantId: string
}

export function SetupBoard({
  requiredSteps,
  optionalSteps,
  satisfied,
  stepIdx,
  busy,
  onSelectStep,
  tenantId,
}: SetupBoardProps) {
  const t = useT()

  const allSteps = useMemo(() => [...requiredSteps, ...optionalSteps], [requiredSteps, optionalSteps])

  const isDone = (step: StepDef) => Boolean(satisfied[step.key])
  const isActive = (step: StepDef) => allSteps.indexOf(step) === stepIdx
  const pendingSteps = allSteps.filter((s) => !isDone(s))
  const doneSteps = allSteps.filter(isDone)

  return (
    <div className="mb-6">
      {/* Header */}
      <div className="mb-4">
        <h1 className="text-lg font-semibold text-slate-900">{t('setup.title', 'Get the books ready')}</h1>
        <p className="mt-0.5 text-xs text-slate-500">
          {t('setup.subtitle', 'Complete each area below. Use the Seed button to load sample data quickly.')}
        </p>
      </div>

      {/* Board — the step being worked on stays in its own column and is
          marked with a pulsing "active" icon instead of being lifted into a
          separate "In Progress" card. */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* To Do column */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Circle size={16} className="text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-700">
              {t('setup.todoColumn', 'To Do')}
            </h3>
            <span className="text-[10px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full">
              {pendingSteps.length}
            </span>
          </div>
          <div className="space-y-2">
            {pendingSteps.map((step) => (
              <StepCard
                key={step.key}
                step={step}
                busy={busy}
                onSelectStep={onSelectStep}
                active={isActive(step)}
                stepIdx={allSteps.indexOf(step)}
              />
            ))}
            {pendingSteps.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-2">
                {t('setup.nothingLeft', 'Nothing left to do here.')}
              </p>
            )}
          </div>
        </div>

        {/* Done column */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-4">
          <div className="flex items-center gap-2 mb-3">
            <CheckCircle2 size={16} className="text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900">{t('setup.doneColumn', 'Done')}</h3>
            <span className="text-[10px] font-medium text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded-full">
              {doneSteps.length}
            </span>
          </div>
          <div className="space-y-2">
            {doneSteps.map((step) => (
              <StepCard
                key={step.key}
                step={step}
                busy={busy}
                onSelectStep={onSelectStep}
                active={isActive(step)}
                done
                stepIdx={allSteps.indexOf(step)}
              />
            ))}
            {doneSteps.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-2">
                {t('setup.noStepsDone', 'No steps completed yet.')}
              </p>
            )}
            {pendingSteps.length === 0 && (
              <p className="text-xs text-emerald-600 text-center py-2">
                {t('setup.allDone', "All done — you're ready!")}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Seed button row */}
      {requiredSteps.length > 0 && (
        <SeedButtonRow
          requiredSteps={requiredSteps}
          satisfied={satisfied}
          busy={busy}
          stepIdx={stepIdx}
          onSelectStep={onSelectStep}
          tenantId={tenantId}
        />
      )}
    </div>
  )
}

function StepCard({
  step,
  busy,
  onSelectStep,
  active,
  done,
  stepIdx,
}: {
  step: StepDef
  busy: string
  onSelectStep: (idx: number) => void
  active?: boolean
  done?: boolean
  stepIdx: number
}) {
  const t = useT()
  const isBusy = busy === step.key

  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={active ? 'step' : undefined}
      onClick={() => !isBusy && onSelectStep(stepIdx)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          !isBusy && onSelectStep(stepIdx)
        }
      }}
      className={`group flex items-start gap-3 rounded-lg border p-3 transition-colors ${
        done
          ? 'border-emerald-200 bg-emerald-50/40 cursor-default'
          : active
            ? 'border-crimson-300 bg-white shadow-sm ring-1 ring-crimson-200 cursor-pointer hover:border-crimson-400'
            : 'border-slate-200 bg-white cursor-pointer hover:border-slate-300 hover:bg-slate-50'
      } ${isBusy ? 'opacity-60 pointer-events-none' : ''}`}
    >
      <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg font-bold text-sm ${
        done
          ? 'bg-emerald-100 text-emerald-600'
          : active
            ? 'bg-crimson-100 text-crimson-600'
            : 'bg-slate-100 text-slate-500 group-hover:bg-crimson-50 group-hover:text-crimson-600'
      }`}>
        {done ? (
          <CheckCircle2 size={18} />
        ) : active ? (
          <CircleDot size={18} className={isBusy ? '' : 'animate-pulse'} />
        ) : (
          <Circle size={18} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`text-sm font-semibold ${
            done ? 'text-emerald-800' : 'text-slate-800 group-hover:text-slate-900'
          }`}>
            {stepTitle(step, t)}
          </span>
          {active && (
            <span className="text-[10px] font-semibold text-crimson-600 bg-crimson-100 px-1.5 py-0.5 rounded-full">
              {t('setup.activeStep', 'Active')}
            </span>
          )}
          {step.optional && (
            <span className="text-[10px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full">
              {t('setup.optionalChip', 'optional')}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-slate-500 line-clamp-2">{stepBlurb(step, t)}</p>
      </div>
      {!done && (
        <ArrowRight size={14} className={`shrink-0 mt-1 text-slate-300 group-hover:text-crimson-500 transition ${isBusy ? 'opacity-30' : ''}`} />
      )}
    </div>
  )
}

interface SeedButtonRowProps {
  requiredSteps: StepDef[]
  satisfied: Record<string, boolean>
  busy: string
  stepIdx: number
  onSelectStep: (idx: number) => void
  tenantId: string
}

function SeedButtonRow({ requiredSteps, satisfied, busy, stepIdx, onSelectStep, tenantId }: SeedButtonRowProps) {
  const t = useT()

  // Determine which steps can be seeded (have a seedKey that maps to SEED_KEYS)
  const seedableSteps = requiredSteps.filter(step => {
    const seedKey = step.key.startsWith('seed-') ? step.key.replace('seed-', '') : step.key
    return SEED_KEYS.some(sk => sk.key === seedKey || sk.key === step.key)
  })

  const canSeedAny = seedableSteps.some(step => !satisfied[step.key] && busy !== step.key)

  const pendingSeeds = seedableSteps.filter(step => !satisfied[step.key])

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="text-amber-500" />
          <span className="text-sm font-semibold text-slate-900">
            {t('setup.seedData', 'Seed sample data')}
          </span>
        </div>
        <span className="text-xs text-slate-400">
          {t('setup.seedHint', 'Quick-fill steps without doing each by hand.')}
        </span>
      </div>

      {pendingSeeds.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {pendingSeeds.map(step => (
              <SeedChip
                key={step.key}
                step={step}
                busy={busy}
                onSelectStep={onSelectStep}
              />
            ))}
          </div>
          <SeedButton
            steps={pendingSeeds}
            busy={busy}
            tenantId={tenantId}
          />
        </div>
      ) : (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-center">
          <CheckCircle2 size={16} className="inline text-emerald-600 mr-1.5" />
          <span className="text-xs font-medium text-emerald-700">
            {t('setup.allSeeded', 'All seedable steps are done.')}
          </span>
        </div>
      )}
    </div>
  )
}

function SeedChip({
  step,
  busy,
  onSelectStep,
}: {
  step: StepDef
  busy: string
  onSelectStep: (idx: number) => void
}) {
  const t = useT()
  const seedKey = step.key.startsWith('seed-') ? step.key.replace('seed-', '') : step.key
  const seedInfo = React.useMemo(() => SEED_KEYS.find(sk => sk.key === seedKey || sk.key === step.key), [seedKey])

  return (
    <button
      type="button"
      onClick={() => {
        const idx = (window as any).__setupSteps?.indexOf(step)
        if (idx >= 0) onSelectStep(idx)
      }}
      disabled={busy === step.key}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
        busy === step.key
          ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
          : 'border-slate-200 bg-white text-slate-700 hover:border-crimson-300 hover:bg-crimson-50/30'
      }`}
    >
      <span className="truncate max-w-[100px]">{stepTitle(step, t)}</span>
      <Loader2 size={12} className={`animate-spin ${busy === step.key ? '' : 'hidden'}`} />
    </button>
  )
}

interface SeedButtonProps {
  steps: StepDef[]
  busy: string
  tenantId: string
}

function SeedButton({ steps, busy, tenantId }: SeedButtonProps) {
  const t = useT()
  const [seeding, setSeeding] = React.useState(false)
  const [progress, setProgress] = React.useState<{ current: string; label: string } | null>(null)
  const [done, setDone] = React.useState(false)

  const handleSeed = async () => {
    if (seeding) return
    setSeeding(true)
    setDone(false)
    setProgress(null)

    const seedKeys = steps.map(s => {
      const key = s.key.startsWith('seed-') ? s.key.replace('seed-', '') : s.key
      return key
    })

          try {
      const { runSeedSelective } = await import('../../../lib/dataOps')
      if (!tenantId) {
        setProgress({ current: 'setup', label: t('setup.noTenant', 'No company selected.') })
        return
      }

      for (const key of seedKeys) {
        setProgress({ current: key, label: SEED_KEYS.find(sk => sk.key === key)?.blurb || key })
        const res = await runSeedSelective(tenantId, [key as any])
        if (!res.ok) {
          setProgress({ current: key, label: res.error || t('setup.seedFailed', 'Seed failed.') })
          setSeeding(false)
          return
        }
      }

      setDone(true)
      setProgress(null)
      // Refresh counts and facts after seeding
            // Dispatch event for parent to refresh facts
      window.dispatchEvent(new CustomEvent('setup:refresh-facts'))
      setTimeout(() => {
        setSeeding(false)
        setDone(false)
        setProgress(null)
      }, 2000)
    } catch (err) {
      setProgress({ current: 'error', label: err instanceof Error ? err.message : t('setup.seedFailed', 'Seed failed.') })
      setSeeding(false)
    }
  }

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={handleSeed}
        disabled={seeding || steps.some(s => busy === s.key)}
        className={`inline-flex items-center gap-2 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-semibold text-white hover:bg-crimson-700 transition shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        {seeding ? (
          <>
            <Loader2 size={16} className="animate-spin" />
            <span>{t('setup.seeding', 'Seeding…')}</span>
          </>
        ) : done ? (
          <>
            <CheckCircle2 size={16} />
            <span>{t('setup.seeded', 'Seeded!')}</span>
          </>
        ) : (
          <>
            <Sparkles size={16} />
            <span>{t('setup.seedNow', 'Seed now')}</span>
          </>
        )}
      </button>

      {progress && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full bg-crimson-500 animate-pulse" />
          </div>
          <span className="truncate max-w-[200px]">{progress.label}</span>
        </div>
      )}

      {done && (
        <div className="flex items-center gap-1.5 text-xs text-emerald-600">
          <CheckCircle2 size={14} />
          <span>{t('setup.seedComplete', 'All selected areas seeded.')}
        </span>
      </div>
      )}
    </div>
  )
}
