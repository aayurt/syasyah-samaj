import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn())

vi.mock('../api', () => ({
  api: apiMock,
  list: vi.fn().mockResolvedValue({ docs: [], total: 0 }),
  useSyncState: () => ({ cacheVersion: 0, online: true, syncingCount: 0, lastSyncAt: null }),
}))

import {
  AI_ENTITY_TARGETS,
  aiEntityTarget,
  buildEntityImportPrompt,
  entityFields,
  fetchEntityExisting,
  findEntityDuplicates,
  parseEntityImport,
} from '../ai/entityImport'

describe('AI entity targets', () => {
  it('exposes exactly the six master-data pages that have the AI Import button', () => {
    expect(AI_ENTITY_TARGETS.map((t) => t.slug)).toEqual([
      'parties',
      'members',
      'items',
      'fixed-assets',
      'gl-accounts',
      'membership-types',
    ])
  })

  it('resolves a target and its editable fields from the import registry', () => {
    expect(aiEntityTarget('members')?.label).toBe('Members')
    expect(aiEntityTarget('nope')).toBeUndefined()

    const fields = entityFields('members')
    expect(fields.map((f) => f.key)).toContain('fullName')
    expect(fields.find((f) => f.key === 'fullName')?.required).toBe(true)
    expect(fields.find((f) => f.key === 'phone')?.header).toBe('Phone')
  })
})

describe('buildEntityImportPrompt', () => {
  it('describes every field, required markers, enums and the output shape', () => {
    const prompt = buildEntityImportPrompt('parties', { companyName: 'Acme Cooperative' })

    expect(prompt).toContain('Acme Cooperative')
    expect(prompt).toContain('Parties')
    // fields + headers
    expect(prompt).toContain('- name: Name (required)')
    expect(prompt).toContain('- email: Email')
    expect(prompt).toContain('- type: Type (required) — customer | vendor | both')
    // JSON contract
    expect(prompt).toContain('{"records": [ {...}, {...} ]}')
    expect(prompt).toContain('YYYY-MM-DD')
    // dedupe guidance from the registry keys
    expect(prompt).toContain('name, phone, taxId')
    // shape example uses real keys
    expect(prompt).toContain('"records": [')
  })

  it('falls back to a neutral company name and rejects unknown collections', () => {
    const prompt = buildEntityImportPrompt('items')
    expect(prompt).toContain('this organisation')
    expect(prompt).toContain('Inventory Items')
    expect(() => buildEntityImportPrompt('documents')).toThrow(/not available/)
  })
})

