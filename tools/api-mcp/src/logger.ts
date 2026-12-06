/** Structured logging that goes to stderr (stdout is reserved for MCP JSON-RPC). */

type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const configured = (process.env.API_MCP_LOG_LEVEL || 'info').toLowerCase() as Level
const threshold = LEVEL_ORDER[configured] ?? LEVEL_ORDER.info

function log(level: Level, message: string, fields?: Record<string, unknown>): void {
  if (LEVEL_ORDER[level] < threshold) return
  const line = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(fields || {}),
  }
  // stdout carries the MCP protocol — never write logs there.
  process.stderr.write(`${JSON.stringify(line)}\n`)
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => log('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => log('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => log('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => log('error', msg, fields),
}
