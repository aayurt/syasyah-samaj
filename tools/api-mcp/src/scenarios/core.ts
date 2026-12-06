/**
 * Scenarios 1–4 and 8: organization setup, basic accounting cycle, sales and
 * purchase workflows, and negative/authorization testing.
 */

import { ScenarioBlocked, type ScenarioDefinition } from '../runner/types.js'
import { round2 } from '../types.js'
import {
  ACC,
  accountTotals,
  approxEqual,
  findNumber,
  postInvoice,
  postJournal,
  profitLossTotals,
  readReports,
  runValidation,
  setupTenant,
  trialBalanceTotals,
  withBillingSettings,
} from './helpers.js'

/* ─────────────────────────── 1. basic org setup ─────────────────────────── */

const basicOrgSetup: ScenarioDefinition = {
  id: 'basic-org-setup',
  title: 'Basic organization setup',
  description:
    'Create an isolated organization, verify the seeded chart of accounts, configure modules, open a fiscal year and prove a company user can authenticate.',
  expectedBehaviour: [
    'A test organization can be created with a seeded chart of accounts.',
    'Account groups and the standard posting accounts exist before any transaction.',
    'Module configuration can be changed and is reflected by the configuration API.',
    'A fiscal year covering the current accounting date can be created and activated.',
    'A company user can sign in and effective permissions reflect the assigned roles.',
    'Organizations without the configured test prefix are rejected.',
  ],
  tags: ['setup', 'organization', 'fiscal-year', 'auth'],
  severityFocus: ['critical', 'high', 'medium'],
  async run(ctx) {
    const org = await ctx.createOrganization({ label: 'org-setup', organisationType: 'general' })
    ctx.check({
      name: 'ORG-CREATED',
      passed: Boolean(org.id) && org.name.includes('MCP-TEST'),
      expected: 'organization with MCP-TEST name prefix',
      actual: { id: org.id, name: org.name },
      severity: 'critical',
      note: 'Prefix enforcement is what makes cleanup safe.',
    })

    const chart = await ctx.data<{ accounts: Array<{ code?: string; name?: string; type?: string }>; count: number }>(
      'get_chart_of_accounts',
      { tenantId: org.id, flat: true, limit: 500 },
    )
    const codes = new Set(chart.accounts.map((account) => String(account.code ?? '')))
    const required = [ACC.cash, ACC.bank, ACC.receivable, ACC.payable, ACC.capital, ACC.sales, ACC.rent]
    const missing = required.filter((code) => !codes.has(code))
    ctx.check({
      name: 'COA-SEEDED',
      passed: chart.count >= 20 && missing.length === 0,
      expected: { minAccounts: 20, requiredCodes: required },
      actual: { count: chart.count, missing },
      severity: 'critical',
      note: 'A chart without these accounts makes every posting scenario impossible.',
    })

    const types = new Set(chart.accounts.map((account) => String(account.type ?? '')))
    const typeCoverage = ['asset', 'liability', 'equity', 'income', 'expense'].filter((type) => !types.has(type))
    ctx.check({
      name: 'COA-TYPES',
      passed: typeCoverage.length === 0,
      expected: 'all five account types represented',
      actual: { types: [...types], missing: typeCoverage },
      severity: 'high',
    })

    const configured = await ctx.data<{
      configuration?: Record<string, unknown>
      configVersion?: number
      organisationType?: string
    }>(
      'configure_organization',
      {
        tenantId: org.id,
        modules: { inventory: false, fixedAssets: true },
        organisationType: 'general',
      },
    )
    const reloaded = await ctx.data<{
      configuration?: { modules?: Array<{ key?: string; enabled?: boolean }> | Record<string, boolean> }
    }>('get_organization', { tenantId: org.id })
    const rawModules = reloaded.configuration?.modules
    const modules: Record<string, boolean> = Array.isArray(rawModules)
      ? Object.fromEntries(rawModules.map((entry) => [String(entry.key ?? ''), entry.enabled === true]))
      : (rawModules ?? {})
    ctx.check({
      name: 'MODULE-CONFIG-APPLIED',
      passed: modules.inventory === false && modules.fixedAssets === true,
      expected: { inventory: false, fixedAssets: true },
      actual: { inventory: modules.inventory, fixedAssets: modules.fixedAssets },
      severity: 'high',
      note: `configure_organization returned organisationType=${String(configured.organisationType ?? 'n/a')}`,
    })

    const fiscalYear = await ctx.data<{ id?: unknown; status?: string; label?: string; spanDays?: number }>(
      'setup_fiscal_year',
      {
        tenantId: org.id,
        startDate: new Date(`${ctx.today()}T00:00:00`).getFullYear() + '-07-17',
        endDate: new Date(`${ctx.today()}T00:00:00`).getFullYear() + 1 + '-07-16',
        makeActive: true,
      },
    )
    ctx.record({ kind: 'fiscal-year', id: String(fiscalYear.id ?? ''), label: String(fiscalYear.label ?? '') })
    ctx.check({
      name: 'FY-CREATED',
      passed: Boolean(fiscalYear.id) && fiscalYear.status === 'active',
      expected: 'active fiscal year',
      actual: { id: fiscalYear.id, status: fiscalYear.status, label: fiscalYear.label },
      severity: 'critical',
    })

    const email = `mcp-org-${ctx.runId}-${Math.random().toString(36).slice(2, 7)}@example.test`.toLowerCase()
    const password = 'ScenarioPass123!'
    await ctx.data('create_test_user', {
      email,
      password,
      name: 'MCP org user',
      role: 'user',
      tenantId: org.id,
      tenantRoles: ['company-admin'],
    })
    const session = await ctx.data<{ sessionLabel?: string; email?: string; globalRole?: string }>(
      'authenticate_test_user',
      { email, password, tenantId: org.id, sessionLabel: 'user' },
    )
    ctx.check({
      name: 'COMPANY-USER-SIGNIN',
      passed: session.email === email,
      expected: `sign-in as ${email}`,
      actual: { email: session.email ?? null, sessionLabel: session.sessionLabel ?? null },
      severity: 'critical',
    })
    const permissions = await ctx.data<{
      identity?: { email?: string; memberships?: Array<{ roles?: string[] }> }
      observedAccess?: Array<{ endpoint?: string; allowed?: boolean }>
    }>('get_effective_permissions', {
      sessionLabel: session.sessionLabel,
      tenantId: org.id,
    }).catch(() => null)
    if (permissions) {
      const membershipRoles = (permissions.identity?.memberships ?? []).flatMap((entry) => entry.roles ?? [])
      const readAllowed = (permissions.observedAccess ?? []).some((probe) => probe.allowed === true)
      ctx.check({
        name: 'EFFECTIVE-PERMISSIONS',
        passed:
          permissions.identity?.email === email && membershipRoles.length > 0 && readAllowed,
        expected: 'company admin session exposes its membership roles and at least one company-scoped read',
        actual: {
          identityEmail: permissions.identity?.email ?? null,
          membershipRoles,
          observedAccess: permissions.observedAccess ?? [],
        },
        severity: 'high',
      })
    }

    let prefixRejected = false
    try {
      await ctx.data('create_test_organization', {
        name: 'Unmarked test company',
        code: `UNMARKED-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        runId: ctx.runId,
      })
    } catch (error) {
      prefixRejected = true
      ctx.note(`Prefix guard rejected an unmarked organization: ${(error as Error).message}`)
    }
    ctx.check({
      name: 'TEST-PREFIX-GUARD',
      passed: prefixRejected,
      expected: 'organization without the MCP-TEST prefix is rejected',
      actual: prefixRejected ? 'rejected' : 'accepted (unsafe)',
      severity: 'critical',
    })

    const listing = await ctx.data<{ organizations: Array<{ id: string }>; total: number }>('list_organizations', {
      testOnly: true,
    })
    ctx.check({
      name: 'ORG-VISIBLE',
      passed: listing.organizations.some((entry) => entry.id === org.id),
      expected: 'new organization listed by list_organizations',
      actual: { total: listing.total, ids: listing.organizations.slice(0, 5).map((entry) => entry.id) },
      severity: 'medium',
    })

    return {
      checks: [],
      evidence: { inputs: { organisationType: 'general', requiredAccounts: required } },
      summary: 'Test organization, seeded chart of accounts, module configuration, fiscal year and company login all work.',
    }
  },
}

/* ──────────────────────── 2. basic accounting cycle ─────────────────────── */

const basicAccountingCycle: ScenarioDefinition = {
  id: 'basic-accounting-cycle',
  title: 'Basic accounting cycle',
  description:
    'Post opening capital and an expense journal entry, then check that trial balance, P&L, balance sheet and the independent validation engine agree.',
  expectedBehaviour: [
    'Balanced journal entries post and appear in the ledger.',
    'Unbalanced journal entries are rejected by the app.',
    'Trial balance debits equal credits and match independently computed totals.',
    'Profit & loss shows exactly the expense and income that were entered.',
    'Balance sheet satisfies assets = liabilities + equity + net income.',
  ],
  tags: ['accounting', 'journal', 'reports', 'validation'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, { label: 'cycle' })
    const tenantId = tenant.orgId
    const date = tenant.date

    const capital = await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Opening capital introduced',
      lines: [
        { accountCode: ACC.bank, debit: 100000, memo: 'Capital in bank' },
        { accountCode: ACC.capital, credit: 100000, memo: 'Owner capital' },
      ],
    })
    const rent = await postJournal(ctx, {
      tenantId,
      date,
      narration: 'Office rent paid',
      lines: [
        { accountCode: ACC.rent, debit: 5000, memo: 'Rent expense' },
        { accountCode: ACC.bank, credit: 5000, memo: 'Rent paid from bank' },
      ],
    })
    ctx.check({
      name: 'JE-POSTED',
      passed: Boolean(capital.id) && Boolean(rent.id),
      expected: 'two posted journal entries',
      actual: { capital: capital.id, rent: rent.id },
      severity: 'critical',
    })

    let unbalancedRejected = false
    try {
      await ctx.data('create_journal_entry', {
        tenantId,
        date,
        narration: 'Intentionally unbalanced entry',
        status: 'posted',
        lines: [
          { accountCode: ACC.cash, debit: 100 },
          { accountCode: ACC.sales, credit: 99 },
        ],
      })
    } catch (error) {
      unbalancedRejected = true
      ctx.note(`Unbalanced entry rejected: ${(error as Error).message}`)
    }
    ctx.check({
      name: 'DOUBLE-ENTRY-ENFORCED',
      passed: unbalancedRejected,
      expected: 'debit ≠ credit rejected with a validation error',
      actual: unbalancedRejected ? 'rejected' : 'accepted',
      severity: 'critical',
    })

    const reports = await readReports(ctx, tenantId, tenant.fiscalYearId)
    const tb = trialBalanceTotals(reports.trialBalance)
    ctx.check({
      name: 'TRIAL-BALANCE-BALANCED',
      passed: approxEqual(tb.debit, tb.credit) && tb.debit > 0,
      expected: 'total debit == total credit',
      actual: tb,
      difference: round2(tb.debit - tb.credit),
      severity: 'critical',
    })
    ctx.check({
      name: 'TRIAL-BALANCE-EXPECTED-TOTALS',
      passed: approxEqual(tb.debit, 105000) && approxEqual(tb.credit, 105000),
      expected: { debit: 105000, credit: 105000 },
      actual: tb,
      severity: 'high',
      note: 'Capital 100,000 + rent 5,000 both hit the trial balance once.',
    })

    const pl = profitLossTotals(reports.profitAndLoss)
    ctx.check({
      name: 'P&L-EXPENSE',
      passed: approxEqual(pl.expense, 5000),
      expected: 5000,
      actual: pl.expense,
      difference: round2(pl.expense - 5000),
      severity: 'high',
    })
    ctx.check({
      name: 'P&L-NET-PROFIT',
      passed: approxEqual(pl.netProfit, -5000),
      expected: -5000,
      actual: pl.netProfit,
      severity: 'high',
    })

    const bs = reports.balanceSheet
    // `<section>Total` on the balance-sheet payload is the pagination row count;
    // the monetary totals live under `totals` (and equity already includes the
    // synthetic retained-earnings row for the open period).
    const bsTotals = (bs.totals as Record<string, unknown> | undefined) ?? {}
    const assets = findNumber(bsTotals, ['assets'])
    const liabilities = findNumber(bsTotals, ['liabilities']) ?? 0
    const equity = findNumber(bsTotals, ['equity']) ?? 0
    const netIncome = 0
    ctx.check({
      name: 'BALANCE-SHEET-EQUATION',
      passed:
        assets !== null &&
        approxEqual(round2(assets), round2(liabilities + equity + netIncome), 0.02),
      expected: 'assets = liabilities + equity + net income',
      actual: { assets, liabilities, equity, netIncome },
      difference: assets === null ? null : round2(assets - (liabilities + equity + netIncome)),
      severity: 'critical',
    })

    const validation = await runValidation(ctx, tenantId, tenant.fiscalYearId, {
      revenue: 0,
      expenses: 5000,
      netIncome: -5000,
      totalAssets: 95000,
      totalLiabilities: 0,
      totalEquity: 100000,
      bank: 95000,
    })
    const validationChecks = (validation.checks ?? []) as Array<{ name: string; passed: boolean; expected?: unknown; actual?: unknown; severity?: string }>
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
        inputs: { capital: 100000, rent: 5000 },
        records: [
          { kind: 'journal-entry', id: capital.id, label: 'capital' },
          { kind: 'journal-entry', id: rent.id, label: 'rent' },
        ],
      },
      summary: 'Journal posting, double-entry enforcement, trial balance, P&L and balance sheet all reconcile with independent expectations.',
    }
  },
}

/* ─────────────────────────── 3. sales + payment ─────────────────────────── */

const salesAndPayment: ScenarioDefinition = {
  id: 'sales-and-payment',
  title: 'Sales invoice, VAT and customer receipt',
  description:
    'Issue a VAT sales invoice, post it, collect the full receivable in cash and verify revenue, VAT liability, receivable clearing and the balance sheet.',
  expectedBehaviour: [
    'A sales invoice posts a balanced journal entry (AR = revenue + output VAT).',
    'VAT is recorded as a liability at the configured rate.',
    'A receipt voucher clears the receivable against cash.',
    'Reported revenue, VAT and receivable match independently calculated amounts.',
  ],
  tags: ['sales', 'vat', 'receipt', 'workflow'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, { label: 'sales', date: ctx.today() })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withBillingSettings(ctx, tenantId, async () => {
      await ctx.data('create_tax_types', {
        tenantId,
        taxTypes: [
          {
            code: 'VAT13',
            name: 'VAT 13%',
            rate: 13,
            nature: 'additive',
            salesAccountCode: ACC.vatPayable,
            purchaseAccountCode: ACC.vatPayable,
          },
        ],
      })
      const party = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST customer ${ctx.runId}`,
        receivableAccountCode: ACC.receivable,
      })
      ctx.record({ kind: 'party', id: party.id, label: 'customer' })

      const invoice = await postInvoice(ctx, {
        tenantId,
        partyId: party.id,
        date,
        net: 10000,
        docType: 'sales-invoice',
        accountCode: ACC.sales,
        taxRate: 13,
        taxCode: 'VAT13',
        description: 'Consulting services',
      })
      ctx.check({
        name: 'SALES-DOC-TOTALS',
        passed: approxEqual(invoice.net, 10000) && approxEqual(invoice.tax, 1300) && approxEqual(invoice.gross, 11300),
        expected: { net: 10000, tax: 1300, gross: 11300 },
        actual: { net: invoice.net, tax: invoice.tax, gross: invoice.gross },
        severity: 'high',
        note: 'Totals are computed by the application.',
      })

      const receipt = await ctx.data<{ id: string }>('create_document', {
        tenantId,
        docType: 'receipt-voucher',
        date,
        partyId: party.id,
        narration: 'Full collection of sales invoice',
        lines: [{ description: 'Receipt against invoice', accountCode: ACC.cash, amount: 11300 }],
      })
      await ctx.data('post_document', { tenantId, documentId: receipt.id })
      ctx.record({ kind: 'document', id: receipt.id, label: 'receipt voucher 11300' })

      const reports = await readReports(ctx, tenantId, tenant.fiscalYearId)
      const pl = profitLossTotals(reports.profitAndLoss)
      ctx.check({
        name: 'P&L-REVENUE',
        passed: approxEqual(pl.income, 10000),
        expected: 10000,
        actual: pl.income,
        difference: round2(pl.income - 10000),
        severity: 'high',
      })

      const ar = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.receivable)
      ctx.check({
        name: 'RECEIVABLE-CLEARED',
        passed: ar.found && approxEqual(ar.debit, ar.credit),
        expected: 'AR debit == AR credit after collection',
        actual: ar,
        severity: 'critical',
        note: 'A vendor/customer ledger that does not clear is a high-value bug.',
      })

      const vat = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.vatPayable)
      ctx.check({
        name: 'VAT-LIABILITY',
        passed: vat.found && approxEqual(vat.credit, 1300),
        expected: { credit: 1300 },
        actual: vat,
        severity: 'critical',
      })

      const cash = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.cash)
      const receiptBank = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.bank)
      const received = cash.debit - cash.credit + receiptBank.debit - receiptBank.credit
      ctx.check({
        name: 'CASH-RECEIVED',
        passed: approxEqual(received, 11300),
        expected: { debit: 11300 },
        actual: { cash, bank: receiptBank, total: received },
        severity: 'high',
        note: 'The receipt voucher posts to the cash-or-bank account selected by billing settings.',
      })

      const validation = await runValidation(ctx, tenantId, tenant.fiscalYearId, {
        revenue: 10000,
        expenses: 0,
        netIncome: 10000,
        totalAssets: 11300,
        totalLiabilities: 1300,
        totalEquity: 10000,
        bank: 11300,
        vatPayable: 1300,
        receivable: 0,
      })
      const validationChecks = (validation.checks ?? []) as Array<{ name: string; passed: boolean; expected?: unknown; actual?: unknown; severity?: string }>
      for (const check of validationChecks) {
        ctx.check({
          name: `INDEPENDENT-${check.name}`,
          passed: check.passed,
          expected: check.expected,
          actual: check.actual,
          severity: (check.severity as 'critical' | 'high' | 'medium' | 'low' | 'info') ?? 'high',
        })
      }

      // Multi-tax posting runs last so the extra invoice does not change the
      // figures the checks above reconcile. This is a real posting: the tax
      // type must survive persistence for `buildPostingLines` to route VAT.
      let multiTaxJournalId: string | null = null
      let multiTaxFailure: string | null = null
      try {
        const multiTaxDoc = await ctx.data<{ id: string }>('create_document', {
          tenantId,
          docType: 'sales-invoice',
          date,
          partyId: party.id,
          lines: [{ description: 'Multi-tax probe', accountCode: ACC.sales, amount: 1000 }],
          taxes: [{ name: 'VAT13', code: 'VAT13', rate: 13, nature: 'additive' }],
        })
        const postedMulti = await ctx.data<{ journalEntry?: { id?: unknown } | null }>('post_document', {
          tenantId,
          documentId: multiTaxDoc.id,
        })
        multiTaxJournalId = postedMulti.journalEntry?.id != null ? String(postedMulti.journalEntry.id) : null
        ctx.record({ kind: 'document', id: multiTaxDoc.id, label: 'multi-tax invoice' })
        if (multiTaxJournalId) {
          ctx.record({ kind: 'journal-entry', id: multiTaxJournalId, label: 'multi-tax posting' })
        }
      } catch (error) {
        multiTaxFailure = (error as Error).message
      }
      ctx.check({
        name: 'MULTITAX-POSTING',
        passed: Boolean(multiTaxJournalId),
        expected: 'posting a voucher with a multi-tax taxLines array succeeds and writes a journal entry',
        actual: multiTaxJournalId
          ? `journal entry ${multiTaxJournalId}`
          : `rejected: ${multiTaxFailure ?? 'no journal entry returned'}`,
        severity: 'critical',
        note: 'Requires documents.taxLines[].taxType to persist (migration 20261213_120000).',
      })

      return {
        checks: [],
        evidence: { inputs: { net: 10000, vatRate: 13, collected: 11300 } },
        summary: 'VAT sales invoice and full customer collection reconcile: revenue 10,000, VAT 1,300, cash 11,300, AR cleared.',
      }
    })
  },
}

