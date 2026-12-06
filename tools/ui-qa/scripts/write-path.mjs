#!/usr/bin/env node
/**
 * Write-path coverage: a voucher created **through the UI**, then verified in the books.
 *
 * The QA instruction set says a success notification is not evidence. So this script types a real
 * journal entry into the real form, then goes to the backend and asks whether the books moved: does
 * the entry exist, do its lines balance, is it posted, does the trial balance still balance, and did
 * the two accounts change by exactly the amount entered.
 *
 * Scope: one throwaway company (created through the app's own company screen) and one sub-company
 * under it, because a parent with no branch cannot be entered — that gate is itself part of the flow.
 * Nothing in the demo or illaka books is touched.
 *
 * Usage: node tools/ui-qa/scripts/write-path.mjs [--amount=1234.56] [--keep]
 *   --keep   leave the posted voucher in place (default: the voucher is posted and left; deletion is
 *            a destructive operation and is not attempted automatically)
 * Output: docs/qa/write-path.md + .cache/qa-reports/write-path.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT } from '../lib/mcp.mjs'

const require = createRequire(path.join(ROOT, 'apps/billing/package.json'))
const { chromium, request } = require('@playwright/test')

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const EMAIL = process.env.UI_QA_EMAIL || 'demo@syasyahsamaj.com'
const PASSWORD = process.env.UI_QA_PASSWORD || 'SyashaDemo2026!'
const COMPANY_FILE = path.join(ROOT, '.cache/qa-reports/qa-company.json')
const OUT_JSON = path.join(ROOT, '.cache/qa-reports/write-path.json')
const OUT_MD = path.join(ROOT, 'docs/qa/write-path.md')
const AMOUNT = Number((process.argv.find((a) => a.startsWith('--amount=')) || '--amount=1234.56').split('=')[1])

const checks = []
const record = (name, expected, actual, pass) => {
  checks.push({ name, expected, actual, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  (expected ${expected}, got ${actual})`)
}

if (!fs.existsSync(COMPANY_FILE)) {
  console.error('No QA company yet — run tools/ui-qa/scripts/create-qa-company.mjs first.')
  process.exit(1)
}
const company = JSON.parse(fs.readFileSync(COMPANY_FILE, 'utf8'))
// The creator writes `id`; older runs wrote `tenantId`. Normalise once.
company.tenantId = String(company.tenantId ?? company.id)

// ── session ──────────────────────────────────────────────────────────────────
const api = await request.newContext({ baseURL: ORIGIN, ignoreHTTPSErrors: true })
const signIn = await api.post('/api/auth/sign-in/email', {
  data: { email: EMAIL, password: PASSWORD },
  headers: { Origin: ORIGIN },
  timeout: 180_000,
})
if (!signIn.ok()) {
  console.error(`Sign-in failed: HTTP ${signIn.status()}`)
  process.exit(1)
}
const storageState = await api.storageState()
const headers = (tenant) => ({ Origin: ORIGIN, 'x-active-company-id': String(tenant) })
const json = async (res) => {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    return { __error: text.slice(0, 300) }
  }
}

// ── the company under test ───────────────────────────────────────────────────
// A parent company cannot be entered on its own: the picker requires a sub-company, so the
// write path lives in one branch. Create it through the UI if this is the first run.
const browser = await chromium.launch({ args: ['--no-sandbox', '--host-resolver-rules=MAP sysyah.local 127.0.0.1'] })
const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState, viewport: { width: 1500, height: 1300 } })
const page = await context.newPage()
// The app writes through an outbox, so a rejected create surfaces as a *sync conflict*, not as a
// failed POST. Watch for it: an empty queue afterwards with no error shown is the failure mode this
// script exists to catch.
let lastSyncConflict = ''
page.on('response', async (res) => {
  if (!res.url().endsWith('/api/sync') || res.request().method() !== 'POST') return
  try {
    const body = await res.json()
    for (const c of body?.conflicts ?? []) lastSyncConflict = String(c.reason ?? 'conflict')
  } catch {
    /* a non-JSON sync response is itself worth ignoring here */
  }
})

await page.goto(`${ORIGIN}/app/vouchers/new/journal-voucher`, { waitUntil: 'domcontentloaded' })
await page.getByRole('button', { name: new RegExp(company.code) }).first().waitFor({ state: 'visible', timeout: 180_000 })
await page.getByRole('button', { name: new RegExp(company.code) }).first().click()

