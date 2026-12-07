/** AI Import for master-data entities (parties, members, items, fixed assets,
 *  chart of accounts, membership types).
 *
 * Pure helpers only — no AI provider in the app. This module:
 *   - builds the prompt the user pastes into ChatGPT / Claude / Gemini,
 *   - parses the returned JSON (or CSV) into the same canonical field space
 *     the CSV/Excel importer uses (`ENTITY_REGISTRY`),
 *   - validates rows and detects duplicates (against saved records and within
 *     the pasted batch).
 *
 * Writing happens through `executeImport` in `lib/importExport`, so tenant
 * scoping, FK resolution (account group, membership type, asset account…),
 * boolean coercion and `mapForApi` nesting behave exactly like CSV import.
 */

import { ENTITY_REGISTRY, type EntityExcelConfig } from '../excel/entities'
import { normalizeEntityDocs, parseCsvText } from '../importExport'
import { api } from '../api'
import type { ValidationError } from '../importExport'

export interface AIEntityTarget {
  /** Real Payload collection slug (`gl-accounts`, never `accounts`). */
  slug: string
  label: string
  description: string
  /** Fields the external model must always return. */
  requiredFields: string[]
  /** Allowed values / formatting hints for the prompt. */
  hints?: Record<string, string>
}

/** Master-data pages that expose the AI Import flow (order = display order). */
export const AI_ENTITY_TARGETS: AIEntityTarget[] = [
  {
    slug: 'parties',
    label: 'Parties',
    description: 'Customers, vendors, and parties that are both',
    requiredFields: ['name', 'type'],
    hints: {
      type: 'customer | vendor | both',
      donor: 'true | false',
    },
  },
  {
    slug: 'members',
    label: 'Members',
    description: 'Organisation members with contact and membership details',
    requiredFields: ['fullName'],
    hints: {
      status: 'active | inactive | suspended',
      membershipType: 'name of an existing membership type (leave empty if none)',
    },
  },
  {
    slug: 'items',
    label: 'Inventory Items',
    description: 'Goods and services with unit, valuation and prices',
    requiredFields: ['name'],
    hints: {
      unit: 'short unit label, e.g. pcs / kg / hr',
      valuationMethod: 'avco | fifo',
      active: 'true | false',
    },
  },
  {
    slug: 'fixed-assets',
    label: 'Fixed Assets',
    description: 'Assets with category, purchase cost and useful life',
    requiredFields: ['name'],
    hints: {
      category: 'vehicle | equipment | furniture | computer | building | land | other',
      status: 'active | disposed',
      purchaseDate: 'YYYY-MM-DD (AD)',
    },
  },
  {
    slug: 'gl-accounts',
    label: 'Chart of Accounts',
    description: 'Ledger accounts with code, type, class and group',
    requiredFields: ['name', 'type'],
    hints: {
      type: 'asset | liability | equity | income | expense',
      class: 'cash | bank | other',
      group: 'name of an existing account group (leave empty if none)',
      active: 'true | false',
    },
  },
  {
    slug: 'membership-types',
    label: 'Membership Types',
    description: 'Membership tiers with fee and period',
    requiredFields: ['name'],
    hints: {
      periodMonths: 'whole number of months, e.g. 12',
      active: 'true | false',
    },
  },
]

export function aiEntityTarget(slug: string): AIEntityTarget | undefined {
  return AI_ENTITY_TARGETS.find((t) => t.slug === slug)
}

function configOf(slug: string): EntityExcelConfig | undefined {
  return ENTITY_REGISTRY.get(slug)
}

export interface EntityField {
  key: string
  header: string
  required: boolean
  hint?: string
}

/** Editable fields for a target, in registry (export) column order. */
export function entityFields(slug: string): EntityField[] {
  const cfg = configOf(slug)
  const target = aiEntityTarget(slug)
  if (!cfg) return []
  const required = new Set(target?.requiredFields ?? [])
  return cfg.columns.map((c) => ({
    key: c.key,
    header: c.header,
    required: required.has(c.key),
    hint: target?.hints?.[c.key],
  }))
}

/** Canonical keys a parsed row may contain — anything else is dropped so the
 *  API never receives unknown fields. */
function allowedKeys(slug: string): Set<string> {
  const cfg = configOf(slug)
  if (!cfg) return new Set()
  const keys = new Set(cfg.columns.map((c) => c.key))
  for (const k of Object.keys(cfg.example ?? {})) keys.add(k)
  for (const v of Object.values(cfg.headerAliases ?? {})) keys.add(v)
  return keys
}

