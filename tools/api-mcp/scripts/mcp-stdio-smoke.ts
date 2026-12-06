/**
 * End-to-end MCP stdio smoke test.
 *
 * Spawns the server exactly as an AI client does, performs the MCP handshake,
 * lists the tool inventory and invokes a read-only tool over the protocol.
 * This proves the transport layer, tool registration and result serialisation
 * work — the vitest suites cover the tool logic itself.
 *
 * Run: npx tsx scripts/mcp-stdio-smoke.ts
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

async function main(): Promise<void> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: process.cwd(),
    env: { ...process.env, API_MCP_LOG_LEVEL: 'error' },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'dsh-stdio-smoke', version: '1.0.0' })
  await client.connect(transport)

  const { tools } = await client.listTools()
  const names = tools.map((tool) => tool.name).sort()
  if (names.length < 70) throw new Error(`expected at least 70 tools, got ${names.length}`)
  console.log(`tools: ${names.length}`)

  const required = [
    'list_test_suites',
    'create_test_organization',
    'validate_accounting',
    'inspect_database_integrity',
    'preview_cleanup',
    'post_opening_balances',
  ]
  for (const name of required) {
    if (!names.includes(name)) throw new Error(`missing required tool: ${name}`)
  }

  const result = await client.callTool({ name: 'list_test_suites', arguments: {} })
  const text = Array.isArray(result.content)
    ? result.content.map((part) => ('text' in part ? part.text : '')).join('')
    : ''
  const payload = JSON.parse(text) as { ok?: boolean; data?: { suites?: Array<{ id?: string }> } }
  if (!payload.ok) throw new Error(`list_test_suites returned ok=false: ${text.slice(0, 300)}`)
  const suiteIds = (payload.data?.suites ?? []).map((suite) => suite.id)
  console.log(`suites: ${suiteIds.join(', ')}`)
  if (!suiteIds.includes('full')) throw new Error('full suite missing from list_test_suites')

  const envResult = await client.callTool({ name: 'get_environment', arguments: {} })
  const envText = Array.isArray(envResult.content)
    ? envResult.content.map((part) => ('text' in part ? part.text : '')).join('')
    : ''
  const envPayload = JSON.parse(envText) as { ok?: boolean }
  if (!envPayload.ok) throw new Error('get_environment failed')

  await client.close()
  console.log('MCP stdio smoke: PASS')
}

main().catch((error) => {
  console.error('MCP stdio smoke: FAIL', error)
  process.exitCode = 1
})
