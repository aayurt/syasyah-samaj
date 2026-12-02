/**
 * Phase 5.3.1 — Payload + PostgreSQL integration tests for classification,
 * template ownership, mapping validation and closing readiness.
 *
 * Fails (never silently skips) when Payload/PostgreSQL is unavailable.
 */
import {
  applyStatementSectionBackfill,
  classifyAccount,
  planStatementSectionBackfill,
} from './statementClassification'
import { seedStatementTemplatesForParent } from './statementTemplateSeeding'
import { computeMappingValidation, isMappingActivatable } from './accountMappingValidation'
import {
  applyContraClassificationCorrection,
  planContraClassificationCorrection,
} from './contraClassificationCorrection'
import {
  CLOSING_BLOCKER_CODES,
  computeClosingReadiness,
  evaluateClosingCandidates,
  resolveClosingAccountForEntity,
} from './closingReadiness'
import { CANONICAL_STATEMENT_TEMPLATES, SECTION_META } from './statementSections'

const DB_URL =
  process.env.DATABASE_URI ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@localhost:5432/syasyah'

let payload: any = null
let dbAvailable = false

const created = {
  mappings: [] as any[],
  accounts: [] as any[],
  groups: [] as any[],
  templates: [] as any[],
  tenants: [] as any[],
}

beforeAll(async () => {
  try {
    process.env.DATABASE_URI = DB_URL
    const { getPayload } = await import('payload')
    const cfgMod = await import('../payload.config')
    payload = await getPayload({ config: cfgMod.default })
    dbAvailable = !!payload
  } catch (error) {
    console.error('Phase 5.3.1 integration bootstrap failed:', error)
    dbAvailable = false
  }
}, 90000)

afterAll(async () => {
  if (payload) {
    for (const id of created.mappings.reverse()) {
      await payload.delete({ collection: 'account-mappings', id, overrideAccess: true }).catch(() => {})
    }
    for (const id of created.accounts.reverse()) {
      await payload.delete({ collection: 'gl-accounts', id, overrideAccess: true }).catch(() => {})
    }
    for (const id of created.groups.reverse()) {
      await payload.delete({ collection: 'account-groups', id, overrideAccess: true }).catch(() => {})
    }
    for (const id of created.templates.reverse()) {
      await payload.delete({ collection: 'coa-template-accounts', id, overrideAccess: true }).catch(() => {})
    }
    for (const id of created.tenants.reverse()) {
      await payload.delete({ collection: 'tenants', id, overrideAccess: true }).catch(() => {})
    }
  }
  if (payload?.db?.destroy) await payload.db.destroy().catch(() => {})
}, 60000)

const maybe = (name: string, fn: () => Promise<void>, timeout = 30000) =>
  it(
    name,
    async () => {
      if (!dbAvailable) throw new Error('Payload/DB not available - integration test cannot be skipped silently')
      await fn()
    },
    timeout,
  )


const ids: Record<string, any> = {}

async function createTenant(name: string, code: string, extra: Record<string, unknown> = {}) {
  const doc = await payload.create({
    collection: 'tenants',
    data: { name, code, slug: code.toLowerCase(), type: 'central', ...extra },
    overrideAccess: true,
  })
  created.tenants.push(doc.id)
  return doc
}

async function createTemplate(code: string, data: Record<string, unknown>) {
  const doc = await payload.create({
    collection: 'coa-template-accounts',
    data: { code, name: code, type: 'asset', active: true, currencyCode: 'NPR', normalBalance: 'debit', ...data },
    overrideAccess: true,
  })
  created.templates.push(doc.id)
  return doc
}

async function createAccount(
  tenantId: any,
  code: string,
  data: Record<string, unknown>,
) {
  const doc = await payload.create({
    collection: 'gl-accounts',
    data: { code, name: code, type: 'asset', tenant: tenantId, currencyCode: 'NPR', normalBalance: 'debit', ...data },
    overrideAccess: true,
  })
  created.accounts.push(doc.id)
  return doc
}

