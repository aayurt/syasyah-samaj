/**
 * Phase 5.3.1 — tenant-scoped canonical statement-template seeding.
 *
 * Seeding is idempotent on (parent tenant, canonical code): running it any
 * number of times creates no duplicates and never overwrites an existing
 * template (including a customer-edited one with the same code).
 */

import {
  CANONICAL_STATEMENT_TEMPLATES,
  statementSectionOptions,
  type CanonicalStatementTemplate,
} from './statementSections'

export interface SeedSummary {
  parentId: number | string
  parentCode: string
  created: string[]
  existing: string[]
}

export interface SeedAllSummary {
  parents: number
  created: number
  existing: number
  results: SeedSummary[]
}

export function canonicalTemplateData(
  seed: CanonicalStatementTemplate,
  parentId: number | string,
) {
  return {
    name: seed.name,
    code: seed.code,
    type: seed.type,
    class: 'other' as const,
    tenant: parentId,
    level: 1,
    sortOrder: CANONICAL_STATEMENT_TEMPLATES.indexOf(seed) * 10,
    isSystem: seed.isSystem,
    active: true,
    financialStatement: seed.financialStatement,
    normalBalance: seed.normalBalance,
    currencyCode: 'NPR',
    statementSection: seed.statementSection,
  }
}

function idOf(value: unknown): number | string | null {
  if (value == null) return null
  if (typeof value === 'object' && value !== null && 'id' in (value as any)) {
    return idOf((value as any).id)
  }
  if (typeof value === 'number') return value
  if (typeof value === 'string') return /^\d+$/.test(value) ? Number(value) : value
  return null
}

/** Seed the canonical statement templates for one parent accounting entity. */
export async function seedStatementTemplatesForParent(
  payload: any,
  parentId: number | string,
): Promise<SeedSummary> {
  const parent = await payload.findByID({
    collection: 'tenants',
    id: parentId,
    depth: 0,
    overrideAccess: true,
  })
  const parentCode = String((parent as any)?.code ?? '')
  const created: string[] = []
  const existing: string[] = []

  for (const seed of CANONICAL_STATEMENT_TEMPLATES) {
    const found = await payload.find({
      collection: 'coa-template-accounts',
      where: {
        and: [{ tenant: { equals: parentId } }, { code: { equals: seed.code } }],
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if ((found?.docs?.length ?? 0) > 0) {
      existing.push(seed.code)
      continue
    }
    await payload.create({
      collection: 'coa-template-accounts',
      data: canonicalTemplateData(seed, parentId) as any,
      overrideAccess: true,
    })
    created.push(seed.code)
  }

  return { parentId, parentCode, created, existing }
}

/** Seed canonical templates for every parent accounting entity. */
export async function seedStatementTemplatesForAllParents(payload: any): Promise<SeedAllSummary> {
  const parentsRes = await payload.find({
    collection: 'tenants',
    where: { parent: { exists: false } },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  const parents: any[] = parentsRes?.docs ?? []
  const results: SeedSummary[] = []
  let created = 0
  let existing = 0
  for (const parent of parents) {
    if (idOf(parent.id) == null) continue
    const result = await seedStatementTemplatesForParent(payload, parent.id)
    created += result.created.length
    existing += result.existing.length
    results.push(result)
  }
  return { parents: results.length, created, existing, results }
}

export { statementSectionOptions }
