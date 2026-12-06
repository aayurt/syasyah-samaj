import { expect, type Page } from '@playwright/test'

/**
 * The SPA asks which company to work in before it will render any data screen.
 *
 * A fresh storage state has no remembered choice, so every data-bearing spec must walk
 * this two-step chooser first — otherwise it silently asserts against the chooser page.
 * (That failure mode is exactly what finding F-001 is about for central-role users: they
 * only ever get the parent, and the second step is empty.)
 */
export async function ensureCompany(page: Page, { parent = /Syasyah Samaj/i, option = /All Syasyah Samaj data/i } = {}) {
  const chooser = page.getByRole('heading', { name: /Choose a (parent )?company/i })
  // Give the SPA a moment: the shell paints before the session resolves.
  const appeared = await chooser
    .waitFor({ state: 'visible', timeout: 30_000 })
    .then(() => true)
    .catch(() => false)
  if (!appeared) return false

  const parentButton = page.getByRole('button', { name: parent }).first()
  await expect(parentButton, 'the parent company must be selectable').toBeVisible({ timeout: 30_000 })
  await parentButton.click()

  // Step 2 either offers the parent's own consolidated data or the child list.
  const optionButton = page.getByRole('button', { name: option }).first()
  if (await optionButton.count()) {
    await optionButton.click()
  }

  await expect(chooser, 'the chooser must be left behind').toHaveCount(0, { timeout: 60_000 })
  return true
}