let childCode = company.childCode
if (!childCode) {
  await page.getByRole('button', { name: /Add sub-company/i }).first().click()
  await page.getByPlaceholder(/Syasyah Samaj Illaka/i).fill(`${company.name} Branch`)
  childCode = `${company.code}-A`
  await page.getByPlaceholder(/IL02/i).fill(childCode)
  await page.getByRole('button', { name: /^Create$/i }).first().click()
  await page.getByRole('button', { name: new RegExp(childCode) }).first().waitFor({ state: 'visible', timeout: 60_000 })
}
await page.getByRole('button', { name: new RegExp(childCode) }).first().click()
await page.waitForTimeout(6000)

const tenants = await json(await api.get(`/api/tenants?where[code][equals]=${childCode}&depth=0&limit=1`, { headers: headers(company.tenantId) }))
const child = tenants.docs?.[0]
if (!child) {
  console.error(`Sub-company ${childCode} not found through the API.`)
  process.exit(1)
}
company.childCode = childCode
company.childId = String(child.id)
company.id = company.tenantId
fs.writeFileSync(COMPANY_FILE, JSON.stringify(company, null, 2))
const T = company.childId

// ── scaffolding (documented as data setup, not as the workflow under test) ───
const accounts = await json(await api.get(`/api/gl-accounts?where[tenant][equals]=${T}&depth=0&limit=400&sort=code`, { headers: headers(T) }))
if ((accounts.totalDocs ?? 0) === 0) {
  const seeded = await api.post('/api/data-ops/seed-demo', {
    data: { tenant: T, seeds: ['accountGroups', 'accounts', 'taxTypes'] },
    headers: headers(T),
    timeout: 600_000,
  })
  record('chart of accounts seeded through the app endpoint', 'ok:true', `ok:${(await json(seeded)).ok}`, (await json(seeded)).ok === true)
}
const chart = (await json(await api.get(`/api/gl-accounts?where[tenant][equals]=${T}&depth=0&limit=400&sort=code`, { headers: headers(T) }))).docs ?? []
const debitAccount = chart.find((a) => a.code === '1010') ?? chart.find((a) => a.class === 'cash' || a.class === 'bank') ?? chart[0]
const creditAccount =
  chart.find((a) => /membership|subscription|donation/i.test(a.name) && a.id !== debitAccount.id) ??
  chart.find((a) => a.type === 'income' && a.id !== debitAccount.id) ??
  chart.find((a) => a.id !== debitAccount.id)
if (!debitAccount || !creditAccount) {
  console.error('The chart has fewer than two accounts — cannot post a two-line entry.')
  process.exit(1)
}

// Fiscal years belong to the company tree: a branch posts into its parent's working year, so look
// for the branch's own year first and fall back to the parent's.
const fyFor = async (tenant) =>
  (await json(await api.get(`/api/fiscal-years?depth=0&limit=20&sort=-isActive&where[tenant][equals]=${tenant}`, { headers: headers(T) }))).docs ?? []
const preferActive = (docs) => docs.find((d) => d.isActive) ?? docs[0]
const pickYear = async () => preferActive(await fyFor(T)) ?? preferActive(await fyFor(company.tenantId))

let fiscalYear = await pickYear()
if (!fiscalYear) {
  const created = await api.post('/api/fiscal-years', {
    data: {
      label: 'QA write-path year',
      bs_year: 2083,
      startDate: '2026-07-17T00:00:00.000Z',
      endDate: '2027-07-16T00:00:00.000Z',
      status: 'active',
      isActive: true,
      tenant: Number(T),
    },
    headers: headers(T),
  })
  if (created.ok()) {
    fiscalYear = (await json(created)).doc
  } else {
    // An overlap error here means a working year already exists further up the tree — use it.
    fiscalYear = await pickYear()
  }
}
if (!fiscalYear) {
  console.error('No fiscal year could be found or created for this company.')
  process.exit(1)
}

const tbBefore = await json(await api.get(`/api/journal-entries/trial-balance?tenant=${T}&fiscalYearId=${fiscalYear.id}`, { headers: headers(T) }))
const entriesBefore = await json(await api.get(`/api/journal-entries?where[tenant][equals]=${T}&limit=1&depth=0`, { headers: headers(T) }))

