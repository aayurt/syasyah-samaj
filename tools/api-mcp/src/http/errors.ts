/** HTTP error wrapper for application responses. */

export class ApiError extends Error {
  readonly status: number
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly hint?: string

  constructor(args: {
    status: number
    method: string
    path: string
    body: unknown
    message?: string
    hint?: string
  }) {
    super(args.message || ApiError.describe(args.status, args.method, args.path, args.body))
    this.name = 'ApiError'
    this.status = args.status
    this.method = args.method
    this.path = args.path
    this.body = args.body
    this.hint = args.hint
  }

  static describe(status: number, method: string, path: string, body: unknown): string {
    const detail = ApiError.extractMessage(body)
    return `${method} ${path} → HTTP ${status}${detail ? `: ${detail}` : ''}`
  }

  static extractMessage(body: unknown): string {
    if (body == null) return ''
    if (typeof body === 'string') return body.slice(0, 500)
    if (typeof body === 'object') {
      const record = body as Record<string, unknown>
      if (Array.isArray(record.errors) && record.errors.length > 0) {
        const first = record.errors[0] as Record<string, unknown>
        // Payload nests field-level validation errors inside
        // `errors[0].data.errors[].message` and only exposes a generic
        // "The following field is invalid" summary at the top level. Surface
        // the inner messages so callers/reports see the actionable reason.
        const nested = ApiError.nestedValidationMessages(first)
        if (nested.length > 0) {
          const summary = String(first?.message ?? '').trim()
          return [summary, ...nested].filter(Boolean).join(' — ').slice(0, 500)
        }
        return String(first?.message ?? JSON.stringify(record.errors).slice(0, 500))
      }
      for (const key of ['message', 'error', 'detail']) {
        if (typeof record[key] === 'string') return String(record[key]).slice(0, 500)
      }
    }
    try {
      return JSON.stringify(body).slice(0, 500)
    } catch {
      return String(body).slice(0, 500)
    }
  }

  /** Pull `data.errors[].message` strings out of a Payload ValidationError. */
  private static nestedValidationMessages(error: unknown): string[] {
    if (!error || typeof error !== 'object') return []
    const data = (error as Record<string, unknown>).data
    if (!data || typeof data !== 'object') return []
    const errors = (data as Record<string, unknown>).errors
    if (!Array.isArray(errors)) return []
    return errors
      .map((entry) =>
        entry && typeof entry === 'object'
          ? String((entry as Record<string, unknown>).message ?? '').trim()
          : '',
      )
      .filter((message) => message.length > 0)
  }

  /** Stable code used by MCP tool responses. */
  get code(): string {
    if (this.status === 401) return 'APP_HTTP_401'
    if (this.status === 403) return 'APP_HTTP_403'
    if (this.status === 404) return 'APP_HTTP_404'
    if (this.status === 409) return 'APP_HTTP_409'
    if (this.status === 422) return 'APP_HTTP_422'
    if (this.status === 429) return 'APP_HTTP_429'
    if (this.status >= 500) return 'APP_HTTP_5XX'
    return `APP_HTTP_${this.status}`
  }
}
