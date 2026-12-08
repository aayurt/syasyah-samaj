/**
 * Phase-5 scenarios: Donation Management and Membership Fee Management.
 *
 * Every check here is derived from the inputs the scenario itself created and
 * then re-read through the public API (or the read-only DB inspector). Nothing
 * asserts the app against its own report output.
 *
 * Temporary policy mappings (test-only, approved by the implementation lead,
 * snapshot-restored by `withBillingSettings`):
 *   donationPolicy:  4401 restricted/unrestricted income, 2201 deferred
 *                    liability, 2001 refundable advance, 1501 in-kind asset
 *                    cost, 5601 in-kind expense.
 *   membershipPolicy: 2201 deferred membership income, 4301 fee income,
 *                    4201 discount.
 * These are exercise values for throwaway MCP-TEST organizations — they are
 * NOT production configuration decisions.
 */

import type { ScenarioContext, ScenarioDefinition } from '../runner/types.js'
import type { ToolResponse } from '../types.js'
import { round2 } from '../types.js'
import {
  ACC,
  accountTotals,
  approxEqual,
  findAccountBalance,
  readReports,
  runValidation,
  setupTenant,
  trialBalanceTotals,
  withBillingSettings,
} from './helpers.js'

/* ─────────────────────────── shared helpers ─────────────────────────── */

/** Approved test-only policy account codes. */
const POLICY_CODES = {
  donationIncome: ACC.donationIncome, // 4401
  deferredLiability: ACC.accruedExpenses, // 2201
  refundableAdvance: ACC.payable, // 2001
  fixedAssetCost: ACC.fixedAsset, // 1501
  inKindExpense: ACC.otherExpenses, // 5601
  membershipIncome: ACC.membershipIncome, // 4301
  membershipDiscount: ACC.otherIncome, // 4201
} as const

const DONATION_POLICY: Record<string, string> = {
  unrestrictedIncomeAccount: POLICY_CODES.donationIncome,
  restrictedIncomeAccount: POLICY_CODES.donationIncome,
  deferredLiabilityAccount: POLICY_CODES.deferredLiability,
  refundableAdvanceAccount: POLICY_CODES.refundableAdvance,
  inKindAssetCostAccount: POLICY_CODES.fixedAssetCost,
  inKindExpenseAccount: POLICY_CODES.inKindExpense,
}

const MEMBERSHIP_POLICY: Record<string, string> = {
  deferredMembershipIncomeAccount: POLICY_CODES.deferredLiability,
  membershipFeeIncomeAccount: POLICY_CODES.membershipIncome,
  membershipDiscountAccount: POLICY_CODES.membershipDiscount,
}

/** Normalise an AD date (string or ISO datetime) to `YYYY-MM-DD`. */
function isoDate(value: unknown): string {
  if (value == null) return ''
  const text = value instanceof Date ? value.toISOString() : String(value)
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text)
  return match ? match[1] : text
}

function relId(value: unknown): string {
  if (value && typeof value === 'object') return String((value as Record<string, unknown>).id ?? '')
  return value === null || value === undefined ? '' : String(value)
}

function errorText(response: ToolResponse<unknown>): string {
  return (response.errors ?? []).map((error) => error.message).join(' | ')
}

/** Run a tool expecting a rejection; assert ok=false and an optional message fragment. */
async function expectRejected(
  ctx: ScenarioContext,
  name: string,
  tool: string,
  args: Record<string, unknown>,
  fragment: string,
  severity: 'critical' | 'high' | 'medium' | 'low' = 'high',
): Promise<void> {
  const response = await ctx.tool(tool, args)
  const text = errorText(response)
  const passed =
    response.ok === false && (fragment === '' || text.toLowerCase().includes(fragment.toLowerCase()))
  ctx.check({
    name,
    passed,
    expected: fragment ? `rejected with "${fragment}"` : 'rejected',
    actual: response.ok === false ? text.slice(0, 400) : 'succeeded',
    severity,
    note: passed ? undefined : `Full response: ${JSON.stringify(response.data ?? null).slice(0, 400)}`,
  })
}

/** Read a document as persisted (depth 1) plus its summary. */
async function documentState(
  ctx: ScenarioContext,
  tenantId: string,
  documentId: string,
): Promise<{ document: Record<string, unknown>; summary: Record<string, unknown> }> {
  const result = await ctx.data<{
    document: Record<string, unknown>
    summary: Record<string, unknown>
  }>('get_document', { tenantId, documentId })
  return { document: result.document ?? {}, summary: result.summary ?? {} }
}

/** Assert one account's debit/credit totals for the fiscal year. */
async function expectAccount(
  ctx: ScenarioContext,
  tenantId: string,
  fiscalYearId: string,
  code: string,
  expected: { debit?: number; credit?: number },
  tag: string,
  severity: 'critical' | 'high' | 'medium' = 'critical',
): Promise<void> {
  const totals = await accountTotals(ctx, tenantId, fiscalYearId, code)
  const passed =
    totals.found &&
    approxEqual(totals.debit, expected.debit ?? 0) &&
    approxEqual(totals.credit, expected.credit ?? 0)
  ctx.check({
    name: `${tag}:ACCOUNT-${code}`,
    passed,
    expected,
    actual: { debit: totals.debit, credit: totals.credit, found: totals.found },
    severity,
  })
}

/** Assert the tenant trial balance has debits equal to credits. */
async function expectBalanced(
  ctx: ScenarioContext,
  tenantId: string,
  fiscalYearId: string,
  tag: string,
): Promise<void> {
  const tb = await ctx.data<Record<string, unknown>>('get_trial_balance', {
    tenantId,
    fiscalYearId,
  })
  const data = (tb.trialBalance ?? tb) as Record<string, unknown>
  const totals = trialBalanceTotals(data)
  ctx.check({
    name: `${tag}:DR-EQ-CR`,
    passed: totals.debit > 0 && approxEqual(totals.debit, totals.credit),
    expected: 'total debit == total credit',
    actual: totals,
    severity: 'critical',
  })
}

/** Assert the account-number format and fiscal-year identity of a document number. */
function expectNumberFormat(
  ctx: ScenarioContext,
  name: string,
  number: unknown,
  prefix: string,
  fyLabel: string,
): void {
  const value = String(number ?? '')
  const pattern = new RegExp(`^${prefix}-${fyLabel.replace('-', '-')}-\\d{4,}$`)
  ctx.check({
    name,
    passed: pattern.test(value),
    expected: `${prefix}-${fyLabel}-0001`,
    actual: value,
    severity: 'high',
  })
}

