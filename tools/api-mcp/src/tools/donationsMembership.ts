/**
 * Donation Management and Membership Fee Management tools.
 *
 * These call the application's real REST endpoints — fund ledger, fee
 * schedules, membership transaction lifecycle and the document approval
 * workflow. Nothing here re-implements posting or policy: the server is the
 * source of truth, which is exactly what the validation scenarios must prove.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import type { ToolRegister } from '../mcp/registry.js'
import { ok, round2, runTool, type ToolResponse } from '../types.js'
import { registerCreated } from '../state/registry.js'
import { asId, assertWritable, ensureSystemSession, requireId, requireString } from './shared.js'
import { loadAccounts, resolveAccounts } from './accountingSetup.js'

const RESTRICTIONS = ['unrestricted', 'restricted', 'project', 'program', 'purpose', 'endowment'] as const
const FUND_STATUS = ['active', 'closed'] as const
const FEE_TYPES = ['new-registration', 'renewal', 'lifetime', 'other'] as const
const MEMBERSHIP_TRANSACTION_ACTIONS = ['submit', 'approve', 'reject', 'cancel', 'post', 'reverse'] as const
const DOCUMENT_APPROVAL_ACTIONS = ['submit', 'approve', 'reject'] as const
const MEMBERSHIP_VALIDITY_RULES = ['fixed-months', 'calendar-year', 'lifetime'] as const
const MEMBERSHIP_CATEGORIES = [
  'general',
  'annual',
  'institutional',
  'patron',
  'honorary',
  'lifetime',
  'student',
  'other',
] as const
const OVERRIDE_ROLES = [
  'super-admin',
  'admin',
  'central-exec',
  'central-treasurer',
  'illaka-chair',
  'illaka-treasurer',
] as const

/** Relationship fields expect numeric ids, not stringified ids. */
function asNumericId(value: string): string | number {
  return /^\d+$/.test(value) ? Number(value) : value
}

function asRecord(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>
}

/** Resolve an optional account reference (code) to a numeric account id. */
async function resolveOptionalAccount(
  tenantId: string,
  code: string | undefined,
): Promise<string | number | undefined> {
  if (!code) return undefined
  const accounts = await loadAccounts(tenantId)
  const { resolved, missing } = await resolveAccounts(tenantId, [code], accounts)
  if (missing.length) throw new Error(`Unknown account code: ${code}`)
  const account = resolved.get(code)
  return account ? asNumericId(asId(account.id) ?? '') : undefined
}

function summarizeFund(doc: Record<string, unknown>): Record<string, unknown> {
  const rel = (value: unknown) => (value && typeof value === 'object' ? asId((value as any).id) : asId(value))
  return {
    id: asId(doc.id),
    name: doc.name ?? null,
    code: doc.code ?? null,
    restriction: doc.restriction ?? null,
    status: doc.status ?? null,
    tenantId: rel(doc.tenant),
    donorId: rel(doc.donor),
    incomeAccountId: rel(doc.incomeAccount),
    liabilityAccountId: rel(doc.liabilityAccount),
    utilizationAccountId: rel(doc.utilizationAccount),
    releaseAccountId: rel(doc.releaseAccount),
  }
}

function summarizeMembershipTransaction(doc: Record<string, unknown>): Record<string, unknown> {
  const rel = (value: unknown) => (value && typeof value === 'object' ? asId((value as any).id) : asId(value))
  return {
    id: asId(doc.id),
    memberId: rel(doc.member),
    memberCode: doc.memberCode ?? null,
    categoryId: rel(doc.category),
    feeType: doc.feeType ?? null,
    isLifetime: doc.isLifetime ?? null,
    paymentDate: doc.paymentDate ?? null,
    validFrom: doc.validFrom ?? null,
    validTo: doc.validTo ?? null,
    grossFee: doc.grossFee ?? null,
    discount: doc.discount ?? null,
    netAmount: doc.netAmount ?? null,
    paymentMethod: doc.paymentMethod ?? null,
    receiptNumber: doc.receiptNumber ?? null,
    documentId: rel(doc.document),
    status: doc.status ?? null,
    submittedBy: doc.submittedBy ?? null,
    submittedAt: doc.submittedAt ?? null,
    approvedBy: doc.approvedBy ?? null,
    approvedAt: doc.approvedAt ?? null,
    postedAt: doc.postedAt ?? null,
    reversedBy: doc.reversedBy ?? null,
    reversedAt: doc.reversedAt ?? null,
    tenantId: rel(doc.tenant),
    idempotencyKey: doc.idempotencyKey ?? null,
    narration: doc.narration ?? null,
    fiscalYearId: rel(doc.fiscalYear),
    overrideApplied: doc.overrideApplied ?? null,
    overrideAuthorisedBy: doc.overrideAuthorisedBy ?? null,
  }
}

