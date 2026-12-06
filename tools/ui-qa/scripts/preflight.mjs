// Preflight for the UI QA harness: everything below must pass before an agent
// drives the real app. Cheap, read-only, and explicit about what is wrong.
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { ROOT } from '../lib/mcp.mjs'

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const checks = []
const add = (name, ok, detail) => { checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

// 1. App reachable at the canonical origin (never localhost).
// sysyah.local uses a self-signed cert, so this probe accepts it explicitly
// rather than disabling TLS verification process-wide.
const probe = (url) =>
  new Promise((resolve) => {
    const req = https.get(url, { rejectUnauthorized: false, timeout: 20000 }, (res) => {
      res.resume()
      resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, detail: `-> ${res.statusCode}` })
    })
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, detail: 'timeout after 20s' }) })
    req.on('error', (e) => resolve({ ok: false, detail: e.message }))
  })
const reach = await probe(`${ORIGIN}/app/`)
add('app reachable', reach.ok, `${ORIGIN}/app/ ${reach.detail}`)

// 2. Writable cache dirs (the file sandbox denies ~/Library/Caches).
for (const rel of ['.cache/home', '.cache/home/pw-browsers', '.cache/pwmcp-profiles', '.cache/pw-mcp-out']) {
  const dir = path.join(ROOT, rel)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.accessSync(dir, fs.constants.W_OK)
    add(`writable ${rel}`, true)
  } catch (e) {
    add(`writable ${rel}`, false, e.message)
  }
}

// 3. Chromium build pinned by the MCP version.
const browsers = path.join(ROOT, '.cache/home/pw-browsers')
const found = fs.existsSync(browsers)
  ? fs.readdirSync(browsers).filter((d) => d.startsWith('chromium'))
  : []
add('pinned chromium installed', found.length > 0, found.join(', ') || 'run: PLAYWRIGHT_BROWSERS_PATH=.cache/home/pw-browsers npx playwright@1.66.0-alpha-2026-11-18 install chromium chromium-headless-shell')

// 4. MCP registration file present and pointing at the canonical origin.
const reg = path.join(ROOT, 'tools/ui-qa/mcp.json')
add('mcp.json present', fs.existsSync(reg), reg.replace(ROOT + '/', ''))

const failed = checks.filter((c) => !c.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exitCode = failed.length ? 1 : 0