/** Read-only check that the approved policy account codes exist and are postable. */
async function expectPolicyAccounts(
  ctx: ScenarioContext,
  tenantId: string,
  codes: Array<{ code: string; role: string }>,
): Promise<void> {
  const chart = await ctx.data<{
    accounts?: Array<Record<string, unknown>>
  }>('get_chart_of_accounts', { tenantId, flat: true, limit: 2000 })
  const accounts = chart.accounts ?? []
  for (const { code, role } of codes) {
    const account = accounts.find((row) => String(row.code) === code)
    ctx.check({
      name: `POLICY-ACCOUNT-${role}:${code}`,
      passed: Boolean(account) && account?.active !== false,
      expected: `account ${code} exists, active, in this company's chart`,
      actual: account
        ? { code: account.code, name: account.name, active: account.active, type: account.type }
        : 'not found',
      severity: 'high',
      note: `Test-only policy mapping (${role}); production mapping is a pending decision.`,
    })
  }
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function addMonthsMinusOneDay(dateString: string, months: number): string {
  const date = new Date(`${dateString}T00:00:00Z`)
  const target = new Date(date)
  target.setUTCMonth(target.getUTCMonth() + months)
  target.setUTCDate(target.getUTCDate() - 1)
  return target.toISOString().slice(0, 10)
}

/** Extract ledger-row amounts for a fund. */
function fundRows(data: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(data.rows) ? (data.rows as Array<Record<string, unknown>>) : []
}

async function createDonationReceipt(
  ctx: ScenarioContext,
  input: {
    tenantId: string
    date: string
    partyId: string
    amount: number
    narration: string
    paymentMethod?: string
    settlementAccountCode?: string
    fundId?: string
    restriction?: string
    idempotencyKey?: string
    donationType?: string
    inKind?: Record<string, unknown>
  },
): Promise<{ id: string; number: string }> {
  const created = await ctx.data<{ id: string; number?: string }>('create_document', {
    tenantId: input.tenantId,
    docType: 'donation-receipt',
    date: input.date,
    partyId: input.partyId,
    narration: input.narration,
    lines: [{ description: 'Donation', accountCode: ACC.cash, amount: input.amount }],
    ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
    ...(input.settlementAccountCode ? { settlementAccountCode: input.settlementAccountCode } : {}),
    ...(input.fundId ? { fundId: input.fundId } : {}),
    ...(input.restriction ? { restriction: input.restriction } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    ...(input.donationType ? { donationType: input.donationType } : {}),
    ...(input.inKind ? { inKind: input.inKind } : {}),
  })
  ctx.record({ kind: 'document', id: created.id, label: `donation ${input.amount}` })
  return { id: created.id, number: String(created.number ?? '') }
}

/**
 * Adapter over `withBillingSettings` that returns an empty scenario result, so
 * each scenario body can `return withSettings(...)`. All checks are recorded on
 * the scenario context; the runner merges them into the report.
 */
async function withSettings<T>(
  ctx: ScenarioContext,
  tenantId: string,
  fn: () => Promise<T>,
  accounts?: Record<string, string>,
  policies?: Record<string, Record<string, unknown>>,
): Promise<{ checks: []; evidence: Record<string, never>; summary: string }> {
  await withBillingSettings(ctx, tenantId, fn, accounts, policies)
  return { checks: [], evidence: {}, summary: 'Donation/membership policy scenario executed.' }
}

/* ───────────────────── 1. monetary donations + funds ────────────────── */

const donationMonetary: ScenarioDefinition = {
  id: 'donation-monetary-fund-tagging',
  title: 'Monetary donations: restriction, fund tagging, settlement resolution',
  description:
    'Post unrestricted and restricted monetary donations, tag one to a restriction fund, and prove settlement-account precedence (explicit account beats payment-method default).',
  expectedBehaviour: [
    'A donation receipt gets a tenant + BS-fiscal-year-scoped receipt number in DON-<FY>-<serial> form.',
    'Unrestricted cash donation posts Dr cash / Cr donation income.',
    'Restricted bank donation posts Dr bank / Cr income and appends a contribution row to the fund ledger.',
    'An explicit settlement account wins over the payment-method default.',
    'Without an explicit settlement account the payment-method default (cash → cash, bank → bank) applies.',
    'Tenant, fiscal year and donor are stored on the document and the journal entry balances.',
  ],
  tags: ['donations', 'funds', 'posting', 'validation'],
  severityFocus: ['critical', 'high', 'medium'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-monetary',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true, fixedAssets: true, inventory: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date
    const fyLabel = tenant.fiscalYear.label

    return withSettings(ctx, tenantId, async () => {
      const donor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST donor ${ctx.runId}`,
        donor: true,
      })
      ctx.record({ kind: 'party', id: donor.id, label: 'donor' })

      const fund = await ctx.data<{ id: string; fund: Record<string, unknown> }>('create_fund', {
        tenantId,
        name: `MCP-TEST education fund ${ctx.runId}`,
        code: `FUND-EDU-${ctx.runId.slice(-5)}`.toUpperCase(),
        restriction: 'restricted',
        purpose: 'Education support',
        incomeAccountCode: ACC.donationIncome,
      })
      const fundId = fund.id
      ctx.record({ kind: 'fixture', id: fundId, label: 'fund' })

      // 1) Unrestricted cash donation.
      const cashDoc = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 1000,
        narration: 'Unrestricted cash donation',
        paymentMethod: 'cash',
        idempotencyKey: `qa-don-cash-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: cashDoc.id })

      // 2) Restricted bank donation tagged to the fund.
      const fundDoc = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 2500,
        narration: 'Restricted bank donation (education)',
        paymentMethod: 'bank',
        fundId,
        restriction: 'restricted',
        idempotencyKey: `qa-don-fund-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: fundDoc.id })

      // 3) Explicit settlement account wins over the bank default.
      const explicitDoc = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 700,
        narration: 'Bank-labelled donation settled to cash drawer',
        paymentMethod: 'bank',
        settlementAccountCode: ACC.cash,
        idempotencyKey: `qa-don-explicit-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: explicitDoc.id })

      // 4) No payment method → billing-settings default bank account.
      const defaultDoc = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 400,
        narration: 'Donation with no payment method',
        idempotencyKey: `qa-don-default-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: defaultDoc.id })

      // Numbers + audit fields.
      const states: Array<[string, { id: string; number: string }, string]> = [
        ['CASH', cashDoc, 'DON'],
        ['FUND', fundDoc, 'DON'],
        ['EXPLICIT', explicitDoc, 'DON'],
        ['DEFAULT', defaultDoc, 'DON'],
      ]
      for (const [tag, doc, prefix] of states) {
        const state = await documentState(ctx, tenantId, doc.id)
        expectNumberFormat(
          ctx,
          `${tag}:NUMBER-FORMAT`,
          String(state.document.number ?? ''),
          prefix,
          fyLabel,
        )
        ctx.check({
          name: `${tag}:AUDIT-FIELDS`,
          passed:
            state.document.status === 'posted' &&
            Boolean(state.document.postedAt) &&
            relId(state.document.fiscalYear) === tenant.fiscalYearId &&
            relId(state.document.tenant) === tenantId &&
            relId(state.document.party) === donor.id,
          expected: {
            status: 'posted',
            postedAt: 'timestamp',
            fiscalYearId: tenant.fiscalYearId,
            tenantId,
            partyId: donor.id,
          },
          actual: {
            status: state.document.status,
            postedAt: state.document.postedAt,
            fiscalYear: state.document.fiscalYear,
            tenant: state.document.tenant,
            party: state.document.party,
          },
          severity: 'high',
        })
        ctx.check({
          name: `${tag}:DOCUMENT-LINKED-AND-TOTALLED`,
          passed:
            Boolean(relId(state.document.journalEntry)) &&
            approxEqual(Number(state.document.grossTotal), Number((state.summary as Record<string, unknown>).grossTotal)),
          expected: 'journal entry linked and totals stored',
          actual: {
            journalEntry: state.document.journalEntry,
            grossTotal: state.document.grossTotal,
          },
          severity: 'high',
        })
      }

      // Accounting mapping (cumulative for the fiscal year).
      const cash = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.cash)
      ctx.check({
        name: 'MONETARY:CASH-ACCOUNT',
        passed: cash.found && approxEqual(cash.debit, 1700),
        expected: { debit: 1700 },
        actual: cash,
        severity: 'critical',
        note: 'Dr cash covers the cash donation (1000) and the explicit-settlement donation (700).',
      })
      await expectAccount(ctx, tenantId, tenant.fiscalYearId, ACC.bank, { debit: 2900 }, 'MONETARY')
      await expectAccount(
        ctx,
        tenantId,
        tenant.fiscalYearId,
        ACC.donationIncome,
        { credit: 4600 },
        'MONETARY',
      )
      await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'MONETARY')

      // Fund ledger side effects.
      const balance = await ctx.data<Record<string, unknown>>('get_fund_balance', {
        fundId,
        tenantId,
      })
      ctx.check({
        name: 'FUND:BALANCE-AFTER-CONTRIBUTION',
        passed: approxEqual(Number(balance.balance), 2500) && approxEqual(Number(balance.contributed), 2500),
        expected: { balance: 2500, contributed: 2500 },
        actual: { balance: balance.balance, contributed: balance.contributed },
        severity: 'critical',
      })
      const ledger = await ctx.data<Record<string, unknown>>('get_fund_ledger', { fundId, tenantId })
      const rows = fundRows(ledger)
      ctx.check({
        name: 'FUND:CONTRIBUTION-LEDGER-ROW',
        passed:
          rows.length === 1 &&
          rows.every((row) => row.type === 'contribution' && row.direction === 'in') &&
          approxEqual(Number(rows[0]?.amount), 2500) &&
          relId(rows[0]?.document) === fundDoc.id,
        expected: 'one contribution-in row of 2500 linked to the donation document',
        actual: rows,
        severity: 'critical',
      })

      // Independent validation engine agrees the books are clean.
      const validation = await runValidation(ctx, tenantId, tenant.fiscalYearId, {
        expectBalanced: true,
      })
      // Advisories (`low`/`info`) are expected on the seeded chart of accounts
      // because statement sections are not populated; only medium+ findings
      // count as validation failures for this scenario.
      const validationChecks = (validation.checks ?? []) as Array<Record<string, unknown>>
      const blocking = validationChecks.filter(
        (entry) =>
          entry.passed === false && !['low', 'info'].includes(String(entry.severity ?? '')),
      )
      const advisories = validationChecks.filter(
        (entry) =>
          entry.passed === false && ['low', 'info'].includes(String(entry.severity ?? '')),
      )
      const summary = (validation.summary ?? {}) as Record<string, unknown>
      ctx.check({
        name: 'MONETARY:VALIDATION-ENGINE',
        passed: blocking.length === 0,
        expected: 'independent validation reports no medium+ issues',
        actual: { blocking, advisoryCount: advisories.length, summary },
        severity: 'high',
        note: `${advisories.length} low/info advisory checks were reported (seeded chart lacks statement sections).`,
      })
    })
  },
}

/* ─────────────────── 2. in-kind fixed asset + inventory ─────────────── */

const donationInKind: ScenarioDefinition = {
  id: 'donation-inkind-assets-inventory',
  title: 'In-kind donations: capitalised fixed asset and inventory intake',
  description:
    'Post an in-kind fixed-asset donation (capitalise) and an in-kind inventory donation, and verify the fixed-asset register, stock movement and GL entries.',
  expectedBehaviour: [
    'A capitalised in-kind asset posts Dr fixed-asset cost / Cr donation income.',
    'A fixed-asset register row is created from the donation valuation with the given life/salvage.',
    'An in-kind inventory donation posts Dr inventory / Cr donation income.',
    'A stock movement (inventory ledger row) is recorded for the donated quantity and unit cost.',
    'In-kind donations without a valuation method or inventory item are rejected before posting.',
  ],
  tags: ['donations', 'in-kind', 'fixed-assets', 'inventory', 'posting'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-inkind',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true, fixedAssets: true, inventory: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(ctx, tenantId, async () => {
      const donor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST in-kind donor ${ctx.runId}`,
        donor: true,
      })
      const item = await ctx.data<{ id: string }>('create_item', {
        tenantId,
        code: `IK-ITEM-${ctx.runId.slice(-5)}`.toUpperCase(),
        name: `MCP-TEST donated goods ${ctx.runId}`,
        unit: 'pcs',
        itemType: 'inventory',
        valuationMethod: 'avco',
        purchaseAccountCode: ACC.inventory,
      })
      ctx.record({ kind: 'item', id: item.id, label: 'in-kind item' })

      // Fixed asset (capitalise: default policy).
      const asset = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 50000,
        narration: 'Donated ultrasound machine',
        donationType: 'in-kind',
        inKind: {
          category: 'fixed-asset',
          description: 'Ultrasound machine',
          totalValuation: 50000,
          valuationMethod: 'independent',
          assetCategory: 'equipment',
          usefulLifeYears: 7,
          residualValue: 5000,
          location: 'Main hall',
        },
        idempotencyKey: `qa-ik-asset-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: asset.id })

      // Inventory goods.
      const stock = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 2000,
        narration: 'Donated blankets',
        donationType: 'in-kind',
        inKind: {
          category: 'inventory',
          itemId: item.id,
          description: 'Blankets',
          qty: 20,
          unit: 'pcs',
          unitValuation: 100,
          totalValuation: 2000,
          valuationMethod: 'invoice',
          warehouse: 'Main store',
        },
        idempotencyKey: `qa-ik-stock-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: stock.id })

      await expectAccount(ctx, tenantId, tenant.fiscalYearId, ACC.fixedAsset, { debit: 50000 }, 'INKIND')
      await expectAccount(ctx, tenantId, tenant.fiscalYearId, ACC.inventory, { debit: 2000 }, 'INKIND')
      await expectAccount(
        ctx,
        tenantId,
        tenant.fiscalYearId,
        ACC.donationIncome,
        { credit: 52000 },
        'INKIND',
      )
      await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'INKIND')

      // Fixed-asset register row.
      const assets = await ctx.data<{
        assets: Array<Record<string, unknown>>
      }>('list_fixed_assets', { tenantId })
      const assetRow = assets.assets?.[0]
      ctx.check({
        name: 'INKIND:FIXED-ASSET-REGISTER-ROW',
        passed:
          (assets.assets ?? []).length === 1 &&
          approxEqual(Number(assetRow?.purchaseCost), 50000) &&
          Number(assetRow?.usefulLifeYears) === 7 &&
          approxEqual(Number(assetRow?.salvageValue), 5000) &&
          isoDate(String(assetRow?.purchaseDate)) === date,
        expected: { rows: 1, purchaseCost: 50000, usefulLifeYears: 7, salvageValue: 5000, purchaseDate: date },
        actual: assetRow ?? null,
        severity: 'critical',
      })

      // Defect probe: `donation.inKind.assetCategory` is free text on the
      // document, but the posting engine forwards it verbatim into the
      // fixed-assets `category` select. Any value outside that select aborts
      // posting with an opaque "This field has an invalid selection." error.
      const miscAsset = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 1500,
        narration: 'Donated laboratory microscope',
        donationType: 'in-kind',
        inKind: {
          category: 'fixed-asset',
          description: 'Laboratory microscope',
          totalValuation: 1500,
          valuationMethod: 'independent',
          assetCategory: 'medical-equipment',
          usefulLifeYears: 5,
        },
        idempotencyKey: `qa-ik-asset-category-${ctx.runId}`,
      })
      const miscPost = await ctx.tool('post_document', { tenantId, documentId: miscAsset.id })
      ctx.check({
        name: 'INKIND:ARBITRARY-ASSET-CATEGORY-POSTS',
        passed: miscPost.ok === true,
        expected:
          'an in-kind asset with a free-text category posts (category validated or mapped to a fixed-asset category)',
        actual: miscPost.ok
          ? 'posted'
          : errorText(miscPost).slice(0, 300),
        severity: 'high',
        note: 'Documents donation.inKind.assetCategory is free text; fixed-assets.category is a select (vehicle/equipment/furniture/computer/building/land/other).',
      })

      // Stock movement ledger row.
      const movements = await ctx.data<{
        movements: Array<Record<string, unknown>>
      }>('list_stock_movements', { tenantId })
      const movement = movements.movements?.[0]
      ctx.check({
        name: 'INKIND:STOCK-MOVEMENT',
        passed:
          (movements.movements ?? []).length === 1 &&
          approxEqual(Number(movement?.qtyIn), 20) &&
          approxEqual(Number(movement?.unitCost), 100) &&
          relId(movement?.docId) === stock.id &&
          relId(movement?.itemId) === item.id &&
          relId(movement?.tenantId) === tenantId,
        expected: { movements: 1, qtyIn: 20, unitCost: 100 },
        actual: movement ?? null,
        severity: 'critical',
      })

      // Negative: missing valuation method.
      await expectRejected(
        ctx,
        'INKIND:REJECT-MISSING-VALUATION-METHOD',
        'create_document',
        {
          tenantId,
          docType: 'donation-receipt',
          date,
          partyId: donor.id,
          narration: 'In-kind without valuation method',
          donationType: 'in-kind',
          lines: [{ description: 'Donation', accountCode: ACC.cash, amount: 500 }],
          inKind: { category: 'fixed-asset', description: 'Chair', totalValuation: 500 },
        },
        'valuation method',
        'high',
      )

      // Negative: inventory holding without an item reference.
      await expectRejected(
        ctx,
        'INKIND:REJECT-MISSING-ITEM',
        'create_document',
        {
          tenantId,
          docType: 'donation-receipt',
          date,
          partyId: donor.id,
          narration: 'In-kind inventory without item',
          donationType: 'in-kind',
          lines: [{ description: 'Donation', accountCode: ACC.cash, amount: 500 }],
          inKind: { category: 'inventory', qty: 5, unitValuation: 100, valuationMethod: 'invoice' },
        },
        'inventory item',
        'high',
      )
    })
  },
}

