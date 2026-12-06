import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const AXE_PATH = path.resolve(__dirname, '../../../../tools/ui-qa/node_modules/axe-core/axe.min.js')
const REPORT = path.resolve(__dirname, '../../../../.cache/qa-reports/a11y.json')

/**
 * Accessibility scan of the screens a reviewer would actually open.
 *
 * axe-core runs inside the page after the SPA has rendered, so results reflect the
 * real DOM the user gets — including anything the component library renders.
 *
 * Severity policy: `critical` fails the run. `serious` (in practice: colour contrast on
 * the muted `slate-400`/`slate-500` text this design system uses everywhere) and
 * `moderate`/`minor` are collected into a JSON report for triage — a design-token change
 * should not block a functional regression run, but the counts are written down as
 * finding F-012 rather than forgotten.
 *
 * Env: A11Y_FAIL_ON=critical|serious|none (default: critical)
 */
const FAIL_ON = (process.env.A11Y_FAIL_ON || 'critical').toLowerCase()

// Screens chosen for coverage of the main archetypes: dashboard, data table, form,
// report, and a settings toggles page.
const ROUTES = [
  ['dashboard', '/app'],
  ['accounts', '/app/accounts'],
  ['vouchers', '/app/vouchers/new/journal-voucher'],
  ['trial-balance', '/app/trial-balance'],
  ['balance-sheet', '/app/balance-sheet'],
  ['parties', '/app/parties'],
  ['fixed-assets', '/app/fixed-assets'],
  ['settings', '/app/settings'],
  ['login', '/app/login'],
]

type Violation = {
  id: string
  impact: string | null
  help: string
  nodes: number
  targets: string[]
}

const collected: Record<string, { route: string; violations: Violation[]; error?: string }> = {}

for (const [name, route] of ROUTES) {
  test(`a11y: ${name} (${route})`, async ({ page }) => {
    test.setTimeout(150_000)
    await page.goto(`${ORIGIN}${route}`, { waitUntil: 'domcontentloaded' })
    // The SPA shows a "Loading…" placeholder for several seconds on a cold cache.
    await page
      .waitForFunction(() => !document.body.innerText.trim().startsWith('Loading'), { timeout: 60_000 })
      .catch(() => {})
    await page.waitForTimeout(2_500)

    await page.addScriptTag({ path: AXE_PATH })
    const result = await page.evaluate(async () => {
      // @ts-expect-error axe is injected at runtime
      const r = await window.axe.run(document, {
        resultTypes: ['violations'],
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      })
      return r.violations.map((v: any) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map((n: any) => String(n.target?.[0] ?? '')),
      }))
    })

    collected[name] = { route, violations: result as Violation[] }
    // Playwright restarts the worker after a failure, which wipes module state — merge
    // into whatever is on disk so the report always covers every screen that ran.
    fs.mkdirSync(path.dirname(REPORT), { recursive: true })
    let previous: typeof collected = {}
    try {
      const prior = JSON.parse(fs.readFileSync(REPORT, 'utf8'))
      if (prior?.generatedAt?.slice(0, 10) === new Date().toISOString().slice(0, 10)) previous = prior.screens ?? {}
    } catch {
      // no previous report for today
    }
    fs.writeFileSync(
      REPORT,
      JSON.stringify(
        { generatedAt: new Date().toISOString(), origin: ORIGIN, failOn: FAIL_ON, screens: { ...previous, ...collected } },
        null,
        2,
      ),
    )

    const blocking = (result as Violation[]).filter((v) =>
      FAIL_ON === 'none' ? false : FAIL_ON === 'critical' ? v.impact === 'critical' : ['critical', 'serious'].includes(String(v.impact)),
    )
    const summary = (result as Violation[]).map((v) => `${v.impact}:${v.id}(${v.nodes})`).join(', ') || 'none'
    console.log(`a11y ${name}: ${summary}`)

    expect(blocking, `WCAG A/AA (${FAIL_ON}) violations on ${route}: ${blocking.map((v) => `${v.id}[${v.impact}] ${v.help}`).join(' | ')}`).toEqual([])
  })
}
