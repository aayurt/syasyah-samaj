import type { StepDef } from '../types'

type Translate = (key: string, fallback: string) => string

/** Localised step title — falls back to the English literal on the StepDef. */
export function stepTitle(step: StepDef, t: Translate): string {
  return step.titleKey ? t(step.titleKey, step.title) : step.title
}

/** Localised step blurb — falls back to the English literal on the StepDef. */
export function stepBlurb(step: StepDef, t: Translate): string {
  return step.blurbKey ? t(step.blurbKey, step.blurb) : step.blurb
}
