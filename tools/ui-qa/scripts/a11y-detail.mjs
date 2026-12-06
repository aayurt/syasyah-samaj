#!/usr/bin/env node
/**
 * Accessibility detail: from "278 nodes fail" to "these components, and what to put on them".
 *
 * `a11y.spec.ts` counts violations and fails the build on criticals. A count is not something a
 * developer can act on, so this walks the same screens, asks axe for `failureSummary` and the
 * offending markup, groups nodes that are the same component, and writes the result as a fix list.
 *
 * Usage: node tools/ui-qa/scripts/a11y-detail.mjs [--samples=4]
 * Output: docs/qa/a11y-detail.md + .cache/qa-reports/a11y-detail.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT } from '../lib/mcp.mjs'

const require = createRequire(path.join(ROOT, 'apps/billing/package.json'))
const { chromium } = require('@playwright/test')

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const STATE_PATH = path.join(ROOT, '.cache/pw-test-artifacts/state.json')
const AXE = fs.readFileSync(path.join(ROOT, 'tools/ui-qa/node_modules/axe-core/axe.min.js'), 'utf8')
const SAMPLES = Number((process.argv.find((a) => a.startsWith('--samples=')) || '--samples=3').split('=')[1])

const SCREENS = [
  ['dashboard', '/app'],
  ['accounts', '/app/accounts'],
  ['vouchers', '/app/vouchers/new/journal-voucher'],
  ['trial-balance', '/app/trial-balance'],
  ['reports', '/app/reports'],
  ['parties', '/app/parties'],
  ['members', '/app/members'],
  ['fixed-assets', '/app/fixed-assets'],
  ['settings', '/app/settings'],
  ['inventory', '/app/inventory'],
]

/** What to actually change, per rule. Keyed by axe rule id. */
const REMEDY = {
  'button-name': 'Give the button an accessible name: `aria-label="Post entry"` on icon-only buttons, or real text inside.',
  'link-name': 'Give the link text that says where it goes; `aria-label` if the visible text is an icon.',
  'color-contrast': 'Darken the text token: `slate-400` on white is 2.6:1, `slate-600` is 7.0:1 — the AA floor is 4.5:1.',
  label: 'Associate the control with a label (`<label htmlFor>` or `aria-label`); placeholders are not labels.',
  'select-name': 'Add `aria-label` to the select, or a `<label>` bound to it.',
  'aria-allowed-attr': 'Remove the ARIA attribute the role does not support, or use the element that fits the role.',
  'aria-required-children': 'A `role="list"`-style container must contain its required children, or drop the role.',
  'aria-valid-attr-value': 'The attribute value is not valid for its role — check the id it references exists.',
  'nested-interactive': 'Do not nest a button inside a link (or vice versa); make one element do the job.',
  'scrollable-region-focusable': 'Give the scroll container `tabindex="0"` so it can be scrolled by keyboard.',
  'landmark-one-main': 'Wrap the page content in a single `<main>`.',
  'page-has-heading-one': 'Add an `<h1>` that names the screen.',
  'html-has-lang': 'Set `lang` on `<html>`.',
  'document-title': 'Set a unique `<title>` per route.',
  'image-alt': 'Give the image `alt` text, or `alt=""` if it is decorative.',
  'svg-img-alt': 'An `<svg role="img">` needs a `<title>` or `aria-label`.',
  'heading-order': 'Do not skip heading levels; the visual size can differ from the level.',
  'duplicate-id-aria': 'Ids referenced by ARIA must be unique.',
  'aria-hidden-focus': 'Do not put `aria-hidden` on a container that holds focusable elements.',
}

const browser = await chromium.launch({ args: ['--no-sandbox', '--host-resolver-rules=MAP sysyah.local 127.0.0.1'] })
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  storageState: fs.existsSync(STATE_PATH) ? STATE_PATH : undefined,
  viewport: { width: 1440, height: 1000 },
})
const page = await context.newPage()

const screens = {}
const byRule = new Map()

