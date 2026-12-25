import { test, expect } from '@playwright/test'

/**
 * Fixed assets / depreciation shell smoke test (read-only).
 *
 * The accounting behaviour is covered by backend validation and the component
 * tests; this spec proves the shipped SPA actually renders the depreciation,
 * intangible/goodwill and reconciliation surfaces against the live API instead
 * of falling through to a blank or catch-all route.
 */
test('the fixed-asset depreciation workspace renders all tabs', async ({ page }) => {
  await page.goto('/app/')
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })

  await page.goto('/app/fixed-assets')
  await expect(page.getByRole('heading', { name: 'Fixed Assets', level: 1 })).toBeVisible({
    timeout: 60_000,
  })

  for (const tab of [/Register/i, /Depreciation runs/i, /Intangibles & goodwill/i, /Reports/i, /Disposals/i]) {
    await expect(page.getByTestId(/^tab-/).filter({ hasText: tab })).toBeVisible()
  }

  // Register summary cards are the dashboard surface; assert at least one total
  // is rendered rather than only an empty-state placeholder.
  await expect(page.getByText(/Total cost/i)).toBeVisible({ timeout: 30_000 })

  await page.getByTestId(/^tab-/).filter({ hasText: /Depreciation runs/i }).click()
  await expect(page.getByTestId('run-preview')).toBeVisible({ timeout: 30_000 })

  await page.getByTestId(/^tab-/).filter({ hasText: /Intangibles & goodwill/i }).click()
  await expect(page.getByText(/goodwill/i).first()).toBeVisible({ timeout: 30_000 })

  await page.getByTestId(/^tab-/).filter({ hasText: /Reports/i }).click()
  await expect(page.getByRole('button', { name: /CSV/i }).first()).toBeVisible({ timeout: 30_000 })
})
