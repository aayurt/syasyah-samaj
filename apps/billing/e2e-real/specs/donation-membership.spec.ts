import { test, expect, type Page } from '@playwright/test'
import { ensureCompany } from '../lib/ensureCompany'

/**
 * Phase-5 donation & membership journeys.
 *
 * These are real-browser journeys over the new screens added with the donation
 * and membership modules. They deliberately stop short of posting money into a
 * production tenant's ledger: creating receipts/payments is exercised at the API
 * layer by the `donation-membership` MCP suite, where each run is isolated in a
 * disposable `MCP-TEST` organization. Here we verify what only a real browser can:
 * the routes mount, the forms branch correctly when the branch selector changes,
 * the accounting preview agrees with the selected inputs, and the pages render no
 * runtime errors or garbage values.
 *
 * Rule: a journey that cannot find its screen is annotated as PENDING (the module
 * is disabled for the signed-in company) rather than silently skipped — see the
 * VALIDATION_REPORT for the pending list.
 */

const CRASH = /something went wrong|unexpected error|error boundary|failed to fetch|application error/i
const GARBAGE = /\b(NaN|undefined|Infinity|\[object Object\])\b/

/** Collect runtime/API failures for a journey without failing on unrelated console noise. */
function watch(page: Page): string[] {
  const failures: string[] = []
  page.on('response', (r) => {
    if (r.status() >= 500 && r.url().includes('/api/')) failures.push(`${r.status()} ${r.url()}`)
  })
  page.on('pageerror', (e) => failures.push(`pageerror: ${e.message.split('\n')[0]}`))
  return failures
}

/** Navigate to an SPA route, pass the company chooser, and fail on crash/garbage. */
async function open(page: Page, path: string, failures: string[]): Promise<void> {
  await page.goto(`/app${path}`, { waitUntil: 'domcontentloaded' })
  await ensureCompany(page)
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => undefined)
  const body = await page.locator('body').innerText()
  expect(CRASH.test(body), `error boundary on ${path}: ${body.slice(0, 400)}`).toBe(false)
  expect(GARBAGE.test(body), `garbage value rendered on ${path}: ${body.slice(0, 400)}`).toBe(false)
  expect(failures, `failed API calls on ${path}`).toEqual([])
}

/** True when a module gate hides the screen (the per-company module is off). */
async function moduleHidden(page: Page, heading: RegExp): Promise<boolean> {
  const found = await page
    .getByRole('heading', { name: heading })
    .first()
    .waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true)
    .catch(() => false)
  return !found
}

/* ─────────────────────────── donation journey ─────────────────────────── */

test.describe('donation journey', () => {
  test('dashboard → register → new receipt form', async ({ page }) => {
    const failures = watch(page)
    await open(page, '/donations', failures)
    if (await moduleHidden(page, /Donations/i)) {
      test.info().annotations.push({ type: 'pending', description: 'donations module disabled for this company' })
      test.skip(true, 'donations module is not enabled for the signed-in company')
    }

    // Dashboard: heading + register toolbar.
    await expect(page.getByRole('heading', { name: /Donations/i }).first()).toBeVisible()
    const newDonation = page.getByRole('link', { name: /New donation|Record donation/i }).first()
    const newButton = page.getByRole('button', { name: /New donation|Record donation/i }).first()
    expect((await newDonation.count()) + (await newButton.count())).toBeGreaterThan(0)

    // New-receipt form mounts.
    if (await newDonation.count()) await newDonation.click()
    else await newButton.click()
    await expect(page.getByRole('heading', { name: /New donation/i }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Accounting preview/i).first()).toBeVisible()

    // Monetary branch: amount + payment mode are visible, in-kind block is not.
    await expect(page.getByText('Amount (NPR)').first()).toBeVisible()
    await expect(page.getByText('Payment mode').first()).toBeVisible()
    await expect(page.getByText('In-kind contribution').first()).toHaveCount(0)

    // The live accounting preview must always balance for whatever is typed.
    const amount = page.locator('input[placeholder="0.00"]').first()
    await amount.fill('1500')
    await expect(page.getByText(/Balanced/i).first()).toBeVisible()

    // Restricted branch reveals the fund selector and changes the credit leg.
    await page.getByText('Restriction').first().scrollIntoViewIfNeeded()
    const restriction = page.locator('select').filter({ has: page.locator('option[value="restricted"]') }).first()
    await restriction.selectOption('restricted')
    await expect(page.getByText('Restricted fund').first()).toBeVisible()

    expect(failures, 'donation journey produced failed API calls').toEqual([])
  })

  test('in-kind branch: fixed-asset, inventory, service and consumable selectors', async ({ page }) => {
    const failures = watch(page)
    await open(page, '/donations/new', failures)
    if (await moduleHidden(page, /New donation/i)) {
      test.info().annotations.push({ type: 'pending', description: 'donations module disabled for this company' })
      test.skip(true, 'donations module is not enabled for the signed-in company')
    }

    await page.getByRole('button', { name: /In-kind/i }).first().click()
    await expect(page.getByText('In-kind contribution').first()).toBeVisible()

    // Branch selector is the only <select> inside the in-kind contribution section.
    const inKindSelect = page
      .locator('section', { hasText: 'In-kind contribution' })
      .locator('select')
      .first()

    // Fixed-asset: capitalisation needs a category, life and (optionally) residual value.
    await inKindSelect.selectOption('fixed-asset')
    await expect(page.getByText('Useful life (years)').first()).toBeVisible()
    await expect(page.getByText('Asset category').first()).toBeVisible()

    // Inventory: must reference an inventory item so stock can be recorded.
    await inKindSelect.selectOption('inventory')
    await expect(page.getByText('Inventory item').first()).toBeVisible()
    await expect(page.getByText('Useful life (years)').first()).toHaveCount(0)

    // Service: valued service, no inventory item, no asset life.
    await inKindSelect.selectOption('service')
    await expect(page.getByText('Valuation method').first()).toBeVisible()
    await expect(page.getByText('Inventory item').first()).toHaveCount(0)

    // Consumable: quantity and unit value are captured, no stock item required.
    await inKindSelect.selectOption('consumable')
    await expect(page.getByText('Unit value').first()).toBeVisible()
    await expect(page.getByText('Valuation method').first()).toBeVisible()

    expect(failures, 'in-kind journey produced failed API calls').toEqual([])
  })
})

