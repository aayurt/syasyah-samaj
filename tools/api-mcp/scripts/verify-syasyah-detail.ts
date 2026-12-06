/**
 * Detail verification for the Syasyah Samaj FY 2081/082 statement: reads the
 * per-illaka ledger columns (Schedule 7) and the consolidated statements back
 * from the running app and asserts them against the reproduced statement.
 *
 *   npx tsx scripts/verify-syasyah-detail.ts
 *
 * verify-syasyah.ts prints the raw reports (and truncates the consolidated ones
 * at 8k); this one asserts the figures and writes the full payload to
 * /tmp/verify-syasyah-detail.json.
 */

import { writeFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const PARENT = '686'
const FISCAL_YEAR = '1136'

/** Illaka tenant id → statement column (Schedule 7). */
const ILLAKAS: Array<[string, string, number]> = [
  ['687', 'Koshabas 1', 3099426],
  ['688', 'Mangalbazar 2', 337313],
  ['689', 'Subiti 3', 100080],
  ['690', 'Tang, Imbalu 4', 25217],
  ['691', 'Purnachandi 5', 47658],
  ['692', 'Pulchowk 6', 40026],
  ['693', 'Nakbahil 7', 29988],
  ['694', 'Imadol 8', 104637],
  ['695', 'Ekantakuna 9', 233290],
  ['696', 'Kupondole 10', 378978],
]

const CENTRAL_PRINTING = 995
const TOTAL_EXPENSES = 4397608
const DEPRECIATION = 200363
const NET_ASSETS = 6081210
const ASSETS_BEFORE_DEP = 6281573
const PALISHTHA_DAY = 523304

async function main(): Promise<void> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: process.cwd(),
    env: { ...process.env, API_MCP_LOG_LEVEL: 'error' },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'verify-syasyah-detail', version: '1.0.0' })
  await client.connect(transport)

  const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const result = await client.callTool({ name, arguments: args })
    const text = Array.isArray(result.content)
      ? result.content.map((part) => ('text' in part ? part.text : '')).join('')
      : ''
    let payload: any
    try {
      payload = JSON.parse(text)
    } catch {
      throw new Error(`${name} returned non-JSON: ${text.slice(0, 600)}`)
    }
    if (!payload.ok) throw new Error(`${name} failed: ${text.slice(0, 600)}`)
    return payload.data
  }

  await call('authenticate_test_user', {
    email: 'central.treasurer@syasyahsamaj.com',
    password: 'Syasyah@2081',
    tenantId: PARENT,
    sessionLabel: 'central',
  })

  const scope = { fiscalYearId: FISCAL_YEAR, sessionLabel: 'central' }
  const failures: string[] = []
  const raw: Record<string, unknown> = {}

  const expect = (label: string, actual: number, wanted: number): void => {
    if (actual !== wanted) failures.push(`${label}: ledger ${actual} != statement ${wanted}`)
  }

  /** Sum the expense lines for one account code out of a P&L payload. */
  const lineTotal = (pnl: any, code: string): number => {
    const p = pnl?.profitAndLoss ?? {}
    const rows: any[] = [...(p.cogs ?? []), ...(p.otherExpense ?? []), ...(p.operatingExpense ?? [])]
    return rows
      .filter((row) => String(row?.account?.code) === code)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)
  }

  // ── Schedule 7: per-illaka ledger column ────────────────────────────
  let ledgerTotal = 0
  console.log('illaka                        statement    ledger   diff')
  console.log('---------------------------------------------------------')
  for (const [tenantId, name, expected] of ILLAKAS) {
    const pnl = await call('get_profit_and_loss', { tenantId, ...scope })
    raw[`pnl-${tenantId}`] = pnl
    const totals = pnl?.profitAndLoss?.totals ?? {}
    const ledger = Number(totals.expense ?? 0)
    ledgerTotal += ledger
    expect(name, ledger, expected)
    console.log(
      `${name.padEnd(28)} ${String(expected).padStart(9)} ${String(ledger).padStart(9)} ${String(ledger - expected).padStart(6)} ${ledger === expected ? '✓' : '✗'}`,
    )
    if (name === 'Koshabas 1') {
      const palishtha = lineTotal(pnl, '8130')
      expect('Palishtha Day (8130)', palishtha, PALISHTHA_DAY)
      console.log(
        `  └ 8130 Palishtha Day row     ${String(PALISHTHA_DAY).padStart(9)} ${String(palishtha).padStart(9)} ${String(palishtha - PALISHTHA_DAY).padStart(6)} ${palishtha === PALISHTHA_DAY ? '✓' : '✗'}`,
      )
    }
  }

  // The parent carries the orphan printing column and the depreciation charge,
  // so the Schedule 7 "central" column is the 7402 row alone.
  const parentPnl = await call('get_profit_and_loss', { tenantId: PARENT, ...scope })
  raw['pnl-parent'] = parentPnl
  const printingLedger = lineTotal(parentPnl, '7402')
  const depreciationLedger = lineTotal(parentPnl, '8200')
  const parentExpense = Number(parentPnl?.profitAndLoss?.totals?.expense ?? 0)
  ledgerTotal += printingLedger
  expect('Central printing (7402)', printingLedger, CENTRAL_PRINTING)
  expect('Depreciation (8200)', depreciationLedger, DEPRECIATION)
  expect('Parent expense = printing + depreciation', parentExpense, CENTRAL_PRINTING + DEPRECIATION)
  console.log(
    `${'Central (printing, 7402)'.padEnd(28)} ${String(CENTRAL_PRINTING).padStart(9)} ${String(printingLedger).padStart(9)} ${String(printingLedger - CENTRAL_PRINTING).padStart(6)} ${printingLedger === CENTRAL_PRINTING ? '✓' : '✗'}`,
  )
  console.log('---------------------------------------------------------')
  console.log(
    `${'Total'.padEnd(28)} ${String(TOTAL_EXPENSES).padStart(9)} ${String(ledgerTotal).padStart(9)} ${String(ledgerTotal - TOTAL_EXPENSES).padStart(6)} ${ledgerTotal === TOTAL_EXPENSES ? '✓' : '✗'}`,
  )
  expect('Schedule 7 total', ledgerTotal, TOTAL_EXPENSES)

  // ── Consolidated statements ─────────────────────────────────────────
  const consolidatedPnl = await call('get_consolidated_report', {
    report: 'profit-loss',
    tenantId: PARENT,
    ...scope,
  })
  const consolidatedBs = await call('get_consolidated_report', {
    report: 'balance-sheet',
    tenantId: PARENT,
    ...scope,
  })
  raw['consolidated-pnl'] = consolidatedPnl
  raw['consolidated-bs'] = consolidatedBs

  const pnlTotals = consolidatedPnl?.data?.totals ?? {}
  const bsTotals = consolidatedBs?.data?.totals ?? {}
  const bsBalanced = consolidatedBs?.data?.balanced

  console.log('\nconsolidated profit & loss')
  console.log('  income          ', pnlTotals.income)
  console.log('  operating exp.  ', pnlTotals.operatingExpense)
  console.log('  net result      ', pnlTotals.netProfit)
  console.log('consolidated balance sheet')
  console.log('  non-current     ', bsTotals.nonCurrentAssets)
  console.log('  contra (dep.)   ', bsTotals.contraAssets)
  console.log('  assets          ', bsTotals.assets)
  console.log('  total equity    ', bsTotals.totalEquity)
  console.log('  balanced        ', bsBalanced)

  expect('consolidated income', Number(pnlTotals.income), TOTAL_EXPENSES)
  expect('consolidated operating expense', Number(pnlTotals.operatingExpense), TOTAL_EXPENSES + DEPRECIATION)
  expect('consolidated net result', Number(pnlTotals.netProfit), -DEPRECIATION)
  expect('consolidated non-current assets', Number(bsTotals.nonCurrentAssets), ASSETS_BEFORE_DEP)
  expect('consolidated accumulated depreciation', Number(bsTotals.contraAssets), DEPRECIATION)
  expect('consolidated assets', Number(bsTotals.assets), NET_ASSETS)
  expect('consolidated total equity', Number(bsTotals.totalEquity), NET_ASSETS)
  expect('consolidated liabilities', Number(bsTotals.liabilities ?? 0), 0)
  if (bsBalanced !== true) failures.push('consolidated balance sheet not balanced')

  writeFileSync('/tmp/verify-syasyah-detail.json', JSON.stringify(raw, null, 2))

  console.log('')
  if (failures.length) {
    console.error(`FAILED (${failures.length})`)
    for (const failure of failures) console.error(`  - ${failure}`)
    process.exitCode = 1
  } else {
    console.log(`ALL TIES ✓  assets ${bsTotals.assets} = fund ${bsTotals.totalEquity}, balanced ${bsBalanced}`)
  }

  await client.close()
}

main().catch((error) => {
  console.error('verify-syasyah-detail FAILED', error)
  process.exitCode = 1
})
