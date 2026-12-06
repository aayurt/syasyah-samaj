/** MCP tool registration helpers: one consistent envelope for every tool. */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ZodRawShape } from 'zod'
import { logger } from '../logger.js'
import { redact } from '../config.js'
import type { ToolResponse } from '../types.js'

export interface ToolDefinition {
  name: string
  title: string
  description: string
  inputSchema?: ZodRawShape
  readOnly?: boolean
  destructive?: boolean
  idempotent?: boolean
}

export function toCallResult(response: ToolResponse): CallToolResult {
  const text = redact(JSON.stringify(response, null, 2))
  return {
    content: [{ type: 'text', text }],
    isError: response.ok === false,
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  }
}

export function registerTool(
  server: McpServer,
  definition: ToolDefinition,
  handler: (args: Record<string, unknown>) => Promise<ToolResponse>,
): void {
  server.registerTool(
    definition.name,
    {
      title: definition.title,
      description: definition.description,
      inputSchema: definition.inputSchema,
      annotations: {
        readOnlyHint: definition.readOnly ?? false,
        destructiveHint: definition.destructive ?? false,
        idempotentHint: definition.idempotent ?? definition.readOnly,
        openWorldHint: false,
      },
    },
    async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const started = Date.now()
      try {
        const response = await handler(args || {})
        logger.info('tool.call', {
          tool: definition.name,
          ok: response.ok,
          ms: Date.now() - started,
          operationId: response.operationId,
        })
        return toCallResult(response)
      } catch (error) {
        logger.error('tool.crash', {
          tool: definition.name,
          error: error instanceof Error ? error.message : String(error),
        })
        return toCallResult({
          ok: false,
          operation: definition.name,
          operationId: `crash_${Date.now().toString(36)}`,
          errors: [
            {
              code: 'TOOL_CRASH',
              message: error instanceof Error ? error.message : String(error),
              hint: 'This is an MCP-layer failure, not necessarily an application defect. Check server logs (stderr).',
            },
          ],
        })
      }
    },
  )
}

/** Handler signature: tool-specific args in, structured response out. */
export type ToolHandler = (args: Record<string, any>) => Promise<ToolResponse<any>>

/** Registers one tool on the given server (definition + handler). */
export type ToolRegister = (definition: ToolDefinition, handler: ToolHandler) => void

/** Binds the registration helper to a concrete MCP server instance. */
export function toolRegisterFor(server: McpServer): ToolRegister {
  return (definition, handler) => registerTool(server, definition, handler)
}
