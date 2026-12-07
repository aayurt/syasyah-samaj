import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'

/**
 * Route sweep: every route the SPA declares must mount, render a heading, and stay
 * free of 5xx responses and uncaught exceptions.
 *
 * The route list is generated from apps/billing/src/App.tsx by
 * tools/ui-qa/scripts/extract-routes.mjs, so this suite follows the app instead of
 * drifting from it. Routes listed in `KNOWN_REDIRECTS` are expected to move; they are
 * asserted as redirects rather than silently passing.
 */
const ROUTES_FILE = path.resolve(__dirname, '../../../../tools/ui-qa/data/routes.json')

// Redirects that are correct behaviour, not defects. Shared with the inventory builder and
// the MCP audit so all three tools agree on what "expected" means.
const REDIRECTS_FILE = path.resolve(__dirname, '../../../../tools/ui-qa/data/known-redirects.json')
const KNOWN_REDIRECTS: Record<string, string> = Object.fromEntries(
  Object.entries(JSON.parse(fs.readFileSync(REDIRECTS_FILE, 'utf8')).redirects as Record<string, string>).map(
    ([from, to]) => [from, to.startsWith('/app') ? to : `/app${to}`],
  ),
)

type RouteEntry = { path: string; params?: boolean; component?: string | null }
const declared: RouteEntry[] = JSON.parse(fs.readFileSync(ROUTES_FILE, 'utf8')).routes ?? []

// `*` is the catch-all redirect, and parameterised routes need a real document id,
// so both are covered by targeted specs rather than a blind sweep.
const parameterised = declared.filter((r) => r.params || r.path.includes(':'))
const routes = declared.map((r) => r.path).filter((p) => p !== '*' && !p.includes(':'))

test(`route sweep covers the declared routes (${routes.length} swept, ${parameterised.length} parameterised)`, async () => {
  expect(routes.length, 'routes.json must not be empty — run `pnpm --dir tools/ui-qa routes`').toBeGreaterThan(50)
  test.info().annotations.push({ type: 'parameterised', description: parameterised.map((r) => r.path).join(', ') })
})

// `routes.json` mirrors App.tsx verbatim, and App.tsx declares two paths twice
// (`/payroll/settings`, `/vouchers` — finding F-011). Index the titles so the suite stays
// runnable, and keep the duplicate in view instead of hiding it with a Set.
for (const [index, route] of routes.entries()) {
  test(`route ${index + 1}/${routes.length} ${route}`, async ({ page }) => {
    test.setTimeout(120_000)
    const failures: string[] = []
    const consoleErrors: string[] = []
    page.on('response', (r) => {
      const url = r.url()
      if (r.status() >= 500 && url.includes('/api/')) failures.push(`${r.status()} ${url}`)
    })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message.split('\n')[0]}`))
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200))
    })

    const target = route === '/' ? '/app' : `/app${route}`
    await page.goto(`${ORIGIN}${target}`, { waitUntil: 'domcontentloaded' })

    // The shell renders a "Loading…" placeholder until better-auth resolves the session.
    await page
      .waitForFunction(() => !document.body.innerText.trim().startsWith('Loading'), { timeout: 60_000 })
      .catch(() => {})
    await page.waitForTimeout(1_200)

    const heading = await page.locator('h1, h2').first().textContent().catch(() => null)
    expect(heading, `${route} must render a heading`).toBeTruthy()

    const expectedRedirect = KNOWN_REDIRECTS[route]
    if (expectedRedirect) {
      // Compare pathnames: the app may normalise the origin (it answers on :8443 too) and
      // appends a trailing slash. Poll rather than read once: during boot the router mounts
      // while the active company is still resolving, so a feature-gated route can be
      // reachable for a few hundred ms before the configuration snapshot removes it and the
      // wildcard redirect fires. Polling keeps the assertion about the final destination.
      await expect
        .poll(
          () => new URL(page.url()).pathname.replace(/\/+$/, '') || '/',
          { timeout: 15_000, message: `${route} must redirect to ${expectedRedirect}` },
        )
        .toBe(expectedRedirect.replace(/\/+$/, ''))
    }

    expect(failures, `server errors on ${route}`).toEqual([])
    // Console noise is reported separately: React warnings are tracked as findings but
    // should not mask a real navigation failure in this sweep.
    if (consoleErrors.length) console.log(`console errors on ${route}: ${consoleErrors.slice(0, 3).join(' | ')}`)
  })
}
