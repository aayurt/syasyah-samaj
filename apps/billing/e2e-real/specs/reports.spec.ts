import { test, expect, type Page } from '@playwright/test'

/**
 * Every report screen, checked for the things a report can get wrong without anyone noticing.
 *
 * The suite elsewhere proves three specific statements numerically (see the reconciliation
 * script). This spec is the wide net: it visits all 35 report routes and fails on the failures
 * that do not need a golden figure to detect —
 *
 *   - an error boundary instead of a report,
 *   - `NaN`, `undefined`, `Infinity` or `[object Object]` rendered as a value,
 *   - a report that renders neither data nor an explicit empty state (a blank panel that looks
 *     like a loading state forever).
 *
 * It is deliberately not a numeric assertion: a report with no seeded data has no correct total
 * to assert, and inventing one is how suites become noise.
 *
 * Tagged `@sweep`: 34 navigations cost ~6 minutes, so it is excluded from the default run and
 * executed by `pnpm qa:sweep` (see playwright.config.ts `grepInvert`).
 */

const ROUTES = [
  '/reports',
  '/reports/balance-sheet',
  '/reports/bank-statement',
  '/reports/cash-flow',
  '/reports/cash-statement',
  '/reports/depreciation-schedule',
  '/reports/donation-summary',
  '/reports/expense-category',
  '/reports/fixed-asset-summary',
  '/reports/general-ledger',
  '/reports/income-category',
  '/reports/inventory-valuation',
  '/reports/low-stock',
  '/reports/membership-fee-collection',
  '/reports/party-statement',
  '/reports/payables',
  '/reports/pnl',
  '/reports/purchase',
  '/reports/receivables',
  '/reports/sales',
  '/reports/stock-quantity',
  '/reports/tax-purchase',
  '/reports/tax-reconciliation',
  '/reports/tax-sales',
  '/reports/tax-summary',
  '/reports/taxable-purchases-supplier',
  '/reports/taxable-sales-customer',
  '/reports/transaction-health',
  '/reports/vat-register',
  '/trial-balance',
  '/daybooks',
  '/ledger',
  '/payroll/reports',
]

const CRASH = /something went wrong|unexpected error|error boundary|failed to fetch|application error/i
const GARBAGE = /\b(NaN|undefined|Infinity|\[object Object\])\b/
const EMPTY_STATE =
  /no (data|records|transactions|entries|results|cash)|nothing to (show|report)|not (been )?(set up|configured)|select a (company|period|account|party|customer|vendor|item)|choose a (customer|vendor|party)/i

const settle = async (page: Page) => {
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })
  // Reports fetch on mount and re-render when the period resolves. Waiting a fixed 2.5 s made this
  // spec report a blank cash-flow statement that was simply still loading, so wait for the panel to
  // stop growing instead.
  let previous = -1
  for (let i = 0; i < 30; i += 1) {
    const length = await page.evaluate(() => (document.querySelector('main')?.innerText ?? '').length)
    if (length > 200 && length === previous) return
    previous = length
    await page.waitForTimeout(400)
  }
}

for (const route of ROUTES) {
  test(`@sweep ${route} renders a report, not a crash`, async ({ page }) => {
    await page.goto(`/app${route}`)
    await settle(page)

    const text = await page.evaluate(() => document.body.innerText)

    expect(text, `${route} rendered an error boundary`).not.toMatch(CRASH)
    expect(text, `${route} printed a non-value into the report`).not.toMatch(GARBAGE)

    // Either a figure/table row, or an explanation of why there is nothing to show.
    const hasNumbers = /\d/.test(text)
    const hasTable = await page.locator('table tbody tr').count()
    const hasEmptyState = EMPTY_STATE.test(text)
    expect(
      hasNumbers || hasTable > 0 || hasEmptyState,
      `${route} rendered neither a figure nor an explicit empty state — was it left mid-load?`,
    ).toBe(true)
  })
}

test('@sweep every report card on the hub leads to a report that renders', async ({ page }) => {
  await page.goto('/app/reports')
  await settle(page)

  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('a[href*="/app/reports/"]')].map((a) => new URL((a as HTMLAnchorElement).href).pathname),
  )
  expect(cards.length, 'the reports hub must offer at least the core reports').toBeGreaterThanOrEqual(8)

  // The hub groups cards behind category tabs (plain buttons, not roles), so this asserts the
  // visible set rather than the full route table — the sweep above already covers the rest.
  for (const card of cards) {
    await page.goto(card)
    await settle(page)
    const heading = await page.locator('h1, h2').first().innerText()
    expect(heading.trim().length, `${card} has no heading`).toBeGreaterThan(2)
  }
})
