import type { Payload } from 'payload'

/**
 * Phase 2 — COA integrity.
 *
 * Accounting integrity is enforced here, on the server, at the collection
 * hooks. The UI may mirror these rules for a nicer experience, but it is never
 * the authority.
 *
 * Two guarantees:
 *   1. An account referenced by any accounting record cannot be deleted.
 *   2. Once an account has accounting activity, its code / type /
 *      classification cannot change. Descriptive edits (name, description,
 *      notes, currency) stay allowed.
 *
 * System accounts — flagged `isSystem`, or wired as a default posting account
 * in billing-settings — additionally cannot be deleted, re-coded, re-typed or
 * deactivated.
 */

/** Collections/fields that reference a GL account. */
const ACCOUNT_REFERENCES: {
  collection: string
  label: string
  paths: string[]
}[] = [
  { collection: 'gl-accounts', label: 'child accounts', paths: ['parent'] },
  { collection: 'journal-entries', label: 'journal entries', paths: ['lines.account'] },
  { collection: 'opening-balances', label: 'opening balances', paths: ['account'] },
  // Journal-voucher documents are covered by their posted journal entry.
  { collection: 'documents', label: 'documents', paths: ['lines.account'] },
  { collection: 'bank-statements', label: 'bank statements', paths: ['account'] },
  { collection: 'tax-types', label: 'tax types', paths: ['salesAccount', 'purchaseAccount'] },
  { collection: 'items', label: 'items', paths: ['salesAccount', 'purchaseAccount'] },
  { collection: 'parties', label: 'parties', paths: ['receivableAccount', 'payableAccount'] },
  {
    collection: 'payroll-runs',
    label: 'payroll runs',
    paths: ['expenseAccount', 'paymentAccount', 'statutoryExpenseAccount', 'lines.account', 'deductions.account'],
  },
  { collection: 'employees', label: 'employees', paths: ['deductions.account', 'allowances.account'] },
  {
    collection: 'payroll-component-accounts',
    label: 'payroll component mappings',
    paths: ['account', 'expenseAccount', 'liabilityAccount'],
  },
]

/** Accounting records that prove an account has been used in the books. */
const ACTIVITY_COLLECTIONS = new Set([
  'journal-entries',
  'opening-balances',
  'documents',
  'bank-statements',
])

/** Fields that define what an account *is*. Changing them rewrites history. */
export const PROTECTED_ACCOUNT_FIELDS = [
  'code',
  'type',
  'group',
  'parent',
  'class',
  'normalBalance',
  'financialStatement',
  'postingAllowed',
  'controlAccount',
] as const

export type ReferenceCount = {
  collection: string
  label: string
  count: number
}

function refId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'object') {
    const id = (value as { id?: unknown }).id
    return id === null || id === undefined ? null : String(id)
  }
  return String(value)
}

/** Relationship values normalise to ids; scalar fields compare strictly. */
function sameValue(a: unknown, b: unknown): boolean {
  return refId(a) === refId(b)
}

const RELATIONSHIP_FIELDS = new Set(['group', 'parent'])

function sameFieldValue(field: string, a: unknown, b: unknown): boolean {
  if (RELATIONSHIP_FIELDS.has(field)) return refId(a) === refId(b)
  return (a ?? null) === (b ?? null)
}

function emailSafeLabel(code: string | null | undefined, name: string | null | undefined): string {
  const codePart = code ? `${code} — ` : ''
  return `${codePart}${name || 'Untitled account'}`
}