const EXAMPLE_VALUES: Record<string, unknown> = {
  name: 'Cash in Hand',
  code: '1000',
  type: 'asset',
  class: 'cash',
  group: 'Current Assets',
  openingBalance: 0,
  active: true,
  memberId: 'M-001',
  fullName: 'Sita Sharma',
  email: 'member@example.com',
  phone: '9841000001',
  bloodGroup: 'O+',
  membershipType: 'Annual Member',
  appliedDateBs: '2082-09-15',
  status: 'active',
  joinedDate: '2026-04-01',
  unit: 'pcs',
  valuationMethod: 'avco',
  reorderLevel: 10,
  openingStock: 0,
  salePrice: 150,
  purchasePrice: 100,
  category: 'equipment',
  purchaseDate: '2026-04-01',
  purchaseCost: 50000,
  salvageValue: 5000,
  usefulLifeYears: 5,
  location: 'Hall A',
  fee: 1000,
  periodMonths: 12,
  description: 'Example description',
  taxId: '300000000',
  address: 'Kathmandu',
  donor: false,
}

/** One representative example row for the prompt — never copy-paste in the
 *  app; the model is told to use it only as a shape reference. */
function promptExample(slug: string): Record<string, unknown> {
  const example: Record<string, unknown> = {}
  for (const field of entityFields(slug)) {
    const v = EXAMPLE_VALUES[field.key]
    example[field.key] = v === undefined ? '' : v
  }
  return example
}

export interface EntityImportContext {
  companyName?: string
  /** Optional free-text context (e.g. "these are dues from the member list"). */
  note?: string
}

/** Build the prompt pasted into an external LLM to extract entity rows. */
export function buildEntityImportPrompt(slug: string, ctx: EntityImportContext = {}): string {
  const cfg = configOf(slug)
  const target = aiEntityTarget(slug)
  if (!cfg || !target) throw new Error(`AI import is not available for "${slug}"`)

  const fields = entityFields(slug)
  const dedupeKeys = cfg.dedupKeys.map((k) => k.key)
  const company = ctx.companyName?.trim() || 'this organisation'

  const lines: string[] = [
    `You are a data-extraction assistant for "${company}", a Nepali community organisation using a bookkeeping app.`,
    '',
    `Extract ${target.label} records (${target.description}) from the source data the user provides and return them as JSON.`,
    '',
    'Every record must use exactly these keys (camelCase, no extra keys):',
  ]

  for (const f of fields) {
    const bits = [`- ${f.key}: ${f.header}`]
    if (f.required) bits.push('(required)')
    if (f.hint) bits.push(`— ${f.hint}`)
    lines.push(bits.join(' '))
  }

  lines.push(
    '',
    'Rules:',
    '- Output ONLY a JSON object of the form {"records": [ {...}, {...} ]}. No markdown code fences, no explanation, no text before or after the JSON.',
    '- Use the exact enum values listed above. Do not translate or capitalise them.',
    '- Dates must be YYYY-MM-DD (AD / Gregorian calendar).',
    '- Numbers must be plain (no currency symbols, commas, or units).',
    '- Use an empty string "" for values you do not know. Never invent records.',
  )

  if (dedupeKeys.length > 0) {
    lines.push(
      `- Avoid duplicate rows within your output (match on: ${dedupeKeys.join(', ')}). Records that already exist in the app will be flagged after import.`,
    )
  }

  lines.push('', 'Shape example (replace all values; do not copy it verbatim):')
  lines.push(JSON.stringify({ records: [promptExample(slug)] }, null, 2))

  if (ctx.note?.trim()) lines.push('', `Additional context: ${ctx.note.trim()}`)

  return lines.join('\n')
}

export interface AIEntityRow {
  /** Artificial key for React lists. */
  key: string
  doc: Record<string, unknown>
}

export interface EntityImportIssue extends ValidationError {
  /** 0-based row index (first data row = 0). */
  row: number
}

export interface ParsedEntityImport {
  rows: AIEntityRow[]
  issues: EntityImportIssue[]
  format: 'json' | 'csv'
}

const JSON_ARRAY_KEYS = ['records', 'docs', 'rows', 'data']

/** Pull the record array out of a parsed JSON payload. Accepts a bare array,
 *  `{records:[...]}`, `{docs:[...]}` (the AI page's model shape) and
 *  `{rows:[...]}`. */
function extractDocs(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>
    for (const key of JSON_ARRAY_KEYS) {
      if (Array.isArray(rec[key])) return rec[key] as unknown[]
    }
    // A single record object is fine too.
    if (Object.keys(rec).length > 0) return [rec]
  }
  return []
}

