/**
 * Deterministic baseline blueprints and name/code generators.
 *
 * Everything here is pure: given the same kind + run id the produced names,
 * codes and module flags are byte-for-byte identical. That is what makes test
 * data reproducible and what makes cleanup safe — the generated organisation
 * name always embeds the configured test marker (`MCP-TEST` by default) and the
 * run id, and cleanup refuses to touch anything that lacks those two facts.
 */

import type { BaselineKind } from './contract.js'

/** Password given to every generated company-admin login. */
export const TEST_ADMIN_PASSWORD = 'MCP-Test-Passw0rd!'

export interface BaselineSpec {
  kind: BaselineKind
  /** Human readable profile name appended to the organisation name. */
  name: string
  /** `configuration.organisationType` value understood by the app. */
  organisationType: string
  isNonProfit: boolean
  vatEnabled: boolean
  /** Module toggles for `configuration.modules`. Inventory implies sales+purchases. */
  modules: Record<string, boolean>
  /** True when stock tracking (inventory module) is part of the profile. */
  inventory: boolean
  /** True when membership/donation fixtures should be attempted. */
  membership: boolean
}

/**
 * The six required profiles.
 *
 * Contract notes (verified live against POST /api/tenants):
 *  - `type: 'central'` is a standalone parent company; only super-admin may
 *    create one (the service account is super-admin).
 *  - `configuration.organisationType` accepts general/trading/service/
 *    non-profit/membership/other.
 *  - `configuration.modules` accepts boolean flags; inventory requires the
 *    sales and purchases modules, so those stay on for inventory profiles.
 *  - `vatEnabled` is stored regardless of profit status. The UI only surfaces
 *    it for non-profits, but the API accepts and persists the flag, which is
 *    exactly what a VAT-vs-non-VAT baseline needs to prove.
 */
export const BASELINE_SPECS: Record<BaselineKind, BaselineSpec> = {
  'normal-business': {
    kind: 'normal-business',
    name: 'Normal Business',
    organisationType: 'general',
    isNonProfit: false,
    vatEnabled: true,
    modules: {
      sales: true,
      purchases: true,
      inventory: true,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: false,
      donations: false,
    },
    inventory: true,
    membership: false,
  },
  'non-profit': {
    kind: 'non-profit',
    name: 'Non Profit',
    organisationType: 'non-profit',
    isNonProfit: true,
    vatEnabled: false,
    modules: {
      sales: false,
      purchases: true,
      inventory: false,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: true,
      donations: true,
    },
    inventory: false,
    membership: true,
  },
  'vat-registered': {
    kind: 'vat-registered',
    name: 'VAT Registered',
    organisationType: 'non-profit',
    isNonProfit: true,
    vatEnabled: true,
    modules: {
      sales: true,
      purchases: true,
      inventory: false,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: true,
      donations: true,
    },
    inventory: false,
    membership: true,
  },
  'non-vat': {
    kind: 'non-vat',
    name: 'Non VAT',
    organisationType: 'general',
    isNonProfit: false,
    vatEnabled: false,
    modules: {
      sales: true,
      purchases: true,
      inventory: false,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: false,
      donations: false,
    },
    inventory: false,
    membership: false,
  },
  'inventory-enabled': {
    kind: 'inventory-enabled',
    name: 'Inventory Enabled',
    organisationType: 'trading',
    isNonProfit: false,
    vatEnabled: true,
    modules: {
      sales: true,
      purchases: true,
      inventory: true,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: false,
      donations: false,
    },
    inventory: true,
    membership: false,
  },
  'inventory-disabled': {
    kind: 'inventory-disabled',
    name: 'Inventory Disabled',
    organisationType: 'service',
    isNonProfit: false,
    vatEnabled: true,
    modules: {
      sales: true,
      purchases: true,
      inventory: false,
      fixedAssets: true,
      expenses: true,
      bankReconciliation: true,
      payroll: false,
      membership: false,
      donations: false,
    },
    inventory: false,
    membership: false,
  },
}

