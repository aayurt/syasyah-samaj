import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from '../en'
import { ne } from '../ne'
import { neExtra } from '../ne-extra'

/**
 * The literal-key guard in `nepaliCoverage.test.ts` only sees `t('ns.key')`
 * calls. Keys passed indirectly — `labelKey`, `titleKey`, `descKey` … — are
 * invisible to it, which is how the consolidated-report menu shipped raw keys.
 * This guard closes that blind spot.
 */
const SRC = join(__dirname, '..', '..', '..')
const DEV = /[\u0900-\u097F]/
describe('dynamic i18n keys', () => {
it('every labelKey/titleKey/descKey resolves to Devanagari in Nepali', () => {
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { if (!/node_modules|__tests__|i18n/.test(p)) walk(p); continue }
      if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) files.push(p)
    }
  }
  walk(SRC)
  const keys = new Set<string>()
  for (const f of files) {
    const s = readFileSync(f, 'utf8')
    // labelKey: 'x.y', titleKey: 'x.y', key: 'x.y', and { suffix: 'Key' } patterns
    for (const m of s.matchAll(/(?:labelKey|titleKey|blurbKey|descKey|hintKey|nameKey|subtitleKey)\s*:\s*'([a-zA-Z][\w.]*\.[\w.]+)'/g)) keys.add(m[1])
  }
  const resolve = (d: unknown, k: string) => {
    const v = k.split('.').reduce<unknown>((a, s) => (a && typeof a === 'object' && s in (a as Record<string, unknown>) ? (a as Record<string, unknown>)[s] : undefined), d)
    return typeof v === 'string' ? v : undefined
  }
  const bad: string[] = []
  for (const k of keys) {
    const v = neExtra[k] || resolve(ne, k) || resolve(en, k)
    if (!v) bad.push(k + ' | (missing)')
    else if (!DEV.test(v)) bad.push(k + ' | ' + v)
  }
  expect(keys.size).toBeGreaterThan(50)
  expect(bad).toEqual([])
})
})