async function createMapping(parentTenantId: any, sourceAccountId: any, templateId: any, tenantId: any) {
  const doc = await payload.create({
    collection: 'account-mappings',
    data: {
      parentTenant: parentTenantId,
      sourceTenant: parentTenantId,
      sourceAccount: sourceAccountId,
      parentTemplateAccount: templateId,
      scope: 'parent',
      status: 'active',
      tenant: tenantId ?? parentTenantId,
    },
    overrideAccess: true,
  })
  created.mappings.push(doc.id)
  return doc
}

describe('Phase 5.3.1 classification + template foundation', () => {
  beforeAll(async () => {
    if (!dbAvailable) return
    ids.parentA = await createTenant('P531 Parent A', 'P531A')
    ids.parentB = await createTenant('P531 Parent B', 'P531B')
    // A branch may only be registered once the parent has groups + accounts.
    const group = await payload.create({
      collection: 'account-groups',
      data: { name: 'P531 Group', code: 'P531G', type: 'asset', tenant: ids.parentA.id },
      overrideAccess: true,
    })
    created.groups.push(group.id)
    await createAccount(ids.parentA.id, 'P531-1000', {
      name: 'P531 Cash',
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'current_asset',
    })
    ids.branchA = await createTenant('P531 Branch A', 'P531BA', { parent: ids.parentA.id, type: 'illaka' })
  })

  maybe('seeds canonical templates per parent, tenant-scoped and idempotent', async () => {
    const first = await seedStatementTemplatesForParent(payload, ids.parentA.id)
    expect(first.created).toHaveLength(CANONICAL_STATEMENT_TEMPLATES.length)
    const again = await seedStatementTemplatesForParent(payload, ids.parentA.id)
    expect(again.created).toHaveLength(0)
    expect(again.existing).toHaveLength(CANONICAL_STATEMENT_TEMPLATES.length)

    const other = await seedStatementTemplatesForParent(payload, ids.parentB.id)
    expect(other.created).toHaveLength(CANONICAL_STATEMENT_TEMPLATES.length)

    const parentA = await payload.find({
      collection: 'coa-template-accounts',
      where: { tenant: { equals: ids.parentA.id } },
      limit: 100,
      depth: 0,
      overrideAccess: true,
    })
    const parentB = await payload.find({
      collection: 'coa-template-accounts',
      where: { tenant: { equals: ids.parentB.id } },
      limit: 100,
      depth: 0,
      overrideAccess: true,
    })
    expect(parentA.docs).toHaveLength(CANONICAL_STATEMENT_TEMPLATES.length)
    expect(parentB.docs).toHaveLength(CANONICAL_STATEMENT_TEMPLATES.length)
    // Cross-parent isolation: same codes, different row ids.
    const aIds = new Set(parentA.docs.map((d: any) => d.id))
    for (const doc of parentB.docs) expect(aIds.has(doc.id)).toBe(false)
    // Sections match the canonical taxonomy.
    const byCode = new Map(CANONICAL_STATEMENT_TEMPLATES.map((t) => [t.code, t.statementSection]))
    for (const doc of parentA.docs) {
      expect(doc.statementSection).toBe(byCode.get(doc.code))
    }
    for (const doc of parentA.docs) created.templates.push(doc.id)
    for (const doc of parentB.docs) created.templates.push(doc.id)
  })

  maybe('rejects a statement section that conflicts with financialStatement', async () => {
    await expect(
      createAccount(ids.parentA.id, 'P531-BAD1', {
        type: 'asset',
        financialStatement: 'income-statement',
        statementSection: 'current_asset',
      }),
    ).rejects.toThrow(/balance-sheet/)
    await expect(
      createTemplate('P531-BAD2', {
        type: 'income',
        financialStatement: 'balance-sheet',
        statementSection: 'income',
      }),
    ).rejects.toThrow(/income-statement/)
  })

  maybe('classifies contra accounts deterministically, not as operating expense', async () => {
    const salesReturns = await createAccount(ids.parentA.id, 'P531-5200', {
      name: 'Sales Returns',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    const purchaseReturns = await createAccount(ids.parentB.id, 'P531-6300', {
      name: 'Purchase Returns',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    const ambiguous = await createAccount(ids.parentA.id, 'P531-1999', {
      name: 'Inter-Branch Suspense',
      type: 'asset',
      financialStatement: 'balance-sheet',
    })

    const plan = await planStatementSectionBackfill(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
      changesOnly: false,
    })
    expect(plan.rows.every((r) => String(r.tenantId) === String(ids.parentA.id))).toBe(true)
    const salesPlan = plan.rows.find((r) => String(r.accountId) === String(salesReturns.id))
    expect(salesPlan?.proposedSection).toBe('contra_income')
    expect(salesPlan?.proposedSection).not.toBe('operating_expense')
    const ambiguousPlan = plan.rows.find((r) => String(r.accountId) === String(ambiguous.id))
    expect(ambiguousPlan?.proposedSection).toBeNull()
    expect(ambiguousPlan?.requiresReview).toBe(true)
    // Parent B must not leak into a parent-A scoped plan.
    expect(plan.rows.some((r) => String(r.accountId) === String(purchaseReturns.id))).toBe(false)

    const applied = await applyStatementSectionBackfill(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    expect(applied.failed).toHaveLength(0)
    expect(applied.applied).toBeGreaterThan(0)

    const salesRead = await payload.findByID({ collection: 'gl-accounts', id: salesReturns.id, depth: 0, overrideAccess: true })
    expect((salesRead as any).statementSection).toBe('contra_income')
    const ambiguousRead = await payload.findByID({ collection: 'gl-accounts', id: ambiguous.id, depth: 0, overrideAccess: true })
    expect((ambiguousRead as any).statementSection ?? null).toBeNull()
    // Tenant isolation: parent B account untouched.
    const purchaseRead = await payload.findByID({ collection: 'gl-accounts', id: purchaseReturns.id, depth: 0, overrideAccess: true })
    expect((purchaseRead as any).statementSection ?? null).toBeNull()

    // Idempotent: nothing left to change for parent A.
    const reapply = await applyStatementSectionBackfill(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    expect(reapply.applied).toBe(0)
    expect(reapply.changed).toBe(0)
  })

  maybe('backfills accumulated depreciation to contra_asset', async () => {
    const acct = await createAccount(ids.parentA.id, 'P531-2090', {
      name: 'Accumulated Depreciation - Equipment',
      type: 'asset',
      financialStatement: 'balance-sheet',
    })
    const applied = await applyStatementSectionBackfill(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    expect(applied.applied).toBeGreaterThanOrEqual(1)
    const read = await payload.findByID({ collection: 'gl-accounts', id: acct.id, depth: 0, overrideAccess: true })
    expect((read as any).statementSection).toBe('contra_asset')
  })

  maybe('mapping validation: matching sections tolerate a legacy type mismatch', async () => {
    const template = await createTemplate('P531T-CI', {
      type: 'income',
      financialStatement: 'income-statement',
      statementSection: 'contra_income',
      normalBalance: 'debit',
    })
    const account = await createAccount(ids.parentA.id, 'P531-M1', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_income',
    })
    const v = await computeMappingValidation(payload, {
      sourceAccount: account.id,
      parentTemplateAccount: template.id,
    })
    expect(v.typeCompatible).toBe(false)
    expect(v.sectionCompatible).toBe(true)
    expect(v.contraCompatible).toBe(true)
    expect(v.legacyTypeTolerated).toBe(true)
    expect(isMappingActivatable(v)).toBe(true)
    const mapping = await createMapping(ids.parentA.id, account.id, template.id, ids.parentA.id)
    const read = await payload.findByID({ collection: 'account-mappings', id: mapping.id, depth: 0, overrideAccess: true })
    expect((read as any).validation?.legacyTypeTolerated).toBe(true)
    expect((read as any).validation?.typeCompatible).toBe(false)
  })

  maybe('mapping validation: conflicting contra sections invalidate activation', async () => {
    const template = await createTemplate('P531T-INC', {
      type: 'income',
      financialStatement: 'income-statement',
      statementSection: 'income',
    })
    const account = await createAccount(ids.parentA.id, 'P531-M2', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_income',
    })
    const v = await computeMappingValidation(payload, {
      sourceAccount: account.id,
      parentTemplateAccount: template.id,
    })
    expect(v.sectionCompatible).toBe(false)
    expect(v.contraCompatible).toBe(false)
    expect(isMappingActivatable(v)).toBe(false)

    await expect(
      createMapping(ids.parentA.id, account.id, template.id, ids.parentA.id),
    ).rejects.toThrow(/cannot be activated/)
  })

  maybe('purchase returns backfill to contra_cost_of_sales (Phase 5.3.1.1)', async () => {
    const purchaseReturns = await createAccount(ids.parentB.id, 'P531-6300R', {
      name: 'Purchase Returns',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    const purchaseDiscounts = await createAccount(ids.parentB.id, 'P531-6301D', {
      name: 'Purchase Discounts Received',
      type: 'expense',
      financialStatement: 'income-statement',
    })
    const applied = await applyStatementSectionBackfill(payload, {
      tenantIds: [ids.parentB.id],
      includeTemplates: false,
    })
    expect(applied.failed).toHaveLength(0)
    const readReturns = await payload.findByID({ collection: 'gl-accounts', id: purchaseReturns.id, depth: 0, overrideAccess: true })
    const readDiscounts = await payload.findByID({ collection: 'gl-accounts', id: purchaseDiscounts.id, depth: 0, overrideAccess: true })
    expect((readReturns as any).statementSection).toBe('contra_cost_of_sales')
    expect((readDiscounts as any).statementSection).toBe('contra_cost_of_sales')
    expect((readReturns as any).statementSection).not.toBe('contra_income')
  })

  maybe('purchase-return mapping cannot activate against ordinary sections', async () => {
    const purchaseReturns = await createAccount(ids.parentA.id, 'P531-6300-M1', {
      name: 'Purchase Returns',
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_cost_of_sales',
    })
    const incomeTemplate = await createTemplate('P531T-INC2', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'income',
    })
    const expenseTemplate = await createTemplate('P531T-EXP2', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'operating_expense',
    })
    for (const template of [incomeTemplate, expenseTemplate]) {
      const v = await computeMappingValidation(payload, {
        sourceAccount: purchaseReturns.id,
        parentTemplateAccount: template.id,
      })
      expect(v.sectionCompatible).toBe(false)
      expect(v.contraCompatible).toBe(false)
      expect(isMappingActivatable(v)).toBe(false)
      await expect(
        createMapping(ids.parentA.id, purchaseReturns.id, template.id, ids.parentA.id),
      ).rejects.toThrow(/cannot be activated/)
    }

    const contraTemplate = await createTemplate('P531T-CCOS', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_cost_of_sales',
      normalBalance: 'credit',
    })
    const valid = await computeMappingValidation(payload, {
      sourceAccount: purchaseReturns.id,
      parentTemplateAccount: contraTemplate.id,
    })
    expect(valid.sectionCompatible).toBe(true)
    expect(valid.contraCompatible).toBe(true)
    expect(isMappingActivatable(valid)).toBe(true)
    const mapping = await createMapping(ids.parentA.id, purchaseReturns.id, contraTemplate.id, ids.parentA.id)
    expect(mapping.id).toBeTruthy()
  })

  // Phase 5.3.1.2: explicit mapping compatibility for every contra section,
  // including the cases the earlier suite only implied generically.
  maybe('mapping validation: contra_cost_of_sales rejects ordinary cost of sales and contra_income', async () => {
    const purchaseReturns = await createAccount(ids.parentA.id, 'P531-CCOS-1', {
      name: 'Purchase Returns',
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_cost_of_sales',
    })

    const costOfSalesTemplate = await createTemplate('P531T-COS', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'cost_of_sales',
    })
    const vsCostOfSales = await computeMappingValidation(payload, {
      sourceAccount: purchaseReturns.id,
      parentTemplateAccount: costOfSalesTemplate.id,
    })
    expect(vsCostOfSales.typeCompatible).toBe(true)
    expect(vsCostOfSales.sectionCompatible).toBe(false)
    expect(vsCostOfSales.contraCompatible).toBe(false)
    expect(isMappingActivatable(vsCostOfSales)).toBe(false)
    await expect(
      createMapping(ids.parentA.id, purchaseReturns.id, costOfSalesTemplate.id, ids.parentA.id),
    ).rejects.toThrow(/cannot be activated/)

    // A different contra section is still a section conflict even though both
    // sides are contra: contra_cost_of_sales is not interchangeable with
    // contra_income.
    const contraIncomeTemplate = await createTemplate('P531T-CIN2', {
      type: 'expense',
      financialStatement: 'income-statement',
      statementSection: 'contra_income',
    })
    const vsContraIncome = await computeMappingValidation(payload, {
      sourceAccount: purchaseReturns.id,
      parentTemplateAccount: contraIncomeTemplate.id,
    })
    expect(vsContraIncome.sectionCompatible).toBe(false)
    expect(vsContraIncome.contraCompatible).toBe(true)
    expect(isMappingActivatable(vsContraIncome)).toBe(false)
    await expect(
      createMapping(ids.parentA.id, purchaseReturns.id, contraIncomeTemplate.id, ids.parentA.id),
    ).rejects.toThrow(/cannot be activated/)
  })

  maybe('mapping validation: contra_asset rejects ordinary assets and accepts contra_asset', async () => {
    const accumulatedDepreciation = await createAccount(ids.parentA.id, 'P531-CA-1', {
      name: 'Accumulated Depreciation - Equipment',
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'contra_asset',
      normalBalance: 'credit',
    })

    const ordinaryAssetTemplate = await createTemplate('P531T-CUR', {
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'current_asset',
    })
    const vsOrdinaryAsset = await computeMappingValidation(payload, {
      sourceAccount: accumulatedDepreciation.id,
      parentTemplateAccount: ordinaryAssetTemplate.id,
    })
    expect(vsOrdinaryAsset.typeCompatible).toBe(true)
    expect(vsOrdinaryAsset.sectionCompatible).toBe(false)
    expect(vsOrdinaryAsset.contraCompatible).toBe(false)
    expect(isMappingActivatable(vsOrdinaryAsset)).toBe(false)
    await expect(
      createMapping(ids.parentA.id, accumulatedDepreciation.id, ordinaryAssetTemplate.id, ids.parentA.id),
    ).rejects.toThrow(/cannot be activated/)

    const contraAssetTemplate = await createTemplate('P531T-CA', {
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'contra_asset',
      normalBalance: 'credit',
    })
    const vsContraAsset = await computeMappingValidation(payload, {
      sourceAccount: accumulatedDepreciation.id,
      parentTemplateAccount: contraAssetTemplate.id,
    })
    expect(vsContraAsset.sectionCompatible).toBe(true)
    expect(vsContraAsset.contraCompatible).toBe(true)
    expect(vsContraAsset.legacyTypeTolerated).toBe(false)
    expect(isMappingActivatable(vsContraAsset)).toBe(true)
    const mapping = await createMapping(ids.parentA.id, accumulatedDepreciation.id, contraAssetTemplate.id, ids.parentA.id)
    expect(mapping.id).toBeTruthy()
  })

  maybe('contra correction is idempotent and preserves explicit classifications', async () => {
    const unclassified = await createAccount(ids.parentA.id, 'P531-5200-CC', {
      name: 'Sales Returns',
      type: 'income',
      financialStatement: 'income-statement',
    })
    const explicit = await createAccount(ids.parentA.id, 'P531-5200-EX', {
      name: 'Sales Discounts Allowed',
      type: 'income',
      financialStatement: 'income-statement',
      statementSection: 'operating_expense',
    })
    const plan = await planContraClassificationCorrection(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    const planRows = plan.rows.filter((r) => [unclassified.id, explicit.id].map(String).includes(String(r.accountId)))
    expect(planRows.find((r) => String(r.accountId) === String(unclassified.id))?.action).toBe('correct')
    expect(planRows.find((r) => String(r.accountId) === String(explicit.id))?.action).toBe('conflict')

    const applied = await applyContraClassificationCorrection(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    expect(applied.failed).toHaveLength(0)
    expect(applied.applied).toBeGreaterThanOrEqual(1)
    const readUnclassified = await payload.findByID({ collection: 'gl-accounts', id: unclassified.id, depth: 0, overrideAccess: true })
    const readExplicit = await payload.findByID({ collection: 'gl-accounts', id: explicit.id, depth: 0, overrideAccess: true })
    expect((readUnclassified as any).statementSection).toBe('contra_income')
    // Explicit administrator classification preserved, not overwritten.
    expect((readExplicit as any).statementSection).toBe('operating_expense')

    const reapply = await applyContraClassificationCorrection(payload, {
      tenantIds: [ids.parentA.id],
      includeTemplates: false,
    })
    expect(reapply.applied).toBe(0)
  })

  maybe('mapping validation: both sides unresolved stays visible and activation still type-checked', async () => {
    const template = await createTemplate('P531T-NONE', {
      type: 'asset',
      financialStatement: 'balance-sheet',
    })
    const account = await createAccount(ids.parentA.id, 'P531-M3', {
      type: 'asset',
      financialStatement: 'balance-sheet',
    })
    const v = await computeMappingValidation(payload, {
      sourceAccount: account.id,
      parentTemplateAccount: template.id,
    })
    expect(v.classificationUnresolved).toBe(true)
    expect(v.sectionCompatible).toBe(true)
    expect(isMappingActivatable(v)).toBe(true)
  })

  maybe('mapping validation: inactive template cannot be activated', async () => {
    const template = await createTemplate('P531T-INACTIVE', {
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'current_asset',
      active: false,
    })
    const account = await createAccount(ids.parentA.id, 'P531-M4', {
      type: 'asset',
      financialStatement: 'balance-sheet',
      statementSection: 'current_asset',
    })
    const v = await computeMappingValidation(payload, {
      sourceAccount: account.id,
      parentTemplateAccount: template.id,
    })
    expect(v.templateActive).toBe(false)
    expect(isMappingActivatable(v)).toBe(false)
  })

  maybe('closing readiness: every blocker code is emitted', async () => {
    const parentA = await payload.findByID({ collection: 'tenants', id: ids.parentA.id, depth: 0, overrideAccess: true })

    const equityReady = await createAccount(ids.parentA.id, 'P531-CL-RE', {
      name: 'Retained Earnings',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
    })
    const equityDuplicate = await createAccount(ids.parentA.id, 'P531-CL-RE2', {
      name: 'Retained Earnings Duplicate',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
    })
    const equityFund = await createAccount(ids.parentA.id, 'P531-CL-AF', {
      name: 'Accumulated Fund',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_accumulated_fund',
      closingRole: 'accumulated_fund',
    })
    const liabilityClosed = await createAccount(ids.parentA.id, 'P531-CL-LIAB', {
      name: 'Wrong Type Closing',
      type: 'liability',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'current_liability',
      closingRole: 'retained_earnings',
    })
    const inactiveEquity = await createAccount(ids.parentA.id, 'P531-CL-INACT', {
      name: 'Inactive Closing',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
      status: 'inactive',
    })
    const notPostable = await createAccount(ids.parentA.id, 'P531-CL-NP', {
      name: 'Non Posting Closing',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
      postingAllowed: false,
    })
    const wrongTenant = await createAccount(ids.parentB.id, 'P531-CL-WT', {
      name: 'Wrong Tenant Closing',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
    })

    const ready = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [equityReady],
    })
    expect(ready.ready).toBe(true)
    expect(ready.blockers).toHaveLength(0)
    expect(String(ready.closingAccount?.id)).toBe(String(equityReady.id))

    const missing = evaluateClosingCandidates({ tenant: parentA, expectedRole: 'retained_earnings', accounts: [] })
    expect(missing.blockers).toContain('MISSING_CLOSING_ROLE')
    expect(missing.ready).toBe(false)

    const duplicate = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [equityReady, equityDuplicate],
    })
    expect(duplicate.blockers).toContain('DUPLICATE_CLOSING_ROLE')
    expect(duplicate.closingAccount).toBeNull()

    const wrongTenantEval = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [wrongTenant],
    })
    expect(wrongTenantEval.blockers).toContain('CLOSING_ACCOUNT_WRONG_TENANT')

    const notEquity = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [liabilityClosed],
    })
    expect(notEquity.blockers).toContain('CLOSING_ACCOUNT_NOT_EQUITY')

    const inactive = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [inactiveEquity],
    })
    expect(inactive.blockers).toContain('CLOSING_ACCOUNT_INACTIVE')

    const nonPosting = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [notPostable],
    })
    expect(nonPosting.blockers).toContain('CLOSING_ACCOUNT_NOT_POSTABLE')

    // Non-profit entity expects accumulated_fund; a retained-earnings-only
    // configuration is a role/flag mismatch, and having both roles is dual.
    const nonProfitParent = { ...parentA, isNonProfit: true }
    const flagMismatch = evaluateClosingCandidates({
      tenant: nonProfitParent,
      expectedRole: 'accumulated_fund',
      accounts: [equityReady],
    })
    expect(flagMismatch.blockers).toContain('MISSING_CLOSING_ROLE')
    expect(flagMismatch.blockers).toContain('CLOSING_ROLE_FLAG_MISMATCH')

    const dual = evaluateClosingCandidates({
      tenant: parentA,
      expectedRole: 'retained_earnings',
      accounts: [equityReady, equityFund],
    })
    expect(dual.blockers).toContain('DUAL_CLOSING_ROLE')
    expect(dual.closingAccount).toBeNull()

    for (const code of CLOSING_BLOCKER_CODES.filter((c) => c !== 'MIXED_ORGANISATION_MODEL')) {
      // every individual blocker above was produced by at least one scenario
      expect([
        missing,
        duplicate,
        wrongTenantEval,
        notEquity,
        inactive,
        nonPosting,
        flagMismatch,
        dual,
      ].some((r) => r.blockers.includes(code))).toBe(true)
    }
  })

  maybe('closing readiness: refuses an ambiguous first match', async () => {
    const parentA = await payload.findByID({ collection: 'tenants', id: ids.parentA.id, depth: 0, overrideAccess: true })
    // Two retained-earnings candidates exist for parent A from the previous test.
    const { account, error, readiness } = await resolveClosingAccountForEntity(payload, parentA)
    expect(account).toBeNull()
    expect(error).toBeTruthy()
    expect(readiness.blockers).toContain('DUPLICATE_CLOSING_ROLE')
  })

  maybe('closing readiness: parent + branch entities and mixed organisation model', async () => {
    const parentA = { id: ids.parentA.id }
    // Clean closing accounts on parent A so the report is deterministic.
    for (const id of created.accounts) {
      const doc = await payload.findByID({ collection: 'gl-accounts', id, depth: 0, overrideAccess: true }).catch(() => null)
      if (doc && (doc as any).tenant && String((doc as any).tenant.id ?? (doc as any).tenant) === String(ids.parentA.id)) {
        if ((doc as any).closingRole && (doc as any).closingRole !== 'none') {
          await payload.update({ collection: 'gl-accounts', id, data: { closingRole: 'none' }, overrideAccess: true }).catch(() => {})
        }
      }
    }
    const parentClosing = await createAccount(ids.parentA.id, 'P531-RP-RE', {
      name: 'Parent Retained Earnings',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
    })
    const branchClosing = await createAccount(ids.branchA.id, 'P531-RB-RE', {
      name: 'Branch Retained Earnings',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_retained_earnings',
      closingRole: 'retained_earnings',
    })
    expect(parentClosing.id).toBeTruthy()
    expect(branchClosing.id).toBeTruthy()

    const report = await computeClosingReadiness(payload, { parentId: ids.parentA.id })
    expect(report.mixedModel).toBe(false)
    expect(report.selectedEntities.map((e) => String(e.tenantId)).sort()).toEqual(
      [String(ids.parentA.id), String(ids.branchA.id)].sort(),
    )
    const parentEntity = report.entities.find((e) => String(e.tenantId) === String(ids.parentA.id))
    const branchEntity = report.entities.find((e) => String(e.tenantId) === String(ids.branchA.id))
    expect(parentEntity?.expectedClosingRole).toBe('retained_earnings')
    expect(parentEntity?.ready).toBe(true)
    expect(branchEntity?.ready).toBe(true)
    expect(report.ready).toBe(true)

    // Branch becomes non-profit → mixed model must surface, never silently mix.
    await payload.update({ collection: 'tenants', id: ids.branchA.id, data: { isNonProfit: true }, overrideAccess: true })
    const fundAccount = await createAccount(ids.branchA.id, 'P531-RB-AF', {
      name: 'Branch Accumulated Fund',
      type: 'equity',
      financialStatement: 'balance-sheet',
      normalBalance: 'credit',
      statementSection: 'equity_accumulated_fund',
      closingRole: 'accumulated_fund',
    })
    expect(fundAccount.id).toBeTruthy()
    // remove the retained-earnings branch account so the branch is otherwise ready
    await payload.update({ collection: 'gl-accounts', id: branchClosing.id, data: { closingRole: 'none' }, overrideAccess: true })

    const mixed = await computeClosingReadiness(payload, { parentId: ids.parentA.id })
    expect(mixed.mixedModel).toBe(true)
    expect(mixed.blockers).toContain('MIXED_ORGANISATION_MODEL')
    expect(mixed.modelGroups.map((g) => g.model).sort()).toEqual(['commercial', 'non_profit'])
    const branchMixed = mixed.entities.find((e) => String(e.tenantId) === String(ids.branchA.id))
    expect(branchMixed?.expectedClosingRole).toBe('accumulated_fund')

    // Branch selection narrows the report but never changes entity rules.
    const branchOnly = await computeClosingReadiness(payload, {
      parentId: ids.parentA.id,
      branchIds: [ids.branchA.id],
    })
    expect(branchOnly.entities.map((e) => String(e.tenantId)).sort()).toEqual(
      [String(ids.parentA.id), String(ids.branchA.id)].sort(),
    )
    expect(branchOnly.selectedEntities.some((e) => String(e.tenantId) === String(ids.branchA.id))).toBe(true)
  })

  maybe('readiness endpoint contract is registered and read-only', async () => {
    const { ClosingBatches } = await import('../collections/ClosingBatches')
    const { Accounts } = await import('../collections/Accounts')
    const readiness = (ClosingBatches as any).endpoints.find((e: any) => e.path === '/readiness')
    expect(readiness).toBeTruthy()
    expect(readiness.method).toBe('get')
    const billingUser = {
      id: 'phase531-test-super',
      collection: 'users',
      role: 'super-admin',
      tenants: [{ tenant: ids.parentA.id }],
      tenant: ids.parentA.id,
    }
    const res = await readiness.handler({
      user: billingUser,
      payload,
      url: `http://localhost/api/closing-batches/readiness?tenant=${ids.parentA.id}`,
    } as any)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(typeof body.ready).toBe('boolean')
    expect(typeof body.mixedModel).toBe('boolean')
    expect(Array.isArray(body.entities)).toBe(true)
    expect(Array.isArray(body.blockers)).toBe(true)
    expect(Array.isArray(body.selectedEntities)).toBe(true)

    const unauthorized = await readiness.handler({ user: null, payload, url: 'http://localhost/api/closing-batches/readiness' } as any)
    expect(unauthorized.status).toBe(401)

    const backfill = (Accounts as any).endpoints.find((e: any) => e.path === '/backfill-statement-sections')
    expect(backfill).toBeTruthy()
    expect(backfill.method).toBe('post')
    const dry = await backfill.handler({
      user: { id: 'phase531-test-super', role: 'super-admin' },
      payload,
      json: async () => ({ tenant: ids.parentA.id, includeTemplates: false, apply: false }),
    } as any)
    expect(dry.status).toBe(200)
    const dryBody = await dry.json()
    expect(dryBody.success).toBe(true)
    expect(typeof dryBody.report.scanned).toBe('number')
    expect(Array.isArray(dryBody.report.rows)).toBe(true)
    const denied = await backfill.handler({ user: { id: 'x', role: 'user' }, payload, json: async () => ({}) } as any)
    expect(denied.status).toBe(401)
  })

  maybe('all 16 sections are accepted by the taxonomy helper', async () => {
    for (const [section, meta] of Object.entries(SECTION_META)) {
      expect(meta.financialStatement).toBeTruthy()
      expect(typeof classifyAccount({ name: 'X', type: meta.defaultType, previousSection: section }).section).toBe('string')
    }
  })
})
