import { test as base, expect, request, type Page } from '@playwright/test'

/**
 * What a branch (illaka) user actually gets.
 *
 * Every other spec runs as a super-admin, which is exactly the persona that never experiences a
 * permission boundary. This spec signs in as a real `illaka-accountant` created through the API
 * MCP (`scripts/persona-matrix.mjs` uses the same account) and asserts the three things that
 * matter to them: they land in their own branch, their numbers match the API, and the admin
 * surface is not theirs.
 *
 * The password is a test-only credential registered in the API MCP registry under run
 * `ui-qa-personas`.
 */

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const PERSONA = {
  email: process.env.UI_QA_PERSONA_EMAIL || 'qa.illaka08@syasyah-qa.test',
  password: process.env.UI_QA_PERSONA_PASSWORD || 'QaIllaka2026!',
  tenantId: Number(process.env.UI_QA_PERSONA_TENANT || 769), // SYAS-08 after the docs reseed
  fiscalYearId: Number(process.env.UI_QA_PERSONA_FISCAL_YEAR || 1182),
}

type Fixtures = { personaPage: Page; expected: { income: number; expense: number; net: number } }
let storage: Awaited<ReturnType<Awaited<ReturnType<typeof request.newContext>>['storageState']>> | null = null
let expected: Fixtures['expected'] = { income: 0, expense: 0, net: 0 }
let expectedError: string | null = 'the P&L request never ran'

const test = base.extend<Fixtures>({
  // The demo super-admin state must not leak into these tests.
  storageState: { cookies: [], origins: [] },
  personaPage: async ({ browser }, use) => {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: storage ?? undefined,
      viewport: { width: 1440, height: 900 },
    })
    const page = await ctx.newPage()
    await use(page)
    await ctx.close()
  },
  // eslint-disable-next-line no-empty-pattern
  expected: async ({}, use) => use(expected),
})

test.beforeAll(async () => {
  const ctx = await request.newContext({ baseURL: ORIGIN, ignoreHTTPSErrors: true })
  // ~20 s of server CPU per sign-in (F-002), so the timeout has to be generous.
  const res = await ctx.post('/api/auth/sign-in/email', {
    data: { email: PERSONA.email, password: PERSONA.password },
    headers: { Origin: ORIGIN },
    timeout: 120_000,
  })
  expect(res.status(), `persona sign-in for ${PERSONA.email}: ${await res.text()}`).toBe(200)
  storage = await ctx.storageState()

  // The API's own figures for this branch and fiscal year, read *as the persona*. Retried once:
  // this request competes with the sign-in's CPU when the suite runs in parallel, and a throttled
  // fetch must not quietly turn the parity assertion into a skipped test.
  for (const attempt of [1, 2]) {
    const pl = await ctx.get(
      // The route is `profit-loss`; `profit-and-loss` is not a 404 — it answers 500 with the raw
      // SQL query (F-015), which is how this spec first failed.
      `/api/journal-entries/profit-loss?tenant=${PERSONA.tenantId}&fiscalYearId=${PERSONA.fiscalYearId}`,
      {
        headers: { Origin: ORIGIN, 'x-active-company-id': String(PERSONA.tenantId) },
        timeout: 120_000,
      },
    )
    if (pl.ok()) {
      const body = await pl.json()
      const totals = body?.profitAndLoss?.totals ?? body?.totals ?? {}
      expected = {
        income: Number(totals.income ?? body?.incomeTotal ?? 0),
        expense: Number(totals.cogs ?? 0) + Number(totals.otherExpense ?? 0),
        net: Number(totals.netProfit ?? 0),
      }
      expectedError = null
      break
    }
    expectedError = `P&L request answered ${pl.status()} on attempt ${attempt}`
  }
  await ctx.dispose()
})

const money = (text: string) => Number(text.replace(/[^0-9.-]/g, ''))

test('a branch user lands inside their own company, not in a chooser', async ({ personaPage }) => {
  await personaPage.goto(`${ORIGIN}/app/`)
  await expect(personaPage.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 120_000 })

  const body = await personaPage.evaluate(() => document.body.innerText)
  expect(body, 'an illaka user with one membership should not be asked to pick a company').not.toMatch(
    /(select|choose) (a )?(company|organisation)/i,
  )
  // The badge in the shell names the active company.
  expect(body, 'the shell must show the branch the user belongs to').toMatch(/SYAS-\d+/)

  const stored = await personaPage.evaluate(() => {
    for (const key of ['activeCompanyId', 'tenantId', 'activeTenantId']) {
      const raw = localStorage.getItem(key)
      if (raw) return raw
    }
    const dump = JSON.stringify(localStorage)
    const hit = dump.match(/(?:activeCompanyId|tenantId)"?\s*[:=]\s*"?(\d+)/)
    return hit?.[1] ?? null
  })
  if (stored) expect(String(stored), 'the active company must be the one they belong to').toBe(String(PERSONA.tenantId))
})

test('the branch dashboard agrees with the API for the same company', async ({ personaPage, expected: api }) => {
  test.skip(
    expectedError !== null,
    `cannot compare without the API figures: ${expectedError}`,
  )

  await personaPage.goto(`${ORIGIN}/app/`)
  await expect(personaPage.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 120_000 })

  const readCard = async (label: 'INCOME' | 'EXPENSES') => {
    const text = await personaPage.evaluate(() => document.body.innerText)
    const match = text.match(new RegExp(`${label}\\s*\\n[^\\n]*\\n\\s*([\\d,.-]+)`))
    return match ? money(match[1]) : null
  }

  // The KPI strip fills in after the shell; poll rather than sampling once.
  await expect
    .poll(() => readCard('INCOME'), { timeout: 60_000, message: 'the dashboard must render an income figure' })
    .not.toBeNull()

  expect(await readCard('INCOME'), `dashboard income vs API income (${api.income})`).toBe(api.income)
  expect(await readCard('EXPENSES'), `dashboard expenses vs API expense total (${api.expense})`).toBe(api.expense)
})

test('a branch user cannot reach the user administration', async ({ personaPage }) => {
  await personaPage.goto(`${ORIGIN}/app/`)
  await expect(personaPage.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 120_000 })

  await expect(
    personaPage.locator('a[href$="/users"], a[href$="/user-management"]'),
    'an illaka accountant must not be offered user administration',
  ).toHaveCount(0)

  await personaPage.goto(`${ORIGIN}/app/users`)
  await expect(personaPage.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 60_000 })
  const body = await personaPage.evaluate(() => document.body.innerText)

  // A rendered user table is a defect; a redirect, an empty state or a denial message is not.
  const hasUserTable = /@syasyahsamaj\.com/i.test(body) && /(role|super-admin|central)/i.test(body)
  expect(hasUserTable, 'an illaka accountant must not see the user directory').toBe(false)
})
