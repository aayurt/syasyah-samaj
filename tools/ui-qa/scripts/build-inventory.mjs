// Builds docs/qa/screen-inventory.md from data/routes.json plus any live audit
// results in data/audit-status.json (written by scripts/audit-routes.mjs).
//
// Usage: node tools/ui-qa/scripts/build-inventory.mjs
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../lib/mcp.mjs'

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/routes.json'), 'utf8'))
const statusPath = path.join(ROOT, 'tools/ui-qa/data/audit-status.json')
const status = fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, 'utf8')) : { routes: {} }
const byPath = status.routes || {}

const navByTo = new Map()
for (const n of data.nav) if (!navByTo.has(n.to)) navByTo.set(n.to, n)

const groupOf = (p) => {
  if (p === '/') return 'Overview'
  if (p.startsWith('/payroll')) return 'Payroll'
  if (p.startsWith('/reports')) return 'Reports'
  if (p.startsWith('/settings')) return 'Settings'
  if (p.startsWith('/setup')) return 'Onboarding'
  if (p.startsWith('/accounts') || p.startsWith('/account-mappings') || p.startsWith('/opening-balances') || p.startsWith('/membership-types')) return 'Masters'
  if (p.startsWith('/vouchers') || p.startsWith('/transfers') || p.startsWith('/journal') || p.startsWith('/daybooks') || p.startsWith('/expense-claims') || p.startsWith('/recurring-billing') || p.startsWith('/bank-reconciliation')) return 'Transactions'
  if (p === '/parties' || p === '/members' || p === '/inventory' || p === '/fixed-assets') return 'Operations'
  if (p === '/trial-balance' || p === '/aging') return 'Reports'
  if (p === '/audit' || p === '/data-management' || p === '/ai' || p === '/activity' || p === '/posting') return 'Admin'
  return 'Other'
}

const gate = (r) => {
  const n = navByTo.get(r.path)
  const bits = []
  if (n?.centralOnly) bits.push('central only')
  if (n?.feature) bits.push(`feature: ${n.feature}`)
  if (n?.disabled) bits.push('nav disabled')
  if (r.params) bits.push('parameterised')
  return bits.join(', ') || '—'
}

// Redirects that are correct behaviour, so a non-'ok' audit result on them is expected.
const knownRedirects = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/known-redirects.json'), 'utf8'),
).redirects

const statusFor = (p) => {
  const s = byPath[p]
  if (!s) return 'not audited'
  const redirectTo = knownRedirects[p]
  if (redirectTo && !s.ok) return `redirect → \`${redirectTo}\` (by design)`
  const bits = [s.ok ? 'ok' : 'FAIL']
  if (s.http) bits.push(String(s.http))
  if (s.heading) bits.push(`"${String(s.heading).slice(0, 40)}"`)
  if (s.consoleErrors?.length) bits.push(`${s.consoleErrors.length} console err`)
  if (s.networkFailures?.length) bits.push(`${s.networkFailures.length} net fail`)
  return bits.join(' · ')
}

const groups = new Map()
for (const r of data.routes) {
  const g = groupOf(r.path)
  if (!groups.has(g)) groups.set(g, [])
  groups.get(g).push(r)
}

const audited = Object.keys(byPath).length
const lines = []
lines.push('# Application screen inventory\n')
lines.push('Generated from `apps/billing/src/App.tsx` by `tools/ui-qa/scripts/build-inventory.mjs`.')
lines.push(`Routes declared: **${data.routes.length}** · sidebar nav entries: **${data.nav.length}** · settings sub-sections: **${data.settingsSections.length}** · live-audited: **${audited}**\n`)
lines.push('Live status comes from an authenticated Playwright MCP run against `https://sysyah.local` (`scripts/audit-routes.mjs`). "not audited" means exactly that — nothing has been assumed.\n')
lines.push('| Route | Component | Nav label | Gating | Live status |')
lines.push('|---|---|---|---|---|')
for (const g of ['Overview', 'Onboarding', 'Transactions', 'Masters', 'Operations', 'Reports', 'Payroll', 'Admin', 'Settings', 'Other']) {
  const rows = groups.get(g)
  if (!rows?.length) continue
  lines.push(`| **${g}** | | | | |`)
  for (const r of rows) {
    const n = navByTo.get(r.path)
    lines.push(`| \`${r.path}\` | ${r.component ?? '—'} | ${n ? n.label : '—'} | ${gate(r)} | ${statusFor(r.path)} |`)
  }
}
lines.push('\n## Settings sub-sections\n')
lines.push(data.settingsSections.map((s) => `- \`/settings/${s}\``).join('\n'))
lines.push('\n## Routes not reachable from the sidebar\n')
const navTargets = new Set(data.nav.map((n) => n.to))
lines.push(data.routes.filter((r) => !navTargets.has(r.path)).map((r) => `- \`${r.path}\` (${r.component ?? 'nested'})`).join('\n'))

fs.mkdirSync(path.join(ROOT, 'docs/qa'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'docs/qa/screen-inventory.md'), lines.join('\n') + '\n')
console.log(`wrote docs/qa/screen-inventory.md (${data.routes.length} routes, ${audited} audited)`)
