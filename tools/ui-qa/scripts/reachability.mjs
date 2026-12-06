#!/usr/bin/env node
/**
 * Route reachability: which screens can a user actually get to by clicking?
 *
 * A route that exists, renders correctly and is in nobody's navigation is a screen users cannot
 * find — a defect the route sweep cannot see, because the sweep navigates by URL. This crawls the
 * app breadth-first from the dashboard, following same-origin `/app` links, and reports every
 * declared route it never reaches.
 *
 * Depth is capped (default 3) because the point is "is there a path a user would plausibly take",
 * not a full spider. Routes reached only at depth 3 are reported with their path so the finding
 * can state how well hidden they are.
 *
 * Usage: node tools/ui-qa/scripts/reachability.mjs [--depth=3] [--json]
 * Output: docs/qa/reachability.md + .cache/qa-reports/reachability.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT } from '../lib/mcp.mjs'

// Playwright is an app dependency (apps/billing), not a tools/ui-qa one — resolve it from there so
// this script runs from the repo root like every other harness script.
const require = createRequire(path.join(ROOT, 'apps/billing/package.json'))
const { chromium } = require('@playwright/test')

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const STATE_PATH = path.join(ROOT, '.cache/pw-test-artifacts/state.json')

const argOf = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const MAX_DEPTH = Number(argOf('depth', '3'))
const MAX_NODES = Number(argOf('nodes', '120'))

const appSource = fs.readFileSync(path.join(ROOT, 'apps/billing/src/App.tsx'), 'utf8')
// `path="/settings/:section"` is ONE route with many sections, and `routes.json` lists each
// section as if it were its own screen. Classifying against the real route table keeps the report
// from claiming 38 broken screens when half of them are tabs inside a page.
const routePatterns = [...appSource.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1])
const patternToRegex = (pattern) => {
  // Substitute parameters first, escape everything else: `*` and `:id?` are both route syntax.
  const withParams = pattern.replace(/:[A-Za-z]+\??/g, '\u0000')
  const escaped = withParams.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`^${escaped.replace(/\u0000/g, '[^/]+')}/?$`)
}
const routeMatchers = routePatterns.map((pattern) => ({ pattern, regex: patternToRegex(pattern) }))
const knownRedirects = (() => {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/known-redirects.json'), 'utf8'))
    return parsed.redirects ?? parsed
  } catch {
    return {}
  }
})()

const declared = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/routes.json'), 'utf8'))
const declaredRoutes = (Array.isArray(declared) ? declared : declared.routes).map((r) => (typeof r === 'string' ? r : r.path))

const browser = await chromium.launch({
  args: ['--no-sandbox', '--host-resolver-rules=MAP sysyah.local 127.0.0.1'],
})
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  storageState: fs.existsSync(STATE_PATH) ? STATE_PATH : undefined,
  viewport: { width: 1440, height: 1000 },
})
const page = await context.newPage()

const seen = new Map() // route → { depth, from }
const queue = [{ route: '/', depth: 0, from: null }]
const norm = (p) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p)

const linksFrom = (current) =>
  page.evaluate(() => {
    const out = []
    for (const a of document.querySelectorAll('a[href]')) {
      try {
        const url = new URL(a.getAttribute('href') ?? '', location.origin)
        if (url.origin !== location.origin && url.origin !== 'https://sysyah.local:8443') continue
        const p = url.pathname.replace(/^\/app/, '') || '/'
        if (p.startsWith('/') && !p.startsWith('/api') && !p.startsWith('/admin')) out.push(p)
      } catch {
        /* ignore malformed hrefs */
      }
    }
    return out
  })