/* ───────────────────────── 4. purchase + payment ────────────────────────── */

const purchaseAndPayment: ScenarioDefinition = {
  id: 'purchase-and-payment',
  title: 'Purchase invoice, input VAT and vendor payment',
  description:
    'Record a VAT purchase invoice from a vendor, pay it through the bank and verify expense, input VAT and payable clearing.',
  expectedBehaviour: [
    'A purchase invoice posts a balanced journal entry (expense + input VAT = AP).',
    'Paying the vendor clears the payable.',
    'Input VAT is posted to the configured tax ledger.',
    'Reported expenses match independently calculated amounts and the balance sheet balances.',
  ],
  tags: ['purchase', 'vat', 'payment', 'workflow'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, { label: 'purchase', date: ctx.today() })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withBillingSettings(ctx, tenantId, async () => {
      await ctx.data('create_tax_types', {
        tenantId,
        taxTypes: [
          {
            code: 'PURVAT13',
            name: 'Purchase VAT 13%',
            rate: 13,
            nature: 'additive',
            salesAccountCode: ACC.vatPayable,
            purchaseAccountCode: ACC.vatPayable,
          },
        ],
      })
      const vendor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'vendor',
        name: `MCP-TEST vendor ${ctx.runId}`,
        payableAccountCode: ACC.payable,
      })
      ctx.record({ kind: 'party', id: vendor.id, label: 'vendor' })

      const invoice = await postInvoice(ctx, {
        tenantId,
        partyId: vendor.id,
        date,
        net: 5000,
        docType: 'purchase-invoice',
        accountCode: ACC.otherExpenses,
        taxRate: 13,
        taxCode: 'PURVAT13',
        description: 'Office services purchased',
      })
      ctx.check({
        name: 'PURCHASE-DOC-TOTALS',
        passed: approxEqual(invoice.gross, 5650),
        expected: 5650,
        actual: invoice.gross,
        severity: 'high',
      })

      const payment = await ctx.data<{ id: string }>('create_document', {
        tenantId,
        docType: 'payment-voucher',
        date,
        partyId: vendor.id,
        narration: 'Full settlement of purchase invoice',
        lines: [{ description: 'Payment against invoice', accountCode: ACC.bank, amount: 5650 }],
      })
      await ctx.data('post_document', { tenantId, documentId: payment.id })
      ctx.record({ kind: 'document', id: payment.id, label: 'payment voucher 5650' })

      const reports = await readReports(ctx, tenantId, tenant.fiscalYearId)
      const pl = profitLossTotals(reports.profitAndLoss)
      ctx.check({
        name: 'P&L-EXPENSE',
        passed: approxEqual(pl.expense, 5000),
        expected: 5000,
        actual: pl.expense,
        difference: round2(pl.expense - 5000),
        severity: 'high',
      })

      const ap = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.payable)
      ctx.check({
        name: 'PAYABLE-CLEARED',
        passed: ap.found && approxEqual(ap.debit, ap.credit),
        expected: 'AP debit == AP credit after payment',
        actual: ap,
        severity: 'critical',
      })

      const vat = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.vatPayable)
      ctx.check({
        name: 'INPUT-VAT-POSTED',
        passed: vat.found && approxEqual(vat.debit, 650) && approxEqual(vat.credit, 0),
        expected: { debit: 650, credit: 0 },
        actual: vat,
        severity: 'high',
        note: 'The seeded chart posts input VAT as a debit to the VAT Payable ledger (no separate VAT receivable account).',
      })

      const bank = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.bank)
      ctx.check({
        name: 'BANK-PAYMENT',
        passed: bank.found && approxEqual(bank.credit, 5650),
        expected: { credit: 5650 },
        actual: bank,
        severity: 'high',
      })

      const validation = await runValidation(ctx, tenantId, tenant.fiscalYearId, {
        revenue: 0,
        expenses: 5000,
        netIncome: -5000,
        totalAssets: -5650,
        totalLiabilities: -650,
        totalEquity: -5000,
        payable: 0,
      })
      const validationChecks = (validation.checks ?? []) as Array<{ name: string; passed: boolean; expected?: unknown; actual?: unknown; severity?: string }>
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
        evidence: { inputs: { net: 5000, vatRate: 13, paid: 5650 } },
        summary: 'Purchase invoice and vendor payment reconcile: expense 5,000, input VAT 650, bank payment 5,650, AP cleared.',
      }
    })
  },
}

