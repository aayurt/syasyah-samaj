/**
 * Thin, honest HTTP client for the existing Syasyah Samaj API.
 *
 * The MCP layer must never reach past the application's own APIs into the
 * database for writes, so this client only knows about HTTP: it holds a cookie
 * jar per session, attaches the company-context headers the middleware
 * requires, and turns every response into either parsed data or an ApiError.
 */

import { config as defaultConfig, type AppConfig } from '../config.js'
import { nodeFetch, type SimpleResponse } from './nodeFetch.js'
import { logger } from '../logger.js'
import { ApiError } from './errors.js'

export interface AppUser {
  id: string | number
  email: string
  name?: string | null
  role?: string
  tenants?: Array<{ tenant: string | number; roles?: string[] }>
  [key: string]: unknown
}

export interface Session {
  label: string
  email: string
  cookies: Map<string, string>
  user: AppUser | null
  /** Company context applied to every request unless overridden. */
  tenantId: string | number | null
  createdAt: string
}

export interface RequestOptions {
  query?: Record<string, unknown>
  body?: unknown
  /** Company context; sets x-active-company-id and the ?tenant= query param. */
  tenantId?: string | number | null
  sessionLabel?: string
  headers?: Record<string, string>
  /** Skip the automatic ?tenant= query param (some endpoints reject it). */
  omitTenantQuery?: boolean
  timeoutMs?: number
  /** Return the raw Response body without JSON parsing. */
  raw?: boolean
  /** Allow requests with no authenticated session (health/discovery). */
  anonymous?: boolean
  /** Form-encoded body (better-auth sign-in variants). */
  form?: Record<string, string>
}

export interface ApiResult<T> {
  status: number
  data: T
  headers: SimpleResponse['headers']
}

const RETRYABLE_STATUS = new Set([502, 503, 504])
const MAX_ATTEMPTS = 3

function serialiseQuery(query: Record<string, unknown> | undefined): string {
  if (!query) return ''
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item))
    } else if (typeof value === 'object') {
      params.append(key, JSON.stringify(value))
    } else {
      params.append(key, String(value))
    }
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/**
 * Builds a Payload-style `where` query. The deployed Payload build ignores the
 * JSON `?where={...}` form and returns the first row, so bracket notation is
 * the only reliable representation (see billing-seed.mjs).
 */
export function whereQuery(where: Record<string, unknown> | undefined): Record<string, string> {
  if (!where) return {}
  const out: Record<string, string> = {}
  for (const [field, condition] of Object.entries(where)) {
    if (condition === undefined || condition === null) continue
    if (typeof condition !== 'object' || Array.isArray(condition)) {
      out[`where[${field}][equals]`] = String(condition)
      continue
    }
    for (const [operator, value] of Object.entries(condition as Record<string, unknown>)) {
      if (value === undefined) continue
      if (Array.isArray(value)) {
        out[`where[${field}][${operator}]`] = value.join(',')
      } else if (typeof value === 'object' && value !== null) {
        out[`where[${field}][${operator}]`] = JSON.stringify(value)
      } else {
        out[`where[${field}][${operator}]`] = String(value)
      }
    }
  }
  return out
}

export class AppClient {
  readonly cfg: AppConfig
  private sessions = new Map<string, Session>()

  constructor(cfg: AppConfig = defaultConfig) {
    this.cfg = cfg
  }

  get appUrl(): string {
    return this.cfg.appUrl
  }

  get apiBaseUrl(): string {
    return this.cfg.apiBaseUrl
  }

  session(label = 'system'): Session {
    const existing = this.sessions.get(label)
    if (existing) return existing
    const session: Session = {
      label,
      email: '',
      cookies: new Map(),
      user: null,
      tenantId: this.cfg.defaultTenantId,
      createdAt: new Date().toISOString(),
    }
    this.sessions.set(label, session)
    return session
  }

  hasSession(label = 'system'): boolean {
    return this.sessions.has(label)
  }

  listSessions(): Array<Pick<Session, 'label' | 'email' | 'tenantId' | 'user' | 'createdAt'>> {
    return [...this.sessions.values()].map(({ label, email, tenantId, user, createdAt }) => ({
      label,
      email,
      tenantId,
      user,
      createdAt,
    }))
  }