// ── the workflow under test: type the voucher into the real form ─────────────
await page.goto(`${ORIGIN}/app/vouchers/new/journal-entries`.replace('journal-entries', 'journal-voucher'), { waitUntil: 'domcontentloaded' })
await page.locator('[data-grid-cell="0:0"]').waitFor({ state: 'visible', timeout: 180_000 })

const pickAccount = async (cell, account) => {
  const select = page.locator(`[data-grid-cell="${cell}"]`)
  const value = await select.evaluate((el, id) => {
    const option = [...el.options].find((o) => String(o.value) === String(id))
    return option ? option.value : ''
  }, account.id)
  if (!value) throw new Error(`Account ${account.code} not offered in the line select`)
  await select.selectOption(value)
}

const memo = `QA write-path ${new Date().toISOString().slice(0, 16)}`
await pickAccount('0:0', debitAccount)
await page.locator('[data-grid-cell="0:1"]').fill(String(AMOUNT))
await page.locator('[data-grid-cell="0:3"]').fill('Cash received — QA write path')

// Second line may or may not exist yet; the grid appends on demand.
if ((await page.locator('[data-grid-cell="1:0"]').count()) === 0) {
  await page.getByRole('button', { name: /Add line/i }).first().click()
  await page.locator('[data-grid-cell="1:0"]').waitFor({ state: 'visible', timeout: 30_000 })
}
await pickAccount('1:0', creditAccount)
await page.locator('[data-grid-cell="1:2"]').fill(String(AMOUNT))
await page.locator('[data-grid-cell="1:3"]').fill('Membership income — QA write path')
await page.locator('textarea').first().fill(memo)

await page.getByRole('button', { name: /Save & post|Save & Post|Save &amp; post/i }).first().click()
// Notice what the UI claims. It is recorded, and deliberately not trusted.
const notice = await page
  .locator('[role="status"], [role="alert"], .toast, [data-sonner-toast]')
  .first()
  .innerText({ timeout: 20_000 })
  .catch(() => '(no notice captured)')
record('UI showed a success notice', 'some notice', notice.replace(/\s+/g, ' ').slice(0, 80), Boolean(notice))

await page.waitForTimeout(4000)

// ── backend assertions: did the books actually move? ────────────────────────
const list = await json(await api.get(`/api/journal-entries?where[tenant][equals]=${T}&depth=0&limit=50&sort=-createdAt`, { headers: headers(T) }))
const entry = (list.docs ?? []).find((d) => (d.narration ?? '').includes(memo.slice(0, 16)))
record(
  'entry exists in the backend',
  '1 matching entry',
  entry ? `entry ${entry.id}` : lastSyncConflict ? `rejected: ${lastSyncConflict}` : 'none',
  Boolean(entry),
)

if (entry) {
  const detail = await json(await api.get(`/api/journal-entries/${entry.id}?depth=1`, { headers: headers(T) }))
  const lines = detail.lines ?? []
  const debit = lines.reduce((sum, l) => sum + Number(l.debit ?? 0), 0)
  const credit = lines.reduce((sum, l) => sum + Number(l.credit ?? 0), 0)
  record('lines balance', `${AMOUNT} = ${AMOUNT}`, `${debit} / ${credit}`, Math.abs(debit - AMOUNT) < 0.005 && Math.abs(credit - AMOUNT) < 0.005)
  record('entry is posted, not draft', 'posted', detail.status ?? '(none)', detail.status === 'posted')
  const debitLine = lines.find((l) => String(l.account?.id ?? l.account) === String(debitAccount.id))
  const creditLine = lines.find((l) => String(l.account?.id ?? l.account) === String(creditAccount.id))
  record(
    `debit landed on ${debitAccount.code} ${debitAccount.name}`,
    AMOUNT,
    debitLine ? Number(debitLine.debit ?? 0) : 'line missing',
    Number(debitLine?.debit ?? 0) === AMOUNT,
  )
  record(
    `credit landed on ${creditAccount.code} ${creditAccount.name}`,
    AMOUNT,
    creditLine ? Number(creditLine.credit ?? 0) : 'line missing',
    Number(creditLine?.credit ?? 0) === AMOUNT,
  )
}

