#!/usr/bin/env node
/**
 * Create ONE throwaway company through the app's own UI, for write-path testing.
 *
 * Approved explicitly: write-path coverage (voucher → posting → ledger) cannot be proven without
 * data, and the demo books must stay clean. So this drives the real company-selection screen —
 * the same screen a user sees on first sign-in — and records the new company id.
 *
 * It is deliberately the UI, not a seed script: the point is that the creation path a user takes is
 * itself exercised. Nothing is deleted; the company is disposable and named so it is obvious.
 *
 * Usage: node tools/ui-qa/scripts/create-qa-company.mjs [--name="QA Write Test"] [--code=QAW1] [--force]
 * Output: .cache/qa-reports/qa-company.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT } from '../lib/mcp.mjs'

const require = createRequire(path.join(ROOT, 'apps/billing/package.json'))
const { chromium } = require('@playwright/test')

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const STATE_PATH = path.join(ROOT, '.cache/pw-test-artifacts/state.json')
const OUT = path.join(ROOT, '.cache/qa-reports/qa-company.json')
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const CODE = arg('code', 'QAW1')
const NAME = arg('name', `QA Write Test ${new Date().toISOString().slice(0, 10)}`)
const FORCE = process.argv.includes('--force')

if (fs.existsSync(OUT) && !FORCE) {
  const existing = JSON.parse(fs.readFileSync(OUT, 'utf8'))
  console.log(`Already created: ${existing.name} (code ${existing.code}, tenant ${existing.tenantId}). Use --force to make another.`)
  process.exit(0)
}

const browser = await chromium.launch({ args: ['--no-sandbox', '--host-resolver-rules=MAP sysyah.local 127.0.0.1'] })
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  storageState: STATE_PATH,
  viewport: { width: 1440, height: 1000 },
})
// The gate only appears when no company is stored, so clear the stored choice on every load.
await context.addInitScript(() => {
  try {
    window.localStorage.removeItem('billing.selectedCompany')
  } catch {
    /* storage may be unavailable before the document exists */
  }
})
const page = await context.newPage()

await page.goto(`${ORIGIN}/app/`, { waitUntil: 'domcontentloaded' })
const addParent = page.getByRole('button', { name: /add parent company/i })
await addParent.waitFor({ state: 'visible', timeout: 120_000 })

await addParent.click()
const nameField = page.getByPlaceholder(/Syasyah Samaj Illaka/i)
await nameField.waitFor({ state: 'visible', timeout: 30_000 })
await nameField.fill(NAME)
await page.getByPlaceholder(/IL02/i).fill(CODE)
await page.getByRole('button', { name: /^Create$/i }).click()

// Either the card appears in the list or the server rejects it — both must be reported as facts.
const created = await page
  .getByText(NAME, { exact: false })
  .first()
  .waitFor({ state: 'visible', timeout: 120_000 })
  .then(() => true)
  .catch(() => false)

// Read the id from the app's own API with the same session, not from the DOM.
const tenants = await page.evaluate(async () => {
  const res = await fetch('/api/tenants?limit=300&depth=0', { headers: { accept: 'application/json' } })
  if (!res.ok) return { error: `HTTP ${res.status}` }
  const body = await res.json()
  return body.docs.map((t) => ({ id: String(t.id), name: t.name, code: t.code, type: t.type, slug: t.slug }))
})

await browser.close()

const match = Array.isArray(tenants) ? tenants.find((t) => t.code === CODE) : null
if (!match) {
  console.error('Company was not created.')
  console.error(created ? 'The name appeared on screen but the API has no tenant with that code.' : 'The create form did not accept the submission.')
  console.error(`API said: ${JSON.stringify(tenants).slice(0, 300)}`)
  process.exit(1)
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify({ ...match, createdAt: new Date().toISOString(), origin: ORIGIN }, null, 2))
console.log(`Created through the UI: ${match.name}`)
console.log(`  code ${match.code}  type ${match.type}  tenant ${match.id}  slug ${match.slug}`)
console.log(`  recorded in ${path.relative(ROOT, OUT)}`)
