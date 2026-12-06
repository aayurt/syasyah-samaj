/**
 * Rebuild the Syasyah Samaj books from the FY 2081/082 statement.
 *
 *   API_MCP_ALLOW_DESTRUCTIVE=1 npx tsx scripts/seed-syasyah.ts
 *   API_MCP_ALLOW_DESTRUCTIVE=1 SEED_RESUME=1 npx tsx scripts/seed-syasyah.ts
 *
 * 1. purges every tenant through POST /data-ops/purge-tenant (children first);
 * 2. creates the parent + 10 illakas and seeds their charts;
 * 3. creates users, fiscal year 2081/082, custom GL accounts;
 * 4. posts opening balances, fixed assets, the depreciation charge and each
 *    illaka's expense journals through the MCP stdio server;
 * 5. prints a reconciliation report.
 *
 * SEED_RESUME=1 skips steps 1-3 and reuses the existing tenants (looked up by
 * code), so a run that died mid-posting can be continued.
 *
 * Account codes follow the seeded COA template: 2xxx assets, 4xxx equity,
 * 7xxx/8xxx expenses. The statement's per-centre expense columns become one
 * journal per illaka (Dr expense / Cr Donation Income), so each illaka's
 * ledger equals its column. The 995 printing entry that the source statement
 * leaves outside the ten centres is booked to the parent.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import { api } from '../src/http/client.js'

const FY = {
  bsYear: 2081,
  startDate: '2024-07-16',
  endDate: '2025-07-15',
  journalDate: '2025-06-30',
  assetPurchaseDate: '2024-11-15',
}

const PASSWORD = 'Syasyah@2081'
const RESUME = process.env.SEED_RESUME === '1'

type Expenses = Record<string, number>

const CENTERS: Array<{ code: string; name: string; expenses: Expenses }> = [
  {
    code: '01',
    name: 'Koshabas 1',
    expenses: {
      '8110': 166980,
      '8120': 243290,
      '7402': 6565,
      '8160': 29425,
      '8180': 13785,
      '8190': 30233,
      '8130': 523304,
      '7301': 2904,
      '7601': 6500,
      '8140': 1913000,
      '8150': 6000,
      '8170': 28000,
      '7202': 100000,
      '8191': 2990,
      '8192': 26450,
    },
  },
  {
    code: '02',
    name: 'Mangalbazar 2',
    expenses: { '8110': 275660, '8120': 54568, '7402': 4790, '8180': 2095, '8190': 200 },
  },
  { code: '03', name: 'Subiti 3', expenses: { '8110': 99580, '8180': 500 } },
  { code: '04', name: 'Tang, Imbalu 4', expenses: { '8120': 23517, '7402': 1200, '8180': 500 } },
  { code: '05', name: 'Purnachandi 5', expenses: { '8110': 9690, '8120': 32968, '8160': 5000 } },
  { code: '06', name: 'Pulchowk 6', expenses: { '8110': 13548, '8120': 26478 } },
  { code: '07', name: 'Nakbahil 7', expenses: { '8120': 26600, '8180': 2800, '8190': 588 } },
  { code: '08', name: 'Imadol 8', expenses: { '8110': 19698, '8120': 81939, '8160': 3000 } },
  { code: '09', name: 'Ekantakuna 9', expenses: { '8110': 203325, '8120': 26965, '8160': 3000 } },
  { code: '10', name: 'Kupondole 10', expenses: { '8110': 284598, '8120': 94380 } },
]

/** Booked on the parent: the statement leaves this line outside the centres. */
const PARENT_EXPENSES: Expenses = { '7402': 995 }

const ACCOUNTS = [
  { code: '5810', name: 'Donation Income', type: 'income', groupCode: '7', normalBalance: 'credit' },
  { code: '8110', name: 'Program Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8120', name: 'General Assembly Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8130', name: 'Palishtha Day Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8140', name: 'Nyanoluga Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8150', name: 'Yal Newa Samaj Membership', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8160', name: 'Relief & Support', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8170', name: 'Sanitation Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8180', name: 'Meeting Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8190', name: 'Other Programme Expenses', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8191', name: 'Tax & Renewal', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8192', name: 'Photo Frame', type: 'expense', groupCode: '9', normalBalance: 'debit' },
  { code: '8200', name: 'Depreciation Expense', type: 'expense', groupCode: '9', normalBalance: 'debit' },
] as const