export const BASELINE_KINDS = Object.keys(BASELINE_SPECS) as BaselineKind[]

export function isBaselineKind(value: unknown): value is BaselineKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BASELINE_SPECS, value)
}

/** Lower-case, url/["code"] safe reduction of a run id. */
export function compactRunId(runId: string): string {
  const compact = runId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return compact.slice(-32) || 'run'
}

/**
 * The traceability token embedded in every generated name/code. Uses the tail of
 * the run id (which contains a timestamp + random segment) plus an optional
 * user suffix, so two baselines created in the same second cannot collide.
 */
export function traceToken(runId: string, suffix?: string): string {
  const tail = compactRunId(runId)
  const extra = suffix ? `-${suffix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}` : ''
  return `${tail}${extra}`
}

function shortCodeToken(runId: string, suffix?: string): string {
  const token = traceToken(runId, suffix).replace(/-/g, '').toUpperCase()
  return token.slice(-24) || 'RUN'
}

/** `MCP-TEST Normal Business baseline-2026...-abc123` */
export function baselineName(kind: BaselineKind, runId: string, prefix: string, suffix?: string): string {
  const spec = BASELINE_SPECS[kind]
  if (!spec) throw new Error(`Unknown baseline kind "${String(kind)}"`)
  return `${prefix} ${spec.name} ${traceToken(runId, suffix)}`
}

/** `MCP-TEST-NB-<run token>` — registration code (also carries the literal marker). */
export function baselineCode(kind: BaselineKind, runId: string, prefix: string, suffix?: string): string {
  const spec = BASELINE_SPECS[kind]
  if (!spec) throw new Error(`Unknown baseline kind "${String(kind)}"`)
  const kindToken = spec.name
    .split(/\s+/)
    .map((word) => word[0] || '')
    .join('')
    .toUpperCase()
  const marker = prefix.toUpperCase().trim().replace(/\s+/g, '-') || 'MCP-TEST'
  return `${marker}-${kindToken}-${shortCodeToken(runId, suffix)}`
}

/** URL slug for the generated organisation. */
export function baselineSlug(kind: BaselineKind, runId: string, suffix?: string): string {
  return `mcp-test-${BASELINE_SPECS[kind].kind}-${traceToken(runId, suffix)}`
}

/**
 * Deterministic company-admin email for the run.
 *
 * The kind is part of the local part when supplied because user emails are unique
 * across the whole installation: two baselines sharing one run id must not fight
 * over a single login (verified live — the second POST /company-users returned
 * HTTP 409 "A user with this email already exists").
 */
export function baselineAdminEmail(runId: string, suffix?: string, kind?: BaselineKind): string {
  const kindToken = kind ? `${BASELINE_SPECS[kind].kind}-` : ''
  return `mcp-test+${kindToken}${traceToken(runId, suffix)}-admin@example.test`
}

export function baselineAdminName(kind: BaselineKind, runId: string): string {
  return `${BASELINE_SPECS[kind].name} Admin ${compactRunId(runId)}`
}

/**
 * Keep the generated name inside typical text limits while preserving the
 * marker and the run token (both are required for cleanup provenance).
 */
export function clampName(name: string, max = 160): string {
  return name.length <= max ? name : name.slice(0, max)
}

export interface TenantProbe {
  name?: unknown
  code?: unknown
}

/** True when either the name or the code carries the configured test marker. */
export function isTestOrganization(tenant: TenantProbe | null | undefined, prefix: string): boolean {
  if (!tenant) return false
  const upper = prefix.toUpperCase()
  const matches = (value: unknown): boolean =>
    typeof value === 'string' && value.toUpperCase().includes(upper)
  return matches(tenant.name) || matches(tenant.code)
}

/** Normalise an unknown id-ish value (number, string, populated doc) to a string. */
export function idString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id === undefined || id === null || id === '' ? null : String(id)
  }
  return String(value)
}