/** Count references to an account across accounting collections. */
export async function collectAccountReferences(
  payload: Payload,
  accountId: number | string,
): Promise<ReferenceCount[]> {
  const out: ReferenceCount[] = []

  for (const ref of ACCOUNT_REFERENCES) {
    const where =
      ref.paths.length === 1
        ? { [ref.paths[0]!]: { equals: accountId } }
        : { or: ref.paths.map((path) => ({ [path]: { equals: accountId } })) }
    try {
      const res = await payload.find({
        collection: ref.collection as any,
        where: where as any,
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
      out.push({ collection: ref.collection, label: ref.label, count: res.totalDocs ?? 0 })
    } catch {
      // A deployment without this collection does not weaken the rest of the
      // checks — every known collection still protects the account.
    }
  }

  return out
}

/** True when the account has been posted to, opened or used on a document. */
export async function hasAccountingActivity(
  payload: Payload,
  accountId: number | string,
): Promise<boolean> {
  const refs = await collectAccountReferences(payload, accountId)
  return refs.some((r) => ACTIVITY_COLLECTIONS.has(r.collection) && r.count > 0)
}

/** Default posting roles in billing-settings that point at a GL account. */
const DEFAULT_ACCOUNT_FIELDS = [
  'receivableAccount',
  'payableAccount',
  'revenueAccount',
  'expenseAccount',
  'taxAccount',
  'cashAccount',
  'bankAccount',
  'pettyCashAccount',
  'membershipFeeAccount',
  'donationAccount',
  'inventoryAccount',
  'cogsAccount',
  'interIllakaClearingAccount',
  'returnsAccount',
  'accruedPayableAccount',
  'depreciationAccount',
  'accumulatedDepreciationAccount',
  'fixedAssetCostAccount',
  'disposalGainLossAccount',
  'goodwillCostAccount',
  'accumulatedAmortisationAccount',
  'amortisationExpenseAccount',
  'impairmentLossAccount',
  'revaluationSurplusAccount',
] as const

function humanizeKey(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim()
}

/** Labels of the default posting roles (billing-settings) using this account. */
export async function defaultMappingLabels(
  payload: Payload,
  accountId: number | string,
): Promise<string[]> {
  let settings: any
  try {
    settings = await payload.findGlobal({ slug: 'billing-settings', depth: 0 })
  } catch {
    return []
  }
  if (!settings) return []

  const labels: string[] = []
  for (const field of DEFAULT_ACCOUNT_FIELDS) {
    if (sameValue(settings[field], accountId)) labels.push(humanizeKey(field))
  }
  if (Array.isArray(settings.cogsAccounts)) {
    if (settings.cogsAccounts.some((row: any) => sameValue(row?.account, accountId))) {
      labels.push('COGS accounts')
    }
  }
  return labels
}

export async function isSystemAccount(
  payload: Payload,
  accountId: number | string,
  account?: { isSystem?: boolean | null } | null,
): Promise<boolean> {
  if (account?.isSystem === true) return true
  const mappings = await defaultMappingLabels(payload, accountId)
  return mappings.length > 0
}

function describeReferences(refs: ReferenceCount[]): string {
  return refs
    .filter((r) => r.count > 0)
    .map((r) => `${r.count} ${r.label}`)
    .join(', ')
}

/**
 * Throws when an account must not be deleted. Deactivate it instead.
 */
export async function assertAccountDeletable(
  payload: Payload,
  account: { id: number | string; code?: string | null; name?: string | null; isSystem?: boolean | null },
): Promise<void> {
  const label = emailSafeLabel(account.code, account.name)
  const refs = await collectAccountReferences(payload, account.id)
  const described = describeReferences(refs)

  if (described) {
    throw new Error(
      `Cannot delete account ${label}: it is referenced by ${described}. ` +
        'Set its status to "inactive" instead — history must stay readable.',
    )
  }

  const mappings = await defaultMappingLabels(payload, account.id)
  if (mappings.length > 0) {
    throw new Error(
      `Cannot delete account ${label}: it is a system default account (${mappings.join(', ')}). ` +
        'Reassign the default before deleting it.',
    )
  }

  if (account.isSystem === true) {
    throw new Error(`Cannot delete account ${label}: it is a system account. Deactivate it instead.`)
  }
}

/**
 * Throws when an update would rewrite what an account is after it has been
 * used, or when a system account is being altered improperly.
 * Descriptive edits are always allowed.
 */
export async function assertAccountUpdateAllowed(
  payload: Payload,
  {
    id,
    data,
    originalDoc,
  }: {
    id: number | string
    data: Record<string, unknown>
    originalDoc: Record<string, unknown>
  },
): Promise<void> {
  const label = emailSafeLabel(originalDoc.code as string | null, originalDoc.name as string | null)

  const changed = PROTECTED_ACCOUNT_FIELDS.filter(
    (field) => data[field] !== undefined && !sameFieldValue(field, data[field], originalDoc[field]),
  )

  const system = await isSystemAccount(payload, id, originalDoc as { isSystem?: boolean | null })

  if (system) {
    if (changed.length > 0) {
      throw new Error(
        `Account ${label} is a system account: its ${changed.join(', ')} cannot be changed. ` +
          'Only descriptive fields (name, description, notes) may be edited.',
      )
    }
    const deactivating =
      (data.status !== undefined && data.status !== originalDoc.status && data.status !== 'active') ||
      (data.active === false && originalDoc.active !== false)
    if (deactivating) {
      throw new Error(
        `Account ${label} is a system account and cannot be deactivated or blocked while default postings depend on it.`,
      )
    }
    return
  }

  if (changed.length === 0) return
  if (!(await hasAccountingActivity(payload, id))) return

  throw new Error(
    `Account ${label} already has accounting activity, so its ${changed.join(', ')} cannot be changed. ` +
      'Create a new account and map future postings to it instead — history must not be rewritten.',
  )
}
