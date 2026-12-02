#!/usr/bin/env node
/**
 * Phase 5.2.2.2 acceptance fixture seeder.
 *
 * Creates a persisted, realistic accounting dataset for the Consolidated Trial
 * Balance UI acceptance run:
 *
 *   Parent A (ACC-A) + branches A1/A2, Parent B (ACC-B) + branch B1
 *   - four fiscal years on Parent A, one per balanced/reconciled scenario
 *   - COA templates, GL accounts (mapped / unmapped / exception)
 *   - posted balanced journal entries with known amounts
 *   - opening balances that exercise warnings and unposted adjustments
 *   - central + branch login users (better-auth credential rows)
 *
 * Runs against the live app over https://sysyah.local (never localhost) and
 * uses psql only to write better-auth credential hashes.
 */
import { execFileSync } from 'node:child_process'
import { hashPassword } from 'better-auth/crypto'

// The local Docker proxy uses a self-signed certificate for sysyah.local.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const ORIGIN = 'https://sysyah.local'
const DB_URL = 'postgresql://postgres:postgres@localhost:5433/syasyah'
const DEMO = { email: 'demo@syasyahsamaj.com', password: 'SyashaDemo2026!' }
const PASSWORD = 'password1234'

const SUPER_A_EMAIL = 'acc.super.a@test.local'
const SUPER_B_EMAIL = 'acc.super.b@test.local'
const CENTRAL_A_EMAIL = 'acc.central.a@test.local'
const CENTRAL_B_EMAIL = 'acc.central.b@test.local'
const BRANCH_A1_EMAIL = 'acc.branch.a1@test.local'

let cookie = ''

function setCookieFrom(res) {
  const raw = res.headers.getSetCookie?.() || []
  if (raw.length) cookie = raw.map((c) => c.split(';')[0]).join('; ')
}

async function req(path, { method = 'GET', body } = {}) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' }
  if (cookie) headers.Cookie = cookie
  const res = await fetch(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  setCookieFrom(res)
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`)
  }
  return json
}

const q = (obj) => new URLSearchParams(obj).toString()

async function find(collection, where = {}, limit = 100) {
  const params = { limit: String(limit), depth: '0', ...where }
  const res = await req(`/api/${collection}?${q(params)}`)
  return res?.docs || []
}

async function create(collection, data) {
  const res = await req(`/api/${collection}`, { method: 'POST', body: data })
  return res?.doc ?? res
}

async function update(collection, id, data) {
  const res = await req(`/api/${collection}/${id}`, { method: 'PATCH', body: data })
  return res?.doc ?? res
}

async function remove(collection, id) {
  try {
    await req(`/api/${collection}/${id}`, { method: 'DELETE' })
  } catch (e) {
    console.warn(`  ! delete ${collection}/${id}: ${e.message.slice(0, 160)}`)
  }
}

function sql(statement) {
  execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-c', statement], { stdio: 'pipe' })
}

async function login(email, password) {
  cookie = ''
  const res = await fetch(`${ORIGIN}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`login ${email} -> ${res.status}: ${text.slice(0, 300)}`)
  setCookieFrom(res)
  return JSON.parse(text)
}

async function tryLogin(email, password) {
  try { return await login(email, password) } catch { return null }
}

/** Delete one accounting entity's reportable data. Requires a session whose
 *  accounting entity is that parent. */
async function deleteAccounting(parentId, branchIds) {
  const tenantIds = [parentId, ...branchIds]
  for (const tenantId of tenantIds) {
    for (const coll of ['opening-balances', 'journal-entries', 'account-mappings', 'gl-accounts', 'account-groups', 'fiscal-years']) {
      let rows = []
      try {
        rows = await find(coll, { 'where[tenant][equals]': String(tenantId) }, 500)
      } catch (e) {
        console.warn(`  ! list ${coll} for tenant ${tenantId}: ${e.message.slice(0, 100)}`)
        continue
      }
      for (const row of rows) await remove(coll, row.id)
    }
  }
}

