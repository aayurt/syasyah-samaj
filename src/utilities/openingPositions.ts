/**
 * Phase 4 — opening-balance provenance for the account balance endpoints.
 *
 * The canonical, fiscal-year-scoped store of opening positions is the
 * `opening-balances` collection. The older per-account field
 * `gl-accounts.openingBalance` is deprecated and must only be used as a
 * fallback for a tenant that has zero `opening-balances` rows for the
 * requested fiscal year — the two stores are never mixed for the same
 * account.
 *
 * These helpers are pure (no Payload/DB/IO side effects) so the precedence and
 * sign rules can be unit-tested directly. They mirror the provenance rules in
 * `loadJournalForBalanceSheet` (src/utilities/consolidatedFinancialStatements.ts):
 *
 *   - An opening-balance row linked to a *posted* journal entry is represented
 *     by that journal entry (which `sumPostedByAccount` already includes), so
 *     the row is skipped from the opening position (counted once).
 *   - An approved / posted row with no posted journal entry is an unposted
 *     opening position and contributes its signed amount at opening.
 *   - Draft rows are ignored and counted; reversed / rejected / unknown rows
 *     are ignored and counted; both produce warnings.
 *   - `opening-balances.amount` is directional and debit-positive exactly as
 *     the save-wizard validation and the fiscal-year close write it:
 *     positive = debit, negative = credit, independent of account type.
 *     `openingSums` therefore carries raw debit/credit buckets; conversion to
 *     the "normal balance" presentation used by `/balances` (assets/expenses
 *     debit-positive, liabilities/equity/income credit-positive) happens in
 *     `resolveOpeningAmounts`.
 */

import { round2, toNum } from './journalValidation'

export type OpeningSum = { debit: number; credit: number }

export type OpeningSource = 'opening-balances' | 'legacy-field' | 'mixed' | 'none'

/** Minimal shape of an `opening-balances` document (Payload relationship ids
 * may come back as numbers or as `{ id }` objects). */
export type OpeningBalanceDocLike = {
  id?: number | string | null
  account?: unknown
  tenant?: unknown
  fiscalYear?: unknown
  amount?: unknown
  status?: string | null
  postedToJournal?: boolean | null
  postedJournalEntry?: unknown
}

/** Minimal shape of a journal entry used for provenance resolution. */
export type LinkedJournalEntryLike = {
  id?: number | string | null
  status?: string | null
}

export type OpeningPositionSummary = {
  /** Raw signed opening position per account: positive amounts land in the
   * debit bucket, negative amounts in the credit bucket. */
  openingSums: Map<number, OpeningSum>
  /** Tenants that have at least one opening-balances row for the requested FY. */
  tenantsWithPositions: Set<number>
  /** Rows already represented by a posted journal entry (skipped, not added). */
  postedLinked: number
  /** Approved/posted rows with no posted journal entry (added at opening). */
  unpostedAdded: number
  /** Draft rows ignored (not included). */
  draftIgnored: number
  /** Reversed / rejected / unknown rows ignored (not included). */
  reversedIgnored: number
  /** Per-row provenance warnings (informational). */
  warnings: string[]
}