  dropSession(label: string): void {
    this.sessions.delete(label)
  }

  setTenant(label: string, tenantId: string | number | null): void {
    this.session(label).tenantId = tenantId
  }

  private cookieHeader(session: Session | undefined): string {
    if (!session || session.cookies.size === 0) return ''
    return [...session.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  private captureCookies(session: Session | undefined, response: SimpleResponse): void {
    if (!session) return
    const list = response.headers.getSetCookie()
    for (const cookie of list) {
      const pair = cookie.split(';')[0]
      if (!pair) continue
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (value === '' || /expires=thu, 01 jan 1970/i.test(cookie)) {
        session.cookies.delete(name)
      } else {
        session.cookies.set(name, value)
      }
    }
  }

  /** Sign in with the application's own better-auth email/password flow. */
  async signIn(email: string, password: string, label = 'system'): Promise<Session> {
    const session = this.session(label)
    session.email = email
    const response = await this.requestRaw('POST', '/auth/sign-in/email', {
      body: { email, password },
      sessionLabel: label,
      anonymous: true,
    })
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new ApiError({
        status: response.status,
        method: 'POST',
        path: '/auth/sign-in/email',
        body,
        message: `Sign-in failed for the configured test account (HTTP ${response.status})`,
        hint: 'Check API_MCP_USER_EMAIL / API_MCP_USER_PASSWORD and that the account exists in the target environment.',
      })
    }
    const payload = (await response.json().catch(() => ({}))) as { user?: AppUser }
    session.user = payload.user ?? ((await this.me(label).catch(() => null)) as AppUser | null)
    logger.info('session.signin', { label, role: session.user?.role })
    return session
  }

  async signOut(label = 'system'): Promise<void> {
    try {
      await this.requestRaw('POST', '/auth/sign-out', { sessionLabel: label })
    } finally {
      this.dropSession(label)
    }
  }

  /** Ensure the configured service session is authenticated (idempotent). */
  async ensureSystemSession(): Promise<Session> {
    const existing = this.sessions.get('system')
    if (existing && existing.cookies.size > 0) return existing
    const creds = this.cfg.credentials
    if (!creds) {
      throw new ApiError({
        status: 0,
        method: 'POST',
        path: '/auth/sign-in/email',
        body: null,
        message: 'No API_MCP_USER_EMAIL / API_MCP_USER_PASSWORD configured',
        hint: 'Set the test super-admin credentials in tools/api-mcp/.env before calling authenticated tools.',
      })
    }
    return this.signIn(creds.email, creds.password, 'system')
  }

  async me(label = 'system'): Promise<unknown> {
    const { data } = await this.request<{ user: AppUser }>('GET', '/users/me', { sessionLabel: label })
    return data.user
  }

  private async requestRaw(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<SimpleResponse> {
    // Default to the service session so callers do not have to repeat it.
    const sessionLabel = options.sessionLabel ?? 'system'
    const session = this.sessions.get(sessionLabel)
    const tenantId = options.tenantId !== undefined ? options.tenantId : session?.tenantId ?? null

    const query: Record<string, unknown> = { ...(options.query || {}) }
    if (tenantId != null && !options.omitTenantQuery && query.tenant === undefined) {
      query.tenant = tenantId
    }

    const url = `${this.cfg.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}${serialiseQuery(query)}`
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Origin: this.cfg.appUrl,
      ...(options.headers || {}),
    }
    if (tenantId != null) headers['x-active-company-id'] = String(tenantId)
    const cookie = this.cookieHeader(session)
    if (cookie) headers.Cookie = cookie

    let body: string | undefined
    if (options.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = new URLSearchParams(options.form).toString()
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.body)
    }

    const timeout = options.timeoutMs ?? this.cfg.requestTimeoutMs
    let lastError: unknown

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const started = Date.now()
      try {
        const response = await nodeFetch(url, {
          method,
          headers,
          body,
          redirect: 'follow',
          signal: AbortSignal.timeout(timeout),
        })
        this.captureCookies(session, response)
        logger.debug('http.request', {
          method,
          path,
          status: response.status,
          ms: Date.now() - started,
          attempt,
          session: options.sessionLabel || null,
        })
        if (RETRYABLE_STATUS.has(response.status) && attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 250 * attempt))
          continue
        }
        return response
      } catch (error) {
        lastError = error
        logger.warn('http.error', {
          method,
          path,
          attempt,
          error: error instanceof Error ? error.message : String(error),
        })
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 250 * attempt))
          continue
        }
      }
    }

    throw new ApiError({
      status: 0,
      method,
      path,
      body: null,
      message: `Network error calling ${method} ${path}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      hint: `Check that the application is reachable at ${this.cfg.appUrl} and the Docker services are running.`,
    })
  }

  async request<T = unknown>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> {
    const response = await this.requestRaw(method, path, options)
    const text = await response.text()
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }
    // Several app create endpoints wrap the created document as { doc }.
    // Unwrap it once here so every tool sees the document itself — but only
    // when the wrapper carries nothing else. Endpoints such as
    // `/documents/:id/void` return `{ doc, reversal, reversedLines }`; that
    // payload must stay intact so callers can assert on the reversal.
    if (
      method === 'POST' &&
      data !== null &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof (data as { doc?: unknown }).doc === 'object' &&
      (data as { doc?: unknown }).doc !== null &&
      Object.keys(data as Record<string, unknown>).every((key) => key === 'doc' || key === 'message')
    ) {
      data = (data as { doc: unknown }).doc
    }
    if (!response.ok) {
      throw new ApiError({
        status: response.status,
        method,
        path,
        body: data,
      })
    }
    return { status: response.status, data: data as T, headers: response.headers }
  }

  get<T = unknown>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>('GET', path, options)
  }

  post<T = unknown>(path: string, body: unknown, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>('POST', path, { ...options, body })
  }

  patch<T = unknown>(path: string, body: unknown, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>('PATCH', path, { ...options, body })
  }

  delete<T = unknown>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>('DELETE', path, options)
  }

  /** Fetch all pages of a Payload list endpoint up to a safety cap. */
  async listAll<T = Record<string, unknown>>(
    collection: string,
    options: RequestOptions & { limit?: number; maxDocs?: number } = {},
  ): Promise<T[]> {
    const limit = options.limit ?? 100
    const maxDocs = options.maxDocs ?? 5000
    const out: T[] = []
    let page = 1
    for (;;) {
      const { data } = await this.request<{ docs: T[]; hasNextPage?: boolean; totalPages?: number }>(
        'GET',
        `/${collection}`,
        { ...options, query: { ...(options.query || {}), limit, page, depth: options.query?.depth ?? 0 } },
      )
      out.push(...(data.docs || []))
      if (!data.hasNextPage || out.length >= maxDocs) break
      page += 1
      if (page > 200) break
    }
    return out
  }

  async find<T = Record<string, unknown>>(
    collection: string,
    where: Record<string, unknown>,
    options: RequestOptions & { limit?: number } = {},
  ): Promise<T[]> {
    const { data } = await this.request<{ docs: T[] }>('GET', `/${collection}`, {
      ...options,
      query: { ...whereQuery(where), ...(options.query || {}), limit: options.limit ?? 100, depth: 0 },
    })
    return data.docs || []
  }

  async findOne<T = Record<string, unknown>>(
    collection: string,
    where: Record<string, unknown>,
    options: RequestOptions = {},
  ): Promise<T | null> {
    const docs = await this.find<T>(collection, where, { ...options, limit: 1 })
    return docs[0] ?? null
  }

  async create<T = Record<string, unknown>>(
    collection: string,
    data: Record<string, unknown>,
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.post<{ doc?: T } & Record<string, unknown>>(`/${collection}`, data, options)
    return (response.data.doc ?? response.data) as T
  }

  async update<T = Record<string, unknown>>(
    collection: string,
    id: string | number,
    data: Record<string, unknown>,
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.patch<{ doc?: T } & Record<string, unknown>>(`/${collection}/${id}`, data, options)
    return (response.data.doc ?? response.data) as T
  }

  async remove(collection: string, id: string | number, options: RequestOptions = {}): Promise<void> {
    await this.delete(`/${collection}/${id}`, options)
  }
}

export const api = new AppClient()
