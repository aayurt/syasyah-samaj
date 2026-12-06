/**
 * Verify the FY 2081/082 books reproduce the source statement, using the MCP
 * report tools against the running app.
 *
 *   npx tsx scripts/verify-syasyah.ts
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const PARENT = '686'
const FISCAL_YEAR = '1136'

async function main(): Promise<void> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: process.cwd(),
    env: { ...process.env, API_MCP_LOG_LEVEL: 'error' },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'verify-syasyah', version: '1.0.0' })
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

  // The consolidated statements resolve the accounting entity from the acting
  // user's company, and the super-admin has none, so act as the central
  // treasurer (company-admin on the parent).
  const auth = await call('authenticate_test_user', {
    email: 'central.treasurer@syasyahsamaj.com',
    password: 'Syasyah@2081',
    tenantId: PARENT,
    sessionLabel: 'central',
  })
  console.log('acting as', JSON.stringify(auth.identity ?? auth.user ?? auth, null, 2).slice(0, 600))

  const scope = { tenantId: PARENT, fiscalYearId: FISCAL_YEAR, sessionLabel: 'central' }

  const balanceSheet = await call('get_balance_sheet', scope)
  const pnl = await call('get_profit_and_loss', scope)
  const consolidatedPnl = await call('get_consolidated_report', { report: 'profit-loss', ...scope })
  const consolidatedBs = await call('get_consolidated_report', { report: 'balance-sheet', ...scope })

  console.log('=== PARENT BALANCE SHEET ===')
  console.log(JSON.stringify(balanceSheet, null, 2).slice(0, 6000))
  console.log('=== PARENT P&L ===')
  console.log(JSON.stringify(pnl, null, 2).slice(0, 6000))
  console.log('=== CONSOLIDATED P&L ===')
  console.log(JSON.stringify(consolidatedPnl, null, 2).slice(0, 8000))
  console.log('=== CONSOLIDATED BALANCE SHEET ===')
  console.log(JSON.stringify(consolidatedBs, null, 2).slice(0, 8000))

  await client.close()
}

main().catch((error) => {
  console.error('verify-syasyah FAILED', error)
  process.exitCode = 1
})
