/** Environment/version metadata for reports and health checks. */

import { execFileSync } from 'node:child_process'
import { readTextIfExists } from '../utils/fs.js'
import { config } from '../config.js'
import { resolve } from 'node:path'

export interface EnvironmentInfo {
  appUrl: string
  apiBaseUrl: string
  environment: string
  nodeEnv: string
  nodeVersion: string
  appName: string
  appVersion: string
  gitCommit: string | null
  gitBranch: string | null
  gitDirty: boolean | null
  payloadVersion: string | null
  databaseTarget: 'configured' | 'not-configured'
  safetyMode: 'read-only' | 'writable' | 'destructive-enabled'
  checkedAt: string
}

function git(args: string[], cwd: string): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 5000 }).trim()
  } catch {
    return null
  }
}

let cached: EnvironmentInfo | null = null

export function environmentInfo(force = false): EnvironmentInfo {
  if (cached && !force) return cached

  const pkgText = readTextIfExists(resolve(config.repoRoot, 'package.json'))
  let appName = 'syasyah-samaj'
  let appVersion = 'unknown'
  let payloadVersion: string | null = null
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { name?: string; version?: string; dependencies?: Record<string, string> }
      appName = pkg.name || appName
      appVersion = pkg.version || appVersion
      payloadVersion = pkg.dependencies?.payload ?? null
    } catch {
      // ignore malformed package.json
    }
  }

  const commit = config.gitCommit || git(['rev-parse', 'HEAD'], config.repoRoot)
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], config.repoRoot)
  let dirty: boolean | null = null
  try {
    const status = git(['status', '--porcelain'], config.repoRoot)
    dirty = status === null ? null : status.length > 0
  } catch {
    dirty = null
  }

  const safetyMode: EnvironmentInfo['safetyMode'] = config.safety.allowDestructive
    ? 'destructive-enabled'
    : config.safety.readOnly
      ? 'read-only'
      : 'writable'

  cached = {
    appUrl: config.appUrl,
    apiBaseUrl: config.apiBaseUrl,
    environment: config.safety.environment,
    nodeEnv: config.nodeEnv,
    nodeVersion: process.version,
    appName,
    appVersion,
    gitCommit: commit,
    gitBranch: branch,
    gitDirty: dirty,
    payloadVersion,
    databaseTarget: config.databaseUrl ? 'configured' : 'not-configured',
    safetyMode,
    checkedAt: new Date().toISOString(),
  }
  return cached
}
