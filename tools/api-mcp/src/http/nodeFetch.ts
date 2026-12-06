/**
 * Minimal HTTP(S) transport with an explicit DNS override for the canonical
 * `*.local` development origin.
 *
 * macOS resolves `.local` names through mDNS and each `getaddrinfo` call can
 * stall for several seconds, which makes every API request pay that cost. The
 * override keeps the request URL, Host header and TLS SNI exactly as configured
 * (so origin checks and cookies keep working) while connecting to the loopback
 * address the hosts file maps the name to.
 */

import { lookup as dnsLookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { URL } from 'node:url'

export interface SimpleResponse {
  status: number
  ok: boolean
  headers: {
    get(name: string): string | null
    getSetCookie(): string[]
    raw: Record<string, string[]>
  }
  text(): Promise<string>
  json<T = unknown>(): Promise<T>
}

interface FetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  redirect?: 'follow' | 'manual'
}

const MAX_REDIRECTS = 5

function parseAliases(): Record<string, string> {
  const raw = process.env.API_MCP_DNS_ALIAS || ''
  const aliases: Record<string, string> = {}
  for (const part of raw.split(',')) {
    const [host, address] = part.split('=').map((value) => value.trim())
    if (host && address) aliases[host.toLowerCase()] = address
  }
  return aliases
}

const ALIASES = parseAliases()

function resolveHost(hostname: string): string | null {
  const alias = ALIASES[hostname.toLowerCase()]
  if (alias) return alias
  // Default behaviour: map *.local names to loopback (the hosts file already
  // does this; we only avoid the slow mDNS lookup).
  if (hostname.toLowerCase().endsWith('.local') && !ALIASES['__disable_local__']) return '127.0.0.1'
  return null
}

const customLookup = (
  hostname: string,
  options: { all?: boolean } | ((...args: unknown[]) => void),
  maybeCallback?: (error: NodeJS.ErrnoException | null, ...rest: unknown[]) => void,
): void => {
  const callback = (typeof options === 'function' ? options : maybeCallback) as (
    error: NodeJS.ErrnoException | null,
    ...rest: unknown[]
  ) => void
  const wantsAll = typeof options === 'object' && options?.all === true
  const mapped = resolveHost(hostname)
  if (mapped) {
    const family = mapped.includes(':') ? 6 : 4
    if (wantsAll) callback(null, [{ address: mapped, family }])
    else callback(null, mapped, family)
    return
  }
  ;(dnsLookup as unknown as (...args: unknown[]) => void)(hostname, options, callback)
}

function headersOf(raw: Record<string, string | string[] | undefined>): SimpleResponse['headers'] {
  const map: Record<string, string[]> = {}
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue
    map[name.toLowerCase()] = Array.isArray(value) ? value : [value]
  }
  return {
    raw: map,
    get(name: string): string | null {
      const values = map[name.toLowerCase()]
      return values && values.length > 0 ? values.join(', ') : null
    },
    getSetCookie(): string[] {
      return map['set-cookie'] ?? []
    },
  }
}

/** Perform one HTTP request, following redirects like fetch does. */
export async function nodeFetch(url: string, options: FetchOptions = {}): Promise<SimpleResponse> {
  let current = new URL(url)
  let method = (options.method ?? 'GET').toUpperCase()
  let body = options.body

  for (let redirects = 0; ; redirects += 1) {
    const isHttps = current.protocol === 'https:'
    const requestFn = isHttps ? httpsRequest : httpRequest
    const response = await new Promise<{
      status: number
      headers: SimpleResponse['headers']
      buffer: Buffer
      location: string | null
    }>((resolve, reject) => {
      const request = requestFn(
        current,
        {
          method,
          headers: { ...(options.headers ?? {}), ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) },
          lookup: customLookup as never,
          signal: options.signal,
          rejectUnauthorized: isHttps ? !(process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') : undefined,
          servername: isHttps ? current.hostname : undefined,
        },
        (incoming) => {
          const chunks: Buffer[] = []
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
          incoming.on('end', () =>
            resolve({
              status: incoming.statusCode ?? 0,
              headers: headersOf(incoming.headers),
              buffer: Buffer.concat(chunks),
              location: (incoming.headers.location as string | undefined) ?? null,
            }),
          )
          incoming.on('error', reject)
        },
      )
      request.on('error', reject)
      if (body) request.write(body)
      request.end()
    })

    const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && response.location
    if (isRedirect && options.redirect !== 'manual' && redirects < MAX_REDIRECTS) {
      current = new URL(response.location as string, current)
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET'
        body = undefined
      }
      continue
    }

    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: response.headers,
      text: async () => response.buffer.toString('utf8'),
      json: async <T,>() => JSON.parse(response.buffer.toString('utf8')) as T,
    }
  }
}
