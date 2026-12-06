// Spawns the official Playwright MCP server with this environment's required
// flags and exposes a tiny `call(tool, args)` helper. Shared by the QA scripts.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(here, '../../..')
export const MCP_VERSION = '0.0.86'
const OUT = path.join(ROOT, '.cache/pw-mcp-out')

export async function startMcp({ extraArgs = [] } = {}) {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: [
      '-y', `@playwright/mcp@${MCP_VERSION}`,
      '--headless', '--no-sandbox', '--ignore-roots', '--ignore-https-errors',
      // macOS resolves `.local` through mDNS first (5s timeout) before /etc/hosts,
      // which added ~5s to *every* request and made sign-in look like a server bug.
      '--config', path.join(ROOT, 'tools/ui-qa/mcp.config.json'),
      '--viewport-size', '1440x900',
      '--output-dir', OUT,
      '--user-data-dir', path.join(ROOT, '.cache/pwmcp-profiles'),
      ...extraArgs,
    ],
    env: {
      ...process.env,
      HOME: path.join(ROOT, '.cache/home'),
      PLAYWRIGHT_BROWSERS_PATH: path.join(ROOT, '.cache/home/pw-browsers'),
      PWMCP_PROFILES_DIR_FOR_TEST: path.join(ROOT, '.cache/pwmcp-profiles'),
    },
    stderr: 'pipe',
  })
  const stderr = []
  transport.stderr?.on('data', (b) => stderr.push(b.toString()))

  const client = new Client({ name: 'syasyah-qa', version: '1.0.0' }, { capabilities: {} })
  await client.connect(transport)

  const call = async (name, args = {}, { timeout = 90000 } = {}) => {
    const t0 = Date.now()
    try {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout })
      const text = ((r.content ?? []).filter((p) => p.type === 'text').map((p) => p.text) || []).join('\n')
      const images = (r.content ?? []).filter((p) => p.type === 'image').length
      return { ok: !r.isError, text, images, ms: Date.now() - t0 }
    } catch (e) {
      return { ok: false, text: `ERROR ${e.message}`, images: 0, ms: Date.now() - t0 }
    }
  }

  const close = async () => { try { await client.close() } catch {} }
  return { call, close, stderr }
}

/** Extract `ref=eN` values for snapshot lines matching a regex. */
export function refsFor(snapshotYaml, pattern) {
  const out = []
  for (const line of snapshotYaml.split('\n')) {
    if (!pattern.test(line)) continue
    // Refs are `e12` in a plain page snapshot and `f1e12` when the snapshot is
    // taken inside a frame; both are valid targets for browser_click/type.
    const m = line.match(/ref=((?:f\d+)?e\d+)/)
    if (m) out.push({ ref: m[1], line: line.trim() })
  }
  return out
}
