/**
 * Persistence for created baselines.
 *
 * `listBaselines()` must survive process restarts (the MCP server is long-lived
 * but restarts happen), so results are stored next to the registry in
 * `.state/baselines.json`. Only the contract `BaselineResult` shape is stored.
 */

import { join } from 'node:path'
import type { BaselineResult } from './contract.js'
import { readJsonFile, stateDir, writeJsonFile } from '../utils/fs.js'

interface BaselineFile {
  version: 1
  updatedAt: string
  baselines: BaselineResult[]
}

const BASELINE_PATH = (): string => join(stateDir(), 'baselines.json')

function load(): BaselineFile {
  return readJsonFile<BaselineFile>(BASELINE_PATH()) ?? {
    version: 1,
    updatedAt: new Date().toISOString(),
    baselines: [],
  }
}

function save(file: BaselineFile): void {
  file.updatedAt = new Date().toISOString()
  writeJsonFile(BASELINE_PATH(), file)
}

/** All persisted baselines, newest last. */
export function loadBaselines(): BaselineResult[] {
  return load().baselines.slice()
}

export function findBaseline(tenantId: string | number): BaselineResult | null {
  return load().baselines.find((entry) => String(entry.tenantId) === String(tenantId)) ?? null
}

/** Insert or replace the baseline for the same tenant id. */
export function saveBaseline(result: BaselineResult): BaselineResult {
  const file = load()
  const index = file.baselines.findIndex((entry) => String(entry.tenantId) === String(result.tenantId))
  if (index >= 0) file.baselines[index] = result
  else file.baselines.push(result)
  save(file)
  return result
}

/** Remove a baseline after its organisation has been cleaned up. */
export function removeBaseline(tenantId: string | number): boolean {
  const file = load()
  const before = file.baselines.length
  file.baselines = file.baselines.filter((entry) => String(entry.tenantId) !== String(tenantId))
  if (file.baselines.length !== before) {
    save(file)
    return true
  }
  return false
}