function looksLikeJson(text: string): boolean {
  return text.startsWith('{') || text.startsWith('[')
}

/** Parse the LLM's reply (JSON preferred, CSV accepted) into editable rows. */
export function parseEntityImport(input: string, slug: string): ParsedEntityImport {
  const text = input.trim()
  if (!text) throw new Error('Paste the AI response first.')

  const target = aiEntityTarget(slug)
  const cfg = configOf(slug)
  if (!target || !cfg) throw new Error(`AI import is not available for "${slug}"`)

  let rawDocs: Record<string, unknown>[]
  let format: 'json' | 'csv'

  if (looksLikeJson(text)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('That looks like JSON but could not be parsed. Check for markdown fences or a trailing comma.')
    }
    const docs = extractDocs(parsed)
    if (docs.length === 0) {
      throw new Error('No records found — expected an array or {"records": [...]}.')
    }
    rawDocs = docs.filter((d): d is Record<string, unknown> => !!d && typeof d === 'object' && !Array.isArray(d))
    if (rawDocs.length === 0) throw new Error('No record objects found in the pasted JSON.')
    format = 'json'
  } else {
    rawDocs = parseCsvText(text)
    if (rawDocs.length === 0) throw new Error('No rows found in the pasted CSV.')
    format = 'csv'
  }

  const allowed = allowedKeys(slug)
  const normalized = normalizeEntityDocs(slug, rawDocs)
    .map((doc) => {
      const out: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(doc)) {
        if (!allowed.has(key)) continue
        out[key] = typeof value === 'string' ? value.trim() : value
      }
      return out
    })
    // A JSON object with no recognisable field is not a record (e.g. the model
    // returned {"error": "..."}); importing it would create an empty row.
    .filter((doc) => Object.values(doc).some((v) => v !== undefined && v !== null && String(v).trim() !== ''))
  if (normalized.length === 0) {
    throw new Error('No usable records found — none of the fields matched this import.')
  }

  const issues: EntityImportIssue[] = []
  normalized.forEach((doc, i) => {
    const rowIssues = cfg.validate?.(doc) ?? []
    for (const issue of rowIssues) {
      issues.push({ ...issue, row: i })
    }
  })

  return {
    rows: normalized.map((doc, i) => ({ key: `${slug}-${i}-${Date.now()}`, doc })),
    issues,
    format,
  }
}

export interface EntityDuplicate {
  kind: 'existing' | 'batch'
  message: string
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase()

/** Identify rows that already exist (by registry dedup keys) and rows that
 *  duplicate an earlier row in the same paste. Keyed by row index. */
export function findEntityDuplicates(
  docs: Record<string, unknown>[],
  existing: Record<string, unknown>[],
  slug: string,
): Map<number, EntityDuplicate> {
  const cfg = configOf(slug)
  const result = new Map<number, EntityDuplicate>()
  if (!cfg) return result

  const keys = cfg.dedupKeys.map((k) => k.key)
  const headerOf = new Map(cfg.columns.map((c) => [c.key, c.header]))

  // existing value → display value (first match wins)
  const existingIndex = new Map<string, { label: string; value: string }>()
  for (const doc of existing) {
    for (const key of keys) {
      const value = norm(doc[key])
      if (!value || existingIndex.has(value)) continue
      existingIndex.set(value, { label: headerOf.get(key) ?? key, value: String(doc[key] ?? '') })
    }
  }

  const seen = new Map<string, number>()
  docs.forEach((doc, i) => {
    for (const key of keys) {
      const value = norm(doc[key])
      if (!value) continue

      const hit = existingIndex.get(value)
      if (hit) {
        result.set(i, {
          kind: 'existing',
          message: `Already exists — ${hit.label} "${hit.value}" is saved`,
        })
        return
      }

      const earlier = seen.get(value)
      if (earlier !== undefined) {
        result.set(i, {
          kind: 'batch',
          message: `Duplicate of row ${earlier + 1} in this paste (${headerOf.get(key) ?? key})`,
        })
        return
      }
      seen.set(value, i)
    }
  })

  return result
}

/** Fetch existing records for duplicate detection — immediate so a record
 *  saved moments ago is never reported as "new". */
export async function fetchEntityExisting(
  slug: string,
  tenantQuery: Record<string, unknown> = {},
  limit = 200,
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = []
  let page = 0
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await api<{ docs: Record<string, unknown>[] }>(`/${slug}`, {
      query: { limit, page, depth: 0, ...tenantQuery },
      immediate: true,
    })
    all.push(...(res.docs || []))
    if (!res.docs || res.docs.length < limit) break
    page++
  }
  return all
}
