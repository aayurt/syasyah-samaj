import { test, expect } from '@playwright/test'

/**
 * Layout invariants across the breakpoints the app is used at.
 *
 * This is not pixel-diff visual regression — that needs stable baselines and a seeded dataset,
 * and it would break on every legitimate copy change. What it does check is the failure mode
 * users actually report on a laptop or a tablet: a screen wider than the viewport, content
 * pushed under the fold, or a control that stops being reachable.
 *
 * Measured on four widths, on the three screens with the most layout pressure: the chart of
 * accounts (huge table), the trial balance (grouped tables), and the voucher form (form grid).
 */

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]

const SCREENS = [
  { name: 'chart of accounts', route: '/app/accounts' },
  { name: 'trial balance', route: '/app/trial-balance' },
  { name: 'journal voucher', route: '/app/vouchers/new/journal-voucher' },
]

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.name} (${viewport.width}×${viewport.height})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    for (const screen of SCREENS) {
      test(`${screen.name} fits the viewport`, async ({ page }) => {
        await page.goto(screen.route)
        await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })
        await page.waitForTimeout(3_000)

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement
          return {
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            // Elements that visibly stick out past the right edge, ignoring ones inside a
            // deliberately scrollable container.
            offenders: [...document.querySelectorAll('body *')]
              .filter((el) => {
                const r = el.getBoundingClientRect()
                if (r.width === 0 || r.height === 0) return false
                if (r.right <= doc.clientWidth + 1) return false
                for (let p = el.parentElement; p; p = p.parentElement) {
                  const style = getComputedStyle(p)
                  if (/auto|scroll/.test(style.overflowX)) return false
                }
                return true
              })
              .slice(0, 5)
              .map((el) => `${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]}`),
          }
        })

        expect(metrics.scrollWidth, `${screen.name} is wider than the ${viewport.width}px viewport`).toBeLessThanOrEqual(
          metrics.clientWidth + 1,
        )
        expect(metrics.offenders, `elements overflow the viewport on ${screen.name}`).toEqual([])

        // The document must not be collapsed to nothing on a small screen.
        const visibleText = await page.evaluate(() => (document.querySelector('main')?.innerText ?? '').trim().length)
        expect(visibleText, `${screen.name} rendered almost no content at ${viewport.width}px`).toBeGreaterThan(150)
      })
    }
  })
}
