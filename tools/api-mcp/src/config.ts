/**
 * Runtime configuration for the Syasyah Samaj API MCP server.
 *
 * Everything is explicit: the server never guesses an environment, never
 * defaults to production for destructive work and never prints credentials.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
/** tools/api-mcp (src -> ..), works from dist too (dist -> ..). */
export const PACKAGE_ROOT = resolve(HERE, '..')
export const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..')

function loadEnvFiles(): void {
  // Minimal .env loader so the MCP works for any MCP client without dotenv.
  const candidates = [
    resolve(PACKAGE_ROOT, '.env'),
    resolve(PACKAGE_ROOT, '.env.local'),
  ]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const text = readFileSync(file, 'utf8')
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue
        const eq = line.indexOf('=')
        if (eq <= 0) continue
        const key = line.slice(0, eq).trim()
        let value = line.slice(eq + 1).trim()
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1)
        }
        if (process.env[key] === undefined) process.env[key] = value
      }
    } catch {
      // A broken env file must not crash discovery; surface it as a health check.
    }
  }
}

loadEnvFiles()

export type EnvironmentName = 'test' | 'staging' | 'production' | 'unknown'

function envName(value: string | undefined): EnvironmentName {
  const v = (value || '').toLowerCase()
  if (v === 'test' || v === 'local' || v === 'development' || v === 'dev') return 'test'
  if (v === 'staging') return 'staging'
  if (v === 'production' || v === 'prod') return 'production'
  return 'unknown'
}

function flag(name: string, fallback = false): boolean {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase())
}

function int(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

const appUrl = (process.env.API_MCP_APP_URL || 'https://sysyah.local').replace(/\/+$/, '')
const environment = envName(process.env.API_MCP_ENV)

/**
 * The local/test origin uses a self-signed certificate (NGINX proxy). Node's
 * fetch refuses it, so allow explicitly opting out of verification for
 * non-production targets. This is never enabled for a `production` target.
 */
const insecureTlsFlag = process.env.API_MCP_INSECURE_TLS
const wantsInsecureTls =
  insecureTlsFlag === undefined
    ? /\.local$/i.test(new URL(appUrl).hostname) || /^https:\/\/(localhost|127\.0\.0\.1)/.test(appUrl)
    : ['1', 'true', 'yes', 'on'].includes(insecureTlsFlag.toLowerCase())
if (wantsInsecureTls && environment !== 'production') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
}

export interface SafetyConfig {
  /** Environment label supplied by the operator. Required for destructive work. */
  environment: EnvironmentName
  readOnly: boolean
  allowDestructive: boolean
  /** Every test organisation is created with this prefix in its name/code. */
  testOrgPrefix: string
  /** Hard cap on organisations a single cleanup call may delete. */
  maxCleanupOrganizations: number
  /** Cleanup always runs as a dry run unless this is explicitly enabled. */
  allowCleanupExecute: boolean
}

export interface AppConfig {
  appUrl: string
  apiBaseUrl: string
  /** Default credentials used for the "system" service account (never returned by tools). */
  credentials: { email: string; password: string } | null
  defaultTenantId: number | null
  requestTimeoutMs: number
  repoRoot: string
  packageRoot: string
  docsDir: string
  reportDir: string
  stateDir: string
  logDir: string
  databaseUrl: string | null
  sqlitePath: string | null
  allowDirectDbWrites: boolean
  safety: SafetyConfig
  nodeEnv: string
  gitCommit: string | null
}

function resolveFromPackage(value: string | undefined, fallback: string): string {
  const raw = value || fallback
  return isAbsolute(raw) ? raw : resolve(PACKAGE_ROOT, raw)
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const email = process.env.API_MCP_USER_EMAIL || ''
  const password = process.env.API_MCP_USER_PASSWORD || ''
  const tenantRaw = process.env.API_MCP_TENANT_ID || ''
  const tenantId = tenantRaw && Number.isFinite(Number(tenantRaw)) ? Number(tenantRaw) : null

  const safety: SafetyConfig = {
    environment,
    readOnly: flag('API_MCP_READ_ONLY', false),
    // Destructive capabilities need BOTH an explicit flag and a test target.
    allowDestructive: flag('API_MCP_ALLOW_DESTRUCTIVE', false) && environment === 'test',
    testOrgPrefix: process.env.API_MCP_TEST_ORG_PREFIX || 'MCP-TEST',
    maxCleanupOrganizations: int('API_MCP_MAX_CLEANUP_ORGS', 5),
    allowCleanupExecute: flag('API_MCP_CLEANUP_EXECUTE', false),
  }

  const base: AppConfig = {
    appUrl,
    apiBaseUrl: `${appUrl}/api`,
    credentials: email && password ? { email, password } : null,
    defaultTenantId: tenantId,
    requestTimeoutMs: int('API_MCP_REQUEST_TIMEOUT_MS', 30_000),
    repoRoot: process.env.API_MCP_REPO_ROOT || REPO_ROOT,
    packageRoot: PACKAGE_ROOT,
    docsDir: resolveFromPackage(process.env.API_MCP_DOCS_DIR, 'docs'),
    reportDir: resolveFromPackage(process.env.API_MCP_REPORT_DIR, 'reports'),
    stateDir: resolveFromPackage(process.env.API_MCP_STATE_DIR, '.state'),
    logDir: resolveFromPackage(process.env.API_MCP_LOG_DIR, 'logs'),
    databaseUrl: process.env.API_MCP_DATABASE_URL || null,
    sqlitePath: process.env.API_MCP_SQLITE_PATH || null,
    allowDirectDbWrites: false,
    safety,
    nodeEnv: process.env.NODE_ENV || 'unknown',
    gitCommit: process.env.API_MCP_GIT_COMMIT || null,
  }

  return { ...base, ...overrides, safety: overrides.safety ?? safety }
}

export const config: AppConfig = loadConfig()

/** Redact credentials from anything that could end up in a tool result. */
export function redact(value: string): string {
  if (!value) return value
  let out = value
  const creds = config.credentials
  if (creds) {
    out = out.split(creds.password).join('***')
    if (creds.email) out = out.split(creds.email).join('***')
  }
  return out.replace(/(password|passwordHash|apiKey|secret|token)"\s*:\s*"[^"]*"/gi, '$1":"***"')
}