async function cleanup() {
  console.log('• cleaning previous acceptance fixtures (if any)')

  const fxTenants = await find('tenants', { 'where[slug][like]': 'acc-%' })

  // Delete accounting data under each parent using that parent's own central
  // user, because mapping read access is scoped to the user's accounting entity.
  for (const email of [CENTRAL_A_EMAIL, CENTRAL_B_EMAIL]) {
    const session = await tryLogin(email, PASSWORD)
    if (!session) continue
    let me = null
    try { me = await req('/api/users/me') } catch { /* ignore */ }
    const user = me?.user || session?.user
    const assigned = user?.tenants?.[0]?.tenant
    const parentId = assigned ? (typeof assigned === 'object' ? assigned.id : assigned) : null
    if (!parentId) continue
    const children = fxTenants.filter((t) => t.type === 'illaka' && String(t.parent?.id ?? t.parent) === String(parentId))
    await deleteAccounting(parentId, children.map((c) => c.id))
  }

  await login(DEMO.email, DEMO.password)

  // Fallback sweep: the per-user passes above need the fixture central users to
  // still exist. If they were removed (e.g. an integration suite purged every
  // @test.local user), remove each tenant's accounting rows as the bootstrap
  // super-admin — otherwise Payload's ON DELETE SET NULL hits NOT NULL columns
  // on gl_accounts and the tenant delete fails.
  for (const t of fxTenants) await deleteAccounting(t.id, [])

  // Users (sessions + credentials + user rows). Sessions hold the FK that
  // otherwise blocks the Payload user delete.
  const fxUsers = await find('users', { 'where[email][like]': 'acc.' })
  for (const u of fxUsers) {
    sql(`DELETE FROM sessions WHERE user_id = ${Number(u.id)}; DELETE FROM accounts WHERE user_id = ${Number(u.id)};`)
    await remove('users', u.id)
  }

  // Branches, then parents.
  for (const t of fxTenants.filter((t) => t.type === 'illaka')) await remove('tenants', t.id)
  for (const t of fxTenants.filter((t) => t.type !== 'illaka')) await remove('tenants', t.id)

  // Templates.
  const templates = await find('coa-template-accounts', { 'where[code][like]': 'ACT-%' }, 500)
  for (const t of templates) await remove('coa-template-accounts', t.id)

  console.log(`  cleaned ${fxTenants.length} tenants, ${fxUsers.length} users, ${templates.length} templates`)
}

async function makeUser({ email, role, tenantId, name }) {
  const user = await create('users', {
    email,
    name,
    role,
    tenant: tenantId,
    tenants: [{ tenant: tenantId }],
  })
  const hash = await hashPassword(PASSWORD)
  sql(
    `INSERT INTO accounts (account_id, provider_id, user_id, password, updated_at, created_at) ` +
    `VALUES ('${user.id}', 'credential', ${Number(user.id)}, '${hash}', now(), now());`,
  )
  return user
}

