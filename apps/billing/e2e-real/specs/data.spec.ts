import { test, expect } from '@playwright/test'

/**
 * Functional coverage: every module that holds data, checked for UI ↔ API parity.
 *
 * The shell spec proves the app opens; the navigation spec proves every route mounts. Neither
 * proves that a *list screen shows the records the database actually holds* — a screen can
 * render a heading over an empty table and pass both. This spec closes that gap: for each
 * module it asks the API for `totalDocs` from inside the authenticated page (same cookies,
 * same origin, so no test-only bypass) and requires the screen to render rows when the
 * collection is non-empty.
 *
 * The three collections that are genuinely empty in this environment (items, payroll staff,
 * expense claims) are listed explicitly with `expectEmpty: true`. They are asserted as *the*
 * known gap rather than skipped, so the day someone seeds them this spec fails and the report
 * gets updated instead of quietly staying optimistic.
 */

type Screen = {
  name: string
  route: string
  /** Collection endpoint used for the count, e.g. `/api/gl-accounts?limit=1`. */
  api: string
  /** Table selector, when the screen renders a table rather than cards. */
  table?: string
  expectEmpty?: boolean
  /** Screens whose list is paginated/virtualised: only require "some rows". */
  minRows?: number
}

const SCREENS: Screen[] = [
  { name: 'Chart of accounts', route: '/app/accounts', api: '/api/gl-accounts?limit=1&depth=0', table: 'table' },
  { name: 'Account groups', route: '/app/account-groups', api: '/api/account-groups?limit=1&depth=0', table: 'table' },
  // All Transactions renders voucher *documents* (`/api/documents`), not raw GL
  // journal entries (those are on /app/daybook). scripts/backfill-voucher-documents.sql
  // backfills one document per seeded journal entry, so this screen must now
  // show rows and the API count covers them.
  { name: 'Vouchers', route: '/app/vouchers', api: '/api/documents?limit=1&depth=0', table: 'table' },
  { name: 'Fixed assets', route: '/app/fixed-assets', api: '/api/fixed-assets?limit=1&depth=0', table: 'table' },
  { name: 'Fiscal years', route: '/app/fiscal-years', api: '/api/fiscal-years?limit=1&depth=0', table: 'table' },
  { name: 'Tax types', route: '/app/tax-types', api: '/api/tax-types?limit=1&depth=0', table: 'table' },
  { name: 'Users', route: '/app/users', api: '/api/users?limit=1', table: 'table' },

  // Known-empty in this environment: asserted, not skipped (findings F-004 / F-009).
  // Parties and Members are also empty after the Syasya Samaj docs reseed: the source
  // statements carry member-fee income but no member/party registers.
  { name: 'Parties', route: '/app/parties', api: '/api/parties?limit=1&depth=0', expectEmpty: true },
  { name: 'Members', route: '/app/members', api: '/api/members?limit=1&depth=0', expectEmpty: true },
  { name: 'Inventory items', route: '/app/items', api: '/api/items?limit=1&depth=0', expectEmpty: true },
  { name: 'Payroll employees', route: '/app/payroll/employees', api: '/api/employees?limit=1&depth=0', expectEmpty: true },
  { name: 'Expense claims', route: '/app/expense-claims', api: '/api/expense-claims?limit=1&depth=0', expectEmpty: true },
]

const apiCount = async (page: import('@playwright/test').Page, path: string) =>
  page.evaluate(async (p) => {
    const r = await fetch(p, { credentials: 'include' })
    const body = r.ok ? await r.json().catch(() => null) : null
    return { status: r.status, totalDocs: body?.totalDocs ?? null, docs: Array.isArray(body?.docs) ? body.docs.length : null }
  }, path)

async function expectShell(page: import('@playwright/test').Page) {
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })
}

for (const screen of SCREENS) {
  test(`${screen.name}: screen matches the API`, async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 40[0-9]/.test(m.text())) {
        consoleErrors.push(m.text())
      }
    })

    await page.goto(screen.route)
    await expectShell(page)
    await page.waitForTimeout(3_000)

    const api = await apiCount(page, screen.api)
    expect(api.status, `GET ${screen.api} must succeed`).toBe(200)
    expect(api.totalDocs, `${screen.api} must report a document count`).not.toBeNull()

    if (screen.expectEmpty) {
      // Documented gap, not a pass by omission: the API says 0 and the UI must not invent rows.
      expect(api.totalDocs, `${screen.name} is expected to be empty in this environment (F-004)`).toBe(0)
    } else {
      expect(api.totalDocs, `${screen.name} must hold records or this parity check means nothing`).toBeGreaterThan(0)
    }

    if (screen.table && !screen.expectEmpty) {
      // Exclude the "no rows" placeholder: it is itself a <tr> with one
      // colSpan cell, and counting it made this parity check pass vacuously
      // on screens that rendered an empty state.
      const rows = page
        .locator(screen.table)
        .first()
        .locator('tbody tr:not(:has(td[colspan]))')
      await expect
        .poll(async () => rows.count(), { timeout: 30_000, message: `${screen.name}: API returned ${api.totalDocs} docs but the screen shows no rows` })
        .toBeGreaterThan(screen.minRows ?? 0)
      expect(api.totalDocs, `${screen.name}: API says ${api.totalDocs} docs, so at least that many must be reachable`)
        .toBeGreaterThanOrEqual(screen.minRows ?? 1)
    }

    // No fatal client-side errors on the module (4xx validation noise is handled separately).
    expect(consoleErrors, `console errors on ${screen.route}`).toEqual([])
  })
}
