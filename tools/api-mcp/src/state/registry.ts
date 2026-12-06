/**
 * Local registry of everything the MCP layer created.
 *
 * Cleanup is never "delete rows matching a pattern": a record is only eligible
 * for deletion when this registry proves the MCP created it (and the name still
 * carries the test prefix). The registry lives outside the application
 * database so it cannot be confused with business data.
 */

import { join } from 'node:path'
import { stateDir, readJsonFile, writeJsonFile } from '../utils/fs.js'

export type RegistryKind =
  | 'organization'
  | 'user'
  | 'document'
  | 'journal-entry'
  | 'fiscal-year'
  | 'account-group'
  | 'gl-account'
  | 'tax-type'
  | 'party'
  | 'item'
  | 'member'
  | 'opening-balance'
  | 'fixed-asset'
  | 'stock-movement'
  | 'fixture'
  | 'session'

export interface RegistryEntry {
  kind: RegistryKind
  /** Application record id (string form). */
  id: string
  /** Test run that created it. */
  runId: string
  label: string
  tenantId: string | number | null
  createdAt: string
  meta?: Record<string, unknown>
}

interface RegistryFile {
  version: 1
  updatedAt: string
  entries: RegistryEntry[]
}

const REGISTRY_PATH = () => join(stateDir(), 'registry.json')

function load(): RegistryFile {
  return readJsonFile<RegistryFile>(REGISTRY_PATH()) ?? { version: 1, updatedAt: new Date().toISOString(), entries: [] }
}

function save(file: RegistryFile): void {
  file.updatedAt = new Date().toISOString()
  writeJsonFile(REGISTRY_PATH(), file)
}

export function registerCreated(entry: Omit<RegistryEntry, 'createdAt' | 'runId'> & { runId?: string }): RegistryEntry {
  const file = load()
  const existing = file.entries.find(
    (item) => item.kind === entry.kind && String(item.id) === String(entry.id),
  )
  if (existing) {
    existing.tenantId = entry.tenantId
    existing.label = entry.label
    existing.runId = entry.runId ?? existing.runId
    existing.meta = { ...(existing.meta || {}), ...(entry.meta || {}) }
    save(file)
    return existing
  }
  const created: RegistryEntry = { ...entry, runId: entry.runId ?? 'untracked', createdAt: new Date().toISOString() }
  file.entries.push(created)
  save(file)
  return created
}

export function registryEntries(filter: { kind?: RegistryKind; runId?: string; tenantId?: string | number } = {}): RegistryEntry[] {
  return load().entries.filter((entry) => {
    if (filter.kind && entry.kind !== filter.kind) return false
    if (filter.runId && entry.runId !== filter.runId) return false
    if (filter.tenantId !== undefined && String(entry.tenantId) !== String(filter.tenantId)) return false
    return true
  })
}

export function forgetEntry(kind: RegistryKind, id: string | number): void {
  const file = load()
  file.entries = file.entries.filter((item) => !(item.kind === kind && String(item.id) === String(id)))
  save(file)
}

export function isRegistered(kind: RegistryKind, id: string | number): boolean {
  return registryEntries({ kind }).some((entry) => String(entry.id) === String(id))
}

/** Test records must carry the configured prefix in their name/code/label. */
export function hasTestMarker(value: unknown, prefix: string): boolean {
  if (typeof value !== 'string') return false
  return value.toUpperCase().includes(prefix.toUpperCase())
}
