import { test, expect } from '@playwright/test'

/**
 * Feature flags: does the stored configuration actually change what the app offers?
 *
 * `billing-settings` is the single source for module visibility (`payrollEnabled`,
 * `bankReconciliationEnabled`, the voucher-type toggles). A toggle that saves but changes
 * nothing is a defect that no screenshot catches, so this spec reads the stored flags from the
 * API and asserts the *consequences* — sidebar entries and route availability — instead of
 * asserting that a checkbox looks checked.
 *
 * Read-only: nothing is toggled. If a flag's stored value changes, these assertions follow it
 * automatically, because the expectation is derived from the API rather than hard-coded.
 */

const readSettings = async (page: import('@playwright/test').Page) =>
  page.evaluate(async () => {
    const r = await fetch('/api/globals/billing-settings', { credentials: 'include' })
    return r.ok ? await r.json() : null
  })

test('bank reconciliation is gated by its stored flag', async ({ page }) => {
  await page.goto('/app/')
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })

  const settings = await readSettings(page)
  expect(settings, 'billing-settings must be readable').not.toBeNull()

  const sidebarLink = page.locator('a[href$="/bank-reconciliation"]')
  if (settings.bankReconciliationEnabled) {
    await expect(sidebarLink.first()).toBeVisible({ timeout: 15_000 })
  } else {
    await expect(sidebarLink, 'a disabled module must not be advertised in the sidebar').toHaveCount(0)

    await page.goto('/app/bank-reconciliation')
    await page.waitForTimeout(4_000)
    // With the route unregistered the app falls through to its catch-all; what must NOT happen
    // is a half-rendered reconciliation screen.
    const body = await page.evaluate(() => document.body.innerText)
    expect(body, 'the disabled module must not render its own screen').not.toMatch(/Bank Reconciliation\s*$/m)
    expect(new URL(page.url()).pathname, 'a disabled module route must not be the final destination').not.toBe(
      '/app/bank-reconciliation',
    )
  }
})

test('the payroll module follows its flag', async ({ page }) => {
  await page.goto('/app/')
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })

  const settings = await readSettings(page)
  expect(settings).not.toBeNull()

  await page.goto('/app/payroll')
  await page.waitForTimeout(5_000)
  const body = await page.evaluate(() => document.body.innerText)

  if (settings.payrollEnabled) {
    expect(new URL(page.url()).pathname, 'an enabled payroll module must keep its route').toMatch(/\/payroll/)
    expect(body, 'the payroll module must render its own screen when enabled').toMatch(/payroll/i)
  } else {
    expect(new URL(page.url()).pathname, 'a disabled payroll module must not keep its route').not.toMatch(/\/app\/payroll$/)
  }
})

test('every voucher type marked off in settings is absent from the new-voucher screen', async ({ page }) => {
  await page.goto('/app/vouchers/new/journal-voucher')
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })

  const settings = await readSettings(page)
  const toggles: Record<string, boolean> = settings?.transactionTypeToggles ?? {}
  const disabled = Object.entries(toggles).filter(([, on]) => on === false).map(([key]) => key)
  test.skip(disabled.length === 0, 'all voucher types are enabled in this environment; nothing to assert')

  const body = await page.evaluate(() => document.body.innerText.toLowerCase())
  for (const key of disabled) {
    const label = key.replace(/Enabled$/, '').replace(/([A-Z])/g, ' $1').trim().toLowerCase()
    expect(body, `"${label}" is disabled in settings but offered in the voucher picker`).not.toContain(label)
  }
})