for (const [name, route] of SCREENS) {
  await page.goto(`${ORIGIN}${route}`, { waitUntil: 'domcontentloaded' }).catch(() => {})
  // Wait for the panel to settle rather than a fixed delay: the same trap as the report sweep.
  let previous = -1
  for (let i = 0; i < 30; i += 1) {
    const length = await page.evaluate(() => (document.querySelector('main')?.innerText ?? '').length).catch(() => 0)
    if (length > 150 && length === previous) break
    previous = length
    await page.waitForTimeout(400)
  }

  const result = await page.evaluate(async (axeSource) => {
    // eslint-disable-next-line no-new-func
    new Function(axeSource)()
    // @ts-expect-error injected global
    return await window.axe.run(document, { resultTypes: ['violations'] })
  }, AXE)

  screens[name] = { route, violations: [] }
  for (const violation of result.violations) {
    screens[name].violations.push({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length })
    if (!byRule.has(violation.id)) {
      byRule.set(violation.id, { id: violation.id, impact: violation.impact, help: violation.help, description: violation.description, total: 0, screens: new Set(), samples: [] })
    }
    const entry = byRule.get(violation.id)
    entry.total += violation.nodes.length
    entry.screens.add(name)
    for (const node of violation.nodes.slice(0, SAMPLES)) {
      if (entry.samples.length < SAMPLES * 3) {
        entry.samples.push({
          screen: name,
          target: (node.target || []).join(' '),
          html: (node.html || '').replace(/\s+/g, ' ').slice(0, 220),
          why: (node.failureSummary || '').replace(/\s+/g, ' ').slice(0, 260),
        })
      }
    }
  }
}

await browser.close()

const rules = [...byRule.values()].sort((a, b) => b.total - a.total)
const totalNodes = rules.reduce((sum, r) => sum + r.total, 0)

const lines = [
  '# Accessibility detail',
  '',
  `axe-core over ${SCREENS.length} screens on ${ORIGIN}: **${totalNodes} failing nodes across ${rules.length} rules**.`,
  '',
  'Generated by `tools/ui-qa/scripts/a11y-detail.mjs`. The suite ([a11y.spec.ts](../../apps/billing/e2e-real/specs/a11y.spec.ts))',
  'fails the build on criticals and reports the rest as F-012; this file is the fix list behind that',
  'finding — grouped by rule, with the markup axe actually saw.',
  '',
  '| Rule | Impact | Nodes | Screens |',
  '|---|---|---|---|',
  ...rules.map((r) => `| \`${r.id}\` | ${r.impact ?? '—'} | ${r.total} | ${[...r.screens].join(', ')} |`),
  '',
]

for (const rule of rules) {
  lines.push(`## \`${rule.id}\` — ${rule.help}`, '', `${rule.total} nodes on ${[...rule.screens].join(', ')}.`, '')
  lines.push(`**What it means.** ${rule.description}`, '')
  lines.push(`**How to fix.** ${REMEDY[rule.id] ?? 'See the axe rule documentation for this rule.'}`, '')
  if (rule.samples.length > 0) {
    lines.push('**What axe saw**', '')
    for (const sample of rule.samples.slice(0, SAMPLES)) {
      lines.push(`- on \`${sample.screen}\``, '', '  ```html', `  ${sample.html}`, '  ```', '')
      if (sample.why) lines.push(`  _${sample.why}_`, '')
    }
  }
}

fs.mkdirSync(path.join(ROOT, '.cache/qa-reports'), { recursive: true })
fs.writeFileSync(
  path.join(ROOT, '.cache/qa-reports/a11y-detail.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), screens, rules: rules.map((r) => ({ ...r, screens: [...r.screens] })) }, null, 2),
)
fs.writeFileSync(path.join(ROOT, 'docs/qa/a11y-detail.md'), lines.join('\n') + '\n')

console.log(`${totalNodes} nodes across ${rules.length} rules → docs/qa/a11y-detail.md`)
for (const rule of rules) console.log(`  ${rule.total.toString().padStart(4)}  ${rule.impact ?? '-'}  ${rule.id}`)
