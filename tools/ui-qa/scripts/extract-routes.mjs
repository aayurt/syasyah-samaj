// Extracts the application route table from apps/billing/src/App.tsx into
// tools/ui-qa/data/routes.json so the screen inventory and the audit runner
// share one source of truth. Read-only.
//
// Usage: node tools/ui-qa/scripts/extract-routes.mjs
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../lib/mcp.mjs'

const APP = path.join(ROOT, 'apps/billing/src/App.tsx')
const src = fs.readFileSync(APP, 'utf8')

/** <Route path="/x" element={<ErrorBoundary><Comp /></ErrorBoundary>} /> */
function componentFor(element) {
  if (!element) return null
  const names = [...element.matchAll(/<([A-Z][A-Za-z0-9_]*)/g)].map((m) => m[1])
  const skip = new Set(['ErrorBoundary', 'Suspense', 'Fragment', 'Navigate', 'Route'])
  return names.find((n) => !skip.has(n)) ?? null
}

const routes = []
const routeRe = /<Route\s+path="([^"]+)"\s+element=\{([\s\S]*?)\}\s*\/>/g
for (const m of src.matchAll(routeRe)) {
  const [, p, element] = m
  routes.push({ path: p, component: componentFor(element), params: /:\w+/.test(p), element: element.replace(/\s+/g, ' ').slice(0, 120) })
}
// Routes rendered without an inline element (children/nested) are kept as declared.
for (const m of src.matchAll(/<Route\s+path="([^"]+)"\s*>/g)) {
  const p = m[1]
  if (!routes.some((r) => r.path === p)) routes.push({ path: p, component: null, params: /:\w+/.test(p), element: '(nested)' })
}

// Nav entries (sidebar) — label + flags, matched to routes for the inventory.
const navRe = /\{\s*to:\s*'([^']+)',\s*label:\s*'([^']+)'([^}]*)\}/g
const nav = []
for (const m of src.matchAll(navRe)) {
  const [, to, label, rest] = m
  nav.push({
    to,
    label,
    centralOnly: /centralOnly:\s*true/.test(rest),
    feature: (rest.match(/feature:\s*'([^']+)'/) || [])[1] ?? null,
    disabled: /disabled:\s*true/.test(rest),
  })
}

// Settings sub-sections (/settings/:section) declared in Settings.tsx.
const settingsSrc = fs.readFileSync(path.join(ROOT, 'apps/billing/src/pages/Settings.tsx'), 'utf8')
const settingsSections = [...settingsSrc.matchAll(/^\s{4,}id:\s*'([a-z-]+)',$/gm)].map((m) => m[1])

const payload = {
  generatedAt: new Date().toISOString(),
  source: 'apps/billing/src/App.tsx',
  counts: { routes: routes.length, nav: nav.length, settingsSections: settingsSections.length },
  routes: routes.sort((a, b) => a.path.localeCompare(b.path)),
  nav,
  settingsSections: [...new Set(settingsSections)],
}
fs.mkdirSync(path.join(ROOT, 'tools/ui-qa/data'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'tools/ui-qa/data/routes.json'), JSON.stringify(payload, null, 2))
console.log(`routes=${payload.counts.routes} nav=${payload.counts.nav} settingsSections=${payload.counts.settingsSections}`)
console.log('wrote tools/ui-qa/data/routes.json')
