/**
 * Client for the Syasyah **API MCP** server (`tools/api-mcp`).
 *
 * The QA harness drives two MCP servers: the official Playwright MCP for the browser and
 * this one for backend truth. They share the same transport (stdio JSON-RPC), so the same
 * SDK client works for both — this module is the API side's thin wrapper.
 *
 * Why call the API through MCP instead of plain fetch: `validate_accounting` recomputes the
 * statements from raw journal lines in TypeScript and *then* compares them with the
 * application's own report endpoints. A 200 from `/api/reports/...` is never proof of
 * correctness; a check list from the independent engine is.
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export const API_MCP_DIR = path.resolve(import.meta.dirname, '../../api-mcp')
const ENTRY = path.join(API_MCP_DIR, 'dist/index.js')

/**
 * @param {{ env?: Record<string,string> }} [options]
 * @returns {Promise<{ call: Function, listTools: Function, close: Function, stderr: () => string }>}
 */
export async function startApiMcp({ env = {} } = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY],
    cwd: API_MCP_DIR,
    // The server reads its own .env; these override for a single run.
    env: { ...process.env, ...env },
    stderr: 'pipe',
  })

  let stderrText = ''
  const client = new Client({ name: 'syasyah-ui-qa', version: '0.1.0' }, { capabilities: {} })
  // `connect()` starts the transport itself; calling `start()` first throws
  // "StdioClientTransport already started!".
  transport.onerror = (e) => {
    stderrText += `${e?.message ?? e}\n`
  }
  await client.connect(transport)
  transport.stderr?.on('data', (chunk) => {
    stderrText += String(chunk)
  })

  const call = async (name, args = {}, { timeout = 180_000 } = {}) => {
    const t0 = Date.now()
    try {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout })
      const text = ((r.content ?? []).filter((p) => p.type === 'text').map((p) => p.text) || []).join('\n')
      let body = null
      try {
        body = JSON.parse(text)
      } catch {
        body = null
      }
      return { ok: !r.isError && (body?.ok ?? true), body, text, ms: Date.now() - t0 }
    } catch (e) {
      return { ok: false, body: null, text: `ERROR ${e.message}`, ms: Date.now() - t0 }
    }
  }

  const listTools = async () => {
    const r = await client.listTools()
    return r.tools
  }

  return {
    call,
    listTools,
    close: async () => {
      try {
        await client.close()
      } catch {}
    },
    stderr: () => stderrText,
  }
}

/** Spawn helper kept for parity with lib/mcp.mjs when a caller needs the raw child. */
export function spawnApiMcpRaw(args = []) {
  return spawn(process.execPath, [ENTRY, ...args], { cwd: API_MCP_DIR, stdio: ['ignore', 'pipe', 'pipe'] })
}