describe('parseEntityImport', () => {
  it('parses {"records": [...]} JSON into canonical rows', () => {
    const parsed = parseEntityImport(
      JSON.stringify({
        records: [
          { name: 'Hari Traders', type: 'vendor', phone: '9841000001', donor: 'No' },
          { name: 'Ram Store', type: 'customer' },
        ],
      }),
      'parties',
    )

    expect(parsed.format).toBe('json')
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0].doc).toMatchObject({ name: 'Hari Traders', type: 'vendor' })
    // registry boolean coercion ('No' → false)
    expect(parsed.rows[0].doc.donor).toBe(false)
    expect(parsed.issues).toEqual([])
  })

  it('accepts the AI page’s {"docs": [...]} shape and a bare array', () => {
    const docsShape = parseEntityImport(
      JSON.stringify({ docs: [{ fullName: 'Sita Sharma', email: 'sita@example.com' }] }),
      'members',
    )
    expect(docsShape.rows[0].doc.fullName).toBe('Sita Sharma')

    const arrayShape = parseEntityImport(
      JSON.stringify([{ name: 'Annual Member', fee: 1000, periodMonths: 12 }]),
      'membership-types',
    )
    expect(arrayShape.rows[0].doc.fee).toBe(1000)
    expect(arrayShape.rows[0].doc.periodMonths).toBe(12)
  })

  it('accepts a single record object', () => {
    const parsed = parseEntityImport(JSON.stringify({ name: 'Laptop', code: 'ITM-1' }), 'items')
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0].doc.name).toBe('Laptop')
  })

  it('parses CSV output through the registry header mapping', () => {
    const parsed = parseEntityImport(
      'Member ID,Full Name,Email,Phone,Membership Type,Status\nM-1,Gita Rai,gita@example.com,9841000009,Annual Member,active',
      'members',
    )
    expect(parsed.format).toBe('csv')
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0].doc).toMatchObject({
      memberId: 'M-1',
      fullName: 'Gita Rai',
      email: 'gita@example.com',
      phone: '9841000009',
      membershipType: 'Annual Member',
    })
  })

  it('drops unknown keys the API would reject', () => {
    const parsed = parseEntityImport(
      JSON.stringify({ records: [{ name: 'Hari Traders', type: 'vendor', javascript: 'x', id: 4 }] }),
      'parties',
    )
    expect(parsed.rows[0].doc).not.toHaveProperty('javascript')
    expect(parsed.rows[0].doc).not.toHaveProperty('id')
  })

  it('reports per-row validation issues with 0-based row indices', () => {
    const parsed = parseEntityImport(
      JSON.stringify({
        records: [
          { fullName: 'Sita Sharma', email: 'sita@example.com' },
          { email: 'missing-name@example.com' },
          { fullName: 'Bad Phone', phone: 'abc' },
        ],
      }),
      'members',
    )
    // Second row misses the required full name.
    expect(parsed.issues.some((i) => i.row === 1 && i.severity === 'error')).toBe(true)
    // Bad phone is a warning, not a hard error.
    expect(
      parsed.issues.some((i) => i.row === 2 && i.field === 'phone' && i.severity === 'warning'),
    ).toBe(true)
  })

  it('flags invalid chart-of-accounts types', () => {
    const parsed = parseEntityImport(
      JSON.stringify({ records: [{ name: 'Cash', type: 'cash-ish' }] }),
      'gl-accounts',
    )
    expect(parsed.issues.some((i) => i.field === 'type' && i.severity === 'error')).toBe(true)
  })

  it('rejects empty, unparseable JSON and unrelated text', () => {
    expect(() => parseEntityImport('   ', 'parties')).toThrow(/Paste the AI response/)
    expect(() => parseEntityImport('{ bad json', 'parties')).toThrow(/could not be parsed/)
    expect(() => parseEntityImport('{"foo": 1}', 'parties')).toThrow(/No usable records/)
    expect(() => parseEntityImport('[1, 2, 3]', 'parties')).toThrow(/No record objects/)
  })
})

describe('findEntityDuplicates', () => {
  const existingParties = [
    { id: 1, name: 'Hari Traders', phone: '9841000001' },
    { id: 2, name: 'Ram Store', taxId: '300111222' },
  ]

  it('flags rows that match a saved record by any dedup key', () => {
    const docs = [
      { name: 'hari traders' }, // case-insensitive name match
      { name: 'New Party', phone: '9841000001' }, // phone match
      { name: 'Genuinely New', type: 'customer' },
    ]
    const duplicates = findEntityDuplicates(docs, existingParties, 'parties')

    expect(duplicates.get(0)?.kind).toBe('existing')
    expect(duplicates.get(0)?.message).toContain('Hari Traders')
    expect(duplicates.get(1)?.kind).toBe('existing')
    expect(duplicates.has(2)).toBe(false)
  })

  it('flags duplicates within the pasted batch, pointing at the earlier row', () => {
    const duplicates = findEntityDuplicates(
      [
        { code: 'FA-1', name: 'Laptop' },
        { code: 'FA-2', name: 'Chair' },
        { code: 'fa-1', name: 'Laptop duplicate' },
      ],
      [],
      'fixed-assets',
    )
    expect(duplicates.has(0)).toBe(false)
    expect(duplicates.has(1)).toBe(false)
    expect(duplicates.get(2)?.kind).toBe('batch')
    expect(duplicates.get(2)?.message).toContain('row 1')
  })

  it('does not flag empty key values', () => {
    const duplicates = findEntityDuplicates(
      [{ name: 'Party A', phone: '' }, { name: 'Party B', phone: '' }],
      existingParties,
      'parties',
    )
    expect(duplicates.size).toBe(0)
  })
})

describe('fetchEntityExisting', () => {
  beforeEach(() => {
    apiMock.mockReset()
  })

  it('paginates and always asks past the cache for fresh records', async () => {
    apiMock
      .mockResolvedValueOnce({ docs: [{ id: 1 }, { id: 2 }] })
      .mockResolvedValueOnce({ docs: [] })

    const docs = await fetchEntityExisting('parties', { tenant: 't1' }, 2)
    expect(docs).toHaveLength(2)
    expect(apiMock).toHaveBeenCalledTimes(2)
    expect(apiMock.mock.calls[0][1]).toMatchObject({
      query: { limit: 2, page: 0, depth: 0, tenant: 't1' },
      immediate: true,
    })
  })
})