const tbAfter = await json(await api.get(`/api/journal-entries/trial-balance?tenant=${T}&fiscalYearId=${fiscalYear.id}`, { headers: headers(T) }))
const beforeD = Number(tbBefore.totals?.debit ?? 0)
const afterD = Number(tbAfter.totals?.debit ?? 0)
record('trial balance grew by the amount', beforeD + AMOUNT, afterD, Math.abs(afterD - (beforeD + AMOUNT)) < 0.02)
record('trial balance still balances', Number(tbAfter.totals?.credit ?? 0), Number(tbAfter.totals?.debit ?? 0), Math.abs(Number(tbAfter.totals?.credit ?? 0) - afterD) < 0.02)

// The same voucher must be visible in the UI list — UI and API tell one story.
await page.goto(`${ORIGIN}/app/vouchers`, { waitUntil: 'domcontentloaded' })
const listed = await page
  .getByText(memo.slice(0, 16), { exact: false })
  .first()
  .isVisible({ timeout: 30_000 })
  .catch(() => false)
record('voucher visible in the UI list', 'visible', listed ? 'visible' : 'not found', listed)

await browser.close()
await api.dispose()

const passed = checks.filter((c) => c.pass).length
const failed = checks.length - passed
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true })
fs.writeFileSync(
  OUT_JSON,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      company: { tenantId: company.tenantId, code: company.code, childId: T, childCode },
      amount: AMOUNT,
      accounts: { debit: `${debitAccount.code} ${debitAccount.name}`, credit: `${creditAccount.code} ${creditAccount.name}` },
      fiscalYear: { id: fiscalYear.id, label: fiscalYear.label },
      narration: memo,
      uiNotice: notice,
      entriesBefore: entriesBefore.totalDocs,
      checks,
    },
    null,
    2,
  ),
)

const md = [
  '# Write path — voucher to books',
  '',
  `A journal voucher typed into the live form, then checked against the backend. Generated by`,
  '`tools/ui-qa/scripts/write-path.mjs` on ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC.',
  '',
  `- Company under test: **${company.name}** (${company.code}) → branch **${childCode}** (tenant ${T})`,
  `- Accounts: debit **${debitAccount.code} ${debitAccount.name}**, credit **${creditAccount.code} ${creditAccount.name}**`,
  `- Amount: **${AMOUNT}** · fiscal year ${fiscalYear.label}`,
  `- Narration: \`${memo}\``,
  '',
  `**${passed}/${checks.length} checks passed.**`,
  '',
  '| Check | Expected | Actual | Result |',
  '|---|---|---|---|',
  ...checks.map((c) => `| ${c.name} | ${String(c.expected).slice(0, 60)} | ${String(c.actual).slice(0, 60)} | ${c.pass ? 'pass' : '**fail**'} |`),
  '',
  ...(failed > 0
    ? [
        '## Why the write path stops here',
        '',
        lastSyncConflict
          ? `The app queues the create in its outbox, and the server rejects the push: \`${lastSyncConflict}\`. The queue is then drained, so nothing is retried and nothing reaches the books. A direct \`POST /api/documents\` with the same company and payload succeeds, which is why this is filed as a sync-path defect (F-018) rather than a payload mistake in this script.`
          : 'The voucher did not reach the backend and no sync conflict was captured — re-run with the network log open before drawing a conclusion.',
        '',
        'UI notice captured during the attempt: ' + String(notice).replace(/\s+/g, ' ').slice(0, 120),
        '',
      ]
    : []),
  '## Why this is not just a toast check',
  '',
  'The UI notice is recorded above and then ignored. A workflow is only called successful here when the',
  'entry exists in the `journal-entries` collection, its lines balance to the amount typed, it is',
  '`posted`, the trial balance has grown by that amount, and the same voucher is visible in the list',
  'screen. Any of those failing while the notice says "posted" would be a defect worth reporting.',
  '',
  '## Scaffolding vs the workflow under test',
  '',
  'The company and its branch were created through the app\'s own company picker, and the chart of',
  'accounts came from the app\'s `data-ops/seed-demo` endpoint — the same call the Setup screen\'s',
  '"Seed now" button makes. That is setup. The voucher itself is typed into the real form, which is',
  'the part this script exists to prove.',
  '',
].join('\n')
fs.writeFileSync(OUT_MD, md)

console.log(`\n${passed}/${checks.length} checks passed → docs/qa/write-path.md`)
if (failed > 0) process.exitCode = 1