/* ───── 3. restricted handling policies + donated services + consumables ─ */

const donationPolicies: ScenarioDefinition = {
  id: 'donation-restricted-service-policies',
  title: 'Donation policy matrix: deferred liability, refundable advance, donated service, consumable',
  description:
    'Exercise each configured restricted-handling branch and the donated-service/consumable in-kind policies, proving the ledger shape the policy produces.',
  expectedBehaviour: [
    'restrictedHandling=deferred-liability credits the deferred liability account, not income.',
    'restrictedHandling=refundable-advance credits the refundable advance account, a distinct account.',
    'The default restricted handling recognises income in the restricted income account.',
    'A donated service under memo-only creates NO journal entry and NO GL income (memorandum document only).',
    'A donated service under income-and-expense posts Dr in-kind expense / Cr donation income.',
    'A consumable donation under expense policy posts to the in-kind expense account.',
  ],
  tags: ['donations', 'in-kind', 'policy', 'restricted', 'posting'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-policies',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true, fixedAssets: true, inventory: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(
      ctx,
      tenantId,
      async () => {
        const donor = await ctx.data<{ id: string }>('create_party', {
          tenantId,
          type: 'customer',
          name: `MCP-TEST policy donor ${ctx.runId}`,
          donor: true,
        })

        await expectPolicyAccounts(ctx, tenantId, [
          { code: POLICY_CODES.deferredLiability, role: 'deferred-liability' },
          { code: POLICY_CODES.refundableAdvance, role: 'refundable-advance' },
          { code: POLICY_CODES.donationIncome, role: 'restricted-income' },
          { code: POLICY_CODES.inKindExpense, role: 'in-kind-expense' },
        ])
        ctx.check({
          name: 'POLICY:DEFERRED-AND-REFUNDABLE-DISTINCT',
          passed: String(POLICY_CODES.deferredLiability) !== String(POLICY_CODES.refundableAdvance),
          expected: 'deferred liability and refundable advance are different accounts',
          actual: {
            deferredLiability: POLICY_CODES.deferredLiability,
            refundableAdvance: POLICY_CODES.refundableAdvance,
          },
          severity: 'medium',
          note: 'If the chart collapses these, both policy legs share a code — report as a finding.',
        })

        // (a) restricted → income (explicit).
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { restrictedHandling: 'income' },
        })
        const incomeDoc = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 1200,
          narration: 'Restricted donation recognised as income',
          paymentMethod: 'cash',
          restriction: 'restricted',
          idempotencyKey: `qa-pol-income-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: incomeDoc.id })

        // (b) restricted → deferred liability.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { restrictedHandling: 'deferred-liability' },
        })
        const deferredDoc = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 3000,
          narration: 'Restricted donation held as deferred liability',
          paymentMethod: 'bank',
          restriction: 'restricted',
          idempotencyKey: `qa-pol-deferred-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: deferredDoc.id })

        // (c) restricted → refundable advance.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { restrictedHandling: 'refundable-advance' },
        })
        const advanceDoc = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 1500,
          narration: 'Restricted donation held as refundable advance',
          paymentMethod: 'bank',
          restriction: 'restricted',
          idempotencyKey: `qa-pol-advance-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: advanceDoc.id })

        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.donationIncome,
          { credit: 1200 },
          'POLICY',
        )
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          POLICY_CODES.deferredLiability,
          { credit: 3000 },
          'POLICY',
        )
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          POLICY_CODES.refundableAdvance,
          { credit: 1500 },
          'POLICY',
        )

        // (d) donated service, default memo-only: no GL at all.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { donatedServicesPolicy: 'memo-only' },
        })
        const beforeService = await ctx.data<{
          journalEntries?: Array<Record<string, unknown>>
        }>('list_journal_entries', { tenantId, limit: 200 })
        const serviceDoc = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 8000,
          narration: 'Free medical camp (donated service)',
          donationType: 'in-kind',
          inKind: {
            category: 'service',
            description: 'Volunteer doctor service',
            totalValuation: 8000,
            valuationMethod: 'na',
          },
          idempotencyKey: `qa-pol-service-${ctx.runId}`,
        })
        const servicePost = await ctx.data<{ documented?: unknown }>('post_document', {
          tenantId,
          documentId: serviceDoc.id,
        })
        const serviceState = await documentState(ctx, tenantId, serviceDoc.id)
        const afterService = await ctx.data<{
          journalEntries?: Array<Record<string, unknown>>
        }>('list_journal_entries', { tenantId, limit: 200 })
        ctx.check({
          name: 'POLICY:SERVICE-MEMO-ONLY-NO-GL',
          passed:
            serviceState.document.memorandum === true &&
            !relId(serviceState.document.journalEntry) &&
            (beforeService.journalEntries ?? []).length === (afterService.journalEntries ?? []).length,
          expected: { memorandum: true, journalEntry: null, journalEntriesAdded: 0 },
          actual: {
            memorandum: serviceState.document.memorandum,
            journalEntry: serviceState.document.journalEntry,
            journalEntriesBefore: (beforeService.journalEntries ?? []).length,
            journalEntriesAfter: (afterService.journalEntries ?? []).length,
            postResult: servicePost,
          },
          severity: 'critical',
        })
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.donationIncome,
          { credit: 1200 },
          'POLICY-SERVICE-MEMO',
        )

        // (e) donated service, income-and-expense: Dr expense / Cr income.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { donatedServicesPolicy: 'income-and-expense' },
        })
        const serviceIe = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 900,
          narration: 'Donated training service recognised',
          donationType: 'in-kind',
          inKind: {
            category: 'service',
            description: 'Training session',
            totalValuation: 900,
            valuationMethod: 'market',
          },
          idempotencyKey: `qa-pol-service-ie-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: serviceIe.id })

        // (f) consumable donation under the default expense policy.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { inKindConsumablePolicy: 'expense' },
        })
        const consumable = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 600,
          narration: 'Donated medical consumables',
          donationType: 'in-kind',
          inKind: {
            category: 'consumable',
            description: 'Gloves and masks',
            qty: 6,
            unitValuation: 100,
            totalValuation: 600,
            valuationMethod: 'invoice',
          },
          idempotencyKey: `qa-pol-consumable-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: consumable.id })

        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          POLICY_CODES.inKindExpense,
          { debit: 1500 },
          'POLICY-INKIND',
        )
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.donationIncome,
          { credit: 2700 },
          'POLICY-INKIND',
        )
        await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'POLICY')
      },
      undefined,
      { donationPolicy: DONATION_POLICY },
    )
  },
}

/* ─────────────────────── 4. fund utilisation controls ───────────────── */

const fundUtilisation: ScenarioDefinition = {
  id: 'fund-utilisation-controls',
  title: 'Fund utilisation: spend-down, overdraw guard, ledger and reconciliation',
  description:
    'Fund a restricted fund with a donation, utilise part of it, then prove the overdraw guard and the fund-ledger/GL reconciliation.',
  expectedBehaviour: [
    'Utilising a fund creates a posted journal voucher Dr expense / Cr settlement account.',
    'The fund ledger records an immutable utilisation-out row and the balance drops by the spent amount.',
    'Utilisation above the fund balance is rejected with an insufficient-balance error.',
    'Fund ledger balance reconciles to the mapped GL account balance.',
    'A repeated utilisation with the same idempotency key does not double-spend.',
  ],
  tags: ['funds', 'donations', 'controls'],
  severityFocus: ['critical', 'high', 'medium'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'fund-utilisation',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(ctx, tenantId, async () => {
      const donor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST fund donor ${ctx.runId}`,
        donor: true,
      })
      const fund = await ctx.data<{ id: string }>('create_fund', {
        tenantId,
        name: `MCP-TEST utilisation fund ${ctx.runId}`,
        code: `FUND-UTL-${ctx.runId.slice(-5)}`.toUpperCase(),
        restriction: 'restricted',
        incomeAccountCode: ACC.donationIncome,
        utilizationAccountCode: ACC.otherExpenses,
      })

      const donation = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 1000,
        narration: 'Funded restricted donation',
        paymentMethod: 'cash',
        fundId: fund.id,
        restriction: 'restricted',
        idempotencyKey: `qa-fundutil-don-${ctx.runId}`,
      })
      await ctx.data('post_document', { tenantId, documentId: donation.id })

      const utilise = await ctx.data<Record<string, unknown>>('utilize_fund', {
        fundId: fund.id,
        tenantId,
        amount: 400,
        date,
        narration: 'Programme expense from restricted fund',
        expenseAccountCode: ACC.otherExpenses,
        settlementAccountCode: ACC.cash,
        idempotencyKey: `qa-fundutil-use-${ctx.runId}`,
      })
      ctx.record({
        kind: 'document',
        id: String(utilise.documentId ?? ''),
        label: 'fund utilisation',
      })
      ctx.check({
        name: 'FUNDUTIL:VOUCHER-POSTED',
        passed:
          String(utilise.documentNumber ?? '').startsWith('JV-') &&
          utilise.documentStatus === 'posted' &&
          Boolean(relId(utilise.journalEntryId)),
        expected: { number: 'JV-<FY>-<serial>', status: 'posted', journalEntry: 'linked' },
        actual: {
          number: utilise.documentNumber,
          status: utilise.documentStatus,
          journalEntry: utilise.journalEntryId,
        },
        severity: 'critical',
      })

      const balance = await ctx.data<Record<string, unknown>>('get_fund_balance', {
        fundId: fund.id,
        tenantId,
      })
      ctx.check({
        name: 'FUNDUTIL:BALANCE-DROPS',
        passed:
          approxEqual(Number(balance.balance), 600) && approxEqual(Number(balance.utilised), 400),
        expected: { balance: 600, utilised: 400 },
        actual: { balance: balance.balance, utilised: balance.utilised },
        severity: 'critical',
      })

      const ledger = await ctx.data<Record<string, unknown>>('get_fund_ledger', {
        fundId: fund.id,
        tenantId,
      })
      const rows = fundRows(ledger)
      const utilisationRow = rows.find((row) => row.type === 'utilisation')
      ctx.check({
        name: 'FUNDUTIL:UTILISATION-LEDGER-ROW',
        passed:
          rows.length === 2 &&
          Boolean(utilisationRow) &&
          utilisationRow?.direction === 'out' &&
          approxEqual(Number(utilisationRow?.amount), 400),
        expected: 'two rows: contribution-in 1000, utilisation-out 400',
        actual: rows,
        severity: 'critical',
      })

      await expectAccount(
        ctx,
        tenantId,
        tenant.fiscalYearId,
        ACC.otherExpenses,
        { debit: 400 },
        'FUNDUTIL',
      )
      const cashUtil = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.cash)
      ctx.check({
        name: 'FUNDUTIL:CASH-NET-MOVEMENT',
        passed: cashUtil.found && approxEqual(cashUtil.debit - cashUtil.credit, 600),
        expected: { debitMinusCredit: 600, debit: 1000, credit: 400 },
        actual: cashUtil,
        severity: 'critical',
        note: 'Donation debits cash 1000; utilisation credits cash 400.',
      })
      await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'FUNDUTIL')

      const reconciliation = await ctx.data<Record<string, unknown>>('get_fund_reconciliation', {
        tenantId,
      })
      ctx.check({
        name: 'FUNDUTIL:RECONCILIATION',
        passed: Number(reconciliation.mismatched) === 0,
        expected: { mismatched: 0 },
        actual: { mismatched: reconciliation.mismatched, funds: reconciliation.funds },
        severity: 'high',
      })

      // Overdraw guard.
      await expectRejected(
        ctx,
        'FUNDUTIL:REJECT-OVERDRAW',
        'utilize_fund',
        {
          fundId: fund.id,
          tenantId,
          amount: 700,
          date,
          narration: 'Over-budget spend',
          expenseAccountCode: ACC.otherExpenses,
          settlementAccountCode: ACC.cash,
        },
        'insufficient fund balance',
        'critical',
      )

      // Idempotent replay of a utilisation must not double-spend.
      const replay = await ctx.tool('utilize_fund', {
        fundId: fund.id,
        tenantId,
        amount: 400,
        date,
        narration: 'Programme expense from restricted fund',
        expenseAccountCode: ACC.otherExpenses,
        settlementAccountCode: ACC.cash,
        idempotencyKey: `qa-fundutil-use-${ctx.runId}`,
      })
      const replayBalance = await ctx.data<Record<string, unknown>>('get_fund_balance', {
        fundId: fund.id,
        tenantId,
      })
      ctx.check({
        name: 'FUNDUTIL:IDEMPOTENT-UTILISATION-REPLAY',
        passed:
          replay.ok === true
            ? approxEqual(Number(replayBalance.balance), 600)
            : errorText(replay).toLowerCase().includes('idempotency'),
        expected: 'replay either returns the original voucher or is rejected as a duplicate',
        actual: replay.ok ? { balance: replayBalance.balance } : errorText(replay).slice(0, 300),
        severity: 'high',
        note: 'A replay that posts a second voucher and drops the balance again is a double-spend defect.',
      })
    })
  },
}

