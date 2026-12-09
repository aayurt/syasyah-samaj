/**
 * Billing Settings tools.
 *
 * `billing-settings` is a Payload global that points at the default ledger
 * accounts used when posting vouchers. It is *not* tenant-scoped, so tests that
 * exercise document posting must point it at the test organization's accounts
 * and restore the previous values afterwards.
 */

import { z } from 'zod'

import { api } from '../http/client.js'
import type { ToolRegister } from '../mcp/registry.js'
import { ok, runTool, type ToolResponse } from '../types.js'
import { asId, assertWritable, ensureSystemSession, requireId } from './shared.js'
import { loadAccounts } from './accountingSetup.js'
import { registerCreated } from '../state/registry.js'

const SETTINGS_PATH = '/globals/billing-settings'

/** Account-valued fields on the billing-settings global. */
export const BILLING_ACCOUNT_FIELDS = [
  'receivableAccount',
  'payableAccount',
  'revenueAccount',
  'expenseAccount',
  'taxAccount',
  'cashAccount',
  'bankAccount',
  'pettyCashAccount',
  'membershipFeeAccount',
  'donationAccount',
  'inventoryAccount',
  'cogsAccount',
  'interIllakaClearingAccount',
  'returnsAccount',
  'accruedPayableAccount',
  'depreciationAccount',
  'accumulatedDepreciationAccount',
  'fixedAssetCostAccount',
  'disposalGainLossAccount',
] as const

export type BillingAccountField = (typeof BILLING_ACCOUNT_FIELDS)[number]

/** Policy groups added for donation/membership posting. */
export const POLICY_GROUPS = {
  donationPolicy: {
    accounts: [
      'unrestrictedIncomeAccount',
      'restrictedIncomeAccount',
      'deferredLiabilityAccount',
      'refundableAdvanceAccount',
      'inKindAssetCostAccount',
      'inKindExpenseAccount',
    ],
    scalars: [
      'restrictedHandling',
      'donatedServicesPolicy',
      'inKindAssetPolicy',
      'inKindConsumablePolicy',
      'donationApprovalEnabled',
      'allowFundOverdraw',
    ],
  },
  membershipPolicy: {
    accounts: [
      'deferredMembershipIncomeAccount',
      'membershipFeeIncomeAccount',
      'membershipDiscountAccount',
    ],
    scalars: ['deferralPolicy', 'membershipApprovalEnabled', 'prorateRefunds'],
  },
} as const

type PolicyGroupName = keyof typeof POLICY_GROUPS

export interface BillingSettingsSnapshot {
  capturedAt: string
  tenantId: string | null
  accounts: Partial<Record<BillingAccountField, string | null>>
  policies?: Record<string, Record<string, unknown> | null>
}

function settingsIdOf(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'object') return asId((value as { id?: unknown }).id)
  return asId(value)
}

/**
 * Relationship writes need numeric ids — Payload rejects stringified ids with
 * "This field has an invalid selection". Snapshots store ids as strings for
 * readability; convert back when composing an update body.
 */
function relationshipIdOf(value: unknown): string | number | null {
  const id = settingsIdOf(value)
  if (id == null) return null
  return /^\d+$/.test(id) ? Number(id) : id
}

async function readSettings() {
  await ensureSystemSession()
  const { data } = await api.get<Record<string, unknown>>(SETTINGS_PATH, {
    tenantId: null,
    omitTenantQuery: true,
  })
  return data
}

function snapshotOf(settings: Record<string, unknown>, tenantId: string | null): BillingSettingsSnapshot {
  const accounts: Partial<Record<BillingAccountField, string | null>> = {}
  for (const field of BILLING_ACCOUNT_FIELDS) {
    accounts[field] = settingsIdOf(settings[field])
  }
  const policies: Record<string, Record<string, unknown> | null> = {}
  for (const groupName of Object.keys(POLICY_GROUPS) as PolicyGroupName[]) {
    const group = settings[groupName] as Record<string, unknown> | null | undefined
    if (!group) {
      policies[groupName] = null
      continue
    }
    const captured: Record<string, unknown> = {}
    for (const field of POLICY_GROUPS[groupName].accounts) captured[field] = settingsIdOf(group[field])
    for (const field of POLICY_GROUPS[groupName].scalars) captured[field] = group[field] ?? null
    policies[groupName] = captured
  }
  return { capturedAt: new Date().toISOString(), tenantId, accounts, policies }
}

