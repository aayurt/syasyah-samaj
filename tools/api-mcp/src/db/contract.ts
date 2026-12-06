/**
 * Contract for read-only database integrity inspection.
 *
 * The database is authoritative for what was actually persisted; the API is
 * authoritative for which records are visible/valid. Inspection therefore
 * opens the database strictly read-only and never writes, truncates or repairs.
 */

import type { Severity } from '../types.js'

export type DatabaseKind = 'postgres' | 'sqlite' | 'none'

export interface DatabaseTarget {
  kind: DatabaseKind
  /** Redacted connection target (host:port/db) — never credentials. */
  target: string
  reachable: boolean
  readOnly: boolean
  error: string | null
}

export interface IntegrityIssue {
  code: string
  name: string
  passed: boolean
  severity: Severity
  count: number
  description: string
  remediation?: string
  sample?: Array<Record<string, unknown>>
}

export interface IntegrityReport {
  target: DatabaseTarget
  tenantId: string | null
  checks: IntegrityIssue[]
  summary: { total: number; failed: number; critical: number; high: number; medium: number; low: number }
  generatedAt: string
  readOnly: boolean
  warnings: string[]
}

export interface InspectIntegrityOptions {
  tenantId?: string | number
  /** Check codes to run; all supported checks when omitted. */
  checks?: string[]
  /** Maximum example rows per failing check. */
  sampleLimit?: number
  /** Limit each query to this tenant's rows where a tenant column exists. */
  strictTenantScope?: boolean
}

export interface RecordInspection {
  collection: string
  id: string
  found: boolean
  row: Record<string, unknown> | null
  related: Record<string, unknown>
  orphanReferences: Array<{ field: string; table: string; value: unknown; exists: boolean }>
  warnings: string[]
}

export interface DbInspectorApi {
  describeTarget(): DatabaseTarget
  inspectIntegrity(options?: InspectIntegrityOptions): Promise<IntegrityReport>
  inspectRecord(collection: string, id: string | number): Promise<RecordInspection>
  listChecks(): Array<{ code: string; name: string; description: string; severity: Severity }>
}
