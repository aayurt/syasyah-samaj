/** Shared helpers for tool implementations. */

import { api } from '../http/client.js'
import { config } from '../config.js'
import { ToolFailure } from '../types.js'
import { hasTestMarker } from '../state/registry.js'

/** Normalizes any Payload id (number, string, populated doc) to a string id. */
export function asId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'object') {
    const record = value as { id?: unknown; value?: unknown }
    const id = record.id ?? record.value
    return id === undefined || id === null ? null : String(id)
  }
  return String(value)
}

/** Requires an id-like argument and normalizes it to a string id. */
export function requireId(value: unknown, field: string): string {
  const id = asId(value)
  if (!id) {
    throw new ToolFailure('MISSING_ARGUMENT', `Missing required id argument: ${field}`)
  }
  return id
}

export function requireArg<T>(value: T | undefined | null, field: string, hint?: string): T {
  if (value === undefined || value === null || value === '') {
    throw new ToolFailure('MISSING_ARGUMENT', `Missing required argument: ${field}`, { hint })
  }
  return value
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ToolFailure('MISSING_ARGUMENT', `Missing required string argument: ${field}`)
  }
  return value.trim()
}

export function requireNumber(value: unknown, field: string): number {
  const num = typeof value === 'string' ? Number(value) : (value as number)
  if (!Number.isFinite(num)) {
    throw new ToolFailure('INVALID_ARGUMENT', `${field} must be a number`)
  }
  return num
}

export function assertTestOrganizationName(name: string, code?: string): void {
  const prefix = config.safety.testOrgPrefix
  if (!hasTestMarker(name, prefix) && !hasTestMarker(code, prefix)) {
    throw new ToolFailure(
      'SAFETY_TEST_MARKER_REQUIRED',
      `Test organizations must contain the marker "${prefix}" in their name or code (received name="${name}"${code ? `, code="${code}"` : ''}).`,
      { hint: `Pass a name like "${prefix} Acme Trading". This marker is how cleanup proves a record is disposable.` },
    )
  }
}

export function assertWritable(): void {
  if (config.safety.readOnly) {
    throw new ToolFailure('SAFETY_READ_ONLY', 'This MCP server is running in read-only mode (API_MCP_READ_ONLY=1).', {
      hint: 'Unset API_MCP_READ_ONLY to create test data.',
    })
  }
}

export function assertDestructiveAllowed(action: string): void {
  const { allowDestructive, environment } = config.safety
  if (!allowDestructive) {
    throw new ToolFailure(
      'SAFETY_DESTRUCTIVE_DISABLED',
      `"${action}" is a destructive operation and is disabled.`,
      {
        hint:
          'Destructive operations require API_MCP_ENV=test and API_MCP_ALLOW_DESTRUCTIVE=1. Never enable this against production.',
      },
    )
  }
  if (environment !== 'test') {
    throw new ToolFailure('SAFETY_NOT_TEST_ENV', `Refusing destructive operation "${action}" outside a test environment (current: ${environment}).`)
  }
}

export async function ensureSystemSession(): Promise<void> {
  await api.ensureSystemSession()
}

/** Create a per-run id that also acts as a traceability marker. */
export function newRunId(prefix = 'run'): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${stamp}-${random}`
}

/** Loads a tenant document or fails with a structured error. */
export async function loadTenant(id: string | number): Promise<Record<string, unknown>> {
  await ensureSystemSession()
  try {
    const { data } = await api.get<Record<string, unknown>>(`/tenants/${id}`, { tenantId: null, omitTenantQuery: true })
    return data
  } catch (error) {
    throw new ToolFailure('TENANT_NOT_FOUND', `Organization ${id} could not be loaded`, { details: String(error) })
  }
}

/** Resolve a fiscal year by id, BS year or label within a tenant. */
export async function resolveFiscalYear(
  tenantId: string | number,
  ref: { id?: string | number; bsYear?: number; label?: string; date?: string },
): Promise<Record<string, unknown>> {
  await ensureSystemSession()
  const where: Record<string, unknown> = { tenant: { equals: tenantId } }
  if (ref.id) {
    const { data } = await api.get<Record<string, unknown>>(`/fiscal-years/${ref.id}`)
    return data
  }
  if (ref.bsYear !== undefined) where['bs_year'] = { equals: ref.bsYear }
  if (ref.label) where.label = { equals: ref.label }
  const docs = await api.find<Record<string, unknown>>('fiscal-years', where, { tenantId })
  if (docs.length === 0) {
    throw new ToolFailure('FISCAL_YEAR_NOT_FOUND', 'No fiscal year matches the requested reference for this organization.', {
      details: ref,
      hint: 'Call setup_fiscal_year first to create the accounting period.',
    })
  }
  if (ref.date) {
    const date = new Date(ref.date)
    const match = docs.find((doc) => {
      const start = doc.startDate ? new Date(String(doc.startDate)) : null
      const end = doc.endDate ? new Date(String(doc.endDate)) : null
      return start && end && date >= start && date <= end
    })
    if (match) return match
  }
  return docs[0]
}
