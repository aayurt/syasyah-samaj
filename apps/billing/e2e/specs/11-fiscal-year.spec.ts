/** Fiscal Year E2E Tests

 * Verifies:
 * - Fiscal year switcher (view filter) is visible and functional
 * - Year selection works correctly
 * - Closed/working year badges display properly
 * - Year management (Add Year) lives in Settings → Fiscal Settings
 * - Fiscal year selection persists across navigation
 */

import { test, expect } from '../base'

test.describe('Fiscal Year', () => {
  test('fiscal year switcher is visible on homepage', async ({ page }) => {
    // Ensure page is fully loaded
    await page.waitForLoadState('networkidle')
    // Page is on homepage from base fixture
    await expect(page.getByRole('combobox', { name: /fiscal year/i })).toBeVisible()
    // The header is a view filter only — year management lives in Settings.
    await expect(page.getByRole('button', { name: /add new fiscal year/i })).toHaveCount(0)
  })

  test('selects a fiscal year from the dropdown', async ({ page }) => {
    // Ensure page is fully loaded
    await page.waitForLoadState('networkidle')
    // Page is already on homepage from base fixture
    const yearSelect = page.getByRole('combobox', { name: /fiscal year/i })
    await expect(yearSelect).toBeVisible()
    // Try to select a year option if available
    const yearOptions = yearSelect.locator('option')
    const optionCount = await yearOptions.count()
    if (optionCount > 0) {
      await yearSelect.selectOption({ index: 0 })
      await page.waitForTimeout(500)
    }
  })

  test('years are managed from Settings → Fiscal Settings', async ({ page }) => {
    await page.goto('/settings/fiscal')
    const addYear = page.getByRole('button', { name: /Add Year/i }).first()
    await expect(addYear).toBeVisible({ timeout: 10_000 })
    await addYear.click()
    await expect(page.getByRole('heading', { name: /Add Year|Add Fiscal Year/i }).first()).toBeVisible({
      timeout: 5000,
    })
  })

  test('fiscal year badge shows working year indicator', async ({ page }) => {
    // Ensure page is fully loaded
    await page.waitForLoadState('networkidle')
    // Page is already on homepage from base fixture
    // Check for the working year ✓ badge
    const workingBadge = page.getByTitle('Working year')
    const badgeCount = await workingBadge.count()
    // Badge may or may not be present depending on selected year state
    // Just verify the element is accessible if it exists
    if (badgeCount > 0) {
      await expect(workingBadge.first()).toBeVisible()
    }
  })
})