export function registerBillingSettingsTools(server: ToolRegister): void {
  server(
    {
      name: 'get_billing_settings',
      title: 'Get billing settings',
      description:
        'Read the global billing settings (default posting accounts, active fiscal year, freeze date). These defaults are shared by every company, which is why tests must snapshot and restore them.',
      inputSchema: {},
      readOnly: true,
    },
    async (): Promise<ToolResponse<Record<string, unknown>>> =>
      runTool('get_billing_settings', async () => {
        const settings = await readSettings()
        const accounts: Record<string, unknown> = {}
        for (const field of BILLING_ACCOUNT_FIELDS) {
          const value = settings[field] as Record<string, unknown> | null | undefined
          accounts[field] = value
            ? { id: asId(value.id), code: value.code ?? null, name: value.name ?? null, tenant: settingsIdOf(value.tenant) }
            : null
        }
        return {
          data: {
            accounts,
            policies: Object.fromEntries(
              (Object.keys(POLICY_GROUPS) as PolicyGroupName[]).map((groupName) => [
                groupName,
                (settings[groupName] as Record<string, unknown> | null | undefined) ?? null,
              ]),
            ),
            activeFiscalYear: settingsIdOf(settings.activeFiscalYear),
            freezeDate: settings.freezeDate ?? null,
            transactionTypeToggles: settings.transactionTypeToggles ?? null,
            snapshot: snapshotOf(settings, null),
          },
        }
      }),
  )

  server(
    {
      name: 'configure_billing_settings',
      title: 'Configure billing settings',
      description:
        'Point the global billing settings at a test organization\'s ledger accounts (by account code). Returns the previous values as a snapshot so callers can restore them with restore_billing_settings. Tests must restore the snapshot when they finish.',
      inputSchema: {
        tenantId: z.union([z.string(), z.number()]).describe('Organization that owns the referenced accounts'),
        accounts: z
          .object({
            receivableAccount: z.string().optional(),
            payableAccount: z.string().optional(),
            revenueAccount: z.string().optional(),
            expenseAccount: z.string().optional(),
            taxAccount: z.string().optional(),
            cashAccount: z.string().optional(),
            bankAccount: z.string().optional(),
            pettyCashAccount: z.string().optional(),
            membershipFeeAccount: z.string().optional(),
            donationAccount: z.string().optional(),
            inventoryAccount: z.string().optional(),
            cogsAccount: z.string().optional(),
            interIllakaClearingAccount: z.string().optional(),
            returnsAccount: z.string().optional(),
            accruedPayableAccount: z.string().optional(),
            depreciationAccount: z.string().optional(),
            accumulatedDepreciationAccount: z.string().optional(),
            fixedAssetCostAccount: z.string().optional(),
            disposalGainLossAccount: z.string().optional(),
          })
          .describe('Account codes (within tenantId) keyed by billing-settings field'),
        donationPolicy: z
          .object({
            restrictedHandling: z.enum(['income', 'deferred-liability', 'refundable-advance']).optional(),
            donatedServicesPolicy: z.enum(['memo-only', 'income-and-expense']).optional(),
            inKindAssetPolicy: z.enum(['capitalise', 'expense']).optional(),
            inKindConsumablePolicy: z.enum(['inventory', 'expense']).optional(),
            donationApprovalEnabled: z.boolean().optional(),
            allowFundOverdraw: z.boolean().optional(),
            unrestrictedIncomeAccount: z.string().nullable().optional(),
            restrictedIncomeAccount: z.string().nullable().optional(),
            deferredLiabilityAccount: z.string().nullable().optional(),
            refundableAdvanceAccount: z.string().nullable().optional(),
            inKindAssetCostAccount: z.string().nullable().optional(),
            inKindExpenseAccount: z.string().nullable().optional(),
          })
          .optional()
          .describe('Donation posting policy; account-valued keys take account codes, or null to clear the mapping'),
        membershipPolicy: z
          .object({
            deferralPolicy: z.enum(['recognise-immediately', 'defer']).optional(),
            membershipApprovalEnabled: z.boolean().optional(),
            prorateRefunds: z.boolean().optional(),
            deferredMembershipIncomeAccount: z.string().nullable().optional(),
            membershipFeeIncomeAccount: z.string().nullable().optional(),
            membershipDiscountAccount: z.string().nullable().optional(),
          })
          .optional()
          .describe('Membership fee recognition policy; account-valued keys take account codes, or null to clear the mapping'),
        freezeDate: z.string().nullable().optional().describe('YYYY-MM-DD, or null to clear'),
        activeFiscalYearId: z.union([z.string(), z.number()]).nullable().optional(),
      },
      destructive: true,
      idempotent: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> =>
      runTool('configure_billing_settings', async () => {
        assertWritable()
        const tenantId = requireId(args.tenantId, 'tenantId')
        const settings = await readSettings()
        const before = snapshotOf(settings, tenantId)
        const accounts = await loadAccounts(tenantId)
        const byCode = new Map(accounts.map((account) => [String(account.code ?? '').toUpperCase(), account]))

        const body: Record<string, unknown> = {}
        const resolved: Array<{ field: string; code: string; id: string | number; name: string }> = []
        const missing: string[] = []
        for (const [field, code] of Object.entries(args.accounts ?? {}) as Array<[string, string]>) {
          if (!code) continue
          const account = byCode.get(code.toUpperCase())
          if (!account) {
            missing.push(`${field}:${code}`)
            continue
          }
          const accountId = asId(account.id) ?? ''
          const id = /^\d+$/.test(accountId) ? Number(accountId) : accountId
          if (!id) {
            missing.push(`${field}:${code} (missing id)`)
            continue
          }
          body[field] = id
          resolved.push({ field, code, id, name: String(account.name ?? '') })
        }
        if (missing.length) {
          throw new Error(`Unknown account code(s) for tenant ${tenantId}: ${missing.join(', ')}`)
        }

        const policyVerified: Array<Record<string, unknown>> = []
        for (const groupName of Object.keys(POLICY_GROUPS) as PolicyGroupName[]) {
          const provided = args[groupName] as Record<string, unknown> | undefined
          if (!provided) continue
          const spec = POLICY_GROUPS[groupName]
          const existing = (settings[groupName] as Record<string, unknown> | null | undefined) ?? {}
          const merged: Record<string, unknown> = {}
          for (const field of spec.accounts) {
            const code = provided[field]
            if (typeof code === 'string' && code) {
              const account = byCode.get(code.toUpperCase())
              if (!account) {
                missing.push(`${groupName}.${field}:${code}`)
                continue
              }
              const accountId = asId(account.id) ?? ''
              const id = /^\d+$/.test(accountId) ? Number(accountId) : accountId
              merged[field] = id
              resolved.push({ field: `${groupName}.${field}`, code, id, name: String(account.name ?? '') })
            } else if (code === null) {
              merged[field] = null
            } else {
              merged[field] = relationshipIdOf(existing[field])
            }
          }
          for (const field of spec.scalars) {
            if (provided[field] !== undefined) merged[field] = provided[field]
            else merged[field] = existing[field] ?? null
          }
          body[groupName] = merged
        }
        if (missing.length) {
          throw new Error(`Unknown account code(s) for tenant ${tenantId}: ${missing.join(', ')}`)
        }
        if (args.freezeDate !== undefined) body.freezeDate = args.freezeDate
        if (args.activeFiscalYearId !== undefined) {
          body.activeFiscalYear = args.activeFiscalYearId ? String(args.activeFiscalYearId) : null
        }
        if (Object.keys(body).length === 0) {
          return ok('configure_billing_settings', { updated: 0, resolved, previous: before })
        }

        await api.post<Record<string, unknown>>(SETTINGS_PATH, body, { tenantId: null, omitTenantQuery: true })
        const afterSettings = await readSettings()
        const verified: Array<Record<string, unknown>> = []
        let allApplied = true
        for (const entry of resolved) {
          const actual = settingsIdOf(afterSettings[entry.field])
          const applied = String(actual ?? '') === String(entry.id)
          if (!applied) allApplied = false
          verified.push({ field: entry.field, expected: entry.id, actual })
        }
        for (const groupName of Object.keys(POLICY_GROUPS) as PolicyGroupName[]) {
          const provided = args[groupName] as Record<string, unknown> | undefined
          if (!provided) continue
          const spec = POLICY_GROUPS[groupName]
          const actualGroup = (afterSettings[groupName] as Record<string, unknown> | null | undefined) ?? {}
          for (const field of spec.accounts) {
            if (provided[field] === undefined) continue
            const actual = settingsIdOf(actualGroup[field])
            const expected =
              typeof provided[field] === 'string' && provided[field]
                ? String(resolved.find((r) => r.field === `${groupName}.${field}`)?.id ?? '')
                : null
            const applied = String(actual ?? '') === expected
            if (!applied) allApplied = false
            policyVerified.push({ field: `${groupName}.${field}`, expected, actual })
          }
          for (const field of spec.scalars) {
            if (provided[field] === undefined) continue
            const applied = actualGroup[field] === provided[field]
            if (!applied) allApplied = false
            policyVerified.push({ field: `${groupName}.${field}`, expected: provided[field], actual: actualGroup[field] ?? null })
          }
        }
        const after = snapshotOf(afterSettings, tenantId)
        for (const entry of resolved) {
          registerCreated({
            kind: 'fixture',
            id: String(entry.id),
            label: `billing-settings:${entry.field}=${entry.code}`,
            tenantId,
            meta: { previous: before.accounts[entry.field as BillingAccountField] ?? null },
          })
        }
        return ok(
          'configure_billing_settings',
          { updated: resolved.length, resolved, verified, policyVerified, previous: before, after },
          {
            checks: [
              {
                name: 'BILLING-SETTINGS-APPLIED',
                passed: allApplied,
                expected: 'every supplied account persisted on billing-settings',
                actual: [...verified, ...policyVerified],
                severity: allApplied ? 'info' : 'high',
              },
            ],
          },
        )
      }),
  )

  server(
    {
      name: 'restore_billing_settings',
      title: 'Restore billing settings',
      description:
        'Restore the billing-settings global from a snapshot previously returned by configure_billing_settings or get_billing_settings.',
      inputSchema: {
        snapshot: z.object({
          capturedAt: z.string().optional(),
          tenantId: z.union([z.string(), z.number()]).nullable().optional(),
          accounts: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
          policies: z.record(z.string(), z.record(z.string(), z.unknown()).nullable()).optional(),
        }),
      },
      destructive: true,
      idempotent: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> =>
      runTool<Record<string, unknown>>('restore_billing_settings', async () => {
        assertWritable()
        const body: Record<string, unknown> = {}
        const entries = Object.entries(args.snapshot.accounts ?? {})
        for (const [field, value] of entries) {
          if (!BILLING_ACCOUNT_FIELDS.includes(field as BillingAccountField)) continue
          const text = value == null ? null : String(value)
          body[field] = text !== null && /^\d+$/.test(text) ? Number(text) : text
        }
        for (const [groupName, rawGroupValue] of Object.entries(args.snapshot.policies ?? {})) {
          if (!(groupName in POLICY_GROUPS) || rawGroupValue == null) continue
          const groupValue = rawGroupValue as Record<string, unknown>
          const spec = POLICY_GROUPS[groupName as PolicyGroupName]
          const restored: Record<string, unknown> = {}
          for (const field of spec.accounts) {
            if (!(field in groupValue)) continue
            const value = groupValue[field]
            const text = value == null ? null : String(value)
            restored[field] = text !== null && /^\d+$/.test(text) ? Number(text) : text
          }
          for (const field of spec.scalars) {
            if (field in groupValue) restored[field] = groupValue[field]
          }
          if (Object.keys(restored).length) body[groupName] = restored
        }
        if (Object.keys(body).length === 0) {
          return ok('restore_billing_settings', { restored: 0, skipped: entries.length })
        }
        await api.post<Record<string, unknown>>(SETTINGS_PATH, body, { tenantId: null, omitTenantQuery: true })
        const settings = await readSettings()
        const mismatches: Array<Record<string, unknown>> = []
        for (const [field, value] of Object.entries(body)) {
          if (field in POLICY_GROUPS) {
            const groupActual = (settings[field] as Record<string, unknown> | null | undefined) ?? {}
            const groupExpected = value as Record<string, unknown>
            for (const [subField, subValue] of Object.entries(groupExpected)) {
              const actual =
                POLICY_GROUPS[field as PolicyGroupName].accounts.includes(subField as never)
                  ? settingsIdOf(groupActual[subField])
                  : (groupActual[subField] ?? null)
              const expected = subValue == null ? null : typeof subValue === 'object' ? null : subValue
              const compareActual = actual == null ? null : typeof actual === 'string' && /^\d+$/.test(actual) ? Number(actual) : actual
              if (String(compareActual ?? '') !== String(expected ?? '')) {
                mismatches.push({ field: `${field}.${subField}`, expected, actual })
              }
            }
            continue
          }
          const actual = settingsIdOf(settings[field])
          const expected = value == null ? null : String(value)
          if ((actual ?? null) !== expected) mismatches.push({ field, expected, actual })
        }
        return ok(
          'restore_billing_settings',
          { restored: Object.keys(body).length, mismatches },
          {
            checks: [
              {
                name: 'BILLING-SETTINGS-RESTORED',
                passed: mismatches.length === 0,
                expected: 'billing settings restored to snapshot',
                actual: mismatches,
                severity: mismatches.length === 0 ? 'info' : 'high',
              },
            ],
          },
        )
      }),
  )
}