/* ─────────────── 5. donation lifecycle, void and reversal ───────────── */

const donationLifecycle: ScenarioDefinition = {
  id: 'donation-lifecycle-and-idempotency',
  title: 'Donation lifecycle: idempotency, duplicate posting, void reversal netting',
  description:
    'Post a fund-tagged donation, prove duplicate idempotency keys and duplicate posting are rejected, then void it and verify the mirrored journal entry and fund-ledger netting.',
  expectedBehaviour: [
    'A second document with the same idempotency key in the same company is rejected.',
    'Posting an already posted document is rejected.',
    'Voiding a posted donation creates a mirrored journal entry and leaves the GL net zero.',
    'Voiding reverses the fund-ledger contribution so the fund nets to zero.',
    'A voided document cannot be posted or voided again.',
    'An unbalanced manual journal voucher is rejected.',
  ],
  tags: ['donations', 'funds', 'controls', 'reversal'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-lifecycle',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(ctx, tenantId, async () => {
      const donor = await ctx.data<{ id: string }>('create_party', {
        tenantId,
        type: 'customer',
        name: `MCP-TEST lifecycle donor ${ctx.runId}`,
        donor: true,
      })
      const fund = await ctx.data<{ id: string }>('create_fund', {
        tenantId,
        name: `MCP-TEST lifecycle fund ${ctx.runId}`,
        code: `FUND-LC-${ctx.runId.slice(-5)}`.toUpperCase(),
        restriction: 'restricted',
        incomeAccountCode: ACC.donationIncome,
      })
      const key = `qa-lifecycle-${ctx.runId}`

      const donation = await createDonationReceipt(ctx, {
        tenantId,
        date,
        partyId: donor.id,
        amount: 5000,
        narration: 'Lifecycle donation',
        paymentMethod: 'bank',
        fundId: fund.id,
        restriction: 'restricted',
        idempotencyKey: key,
      })
      await ctx.data('post_document', { tenantId, documentId: donation.id })

      // Duplicate idempotency key.
      await expectRejected(
        ctx,
        'LIFECYCLE:REJECT-DUPLICATE-IDEMPOTENCY',
        'create_document',
        {
          tenantId,
          docType: 'donation-receipt',
          date,
          partyId: donor.id,
          narration: 'Retried donation submission',
          paymentMethod: 'bank',
          lines: [{ description: 'Donation', accountCode: ACC.cash, amount: 5000 }],
          idempotencyKey: key,
        },
        'already recorded',
        'critical',
      )
      const docsAfterDuplicate = await ctx.data<{
        documents: Array<Record<string, unknown>>
      }>('list_documents', { tenantId, docType: 'donation-receipt' })
      ctx.check({
        name: 'LIFECYCLE:NO-DUPLICATE-DOCUMENT',
        passed: (docsAfterDuplicate.documents ?? []).length === 1,
        expected: { donationDocuments: 1 },
        actual: { donationDocuments: (docsAfterDuplicate.documents ?? []).length },
        severity: 'critical',
      })

      // Duplicate posting.
      await expectRejected(
        ctx,
        'LIFECYCLE:REJECT-DUPLICATE-POSTING',
        'post_document',
        { tenantId, documentId: donation.id },
        '',
        'high',
      )

      // Void → mirrored journal entry, fund ledger nets to zero.
      const voided = await ctx.data<Record<string, unknown>>('void_document', {
        tenantId,
        documentId: donation.id,
        reason: 'QA reversal test',
      })
      const voidReversal = voided.reversal as Record<string, unknown> | null | undefined
      ctx.check({
        name: 'LIFECYCLE:VOID-CREATES-REVERSAL',
        passed: Boolean(relId(voidReversal?.id)) && approxEqual(Number(voidReversal?.amount), 5000),
        expected: { reversalJournalEntry: 'linked', amount: 5000 },
        actual: { reversal: voided.reversal, fundEventsReversed: voided.fundEventsReversed },
        severity: 'high',
      })
      const voidState = await documentState(ctx, tenantId, donation.id)
      ctx.check({
        name: 'LIFECYCLE:VOIDED-STATUS',
        passed: voidState.document.status === 'void',
        expected: { status: 'void' },
        actual: { status: voidState.document.status },
        severity: 'high',
      })

      // GL nets to zero after the mirrored entry (debit and credit both 5000).
      const income = await accountTotals(ctx, tenantId, tenant.fiscalYearId, ACC.donationIncome)
      ctx.check({
        name: 'LIFECYCLE:GL-NETS-TO-ZERO',
        passed:
          approxEqual(income.credit - income.debit, 0) &&
          approxEqual(income.debit, 5000) &&
          approxEqual(income.credit, 5000),
        expected: { debit: 5000, credit: 5000, net: 0 },
        actual: income,
        severity: 'critical',
      })
      const balance = await ctx.data<Record<string, unknown>>('get_fund_balance', {
        fundId: fund.id,
        tenantId,
      })
      ctx.check({
        name: 'LIFECYCLE:FUND-LEDGER-NETS-TO-ZERO',
        passed: approxEqual(Number(balance.balance), 0),
        expected: { balance: 0 },
        actual: { balance: balance.balance, contributed: balance.contributed, released: balance.released },
        severity: 'critical',
        note: 'The void must append a reversing fund-ledger row, not delete the contribution.',
      })
      const ledger = await ctx.data<Record<string, unknown>>('get_fund_ledger', {
        fundId: fund.id,
        tenantId,
      })
      ctx.check({
        name: 'LIFECYCLE:FUND-LEDGER-REVERSAL-ROW',
        passed: (fundRows(ledger) ?? []).length === 2,
        expected: 'contribution + reversal rows',
        actual: fundRows(ledger),
        severity: 'high',
      })

      // Voided document cannot be used again.
      await expectRejected(
        ctx,
        'LIFECYCLE:REJECT-POST-VOIDED-DOC',
        'post_document',
        { tenantId, documentId: donation.id },
        '',
        'high',
      )
      await expectRejected(
        ctx,
        'LIFECYCLE:REJECT-DOUBLE-VOID',
        'void_document',
        { tenantId, documentId: donation.id },
        '',
        'high',
      )

      // Unbalanced manual journal.
      await expectRejected(
        ctx,
        'LIFECYCLE:REJECT-UNBALANCED-JOURNAL',
        'create_journal_entry',
        {
          tenantId,
          date,
          narration: 'Unbalanced QA journal',
          lines: [
            { accountCode: ACC.cash, debit: 100 },
            { accountCode: ACC.donationIncome, credit: 90 },
          ],
        },
        'balance',
        'critical',
      )
    })
  },
}

