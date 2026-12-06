import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
const ROOT = '/Users/aayurtshrestha/Projects/supreme/syasyah-samaj'
const transport = new StdioClientTransport({
  command: 'npx',
  args: ['-y', '@playwright/mcp@latest', '--browser', 'chrome', '--headless', '--ignore-https-errors',
    '--ignore-roots', '--viewport-size', '1440x900', '--output-dir', ROOT + '/.cache/pw-mcp-out'],
  env: { ...process.env, npm_config_cache: '/tmp/npmcache',
    PLAYWRIGHT_BROWSERS_PATH: ROOT + '/.cache/pw-browsers',
    PWMCP_PROFILES_DIR_FOR_TEST: ROOT + '/.cache/pwmcp-profiles' },
  stderr: 'pipe',
})
transport.stderr?.on('data', (b) => process.stderr.write('[stderr] ' + b.toString().slice(0, 400)))
const client = new Client({ name: 'probe6', version: '1.0.0' }, { capabilities: {} })
await client.connect(transport)
const call = async (name: string, args: any = {}) => {
  const t0 = Date.now()
  try {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 })
    const text = ((r.content ?? []) as any[]).filter((p) => p.type === 'text').map((p) => p.text).join('\n')
    return { ok: !r.isError, text, ms: Date.now() - t0 }
  } catch (e: any) { return { ok: false, text: 'ERROR ' + e.message, ms: Date.now() - t0 } }
}
const nav = await call('browser_navigate', { url: 'https://sysyah.local/app/' })
console.log('NAV', nav.ok, nav.ms + 'ms', '|', nav.text.slice(0, 400).replace(/\n/g, ' '))
const snap = await call('browser_snapshot', {})
console.log('SNAP', snap.ok, snap.ms + 'ms len=' + snap.text.length)
console.log(snap.text.slice(0, 1000))
const shot = await call('browser_take_screenshot', { filename: 'login.png' })
console.log('SHOT', shot.ok, shot.text.slice(0, 200).replace(/\n/g, ' '))
await client.close()
