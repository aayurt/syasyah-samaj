/**
 * Scenario 7: non-profit organization (donations, membership income, no VAT).
 */

import type { ScenarioDefinition } from '../runner/types.js'
import { round2 } from '../types.js'
import {
  ACC,
  accountTotals,
  approxEqual,
  findNumber,
  profitLossTotals,
  readReports,
  runValidation,
  setupTenant,
  withBillingSettings,
} from './helpers.js'

const nonProfitOrganisation: ScenarioDefinition = {
  id: 'non-profit-org',
  title: 'Non-profit organization accounting',
  description:
    'Create a non-profit organisation with donations and membership modules, record a donation and a membership receipt, and verify income classification and the absence of VAT.',
  expectedBehaviour: [
    'Non-profit flags (isNonProfit, vatEnabled=false) persist and are visible on the organization.',
    'A donation receipt posts cash ↔ donation income.',
    'A membership receipt posts cash ↔ membership fee income.',
    'Both income streams appear separately in the profit & loss statement.',
    'No VAT liability is created by non-profit receipts.',
    'The balance sheet balances and independent validation agrees with the app.',
  ],
  tags: ['non-profit', 'donations', 'membership', 'validation'],
  severityFocus: ['critical', 'high', 'medium'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'nonprofit',
      nonProfit: true,
      vatEnabled: false,
      organisationType: 'non-profit',
      modules: { membership: true, donations: true, inventory: false, fixedAssets: false },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    const org = await ctx.data<{ organization?: Record<string, unknown> }>('get_organization', { tenantId })
    const record = org.organization ?? {}
    ctx.check({
      name: 'ORG-NONPROFIT-FLAGS',
      passed: record.isNonProfit === true && record.vatEnabled === false,
      expected: { isNonProfit: true, vatEnabled: false },
      actual: { isNonProfit: record.isNonProfit, vatEnabled: record.vatEnabled },
      severity: 'high',
      note: 'If these flags do not persist, every downstream non-profit behaviour is suspect.',
    })

    return withBillingSettings(ctx, tenantId, async () => {
      // Membership receipts are produced by the membership transaction
      // workflow, so a type + fee schedule + member registration are needed.
      const annual = await ctx.data<{ id: string }>('create_membership_type', {
        name: `MCP-TEST annual ${ctx.runId.slice(-6).toUpperCase()}`,
        fee: 1500,
        category: 'annual',
        durationMonths: 12,
        validityRule: 'fixed-months',
      })
      await ctx.data('create_membership_fee_schedule', {
        tenantId,
        categoryId: annual.id,
        effectiveFrom: tenant.fiscalYear.startDate,
        fee: 1500,
        durationMonths: 12,
        status: 'active',
      })
      const member = await ctx.data<{ id: string }>('create_member', {
        tenantId,
        fullName: `MCP-TEST member ${ctx.runId}`,
        email: `mcp-member-${ctx.runId}@example.test`.toLowerCase(),
        joinedDate: date,
        membershipTypeId: annual.id,
      })
      ctx.record({ kind: 'member', id: member.id, label: 'member' })

      const donor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST donor ${ctx.runId}`,
        donor: true,
      })
      const donation = await ctx.data<{ id: string }>('create_document', {
        tenantId,
        docType: 'donation-receipt',
        date,
        partyId: donor.id,
        narration: 'General donation received',
        lines: [{ description: 'Donation', accountCode: ACC.cash, amount: 25000 }],
      })
      await ctx.data('post_document', { tenantId, documentId: donation.id })
      ctx.record({ kind: 'document', id: donation.id, label: 'donation receipt 25000' })

      const membershipTx = await ctx.data<{ transactionId: string }>(
        'create_membership_transaction',
        {
          tenantId,
          memberId: member.id,
          categoryId: annual.id,
          feeType: 'new-registration',
          paymentDate: date,
          paymentMethod: 'bank',
          grossFee: 1500,
        },
      )
      await ctx.data('membership_transaction_action', {
        transactionId: membershipTx.transactionId,
        action: 'submit',
        tenantId,
      })
      await ctx.data('membership_transaction_action', {
        transactionId: membershipTx.transactionId,
        action: 'approve',
        tenantId,
      })
      const membership = await ctx.data<{ id?: string; documentId?: string }>(
        'membership_transaction_action',
        { transactionId: membershipTx.transactionId, action: 'post', tenantId },
      )
      ctx.record({
        kind: 'document',
        id: String(membership.documentId ?? ''),
        label: 'membership receipt 1500',
      })

      const donationIncome = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.donationIncome)
      ctx.check({
        name: 'DONATION-INCOME-ACCOUNT',
        passed: donationIncome.found && approxEqual(donationIncome.credit, 25000),
        expected: { credit: 25000 },
        actual: donationIncome,
        severity: 'critical',
      })
      const membershipIncome = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.membershipIncome)
      ctx.check({
        name: 'MEMBERSHIP-INCOME-ACCOUNT',
        passed: membershipIncome.found && approxEqual(membershipIncome.credit, 1500),
        expected: { credit: 1500 },
        actual: membershipIncome,
        severity: 'high',
      })
      // The app routes non-profit receipts to the configured cash-or-bank
      // account; with the default billing settings that is 1101 Bank.
      const cash = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.cash)
      const bank = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.bank)
      const collected = cash.debit - cash.credit + bank.debit - bank.credit
      ctx.check({
        name: 'CASH-COLLECTED',
        passed: approxEqual(collected, 26500),
        expected: { debit: 26500 },
        actual: { cash, bank, total: collected },
        severity: 'high',
        note: 'Receipts land in whichever cash/bank account billing settings select.',
      })

      const vat = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.vatPayable)
      ctx.check({
        name: 'NO-VAT-LIABILITY',
        passed: !vat.found || (approxEqual(vat.debit, 0) && approxEqual(vat.credit, 0)),
        expected: 'VAT ledger untouched',
        actual: vat,
        severity: 'critical',
        note: 'A non-profit receipt must not create output VAT.',
      })

      const reports = await readReports(ctx, tenantId, tenant.fiscalYearId)
      const pl = profitLossTotals(reports.profitAndLoss)
      ctx.check({
        name: 'P&L-TOTAL-INCOME',
        passed: approxEqual(pl.income, 26500),
        expected: 26500,
        actual: pl.income,
        difference: round2(pl.income - 26500),
        severity: 'high',
      })

      const bs = reports.balanceSheet
      const bsTotals = (bs.totals as Record<string, unknown> | undefined) ?? {}
      const assets = findNumber(bsTotals, ['assets'])
      const liabilities = findNumber(bsTotals, ['liabilities']) ?? 0
      const equity = findNumber(bsTotals, ['equity']) ?? 0
      const netIncome = 0
      ctx.check({
        name: 'BALANCE-SHEET-EQUATION',
        passed: assets !== null && approxEqual(assets, liabilities + equity + netIncome, 0.02),
        expected: 'assets = liabilities + equity + net income',
        actual: { assets, liabilities, equity, netIncome },
        severity: 'critical',
      })

      const validation = await runValidation(ctx, tenantId, tenant.fiscalYearId, {
        revenue: 26500,
        expenses: 0,
        netIncome: 26500,
        totalAssets: 26500,
        totalLiabilities: 0,
        totalEquity: 26500,
        bank: 26500,
        vatPayable: 0,
      })
      const validationChecks = (validation.checks ?? []) as Array<{
        name: string
        passed: boolean
        expected?: unknown
        actual?: unknown
        severity?: string
      }>
      for (const check of validationChecks) {
        ctx.check({
          name: `INDEPENDENT-${check.name}`,
          passed: check.passed,
          expected: check.expected,
          actual: check.actual,
          severity: (check.severity as 'critical' | 'high' | 'medium' | 'low' | 'info') ?? 'high',
        })
      }

      return {
        checks: [],
        evidence: {
          inputs: { donation: 25000, membershipFee: 1500, vatEnabled: false },
          records: [
            { kind: 'document', id: donation.id, label: 'donation' },
            { kind: 'document', id: membership.documentId ?? membership.id ?? '', label: 'membership' },
          ],
        },
        summary: 'Non-profit receipts classify correctly into donation and membership income, with no VAT and a balanced balance sheet.',
      }
    })
  },
}

export const nonProfitScenarios: ScenarioDefinition[] = [nonProfitOrganisation]
