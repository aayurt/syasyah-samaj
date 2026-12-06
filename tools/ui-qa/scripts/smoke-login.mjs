// End-to-end smoke: prove the Playwright MCP can open the real app, sign in
// with a real account, and expose the authenticated shell.
// Read-only: it never submits a transaction.
//
// Usage: node tools/ui-qa/scripts/smoke-login.mjs [email] [password]
import fs from 'node:fs/promises'
import path from 'node:path'
import { startMcp, refsFor, ROOT } from '../lib/mcp.mjs'
import { signOut } from '../lib/session.mjs'

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const EMAIL = process.argv[2] || process.env.UI_QA_EMAIL || 'central.treasurer@syasyahsamaj.com'
const PASSWORD = process.argv[3] || process.env.UI_QA_PASSWORD || 'Syasyah@2081'

const log = (...a) => console.log(...a)
const { call, close } = await startMcp()
const report = { origin: ORIGIN, email: EMAIL, steps: [] }
const step = (name, result, extra = {}) => {
  report.steps.push({ name, ok: result.ok, ms: result.ms, ...extra })
  log(`${result.ok ? 'PASS' : 'FAIL'} ${name} (${result.ms}ms)`)
  return result
}

try {
  step('navigate', await call('browser_navigate', { url: `${ORIGIN}/app/` }))
  // The MCP profile keeps cookies across runs, so the browser may still hold a
  // session from an earlier test. This smoke test proves a *fresh* sign-in, so
  // clear the session first instead of failing when the app opens signed in.
  const out = await signOut(call, { origin: ORIGIN })
  log(`  session cleared: ${out.signedOut} (was ${out.before}, now ${out.after})`)
  if (!out.signedOut) log('  warning: still signed in — the form assertions below will fail')
  // The SPA boots in ~6s and shows a "Loading…" placeholder; wait for the real form.
  // browser_wait_for's wait budget is `time` (seconds); it has no `timeout` arg.
  step('wait:login-form', await call('browser_wait_for', { text: 'Sign in', time: 30 }))

  let snap = step('snapshot:login', await call('browser_snapshot', {}))
  const emailRefs = refsFor(snap.text, /textbox.*(?:"Email"|Email)/i)
  const passRefs = refsFor(snap.text, /textbox.*Password/i)
  log('  email fields:', emailRefs.map((r) => r.ref).join(',') || 'none')
  log('  password fields:', passRefs.map((r) => r.ref).join(',') || 'none')

  if (!emailRefs.length || !passRefs.length) {
    await fs.mkdir(path.join(ROOT, 'tools/ui-qa/.tmp'), { recursive: true })
    await fs.writeFile(path.join(ROOT, 'tools/ui-qa/.tmp/login-snapshot.yml'), snap.text)
    throw new Error('could not locate login fields; snapshot saved to tools/ui-qa/.tmp/login-snapshot.yml')
  }

  step('fill:email', await call('browser_type', { element: 'Email field', target: emailRefs[0].ref, text: EMAIL }))
  step('fill:password', await call('browser_type', { element: 'Password field', target: passRefs[0].ref, text: PASSWORD }))

  // The sign-in control is a submit button inside the form; prefer its own ref,
  // fall back to the button that follows the password field in the snapshot.
  const buttons = refsFor(snap.text, /button.*Sign in/i)
  const signInTarget = buttons.length ? buttons[0].ref : passRefs[0].ref
  step('click:signin', await call('browser_click', { element: 'Sign in button', target: signInTarget }))

  // Wait for the login form to actually leave the page — the button shows
  // "Signing in…" while the better-auth round-trip is in flight. Keep the budget
  // generous (`time` is the max wait in seconds): it costs nothing when sign-in
  // is quick, and absorbs a cold Next.js compile.
  step('wait:authenticated', await call('browser_wait_for', { textGone: 'Sign in to access the billing dashboard', time: 30 }))
  await new Promise((r) => setTimeout(r, 1500))
  snap = step('snapshot:after-login', await call('browser_snapshot', {}))
  report.url = (snap.text.match(/- Page URL: (\S+)/) || [])[1] || null
  report.title = (snap.text.match(/- Page Title: (.*)/) || [])[1] || null
  report.testids = [...snap.text.matchAll(/\[data-testid="([^"]+)"\]/g)].map((m) => m[1])

  const console_ = step('console-errors', await call('browser_console_messages', { level: 'error' }))
  const net = step('network-failures', await call('browser_network_requests', {}))
  report.networkFailures = net.text.split('\n').filter((l) => /50[0-9]|40[0-9]|failed/i.test(l)).slice(0, 10)
  report.consoleErrors = console_.text.split('\n').filter((l) => l.trim() && !/^###/.test(l)).slice(0, 15)

  const shot = await call('browser_take_screenshot', { filename: 'smoke-login.png' })
  step('screenshot', shot)

  await fs.mkdir(path.join(ROOT, 'tools/ui-qa/.tmp'), { recursive: true })
  await fs.writeFile(path.join(ROOT, '.cache/pw-mcp-out/login-after.yml'), snap.text)
  log('\nURL:', report.url, '| TITLE:', report.title)
  log('data-testid seen:', report.testids.length)
  log('console errors:', report.consoleErrors.length, '| network failures:', report.networkFailures.length)
  if (report.consoleErrors.length) log(report.consoleErrors.join('\n'))
  if (report.networkFailures.length) log(report.networkFailures.join('\n'))
} catch (e) {
  report.error = e.message
  log('ERROR', e.message)
} finally {
  await close()
  await fs.mkdir(path.join(ROOT, 'tools/ui-qa/.tmp'), { recursive: true })
  await fs.writeFile(path.join(ROOT, 'tools/ui-qa/.tmp/smoke-login.json'), JSON.stringify(report, null, 2))
  process.exitCode = report.steps.every((s) => s.ok) && !report.error ? 0 : 1
}
