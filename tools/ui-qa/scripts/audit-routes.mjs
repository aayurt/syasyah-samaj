// Mode A (exploratory audit) route walker.
//
// Signs in with the Playwright MCP, opens every declared route (optionally
// filtered), and records what the app actually renders: redirect target,
// heading, console errors, failed network requests, and a screenshot for
// anything that fails. Writes data/audit-status.json, which
// build-inventory.mjs folds into docs/qa/screen-inventory.md.
//
// READ-ONLY: it never clicks a submit button, never posts, never deletes.
//
// Usage:
//   node tools/ui-qa/scripts/audit-routes.mjs --email demo@syasyahsamaj.com --password 'SyashaDemo2026!'
//   node tools/ui-qa/scripts/audit-routes.mjs --only '^/reports' --limit 10
import fs from 'node:fs'
import path from 'node:path'
import { startMcp, ROOT } from '../lib/mcp.mjs'
import { ensureSession, chooseParentCompany } from '../lib/session.mjs'

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : dflt
}
const ORIGIN = arg('origin', process.env.UI_QA_ORIGIN || 'https://sysyah.local')
const EMAIL = arg('email', process.env.UI_QA_EMAIL || 'demo@syasyahsamaj.com')
const PASSWORD = arg('password', process.env.UI_QA_PASSWORD || 'SyashaDemo2026!')
const ONLY = arg('only', null) ? new RegExp(arg('only', null)) : null
const LIMIT = Number(arg('limit', '0')) || Infinity
const SETTLE = Number(arg('settle', '2500'))
// Single source of truth shared with build-inventory and the e2e navigation spec, so
// all three tools agree on which redirects are correct behaviour.
const KNOWN_REDIRECTS = (() => {
  try {
    const source = fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/known-redirects.json'), 'utf8')
    return JSON.parse(source).redirects ?? {}
  } catch {
    return {}
  }
})()

const OUT = path.join(ROOT, 'tools/ui-qa/data/audit-status.json')
const SHOTS = path.join(ROOT, '.cache/pw-mcp-out/audit')

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/ui-qa/data/routes.json'), 'utf8'))
let targets = data.routes.filter((r) => !r.params && r.path !== '*')
if (ONLY) targets = targets.filter((r) => ONLY.test(r.path))
targets = targets.slice(0, LIMIT)

const { call, close } = await startMcp()
const results = { generatedAt: new Date().toISOString(), origin: ORIGIN, role: EMAIL, routes: {} }
const log = (...a) => console.log(...a)

function parseSnapshot(text) {
  const heading = (text.match(/- heading "([^"]+)"(?: \[level=\d+\])?/) || [])[1] ?? null
  const headings = [...text.matchAll(/- heading "([^"]+)"/g)].map((m) => m[1]).slice(0, 6)
  const buttons = [...text.matchAll(/- (?:button|link) "([^"]+)"/g)].map((m) => m[1]).slice(0, 40)
  const testids = [...text.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1])
  const url = (text.match(/- Page URL: (\S+)/) || [])[1] ?? null
  const body = text.split('### Snapshot')[1] || ''
  return { heading, headings, buttons, testids, url, body: body.slice(0, 4000) }
}

try {
  // Console/network are cumulative per page; snapshot counts before each route.
  let consoleSeen = 0
  const netSeen = new Set()

  const session = await ensureSession(call, { origin: ORIGIN, email: EMAIL, password: PASSWORD })
  log('session:', JSON.stringify(session.steps))

  const pick = await chooseParentCompany(call)
  if (pick.chosen === false && /no selectable company card/.test(pick.detail)) {
    log('BLOCKED at company chooser:', pick.detail)
    results.blockedAtCompanyChooser = pick.detail
  } else if (pick.chosen !== false) {
    log('company:', pick.detail)
    results.company = pick.detail
  }

  let i = 0
  for (const r of targets) {
    i++
    // The SPA lives under /app; loading bare `/` lets the proxy bounce to a
    // different port, which shares no cookies/localStorage with the app origin.
    const url = `${ORIGIN}/app${r.path === '/' ? '/' : r.path}`
    // A full page load clears the browser's console buffer, so the "new messages"
    // baseline must reset per route; carrying it over attributed earlier errors to
    // later screens.
    consoleSeen = 0
    const nav = await call('browser_navigate', { url }, { timeout: 120000 })
    await call('browser_wait_for', { time: Math.max(1, Math.round(SETTLE / 1000)) })
    const snap = await call('browser_snapshot', {})
    const parsed = parseSnapshot(snap.text)
    const cons = await call('browser_console_messages', { level: 'error' })
    const consLines = cons.text.split('\n').filter((l) => /^\s*(Error|\[ERROR\]|Uncaught)/i.test(l))
    const newCons = consLines.slice(consoleSeen)
    consoleSeen = consLines.length
    const net = await call('browser_network_requests', {})
    const failures = net.text
      .split('\n')
      .filter((l) => /\[(4\d\d|5\d\d)\]|\[FAILED\]|=> \[4|=> \[5/.test(l))
      .filter((l) => !netSeen.has(l))
    failures.forEach((l) => netSeen.add(l))

    const redirectedTo = parsed.url ? new URL(parsed.url).pathname : null
    const knownTo = KNOWN_REDIRECTS[r.path]
    const expectedPath = knownTo ? (knownTo.startsWith('/app') ? knownTo : `/app${knownTo}`) : null
    const redirected =
      Boolean(redirectedTo) &&
      !(expectedPath && (redirectedTo === expectedPath || redirectedTo === `${expectedPath}/`))
      && redirectedTo !== `/app${r.path === '/' ? '/' : r.path}`
    const ok = nav.ok && !redirected && newCons.length === 0

    results.routes[r.path] = {
      ok,
      url: parsed.url,
      redirectedTo: redirectedTo && redirectedTo !== `/app${r.path === '/' ? '/' : r.path}` ? redirectedTo : null,
      heading: parsed.heading,
      headings: parsed.headings,
      buttons: parsed.buttons,
      testids: parsed.testids,
      consoleErrors: newCons.slice(0, 10),
      networkFailures: failures.slice(0, 10),
      ms: nav.ms,
    }
    log(`${ok ? 'ok  ' : 'FAIL'} ${String(i).padStart(2)}/${targets.length} ${r.path} -> ${parsed.url} | ${parsed.heading ?? '(no heading)'}${redirected ? ' [redirect]' : ''}${newCons.length ? ` [${newCons.length} console]` : ''}`)

    if (!ok) {
      fs.mkdirSync(SHOTS, { recursive: true })
      const name = r.path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'root'
      await call('browser_take_screenshot', { filename: `${name}.png` })
    }
  }
} catch (e) {
  results.error = e.message
  log('ERROR', e.message)
} finally {
  results.summary = {
    total: Object.keys(results.routes).length,
    ok: Object.values(results.routes).filter((r) => r.ok).length,
    failed: Object.values(results.routes).filter((r) => !r.ok).length,
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2))
  log('summary:', JSON.stringify(results.summary), '->', OUT.replace(ROOT + '/', ''))
  await close()
  process.exitCode = results.summary.failed || results.error ? 1 : 0
}
