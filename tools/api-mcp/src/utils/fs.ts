/** Small filesystem/path helpers shared by tools and the runner. */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { config } from '../config.js'

export function ensureDir(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function writeJsonFile(path: string, value: unknown): string {
  ensureDir(dirname(path))
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return path
}

export function readJsonFile<T>(path: string): T | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

export function readTextIfExists(path: string): string | null {
  if (!existsSync(path)) return null
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue
    const full = join(dir, entry)
    out.push(full)
  }
  return out
}

export function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory()
}

/** Returns the markdown section body for a heading (## or ###), or null. */
export function markdownSection(markdown: string, heading: string): string | null {
  const lines = markdown.split(/\r?\n/)
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = lines.findIndex((line) => new RegExp(`^#{2,4}\\s+${escaped}\\s*$`, 'i').test(line.trim()))
  if (start === -1) return null
  const level = (lines[start].match(/^#+/) || ['##'])[0].length
  const body: string[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = lines[i].match(/^(#{1,6})\s+/)
    if (match && match[1].length <= level) break
    body.push(lines[i])
  }
  return body.join('\n').trim()
}

export function reportsDir(): string {
  return ensureDir(config.reportDir)
}

export function stateDir(): string {
  return ensureDir(config.stateDir)
}

export function resolvePackagePath(relative: string): string {
  return resolve(config.packageRoot, relative)
}