/** Resolve a relationship value to a numeric id, or null when absent/invalid. */
export function idOf(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const raw =
    typeof value === 'object' && value !== null && 'id' in (value as Record<string, unknown>)
      ? (value as Record<string, unknown>).id
      : value
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/** Assets and expenses are debit-normal; everything else is credit-normal. */
export function isDebitNormal(type: string | null | undefined): boolean {
  return type === 'asset' || type === 'expense'
}

function addTo(sums: Map<number, OpeningSum>, accountId: number, debit: number, credit: number): void {
  const s = sums.get(accountId) || { debit: 0, credit: 0 }
  s.debit += debit
  s.credit += credit
  sums.set(accountId, s)
}

/**
 * Build the provenance-aware opening position from opening-balances docs and
 * the journal entries they link to.
 *
 * `linkedJes` only needs `{ id, status }`; passing the subset referenced by
 * `postedJournalEntry` is sufficient (missing ids are treated as dangling
 * references and warned about).
 */
export function summarizeOpeningPositions(
  obDocs: OpeningBalanceDocLike[] | null | undefined,
  linkedJes: LinkedJournalEntryLike[] | null | undefined,
): OpeningPositionSummary {
  const docs = obDocs || []
  const linkedJeById = new Map<number, LinkedJournalEntryLike>()
  for (const je of linkedJes || []) {
    const jeId = idOf(je?.id)
    if (jeId != null) linkedJeById.set(jeId, je)
  }

  const openingSums: Map<number, OpeningSum> = new Map()
  const tenantsWithPositions = new Set<number>()
  const warnings: string[] = []

  // A tenant "has opening-balances rows" even when the amount is zero: the
  // presence of the row selects this store for that tenant, so the legacy
  // gl-accounts field must not be mixed in for it.
  for (const ob of docs) {
    const tenantId = idOf(ob.tenant)
    if (tenantId != null) tenantsWithPositions.add(tenantId)
  }

  let postedLinked = 0
  let unpostedAdded = 0
  let draftIgnored = 0
  let reversedIgnored = 0

  for (const ob of docs) {
    const accountId = idOf(ob.account)
    if (accountId == null) continue

    const amount = toNum(ob.amount)
    if (amount === 0) continue

    const linkedJeId = idOf(ob.postedJournalEntry)
    const linkedJe = linkedJeId != null ? linkedJeById.get(linkedJeId) : null
    const status = String(ob.status || '')
    const represented = !!linkedJe && linkedJe.status === 'posted'

    if (represented) {
      // Counted exactly once: the linked posted journal entry is already part
      // of the posted movement summed by sumPostedByAccount.
      postedLinked += 1
      continue
    }

    if (status === 'draft') {
      draftIgnored += 1
      warnings.push(
        `Opening balance ${ob.id ?? '?'} (account ${accountId}) is still a draft and was not included in the opening position.`,
      )
      continue
    }

    if (status === 'approved' || status === 'posted') {
      // Unposted opening position: add once at opening.
      if (amount > 0) addTo(openingSums, accountId, amount, 0)
      else addTo(openingSums, accountId, 0, Math.abs(amount))
      unpostedAdded += 1
      if (linkedJeId != null && !linkedJe) {
        warnings.push(
          `Opening balance ${ob.id ?? '?'} references journal entry ${linkedJeId} that no longer exists; its amount was included as an unposted opening position.`,
        )
      } else if (ob.postedToJournal === true && linkedJeId == null) {
        warnings.push(
          `Opening balance ${ob.id ?? '?'} is flagged postedToJournal but has no linked journal entry; its amount was included as an unposted opening position.`,
        )
      }
      continue
    }

    // reversed / rejected / unknown: never contribute to the opening position.
    reversedIgnored += 1
    warnings.push(
      `Opening balance ${ob.id ?? '?'} (account ${accountId}) has status '${status || 'unknown'}' and was not included in the opening position.`,
    )
  }

  return {
    openingSums,
    tenantsWithPositions,
    postedLinked,
    unpostedAdded,
    draftIgnored,
    reversedIgnored,
    warnings,
  }
}

/** Minimal account shape needed to resolve its opening position. */
export type OpeningAccountLike = {
  id?: number | string | null
  tenant?: unknown
  type?: string | null
  openingBalance?: unknown
}

export type OpeningResolution = {
  /** Opening balance per account, normalised to the `/balances` presentation:
   * assets/expenses debit-positive, liabilities/equity/income credit-positive. */
  openingByAccount: Map<number, number>
  openingSource: OpeningSource
  /** Accounts that fell back to the legacy gl-accounts.openingBalance field. */
  legacyFallbackAccountIds: number[]
  /** Accounts whose opening came from the fiscal-year opening-balances store. */
  openingBalancesAccountIds: number[]
  warnings: string[]
}

/**
 * Resolve the opening balance for every account, applying store precedence.
 *
 * Precedence (documented so the two stores cannot diverge unnoticed):
 *   1. When `fiscalYearScoped` is false (no fiscalYear requested) the historical
 *      all-time behaviour is preserved: every account uses the legacy
 *      `gl-accounts.openingBalance`. The opening-balances collection is not
 *      consulted and its counts are zero.
 *   2. When `fiscalYearScoped` is true and the account's tenant has at least one
 *      opening-balances row for that fiscal year, opening comes *only* from
 *      those rows (drafts/reversed ignored, unposted approved added). A legacy
 *      value on the same account is ignored with a warning.
 *   3. When the account's tenant has zero opening-balances rows for that fiscal
 *      year, the account falls back to the legacy field.
 *
 * Per-account mixing never happens; `openingSource` reports whether the result
 * came from the FY store, the legacy field, a mix of both (different tenants)
 * or no opening data at all.
 */
export function resolveOpeningAmounts(input: {
  accounts: OpeningAccountLike[] | null | undefined
  positions?: OpeningPositionSummary | null
  fiscalYearScoped: boolean
  fiscalYearLabel?: string | number | null
}): OpeningResolution {
  const accounts = input.accounts || []
  const positions = input.positions ?? null
  const warnings: string[] = []

  const openingByAccount = new Map<number, number>()
  const legacyFallbackAccountIds: number[] = []
  const openingBalancesAccountIds: number[] = []

  let anyNonZeroLegacy = false
  let hasObScopedAccount = false

  const fyLabel =
    input.fiscalYearLabel != null && input.fiscalYearLabel !== ''
      ? String(input.fiscalYearLabel)
      : 'the selected fiscal year'

  for (const account of accounts) {
    const accountId = idOf(account.id)
    if (accountId == null) continue

    const legacy = round2(toNum(account.openingBalance))

    if (!input.fiscalYearScoped) {
      openingByAccount.set(accountId, legacy)
      if (legacy !== 0) anyNonZeroLegacy = true
      continue
    }

    const tenantId = idOf(account.tenant)
    const hasPositions =
      tenantId != null && (positions?.tenantsWithPositions.has(tenantId) ?? false)

    if (!hasPositions) {
      // No fiscal-year rows for this tenant: legacy fallback (never mixed with
      // opening-balances for this account).
      openingByAccount.set(accountId, legacy)
      legacyFallbackAccountIds.push(accountId)
      if (legacy !== 0) anyNonZeroLegacy = true
      continue
    }

    hasObScopedAccount = true
    openingBalancesAccountIds.push(accountId)
    const sum = positions?.openingSums.get(accountId)
    // openingSums is directional (debit - credit); present it in the account's
    // normal-balance orientation for /balances.
    const directional = round2((sum?.debit ?? 0) - (sum?.credit ?? 0))
    openingByAccount.set(accountId, isDebitNormal(account.type) ? directional : round2(-directional))

    if (legacy !== 0) {
      warnings.push(
        `Account ${accountId} has both a legacy gl-accounts.openingBalance (${legacy}) and opening-balances rows for ${fyLabel}; the legacy value was ignored.`,
      )
    }
  }

  let openingSource: OpeningSource
  if (accounts.length === 0) {
    openingSource = 'none'
  } else if (!input.fiscalYearScoped) {
    openingSource = anyNonZeroLegacy ? 'legacy-field' : 'none'
    warnings.push(
      'No fiscalYear filter supplied — using the legacy per-account gl-accounts.openingBalance values (all-time view); fiscal-year-scoped opening-balances were not applied.',
    )
  } else if (hasObScopedAccount && legacyFallbackAccountIds.length > 0) {
    openingSource = 'mixed'
    warnings.push(
      `Some tenants have no opening-balances rows for ${fyLabel}; their accounts fell back to the legacy gl-accounts.openingBalance (mixed opening sources).`,
    )
  } else if (hasObScopedAccount) {
    openingSource = 'opening-balances'
  } else {
    openingSource = anyNonZeroLegacy ? 'legacy-field' : 'none'
    warnings.push(
      `No opening-balances rows found for ${fyLabel}; opening positions fell back to the legacy gl-accounts.openingBalance field.`,
    )
  }

  if (input.fiscalYearScoped && positions) {
    if (positions.unpostedAdded > 0) {
      warnings.push(
        `${positions.unpostedAdded} approved opening-balance row(s) are not yet posted and were included as opening positions.`,
      )
    }
    if (positions.draftIgnored > 0) {
      warnings.push(
        `${positions.draftIgnored} draft opening-balance row(s) were ignored and are not included in the opening position.`,
      )
    }
    if (positions.reversedIgnored > 0) {
      warnings.push(
        `${positions.reversedIgnored} reversed/rejected opening-balance row(s) were ignored and are not included in the opening position.`,
      )
    }
  }

  return {
    openingByAccount,
    openingSource,
    legacyFallbackAccountIds,
    openingBalancesAccountIds,
    warnings,
  }
}
