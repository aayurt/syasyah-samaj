#!/usr/bin/env node
/**
 * Permission matrix through the API MCP.
 *
 * Personas are created with the API MCP (a non-destructive Write: it registers a better-auth
 * login and assigns a global role plus a company membership), then each one is asked the same
 * questions the browser would ask. Nothing here writes accounting data.
 *
 * The probe that matters most is the cross-tenant one: an illaka user carrying a *different*
 * company id in `x-active-company-id` must not receive that company's ledger. Tenant isolation
 * is asserted by the server, so this is a live test of the enforcement point, not of a UI that
 * might hide a link.
 *
 * Usage: node tools/ui-qa/scripts/persona-matrix.mjs [--json]
 * Output: docs/qa/permission-matrix.md + .cache/qa-reports/permission-matrix.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { startApiMcp } from '../lib/apiMcp.mjs'
import { ROOT } from '../lib/mcp.mjs'

// `create_test_user` is idempotent on email but does NOT reset an existing login's password,
// so each persona carries its own credential (a reused email with a new password gets HTTP 401
// from better-auth, which looks exactly like a broken permission model).
const PARENT = 761 // SYASYAJ, central (Syasya Samaj docs seed)
const CHILD_A = 769 // SYAS-08, illaka
const CHILD_B = 770 // SYAS-09, illaka
const CHILD_C = 771 // SYAS-10 — spare illaka for the roles that only need a company to read

const PERSONAS = [
  { key: 'illaka-accountant', email: 'qa.illaka08@syasyah-qa.test', password: 'QaIllaka2026!', name: 'QA Illaka 08', role: 'illaka-accountant', tenantId: CHILD_A, tenantRoles: ['accountant'], own: CHILD_A, foreign: CHILD_B },
  { key: 'illaka-chair', email: 'qa.illachair09@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Illaka 09 Chair', role: 'illaka-chair', tenantId: CHILD_B, tenantRoles: ['company-admin'], own: CHILD_B, foreign: CHILD_A },
  { key: 'central-treasurer', email: 'qa.treasurer@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Central Treasurer', role: 'central-treasurer', tenantId: PARENT, tenantRoles: ['tenant-viewer'], own: PARENT, foreign: CHILD_A },
  // The three remaining illaka presets: each needs its own login, because a router-level role is
  // what the gate reads. Same company for all three so the difference between them is the role and
  // nothing else.
  { key: 'illaka-treasurer', email: 'qa.illakatreas@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Illaka Treasurer', role: 'illaka-treasurer', tenantId: CHILD_C, tenantRoles: ['accountant'], own: CHILD_C, foreign: CHILD_B },
  { key: 'illaka-secretary', email: 'qa.illakasec@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Illaka Secretary', role: 'illaka-secretary', tenantId: CHILD_C, tenantRoles: ['data-entry'], own: CHILD_C, foreign: CHILD_B },
  { key: 'illaka-member-officer', email: 'qa.illakamem@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Illaka Member Officer', role: 'illaka-member-officer', tenantId: CHILD_C, tenantRoles: ['tenant-viewer'], own: CHILD_C, foreign: CHILD_B },
  { key: 'viewer', email: 'qa.viewer@syasyah-qa.test', password: 'QaPersona2026!', name: 'QA Viewer', role: 'viewer', tenantId: PARENT, tenantRoles: ['tenant-viewer'], own: PARENT, foreign: CHILD_A },
]

/**
 * Only the tools that accept `sessionLabel` can be asked *as a persona*; the rest run on the
 * service session and would prove nothing about permissions. Each entry states how to read the
 * answer: a report that returns figures and one that returns an error envelope are different
 * facts, and the matrix records which happened.
 */
const PROBES = [
  { tool: 'get_trial_balance', args: {}, label: 'trial balance' },
  { tool: 'get_daybook', args: {}, label: 'daybook' },
  { tool: 'list_journal_entries', args: { limit: 1 }, label: 'journal entries' },
  { tool: 'list_documents', args: { limit: 1 }, label: 'documents' },
  { tool: 'get_consolidated_report', args: { report: 'trial-balance' }, label: 'consolidated report' },
]

/**
 * "Denied" and "this company has nothing set up" are different facts, and conflating them is how
 * a missing fiscal year gets misfiled as an authorization defect (or the reverse). Only an
 * upstream auth status or an authorization message counts as a refusal.
 */
const classify = ({ ok, status, error }) => {
  if (ok) return 'allowed'
  if ([401, 403].includes(status ?? 0)) return 'refused'
  if (/forbidden|not allowed|unauthori[sz]ed|permission|insufficient/i.test(error ?? '')) return 'refused'
  if (/no fiscal year|not configured|no opening|not found|missing/i.test(error ?? '')) return 'unconfigured'
  return 'error'
}

const mcp = await startApiMcp()
const results = []