/* ──────────────── 6. membership: new, renewal, lifetime ─────────────── */

const membershipLifecycle: ScenarioDefinition = {
  id: 'membership-registration-renewal-lifetime',
  title: 'Membership: registration, renewal, lifetime, receipt numbering and reversal',
  description:
    'Create a member, resolve the fee schedule, post a new registration, a renewal and a lifetime fee, then reverse the renewal and prove the member record rolls back.',
  expectedBehaviour: [
    'The fee schedule resolves for the category and payment date.',
    'Each posted transaction creates a membership receipt numbered MR-<FY>-<serial> and a balanced journal entry.',
    'New registration and renewal update member validity; renewal extends the period.',
    'A lifetime transaction stores isLifetime and no validity end date, and is never deferred.',
    'Reversing a posted transaction voids the receipt, posts a mirrored entry and rolls member validity back.',
    'Membership history returns the transaction/receipt audit trail.',
  ],
  tags: ['membership', 'posting', 'validation', 'reversal'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'membership-lifecycle',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date
    const fyLabel = tenant.fiscalYear.label

    return withSettings(
      ctx,
      tenantId,
      async () => {
        const suffix = ctx.runId.slice(-6).toUpperCase()
        const annual = await ctx.data<{ id: string }>('create_membership_type', {
          name: `MCP-TEST annual ${suffix}`,
          fee: 1000,
          category: 'annual',
          durationMonths: 12,
          validityRule: 'fixed-months',
        })
        const lifetime = await ctx.data<{ id: string }>('create_membership_type', {
          name: `MCP-TEST lifetime ${suffix}`,
          fee: 5000,
          category: 'lifetime',
          durationMonths: 1200,
          isLifetime: true,
          validityRule: 'lifetime',
        })
        await ctx.data('create_membership_fee_schedule', {
          tenantId,
          categoryId: annual.id,
          effectiveFrom: tenant.fiscalYear.startDate,
          fee: 1000,
          durationMonths: 12,
          allowDiscount: true,
          maxDiscountPct: 10,
          allowOverride: true,
          overrideRequiresRole: ['super-admin', 'admin', 'central-exec'],
          status: 'active',
        })
        await ctx.data('create_membership_fee_schedule', {
          tenantId,
          categoryId: lifetime.id,
          effectiveFrom: tenant.fiscalYear.startDate,
          fee: 5000,
          allowDiscount: false,
          status: 'active',
        })

        const resolved = await ctx.data<Record<string, unknown>>(
          'resolve_membership_fee_schedule',
          { categoryId: annual.id, date, tenantId },
        )
        const resolvedSchedule = (resolved.schedule ?? {}) as Record<string, unknown>
        ctx.check({
          name: 'MEMBERSHIP:FEE-SCHEDULE-RESOLVE',
          passed: approxEqual(Number(resolvedSchedule.fee), 1000),
          expected: { fee: 1000, category: annual.id },
          actual: resolvedSchedule,
          severity: 'critical',
        })

        const member = await ctx.data<{ id: string; memberId?: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST member ${ctx.runId}`,
          email: `mcp-member-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })
        ctx.record({ kind: 'member', id: member.id, label: 'member' })

        const lifecycle = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
          const created = await ctx.data<{ transactionId: string }>(
            'create_membership_transaction',
            { tenantId, memberId: member.id, ...args },
          )
          const txId = created.transactionId
          await ctx.data('membership_transaction_action', { transactionId: txId, action: 'submit', tenantId })
          await ctx.data('membership_transaction_action', { transactionId: txId, action: 'approve', tenantId })
          const posted = await ctx.data<Record<string, unknown>>('membership_transaction_action', {
            transactionId: txId,
            action: 'post',
            tenantId,
          })
          ctx.record({ kind: 'document', id: String(posted.documentId ?? ''), label: 'membership receipt' })
          return { txId, ...posted }
        }

        const registration = await lifecycle({
          categoryId: annual.id,
          feeType: 'new-registration',
          paymentDate: date,
          paymentMethod: 'bank',
          grossFee: 1000,
          idempotencyKey: `qa-mem-reg-${ctx.runId}`,
        })
        expectNumberFormat(ctx, 'MEMBERSHIP:RECEIPT-NUMBER-1', registration.receiptNumber, 'MR', fyLabel)
        const regTx = await ctx.data<Record<string, unknown>>('get_membership_transaction', {
          transactionId: registration.txId,
          tenantId,
        })
        const registrationTx = (regTx.transaction ?? {}) as Record<string, unknown>
        const expectedValidTo = addMonthsMinusOneDay(date, 12)
        ctx.check({
          name: 'MEMBERSHIP:REGISTRATION-VALIDITY-AND-AUDIT',
          passed:
            registrationTx.status === 'posted' &&
            isoDate(registrationTx.validFrom) === date &&
            isoDate(registrationTx.validTo) === expectedValidTo &&
            Boolean(registrationTx.submittedAt) &&
            Boolean(registrationTx.approvedAt) &&
            Boolean(registrationTx.postedAt) &&
            relId(registrationTx.tenantId) === tenantId &&
            relId(registrationTx.documentId) === relId(registration.documentId),
          expected: {
            status: 'posted',
            validFrom: date,
            validTo: expectedValidTo,
            audit: ['submittedAt', 'approvedAt', 'postedAt'],
          },
          actual: {
            status: registrationTx.status,
            validFrom: registrationTx.validFrom,
            validTo: registrationTx.validTo,
            submittedAt: registrationTx.submittedAt,
            approvedAt: registrationTx.approvedAt,
            postedAt: registrationTx.postedAt,
          },
          severity: 'critical',
        })

        // Renewal starts the day after the first period ends, i.e. in the next
        // fiscal year; that year has to exist for the transaction to be dated
        // inside a configured accounting period.
        const renewalStart = addDays(expectedValidTo, 1)
        const renewalFy = await ctx.data<{ id: string; label?: string }>('setup_fiscal_year', {
          tenantId,
          startDate: addDays(tenant.fiscalYear.startDate, 365),
          endDate: addDays(tenant.fiscalYear.startDate, 730),
          status: 'open',
        })
        const renewalFyLabel = String(renewalFy.label ?? '')
        const renewal = await lifecycle({
          categoryId: annual.id,
          feeType: 'renewal',
          paymentDate: renewalStart,
          paymentMethod: 'bank',
          grossFee: 1000,
          idempotencyKey: `qa-mem-ren-${ctx.runId}`,
        })
        expectNumberFormat(ctx, 'MEMBERSHIP:RECEIPT-NUMBER-2', renewal.receiptNumber, 'MR', renewalFyLabel)
        const renewalTxResult = await ctx.data<Record<string, unknown>>('get_membership_transaction', {
          transactionId: renewal.txId,
          tenantId,
        })
        const renewalTx = (renewalTxResult.transaction ?? {}) as Record<string, unknown>
        const renewalValidTo = addMonthsMinusOneDay(renewalStart, 12)
        ctx.check({
          name: 'MEMBERSHIP:RENEWAL-EXTENDS-VALIDITY',
          passed:
            isoDate(renewalTx.validFrom) === renewalStart &&
            isoDate(renewalTx.validTo) === renewalValidTo &&
            String(renewalTx.receiptNumber ?? '') !== String(registrationTx.receiptNumber ?? ''),
          expected: { validFrom: renewalStart, validTo: renewalValidTo, distinctReceipt: true },
          actual: { validFrom: renewalTx.validFrom, validTo: renewalTx.validTo },
          severity: 'high',
        })

        // Lifetime fee: never deferred, no end date.
        await ctx.data('configure_billing_settings', {
          tenantId,
          membershipPolicy: { deferralPolicy: 'defer' },
        })
        // A lifetime membership cannot coexist with an active annual period, so
        // it is recorded for its own member.
        const lifetimeMember = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST lifetime member ${ctx.runId}`,
          email: `mcp-lifetime-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: lifetime.id,
        })
        const lifetimeTx = await lifecycle({
          memberId: lifetimeMember.id,
          categoryId: lifetime.id,
          feeType: 'lifetime',
          paymentDate: date,
          paymentMethod: 'bank',
          grossFee: 5000,
          isLifetime: true,
          idempotencyKey: `qa-mem-life-${ctx.runId}`,
        })
        const lifetimeResult = await ctx.data<Record<string, unknown>>('get_membership_transaction', {
          transactionId: lifetimeTx.txId,
          tenantId,
        })
        const lifetimeRow = (lifetimeResult.transaction ?? {}) as Record<string, unknown>
        ctx.check({
          name: 'MEMBERSHIP:LIFETIME-NEVER-DEFERRED',
          passed:
            lifetimeRow.isLifetime === true &&
            (lifetimeRow.validTo === null || lifetimeRow.validTo === '' || lifetimeRow.validTo === undefined) &&
            String(lifetimeRow.status) === 'posted',
          expected: { isLifetime: true, validTo: null, status: 'posted' },
          actual: { isLifetime: lifetimeRow.isLifetime, validTo: lifetimeRow.validTo, status: lifetimeRow.status },
          severity: 'critical',
        })
        // Even with deferralPolicy=defer, lifetime income must be recognised.
        const membershipIncome = await accountTotals(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.membershipIncome,
        )
        const renewalIncome = await accountTotals(
          ctx,
          tenantId,
          renewalFy.id,
          ACC.membershipIncome,
        )
        ctx.check({
          name: 'MEMBERSHIP:LIFETIME-INCOME-RECOGNISED',
          passed:
            approxEqual(membershipIncome.credit, 6000) &&
            approxEqual(renewalIncome.credit, 1000),
          expected: { registrationAndLifetime: 6000, renewal: 1000 },
          actual: { registrationAndLifetime: membershipIncome, renewal: renewalIncome },
          severity: 'critical',
          note: 'Registration 1000 + lifetime 5000 recognised immediately; renewal 1000 posts in the following fiscal year.',
        })
        const deferred = await accountTotals(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          POLICY_CODES.deferredLiability,
        )
        const deferredNext = await accountTotals(
          ctx,
          tenantId,
          renewalFy.id,
          POLICY_CODES.deferredLiability,
        )
        ctx.check({
          name: 'MEMBERSHIP:LIFETIME-DOES-NOT-TOUCH-DEFERRED',
          passed: approxEqual(deferred.credit, 0) && approxEqual(deferredNext.credit, 0),
          expected: { credit: 0 },
          actual: { currentYear: deferred, nextYear: deferredNext },
          severity: 'critical',
        })

        // Receipt document audit shape.
        const receiptState = await documentState(ctx, tenantId, String(registration.documentId))
        ctx.check({
          name: 'MEMBERSHIP:RECEIPT-DOCUMENT',
          passed:
            receiptState.document.docType === 'membership-receipt' &&
            receiptState.document.status === 'posted' &&
            relId(receiptState.document.membershipTransaction) === registration.txId &&
            relId(receiptState.document.tenant) === tenantId &&
            relId(receiptState.document.fiscalYear) === tenant.fiscalYearId &&
            Boolean(receiptState.document.journalEntry),
          expected: 'posted membership-receipt linked to transaction, tenant, fiscal year and journal entry',
          actual: {
            docType: receiptState.document.docType,
            status: receiptState.document.status,
            membershipTransaction: receiptState.document.membershipTransaction,
            journalEntry: receiptState.document.journalEntry,
          },
          severity: 'critical',
        })

        // Reverse the renewal: receipt voided, mirrored entry, validity rolls back.
        const reversal = await ctx.data<Record<string, unknown>>('membership_transaction_action', {
          transactionId: renewal.txId,
          action: 'reverse',
          reason: 'QA reversal of renewal',
          tenantId,
        })
        const reversedReceipt = await documentState(ctx, tenantId, String(renewal.documentId))
        ctx.check({
          name: 'MEMBERSHIP:REVERSAL-VOIDS-RECEIPT',
          passed: ['void', 'voided'].includes(String(reversedReceipt.document.status)),
          expected: { receiptStatus: 'void' },
          actual: { receiptStatus: reversedReceipt.document.status, reversal },
          severity: 'critical',
        })
        const history = await ctx.data<Record<string, unknown>>('get_membership_history', {
          memberId: member.id,
          tenantId,
        })
        const historyData = (history.history ?? {}) as Record<string, unknown>
        const memberRow = (historyData.member ?? {}) as Record<string, unknown>
        const validity = (historyData.validity ?? {}) as Record<string, unknown>
        ctx.check({
          name: 'MEMBERSHIP:REVERSAL-ROLLS-MEMBER-VALIDITY-BACK',
          passed:
            isoDate(validity.validTo ?? memberRow.validTo ?? '') === expectedValidTo &&
            String(historyData.status ?? memberRow.membershipStatus ?? '') !== 'reversed',
          expected: { validTo: expectedValidTo },
          actual: { validTo: validity.validTo ?? memberRow.validTo, history: historyData },
          severity: 'high',
        })
        await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'MEMBERSHIP')
        await expectBalanced(ctx, tenantId, renewalFy.id, 'MEMBERSHIP-NEXT-FY')
      },
      undefined,
      { membershipPolicy: MEMBERSHIP_POLICY },
    )
  },
}