export function registerDonationMembershipTools(server: ToolRegister): void {
  /* ── create_fund ─────────────────────────────────────────────────── */
  server(
    {
      name: 'create_fund',
      title: 'Create fund',
      description:
        'Create a restricted/unrestricted fund with optional account mappings (income, liability, utilisation, release). Funds drive restriction tracking and the immutable fund ledger.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        name: z.string(),
        code: z.string().describe('Unique per tenant, e.g. FUND-EDU'),
        restriction: z.enum(RESTRICTIONS).default('restricted'),
        purpose: z.string().optional(),
        projectRef: z.string().optional(),
        programRef: z.string().optional(),
        donorId: z.union([z.string(), z.number()]).optional(),
        incomeAccountCode: z.string().optional(),
        liabilityAccountCode: z.string().optional(),
        utilizationAccountCode: z.string().optional(),
        releaseAccountCode: z.string().optional(),
        status: z.enum(FUND_STATUS).optional(),
        notes: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const [incomeAccount, liabilityAccount, utilizationAccount, releaseAccount] = await Promise.all([
        resolveOptionalAccount(tenantId, args.incomeAccountCode),
        resolveOptionalAccount(tenantId, args.liabilityAccountCode),
        resolveOptionalAccount(tenantId, args.utilizationAccountCode),
        resolveOptionalAccount(tenantId, args.releaseAccountCode),
      ])
      const { data } = await api.post<Record<string, unknown>>(
        '/funds',
        {
          tenant: asNumericId(tenantId),
          name: requireString(args.name, 'name'),
          code: requireString(args.code, 'code'),
          restriction: args.restriction ?? 'restricted',
          ...(args.purpose ? { purpose: args.purpose } : {}),
          ...(args.projectRef ? { projectRef: args.projectRef } : {}),
          ...(args.programRef ? { programRef: args.programRef } : {}),
          ...(args.donorId !== undefined ? { donor: asNumericId(requireId(args.donorId, 'donorId')) } : {}),
          ...(incomeAccount ? { incomeAccount } : {}),
          ...(liabilityAccount ? { liabilityAccount } : {}),
          ...(utilizationAccount ? { utilizationAccount } : {}),
          ...(releaseAccount ? { releaseAccount } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.notes ? { notes: args.notes } : {}),
        },
        { tenantId, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const id = asId(data.id) ?? ''
      registerCreated({ kind: 'fixture', id, label: `fund:${args.name}`, tenantId })
      return ok('create_fund', { fund: summarizeFund(data), id })
    },
  )

  /* ── list_funds ──────────────────────────────────────────────────── */
  server(
    {
      name: 'list_funds',
      title: 'List funds',
      description: 'List funds for an organization with their restriction and account mappings.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        status: z.enum(FUND_STATUS).optional(),
        restriction: z.enum(RESTRICTIONS).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.status) where.status = { equals: args.status }
      if (args.restriction) where.restriction = { equals: args.restriction }
      const docs = await api.find<Record<string, unknown>>('funds', where, {
        tenantId,
        limit: args.limit ?? 200,
      })
      return ok('list_funds', { funds: docs.map(summarizeFund), count: docs.length })
    },
  )

  /* ── get_fund_balance ────────────────────────────────────────────── */
  server(
    {
      name: 'get_fund_balance',
      title: 'Get fund balance',
      description:
        'Derived fund balance from the immutable fund ledger: contributed, utilised, released and balance (optionally as-of a date / fiscal year).',
      inputSchema: {
        fundId: z.union([z.string(), z.number()]),
        tenantId: z.union([z.string(), z.number()]).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        fiscalYear: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const fundId = requireId(args.fundId, 'fundId')
      const { data } = await api.get<Record<string, unknown>>(`/funds/${fundId}/balance`, {
        tenantId: args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null,
        query: {
          ...(args.from ? { from: args.from } : {}),
          ...(args.to ? { to: args.to } : {}),
          ...(args.fiscalYear !== undefined ? { fiscalYear: args.fiscalYear } : {}),
        },
      })
      return ok('get_fund_balance', {
        fund: data.fund ?? null,
        contributed: round2(Number(data.contributed ?? 0)),
        utilised: round2(Number(data.utilised ?? 0)),
        released: round2(Number(data.released ?? 0)),
        balance: round2(Number(data.balance ?? 0)),
        asOf: data.asOf ?? null,
      })
    },
  )

  /* ── get_fund_ledger ─────────────────────────────────────────────── */
  server(
    {
      name: 'get_fund_ledger',
      title: 'Get fund ledger',
      description: 'Immutable fund-ledger rows with running balance plus totals for a fund.',
      inputSchema: {
        fundId: z.union([z.string(), z.number()]),
        tenantId: z.union([z.string(), z.number()]).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        fiscalYear: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const fundId = requireId(args.fundId, 'fundId')
      const { data } = await api.get<Record<string, unknown>>(`/funds/${fundId}/ledger`, {
        tenantId: args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null,
        query: {
          ...(args.from ? { from: args.from } : {}),
          ...(args.to ? { to: args.to } : {}),
          ...(args.fiscalYear !== undefined ? { fiscalYear: args.fiscalYear } : {}),
        },
      })
      return ok('get_fund_ledger', {
        fund: data.fund ?? null,
        rows: data.rows ?? [],
        totals: data.totals ?? null,
      })
    },
  )

  /* ── utilize_fund ────────────────────────────────────────────────── */
  server(
    {
      name: 'utilize_fund',
      title: 'Utilise fund',
      description:
        'Spend from a fund. Creates and posts a journal voucher (Dr expense / Cr cash-bank) and appends an immutable utilisation fund-ledger event. Rejects when the fund balance would go negative unless allowOverdraw is set.',
      inputSchema: {
        fundId: z.union([z.string(), z.number()]),
        amount: z.number(),
        date: z.string().describe('AD date YYYY-MM-DD'),
        narration: z.string(),
        expenseAccountCode: z.string().optional(),
        settlementAccountCode: z.string().optional(),
        paymentMethod: z.string().optional(),
        referenceNo: z.string().optional(),
        idempotencyKey: z.string().optional(),
        allowOverdraw: z.boolean().optional(),
        tenantId: z.union([z.string(), z.number()]).optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const fundId = requireId(args.fundId, 'fundId')
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : ''
      const [expenseAccount, settlementAccount] = await Promise.all([
        resolveOptionalAccount(tenantId, args.expenseAccountCode),
        resolveOptionalAccount(tenantId, args.settlementAccountCode),
      ])
      const { data } = await api.post<Record<string, unknown>>(
        `/funds/${fundId}/utilize`,
        {
          amount: round2(Number(args.amount)),
          date: requireString(args.date, 'date'),
          narration: requireString(args.narration, 'narration'),
          ...(expenseAccount ? { expenseAccount } : {}),
          // The endpoint accepts `settlementAccount`; the contract documents
          // `cashOrBank`, so send both for forward compatibility.
          ...(settlementAccount ? { settlementAccount, cashOrBank: settlementAccount } : {}),
          ...(args.paymentMethod ? { paymentMethod: args.paymentMethod } : {}),
          ...(args.referenceNo ? { referenceNo: args.referenceNo } : {}),
          ...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
          ...(args.allowOverdraw ? { allowOverdraw: true } : {}),
        },
        { tenantId: tenantId || null, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const doc = asRecord(data.document)
      if (asId(doc.id)) {
        registerCreated({ kind: 'document', id: asId(doc.id) ?? '', label: 'fund utilisation', tenantId })
      }
      return ok('utilize_fund', {
        documentId: asId(doc.id),
        documentNumber: doc.number ?? null,
        documentStatus: doc.status ?? null,
        journalEntryId: asId(doc.journalEntry),
        fundEvent: data.fundEvent ?? null,
        fundBalance: data.fundBalance ?? null,
        message: data.message ?? null,
      })
    },
  )

  /* ── get_fund_reconciliation ─────────────────────────────────────── */
  server(
    {
      name: 'get_fund_reconciliation',
      title: 'Fund reconciliation',
      description:
        'Compare each fund ledger balance with the GL balance of its mapped accounts. `mismatched` counts funds whose difference exceeds 0.005.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fundId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.get<Record<string, unknown>>('/funds/reconciliation', {
        tenantId,
        query: { tenant: tenantId, ...(args.fundId !== undefined ? { fund: args.fundId } : {}) },
      })
      return ok('get_fund_reconciliation', { funds: data.funds ?? [], mismatched: data.mismatched ?? null })
    },
  )

  /* ── create_membership_type ──────────────────────────────────────── */
  server(
    {
      name: 'create_membership_type',
      title: 'Create membership type',
      description:
        'Create an org-wide membership category/type (fee, duration, lifetime flag, validity rule). Fee schedules and membership transactions reference it.',
      inputSchema: {
        name: z.string(),
        fee: z.number(),
        code: z.string().optional(),
        category: z.enum(MEMBERSHIP_CATEGORIES).optional(),
        durationMonths: z.number().int().min(1).optional(),
        isLifetime: z.boolean().optional(),
        validityRule: z.enum(MEMBERSHIP_VALIDITY_RULES).optional(),
        orgWide: z.boolean().optional(),
        description: z.string().optional(),
        active: z.boolean().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const { data } = await api.post<Record<string, unknown>>(
        '/membership-types',
        {
          name: requireString(args.name, 'name'),
          fee: round2(Number(args.fee)),
          ...(args.code ? { code: args.code } : {}),
          ...(args.category ? { category: args.category } : {}),
          ...(args.durationMonths !== undefined ? { durationMonths: args.durationMonths, periodMonths: args.durationMonths } : {}),
          ...(args.isLifetime !== undefined ? { isLifetime: args.isLifetime } : {}),
          ...(args.validityRule ? { validityRule: args.validityRule } : {}),
          ...(args.orgWide !== undefined ? { orgWide: args.orgWide } : {}),
          ...(args.description ? { description: args.description } : {}),
          ...(args.active !== undefined ? { active: args.active } : {}),
        },
        { tenantId: null, omitTenantQuery: true, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const id = asId(data.id) ?? ''
      return ok('create_membership_type', {
        id,
        name: data.name ?? args.name,
        code: data.code ?? null,
        fee: data.fee ?? args.fee,
        periodMonths: data.periodMonths ?? null,
        durationMonths: data.durationMonths ?? null,
        isLifetime: data.isLifetime ?? null,
        validityRule: data.validityRule ?? null,
      })
    },
  )

  /* ── list_membership_types ───────────────────────────────────────── */
  server(
    {
      name: 'list_membership_types',
      title: 'List membership types',
      description: 'List org-wide membership types (categories) with fee and validity definition.',
      inputSchema: {
        active: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const where: Record<string, unknown> = {}
      if (args.active !== undefined) where.active = { equals: args.active }
      const docs = await api.find<Record<string, unknown>>('membership-types', where, {
        tenantId: null,
        limit: args.limit ?? 200,
      })
      return ok('list_membership_types', {
        types: docs.map((doc) => ({
          id: asId(doc.id),
          name: doc.name ?? null,
          code: doc.code ?? null,
          category: doc.category ?? null,
          fee: doc.fee ?? null,
          durationMonths: doc.durationMonths ?? null,
          isLifetime: doc.isLifetime ?? null,
          validityRule: doc.validityRule ?? null,
          active: doc.active ?? null,
        })),
        count: docs.length,
      })
    },
  )

  /* ── create_membership_fee_schedule ──────────────────────────────── */
  server(
    {
      name: 'create_membership_fee_schedule',
      title: 'Create membership fee schedule',
      description:
        'Create an effective-dated fee schedule for a membership type (optionally per company). Drives fee resolution, discount limits and override authorisation.',
      inputSchema: {
        categoryId: z.union([z.string(), z.number()]),
        effectiveFrom: z.string().describe('AD date YYYY-MM-DD'),
        fee: z.number(),
        tenantId: z.union([z.string(), z.number()]).optional(),
        effectiveTo: z.string().optional(),
        durationMonths: z.number().int().min(1).optional(),
        allowDiscount: z.boolean().optional(),
        maxDiscountPct: z.number().min(0).max(100).optional(),
        allowOverride: z.boolean().optional(),
        overrideRequiresRole: z.array(z.enum(OVERRIDE_ROLES)).optional(),
        approvalThreshold: z.number().min(0).optional(),
        status: z.enum(['active', 'superseded']).optional(),
        notes: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : ''
      const { data } = await api.post<Record<string, unknown>>(
        '/membership-fee-schedules',
        {
          category: asNumericId(requireId(args.categoryId, 'categoryId')),
          effectiveFrom: requireString(args.effectiveFrom, 'effectiveFrom'),
          fee: round2(Number(args.fee)),
          ...(tenantId ? { tenant: asNumericId(tenantId) } : {}),
          ...(args.effectiveTo ? { effectiveTo: args.effectiveTo } : {}),
          ...(args.durationMonths !== undefined ? { durationMonths: args.durationMonths } : {}),
          ...(args.allowDiscount !== undefined ? { allowDiscount: args.allowDiscount } : {}),
          ...(args.maxDiscountPct !== undefined ? { maxDiscountPct: args.maxDiscountPct } : {}),
          ...(args.allowOverride !== undefined ? { allowOverride: args.allowOverride } : {}),
          ...(args.overrideRequiresRole ? { overrideRequiresRole: args.overrideRequiresRole } : {}),
          ...(args.approvalThreshold !== undefined ? { approvalThreshold: args.approvalThreshold } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.notes ? { notes: args.notes } : {}),
        },
        { tenantId: tenantId || null, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const id = asId(data.id) ?? ''
      return ok('create_membership_fee_schedule', {
        id,
        categoryId: asId(asRecord(data.category).id ?? data.category),
        fee: data.fee ?? args.fee,
        effectiveFrom: data.effectiveFrom ?? args.effectiveFrom,
        effectiveTo: data.effectiveTo ?? null,
        durationMonths: data.durationMonths ?? null,
        allowDiscount: data.allowDiscount ?? null,
        maxDiscountPct: data.maxDiscountPct ?? null,
        allowOverride: data.allowOverride ?? null,
        status: data.status ?? null,
        tenantId: asId(asRecord(data.tenant).id ?? data.tenant),
      })
    },
  )

  /* ── resolve_membership_fee_schedule ─────────────────────────────── */
  server(
    {
      name: 'resolve_membership_fee_schedule',
      title: 'Resolve membership fee schedule',
      description:
        'Resolve the active fee schedule for a membership category on a date (tenant-specific first, then org-wide). Returns the schedule or a 404 when none applies.',
      inputSchema: {
        categoryId: z.union([z.string(), z.number()]),
        date: z.string().describe('AD date YYYY-MM-DD'),
        tenantId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null
      const { data } = await api.get<Record<string, unknown>>('/membership-fee-schedules/resolve', {
        tenantId,
        query: {
          category: requireId(args.categoryId, 'categoryId'),
          date: requireString(args.date, 'date'),
          ...(tenantId ? { tenant: tenantId } : {}),
        },
      })
      const schedule = asRecord(data.schedule)
      return ok('resolve_membership_fee_schedule', {
        schedule: Object.keys(schedule).length ? schedule : null,
        resolvedFor: data.resolvedFor ?? null,
      })
    },
  )

  /* ── create_membership_transaction ───────────────────────────────── */
  server(
    {
      name: 'create_membership_transaction',
      title: 'Create membership transaction',
      description:
        'Create a membership fee transaction (new registration, renewal, lifetime or other). Server resolves the fee schedule, validity window, discount limits and overlap policy. Created as draft/submitted; post it through membership_transaction_action.',
      inputSchema: {
        memberId: z.union([z.string(), z.number()]),
        paymentDate: z.string().describe('AD date YYYY-MM-DD'),
        tenantId: z.union([z.string(), z.number()]).optional(),
        categoryId: z.union([z.string(), z.number()]).optional(),
        feeType: z.enum(FEE_TYPES).optional(),
        paymentDateBs: z.string().optional(),
        validFrom: z.string().optional(),
        validTo: z.string().optional(),
        isLifetime: z.boolean().optional(),
        paymentMethod: z.string().optional(),
        cashOrBankCode: z.string().optional(),
        referenceNo: z.string().optional(),
        grossFee: z.number().optional(),
        grossFeeOverride: z.boolean().optional(),
        grossFeeOverrideReason: z.string().optional(),
        grossFeeOverrideAuthorisedBy: z.string().optional(),
        discount: z.number().optional(),
        discountReason: z.string().optional(),
        overrideApplied: z.boolean().optional(),
        overrideAuthorisedBy: z.string().optional(),
        narration: z.string().optional(),
        idempotencyKey: z.string().optional(),
        status: z.enum(['draft', 'submitted']).optional(),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : ''
      const cashOrBank = await resolveOptionalAccount(tenantId, args.cashOrBankCode)
      const { data } = await api.post<Record<string, unknown>>(
        '/membership-transactions',
        {
          member: asNumericId(requireId(args.memberId, 'memberId')),
          paymentDate: requireString(args.paymentDate, 'paymentDate'),
          ...(tenantId ? { tenant: asNumericId(tenantId) } : {}),
          ...(args.categoryId !== undefined
            ? { category: asNumericId(requireId(args.categoryId, 'categoryId')) }
            : {}),
          ...(args.feeType ? { feeType: args.feeType } : {}),
          ...(args.paymentDateBs ? { paymentDateBs: args.paymentDateBs } : {}),
          ...(args.validFrom ? { validFrom: args.validFrom } : {}),
          ...(args.validTo ? { validTo: args.validTo } : {}),
          ...(args.isLifetime !== undefined ? { isLifetime: args.isLifetime } : {}),
          ...(args.paymentMethod ? { paymentMethod: args.paymentMethod } : {}),
          ...(cashOrBank ? { cashOrBank } : {}),
          ...(args.referenceNo ? { referenceNo: args.referenceNo } : {}),
          ...(args.grossFee !== undefined ? { grossFee: round2(args.grossFee) } : {}),
          ...(args.grossFeeOverride ? { grossFeeOverride: true } : {}),
          ...(args.grossFeeOverrideReason ? { grossFeeOverrideReason: args.grossFeeOverrideReason } : {}),
          ...(args.grossFeeOverrideAuthorisedBy
            ? { grossFeeOverrideAuthorisedBy: args.grossFeeOverrideAuthorisedBy }
            : {}),
          ...(args.discount !== undefined ? { discount: round2(args.discount) } : {}),
          ...(args.discountReason ? { discountReason: args.discountReason } : {}),
          ...(args.overrideApplied ? { overrideApplied: true } : {}),
          ...(args.overrideAuthorisedBy ? { overrideAuthorisedBy: args.overrideAuthorisedBy } : {}),
          ...(args.narration ? { narration: args.narration } : {}),
          ...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.fiscalYearId !== undefined
            ? { fiscalYear: asNumericId(requireId(args.fiscalYearId, 'fiscalYearId')) }
            : {}),
        },
        { tenantId: tenantId || null, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const id = asId(data.id) ?? ''
      return ok('create_membership_transaction', {
        transaction: summarizeMembershipTransaction(data),
        id,
        transactionId: id,
      })
    },
  )

  /* ── get_membership_transaction ──────────────────────────────────── */
  server(
    {
      name: 'get_membership_transaction',
      title: 'Get membership transaction',
      description: 'Read one membership transaction with its computed fee, validity window, status and audit timestamps.',
      inputSchema: {
        transactionId: z.union([z.string(), z.number()]),
        tenantId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const transactionId = requireId(args.transactionId, 'transactionId')
      const { data } = await api.get<Record<string, unknown>>(`/membership-transactions/${transactionId}`, {
        tenantId: args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null,
        query: { depth: 0 },
      })
      const doc = asRecord((data as Record<string, unknown>).doc ?? data)
      return ok('get_membership_transaction', { transaction: summarizeMembershipTransaction(doc) })
    },
  )

  /* ── list_membership_transactions ────────────────────────────────── */
  server(
    {
      name: 'list_membership_transactions',
      title: 'List membership transactions',
      description: 'List membership transactions for an organization, optionally filtered by member, status or fee type.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        memberId: z.union([z.string(), z.number()]).optional(),
        status: z.string().optional(),
        feeType: z.enum(FEE_TYPES).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const where: Record<string, unknown> = { tenant: { equals: tenantId } }
      if (args.memberId !== undefined) where.member = { equals: args.memberId }
      if (args.status) where.status = { equals: args.status }
      if (args.feeType) where.feeType = { equals: args.feeType }
      const docs = await api.find<Record<string, unknown>>('membership-transactions', where, {
        tenantId,
        limit: args.limit ?? 200,
      })
      return ok('list_membership_transactions', {
        transactions: docs.map(summarizeMembershipTransaction),
        count: docs.length,
      })
    },
  )

  /* ── membership_transaction_action ───────────────────────────────── */
  server(
    {
      name: 'membership_transaction_action',
      title: 'Membership transaction lifecycle action',
      description:
        'Run a membership transaction transition through its real endpoint: submit → approve → post, or reject / cancel / reverse. Posting creates the membership receipt + journal entry; reversing voids it.',
      inputSchema: {
        transactionId: z.union([z.string(), z.number()]),
        action: z.enum(MEMBERSHIP_TRANSACTION_ACTIONS),
        reason: z.string().optional(),
        tenantId: z.union([z.string(), z.number()]).optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const transactionId = requireId(args.transactionId, 'transactionId')
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null
      const { data } = await api.post<Record<string, unknown>>(
        `/membership-transactions/${transactionId}/${args.action}`,
        args.reason ? { reason: args.reason, rejectionReason: args.reason, reversalReason: args.reason } : {},
        { tenantId, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const transaction = asRecord(data.transaction)
      return ok('membership_transaction_action', {
        action: args.action,
        transaction: summarizeMembershipTransaction(transaction),
        documentId: asId(data.document) ?? asId(asRecord(data.receipt).id) ?? asId(transaction.document),
        receiptNumber: data.receiptNumber ?? transaction.receiptNumber ?? null,
        journalEntryId: asId(data.journalEntry) ?? asId(transaction.journalEntry),
        reversal: data.reversal ?? null,
        message: data.message ?? null,
      })
    },
  )

  /* ── get_membership_history ──────────────────────────────────────── */
  server(
    {
      name: 'get_membership_history',
      title: 'Member membership history',
      description:
        'Membership history for one member: transactions, receipts, current validity window and outstanding dues.',
      inputSchema: {
        memberId: z.union([z.string(), z.number()]),
        tenantId: z.union([z.string(), z.number()]).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const memberId = requireId(args.memberId, 'memberId')
      const { data } = await api.get<Record<string, unknown>>(`/members/${memberId}/membership-history`, {
        tenantId: args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null,
      })
      return ok('get_membership_history', { history: data })
    },
  )

  /* ── list_expiring_members ───────────────────────────────────────── */
  server(
    {
      name: 'list_expiring_members',
      title: 'List expiring members',
      description: 'Members whose current membership expires within N days (default 30).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        days: z.number().int().min(1).max(3650).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.get<Record<string, unknown>>('/members/expiring', {
        tenantId,
        query: { tenant: tenantId, days: args.days ?? 30 },
      })
      return ok('list_expiring_members', { result: data })
    },
  )

  /* ── list_fixed_assets ───────────────────────────────────────────── */
  server(
    {
      name: 'list_fixed_assets',
      title: 'List fixed assets',
      description:
        'List fixed-asset register rows for an organization (posting side effect of capitalised in-kind donations and asset purchases).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const docs = await api.find<Record<string, unknown>>(
        'fixed-assets',
        { tenant: { equals: tenantId } },
        { tenantId, limit: args.limit ?? 200 },
      )
      return ok('list_fixed_assets', {
        assets: docs.map((doc) => ({
          id: asId(doc.id),
          code: doc.code ?? null,
          name: doc.name ?? null,
          category: doc.category ?? null,
          purchaseDate: doc.purchaseDate ?? null,
          purchaseCost: doc.purchaseCost ?? null,
          salvageValue: doc.salvageValue ?? null,
          usefulLifeYears: doc.usefulLifeYears ?? null,
          status: doc.status ?? null,
          tenantId: asId(asRecord(doc.tenant).id ?? doc.tenant),
        })),
        count: docs.length,
      })
    },
  )

  /* ── list_stock_movements ────────────────────────────────────────── */
  server(
    {
      name: 'list_stock_movements',
      title: 'List stock movements',
      description:
        'List stock-movement (inventory ledger) rows for an organization, including donated inventory received.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        limit: z.number().int().min(1).max(500).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const docs = await api.find<Record<string, unknown>>(
        'stock-movements',
        { tenant: { equals: tenantId } },
        { tenantId, limit: args.limit ?? 200 },
      )
      return ok('list_stock_movements', {
        movements: docs.map((doc) => ({
          id: asId(doc.id),
          itemId: asId(asRecord(doc.item).id ?? doc.item),
          docId: asId(asRecord(doc.doc).id ?? doc.doc),
          date: doc.date ?? null,
          qtyIn: doc.qtyIn ?? null,
          qtyOut: doc.qtyOut ?? null,
          unitCost: doc.unitCost ?? null,
          location: doc.location ?? null,
          tenantId: asId(asRecord(doc.tenant).id ?? doc.tenant),
        })),
        count: docs.length,
      })
    },
  )

  /* ── document_approval_action ────────────────────────────────────── */
  server(
    {
      name: 'document_approval_action',
      title: 'Document approval action',
      description:
        'Submit/approve/reject a donation or membership receipt through the document approval workflow. Posting then requires approval only when the company enables the policy.',
      inputSchema: {
        documentId: z.union([z.string(), z.number()]),
        action: z.enum(DOCUMENT_APPROVAL_ACTIONS),
        reason: z.string().optional(),
        tenantId: z.union([z.string(), z.number()]).optional(),
        sessionLabel: z.string().optional(),
      },
      destructive: true,
      idempotent: false,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      assertWritable()
      await ensureSystemSession()
      const documentId = requireId(args.documentId, 'documentId')
      const tenantId = args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null
      const { data } = await api.post<Record<string, unknown>>(
        `/documents/${documentId}/${args.action}`,
        args.reason ? { reason: args.reason, rejectionReason: args.reason } : {},
        { tenantId, sessionLabel: args.sessionLabel ?? 'system' },
      )
      const doc = asRecord(((data as Record<string, unknown>).doc ?? data) as Record<string, unknown>)
      const approval = asRecord(doc.approval)
      return ok('document_approval_action', {
        action: args.action,
        documentId: asId(doc.id) ?? documentId,
        status: doc.status ?? null,
        approvalStatus: approval.approvalStatus ?? null,
        submittedBy: approval.submittedBy ?? null,
        submittedAt: approval.submittedAt ?? null,
        approvedBy: approval.approvedBy ?? null,
        approvedAt: approval.approvedAt ?? null,
        rejectedBy: approval.rejectedBy ?? null,
        rejectedAt: approval.rejectedAt ?? null,
        message: data.message ?? null,
        error: data.error ?? null,
      })
    },
  )
}
