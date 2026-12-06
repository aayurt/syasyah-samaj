/**
 * Report tools: read-only wrappers around the application's own accounting
 * report endpoints. These expose what the app *reports*; the independent
 * validation engine (see validationEngine) recomputes the same figures from
 * raw transactions and compares them against these values.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import { ok, type ToolResponse } from '../types.js'
import type { ToolRegister } from '../mcp/registry.js'
import { asId, ensureSystemSession, requireId, requireString, resolveFiscalYear } from './shared.js'

const DAYBOOK_TYPES = ['cash', 'petty-cash', 'sales', 'purchase', 'journal', 'all'] as const
const CONSOLIDATED_REPORTS = ['trial-balance', 'profit-loss', 'balance-sheet'] as const

function periodQuery(fiscalYearId?: string, from?: string, to?: string): Record<string, unknown> {
  return {
    ...(fiscalYearId ? { fiscalYear: fiscalYearId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  }
}

export function registerReportTools(server: ToolRegister): void {
  /* ── get_trial_balance ───────────────────────────────────────────── */
  server(
    {
      name: 'get_trial_balance',
      title: 'Get trial balance',
      description:
        'Fetch the trial balance (per-account debit/credit/balance and totals) from the app for an organization and period. Use validationEngine.computeTrialBalance to independently recompute it from raw journal entries.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const fiscalYearId = asId(fiscalYear.id) ?? undefined
      const { data } = await api.get<Record<string, unknown>>('/journal-entries/trial-balance', {
        query: { tenant: tenantId, ...periodQuery(fiscalYearId, args.from, args.to) },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_trial_balance', { tenantId, fiscalYearId: fiscalYearId ?? null, trialBalance: data })
    },
  )

  /* ── get_ledger ──────────────────────────────────────────────────── */
  server(
    {
      name: 'get_ledger',
      title: 'Get account ledger',
      description:
        'Fetch the posted ledger for one account (running balance and entries) for a period. Resolve the account by code or id.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        accountId: z.union([z.string(), z.number()]).optional(),
        accountCode: z.string().optional(),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      let accountId = args.accountId !== undefined ? requireId(args.accountId, 'accountId') : undefined
      if (!accountId && args.accountCode) {
        const match = await api.findOne<Record<string, unknown>>(
          'gl-accounts',
          { tenant: { equals: tenantId }, code: { equals: requireString(args.accountCode, 'accountCode') } },
          { tenantId },
        )
        if (!match) throw new Error(`Account code not found: ${args.accountCode}`)
        accountId = asId(match.id) ?? undefined
      }
      if (!accountId) throw new Error('Provide accountId or accountCode.')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const { data } = await api.get<Record<string, unknown>>('/journal-entries/ledger', {
        query: {
          tenant: tenantId,
          account: accountId,
          ...periodQuery(asId(fiscalYear.id) ?? undefined, args.from, args.to),
        },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_ledger', { tenantId, accountId, ledger: data })
    },
  )

  /* ── get_profit_and_loss ─────────────────────────────────────────── */
  server(
    {
      name: 'get_profit_and_loss',
      title: 'Get profit & loss statement',
      description:
        'Fetch the app-computed profit & loss statement (income, expenses, gross/net profit) for a period. Recompute independently with validationEngine.computeProfitAndLoss.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const { data } = await api.get<Record<string, unknown>>('/journal-entries/profit-loss', {
        query: { tenant: tenantId, ...periodQuery(asId(fiscalYear.id) ?? undefined, args.from, args.to) },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_profit_and_loss', { tenantId, profitAndLoss: data })
    },
  )

  /* ── get_balance_sheet ───────────────────────────────────────────── */
  server(
    {
      name: 'get_balance_sheet',
      title: 'Get balance sheet',
      description:
        'Fetch the app-computed balance sheet (assets, liabilities, equity, warnings) for a period. Recompute independently with validationEngine.computeBalanceSheet and verify A = L + E.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        bsYear: z.number().int().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const fiscalYear = await resolveFiscalYear(tenantId, {
        id: args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
        bsYear: args.bsYear,
      })
      const { data } = await api.get<Record<string, unknown>>('/journal-entries/balance-sheet', {
        query: { tenant: tenantId, ...periodQuery(asId(fiscalYear.id) ?? undefined, args.from, args.to) },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_balance_sheet', { tenantId, balanceSheet: data })
    },
  )

  /* ── get_account_balances ────────────────────────────────────────── */
  server(
    {
      name: 'get_account_balances',
      title: 'Get GL account balances',
      description:
        'Fetch per-account debit/credit/balance sums from the app (optionally scoped to a fiscal year). Useful for spot checks against the independent engine.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.get<Record<string, unknown>>('/gl-accounts/balances', {
        query: {
          tenant: tenantId,
          ...(args.fiscalYearId !== undefined ? { fiscalYear: requireId(args.fiscalYearId, 'fiscalYearId') } : {}),
        },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_account_balances', { tenantId, balances: data })
    },
  )

  /* ── get_daybook ─────────────────────────────────────────────────── */
  server(
    {
      name: 'get_daybook',
      title: 'Get daybook',
      description: 'Fetch the daybook (cash, petty-cash, sales, purchase, journal or all) for a date range.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        type: z.enum(DAYBOOK_TYPES).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.get<Record<string, unknown>>('/journal-entries/daybook', {
        query: {
          tenant: tenantId,
          type: args.type ?? 'all',
          ...(args.from ? { from: args.from } : {}),
          ...(args.to ? { to: args.to } : {}),
        },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_daybook', { tenantId, type: args.type ?? 'all', daybook: data })
    },
  )

  /* ── get_aging ───────────────────────────────────────────────────── */
  server(
    {
      name: 'get_aging',
      title: 'Get receivables/payables aging',
      description:
        'Fetch accounts-receivable (ar) or accounts-payable (ap) aging buckets at a date. Validates that party balances reconcile with ledger control accounts.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        side: z.enum(['ar', 'ap']),
        asOf: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      const { data } = await api.get<Record<string, unknown>>('/documents/aging', {
        query: {
          side: args.side,
          tenant: tenantId,
          ...(args.asOf ? { asOf: args.asOf } : {}),
        },
        tenantId,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_aging', { tenantId, side: args.side, aging: data })
    },
  )

  /* ── get_chart_of_accounts ───────────────────────────────────────── */
  server(
    {
      name: 'get_chart_of_accounts',
      title: 'Get chart of accounts',
      description:
        'Fetch the account tree (or a flat list) with account types, classes and posting flags. Use it to discover the accounts a scenario needs (cash, bank, receivable, payable, income, expense, VAT).',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]),
        flat: z.boolean().optional().describe('Return a flat list instead of the tree'),
        limit: z.number().int().min(1).max(2000).optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const tenantId = requireId(args.tenantId, 'tenantId')
      if (args.flat) {
        const accounts = await api.listAll<Record<string, unknown>>('gl-accounts', {
          tenantId,
          limit: args.limit ?? 500,
        })
        return ok('get_chart_of_accounts', {
          tenantId,
          flat: true,
          accounts: accounts.map((account) => ({
            id: asId(account.id),
            code: account.code ?? null,
            name: account.name ?? null,
            type: account.type ?? null,
            class: account.class ?? null,
            groupId: asId(account.group),
            parentId: asId(account.parent),
            active: account.active !== false,
            postingAllowed: account.postingAllowed !== false,
          })),
          count: accounts.length,
        })
      }
      const { data } = await api.get<Record<string, unknown>>('/gl-accounts/tree', {
        query: { tenant: tenantId },
        tenantId,
      })
      return ok('get_chart_of_accounts', { tenantId, flat: false, tree: data })
    },
  )

  /* ── get_consolidated_report ─────────────────────────────────────── */
  server(
    {
      name: 'get_consolidated_report',
      title: 'Get consolidated group report',
      description:
        'Fetch a consolidated (central + child companies) trial balance, P&L or balance sheet. Only central roles may call this, which is itself a useful RBAC check.',
      inputSchema: {
        report: z.enum(CONSOLIDATED_REPORTS),
        tenantId: z.union([z.string(), z.number()]).optional().describe('Parent company scope'),
        fiscalYearId: z.union([z.string(), z.number()]).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sessionLabel: z.string().optional(),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> => {
      await ensureSystemSession()
      const { data } = await api.get<Record<string, unknown>>(`/journal-entries/consolidated-${args.report}`, {
        query: {
          ...(args.tenantId !== undefined ? { tenant: requireId(args.tenantId, 'tenantId') } : {}),
          ...periodQuery(
            args.fiscalYearId !== undefined ? requireId(args.fiscalYearId, 'fiscalYearId') : undefined,
            args.from,
            args.to,
          ),
        },
        tenantId: args.tenantId !== undefined ? requireId(args.tenantId, 'tenantId') : null,
        sessionLabel: args.sessionLabel ?? 'system',
      })
      return ok('get_consolidated_report', { report: args.report, data })
    },
  )
}