try {
  for (const persona of PERSONAS) {
    process.stderr.write(`\n▶ ${persona.key}\n`)

    const created = await mcp.call('create_test_user', {
      email: persona.email,
      password: persona.password,
      name: persona.name,
      role: persona.role,
      tenantId: persona.tenantId,
      tenantRoles: persona.tenantRoles,
      runId: 'ui-qa-personas',
    })
    if (!created.ok) {
      results.push({ ...persona, error: `create_test_user failed: ${created.text.slice(0, 300)}` })
      continue
    }

    const label = `actor:${persona.email}`
    const auth = await mcp.call('authenticate_test_user', {
      email: persona.email,
      password: persona.password,
      sessionLabel: label,
      tenantId: persona.own,
    })
    if (!auth.ok) {
      results.push({ ...persona, error: `authenticate failed: ${auth.text.slice(0, 300)}` })
      continue
    }

    const ask = async (tool, extra) => {
      const res = await mcp.call(tool, { sessionLabel: label, tenantId: persona.own, ...extra })
      const data = res.body?.data ?? {}
      const numberish = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
      return {
        ok: res.ok,
        status: res.body?.status ?? null,
        verdict: null,
        // A zero figure is data; an empty envelope is a refusal. Both can come back `ok: true`.
        figure:
          numberish(data.totalDebit) ??
          numberish(data.totals?.totalDebit) ??
          numberish(data.incomeTotal) ??
          numberish(data.totalDocs) ??
          numberish(data.docs?.length) ??
          numberish(data.rows?.length) ??
          null,
        error: res.ok ? null : (res.body?.errors?.[0]?.message ?? res.text?.slice(0, 120) ?? 'error'),
      }
    }

    const probes = {}
    for (const probe of PROBES) {
      const result = await ask(probe.tool, probe.args)
      result.verdict = classify(result)
      probes[probe.label] = result
    }

    // Cross-tenant: the same session, pointed at a company it does not belong to. Journal-entry
    // counts are the probe because they need no fiscal year, so a refusal here can only be an
    // authorization decision — the trial balance refuses both foreign *and* unrecognised tenants
    // with the same "no fiscal year" message, which proves nothing about isolation.
    const foreignRes = await mcp.call('list_journal_entries', { sessionLabel: label, tenantId: persona.foreign, limit: 500 })
    const ownRes = await mcp.call('list_journal_entries', { sessionLabel: label, tenantId: persona.own, limit: 500 })
    const countOf = (res) => (Array.isArray(res.body?.data?.journalEntries) ? res.body.data.journalEntries.length : null)
    const foreignDebit = null
    const foreignError = foreignRes.ok ? null : (foreignRes.body?.errors?.[0]?.message ?? foreignRes.text?.slice(0, 120) ?? 'error')
    const foreignVerdict = classify({ ok: foreignRes.ok, status: foreignRes.body?.status ?? null, error: foreignError })
    // Central roles are *defined* as seeing every company (CENTRAL_ROLES), so a central persona
    // reading a child's entries is the intended behaviour and is labelled as such. Only a
    // non-central persona receiving another company's entries is an isolation defect.
    const isCentral = ['super-admin', 'admin', 'central-treasurer', 'central-auditor', 'central-exec'].includes(persona.role)
    const foreignCount = countOf(foreignRes)
    const foreignLeak = !isCentral && foreignCount !== null && foreignCount > 0
    const foreignByDesign = isCentral && foreignCount !== null && foreignCount > 0

    const perms = await mcp.call('get_effective_permissions', { sessionLabel: label, tenantId: persona.own })

    results.push({
      key: persona.key,
      email: persona.email,
      globalRole: persona.role,
      tenantId: persona.own,
      tenantRoles: persona.tenantRoles,
      probes,
      crossTenant: {
        foreignTenant: persona.foreign,
        ok: foreignRes.ok,
        status: foreignRes.body?.status ?? null,
        ownEntries: countOf(ownRes),
        foreignEntries: countOf(foreignRes),
        verdict: foreignByDesign ? 'by-design' : foreignVerdict,
        error: foreignError,
        leak: foreignLeak,
        byDesign: foreignByDesign,
      },
      observedAccess: perms.body?.data?.observedAccess ?? null,
      isCentralUser: perms.body?.data?.isCentralUser ?? null,
      modules: (perms.body?.data?.companyConfiguration?.modules ?? []).filter((m) => m.available !== false).map((m) => m.key),
    })
  }
} finally {
  await mcp.call('revoke_session', {})
  await mcp.close()
}

// ── report ───────────────────────────────────────────────────────────────────
const SYMBOL = { allowed: 'allow', refused: '**refuse**', unconfigured: 'no setup', error: 'error', 'by-design': 'allow (central role)' }
const cell = (p) => `${SYMBOL[p.verdict] ?? p.verdict}${p.verdict === 'allowed' && p.figure !== null ? ` (${p.figure.toLocaleString('en-US')})` : ''}`
const lines = [
  '# Permission matrix (API-enforced)',
  '',
  'Generated by `node tools/ui-qa/scripts/persona-matrix.mjs`. Personas are real logins created',
  'through the API MCP (`create_test_user`) and probed with their own sessions — the enforcement',
  'point is the server, so this is not a test of a UI that might merely hide a link.',
  '',
  `Probe company: ${PARENT} is the central parent (SYASYAJ); ${CHILD_A} is SYAS-08 and ${CHILD_B} is SYAS-09.`,
  '',
  '| Persona | Global role | Company | trial balance | daybook | journal entries | documents | consolidated |',
  '|---|---|---|---|---|---|---|---|',
]

