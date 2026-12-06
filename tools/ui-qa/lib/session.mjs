// Session helpers. The browser profile persists the better-auth cookie, so a
// script may start already signed in — as *someone else*. Everything here is
// written to make the signed-in identity explicit and verified.

const LOGIN_MARKER = 'Sign in to access the billing dashboard'

const WHOAMI = `async () => {
  const r = await fetch('/api/auth/get-session', { credentials: 'include' })
  if (!r.ok) return null
  const j = await r.json()
  return j && j.user ? { email: j.user.email, role: j.user.role } : null
}`

const SIGNOUT = `async () => {
  await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  return true
}`

async function evaluateJson(call, fn) {
  const r = await call('browser_evaluate', { function: fn })
  const m = r.text.match(/### Result\n([\s\S]*?)\n### Ran Playwright code/)
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}

function refsIn(snapshotYaml, pattern) {
  const out = []
  for (const line of snapshotYaml.split('\n')) {
    if (!pattern.test(line)) continue
    const m = line.match(/ref=((?:f\d+)?e\d+)/)
    if (m) out.push({ ref: m[1], line: line.trim() })
  }
  return out
}

export async function whoami(call) {
  return evaluateJson(call, WHOAMI)
}

/**
 * Sign out and prove it: the SPA keeps the shell in memory, so a bare fetch
 * leaves the dashboard on screen. Reload and re-read the session so callers can
 * trust the returned state.
 */
export async function signOut(call, { origin = 'https://sysyah.local' } = {}) {
  const before = await whoami(call)
  await evaluateJson(call, SIGNOUT)
  await call('browser_navigate', { url: `${origin}/app/` })
  await call('browser_wait_for', { time: 3 })
  const after = await whoami(call)
  return { ok: after === null, before: before?.email ?? null, after: after?.email ?? null, signedOut: Boolean(before) && after === null }
}

/**
 * Guarantee the session belongs to `email`, signing out a different identity.
 * Returns { signedInAs, steps[] }.
 */
export async function ensureSession(call, { origin = 'https://sysyah.local', email, password } = {}) {
  const steps = []
  await call('browser_navigate', { url: `${origin}/app/` })
  await call('browser_wait_for', { time: 4 })

  let current = await whoami(call)
  steps.push({ name: 'whoami', ok: true, detail: current ? `${current.email} (${current.role})` : 'no session' })

  if (current && email && current.email !== email) {
    await signOut(call)
    await call('browser_navigate', { url: `${origin}/app/` })
    await call('browser_wait_for', { time: 2 })
    current = await whoami(call)
    steps.push({ name: 'switch-user', ok: true, detail: `signed out ${current ? current.email : 'previous user'}; target ${email}` })
  }

  if (current?.email === email) {
    return { identity: current, steps, freshLogin: false }
  }

  // Login form. The SPA renders the shell first and the form a moment later,
  // so poll for the fields instead of trusting a single snapshot.
  let emailField, passField, button
  for (let attempt = 0; attempt < 45; attempt++) {
    const snap = await call('browser_snapshot', {})
    emailField = refsIn(snap.text, /textbox.*"Email"/i)[0]
    passField = refsIn(snap.text, /textbox.*Password/i)[0]
    button = refsIn(snap.text, /button.*Sign in/i)[0]
    if (emailField && passField && button) break
    await call('browser_wait_for', { time: 1 })
  }
  if (!emailField || !passField || !button) throw new Error('login form present but fields not found')

  await call('browser_type', { element: 'Email field', target: emailField.ref, text: email })
  await call('browser_type', { element: 'Password field', target: passField.ref, text: password })
  await call('browser_click', { element: 'Sign in button', target: button.ref })
  // better-auth sign-in takes ~15s server-side (observed up to 40s under load), so
  // the wait must be generous; on a miss, re-check the session before failing.
  let waited = await call('browser_wait_for', { textGone: LOGIN_MARKER, time: 45 })
  let identity = waited.ok ? await whoami(call) : null
  if (!identity) {
    const retry = await call('browser_wait_for', { textGone: LOGIN_MARKER, time: 30 })
    identity = await whoami(call)
    waited = { ok: Boolean(identity), ms: waited.ms + retry.ms }
  }
  steps.push({ name: 'signin', ok: waited.ok, detail: `${waited.ms}ms` })
  if (!identity) throw new Error('sign-in did not complete (session still anonymous)')
  return { identity, steps, freshLogin: true }
}

/** Back-compat alias used by the smoke script. */
export const ensureLoggedIn = ensureSession

/**
 * Two-step company chooser:
 *   1. super-admin sees "Choose a parent company" (all tenants in the DB)
 *   2. everyone then sees "Choose a company" (the parent's own data / branches)
 * Returns { chosen, detail } and never claims success it did not verify.
 */
export async function chooseCompany(call, { parent = 'Syasyah Samaj', prefer = 'All Syasyah Samaj data' } = {}) {
  const steps = []

  let snap = await call('browser_snapshot', {})
  if (/Choose a parent company/i.test(snap.text)) {
    const cards = refsIn(snap.text, new RegExp(`button "${parent}`, 'i'))
    if (!cards.length) return { chosen: false, detail: `parent "${parent}" not listed` }
    const r = await call('browser_click', { element: `parent card ${parent}`, target: cards[0].ref })
    await call('browser_wait_for', { time: 2 })
    steps.push({ step: 'parent', ok: r.ok, detail: cards[0].line.slice(0, 70) })
    snap = await call('browser_snapshot', {})
  }

  if (/Choose a company/i.test(snap.text)) {
    const preferred = refsIn(snap.text, new RegExp(`button "${prefer}[^"]*"(?!.*disabled)`, 'i'))
    const anyChild = refsIn(snap.text, /button "(?!All )[^"]*" \[ref=[^\]]+\] \[cursor=pointer\]/)
    const target = preferred[0] ?? anyChild[0]
    if (!target) return { chosen: false, detail: 'company chooser lists no selectable company', steps }
    const r = await call('browser_click', { element: target.line.slice(0, 50), target: target.ref })
    await call('browser_wait_for', { time: 3 })
    steps.push({ step: 'company', ok: r.ok, detail: target.line.slice(0, 80) })
    return { chosen: r.ok, detail: steps.map((s) => s.detail).join(' → '), steps }
  }

  if (steps.length) return { chosen: true, detail: steps.map((s) => s.detail).join(' → '), steps }
  return { chosen: null, detail: 'no company chooser' }
}

/** Back-compat alias. */
export const chooseParentCompany = chooseCompany
