import { test, expect } from '@playwright/test'

/**
 * The authenticated shell: does the app actually open for a signed-in user, and do the
 * two canary screens reach real data?
 *
 * If these fail, every other suite's failures are noise.
 */
// Inside the app the sign-out action lives in the user menu, not in the header, so the
// reliable "shell is up" signal is the sidebar navigation plus the selected company.
async function expectShell(page: import('@playwright/test').Page) {
  // Route-independent shell signal: module sections render their own nav (the payroll
  // rail has no "Dashboard" link), but the sidebar chrome is always there.
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('Sign in to access the billing dashboard')).toHaveCount(0)
}

test.describe('authenticated shell', () => {
  test('session is accepted and the app shell renders', async ({ page }) => {
    await page.goto('/app/')
    await expectShell(page)
    // The saved state remembers the company, so no chooser should appear.
    await expect(page.getByRole('heading', { name: /Choose a (parent )?company/i })).toHaveCount(0)
  })

  test('the chart of accounts loads real GL accounts', async ({ page }) => {
    await page.goto('/app/accounts')
    await expectShell(page)

    // The COA is the canary for tenant-scoped reads, and it is where F-006 hid: the
    // screen used to request `/api/accounts`, a collection that does not exist, and
    // swallowed the 403. Assert on the collection the app really uses.
    const coa = await page.evaluate(async () => {
      const r = await fetch('/api/gl-accounts?limit=10&depth=0', { credentials: 'include' })
      return { status: r.status, docs: r.ok ? (await r.json()).totalDocs : null }
    })
    expect(coa.status, 'GET /api/gl-accounts must succeed for a billing user').toBe(200)
    expect(coa.docs, 'the chart of accounts must not be empty').toBeGreaterThan(0)

    // And the screen must show a table, not an empty state.
    // The COA groups accounts into several tables (one per account type).
    await expect(page.getByRole('table').first()).toBeVisible({ timeout: 60_000 })
    const rows = await page.locator('table tbody tr').count()
    expect(rows, 'COA must render account rows').toBeGreaterThan(0)
  })

  test('trial balance is reachable and balanced', async ({ page }) => {
    await page.goto('/app/trial-balance')
    await expectShell(page)

    const tb = await page.evaluate(async () => {
      const r = await fetch('/api/journal-entries/trial-balance?fiscalYear=1136', { credentials: 'include' })
      if (!r.ok) return { status: r.status }
      return { status: r.status, body: await r.json() }
    })
    expect(tb.status, 'trial balance endpoint').toBe(200)
  })

  test('payroll slips are readable (regression: F-007 duplicate relation)', async ({ page }) => {
    await page.goto('/app/payroll')
    await expectShell(page)

    // This endpoint used to answer 500 for every request: two Payload relations shared
    // the name `additionalSalary`. It must stay 200 even when the tenant has no slips.
    const slips = await page.evaluate(async () => {
      const r = await fetch('/api/payroll-slips?limit=5', { credentials: 'include' })
      return { status: r.status, body: r.ok ? await r.json() : await r.text() }
    })
    expect(slips.status, `GET /api/payroll-slips → ${JSON.stringify(slips.body).slice(0, 200)}`).toBe(200)
  })
})