async function main() {
  console.log('• logging in as bootstrap super-admin')
  await login(DEMO.email, DEMO.password)

  await cleanup()

  console.log('• tenants')
  const parentA = await create('tenants', { name: 'Acceptance Central A', slug: 'acc-central-a', code: 'ACC-A', type: 'central' })
  // Branches may only be registered after the parent has an account group and
  // chart of accounts, so seed one bootstrap group/account per parent.
  await create('account-groups', { name: 'Acceptance Assets', code: 'ACC-G-ASSET', type: 'asset', tenant: parentA.id })
  await create('gl-accounts', { code: 'ACC-BOOT-A', name: 'Bootstrap Account A', tenant: parentA.id, type: 'asset', financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' })
  const branchA1 = await create('tenants', { name: 'Acceptance Branch A1', slug: 'acc-branch-a1', code: 'ACC-A1', type: 'illaka', parent: parentA.id })
  const branchA2 = await create('tenants', { name: 'Acceptance Branch A2', slug: 'acc-branch-a2', code: 'ACC-A2', type: 'illaka', parent: parentA.id })
  const parentB = await create('tenants', { name: 'Acceptance Central B', slug: 'acc-central-b', code: 'ACC-B', type: 'central' })
  await create('account-groups', { name: 'Acceptance Assets B', code: 'ACC-G-ASSET-B', type: 'asset', tenant: parentB.id })
  await create('gl-accounts', { code: 'ACC-BOOT-B', name: 'Bootstrap Account B', tenant: parentB.id, type: 'asset', financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' })
  const branchB1 = await create('tenants', { name: 'Acceptance Branch B1', slug: 'acc-branch-b1', code: 'ACC-B1', type: 'illaka', parent: parentB.id })

  console.log('• users')
  const superA = await makeUser({ email: SUPER_A_EMAIL, role: 'super-admin', tenantId: parentA.id, name: 'Acceptance Super A' })
  const superB = await makeUser({ email: SUPER_B_EMAIL, role: 'super-admin', tenantId: parentB.id, name: 'Acceptance Super B' })
  const userA = await makeUser({ email: CENTRAL_A_EMAIL, role: 'central-treasurer', tenantId: parentA.id, name: 'Acceptance Central A' })
  const userB = await makeUser({ email: CENTRAL_B_EMAIL, role: 'central-treasurer', tenantId: parentB.id, name: 'Acceptance Central B' })
  const userBranch = await makeUser({ email: BRANCH_A1_EMAIL, role: 'illaka-accountant', tenantId: branchA1.id, name: 'Acceptance Branch A1' })

  console.log('• chart-of-accounts templates')
  const tmplCash = await create('coa-template-accounts', { name: 'Cash — consolidated', code: 'ACT-T100', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' })
  const tmplDues = await create('coa-template-accounts', { name: 'Member Dues — consolidated', code: 'ACT-T200', type: 'liability', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'credit' })
  const tmplExcInvalid = await create('coa-template-accounts', { name: 'Exception Template — later deactivated', code: 'ACT-T900', type: 'asset', active: true, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance: 'debit' })

  const acct = (code, name, tenant, type, normalBalance) =>
    create('gl-accounts', { code, name, tenant, type, financialStatement: 'balance-sheet', currencyCode: 'NPR', normalBalance })

  const map = (parent, sourceTenant, sourceAccount, template, scope, status = 'active') =>
    create('account-mappings', { parentTenant: parent.id, sourceTenant, sourceAccount: sourceAccount.id, parentTemplateAccount: template.id, scope, status, tenant: sourceTenant })

  // ── Parent A ────────────────────────────────────────────────────────
  console.log('• Parent A accounts + mappings (as ACC-A central user)')
  await login(CENTRAL_A_EMAIL, PASSWORD)
  const pCash = await acct('ACC-P-CASH', 'Parent Cash', parentA.id, 'asset', 'debit')
  const pDues = await acct('ACC-P-DUES', 'Parent Dues', parentA.id, 'liability', 'credit')
  const pUnmapped = await acct('ACC-P-UNM', 'Parent Unmapped Expense', parentA.id, 'asset', 'debit')
  const pExcInactive = await acct('ACC-P-EXC1', 'Parent Inactive Mapping', parentA.id, 'asset', 'debit')
  const a1Cash = await acct('ACC-A1-CASH', 'Branch A1 Cash', branchA1.id, 'asset', 'debit')
  const a1Dues = await acct('ACC-A1-DUES', 'Branch A1 Dues', branchA1.id, 'liability', 'credit')
  const a1Unmapped = await acct('ACC-A1-UNM', 'Branch A1 Unmapped Expense', branchA1.id, 'asset', 'debit')
  const a2Cash = await acct('ACC-A2-CASH', 'Branch A2 Cash', branchA2.id, 'asset', 'debit')
  const a2Dues = await acct('ACC-A2-DUES', 'Branch A2 Dues', branchA2.id, 'liability', 'credit')
  const a2ExcInvalid = await acct('ACC-A2-EXC2', 'Branch A2 Invalid Mapping', branchA2.id, 'asset', 'debit')

  await map(parentA, parentA.id, pCash, tmplCash, 'parent')
  await map(parentA, parentA.id, pDues, tmplDues, 'parent')
  await map(parentA, branchA1.id, a1Cash, tmplCash, 'branch')
  await map(parentA, branchA1.id, a1Dues, tmplDues, 'branch')
  await map(parentA, branchA2.id, a2Cash, tmplCash, 'branch')
  await map(parentA, branchA2.id, a2Dues, tmplDues, 'branch')
  await map(parentA, parentA.id, pExcInactive, tmplCash, 'parent', 'inactive')
  await map(parentA, branchA2.id, a2ExcInvalid, tmplExcInvalid, 'branch')

  // Deactivate the template used by A2-EXC2 AFTER the active mapping exists so
  // the mapping becomes an active/invalid mapping (a real mapping exception).
  await login(DEMO.email, DEMO.password)
  await update('coa-template-accounts', tmplExcInvalid.id, { active: false })
  await login(CENTRAL_A_EMAIL, PASSWORD)

  console.log('• Parent A fiscal years')
  const fy = (label, startDate, endDate) =>
    create('fiscal-years', { tenant: parentA.id, label, startDate, endDate, status: 'open', isActive: false })
  const fy2026 = await fy('ACT-2026', '2026-01-01', '2026-12-31')
  const fy2027 = await fy('ACT-2027', '2027-01-01', '2027-12-31')
  const fy2028 = await fy('ACT-2028', '2028-01-01', '2028-12-31')
  const fy2029 = await fy('ACT-2029', '2029-01-01', '2029-12-31')
  // Deliberately empty year for the empty-state acceptance checks.
  const fy2030 = await fy('ACT-2030', '2030-01-01', '2030-12-31')

  const je = (date, tenant, fiscalYear, narration, lines) =>
    create('journal-entries', { date, tenant, fiscalYear, narration, status: 'posted', lines })

  console.log('• FY2026 — balanced + reconciled (known amounts)')
  await je('2026-02-01', parentA.id, fy2026.id, 'Parent mapped', [
    { account: pCash.id, debit: 1000 }, { account: pDues.id, credit: 1000 },
  ])
  await je('2026-02-02', branchA1.id, fy2026.id, 'Branch A1 mapped', [
    { account: a1Cash.id, debit: 500 }, { account: a1Dues.id, credit: 500 },
  ])
  await je('2026-02-03', branchA2.id, fy2026.id, 'Branch A2 mapped', [
    { account: a2Cash.id, debit: 250 }, { account: a2Dues.id, credit: 250 },
  ])
  await je('2026-02-04', parentA.id, fy2026.id, 'Parent unmapped + mapped credit', [
    { account: pUnmapped.id, debit: 300 }, { account: pDues.id, credit: 300 },
  ])
  await je('2026-02-05', branchA1.id, fy2026.id, 'Branch A1 unmapped + mapped credit', [
    { account: a1Unmapped.id, debit: 200 }, { account: a1Dues.id, credit: 200 },
  ])
  await je('2026-02-06', parentA.id, fy2026.id, 'Parent inactive-mapping exception + mapped credit', [
    { account: pExcInactive.id, debit: 150 }, { account: pDues.id, credit: 150 },
  ])
  await je('2026-02-07', branchA2.id, fy2026.id, 'Branch A2 invalid-mapping exception + mapped credit', [
    { account: a2ExcInvalid.id, debit: 120 }, { account: a2Dues.id, credit: 120 },
  ])

  console.log('• FY2027 — balanced + unreconciled (warning)')
  await je('2027-02-01', parentA.id, fy2027.id, 'Parent mapped', [
    { account: pCash.id, debit: 800 }, { account: pDues.id, credit: 800 },
  ])
  await create('opening-balances', {
    account: pCash.id, fiscalYear: fy2027.id, amount: 400, tenant: parentA.id,
    status: 'posted', postedToJournal: true,
  })

  console.log('• FY2028 — unbalanced + reconciled')
  await je('2028-02-01', parentA.id, fy2028.id, 'Parent mapped', [
    { account: pCash.id, debit: 600 }, { account: pDues.id, credit: 600 },
  ])
  await create('opening-balances', {
    account: pCash.id, fiscalYear: fy2028.id, amount: 1000, tenant: parentA.id,
    status: 'posted', postedToJournal: false,
  })

  console.log('• FY2029 — unbalanced + unreconciled')
  await je('2029-02-01', parentA.id, fy2029.id, 'Parent mapped', [
    { account: pCash.id, debit: 700 }, { account: pDues.id, credit: 700 },
  ])
  await create('opening-balances', {
    account: pCash.id, fiscalYear: fy2029.id, amount: 500, tenant: parentA.id,
    status: 'posted', postedToJournal: false,
  })
  await create('opening-balances', {
    account: pDues.id, fiscalYear: fy2029.id, amount: -300, tenant: parentA.id,
    status: 'posted', postedToJournal: true,
  })

  // ── Parent B (isolation reference) ──────────────────────────────────
  console.log('• Parent B accounts + mappings (as ACC-B central user)')
  await login(CENTRAL_B_EMAIL, PASSWORD)
  const pbCash = await acct('ACC-BP-CASH', 'Parent B Cash', parentB.id, 'asset', 'debit')
  const pbDues = await acct('ACC-BP-DUES', 'Parent B Dues', parentB.id, 'liability', 'credit')
  const b1Cash = await acct('ACC-B1-CASH', 'Branch B1 Cash', branchB1.id, 'asset', 'debit')
  const b1Dues = await acct('ACC-B1-DUES', 'Branch B1 Dues', branchB1.id, 'liability', 'credit')
  await map(parentB, parentB.id, pbCash, tmplCash, 'parent')
  await map(parentB, parentB.id, pbDues, tmplDues, 'parent')
  await map(parentB, branchB1.id, b1Cash, tmplCash, 'branch')
  await map(parentB, branchB1.id, b1Dues, tmplDues, 'branch')
  const fyB = await create('fiscal-years', { tenant: parentB.id, label: 'ACT-B-2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open', isActive: true })
  await je('2026-02-01', parentB.id, fyB.id, 'Parent B mapped', [
    { account: pbCash.id, debit: 4321 }, { account: pbDues.id, credit: 4321 },
  ])
  await je('2026-02-02', branchB1.id, fyB.id, 'Branch B1 mapped', [
    { account: b1Dues.id, debit: 100 }, { account: b1Cash.id, credit: 100 },
  ])

  console.log('• verifying with real sessions + consolidated API')
  const loginA = await login(CENTRAL_A_EMAIL, PASSWORD)
  const cookieA = cookie
  const loginB = await login(CENTRAL_B_EMAIL, PASSWORD)
  const cookieB = cookie

  async function report(sessionCookie, fiscalYearId, branchId = '') {
    cookie = sessionCookie
    const params = new URLSearchParams({ fiscalYear: String(fiscalYearId), includeUnmapped: 'true' })
    if (branchId) params.set('branch', String(branchId))
    return req(`/api/journal-entries/consolidated-trial-balance?${params.toString()}`)
  }

  const r26 = await report(cookieA, fy2026.id)
  const r27 = await report(cookieA, fy2027.id)
  const r28 = await report(cookieA, fy2028.id)
  const r29 = await report(cookieA, fy2029.id)
  const rBranch = await report(cookieA, fy2026.id, branchA1.id)
  const rB = await report(cookieB, fyB.id)

  const summary = {
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    users: {
      superA: { id: superA.id, email: SUPER_A_EMAIL, password: PASSWORD, tenant: 'ACC-A' },
      superB: { id: superB.id, email: SUPER_B_EMAIL, password: PASSWORD, tenant: 'ACC-B' },
    centralA: { id: userA.id, email: CENTRAL_A_EMAIL, password: PASSWORD, tenant: 'ACC-A' },
      centralB: { id: userB.id, email: CENTRAL_B_EMAIL, password: PASSWORD, tenant: 'ACC-B' },
      branchA1: { id: userBranch.id, email: BRANCH_A1_EMAIL, password: PASSWORD, tenant: 'ACC-A1' },
    },
    tenants: {
      parentA: { id: parentA.id, code: 'ACC-A' },
      branchA1: { id: branchA1.id, code: 'ACC-A1' },
      branchA2: { id: branchA2.id, code: 'ACC-A2' },
      parentB: { id: parentB.id, code: 'ACC-B' },
      branchB1: { id: branchB1.id, code: 'ACC-B1' },
    },
    fiscalYears: { fy2026: fy2026.id, fy2027: fy2027.id, fy2028: fy2028.id, fy2029: fy2029.id, fy2030: fy2030.id, fyB: fyB.id },
    reports: {
      fy2026: r26,
      fy2027: r27,
      fy2028: r28,
      fy2029: r29,
      fy2026BranchA1: rBranch,
      fyB: rB,
    },
  }

  const fs = await import('node:fs/promises')
  await fs.mkdir('apps/billing/e2e/fixtures', { recursive: true })
  await fs.writeFile('apps/billing/e2e/fixtures/phase5222.json', JSON.stringify(summary, null, 2))

  console.log('\n=== FY2026 ===')
  console.log('all', r26.consolidated.totals.all, 'balanced', r26.consolidated.balanced, 'reconciled', r26.reconciled, 'warnings', r26.integrityWarnings)
  console.log('mapped', r26.consolidated.totals.mapped, 'unmapped', r26.consolidated.totals.unmapped, 'exceptions', r26.consolidated.totals.exceptions)
  console.log('perTenant', r26.perTenant.map((t) => ({ tenant: t.tenant, totals: t.totals ?? t })))
  console.log('\n=== FY2027 ===', 'balanced', r27.consolidated.balanced, 'reconciled', r27.reconciled, r27.integrityWarnings)
  console.log('=== FY2028 ===', 'balanced', r28.consolidated.balanced, 'reconciled', r28.reconciled, r28.integrityWarnings)
  console.log('=== FY2029 ===', 'balanced', r29.consolidated.balanced, 'reconciled', r29.reconciled, r29.integrityWarnings)
  console.log('=== Branch A1 (FY2026) ===', 'all', rBranch.consolidated.totals.all)
  console.log('=== Parent B ===', 'all', rB.consolidated.totals.all)
  console.log('\nWrote apps/billing/e2e/fixtures/phase5222.json')
}

main().catch((e) => {
  console.error('SEED FAILED:', e)
  process.exit(1)
})