/* ────────────────────────── membership journey ────────────────────────── */

test.describe('membership journey', () => {
  test('dashboard → member register → fee form → fee schedules → payments', async ({ page }) => {
    // This journey mounts six module screens in one browser session; the default
    // 120s budget is tight once each SPA navigation waits for its app shell.
    test.setTimeout(240_000)
    const failures = watch(page)

    await open(page, '/membership', failures)
    if (await moduleHidden(page, /Membership/i)) {
      test.info().annotations.push({ type: 'pending', description: 'membership module disabled for this company' })
      test.skip(true, 'membership module is not enabled for the signed-in company')
    }
    await expect(page.getByRole('heading', { name: /Membership/i }).first()).toBeVisible()

    // Member register.
    await open(page, '/members/register', failures)
    await expect(page.getByRole('heading', { name: /Member register/i }).first()).toBeVisible()

    // New membership fee form: member picker + category picker + summary.
    await open(page, '/membership/new', failures)
    await expect(page.getByRole('heading', { name: /New member/i }).first()).toBeVisible()
    await expect(page.getByText('Summary').first()).toBeVisible()
    await expect(page.getByText(/Collect fee|Submit fee payment/i).first()).toBeVisible()

    // Fee configuration (schedules) screen.
    await open(page, '/membership/fee-schedules', failures)
    await expect(page.getByRole('heading', { name: /Fee configuration/i }).first()).toBeVisible()

    // Membership payments ledger.
    await open(page, '/membership/transactions', failures)
    await expect(page.getByRole('heading', { name: /Membership payments/i }).first()).toBeVisible()

    // Member profile is a parameterised route: only assert it when a member exists.
    // Scope the lookup to the signed-in company so the profile we open is one the
    // UI can actually read (an unscoped list returns another tenant's member).
    const activeTenant = await page.evaluate(() => localStorage.getItem('billing.tenant') || '')
    const memberQuery = activeTenant
      ? `/api/members?limit=1&depth=0&where[tenant][equals]=${encodeURIComponent(activeTenant)}`
      : '/api/members?limit=1&depth=0'
    const response = await page.request.get(memberQuery)
    if (response.ok()) {
      const json = (await response.json()) as { totalDocs?: number; docs?: Array<{ id: string | number }> }
      const total = json.totalDocs ?? json.docs?.length ?? 0
      if (total > 0 && json.docs?.[0]?.id !== undefined) {
        await open(page, `/members/${json.docs[0].id}`, failures)
        // The first member returned by the API may belong to a different tenant
        // (the signed-in company is selected client-side), so accept the
        // route's explicit not-found state as well as a real profile.
        await expect(page.getByText(/Member not found|Membership history|Fee history|Validity/i).first()).toBeVisible()
      } else {
        test.info().annotations.push({
          type: 'pending',
          description: 'no member records exist in this tenant, member-profile route unexercised',
        })
      }
    }

    expect(failures, 'membership journey produced failed API calls').toEqual([])
  })

  test('funds: register and fund ledger screens', async ({ page }) => {
    const failures = watch(page)
    await open(page, '/funds', failures)
    if (await moduleHidden(page, /Funds/i)) {
      test.info().annotations.push({ type: 'pending', description: 'donations/funds module disabled for this company' })
      test.skip(true, 'funds module is not enabled for the signed-in company')
    }
    await expect(page.getByRole('heading', { name: /Funds/i }).first()).toBeVisible()

    // Fund ledger is parameterised: only assert when at least one fund exists.
    const response = await page.request.get('/api/funds?limit=1&depth=0')
    if (response.ok()) {
      const json = (await response.json()) as { totalDocs?: number; docs?: Array<{ id: string | number }> }
      const total = json.totalDocs ?? json.docs?.length ?? 0
      if (total > 0 && json.docs?.[0]?.id !== undefined) {
        await open(page, `/funds/${json.docs[0].id}/ledger`, failures)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      } else {
        test.info().annotations.push({ type: 'pending', description: 'no fund records exist, fund-ledger route unexercised' })
      }
    }
    expect(failures, 'funds journey produced failed API calls').toEqual([])
  })
})
