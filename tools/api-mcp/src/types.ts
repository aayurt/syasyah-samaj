/** Shared result and validation types used by every MCP tool. */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export interface ToolError {
  /** Stable machine-readable error code, e.g. APP_HTTP_403, UNBALANCED_JOURNAL. */
  code: string
  message: string
  details?: unknown
  /** Actionable next step for the agent. */
  hint?: string
}

export interface CheckResult {
  name: string
  passed: boolean
  expected?: unknown
  actual?: unknown
  difference?: unknown
  severity?: Severity
  note?: string
}

export interface ToolResponse<T = unknown> {
  ok: boolean
  operation: string
  /** Unique per invocation; correlates with logs and the run registry. */
  operationId: string
  data?: T
  checks?: CheckResult[]
  errors?: ToolError[]
  meta?: Record<string, unknown>
}

export interface Pagination {
  page: number
  limit: number
  totalDocs: number
  totalPages: number
  hasNextPage: boolean
}

export interface Paged<T> {
  docs: T[]
  pagination: Pagination
}

export class ToolFailure extends Error {
  readonly code: string
  readonly details?: unknown
  readonly hint?: string

  constructor(code: string, message: string, options: { details?: unknown; hint?: string } = {}) {
    super(message)
    this.name = 'ToolFailure'
    this.code = code
    this.details = options.details
    this.hint = options.hint
  }

  toError(): ToolError {
    return { code: this.code, message: this.message, details: this.details, hint: this.hint }
  }
}

let operationCounter = 0

export function newOperationId(prefix = 'op'): string {
  operationCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${operationCounter.toString(36)}`
}

export function ok<T>(operation: string, data: T, extra: Omit<ToolResponse<T>, 'ok' | 'operation' | 'operationId' | 'data'> = {}): ToolResponse<T> {
  return { ok: true, operation, operationId: newOperationId(operation), data, ...extra }
}

export function fail(operation: string, error: ToolError | ToolFailure, extra: Omit<ToolResponse, 'ok' | 'operation' | 'operationId' | 'errors'> = {}): ToolResponse {
  const err = error instanceof ToolFailure ? error.toError() : error
  return { ok: false, operation, operationId: newOperationId(operation), errors: [err], ...extra }
}

/** Runs a tool body, converting thrown errors into structured failures. */
export async function runTool<T>(
  operation: string,
  body: () => Promise<{ data?: T; checks?: CheckResult[]; meta?: Record<string, unknown> }>,
): Promise<ToolResponse<T>> {
  try {
    const result = await body()
    return {
      ok: true,
      operation,
      operationId: newOperationId(operation),
      data: result.data,
      checks: result.checks,
      meta: result.meta,
    }
  } catch (error) {
    const err = error instanceof ToolFailure ? error.toError() : {
      code: 'UNEXPECTED_ERROR',
      message: error instanceof Error ? error.message : String(error),
    }
    return { ok: false, operation, operationId: newOperationId(operation), errors: [err] }
  }
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** Tolerance for monetary comparisons (0.01 absolute by default). */
export function moneyEquals(a: number, b: number, tolerance = 0.01): boolean {
  return Math.abs(a - b) <= tolerance
}
