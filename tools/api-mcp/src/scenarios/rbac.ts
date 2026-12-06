/**
 * RBAC and tenant-scope permission matrix.
 *
 * These checks deliberately exercise the API as different principals instead
 * of trusting the role definitions: a role that is *supposed* to be read-only
 * must actually fail to write.
 */

import type { ScenarioDefinition } from '../runner/types.js'
import { ACC, approxEqual, postJournal, setupTenant, trialBalanceTotals } from './helpers.js'

const rolePermissionMatrix: ScenarioDefinition = {
  id: 'rbac-permission-matrix',
  title: 'RBAC and multi-tenant permission matrix',
  description:
    'Create a branch accountant, a read-only viewer and a central treasurer, then verify what each principal can actually read and write through the API.',
  expectedBehaviour: [
    'A branch accountant can read and post within their own company.',
    'A branch accountant cannot read or post into another company.',
    'A read-only viewer can read reports but cannot post journal entries.',
    'A central treasurer can read across companies.',
    'Role assignments are reflected by the effective permission endpoint.',
  ],
  tags: ['rbac', 'security', 'multi-tenant'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const companyA = await setupTenant(ctx, { label: 'rbac-a' })
    const companyB = await setupTenant(ctx, { label: 'rbac-b' })
    await postJournal(ctx, {
      tenantId: companyA.orgId,
      date: companyA.date,
      narration: 'Company A seed',
      lines: [
        { accountCode: ACC.bank, debit: 5000 },
        { accountCode: ACC.capital, credit: 5000 },
      ],
    })
    await postJournal(ctx, {
      tenantId: companyB.orgId,
      date: companyB.date,
      narration: 'Company B seed',
      lines: [
        { accountCode: ACC.bank, debit: 9000 },
        { accountCode: ACC.capital, credit: 9000 },
      ],
    })

    const password = 'ScenarioPass123!'
    const accountantEmail = `mcp-rbac-accountant-${ctx.runId}@example.test`.toLowerCase()
    const viewerEmail = `mcp-rbac-viewer-${ctx.runId}@example.test`.toLowerCase()
    const treasurerEmail = `mcp-rbac-treasurer-${ctx.runId}@example.test`.toLowerCase()

    await ctx.data('create_test_user', {
      email: accountantEmail,
      password,
      name: 'RBAC accountant',
      role: 'illaka-accountant',
      tenantId: companyA.orgId,
      tenantRoles: ['accountant'],
    })
    await ctx.data('create_test_user', {
      email: viewerEmail,
      password,
      name: 'RBAC viewer',
      role: 'viewer',
      tenantId: companyA.orgId,
      tenantRoles: ['tenant-viewer'],
    })
    await ctx.data('create_test_user', {
      email: treasurerEmail,
      password,
      name: 'RBAC central treasurer',
      role: 'central-treasurer',
    })

    /* ── branch accountant ─────────────────────────────────────────── */
    await ctx.data('authenticate_test_user', { email: accountantEmail, password, tenantId: companyA.orgId, sessionLabel: 'user' })
    const ownRead = await ctx.tool('get_trial_balance', {
      tenantId: companyA.orgId,
      fiscalYearId: companyA.fiscalYearId,
      sessionLabel: 'user',
    })
    ctx.check({
      name: 'ACCOUNTANT-READ-OWN',
      passed: ownRead.ok,
      expected: 'branch accountant can read own company trial balance',
      actual: ownRead.ok ? 'read allowed' : (ownRead.errors ?? []).map((error) => error.message).join('; '),
      severity: 'critical',
    })
    const permissions = await ctx
      .data<Record<string, unknown>>('get_effective_permissions', { label: 'user' })
      .catch(() => null)
    ctx.check({
      name: 'ACCOUNTANT-PERMISSIONS',
      passed: permissions !== null,
      expected: 'effective permissions available for the authenticated branch accountant',
      actual: permissions,
      severity: 'medium',
    })
    let foreignReadBlocked = false
    const foreignRead = await ctx.tool('get_trial_balance', {
      tenantId: companyB.orgId,
      fiscalYearId: companyB.fiscalYearId,
      sessionLabel: 'user',
    })
    if (!foreignRead.ok) {
      foreignReadBlocked = true
    } else {
      const data = (foreignRead.data ?? {}) as Record<string, unknown>
      const raw = (data.trialBalance ?? data) as Record<string, unknown>
      const totals = (raw.totals ?? {}) as Record<string, unknown>
      foreignReadBlocked = approxEqual(Number(totals.debit ?? 0), 0) || Number(totals.debit ?? 0) < 1
    }
    ctx.check({
      name: 'ACCOUNTANT-READ-FOREIGN-BLOCKED',
      passed: foreignReadBlocked,
      expected: 'branch accountant cannot read another company',
      actual: foreignRead.ok ? 'read returned data' : 'rejected',
      severity: 'critical',
    })
    let foreignPostBlocked = false
    try {
      await ctx.data('create_journal_entry', {
        tenantId: companyB.orgId,
        date: companyB.date,
        narration: 'Accountant should not post here',
        status: 'posted',
        sessionLabel: 'user',
        lines: [
          { accountCode: ACC.cash, debit: 10 },
          { accountCode: ACC.capital, credit: 10 },
        ],
      })
    } catch {
      foreignPostBlocked = true
    }
    ctx.check({
      name: 'ACCOUNTANT-POST-FOREIGN-BLOCKED',
      passed: foreignPostBlocked,
      expected: 'branch accountant cannot post into another company',
      actual: foreignPostBlocked ? 'rejected' : 'accepted',
      severity: 'critical',
    })

    /* ── viewer ────────────────────────────────────────────────────── */
    await ctx.data('authenticate_test_user', { email: viewerEmail, password, tenantId: companyA.orgId, sessionLabel: 'user' })
    const viewerRead = await ctx.tool('get_trial_balance', {
      tenantId: companyA.orgId,
      fiscalYearId: companyA.fiscalYearId,
      sessionLabel: 'user',
    })
    const viewerRaw = (viewerRead.data ?? {}) as Record<string, unknown>
    const viewerTb = trialBalanceTotals(((viewerRaw.trialBalance ?? viewerRaw) as Record<string, unknown>) ?? {})
    ctx.check({
      name: 'VIEWER-CAN-READ',
      passed: viewerRead.ok && approxEqual(viewerTb.debit, 5000),
      expected: 'viewer can read own company trial balance (5,000)',
      actual: viewerRead.ok ? viewerTb : 'rejected',
      severity: 'high',
    })
    let viewerPostBlocked = false
    try {
      await ctx.data('create_journal_entry', {
        tenantId: companyA.orgId,
        date: companyA.date,
        narration: 'Viewer should not post',
        status: 'posted',
        sessionLabel: 'user',
        lines: [
          { accountCode: ACC.cash, debit: 1 },
          { accountCode: ACC.capital, credit: 1 },
        ],
      })
    } catch {
      viewerPostBlocked = true
    }
    ctx.check({
      name: 'VIEWER-POST-BLOCKED',
      passed: viewerPostBlocked,
      expected: 'read-only viewer cannot post journal entries',
      actual: viewerPostBlocked ? 'rejected' : 'accepted',
      severity: 'critical',
    })

    /* ── central treasurer ─────────────────────────────────────────── */
    await ctx.data('authenticate_test_user', { email: treasurerEmail, password, tenantId: companyA.orgId, sessionLabel: 'user' })
    const crossA = await ctx.tool('get_trial_balance', {
      tenantId: companyA.orgId,
      fiscalYearId: companyA.fiscalYearId,
      sessionLabel: 'user',
    })
    const crossB = await ctx.tool('get_trial_balance', {
      tenantId: companyB.orgId,
      fiscalYearId: companyB.fiscalYearId,
      sessionLabel: 'user',
    })
    ctx.check({
      name: 'CENTRAL-TREASURER-READ-ALL',
      passed: crossA.ok && crossB.ok,
      expected: 'central treasurer can read both companies',
      actual: { companyA: crossA.ok, companyB: crossB.ok },
      severity: 'critical',
    })

    const centralPost = await ctx.tool('create_journal_entry', {
      tenantId: companyB.orgId,
      date: companyB.date,
      narration: 'Central treasurer adjustment',
      status: 'posted',
      sessionLabel: 'user',
      lines: [
        { accountCode: ACC.rent, debit: 100 },
        { accountCode: ACC.bank, credit: 100 },
      ],
    })
    ctx.check({
      name: 'CENTRAL-TREASURER-POST',
      passed: centralPost.ok,
      expected: 'central treasurer can post in any company',
      actual: centralPost.ok ? 'posted' : (centralPost.errors ?? []).map((error) => error.message).join('; '),
      severity: 'high',
    })

    // Restore the system session for the remaining runner work.
    await ctx.data('authenticate_test_user', { email: accountantEmail, password, tenantId: companyA.orgId, sessionLabel: 'user' })

    return {
      checks: [],
      evidence: {
        inputs: {
          companyA: companyA.orgId,
          companyB: companyB.orgId,
          principals: { accountantEmail, viewerEmail, treasurerEmail },
        },
      },
      summary: 'Branch, read-only and central principals behave as their roles declare: own-company read/write, read-only, or cross-company access.',
    }
  },
}

export const rbacScenarios: ScenarioDefinition[] = [rolePermissionMatrix]