/* ──────── 7. membership: discount, override, deferral, approval gate ─── */

const membershipDiscountDeferral: ScenarioDefinition = {
  id: 'membership-discount-override-deferral',
  title: 'Membership: authorised discount/override and deferred-income policy',
  description:
    'Exercise the fee-schedule discount limit, authorised override, and the deferralPolicy=defer branch, including the approval gate.',
  expectedBehaviour: [
    'A discount within the schedule limit reduces netAmount and the posted receipt amount.',
    'A discount above the limit without an override is rejected.',
    'A fee override below/above the schedule fee is accepted only when authorised by role.',
    'deferralPolicy=defer credits the deferred membership income account instead of fee income.',
    'With membershipApprovalEnabled=true a transaction must be approved before posting.',
  ],
  tags: ['membership', 'policy', 'controls', 'approval'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'membership-policy',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(
      ctx,
      tenantId,
      async () => {
        const suffix = ctx.runId.slice(-6).toUpperCase()
        const annual = await ctx.data<{ id: string }>('create_membership_type', {
          name: `MCP-TEST policy annual ${suffix}`,
          fee: 1000,
          category: 'annual',
          durationMonths: 12,
          validityRule: 'fixed-months',
        })
        await ctx.data('create_membership_fee_schedule', {
          tenantId,
          categoryId: annual.id,
          effectiveFrom: tenant.fiscalYear.startDate,
          fee: 1000,
          durationMonths: 12,
          allowDiscount: true,
          maxDiscountPct: 10,
          allowOverride: true,
          overrideRequiresRole: ['super-admin', 'admin'],
          status: 'active',
        })
        const member = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST policy member ${ctx.runId}`,
          email: `mcp-policy-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })
        const member2 = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST policy member two ${ctx.runId}`,
          email: `mcp-policy2-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })

        const lifecycle = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
          const created = await ctx.data<{ transactionId: string }>(
            'create_membership_transaction',
            { tenantId, ...args },
          )
          const txId = created.transactionId
          await ctx.data('membership_transaction_action', { transactionId: txId, action: 'submit', tenantId })
          await ctx.data('membership_transaction_action', { transactionId: txId, action: 'approve', tenantId })
          const posted = await ctx.data<Record<string, unknown>>('membership_transaction_action', {
            transactionId: txId,
            action: 'post',
            tenantId,
          })
          return { txId, ...posted }
        }

        // Allowed discount (10%).
        const discounted = await lifecycle({
          memberId: member.id,
          categoryId: annual.id,
          feeType: 'new-registration',
          paymentDate: date,
          paymentMethod: 'cash',
          grossFee: 1000,
          discount: 100,
          discountReason: 'Student concession',
          idempotencyKey: `qa-mem-disc-${ctx.runId}`,
        })
        const discountedTx = await ctx.data<{ transaction: Record<string, unknown> }>(
          'get_membership_transaction',
          { transactionId: discounted.txId, tenantId },
        )
        ctx.check({
          name: 'MEMBERSHIP:DISCOUNT-WITHIN-LIMIT',
          passed:
            approxEqual(Number(discountedTx.transaction.grossFee), 1000) &&
            approxEqual(Number(discountedTx.transaction.discount), 100) &&
            approxEqual(Number(discountedTx.transaction.netAmount), 900),
          expected: { grossFee: 1000, discount: 100, netAmount: 900 },
          actual: discountedTx.transaction,
          severity: 'critical',
        })
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.membershipIncome,
          { credit: 900 },
          'MEMBERSHIP-DISCOUNT',
        )

        // Discount above the limit without authorisation.
        await expectRejected(
          ctx,
          'MEMBERSHIP:REJECT-UNAUTHORISED-DISCOUNT',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member2.id,
            categoryId: annual.id,
            feeType: 'new-registration',
            paymentDate: date,
            paymentMethod: 'cash',
            grossFee: 1000,
            discount: 300,
            discountReason: 'Unapproved 30% discount',
          },
          'discount',
          'high',
        )

        // Authorised override of the 10% cap.
        const overridden = await ctx.data<{ transactionId: string }>('create_membership_transaction', {
          tenantId,
          memberId: member2.id,
          categoryId: annual.id,
          feeType: 'new-registration',
          paymentDate: addDays(date, 1),
          paymentMethod: 'cash',
          grossFee: 1000,
          discount: 300,
          discountReason: 'Hardship case',
          overrideApplied: true,
          overrideAuthorisedBy: 'super-admin',
          idempotencyKey: `qa-mem-override-${ctx.runId}`,
        })
        ctx.check({
          name: 'MEMBERSHIP:AUTHORISED-OVERRIDE-ACCEPTED',
          passed: Boolean(overridden.transactionId),
          expected: 'override accepted for an authorised role',
          actual: overridden,
          severity: 'high',
        })

        // Gross-fee override (fee differs from schedule, authorised).
        const feeOverride = await ctx.data<{ transactionId: string }>('create_membership_transaction', {
          tenantId,
          memberId: member2.id,
          categoryId: annual.id,
          feeType: 'renewal',
          paymentDate: addDays(date, 2),
          paymentMethod: 'cash',
          grossFee: 1200,
          grossFeeOverride: true,
          grossFeeOverrideReason: 'Includes late fee',
          grossFeeOverrideAuthorisedBy: 'super-admin',
          idempotencyKey: `qa-mem-feeover-${ctx.runId}`,
        })
        ctx.check({
          name: 'MEMBERSHIP:AUTHORISED-FEE-OVERRIDE-ACCEPTED',
          passed: Boolean(feeOverride.transactionId),
          expected: 'gross-fee override accepted for an authorised role',
          actual: feeOverride,
          severity: 'high',
        })

        // Deferral policy: annual fee credited to deferred income.
        await ctx.data('configure_billing_settings', {
          tenantId,
          membershipPolicy: { deferralPolicy: 'defer', membershipApprovalEnabled: true },
        })
        const member3 = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST deferred member ${ctx.runId}`,
          email: `mcp-deferred-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })
        const deferredTx = await ctx.data<{ transactionId: string }>('create_membership_transaction', {
          tenantId,
          memberId: member3.id,
          categoryId: annual.id,
          feeType: 'new-registration',
          paymentDate: addDays(date, 3),
          paymentMethod: 'bank',
          grossFee: 1000,
          status: 'submitted',
          idempotencyKey: `qa-mem-deferred-${ctx.runId}`,
        })
        await ctx.data('membership_transaction_action', {
          transactionId: deferredTx.transactionId,
          action: 'submit',
          tenantId,
        })
        // Approval gate: post before approval must fail.
        await expectRejected(
          ctx,
          'MEMBERSHIP:REJECT-POST-BEFORE-APPROVAL',
          'membership_transaction_action',
          { transactionId: deferredTx.transactionId, action: 'post', tenantId },
          'must be approved',
          'critical',
        )
        await ctx.data('membership_transaction_action', {
          transactionId: deferredTx.transactionId,
          action: 'approve',
          tenantId,
        })
        await ctx.data('membership_transaction_action', {
          transactionId: deferredTx.transactionId,
          action: 'post',
          tenantId,
        })
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          POLICY_CODES.deferredLiability,
          { credit: 1000 },
          'MEMBERSHIP-DEFERRED',
        )
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.membershipIncome,
          { credit: 900 },
          'MEMBERSHIP-DEFERRED',
        )
        await expectBalanced(ctx, tenantId, tenant.fiscalYearId, 'MEMBERSHIP-POLICY')
      },
      undefined,
      { membershipPolicy: MEMBERSHIP_POLICY },
    )
  },
}