for (const r of results) {
  if (r.error) {
    lines.push(`| ${r.key} | ${r.globalRole} | ${r.tenantId} | ${r.error} | | | | |`)
    continue
  }
  lines.push(
    `| ${r.key} | \`${r.globalRole}\` | ${r.tenantId} | ${cell(r.probes['trial balance'])} | ${cell(r.probes['daybook'])} | ${cell(r.probes['journal entries'])} | ${cell(r.probes['documents'])} | ${cell(r.probes['consolidated report'])} |`,
  )
}

lines.push(
  '',
  '## Cross-tenant isolation',
  '',
  'Each session, holding **its own** company in `x-active-company-id`, asks for a *different*',
  'company\'s journal entries. Any entry here is a tenant-isolation defect. The probe counts',
  'journal entries because they need no fiscal year — a refusal can then only be authorization.',
  '',
  '| Persona | Own company | Requested | Result | Entries in own company |',
  '|---|---|---|---|---|',
)
for (const r of results) {
  if (r.error) continue
  const verdict = r.crossTenant.byDesign
    ? `allow by design — ${r.crossTenant.foreignEntries} entries (central role sees every company)`
    : r.crossTenant.leak
    ? `**LEAK** — ${r.crossTenant.foreignEntries} entries returned`
    : `${SYMBOL[r.crossTenant.verdict] ?? r.crossTenant.verdict} — ${r.crossTenant.foreignEntries ?? '?'} entries${r.crossTenant.error ? ` (${String(r.crossTenant.error).slice(0, 50)})` : ''}`
  lines.push(`| ${r.key} | ${r.tenantId} | ${r.crossTenant.foreignTenant} | ${verdict} | own: ${r.crossTenant.ownEntries ?? '?'} |`)
}

lines.push('', '## Observations', '')
const leaks = results.filter((r) => !r.error && r.crossTenant.leak)
const verdictOf = (r, label) => r.probes?.[label]?.verdict
const consolidated = results.filter((r) => !r.error && verdictOf(r, 'consolidated report') === 'allowed')
const illakaConsolidated = consolidated.filter((r) => String(r.globalRole).startsWith('illaka'))
const centralRoles = results.filter((r) => !r.error && ['super-admin', 'admin', 'central-treasurer', 'central-auditor', 'central-exec'].includes(String(r.globalRole)))
const centralBlocked = centralRoles.filter((r) => verdictOf(r, 'consolidated report') === 'refused')

lines.push(
  leaks.length === 0
    ? '- Cross-tenant isolation holds: no non-central persona received another company\'s entries.'
    : `- **${leaks.length} cross-tenant leak(s):** ${leaks.map((l) => l.key).join(', ')}`,
)
const byDesign = results.filter((r) => !r.error && r.crossTenant.byDesign)
if (byDesign.length > 0) {
  lines.push(`- Reading other companies as a central role (documented behaviour): ${byDesign.map((b) => b.key).join(', ')}.`)
}
const scopedProven = results.filter((r) => !r.error && !r.crossTenant.byDesign && r.crossTenant.ownEntries > 0 && r.crossTenant.foreignEntries === 0)
if (scopedProven.length > 0) {
  lines.push(`- Tenant filtering proven with data present: ${scopedProven.map((s2) => `${s2.key} sees ${s2.crossTenant.ownEntries} own entries but 0 of company ${s2.crossTenant.foreignTenant}`).join('; ')}.`)
}
lines.push(
  consolidated.length === 0
    ? '- No probed persona can run a consolidated (parent-level) report.'
    : `- Consolidated report allowed for: ${consolidated.map((c) => c.key).join(', ')}.`,
)
lines.push(
  illakaConsolidated.length === 0
    ? '- No illaka persona can run a consolidated report, which is the intended boundary.'
    : `- **${illakaConsolidated.map((c) => c.key).join(', ')} can run a consolidated report across branches.**`,
)
if (centralBlocked.length > 0) {
  lines.push(`- **${centralBlocked.map((c) => c.key).join(', ')} is a central role but was refused the consolidated report.**`)
}
lines.push('', '"no setup" means the company has no fiscal year or opening data for the requested period —',
  'that is missing test data, not an authorization decision, and is reported separately on purpose.')
lines.push(
  '',
  'Test logins live in the API MCP registry under run `ui-qa-personas` and are safe to reuse;',
  'their sessions are revoked at the end of every run.',
)

fs.mkdirSync(path.join(ROOT, '.cache/qa-reports'), { recursive: true })
fs.writeFileSync(path.join(ROOT, '.cache/qa-reports/permission-matrix.json'), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2))
fs.writeFileSync(path.join(ROOT, 'docs/qa/permission-matrix.md'), lines.join('\n') + '\n')

if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 2))
else console.log(lines.join('\n'))
