#!/usr/bin/env node
/**
 * MCP stdio entry point for the Syasyah Samaj API testing server.
 *
 * stdout is the MCP protocol channel; all logging goes to stderr.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { config } from './config.js'
import { environmentInfo } from './discovery/environment.js'
import { logger } from './logger.js'
import { indexedTools, registerAllToolsOnServer } from './mcp/toolIndex.js'

async function main(): Promise<void> {
  const server = new McpServer(
    { name: 'syasyah-api-mcp', version: '1.0.0' },
    {
      instructions: [
        'API testing and backend validation server for the Syasyah Samaj accounting application.',
        'Start with list_test_suites and get_business_rules, then create isolated test data (create_test_organization or create_test_baseline).',
        'Never trust an API report on its own: call validate_accounting to recompute statements independently and compare.',
        'Use inspect_database_integrity for read-only persistence checks and preview_cleanup before deleting anything.',
        'All test records must carry the configured test prefix; production data must never be modified.',
      ].join(' '),
    },
  )

  registerAllToolsOnServer(server)
  const tools = indexedTools().length
  const transport = new StdioServerTransport()
  await server.connect(transport)

  const env = environmentInfo(true)
  logger.info('api-mcp.server.started', {
    appUrl: config.appUrl,
    environment: config.safety.environment,
    tools,
    gitCommit: env.gitCommit,
    readOnly: config.safety.readOnly,
    destructive: config.safety.allowDestructive,
  })
}

main().catch((error) => {
  logger.error('api-mcp.server.fatal', { error: error instanceof Error ? error.message : String(error) })
  process.exitCode = 1
})
