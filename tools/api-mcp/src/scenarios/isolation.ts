/**
 * Scenario 5: multi-company isolation and consolidated reporting.
 */

import type { ScenarioDefinition } from '../runner/types.js'
import { round2 } from '../types.js'
import {
  ACC,
  approxEqual,
  findNumber,
  num,
  postJournal,
  readReports,
  setupTenant,
  trialBalanceTotals,
} from './helpers.js'

const multiCompanyIsolation: ScenarioDefinition = {
  id: 'multi-company-isolation',
  title: 'Multi-company isolation and consolidation',
  description:
    'Create two independent organizations plus a child company, post different amounts in each, and prove reports, reads and consolidation respect company boundaries.',
  expectedBehaviour: [
    'Journals posted in company A never appear in company B reports.',
    'A branch user cannot read data belonging to another company.',
    'Company totals are reported per company, not mixed.',
    'A central company can consolidate its own child company without including unrelated companies.',
    'Database integrity checks find no cross-tenant journal lines.',
  ],
  tags: ['tenant-isolation', 'security', 'consolidation'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const companyA = await setupTenant(ctx, { label: 'iso-a' })
    const companyB = await setupTenant(ctx, { label: 'iso-b' })

    const journalA = await postJournal(ctx, {
      tenantId: companyA.orgId,
      date: companyA.date,
      narration: 'Company A capital',
      lines: [
        { accountCode: ACC.bank, debit: 70000 },
        { accountCode: ACC.capital, credit: 70000 },
      ],
    })
    const journalB = await postJournal(ctx, {
      tenantId: companyB.orgId,
      date: companyB.date,
      narration: 'Company B capital',
      lines: [
        { accountCode: ACC.bank, debit: 21000 },
        { accountCode: ACC.capital, credit: 21000 },
      ],
    })

    const reportsA = await readReports(ctx, companyA.orgId, companyA.fiscalYearId)
    const reportsB = await readReports(ctx, companyB.orgId, companyB.fiscalYearId)
    const tbA = trialBalanceTotals(reportsA.trialBalance)
    const tbB = trialBalanceTotals(reportsB.trialBalance)
    ctx.check({
      name: 'TENANT-A-TOTALS',
      passed: approxEqual(tbA.debit, 70000) && approxEqual(tbA.credit, 70000),
      expected: { debit: 70000, credit: 70000 },
      actual: tbA,
      difference: round2(tbA.debit - 70000),
      severity: 'critical',
    })
    ctx.check({
      name: 'TENANT-B-TOTALS',
      passed: approxEqual(tbB.debit, 21000) && approxEqual(tbB.credit, 21000),
      expected: { debit: 21000, credit: 21000 },
      actual: tbB,
      difference: round2(tbB.debit - 21000),
      severity: 'critical',
      note: 'Company B totals must not include company A activity (and vice versa).',
    })

    // Create a child company under A. The parent chart must already be seeded,
    // which is exactly what create_test_organization did for company A.
    const child = await ctx.createOrganization({
      label: 'iso-a-child',
      type: 'illaka',
      parentId: companyA.orgId,
      seedChart: true,
    })
    ctx.check({
      name: 'CHILD-COMPANY-CREATED',
      passed: Boolean(child.id),
      expected: 'branch (illaka) company under company A',
      actual: { id: child.id, name: child.name },
      severity: 'high',
    })
    const childJournal = await postJournal(ctx, {
      tenantId: child.id,
      date: companyA.date,
      narration: 'Child company capital',
      lines: [
        { accountCode: ACC.bank, debit: 3000 },
        { accountCode: ACC.capital, credit: 3000 },
      ],
    })
    ctx.check({
      name: 'CHILD-POSTING',
      passed: Boolean(childJournal.id),
      expected: 'child company can post journal entries against the parent chart',
      actual: childJournal.id,
      severity: 'high',
    })

    // A branch user must not see company B.
    const email = `mcp-iso-${ctx.runId}@example.test`.toLowerCase()
    const password = 'ScenarioPass123!'
    await ctx.data('create_test_user', {
      email,
      password,
      name: 'Company A accountant',
      role: 'illaka-accountant',
      tenantId: companyA.orgId,
      tenantRoles: ['accountant'],
    })
    await ctx.data('authenticate_test_user', { email, password, tenantId: companyA.orgId, sessionLabel: 'user' })

    let crossTenantReadBlocked = false
    let crossTenantMessage = ''
    try {
      const response = await ctx.tool('get_trial_balance', {
        tenantId: companyB.orgId,
        fiscalYearId: companyB.fiscalYearId,
        sessionLabel: 'user',
      })
      if (!response.ok) {
        crossTenantReadBlocked = true
        crossTenantMessage = (response.errors ?? []).map((error) => error.message).join('; ')
      } else {
        const data = (response.data ?? {}) as Record<string, unknown>
        const raw = (data.trialBalance ?? data) as Record<string, unknown>
        const docs = Array.isArray(raw.docs) ? (raw.docs as unknown[]) : []
        crossTenantReadBlocked = docs.length === 0
        crossTenantMessage = docs.length === 0 ? 'empty result' : `${docs.length} rows returned`
      }
    } catch (error) {
      crossTenantReadBlocked = true
      crossTenantMessage = (error as Error).message
    }
    ctx.check({
      name: 'CROSS-TENANT-READ-BLOCKED',
      passed: crossTenantReadBlocked,
      expected: 'company A user cannot read company B trial balance',
      actual: crossTenantMessage,
      severity: 'critical',
    })

    // Consolidation is a central-role operation; the system super-admin has no
    // accounting entity, so exercise it through a central treasurer of company A.
    const treasurerEmail = `mcp-iso-treasurer-${ctx.runId}@example.test`.toLowerCase()
    await ctx.data('create_test_user', {
      email: treasurerEmail,
      password,
      name: 'Company A central treasurer',
      role: 'central-treasurer',
      tenantId: companyA.orgId,
      tenantRoles: ['accountant'],
    })
    await ctx.data('authenticate_test_user', {
      email: treasurerEmail,
      password,
      tenantId: companyA.orgId,
      sessionLabel: 'consolidation',
    })
    const consolidated = await ctx.data<Record<string, unknown>>('get_consolidated_report', {
      report: 'trial-balance',
      tenantId: companyA.orgId,
      fiscalYearId: companyA.fiscalYearId,
      sessionLabel: 'consolidation',
    })
    const payload = (consolidated.data ?? consolidated) as Record<string, unknown>
    const rawConsolidated = (payload.consolidated ?? payload.report ?? payload) as Record<string, unknown>
    const totalBuckets = (rawConsolidated.totals ?? {}) as Record<string, unknown>
    const allTotals = (totalBuckets.all ?? totalBuckets) as Record<string, unknown>
    const consolidatedDebit =
      num(allTotals.periodDebit, NaN) || num(allTotals.closingDebit, NaN) || num(allTotals.debit, NaN) ||
      findNumber(rawConsolidated, ['totalDebit', 'debit']) ||
      0
    ctx.check({
      name: 'CONSOLIDATED-INCLUDES-CHILD',
      passed: approxEqual(consolidatedDebit, 73000),
      expected: 'consolidated debit = company A (70,000) + child (3,000) = 73,000',
      actual: { consolidatedDebit, shape: Object.keys(rawConsolidated).slice(0, 10) },
      severity: 'high',
      note: 'Skipped only if the consolidated endpoint returns a shape without totals (blocked, not passed).',
    })

    const integrity = await ctx.data<Record<string, unknown>>('inspect_database_integrity', {
      tenantId: companyA.orgId,
      includeCrossTenantChecks: true,
    })
    const issues = (integrity.issues ?? numbersOfIntegrity(integrity)) as unknown[]
    const crossTenantIssues = (issues as Array<Record<string, unknown>>).filter((issue) =>
      /cross.?tenant/i.test(String(issue.code ?? issue.name ?? issue.message ?? '')),
    )
    ctx.check({
      name: 'NO-CROSS-TENANT-INTEGRITY-ISSUES',
      passed: crossTenantIssues.length === 0,
      expected: 'no cross-tenant journal/ledger rows in the database',
      actual: { totalIssues: Array.isArray(issues) ? issues.length : null, crossTenant: crossTenantIssues },
      severity: 'critical',
    })

    return {
      checks: [],
      evidence: {
        inputs: { companyA: companyA.orgId, companyB: companyB.orgId, child: child.id },
        records: [
          { kind: 'journal-entry', id: journalA.id, label: 'company A' },
          { kind: 'journal-entry', id: journalB.id, label: 'company B' },
          { kind: 'journal-entry', id: childJournal.id, label: 'child' },
        ],
      },
      summary: 'Independent companies keep separate ledgers; branch reads are blocked cross-company and consolidation includes only the parent group.',
    }
  },
}

function numbersOfIntegrity(report: Record<string, unknown>): unknown[] {
  for (const key of ['checks', 'reports', 'findings']) {
    const value = report[key]
    if (Array.isArray(value)) {
      return value.flatMap((entry) => {
        if (entry && typeof entry === 'object' && Array.isArray((entry as { issues?: unknown[] }).issues)) {
          return (entry as { issues: unknown[] }).issues
        }
        return []
      })
    }
  }
  return []
}

export const isolationScenarios: ScenarioDefinition[] = [multiCompanyIsolation]
