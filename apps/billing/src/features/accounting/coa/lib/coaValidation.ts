/**
 * Client-side mirror of the server account validation rules.
 *
 * UX only: the server remains authoritative. Keep codes aligned with
 * `src/utilities/accountingValidation.ts` so warnings can be explained
 * consistently in the UI.
 */
import type { CoaAccount, CoaType } from './types'

export type CoaSeverity = 'error' | 'warning'

export interface CoaIssue {
  code: string
  field: string
  message: string
  severity: CoaSeverity
}

export interface CoaDraft {
  code?: string
  name?: string
  type?: CoaType | ''
  parentId?: number | string | null
  normalBalance?: 'debit' | 'credit' | ''
  financialStatement?: string | null
  statementSection?: string | null
  class?: string | null
}

export interface CoaValidationContext {
  /** Codes already used in the active company, excluding the edited account. */
  existingCodes: string[]
  parentType?: string | null
  taxonomy: {
    types: readonly string[]
    classes: readonly string[]
    sectionMeta: Record<string, { financialStatement: string; defaultType: string }>
  }
}

const DEFAULT_NORMAL: Record<string, 'debit' | 'credit'> = {
  asset: 'debit',
  expense: 'debit',
  liability: 'credit',
  equity: 'credit',
  income: 'credit',
}

/** True when any issue is severity "error". */
export const hasErrors = (issues: CoaIssue[]): boolean =>
  issues.some((issue) => issue.severity === 'error')

export function validateAccountDraft(draft: CoaDraft, ctx: CoaValidationContext): CoaIssue[] {
  const issues: CoaIssue[] = []
  const code = String(draft.code ?? '').trim()
  const name = String(draft.name ?? '').trim()

  if (!name) {
    issues.push({
      code: 'ACCT-001',
      field: 'name',
      message: 'Account name cannot be blank.',
      severity: 'error',
    })
  }
  if (!code) {
    issues.push({
      code: 'ACCT-002',
      field: 'code',
      message: 'Account code is required.',
      severity: 'error',
    })
  } else if (ctx.existingCodes.map((c) => String(c).trim()).includes(code)) {
    issues.push({
      code: 'ACCT-003',
      field: 'code',
      message: `Account code "${code}" already exists in this company.`,
      severity: 'error',
    })
  }
  if (!draft.type) {
    issues.push({
      code: 'ACCT-004',
      field: 'type',
      message: 'Account type is required.',
      severity: 'error',
    })
  } else if (!ctx.taxonomy.types.includes(draft.type)) {
    issues.push({
      code: 'ACCT-005',
      field: 'type',
      message: `Invalid account type "${draft.type}".`,
      severity: 'error',
    })
  }

  // Cross-type children are not allowed (server: ACCT-007).
  if (draft.parentId != null && draft.type) {
    if (!ctx.parentType) {
      issues.push({
        code: 'ACCT-006',
        field: 'parent',
        message: 'Parent account type could not be resolved.',
        severity: 'error',
      })
    } else if (ctx.parentType !== draft.type) {
      issues.push({
        code: 'ACCT-007',
        field: 'parent',
        message: `Account type "${draft.type}" is not compatible with parent type "${ctx.parentType}".`,
        severity: 'error',
      })
    }
  }

  if (draft.type && draft.normalBalance) {
    const expected = DEFAULT_NORMAL[draft.type]
    if (expected && draft.normalBalance !== expected) {
      issues.push({
        code: 'ACCT-008',
        field: 'normalBalance',
        message: `Normal balance "${draft.normalBalance}" is unusual for type "${draft.type}".`,
        severity: 'warning',
      })
    }
  }

  // Presentation section and statement must agree when both are set.
  if (draft.statementSection) {
    const meta = ctx.taxonomy.sectionMeta[draft.statementSection]
    if (!meta) {
      issues.push({
        code: 'CLASSIFICATION-UNKNOWN',
        field: 'statementSection',
        message: `Unknown statement section "${draft.statementSection}".`,
        severity: 'error',
      })
    } else {
      if (draft.financialStatement && draft.financialStatement !== meta.financialStatement) {
        issues.push({
          code: 'CLASSIFICATION-STATEMENT',
          field: 'statementSection',
          message: `Section "${draft.statementSection}" belongs to ${meta.financialStatement}, not ${draft.financialStatement}.`,
          severity: 'error',
        })
      }
      if (draft.type && meta.defaultType !== draft.type) {
        issues.push({
          code: 'CLASSIFICATION-TYPE',
          field: 'statementSection',
          message: `Section "${draft.statementSection}" is normally used by ${meta.defaultType} accounts, not ${draft.type}.`,
          severity: 'warning',
        })
      }
    }
  }

  return issues
}

/** Identity fields locked once an account has activity (server: ACCT-011). */
export const IDENTITY_FIELDS = [
  'code',
  'type',
  'class',
  'group',
  'parent',
  'normalBalance',
  'financialStatement',
  'postingAllowed',
] as const

/**
 * Fields the UI must lock. `protectedFields` comes from `/gl-accounts/meta`
 * and `/gl-accounts/:id/integrity` (the integrity endpoint wins when present).
 */
export function lockedFieldsFor(
  account: Pick<CoaAccount, 'id'> | null | undefined,
  opts: { protectedFields?: string[]; hasActivity?: boolean; isSystem?: boolean },
): Set<string> {
  const locked = new Set<string>(opts.protectedFields ?? [])
  if (opts.isSystem) {
    for (const field of [
      'code',
      'type',
      'group',
      'parent',
      'class',
      'normalBalance',
      'postingAllowed',
    ]) {
      locked.add(field)
    }
  }
  if (opts.hasActivity) {
    for (const field of IDENTITY_FIELDS) locked.add(field)
  }
  if (!account) return locked
  return locked
}

export function issueListForField(issues: CoaIssue[], field: string): CoaIssue[] {
  return issues.filter((issue) => issue.field === field)
}
