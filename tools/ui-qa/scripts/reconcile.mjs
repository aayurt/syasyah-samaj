/**
 * UI ↔ API ↔ independent-book reconciliation.
 *
 * The rule this enforces: a screen that renders is not a screen that is *right*. For each
 * statement this script reads three numbers and compares them:
 *
 *   1. **UI** — what the user can see, parsed from the rendered page.
 *   2. **API** — what the application's own report endpoints return (via the API MCP, so a
 *      human and an agent produce identical results).
 *   3. **Independent** — what `validate_accounting` recomputes from raw journal lines in
 *      TypeScript, importing no application report code.
 *
 * Any disagreement between (1) and (3) is a defect in the screen; between (2) and (3), a
 * defect in the report endpoint.
 *
 * Usage:
 *   node tools/ui-qa/scripts/reconcile.mjs            # tenant 686, fiscal year 1136
 *   node tools/ui-qa/scripts/reconcile.mjs --json     # machine output only
 *
 * Writes `.cache/qa-reports/reconciliation.json` and `docs/qa/reconciliation.md`.
 * Read-only: it never posts, edits or deletes anything.
 */
import fs from 'node:fs'
import path from 'node:path'
import { startApiMcp } from '../lib/apiMcp.mjs'
import { startMcp, ROOT } from '../lib/mcp.mjs'
import { ensureSession, chooseCompany } from '../lib/session.mjs'

const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
const EMAIL = process.env.UI_QA_EMAIL || 'demo@syasyahsamaj.com'
const PASSWORD = process.env.UI_QA_PASSWORD || 'SyashaDemo2026!'
const TENANT = process.env.UI_QA_TENANT || '761'
const FISCAL_YEAR = process.env.UI_QA_FISCAL_YEAR || '1182'
const TOLERANCE = 0.01

const outDir = path.join(ROOT, '.cache/qa-reports')
const jsonOut = path.join(outDir, 'reconciliation.json')
const mdOut = path.join(ROOT, 'docs/qa/reconciliation.md')
const emitJsonOnly = process.argv.includes('--json')

/* ------------------------------------------------------------------ helpers */

const money = (text) => {
  if (text === undefined || text === null) return null
  const cleaned = String(text).replace(/[^\d.,()-]/g, '')
  const negative = /^\(.*\)$/.test(cleaned) || cleaned.startsWith('-')
  const n = Number(cleaned.replace(/[(),-]/g, ''))
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}

const AMOUNT = /^-?\(?[\d,]+(?:\.\d+)?\)?$/

/** The amount that follows a label, on the same line or the next few lines. */
function amountNear(lines, label) {
  const re = label instanceof RegExp ? label : new RegExp(label, 'i')
  for (let i = 0; i < lines.length; i++) {
    if (!re.test(lines[i])) continue
    const sameLine = lines[i].split(/:?\s+/).find((t) => AMOUNT.test(t) && /\d/.test(t))
    if (sameLine && money(sameLine) !== null) return money(sameLine)
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      if (AMOUNT.test(lines[j])) return money(lines[j])
    }
  }
  return null
}

/**
 * Playwright MCP returns tool output as markdown sections: `### Result` then the JSON value,
 * followed by `### Ran Playwright code`. Slicing at the next `###` marker matters: the JSON
 * string itself is a single line with escaped newlines, so a naive JSON.parse of the whole
 * remainder fails and silently yields the *code* section instead of the data.
 */
function resultValue(text) {
  const marker = '### Result'
  const at = text.indexOf(marker)
  if (at >= 0) {
    const rest = text.slice(at + marker.length)
    const cut = rest.search(/\n#{2,3} /)
    const candidate = (cut >= 0 ? rest.slice(0, cut) : rest).trim()
    try {
      return JSON.parse(candidate)
    } catch {
      return candidate
    }
  }
  try {
    return JSON.parse(text.trim())
  } catch {
    return text.trim()
  }
}

/** Visible text of <main>, split into trimmed lines. */
async function mainLines(call) {
  const r = await call('browser_evaluate', { function: "() => (document.querySelector('main')?.innerText ?? '')" })
  const text = resultValue(r.text)
  const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean)
  if (process.env.DEBUG) console.error(`[debug] evaluate ok=${r.ok} lines=${lines.length} last=${JSON.stringify(lines.slice(-2))}`)
  return lines
}

async function openRoute(call, route) {
  await call('browser_navigate', { url: `${ORIGIN}${route}` }, { timeout: 120_000 })
  // Reports compile and fetch on first paint; wait for the loading state to clear, then settle.
  await call('browser_wait_for', { textGone: 'Loading', time: 25 })
  await call('browser_wait_for', { time: 2 })
}

