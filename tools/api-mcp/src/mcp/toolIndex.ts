/**
 * Programmatic index of every registered MCP tool. The runner and scenarios
 * invoke tools through this index so a scenario exercises exactly the same code
 * path an AI agent would call over MCP — no duplicated implementations.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { registerTool, type ToolDefinition, type ToolHandler, type ToolRegister } from './registry.js'
import { newOperationId, ToolFailure, type ToolResponse } from '../types.js'
import { registerDiscoveryTools } from '../tools/discovery.js'
import { registerAuthTools } from '../tools/auth.js'
import { registerOrganizationTools } from '../tools/organizations.js'
import { registerAccountingSetupTools } from '../tools/accountingSetup.js'
import { registerTransactionTools } from '../tools/transactions.js'
import { registerReportTools } from '../tools/reports.js'
import { registerBillingSettingsTools } from '../tools/billingSettings.js'
import { registerValidationTools } from '../tools/validation.js'
import { registerDatabaseTools } from '../tools/database.js'
import { registerCleanupTools } from '../tools/cleanup.js'
import { registerTestingTools } from '../tools/testing.js'
import { registerDonationMembershipTools } from '../tools/donationsMembership.js'

interface IndexedTool {
  definition: ToolDefinition
  handler: ToolHandler
}

const registry = new Map<string, IndexedTool>()

/**
 * Every tool must resolve to a structured ToolResponse instead of throwing:
 * MCP clients and the scenario runner both rely on `{ ok: false, errors }`.
 */
function safeHandler(definition: ToolDefinition, handler: ToolHandler): ToolHandler {
  return async (args) => {
    try {
      return (await handler(args)) as ToolResponse<unknown>
    } catch (error) {
      const err =
        error instanceof ToolFailure
          ? error.toError()
          : {
              code: 'UNEXPECTED_ERROR',
              message: error instanceof Error ? error.message : String(error),
            }
      return { ok: false, operation: definition.name, operationId: newOperationId(definition.name), errors: [err] } as ToolResponse<unknown>
    }
  }
}

function collect(register: (server: ToolRegister) => void): void {
  const capture: ToolRegister = (definition, handler) => {
    if (registry.has(definition.name)) {
      throw new Error(`Duplicate MCP tool name: ${definition.name}`)
    }
    registry.set(definition.name, { definition, handler: safeHandler(definition, handler) })
  }
  register(capture)
}

let built = false

/** Build the tool index once (idempotent). */
export function buildToolIndex(): Map<string, IndexedTool> {
  if (!built) {
    collect(registerDiscoveryTools)
    collect(registerAuthTools)
    collect(registerOrganizationTools)
    collect(registerAccountingSetupTools)
    collect(registerTransactionTools)
    collect(registerReportTools)
    collect(registerBillingSettingsTools)
    collect(registerValidationTools)
    collect(registerDatabaseTools)
    collect(registerCleanupTools)
    collect(registerTestingTools)
    collect(registerDonationMembershipTools)
    built = true
  }
  return registry
}

export function indexedTools(): IndexedTool[] {
  return [...buildToolIndex().values()]
}

export function toolDefinition(name: string): ToolDefinition {
  const tool = buildToolIndex().get(name)
  if (!tool) throw new Error(`Unknown MCP tool: ${name}`)
  return tool.definition
}

export function toolHandler(name: string): ToolHandler {
  const tool = buildToolIndex().get(name)
  if (!tool) throw new Error(`Unknown MCP tool: ${name}`)
  return tool.handler
}

/** Register every indexed tool onto a real MCP server. */
export function registerAllToolsOnServer(server: McpServer): void {
  for (const { definition, handler } of indexedTools()) {
    registerTool(server, definition, handler)
  }
}