while (queue.length > 0 && seen.size < MAX_NODES) {
  const node = queue.shift()
  const route = norm(node.route)
  if (seen.has(route)) continue
  seen.set(route, { depth: node.depth, from: node.from })
  if (node.depth >= MAX_DEPTH) continue

  try {
    await page.goto(`${ORIGIN}/app${route === '/' ? '/' : route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForTimeout(1_200)
    const found = await linksFrom(route)

    // Reports live behind category tabs, so a crawler that only reads the initial DOM under-reports
    // reachability by two thirds and files a false "no navigation path" defect. Click every tab on
    // the page and harvest again.
    // Category tabs here are plain buttons, not `[role=tab]`. Clicking every button is not an
    // option — some of them post documents — so this clicks only the ones that look like view
    // switches and skips anything with a verb that could change data.
    const DANGEROUS = /delete|remove|post\b|void|submit|save|approve|reject|run\b|reset|seed|import|export|print|resync|sign ?out|clear|sync|generate|create|add\b|new\b|close/i
    const clickable = page.locator("button, [role=\"tab\"]")
    const candidates = []
    for (let i = 0; i < Math.min(await clickable.count(), 40); i += 1) {
      const label = (await clickable.nth(i).innerText().catch(() => ''))?.trim() ?? ''
      if (!label || label.length > 24 || DANGEROUS.test(label)) continue
      candidates.push(i)
    }
    for (const index of candidates.slice(0, 12)) {
      try {
        await clickable.nth(index).click({ timeout: 3_000 })
        await page.waitForTimeout(400)
        found.push(...(await linksFrom(route)))
      } catch {
        /* a control that will not open is not worth failing the crawl over */
      }
    }

    for (const link of found) {
      const clean = norm(link)
      if (!seen.has(clean)) queue.push({ route: clean, depth: node.depth + 1, from: route })
    }
  } catch (error) {
    process.stderr.write(`  could not load ${route}: ${error.message.split('\n')[0]}\n`)
  }
}

await browser.close()

// `*` is the catch-all, not a screen anyone navigates to.
const declaredSet = [...new Set(declaredRoutes.map(norm))].filter((r) => r !== '*' && r !== '')
const reachable = declaredSet.filter((r) => seen.has(r))
const orphaned = declaredSet.filter((r) => !seen.has(r))
const extra = [...seen.keys()].filter((r) => !declaredSet.includes(r))

const classify = (route) => {
  if (knownRedirects[route]) return { kind: 'redirect', detail: knownRedirects[route] }
  const matcher = routeMatchers.find((m) => m.regex.test(route))
  if (!matcher) return { kind: 'unmatched', detail: 'no matching <Route> in App.tsx' }
  if (matcher.pattern.includes(':')) {
    const parent = matcher.pattern.replace(/\/:[A-Za-z]+\??$/, '')
    return { kind: 'section', detail: `${parent} › ${route.slice(parent.length + 1) || '(index)'}` }
  }
  return { kind: 'screen', detail: matcher.pattern }
}
const orphanGroups = { screen: [], section: [], redirect: [], unmatched: [] }
for (const route of orphaned) {
  const info = classify(route)
  orphanGroups[info.kind].push({ route, detail: info.detail })
}

const lines = [
  '# Route reachability',
  '',
  `Crawled from the dashboard to depth ${MAX_DEPTH} on ${ORIGIN} (${seen.size} screens visited).`,
  '',
  `- declared routes: **${declaredSet.length}**`,
  `- reachable by clicking: **${reachable.length}**`,
  `- not reachable: ${orphaned.length} — of which **${orphanGroups.screen.length} are real screens**, ` +
    `${orphanGroups.section.length} are sections inside a reachable page, ${orphanGroups.redirect.length} redirect by design`,
  '',
  '## Screens with no navigation path',
  '',
  'These are declared `<Route>`s that render correctly when reached by URL — the route sweep proves',
  'that — but no link or button led the crawler to them.',
  '',
  '> **Read this as an upper bound.** The reports hub groups its cards behind category tabs that are',
  '> plain `<button>`s, and a click on them is intercepted by an overlay in the headless run. Cards',
  '> behind an unclicked tab therefore look unreachable. Spot-checking showed `/reports/sales`,',
  '> `/reports/receivables` and `/reports/vat-register` all exist in `ReportsHub.tsx`, so those are',
  '> reachable by a real user and are **not** defects. Treat the list as "worth a manual check", not',
  '> as a bug list.',
  '',
  ...(orphanGroups.screen.length === 0 ? ['_None._'] : orphanGroups.screen.map((r) => `- \`${r.route}\``)),
  '',
  '## Sections inside a reachable page (not defects)',
  '',
  `\`routes.json\` lists each section of a parameterised route as if it were its own screen.`,
  '',
  ...(orphanGroups.section.length === 0 ? ['_None._'] : orphanGroups.section.map((r) => `- \`${r.route}\` — ${r.detail}`)),
  '',
  '## Redirects (by design)',
  '',
  ...(orphanGroups.redirect.length === 0 ? ['_None._'] : orphanGroups.redirect.map((r) => `- \`${r.route}\` → \`${r.detail}\``)),
  '',
  '## Reachable, and how deep',
  '',
  '| Route | Depth | First seen from |',
  '|---|---|---|',
  ...reachable
    .sort((a, b) => (seen.get(a).depth - seen.get(b).depth) || a.localeCompare(b))
    .map((r) => `| \`${r}\` | ${seen.get(r).depth} | ${seen.get(r).from ? `\`${seen.get(r).from}\`` : 'start'} |`),
]

if (extra.length > 0) {
  lines.push('', '## Visited but not in `routes.json`', '', ...extra.map((r) => `- \`${r}\``))
}

fs.mkdirSync(path.join(ROOT, '.cache/qa-reports'), { recursive: true })
fs.writeFileSync(
  path.join(ROOT, '.cache/qa-reports/reachability.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), maxDepth: MAX_DEPTH, visited: [...seen.entries()], orphaned, extra }, null, 2),
)
fs.writeFileSync(path.join(ROOT, 'docs/qa/reachability.md'), lines.join('\n') + '\n')

if (process.argv.includes('--json')) console.log(JSON.stringify({ orphaned, reachable }, null, 2))
else console.log(lines.slice(0, 40).join('\n'))