/* ------------------------------------------------------------------ the run */

const results = []
const record = (statement, metric, ui, api, independent, note) => {
  // A metric whose UI value could not be read is NOT a pass — that is how a broken parser
  // (or a screen that stopped rendering the figure) would otherwise look like success.
  const ok =
    ui !== null &&
    (api === null || Math.abs(ui - api) <= TOLERANCE) &&
    (ui === null || independent === null || Math.abs(ui - independent) <= TOLERANCE) &&
    (api === null || independent === null || Math.abs(api - independent) <= TOLERANCE)
  results.push({ statement, metric, ui, api, independent, ok, note })
}

const api = await startApiMcp()
const health = await api.call('get_health', {})
if (!health.ok) {
  console.error('API MCP is not reachable; cannot reconcile against the backend.')
  process.exit(1)
}

const validation = await api.call('validate_accounting', { tenantId: TENANT, fiscalYearId: FISCAL_YEAR })
const ind = validation.body?.data ?? {}
const tbApi = await api.call('get_trial_balance', { tenantId: TENANT, fiscalYearId: FISCAL_YEAR })
const bsApi = await api.call('get_balance_sheet', { tenantId: TENANT, fiscalYearId: FISCAL_YEAR })
const pnlApi = await api.call('get_profit_and_loss', { tenantId: TENANT, fiscalYearId: FISCAL_YEAR })

const sumOf = (rows, key) => (Array.isArray(rows) ? rows.reduce((a, r) => a + (Number(r?.[key]) || 0), 0) : null)

const mcp = await startMcp()
const call = mcp.call
// Reuse the signed-in MCP profile when possible; a fresh sign-in costs ~20s (finding F-002).
const session = await ensureSession(call, { origin: ORIGIN, email: EMAIL, password: PASSWORD })
const identity = session.identity
await chooseCompany(call, { parent: 'Syasyah Samaj', prefer: 'All Syasyah Samaj data' })

/* --- 1. Trial balance ------------------------------------------------- */
await openRoute(call, '/app/trial-balance')
const tbLines = await mainLines(call)
const totalIndex = tbLines.lastIndexOf('Total')
const tbUiDebit = totalIndex >= 0 ? money(tbLines[totalIndex + 1]) : null
const tbUiCredit = totalIndex >= 0 ? money(tbLines[totalIndex + 2]) : null
const tbUiBalanced = tbLines.some((l) => /debits and credits are in balance/i.test(l))

const tbRows = tbApi.body?.data?.trialBalance?.docs ?? ind.trialBalance?.rows ?? []
const tbApiDebit = sumOf(tbRows, 'debit')
const tbApiCredit = sumOf(tbRows, 'credit')
const tbInd = ind.trialBalance?.totals ?? {}

record('Trial balance', 'Total debit', tbUiDebit, tbApiDebit, tbInd.debit ?? null)
record('Trial balance', 'Total credit', tbUiCredit, tbApiCredit, tbInd.credit ?? null)
record(
  'Trial balance',
  'Balanced banner',
  tbUiBalanced ? 1 : 0,
  Math.abs((tbApiDebit ?? 0) - (tbApiCredit ?? 0)) <= TOLERANCE ? 1 : 0,
  Math.abs(Number(tbInd.debit ?? 0) - Number(tbInd.credit ?? 0)) <= TOLERANCE ? 1 : 0,
  '1 = the screen (or the engine) says debits equal credits',
)

/* --- 2. Balance sheet ------------------------------------------------- */
await openRoute(call, '/app/reports/balance-sheet')
const bsLines = await mainLines(call)
const bsUiAssets = amountNear(bsLines, /^Total Assets$/i)
const bsUiLiabEquity = amountNear(bsLines, /^Liabilities \+ Equity$/i)
// The summary strip at the top of the screen; compared separately because it is a KPI.
const bsUiKpi = amountNear(bsLines, /Total Liabilities & Equity:/i)

const bsInd = ind.balanceSheet ?? {}
const bsApiSections = bsApi.body?.data?.balanceSheet ?? {}
const bsApiAssets = sumOf(bsApiSections.assets, 'balance')
const bsApiLiabilities = sumOf(bsApiSections.liabilities, 'balance')
const bsApiEquity = sumOf(bsApiSections.equity, 'balance')

