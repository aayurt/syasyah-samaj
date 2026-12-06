import { test, expect } from '@playwright/test'

/**
 * Visual regression — pixel baselines for the screens a reviewer opens first.
 *
 * Layout invariants live in responsive.spec.ts (they never break on a copy change). This is the
 * other half: an actual pixel comparison, so an unintended spacing, colour or alignment change is
 * caught even when every assertion still passes.
 *
 * Two rules keep it honest:
 *  1. Gated behind VISUAL=1. A pixel suite that runs on every machine, with a live dataset behind it,
 *     fails for reasons that have nothing to do with the change under test.
 *  2. Volatile regions are masked rather than hoped over — the company switcher, the Nepali date
 *     chip, and any timestamp. Everything else in the frame is expected to be stable for a given
 *     company and fiscal year.
 *
 * Usage:
 *   VISUAL=1 npx playwright test -c e2e-real/playwright.config.ts specs/visual.spec.ts            # compare
 *   VISUAL=1 npx playwright test -c e2e-real/playwright.config.ts specs/visual.spec.ts -u        # refresh baselines
 *
 * Refreshing baselines is a deliberate act: look at the diff images in
 * .cache/pw-test-artifacts before accepting a new baseline.
 */

const ENABLED = process.env.VISUAL === '1'

const SCREENS = [
  ['dashboard', '/app'],
  ['accounts', '/app/accounts'],
  ['journal-voucher', '/app/vouchers/new/journal-voucher'],
  ['trial-balance', '/app/trial-balance'],
  ['balance-sheet', '/app/balance-sheet'],
  ['settings', '/app/settings'],
] as const

/** Things that legitimately differ between two runs of the same screen. */
const VOLATILE = [
  // Clock / date chip in the top bar, and anything that renders today's date.
  'footer',
  '[aria-label*="company" i]',
  '[title*="Switch" i]',
  '[data-volatile]',
]

test.describe.configure({ mode: 'serial' })

test.describe('visual regression', () => {
  test.skip(!ENABLED, 'pixel baselines are opt-in: set VISUAL=1')

  for (const [name, route] of SCREENS) {
    test(`baseline: ${name}`, async ({ page }) => {
      test.setTimeout(180_000)
      await page.goto(route)
      // Settle on content rather than a fixed delay — the same trap the report sweep hit.
      const main = page.locator('main').first()
      await expect(main).toBeVisible({ timeout: 120_000 })
      let previous = -1
      for (let i = 0; i < 40; i += 1) {
        const length = (await main.innerText().catch(() => '')).length
        if (length > 150 && length === previous) break
        previous = length
        await page.waitForTimeout(400)
      }
      // Freeze anything that animates so two shots of the same screen agree.
      await page.addStyleTag({
        content: '*,*::before,*::after{animation:none !important;transition:none !important;caret-color:transparent !important}',
      })
      await page.mouse.move(0, 0)

      await expect(page).toHaveScreenshot(`${name}.png`, {
        maxDiffPixelRatio: 0.02,
        animations: 'disabled',
        caret: 'hide',
        mask: VOLATILE.map((selector) => page.locator(selector)),
        maskColor: '#d4d4d8',
        timeout: 60_000,
      })
    })
  }
})