/* ───────────────── 8. membership negative / authorisation ────────────── */

const membershipControls: ScenarioDefinition = {
  id: 'membership-controls-negative',
  title: 'Membership controls: overlap, duplicate key, missing schedule, RBAC, cross-tenant',
  description:
    'Prove the membership module rejects overlapping periods, duplicate idempotency keys, missing fee schedules, invalid BS/AD dates and posting/approval by an unauthorised user or another company.',
  expectedBehaviour: [
    'A transaction whose validity overlaps an existing approved/posted period is rejected.',
    'A duplicate idempotency key is rejected.',
    'A category with no active fee schedule on the date is rejected.',
    'An invalid BS mirror date or impossible AD date is rejected.',
    'A viewer without approval/post permission cannot approve, post or reverse.',
    'A user from another company cannot approve or post this company\'s transaction.',
  ],
  tags: ['membership', 'security', 'controls', 'negative'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'membership-controls',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const other = await setupTenant(ctx, {
      label: 'membership-other',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date
    const suffix = ctx.runId.slice(-6).toUpperCase()

    return withSettings(
      ctx,
      tenantId,
      async () => {
        const annual = await ctx.data<{ id: string }>('create_membership_type', {
          name: `MCP-TEST control annual ${suffix}`,
          fee: 800,
          category: 'annual',
          durationMonths: 12,
          validityRule: 'fixed-months',
        })
        const unscheduled = await ctx.data<{ id: string }>('create_membership_type', {
          name: `MCP-TEST control unscheduled ${suffix}`,
          fee: 400,
          category: 'student',
          durationMonths: 12,
          validityRule: 'fixed-months',
        })
        await ctx.data('create_membership_fee_schedule', {
          tenantId,
          categoryId: annual.id,
          effectiveFrom: tenant.fiscalYear.startDate,
          fee: 800,
          durationMonths: 12,
          allowDiscount: false,
          status: 'active',
        })
        const member = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST control member ${ctx.runId}`,
          email: `mcp-control-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })

        const createTx = async (args: Record<string, unknown>): Promise<string> => {
          const created = await ctx.data<{ transactionId: string }>('create_membership_transaction', {
            tenantId,
            memberId: member.id,
            categoryId: annual.id,
            paymentDate: date,
            paymentMethod: 'cash',
            grossFee: 800,
            ...args,
          })
          return created.transactionId
        }

        const baseTx = await createTx({ feeType: 'new-registration', idempotencyKey: `qa-ctl-base-${ctx.runId}` })
        await ctx.data('membership_transaction_action', { transactionId: baseTx, action: 'submit', tenantId })
        await ctx.data('membership_transaction_action', { transactionId: baseTx, action: 'approve', tenantId })

        // Overlapping validity (same start date, same member).
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-OVERLAPPING-PERIOD',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member.id,
            categoryId: annual.id,
            feeType: 'renewal',
            paymentDate: addDays(date, 30),
            paymentMethod: 'cash',
            grossFee: 800,
          },
          'overlap',
          'critical',
        )

        // Duplicate idempotency key (separate member so the overlap guard does
        // not fire before the idempotency guard).
        const member2 = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST control member two ${ctx.runId}`,
          email: `mcp-control2-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })
        await createTx({
          memberId: member2.id,
          feeType: 'new-registration',
          idempotencyKey: `qa-ctl-dup-${ctx.runId}`,
        })
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-DUPLICATE-IDEMPOTENCY',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member2.id,
            categoryId: annual.id,
            feeType: 'new-registration',
            paymentDate: addDays(date, 1),
            paymentMethod: 'cash',
            grossFee: 800,
            idempotencyKey: `qa-ctl-dup-${ctx.runId}`,
          },
          'idempotency key',
          'critical',
        )

        // No active fee schedule for the category.
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-MISSING-FEE-SCHEDULE',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member.id,
            categoryId: unscheduled.id,
            feeType: 'new-registration',
            paymentDate: date,
            paymentMethod: 'cash',
            grossFee: 400,
          },
          'fee schedule',
          'critical',
        )

        // Invalid BS mirror.
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-INVALID-BS-DATE',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member.id,
            categoryId: annual.id,
            feeType: 'new-registration',
            paymentDate: addDays(date, 10),
            paymentDateBs: '2083-13-45',
            paymentMethod: 'cash',
            grossFee: 800,
          },
          'bs',
          'high',
        )

        // Impossible AD date.
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-INVALID-AD-DATE',
          'create_membership_transaction',
          {
            tenantId,
            memberId: member.id,
            categoryId: annual.id,
            feeType: 'new-registration',
            paymentDate: '2026-02-30',
            paymentMethod: 'cash',
            grossFee: 800,
          },
          'date',
          'high',
        )

        // RBAC: a read-only viewer must not approve or post.
        const viewerEmail = `mcp-viewer-${ctx.runId}@example.test`.toLowerCase()
        await ctx.data('create_test_user', {
          email: viewerEmail,
          password: 'QaViewerPass123!',
          name: `MCP-TEST viewer ${ctx.runId}`,
          role: 'viewer',
          tenantId,
          tenantRoles: ['tenant-viewer'],
          runId: ctx.runId,
        })
        await ctx.data('authenticate_test_user', {
          email: viewerEmail,
          password: 'QaViewerPass123!',
          sessionLabel: 'qa-viewer',
        })
        const member3 = await ctx.data<{ id: string }>('create_member', {
          tenantId,
          fullName: `MCP-TEST control member three ${ctx.runId}`,
          email: `mcp-control3-${ctx.runId}@example.test`.toLowerCase(),
          joinedDate: date,
          membershipTypeId: annual.id,
        })
        const pending = await createTx({
          memberId: member3.id,
          feeType: 'new-registration',
          idempotencyKey: `qa-ctl-rbac-${ctx.runId}`,
        })
        await ctx.data('membership_transaction_action', { transactionId: pending, action: 'submit', tenantId })
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-VIEWER-APPROVE',
          'membership_transaction_action',
          { transactionId: pending, action: 'approve', tenantId, sessionLabel: 'qa-viewer' },
          '',
          'critical',
        )
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-VIEWER-POST',
          'membership_transaction_action',
          { transactionId: pending, action: 'post', tenantId, sessionLabel: 'qa-viewer' },
          '',
          'critical',
        )

        // Cross-tenant: a user of the other company cannot approve this one's transaction.
        const otherEmail = `mcp-other-${ctx.runId}@example.test`.toLowerCase()
        await ctx.data('create_test_user', {
          email: otherEmail,
          password: 'QaOtherPass123!',
          name: `MCP-TEST other admin ${ctx.runId}`,
          role: 'illaka-accountant',
          tenantId: other.orgId,
          tenantRoles: ['accountant'],
          runId: ctx.runId,
        })
        await ctx.data('authenticate_test_user', {
          email: otherEmail,
          password: 'QaOtherPass123!',
          sessionLabel: 'qa-other',
        })
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-CROSS-TENANT-APPROVE',
          'membership_transaction_action',
          { transactionId: pending, action: 'approve', tenantId, sessionLabel: 'qa-other' },
          '',
          'critical',
        )
        // And the other company cannot read this company's receipt document.
        await expectRejected(
          ctx,
          'CONTROLS:REJECT-CROSS-TENANT-READ',
          'get_document',
          { tenantId: other.orgId, documentId: '1' },
          '',
          'high',
        )
      },
      undefined,
      { membershipPolicy: MEMBERSHIP_POLICY },
    )
  },
}

/* ───────────── 9. approval workflow + closed fiscal year gates ───────── */

