import { test, expect } from '@playwright/test'

/**
 * The authentication boundary, from the outside.
 *
 * Every other spec in this suite runs with a saved session, which is exactly the state in which
 * an unauthenticated bypass never shows up. These tests deliberately start with **no** cookies
 * and no storage: if the SPA ever renders tenant data before the server has confirmed a
 * session, or an API route answers without one, it appears here.
 *
 * Read-only. Nothing is created, and the signed-out state lives in a throwaway context.
 */

test.use({ storageState: { cookies: [], origins: [] } })

const PROTECTED_PAGES = ['/app/accounts', '/app/vouchers', '/app/settings', '/app/users']

for (const route of PROTECTED_PAGES) {
  test(`${route} refuses an anonymous visitor`, async ({ page }) => {
    await page.goto(route)
    await page.waitForTimeout(4_000)

    const body = await page.evaluate(() => document.body.innerText)
    // Either the app sends you to a login screen, or the Payload shell answers 4xx — both are
    // acceptable; rendering the module is not.
    const loginShown = /sign in to access|email|password/i.test(body)
    const payloadDenied = /not allowed|unauthorized|forbidden|404/i.test(body)
    expect(loginShown || payloadDenied, `${route} rendered something other than a login wall`).toBe(true)

    // And no data leaked into the page on the way.
    const leaked = await page.evaluate(() => document.body.innerText.match(/Total Balance|Chart of Accounts|Voucher No/gi) || [])
    expect(leaked, `${route} exposed module content before authentication`).toEqual([])
  })
}

test('the API refuses an anonymous caller', async ({ request }) => {
  // 401/403 are both correct; 200 with documents is the defect this test exists for.
  for (const path of ['/api/gl-accounts?limit=1', '/api/users?limit=1', '/api/journal-entries?limit=1']) {
    const res = await request.get(path, { failOnStatusCode: false })
    expect([401, 403], `${path} answered ${res.status()} to an anonymous caller`).toContain(res.status())
    const body = await res.text()
    expect(body, `${path} returned documents without a session`).not.toMatch(/"docs":\s*\[\s*\{/)
  }
})

test('collections are closed to anonymous readers', async ({ request }) => {
  // Payload returns 403 (not 404) for a collection the caller may not read, so a "missing"
  // collection and a "forbidden" one look alike here. These are all known to exist (see
  // docs/qa/screen-inventory.md and the API MCP `list_entity_types` inventory).
  const collections = [
    'users',
    'members',
    'parties',
    'gl-accounts',
    'account-groups',
    'journal-entries',
    'documents',
    'fiscal-years',
    'fixed-assets',
    'payroll-runs',
    'employees',
  ]
  const exposed: string[] = []
  for (const slug of collections) {
    const res = await request.get(`/api/${slug}?limit=1`, { failOnStatusCode: false })
    if (res.status() === 200) exposed.push(`${slug} → 200`)
  }
  expect(exposed, 'these collections answered an anonymous reader').toEqual([])
})

test('public globals are deliberate, and carry no secrets', async ({ request }) => {
  // `billing-settings` and `payroll-settings` both declare `access.read: () => true` on purpose:
  // the SPA needs calendar type and statutory rates before a session exists. This test pins
  // that decision — the day one of them starts returning credentials or tokens, it fails.
  const res = await request.get('/api/globals/billing-settings', { failOnStatusCode: false })
  expect(res.status(), 'the public read of billing-settings is documented behaviour').toBe(200)
  const body = await res.text()
  expect(body).not.toMatch(/password|secret|apiKey|accessToken|refreshToken|sessionToken/i)

  const payroll = await request.get('/api/globals/payroll-settings', { failOnStatusCode: false })
  expect(payroll.status()).toBe(200)
  expect(await payroll.text()).not.toMatch(/password|secret|apiKey|accessToken|refreshToken/i)
})
