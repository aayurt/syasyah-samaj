import React, { useMemo } from 'react'
import {
  CheckCircle2,
  Circle,
  Layers,
  Database,
  CalendarDays,
  Tag,
  UserPlus,
  Package,
  Users,
  Hourglass,
  ArrowRight,
  Sparkles,
  Loader2,
} from 'lucide-react'
import type { StepDef } from '../types'
import { useT } from '../../../lib/i18n'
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

  const statusOf = (step: StepDef) => {
    const done = Boolean(satisfied[step.key])
    const active = allSteps.indexOf(step) === stepIdx
    if (active) return 'active'
    if (done) return 'done'
    return 'pending'
  }

  return (
    <div className="mb-6">
      {/* Header */}
      <div className="mb-4">
        <h1 className="text-lg font-semibold text-slate-900">{t('setup.title', 'Get the books ready')}</h1>
        <p className="mt-0.5 text-xs text-slate-500">
          {t('setup.subtitle', 'Complete each area below. Use the Seed button to load sample data quickly.')}
        </p>
      </div>

      {/* Board */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Pending column */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Circle size={16} className="text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-700">To Do</h3>
            <span className="text-[10px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full">
              {allSteps.filter(s => statusOf(s) === 'pending').length}
            </span>
          </div>
          <div className="space-y-2">
            {allSteps.filter(s => statusOf(s) === 'pending').map(step => (
              <StepCard key={step.key} step={step} busy={busy} onSelectStep={onSelectStep} stepIdx={allSteps.indexOf(step)} />
            ))}
            {allSteps.filter(s => statusOf(s) === 'pending').length === 0 && (
              <p className="text-xs text-slate-400 text-center py-2">Nothing left to do here.</p>
            )}
          </div>
        </div>

        {/* Active column */}
        <div className="rounded-xl border border-crimson-200 bg-crimson-50/30 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Circle size={16} className="text-crimson-500" />
            <h3 className="text-sm font-semibold text-slate-900">In Progress</h3>
            <span className="text-[10px] font-medium text-crimson-600 bg-crimson-100 px-1.5 py-0.5 rounded-full">
              {allSteps.filter(s => statusOf(s) === 'active').length || 1}
            </span>
          </div>
          <div className="space-y-2">
            {allSteps.filter(s => statusOf(s) === 'active').map(step => (
              <StepCard key={step.key} step={step} busy={busy} onSelectStep={onSelectStep} highlighted stepIdx={allSteps.indexOf(step)} />
            ))}
            {/* If no step is active but there are pending steps, show first pending */}
            {allSteps.filter(s => statusOf(s) === 'active').length === 0 && allSteps.filter(s => statusOf(s) === 'pending').length > 0 && (
              <StepCard step={allSteps[0]} busy={busy} onSelectStep={onSelectStep} highlighted stepIdx={0} />
            )}
            {allSteps.filter(s => statusOf(s) === 'pending').length === 0 && (
              <p className="text-xs text-crimson-500 text-center py-2">All done — you're ready!</p>
            )}
          </div>
        </div>

        {/* Done column */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-4">
          <div className="flex items-center gap-2 mb-3">
            <CheckCircle2 size={16} className="text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900">Done</h3>
            <span className="text-[10px] font-medium text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded-full">
              {allSteps.filter(s => statusOf(s) === 'done').length}
            </span>
          </div>
          <div className="space-y-2">
            {allSteps.filter(s => statusOf(s) === 'done').map(step => (
              <StepCard key={step.key} step={step} busy={busy} onSelectStep={onSelectStep} done stepIdx={allSteps.indexOf(step)} />
            ))}
            {allSteps.filter(s => statusOf(s) === 'done').length === 0 && (
              <p className="text-xs text-slate-400 text-center py-2">No steps completed yet.</p>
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
  highlighted,
  done,
  stepIdx,
}: {
  step: StepDef
  busy: string
  onSelectStep: (idx: number) => void
  highlighted?: boolean
  done?: boolean
  stepIdx: number
}) {
  const t = useT()
  const isBusy = busy === step.key

  return (
    <div
      role="button"
      tabIndex={0}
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
          : highlighted
            ? 'border-crimson-300 bg-white shadow-sm cursor-pointer hover:border-crimson-400'
            : 'border-slate-200 bg-white cursor-pointer hover:border-slate-300 hover:bg-slate-50'
      } ${isBusy ? 'opacity-60 pointer-events-none' : ''}`}
    >
      <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg font-bold text-sm ${
        done
          ? 'bg-emerald-100 text-emerald-600'
          : highlighted
            ? 'bg-crimson-100 text-crimson-600'
            : 'bg-slate-100 text-slate-500 group-hover:bg-crimson-50 group-hover:text-crimson-600'
      }`}>
        {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`text-sm font-semibold ${
            done ? 'text-emerald-800' : highlighted ? 'text-slate-900' : 'text-slate-800'
          }`}>
            {step.title}
          </span>
          {step.optional && (
            <span className="text-[10px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full">
              optional
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-slate-500 line-clamp-2">{step.blurb}</p>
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
      <span className="truncate max-w-[100px]">{step.title}</span>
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