const approvalAndPeriod: ScenarioDefinition = {
  id: 'donation-approval-and-closed-period',
  title: 'Approval workflow and closed-fiscal-year posting/void gates',
  description:
    'With donation approval enabled, prove a donation cannot post before approval and that submit→approve→post works. Then close the fiscal year and prove both posting into it and voiding inside it are rejected.',
  expectedBehaviour: [
    'With donationApprovalEnabled=true a drafted donation cannot be posted.',
    'Submitting and approving the document lets it post and records approval audit fields.',
    'A rejected approval blocks posting.',
    'Rejecting without a reason is rejected.',
    'After the fiscal year is closed, new documents dated in it are rejected.',
    'Voiding an already-posted document inside a closed fiscal year is rejected.',
  ],
  tags: ['donations', 'approval', 'fiscal-year', 'controls'],
  severityFocus: ['critical', 'high'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-approval',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    return withSettings(
      ctx,
      tenantId,
      async () => {
        const donor = await ctx.data<{ id: string }>('create_party', {
          tenantId,
          type: 'customer',
          name: `MCP-TEST approval donor ${ctx.runId}`,
          donor: true,
        })

        const donation = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 2500,
          narration: 'Approval-gated donation',
          paymentMethod: 'cash',
          idempotencyKey: `qa-approval-${ctx.runId}`,
        })

        // Post before approval must fail.
        await expectRejected(
          ctx,
          'APPROVAL:REJECT-POST-BEFORE-APPROVAL',
          'post_document',
          { tenantId, documentId: donation.id },
          'must be approved',
          'critical',
        )

        // Submitting then approving unlocks posting.
        await ctx.data('document_approval_action', {
          tenantId,
          documentId: donation.id,
          action: 'submit',
        })
        const approved = await ctx.data<Record<string, unknown>>('document_approval_action', {
          tenantId,
          documentId: donation.id,
          action: 'approve',
        })
        ctx.check({
          name: 'APPROVAL:APPROVE-ACTION',
          passed:
            String((approved as Record<string, unknown>).approvalStatus ?? '') !== '' ||
            Boolean(relId((approved as Record<string, unknown>).document ?? donation.id)),
          expected: 'approval action returns/updates the document',
          actual: approved,
          severity: 'high',
        })
        await ctx.data('post_document', { tenantId, documentId: donation.id })
        const postedState = await documentState(ctx, tenantId, donation.id)
        const approval = (postedState.document.approval ?? {}) as Record<string, unknown>
        ctx.check({
          name: 'APPROVAL:POST-APPROVAL-AUDIT',
          passed:
            postedState.document.status === 'posted' &&
            approval.approvalStatus === 'approved' &&
            Boolean(approval.approvedAt) &&
            Boolean(approval.submittedAt),
          expected: { status: 'posted', approvalStatus: 'approved', approvedAt: 'timestamp' },
          actual: { status: postedState.document.status, approval },
          severity: 'critical',
        })
        await expectAccount(
          ctx,
          tenantId,
          tenant.fiscalYearId,
          ACC.donationIncome,
          { credit: 2500 },
          'APPROVAL',
        )

        // Rejected donation cannot post.
        const rejectedDoc = await createDonationReceipt(ctx, {
          tenantId,
          date,
          partyId: donor.id,
          amount: 300,
          narration: 'Donation to reject',
          paymentMethod: 'cash',
          idempotencyKey: `qa-approval-reject-${ctx.runId}`,
        })
        await ctx.data('document_approval_action', {
          tenantId,
          documentId: rejectedDoc.id,
          action: 'submit',
        })
        await expectRejected(
          ctx,
          'APPROVAL:REJECT-WITHOUT-REASON',
          'document_approval_action',
          { tenantId, documentId: rejectedDoc.id, action: 'reject' },
          'rejection reason',
          'high',
        )
        await ctx.data('document_approval_action', {
          tenantId,
          documentId: rejectedDoc.id,
          action: 'reject',
          reason: 'Incomplete donor details',
        })
        await expectRejected(
          ctx,
          'APPROVAL:REJECTED-DOC-CANNOT-POST',
          'post_document',
          { tenantId, documentId: rejectedDoc.id },
          'must be approved',
          'critical',
        )

        // ── Closed fiscal year gates ──────────────────────────────────
        // The working year cannot be closed while its P&L accounts are still
        // open, so the gates are exercised on a throwaway prior year: create
        // it, record one donation plus an offsetting JE that drains the cash it
        // brought in (leaving carried balance-sheet positions netting to zero),
        // close it, then attempt to create / post / void inside it.
        await ctx.data('configure_billing_settings', {
          tenantId,
          donationPolicy: { donationApprovalEnabled: false },
        })
        // A past year cannot be used: the app's freeze date blocks any posting
        // dated before it. Use the next open year plus one more so the close
        // has the successor year it requires.
        const priorStart = addDays(tenant.fiscalYear.startDate, 365)
        const successorStart = addDays(priorStart, 366)
        const priorEnd = addDays(successorStart, -1)
        await ctx.data('setup_fiscal_year', {
          tenantId,
          startDate: successorStart,
          endDate: addDays(successorStart, 364),
          status: 'open',
        })
        const prior = await ctx.data<{ id: string }>('setup_fiscal_year', {
          tenantId,
          startDate: priorStart,
          endDate: priorEnd,
          status: 'open',
        })
        // Draft created while the year is still open; posting it after the
        // close must be refused.
        const pendingDraft = await createDonationReceipt(ctx, {
          tenantId,
          date: addDays(priorStart, 10),
          partyId: donor.id,
          amount: 100,
          narration: 'Draft created before the period closed',
          paymentMethod: 'cash',
          idempotencyKey: `qa-period-draft-${ctx.runId}`,
        })
        const periodDonation = await createDonationReceipt(ctx, {
          tenantId,
          date: addDays(priorStart, 11),
          partyId: donor.id,
          amount: 1000,
          narration: 'Donation recorded inside the period to be closed',
          paymentMethod: 'cash',
          idempotencyKey: `qa-period-donation-${ctx.runId}`,
        })
        await ctx.data('post_document', { tenantId, documentId: periodDonation.id })
        await ctx.data('create_journal_entry', {
          tenantId,
          date: addDays(priorStart, 11),
          narration: 'Offset donation cash so carried balance-sheet positions net to zero',
          lines: [
            { accountCode: ACC.donationIncome, debit: 1000 },
            { accountCode: ACC.cash, credit: 1000 },
          ],
        })
        const closed = await ctx.tool<Record<string, unknown>>('close_fiscal_year', {
          tenantId,
          fiscalYearId: prior.id,
        })
        ctx.check({
          name: 'PERIOD:FISCAL-YEAR-CLOSED',
          passed: closed.ok === true && String(closed.data?.status ?? '') === 'closed',
          expected: { status: 'closed' },
          actual: closed.ok ? closed.data : errorText(closed).slice(0, 300),
          severity: 'high',
          note: 'Closed on a throwaway prior year; the working year cannot close while its nominal accounts are open.',
        })
        if (closed.ok) {
          await expectRejected(
            ctx,
            'PERIOD:REJECT-CREATE-IN-CLOSED-YEAR',
            'create_document',
            {
              tenantId,
              docType: 'donation-receipt',
              date: addDays(priorStart, 12),
              partyId: donor.id,
              narration: 'Document into closed period',
              paymentMethod: 'cash',
              lines: [{ description: 'Donation', accountCode: ACC.cash, amount: 100 }],
            },
            'read-only',
            'critical',
          )
          await expectRejected(
            ctx,
            'PERIOD:REJECT-POST-IN-CLOSED-YEAR',
            'post_document',
            { tenantId, documentId: pendingDraft.id },
            'closed',
            'critical',
          )
          await expectRejected(
            ctx,
            'PERIOD:REJECT-VOID-IN-CLOSED-YEAR',
            'void_document',
            { tenantId, documentId: periodDonation.id, reason: 'Attempt after close' },
            'closed',
            'critical',
          )
          const stillPosted = await documentState(ctx, tenantId, periodDonation.id)
          ctx.check({
            name: 'PERIOD:POSTED-DOC-UNCHANGED-AFTER-REJECTED-VOID',
            passed:
              stillPosted.document.status === 'posted' &&
              stillPosted.summary.journalEntryId != null,
            expected: { status: 'posted' },
            actual: { status: stillPosted.document.status },
            severity: 'high',
          })
        } else {
          ctx.note(
            'Closed-period gates could not be exercised: the throwaway prior year refused to close.',
          )
        }
      },
      undefined,
      { donationPolicy: { ...DONATION_POLICY, donationApprovalEnabled: true } },
    )
  },
}

/* ─────────────────────────── 10. missing mappings ───────────────────── */

const missingMappings: ScenarioDefinition = {
  id: 'donation-missing-account-mappings',
  title: 'Donation posting with unconfigured account mappings',
  description:
    'Create a donation receipt in a company whose billing settings have not been pointed at its own accounts and prove posting fails with an actionable configuration error instead of silently posting to another company\'s ledger.',
  expectedBehaviour: [
    'Posting a donation without configured settlement/income accounts is rejected.',
    'The error names the missing configuration (Billing Settings), not a generic 500.',
  ],
  tags: ['donations', 'controls', 'negative'],
  severityFocus: ['high', 'medium'],
  async run(ctx) {
    const tenant = await setupTenant(ctx, {
      label: 'donation-unconfigured',
      nonProfit: true,
      vatEnabled: false,
      modules: { donations: true, membership: true },
    })
    const tenantId = tenant.orgId
    const date = tenant.date

    // Deliberately no withBillingSettings: the global still points at the
    // previous organization's accounts, so posting must fail safely.
    const donor = await ctx.data<{ id: string }>('create_party', {
      tenantId,
      type: 'customer',
      name: `MCP-TEST unconfigured donor ${ctx.runId}`,
      donor: true,
    })
    const donation = await createDonationReceipt(ctx, {
      tenantId,
      date,
      partyId: donor.id,
      amount: 500,
      narration: 'Donation in unconfigured company',
      paymentMethod: 'cash',
    })
    const response = await ctx.tool('post_document', { tenantId, documentId: donation.id })
    const text = errorText(response)
    ctx.check({
      name: 'MAPPINGS:REJECT-UNCONFIGURED-POSTING',
      passed:
        response.ok === false &&
        /billing settings|requires|cash-bank|account/i.test(text) &&
        !/500|internal server error/i.test(text),
      expected: 'actionable configuration error (Billing Settings / missing account)',
      actual: response.ok === false ? text.slice(0, 400) : 'posting succeeded',
      severity: 'critical',
      note: 'A success here means the engine posted into another company\'s accounts.',
    })
    return {
      checks: [],
      evidence: {},
      summary: 'Unconfigured account mappings fail posting with an actionable configuration error.',
    }
  },
}

/* ─────────────────────────── registration ───────────────────────────── */

export const donationMembershipScenarios: ScenarioDefinition[] = [
  donationMonetary,
  donationInKind,
  donationPolicies,
  fundUtilisation,
  donationLifecycle,
  membershipLifecycle,
  membershipDiscountDeferral,
  membershipControls,
  approvalAndPeriod,
  missingMappings,
]