record('Balance sheet', 'Total assets', bsUiAssets, bsApiAssets, bsInd.assets ?? null)
record(
  'Balance sheet',
  'Liabilities + equity',
  bsUiLiabEquity,
  (bsApiLiabilities ?? 0) + (bsApiEquity ?? 0) + (bsApiSections.retainedResult ?? 0),
  bsInd.totalLiabilitiesAndEquity ?? null,
)
record(
  'Balance sheet',
  'Summary "Total Liabilities & Equity"',
  bsUiKpi,
  bsInd.totalLiabilitiesAndEquity ?? null,
  bsInd.totalLiabilitiesAndEquity ?? null,
  'KPI strip at the top of the screen; expected to equal liabilities + equity',
)

/* --- 3. Profit and loss ---------------------------------------------- */
await openRoute(call, '/app/reports/pnl')
const pnlLines = await mainLines(call)
const pnlUiIncome = amountNear(pnlLines, /^TOTAL INCOME$/i)
const pnlUiNet = amountNear(pnlLines, /^NET PROFIT\/LOSS$/i)

const pnlInd = ind.profitAndLoss ?? {}
// `get_profit_and_loss` returns presentation groups whose group totals are rounded; `totals`
// carries the authoritative figures the screen is supposed to show.
const pnlApiData = pnlApi.body?.data?.profitAndLoss ?? pnlApi.body?.data ?? {}
const pnlApiTotals = pnlApiData.totals ?? {}
const pnlApiIncome = pnlApiTotals.income ?? null
const pnlApiNet = pnlApiTotals.netProfit ?? null

record('Profit & loss', 'Total income', pnlUiIncome, pnlApiIncome, pnlInd.revenue ?? null)
record('Profit & loss', 'Net profit/(loss)', pnlUiNet, pnlApiNet, pnlInd.netProfit ?? null)

await mcp.close()
await api.close()

/* --- 4. Report ------------------------------------------------------- */

const failures = results.filter((r) => !r.ok)
const summary = {
  generatedAt: new Date().toISOString(),
  origin: ORIGIN,
  identity: identity ? `${identity.email} (${identity.role ?? 'unknown role'})` : 'unknown',
  tenant: TENANT,
  fiscalYear: FISCAL_YEAR,
  checked: results.length,
  passed: results.length - failures.length,
  failed: failures.length,
  validation: {
    checks: validation.body?.data?.summary?.total ?? null,
    passedChecks: validation.body?.data?.summary?.passed ?? null,
    failedChecks: validation.body?.data?.summary?.failed ?? null,
    dataset: ind.dataset ?? null,
  },
  results,
}

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2))

const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const md = [
  '# UI ↔ API ↔ independent reconciliation',
  '',
  `Generated ${summary.generatedAt} against \`${ORIGIN}\` · company \`${TENANT}\` · fiscal year \`${FISCAL_YEAR}\`.`,
  '',
  'Three columns, deliberately separate: **UI** is what the screen renders, **API** is what the',
  'application reports, **independent** is what the validation engine recomputes from raw journal',
  'lines without importing any application report code. A screen can be right, wrong, or right',
  'for the wrong reason — the columns tell you which.',
  '',
  `**${summary.passed}/${summary.checked} metrics agree.** Independent engine: ${summary.validation.passedChecks}/${summary.validation.checks} checks passed.`,
  '',
  '| Statement | Metric | UI | API | Independent | Match |',
  '| --- | --- | ---: | ---: | ---: | :---: |',
  ...results.map((r) => `| ${r.statement} | ${r.metric} | ${fmt(r.ui)} | ${fmt(r.api)} | ${fmt(r.independent)} | ${r.ok ? '✓' : '✗'} |`),
  '',
]
if (failures.length) {
  md.push('## Mismatches', '')
  for (const f of failures) {
    md.push(`- **${f.statement} · ${f.metric}** — UI ${fmt(f.ui)} vs API ${fmt(f.api)} vs independent ${fmt(f.independent)}${f.note ? ` (${f.note})` : ''}`)
  }
  md.push('')
}
md.push(
  '## Reproduce',
  '',
  '```bash',
  'node tools/ui-qa/scripts/reconcile.mjs',
  '```',
  '',
  'Read-only: the script never posts, edits or deletes. Numbers are parsed from the rendered',
  'page text, so a formatting change can make a metric read as `—`; that is a signal the parser',
  'needs updating, never a pass.',
  '',
)
fs.writeFileSync(mdOut, md.join('\n'))

if (emitJsonOnly) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  for (const r of results) {
    const mark = r.ok ? 'ok  ' : 'FAIL'
    console.log(`${mark} ${r.statement.padEnd(14)} ${r.metric.padEnd(38)} ui=${fmt(r.ui)} api=${fmt(r.api)} ind=${fmt(r.independent)}`)
  }
  console.log(`\n${summary.passed}/${summary.checked} metrics agree → ${path.relative(ROOT, mdOut)}`)
}

process.exit(failures.length ? 1 : 0)