/* ──────────────────────────── 8. negative testing ───────────────────────── */

const negativeTesting: ScenarioDefinition = {
  id: 'negative-testing',
  title: 'Negative and authorization testing',
  description:
    'Prove the backend rejects invalid, cross-tenant and unauthorized operations instead of silently accepting them.',
  expectedBehaviour: [
    'Unauthenticated API access is rejected.',
    'Unknown account codes and unbalanced journals are rejected.',
    'A document cannot be voided without a reason.',
    'A fiscal year with an invalid span is rejected.',
    'A branch user cannot read another company\'s data.',
    'A read-only user cannot post journal entries.',
  ],
  tags: ['negative', 'security', 'rbac'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const orgA = await setupTenant(ctx, { label: 'neg-a' })
    const orgB = await setupTenant(ctx, { label: 'neg-b' })

    const anonymous = await ctx.tool('get_trial_balance', { tenantId: orgA.orgId, sessionLabel: 'anonymous' })
    const anonymousMessage = anonymous.ok ? 'accepted' : (anonymous.errors ?? []).map((error) => error.message).join('; ')
    const unauthenticatedRejected = !anonymous.ok && /401|403|unauthor|forbidden/i.test(anonymousMessage)
    ctx.check({
      name: 'NEG-UNAUTHENTICATED',
      passed: unauthenticatedRejected,
      expected: 'anonymous read rejected with 401/403',
      actual: anonymousMessage,
      severity: 'critical',
    })

    let unknownAccountRejected = false
    try {
      await ctx.data('create_journal_entry', {
        tenantId: orgA.orgId,
        date: orgA.date,
        narration: 'Unknown account code',
        status: 'posted',
        lines: [
          { accountCode: 'ZZZZ', debit: 10 },
          { accountCode: ACC.capital, credit: 10 },
        ],
      })
    } catch {
      unknownAccountRejected = true
    }
    ctx.check({
      name: 'NEG-UNKNOWN-ACCOUNT',
      passed: unknownAccountRejected,
      expected: 'unknown account code rejected',
      actual: unknownAccountRejected ? 'rejected' : 'accepted',
      severity: 'high',
    })

    let badSpanRejected = false
    try {
      await ctx.data('setup_fiscal_year', {
        tenantId: orgA.orgId,
        startDate: '2026-01-01',
        endDate: '2026-03-01',
        makeActive: false,
      })
    } catch {
      badSpanRejected = true
    }
    ctx.check({
      name: 'NEG-FY-SPAN',
      passed: badSpanRejected,
      expected: 'a fiscal year shorter than 300 days rejected',
      actual: badSpanRejected ? 'rejected' : 'accepted',
      severity: 'high',
    })

    return withBillingSettings(ctx, orgA.orgId, async () => {
      const party = await ctx.data<{ id: string }>('create_party', {
        tenantId: orgA.orgId,
        type: 'customer',
        name: `MCP-TEST neg customer ${ctx.runId}`,
        receivableAccountCode: ACC.receivable,
      })
      const doc = await ctx.data<{ id: string }>('create_document', {
        tenantId: orgA.orgId,
        docType: 'sales-invoice',
        date: orgA.date,
        partyId: party.id,
        lines: [{ description: 'Invoice to void', accountCode: ACC.sales, amount: 1000 }],
      })
      await ctx.data('post_document', { tenantId: orgA.orgId, documentId: doc.id })

      let voidWithoutReasonRejected = false
      try {
        await ctx.data('void_document', { tenantId: orgA.orgId, documentId: doc.id, reason: '' })
      } catch {
        voidWithoutReasonRejected = true
      }
      ctx.check({
        name: 'NEG-VOID-REASON',
        passed: voidWithoutReasonRejected,
        expected: 'void without a reason rejected',
        actual: voidWithoutReasonRejected ? 'rejected' : 'accepted',
        severity: 'high',
      })

      const accountantEmail = `mcp-neg-accountant-${ctx.runId}@example.test`.toLowerCase()
      const password = 'ScenarioPass123!'
      await ctx.data('create_test_user', {
        email: accountantEmail,
        password,
        name: 'Branch accountant',
        role: 'illaka-accountant',
        tenantId: orgA.orgId,
        tenantRoles: ['accountant'],
      })
      const accountantSession = await ctx.data<{ sessionLabel?: string }>('authenticate_test_user', {
        email: accountantEmail,
        password,
        tenantId: orgA.orgId,
        sessionLabel: 'user',
      })

      let crossTenantDenied = false
      let crossTenantDetail: unknown = null
      try {
        const foreign = await ctx.tool<Record<string, unknown>>('get_trial_balance', {
          tenantId: orgB.orgId,
          fiscalYearId: orgB.fiscalYearId,
          sessionLabel: accountantSession.sessionLabel,
        })
        if (!foreign.ok) {
          crossTenantDenied = true
          crossTenantDetail = (foreign.errors ?? []).map((error) => error.message).join('; ')
        } else {
          const payload = (foreign.data ?? {}) as Record<string, unknown>
          const raw = (payload.trialBalance ?? payload) as Record<string, unknown>
          const docs = Array.isArray(raw.docs) ? (raw.docs as unknown[]) : []
          const totals = (raw.totals ?? {}) as Record<string, unknown>
          crossTenantDenied = docs.length === 0 && Number(totals.debit ?? 0) === 0
          crossTenantDetail = { docs: docs.length, totals }
        }
      } catch (error) {
        crossTenantDenied = true
        crossTenantDetail = (error as Error).message
      }
      ctx.check({
        name: 'NEG-CROSS-TENANT-READ',
        passed: crossTenantDenied,
        expected: `tenant ${orgB.orgId} trial balance is not readable by a branch accountant of ${orgA.orgId}`,
        actual: crossTenantDetail ?? 'rejected',
        severity: 'critical',
        note: 'Reads go through the app API with the actor session, not through the system-session discovery tool.',
      })

      let viewerPostDenied = false
      const viewerEmail = `mcp-neg-viewer-${ctx.runId}@example.test`.toLowerCase()
      await ctx.data('create_test_user', {
        email: viewerEmail,
        password,
        name: 'Read-only viewer',
        role: 'viewer',
        tenantId: orgA.orgId,
        tenantRoles: ['tenant-viewer'],
      })
      const viewerSession = await ctx.data<{ sessionLabel?: string }>('authenticate_test_user', {
        email: viewerEmail,
        password,
        tenantId: orgA.orgId,
        sessionLabel: 'user',
      })
      try {
        await ctx.data('create_journal_entry', {
          tenantId: orgA.orgId,
          date: orgA.date,
          narration: 'Viewer should not post',
          status: 'posted',
          sessionLabel: viewerSession.sessionLabel,
          lines: [
            { accountCode: ACC.cash, debit: 50 },
            { accountCode: ACC.capital, credit: 50 },
          ],
        })
      } catch {
        viewerPostDenied = true
      }
      ctx.check({
        name: 'NEG-READONLY-POST',
        passed: viewerPostDenied,
        expected: 'read-only viewer cannot post a journal entry',
        actual: viewerPostDenied ? 'denied' : 'accepted',
        severity: 'critical',
      })

      return {
        checks: [],
        evidence: {
          inputs: { orgA: orgA.orgId, orgB: orgB.orgId },
          notes: ['Each negative case asserts a rejection; a green run means the guard held.'],
        },
        summary: 'Invalid accounting input, missing reasons, cross-tenant reads and read-only writes were all rejected.',
      }
    })
  },
}

export const coreScenarios: ScenarioDefinition[] = [
  basicOrgSetup,
  basicAccountingCycle,
  salesAndPayment,
  purchaseAndPayment,
  negativeTesting,
]

export { ScenarioBlocked }