// FixedAssets.category is a select of lowercase values: land/building/other.
const FIXED_ASSETS = [
  { code: 'FA-LAND', name: 'Land', category: 'land', purchaseCost: 2713908, usefulLifeYears: 100, salvageValue: 2713908 },
  { code: 'FA-BLDG', name: 'Building', category: 'building', purchaseCost: 3639752, usefulLifeYears: 20, salvageValue: 0 },
  { code: 'FA-OTHER', name: 'Furniture, Equipment & Other Assets', category: 'other', purchaseCost: 136400, usefulLifeYears: 4, salvageValue: 0 },
]
const ADDITION = { code: 'FA-COMP', name: 'Computer & Accessories (addition)', category: 'computer', purchaseCost: 30400, usefulLifeYears: 4, salvageValue: 0 }

const total = (expenses: Expenses): number => Object.values(expenses).reduce((sum, value) => sum + value, 0)

type McpResult = { ok?: boolean; data?: Record<string, unknown>; checks?: unknown[] }

async function main(): Promise<void> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: process.cwd(),
    env: { ...process.env, API_MCP_LOG_LEVEL: 'error' },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'seed-syasyah', version: '1.0.0' })
  await client.connect(transport)

  const call = async (name: string, args: Record<string, unknown>): Promise<McpResult> => {
    const result = await client.callTool({ name, arguments: args })
    const text = Array.isArray(result.content)
      ? result.content.map((part) => ('text' in part ? part.text : '')).join('')
      : ''
    const payload = JSON.parse(text) as McpResult
    if (!payload.ok) throw new Error(`${name} failed: ${text.slice(0, 600)}`)
    return payload
  }

  await api.ensureSystemSession()

  let parent: { id: string; name: string }
  let created: Array<{ id: string; code: string; name: string }>
  const users: Array<{ email: string; tenant: string; role: string }> = []

  if (RESUME) {
    /* ── resume: reuse the tenants already created by the wiped run ───── */
    const existing = await api.listAll<{ id: number | string; code?: string }>('tenants', {
      limit: 200,
      maxDocs: 5000,
    })
    const byCode = new Map(existing.map((tenant) => [String(tenant.code ?? '').toUpperCase(), String(tenant.id)]))
    const parentId = byCode.get('SYASYAJ')
    if (!parentId) throw new Error('RESUME: parent SYASYAJ not found')
    parent = { id: parentId, name: 'Syasyah Samaj' }
    created = CENTERS.map((center) => {
      const id = byCode.get(`SYAS-${center.code}`)
      if (!id) throw new Error(`RESUME: illaka SYAS-${center.code} not found`)
      return { id, code: center.code, name: center.name }
    })
    console.log(`resumed with parent ${parent.id} and ${created.length} illakas`)
  } else {
    /* ── 1. wipe ─────────────────────────────────────────────────────── */
    const existing = await api.listAll<{ id: number | string; code?: string; parent?: unknown }>('tenants', {
      limit: 200,
      maxDocs: 5000,
    })
    const parentOf = (tenant: { parent?: unknown }): string | null => {
      const value = tenant.parent
      if (value == null) return null
      return String(typeof value === 'object' ? (value as { id: unknown }).id : value)
    }
    const byId = new Map(existing.map((tenant) => [String(tenant.id), tenant]))
    const depth = (tenant: { parent?: unknown }): number => {
      let d = 0
      let current: string | null = parentOf(tenant)
      while (current) {
        d += 1
        current = byId.get(current) ? parentOf(byId.get(current)!) : null
        if (d > 20) break
      }
      return d
    }
    const ordered = [...existing].sort((a, b) => depth(b) - depth(a))
    for (const tenant of ordered) {
      const id = String(tenant.id)
      const { data } = await api.post<Record<string, unknown>>(
        '/data-ops/purge-tenant',
        { tenant: id, confirm: id, includeChildren: false },
        { tenantId: null, omitTenantQuery: true, timeoutMs: 180_000 },
      )
      if (data.ok === false) throw new Error(`purge ${id} (${tenant.code}) incomplete: ${JSON.stringify(data)}`)
    }
    console.log(`purged ${ordered.length} tenants`)

    /* ── 2. parent + illakas ──────────────────────────────────────────── */
    const createTenant = async (body: Record<string, unknown>): Promise<{ id: string; name: string }> => {
      const { data } = await api.post<Record<string, unknown>>('/tenants', body, {
        tenantId: null,
        omitTenantQuery: true,
      })
      const doc = ((data as { doc?: Record<string, unknown> }).doc ?? data) as Record<string, unknown>
      return { id: String(doc.id), name: String(doc.name ?? body.name) }
    }

    const seedTenant = async (tenantId: string): Promise<void> => {
      await api.post(
        '/data-ops/seed-demo',
        { tenant: tenantId, seeds: ['accountGroups', 'accounts', 'taxTypes'] },
        { tenantId, timeoutMs: 120_000 },
      )
    }

    parent = await createTenant({
      name: 'Syasyah Samaj',
      code: 'SYASYAJ',
      slug: 'syasyah-samaj',
      type: 'central',
      active: true,
      enabled: true,
      isNonProfit: true,
      vatEnabled: false,
      allowSubCompanies: true,
    })

    // The tenant hook refuses children until the parent owns account groups and
    // a chart of accounts, so the parent is seeded before the illakas exist.
    await seedTenant(parent.id)

    created = []
    for (const center of CENTERS) {
      const doc = await createTenant({
        name: center.name,
        code: `SYAS-${center.code}`,
        slug: `syas-${center.code}`,
        type: 'illaka',
        parent: Number(parent.id),
        active: true,
        enabled: true,
        isNonProfit: true,
        vatEnabled: false,
        allowSubCompanies: false,
      })
      created.push({ ...doc, code: center.code })
    }
    console.log(`created parent ${parent.id} and ${created.length} illakas`)

    /* ── 3. seed chart + fiscal year + accounts ──────────────────────── */
    for (const tenant of created) await seedTenant(tenant.id)

    const all = [{ ...parent, code: 'CENTRAL' }, ...created]

    // Fiscal years belong to the parent accounting entity; a branch reports into
    // the parent's calendar, so only one year is created and it is made active.
    const fiscalYear = await call('setup_fiscal_year', {
      tenantId: parent.id,
      bsYear: FY.bsYear,
      startDate: FY.startDate,
      endDate: FY.endDate,
      makeActive: true,
    })
    const fiscalYearId = String((fiscalYear.data as Record<string, unknown>)?.id ?? '')
    if (fiscalYearId) {
      await api.patch(`/fiscal-years/${fiscalYearId}`, { status: 'active' }, { tenantId: parent.id })
    }

    for (const tenant of all) {
      await call('create_accounts', { tenantId: tenant.id, accounts: ACCOUNTS })
    }
    console.log('seeded charts, fiscal year 2081/082 and custom accounts')

    /* ── 4. users ────────────────────────────────────────────────────── */
    const createUser = async (
      tenantId: string,
      email: string,
      name: string,
      roles: string[],
      globalRole?: string,
    ): Promise<void> => {
      const { data } = await api.post<Record<string, unknown>>(
        '/company-users',
        { tenantId: Number(tenantId), email, name, password: PASSWORD, roles },
        { tenantId },
      )
      const doc = ((data as { user?: Record<string, unknown> }).user ?? data) as Record<string, unknown>
      if (globalRole && doc.id != null) {
        await api.patch(`/users/${doc.id}`, { role: globalRole }, { tenantId })
      }
      users.push({ email, tenant: tenantId, role: globalRole ?? `company:${roles.join(',')}` })
    }

    await createUser(parent.id, 'central.treasurer@syasyahsamaj.com', 'Central Treasurer', ['company-admin'], 'central-treasurer')
    await createUser(parent.id, 'central.auditor@syasyahsamaj.com', 'Central Auditor', ['auditor'], 'central-auditor')
    for (const [index, center] of created.entries()) {
      await createUser(center.id, `illaka${center.code}@syasyahsamaj.com`, `${CENTERS[index]!.name} Accountant`, [
        'accountant',
      ])
    }
    console.log(`created ${users.length} users (password ${PASSWORD})`)
  }

  /* ── 5. opening balances + fixed assets + depreciation ──────────── */
  // Opening balances are posted as a single balanced journal flagged
  // isOpenBalanceEntry so the consolidated statements exclude it from revenue.
  await call('create_journal_entry', {
    tenantId: parent.id,
    date: FY.startDate,
    narration: `Opening balances as at FY ${FY.bsYear}/${String(FY.bsYear + 1).slice(-3)}`,
    isOpenBalanceEntry: true,
    lines: [
      { accountCode: '2010', debit: 2713908, memo: 'Land' },
      { accountCode: '2020', debit: 3457765, memo: 'Building (WDV)' },
      { accountCode: '2030', debit: 79500, memo: 'Furniture, equipment and other (WDV)' },
      { accountCode: '4000', credit: 6251173, memo: 'Opening fund balance' },
    ],
  })

  for (const asset of [...FIXED_ASSETS, ADDITION]) {
    await call('create_fixed_asset', {
      tenantId: parent.id,
      ...asset,
      purchaseDate: asset.code === 'FA-COMP' ? FY.assetPurchaseDate : '2020-07-16',
      location: 'Syasyah Samaj',
    })
  }

  await call('create_journal_entry', {
    tenantId: parent.id,
    date: FY.journalDate,
    narration: 'Depreciation charge for FY 2081/082 (WDV basis per statement)',
    lines: [
      { accountCode: '8200', debit: 200363 },
      { accountCode: '2091', credit: 172888, memo: 'Building 5%' },
      { accountCode: '2092', credit: 27475, memo: 'Furniture and equipment 25%' },
    ],
  })

  await call('create_journal_entry', {
    tenantId: parent.id,
    date: FY.assetPurchaseDate,
    narration: 'Fixed asset purchase during FY 2081/082 (funded from the fund)',
    lines: [
      { accountCode: '2040', debit: 30400 },
      { accountCode: '4000', credit: 30400 },
    ],
  })

  /* ── 6. expense journals ─────────────────────────────────────────── */
  const postExpenses = async (tenantId: string, expenses: Expenses, narration: string): Promise<void> => {
    const credit = total(expenses)
    if (credit === 0) return
    await call('create_journal_entry', {
      tenantId,
      date: FY.journalDate,
      narration,
      lines: [
        ...Object.entries(expenses).map(([accountCode, amount]) => ({ accountCode, debit: amount })),
        { accountCode: '5810', credit, memo: 'Collections funding the year' },
      ],
    })
  }

  await postExpenses(parent.id, PARENT_EXPENSES, 'FY 2081/082 printing expense')
  for (const [index, center] of created.entries()) {
    await postExpenses(center.id, CENTERS[index]!.expenses, `FY 2081/082 expenses - ${CENTERS[index]!.name}`)
  }

  /* ── 7. verify ───────────────────────────────────────────────────── */
  const rows: Array<Record<string, unknown>> = []
  for (const [index, center] of created.entries()) {
    // The fiscal year is owned by the parent, so the illaka balance is read by date range.
    const result = await call('get_trial_balance', {
      tenantId: center.id,
      from: FY.startDate,
      to: FY.endDate,
    })
    const trialBalance = (result.data?.trialBalance ?? {}) as Record<string, unknown>
    const accounts = ((trialBalance.accounts ?? trialBalance.rows ?? trialBalance.lines ?? []) as Array<
      Record<string, unknown>
    >)
    const expense = accounts
      .filter((row) => /^[78]\d{3}$/.test(String(row.code ?? row.accountCode ?? '')))
      .reduce((sum, row) => sum + Number(row.debit ?? 0) - Number(row.credit ?? 0), 0)
    rows.push({
      center: CENTERS[index]!.name,
      expected: total(CENTERS[index]!.expenses),
      ledger: Math.round(expense * 100) / 100,
    })
  }

  await client.close()
  console.log(JSON.stringify({ parent, illakas: created, users, rows }, null, 2))
}

main().catch((error) => {
  console.error('seed-syasyah FAILED', error)
  process.exitCode = 1
})
