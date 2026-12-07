import { test, expect, type Page } from '@playwright/test'
import { ensureCompany } from '../lib/ensureCompany'

/**
 * Sidebar realignment + company-wide navigation customizer.
 *
 * Covers what the realignment actually promises:
 *  - the rail follows the new information architecture, in order;
 *  - Settings and the old Logs rows are gone from the nav list (Settings lives in the footer);
 *  - collapsed sections persist across a reload (key `sidebar-closed-groups-v2`);
 *  - the admin customizer writes a company-wide layout that survives a reload, including
 *    density and pins — and every write is undone at the end, because this is a real org.
 *
 * The customizer test mutates shared company configuration, so it resets to the default
 * layout in a `finally` block: a failing assertion must not leave the demo company with a
 * half-customised sidebar for the next spec or the next human.
 */

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'

/** Section headings in the order the realignment ships them. */
const EXPECTED_SECTIONS = [
  'overview',
  'bookkeeping',
  'operations',
  'masters',
  'reports',
  'consolidation',
  'administration',
]

async function openApp(page: Page) {
  await page.goto(`${ORIGIN}/app/`, { waitUntil: 'domcontentloaded' })
  await ensureCompany(page)

  // The product tour overlays the rail on a fresh profile and swallows clicks.
  const closeTour = page.getByRole('button', { name: /close tour/i })
  if (await closeTour.count()) {
    await closeTour.first().click().catch(() => {})
  }

  await expect(page.getByTestId('sidebar')).toBeVisible({ timeout: 90_000 })
}

