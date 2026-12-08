/**
 * Nepali coverage guard.
 *
 * Every `t('ns.key', 'English')` call in the SPA must resolve to Devanagari in
 * Nepali mode. Keys missing from `en.ts`/`ne.ts` silently fall back to English
 * — invisible in an English session, obvious to a Nepali user. This test walks
 * the source for `t()` calls and fails when a key would render English.
 *
 * If a string is *meant* to stay Latin (CSV, PDF, VAT, FY, AD, BS, Rs., brand
 * and product names), add the key to LATIN_BY_DESIGN with a reason.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from '../en'
import { ne } from '../ne'
import { neExtra } from '../ne-extra'

const SRC = join(__dirname, '..', '..', '..')

/** Keys whose Nepali value is deliberately Latin script. */
const LATIN_BY_DESIGN: Record<string, string> = {
  'common.csv': 'CSV is an acronym, kept in Latin script in Nepali too',
  'common.pdf': 'PDF is an acronym, kept in Latin script in Nepali too',
  'lang.english': 'Language names are shown in their own script on the switcher',
  'lang.nepali': 'Language names are shown in their own script on the switcher',
  'vouchers.vatGstTds': 'VAT / GST / TDS acronyms stay Latin',
  'login.emailPlaceholder': 'An email address example stays Latin',
  'login.passwordPlaceholder': 'A literal password example stays Latin',
  'login.appName': 'The product name stays Latin in Nepali',
  'ns.key': 'Key shape shown in the useT() documentation comment',
}

function resolve(dict: unknown, key: string): string | undefined {
  const segments = key.split('.')
  let value: unknown = dict
  for (const segment of segments) {
    if (value && typeof value === 'object' && segment in (value as Record<string, unknown>)) {
      value = (value as Record<string, unknown>)[segment]
    } else {
      return undefined
    }
  }
  return typeof value === 'string' ? value : undefined
}

function neValue(key: string): string | undefined {
  return neExtra[key] || resolve(ne, key) || resolve(en, key)
}

function collectUsedKeys(): Map<string, string> {
  const used = new Map<string, string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (/node_modules|__tests__|i18n/.test(path)) continue
        walk(path)
        continue
      }
      if (!/\.(ts|tsx)$/.test(path) || /\.test\./.test(path)) continue
      const source = readFileSync(path, 'utf8')
      // t('ns.key') and t('ns.key', 'English fallback')
      for (const match of source.matchAll(/\bt\(\s*'([a-zA-Z][\w.]*\.[\w.]+)'/g)) {
        if (!used.has(match[1])) used.set(match[1], path)
      }
    }
  }
  walk(SRC)
  return used
}

const DEVANAGARI = /[\u0900-\u097F]/

describe('Nepali translation coverage', () => {
  const used = collectUsedKeys()

  it('finds the t() calls to check', () => {
    expect(used.size).toBeGreaterThan(500)
  })

  it('every t() key renders Nepali in ne mode', () => {
    const untranslated: string[] = []
    for (const key of used.keys()) {
      if (LATIN_BY_DESIGN[key]) continue
      const value = neValue(key)
      if (!value) {
        untranslated.push(`${key} — no value in ne/ne-extra/en`)
        continue
      }
      if (!DEVANAGARI.test(value)) {
        untranslated.push(`${key} — "${value}" has no Devanagari`)
      }
    }
    expect(untranslated).toEqual([])
  })
})
