import { test as setup, expect, request } from '@playwright/test'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Authenticates once against the real better-auth backend, records the company
 * selection, and saves the whole thing as storage state.
 *
 * Specs therefore never pay the ~20 s UI sign-in cost (finding F-002) and never assert
 * on the chooser by accident: the remembered company lives in `localStorage`, which is
 * part of a Playwright storage state only if a real browser produced it — so the
 * selection is performed once, here.
 *
 * Identity comes from the environment. The default is the demo super-admin: it is a
 * billing user on the server and reads every collection (the 403 that once blocked it
 * was a stale collection slug — finding F-006 in docs/qa/audit-findings.md).
 */
const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const EMAIL = process.env.UI_QA_EMAIL || 'demo@syasyahsamaj.com'
const PASSWORD = process.env.UI_QA_PASSWORD || 'SyashaDemo2026!'
const PARENT = new RegExp(process.env.UI_QA_PARENT || 'Syasyah Samaj', 'i')
const STATE = process.env.UI_QA_STATE_PATH
  ?? fileURLToPath(new URL('../../../../.cache/pw-test-artifacts/state.json', import.meta.url))

setup('authenticate', async ({ browser }) => {
  fs.mkdirSync(path.dirname(STATE), { recursive: true })

  // 1. Sign in through the API: no form, no browser, one round trip.
  const ctx = await request.newContext({ baseURL: ORIGIN, ignoreHTTPSErrors: true })
  // Sign-in is slow (~19 s server side, see F-002); the request timeout must allow it.
  const res = await ctx.post('/api/auth/sign-in/email', {
    data: { email: EMAIL, password: PASSWORD },
    headers: { Origin: ORIGIN },
    timeout: 90_000,
  })
  expect(res.status(), `sign-in status for ${EMAIL}: ${await res.text()}`).toBe(200)

  const body = await res.json()
  expect(body?.user?.email).toBe(EMAIL)
  expect(body?.token, 'better-auth must return a session token').toBeTruthy()

  const apiState = await ctx.storageState()
  const hasSessionCookie = apiState.cookies.some((c) => /session/i.test(c.name))
  expect(hasSessionCookie, 'session cookie must be present in storage state').toBeTruthy()
  await ctx.dispose()

  // 2. Walk the company chooser once, in a real browser, so `localStorage` carries the
  //    selection into every later spec.
  const browserCtx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: apiState })
  const page = await browserCtx.newPage()
  await page.goto(`${ORIGIN}/app/`, { waitUntil: 'domcontentloaded' })

  const chooser = page.getByRole('heading', { name: /Choose a (parent )?company/i })
  await chooser.waitFor({ state: 'visible', timeout: 90_000 })

  await page.getByRole('button', { name: PARENT }).first().click()
  // Step 2: the parent's own (consolidated) data set.
  const allData = page.getByRole('button', { name: /All .* data/i }).first()
  if (await allData.count()) await allData.click()

  await expect(chooser, 'the chooser must close after a company is chosen').toHaveCount(0, { timeout: 90_000 })

  // A data screen must render, or the saved state is useless to the specs that follow.
  await page.goto(`${ORIGIN}/app/accounts`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: /Chart of Accounts/i })).toBeVisible({ timeout: 90_000 })

  const state = await browserCtx.storageState()
  fs.writeFileSync(
    STATE,
    JSON.stringify({ ...state, _identity: { email: EMAIL, role: body.user.role, parent: PARENT.source } }, null, 2),
  )
  await browserCtx.close()

  // Provenance for whoever reads a failure later.
  console.log(`authenticated as ${EMAIL} (${body.user.role}) with company ${PARENT.source} → ${STATE}`)
})
