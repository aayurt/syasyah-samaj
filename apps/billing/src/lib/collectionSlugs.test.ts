/**
 * Guard against the class of bug that cost the most time in this project (finding F-006).
 *
 * Payload serves the chart of accounts at `gl-accounts`. Four screens asked for
 * `/api/accounts`, which does not exist, and Payload answers "You are not allowed to
 * perform this action" — a 403 that reads exactly like a permissions problem. The UI
 * swallowed it, so the screens rendered empty and three separate hypotheses were
 * investigated before anyone checked the URL.
 *
 * A unit test per screen would have been possible, but the failure is a *string* and it
 * can reappear in any file, so this test guards the whole source tree.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '..')

/**
 * `list('accounts')`, `api('/accounts')`, `fetch('/api/accounts')`, `get<Account[]>('accounts')` …
 * The lookarounds keep `gl-accounts` out: a bare `\baccounts\b` matches inside it, because
 * `-` is a word boundary.
 */
const WRONG_SLUG = /(?:list|api|fetch|post|patch|delete|get)(?:<[^>]*>)?\s*\(\s*['"`][^'"`]*(?<![\w-])accounts(?![\w-])[^'"`]*['"`]/i

/** Files that legitimately mention the word in another sense. */
const ALLOW = [/formatAccount/, /accountsReceivable/, /accountsPayable/, /Nav\b/]

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', '__snapshots__'].includes(entry.name)) continue
      sourceFiles(p, out)
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(p)
    }
  }
  return out
}

describe('chart-of-accounts collection slug', () => {
  it('no source file requests a collection named `accounts`', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const text = fs.readFileSync(file, 'utf8')
      text.split('\n').forEach((line, i) => {
        if (!WRONG_SLUG.test(line)) return
        if (ALLOW.some((re) => re.test(line))) return
        offenders.push(`${path.relative(SRC, file)}:${i + 1}  ${line.trim().slice(0, 120)}`)
      })
    }
    expect(offenders, `use 'gl-accounts' instead:\n${offenders.join('\n')}`).toEqual([])
  })

  it('the screens fixed for F-006 keep using `gl-accounts`', () => {
    const fixed = [
      'pages/ExpenseClaims.tsx',
      'pages/Payroll.tsx',
      'pages/TaxReconciliation.tsx',
      'pages/TransactionHealth.tsx',
    ]
    for (const rel of fixed) {
      const text = fs.readFileSync(path.join(SRC, rel), 'utf8')
      expect(text, `${rel} must read the real collection`).toContain('gl-accounts')
    }
  })
})