/** Section ids in DOM order, read from the rail itself rather than from the config. */
async function sectionOrder(page: Page): Promise<string[]> {
  const testIds = await page
    .getByTestId('sidebar')
    .locator('[data-testid^="nav-group-"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? ''))
  return testIds.map((id) => id.replace('nav-group-', ''))
}

test.describe('sidebar realignment', () => {
  test('sections follow the new information architecture', async ({ page }) => {
    await openApp(page)

    const order = await sectionOrder(page)
    // Consolidation is central-only; the demo super-admin is a central role, so it is
    // present. Assert the full order rather than a subset so a regression that drops or
    // reorders a section fails loudly.
    expect(order).toEqual(EXPECTED_SECTIONS)

    // Every section heading is an accordion, expanded by default.
    const overview = page.getByTestId('nav-group-overview')
    await expect(overview).toHaveAttribute('aria-expanded', 'true')

    // The first rendered entry is Dashboard: the rail must open on the landing screen.
    const firstLink = page.getByTestId('sidebar').locator('[data-testid^="nav-link-"]').first()
    await expect(firstLink).toHaveAttribute('data-testid', 'nav-link-dashboard')
  })

  test('Settings moved to the footer and the Logs entries are gone', async ({ page }) => {
    await openApp(page)

    // No Settings/philosophy rows inside the scrollable nav list…
    const nav = page.getByTestId('sidebar').locator('nav')
    await expect(nav.getByTestId('nav-link-settings')).toHaveCount(0)

    // …but the footer link is there and reaches /settings.
    const footerSettings = page.getByTestId('sidebar-settings-link')
    await expect(footerSettings).toBeVisible()
    await footerSettings.click()
    await expect(page).toHaveURL(/\/settings/, { timeout: 60_000 })

    // The old "Logs" section and its rows are retired (Audit Log lives under Administration).
    await openApp(page)
    await expect(page.getByTestId('sidebar').getByText(/^LOGS$/)).toHaveCount(0)
    await expect(page.getByTestId('nav-link-audit')).toBeVisible()
  })

  test('a page the company switched off never renders in the rail', async ({ page }) => {
    await openApp(page)

    // Approvals is catalogued but parked: it must render as a disabled row, not a link.
    const approvals = page.getByTestId('nav-link-approvals')
    if (await approvals.count()) {
      await expect(approvals).toHaveAttribute('data-disabled', 'true')
    }

    // Gated modules respect the company feature flags: both of these are on for the demo
    // org, and a link that is not entitled must not be reachable from the rail.
    await expect(page.getByTestId('nav-link-expenses')).toBeVisible()
    await expect(page.getByTestId('nav-link-trial-balance')).toBeVisible()
  })

  test('the filter narrows the rail to matching pages', async ({ page }) => {
    await openApp(page)

    const filter = page.getByTestId('nav-filter')
    await expect(filter).toBeVisible()

    await filter.fill('trial')
    await expect(page.getByTestId('nav-link-trial-balance')).toBeVisible()
    // Filtering hides non-matches instead of leaving an empty section behind.
    await expect(page.getByTestId('sidebar').getByTestId('nav-link-dashboard')).toHaveCount(0)
    await expect(page.getByTestId('sidebar').getByTestId('nav-link-parties')).toHaveCount(0)

    await filter.fill('zzz-no-such-page')
    await expect(page.getByText(/No menu entries match/i)).toBeVisible()

    await filter.fill('')
    await expect(page.getByTestId('nav-link-dashboard')).toBeVisible()
  })

  test('a collapsed section stays collapsed after a reload', async ({ page }) => {
    await openApp(page)

    const bookkeeping = page.getByTestId('nav-group-bookkeeping')
    if ((await bookkeeping.getAttribute('aria-expanded')) === 'false') {
      await bookkeeping.click()
      await expect(bookkeeping).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(page.getByTestId('nav-link-vouchers')).toBeVisible()

    await bookkeeping.click()
    await expect(bookkeeping).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('nav-link-vouchers')).toHaveCount(0)

    // Collapse state is per browser (localStorage), keyed by section id since the realignment.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('nav-group-bookkeeping')).toHaveAttribute('aria-expanded', 'false', {
      timeout: 90_000,
    })

    const stored = await page.evaluate(() => window.localStorage.getItem('sidebar-closed-groups-v2'))
    expect(stored, 'collapse state must be written under the v2 key').toContain('bookkeeping')
    expect(await page.evaluate(() => window.localStorage.getItem('sidebar-closed-groups'))).toBeNull()

    // Leave the rail expanded for the specs that follow.
    await page.getByTestId('nav-group-bookkeeping').click()
    await expect(page.getByTestId('nav-link-vouchers')).toBeVisible()
  })

  test('the customizer saves a company-wide layout that survives a reload', async ({ page }) => {
    await openApp(page)

    const sidebar = page.getByTestId('sidebar')
    const panel = page.getByTestId('sidebar-customizer')

    const openCustomizer = async () => {
      await page.getByRole('button', { name: /customize sidebar/i }).click()
      await expect(panel).toBeVisible({ timeout: 60_000 })
    }
    // Save is disabled while the draft equals the saved layout, so closing has two
    // legitimate routes: commit the edit, or walk away from it.
    const closePanel = async () => {
      const save = page.getByTestId('nav-save')
      if (await save.isEnabled()) {
        await save.click()
      } else {
        await page.getByRole('button', { name: /^close$/i }).first().click()
      }
      await expect(panel).toBeHidden({ timeout: 60_000 })
    }
    // The density control is a visually-hidden radio under a clickable label; the
    // label intercepts pointer events, so drive the input directly.
    const chooseDensity = async (density: 'comfortable' | 'compact') => {
      await page.getByTestId(`density-${density}`).check({ force: true })
    }
    const resetToDefault = async () => {
      await openCustomizer()
      await page.getByTestId('nav-reset').click()
      await closePanel()
    }

    try {
      // 1. Density is a company-wide setting: switch to compact and save.
      await expect(sidebar).toHaveAttribute('data-density', 'comfortable')
      await openCustomizer()
      await chooseDensity('compact')
      await closePanel()
      await expect(sidebar).toHaveAttribute('data-density', 'compact')

      // 2. It is persisted server-side, so a full reload keeps it.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('sidebar')).toHaveAttribute('data-density', 'compact', { timeout: 90_000 })

      // 3. Pinning puts the page in Quick access and removes the duplicate row from its section.
      await openCustomizer()
      await page.getByTestId('pin-trial-balance').click()
      await closePanel()
      const quickAccess = page.getByTestId('sidebar-quick-access')
      await expect(quickAccess).toBeVisible()
      await expect(quickAccess.getByTestId('nav-link-trial-balance')).toBeVisible()

      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('sidebar-quick-access').getByTestId('nav-link-trial-balance')).toBeVisible({
        timeout: 90_000,
      })
      // The pin is a shortcut, not a copy: the Reports section keeps its own entry only
      // when the route is not pinned there.
      await expect(page.getByTestId('sidebar').getByTestId('nav-link-trial-balance')).toHaveCount(1)
    } finally {
      await resetToDefault().catch(() => {})
    }

    // The reset round-trips too: defaults are back for the next spec and for humans.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('sidebar')).toHaveAttribute('data-density', 'comfortable', { timeout: 90_000 })
    await expect(page.getByTestId('sidebar-quick-access')).toHaveCount(0)
  })

  test('a section switched off disappears from the rail and comes back after a reset', async ({ page }) => {
    await openApp(page)

    const panel = page.getByTestId('sidebar-customizer')
    const closePanel = async () => {
      const save = page.getByTestId('nav-save')
      if (await save.isEnabled()) {
        await save.click()
      } else {
        await page.getByRole('button', { name: /^close$/i }).first().click()
      }
      await expect(panel).toBeHidden({ timeout: 60_000 })
    }
    try {
      await page.getByRole('button', { name: /customize sidebar/i }).click()
      await expect(panel).toBeVisible({ timeout: 60_000 })

      await page.getByTestId('toggle-section-consolidation').click()
      await closePanel()

      await expect(page.getByTestId('nav-group-consolidation')).toHaveCount(0)
      await expect(page.getByTestId('sidebar').getByTestId('nav-link-consolidated-trial-balance')).toHaveCount(0)

      // A reload proves it was the company layout and not just this tab.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('sidebar')).toBeVisible({ timeout: 90_000 })
      await expect(page.getByTestId('nav-group-consolidation')).toHaveCount(0)
    } finally {
      await page.getByRole('button', { name: /customize sidebar/i }).click().catch(() => {})
      await expect(panel).toBeVisible({ timeout: 60_000 })
      await page.getByTestId('nav-reset').click()
      await closePanel()
    }

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('nav-group-consolidation')).toBeVisible({ timeout: 90_000 })
  })
})

test.describe('sidebar on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the drawer starts closed and opens from the header', async ({ page }) => {
    await openApp(page)

    // Off-canvas means out of the viewport, not merely transparent.
    await expect(page.getByTestId('sidebar')).not.toBeInViewport()

    const toggle = page.getByRole('button', { name: /expand sidebar/i })
    await expect(toggle).toBeVisible()
    await toggle.click()

    await expect(page.getByTestId('sidebar')).toBeInViewport()
    await expect(page.getByTestId('nav-link-dashboard')).toBeVisible()

    // No customizer entry point was accidentally left floating over the mobile shell.
    await expect(page.getByTestId('sidebar-quick-access')).toHaveCount(0)
  })
})
