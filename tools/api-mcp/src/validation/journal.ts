/**
 * Journal entry validation — validates a single entry (as returned by the API or
 * already normalised into a `JournalEntryRecord`) against the chart of accounts,
 * the tenant's fiscal years, and the ledger already loaded in the dataset.
 *
 * Used by the write-path tool before an entry is posted, so it must not mutate
 * anything and must work with the raw depth-0 API payload too.
 */

import type { AccountingDataset, JournalEntryRecord } from './contract.js'
import type { CheckResult } from '../types.js'
import { classifyAccount } from './classify.js'
import { aggregateCheck, check, infoCheck, moneyCheck } from './checks.js'
import { refId, round2, toIsoDate, TOLERANCE } from './util.js'

interface NormalisedJournalLine {
  accountId: string
  debit: number
  credit: number
}

interface NormalisedJournalEntry {
  id: string | null
  date: string | null
  status: string
  tenantId: string | null
  fiscalYearId: string | null
  isOpenBalanceEntry: boolean
  sourceDocument: string | null
  narration: string | null
  lines: NormalisedJournalLine[]
}

function normalise(entry: JournalEntryRecord | Record<string, unknown>, dataset: AccountingDataset): NormalisedJournalEntry {
  const raw = entry as Record<string, unknown>
  const id = refId(raw.id)
  const rawLines: Array<Record<string, unknown>> = Array.isArray(raw.lines)
    ? (raw.lines as Array<Record<string, unknown>>)
    : id
      ? dataset.lines
          .filter((line) => line.entryId === id)
          .map((line) => ({ account: line.accountId, debit: line.debit, credit: line.credit }))
      : []
  const lines: NormalisedJournalLine[] = rawLines.map((line) => ({
    accountId: refId(line.account) ?? refId(line.accountId) ?? '',
    debit: Number.isFinite(Number(line.debit)) ? Number(line.debit) : 0,
    credit: Number.isFinite(Number(line.credit)) ? Number(line.credit) : 0,
  }))
  return {
    id,
    date: toIsoDate(raw.date),
    status: String(raw.status ?? '').toLowerCase(),
    tenantId: refId(raw.tenant) ?? refId(raw.tenantId),
    fiscalYearId: refId(raw.fiscalYear) ?? refId(raw.fiscalYearId),
    isOpenBalanceEntry: Boolean(raw.isOpenBalanceEntry),
    sourceDocument: refId(raw.referenceDoc) ?? refId(raw.sourceDocument),
    narration: raw.narration == null ? null : String(raw.narration),
    lines,
  }
}

export function validateJournal(
  entry: JournalEntryRecord | Record<string, unknown>,
  dataset: AccountingDataset,
): CheckResult[] {
  const normalised = normalise(entry, dataset)
  const accounts = new Map(dataset.accounts.map((account) => [account.id, account]))
  const checks: CheckResult[] = []

  const totalDebit = round2(normalised.lines.reduce((total, line) => total + line.debit, 0))
  const totalCredit = round2(normalised.lines.reduce((total, line) => total + line.credit, 0))
  const difference = round2(totalDebit - totalCredit)

  checks.push(
    moneyCheck(
      'JW-BALANCED',
      totalDebit,
      totalCredit,
      TOLERANCE,
      'critical',
      'The journal entry must have total debit = total credit before it can be posted.',
    ),
  )
  checks.push(
    check('JW-HAS-LINES', normalised.lines.length > 0, {
      expected: '≥ 2 lines',
      actual: normalised.lines.length,
      severity: 'high',
      note: 'A journal entry must have at least one debit and one credit line.',
    }),
  )

  const bothSides: string[] = []
  const negatives: string[] = []
  const zeroLines: string[] = []
  const missingAccounts: string[] = []
  const inactiveAccounts: string[] = []
  const unpostableAccounts: string[] = []
  const nominalInOpening: string[] = []
  normalised.lines.forEach((line, index) => {
    if (line.debit > 0 && line.credit > 0) bothSides.push(`line ${index}`)
    if (line.debit < 0 || line.credit < 0) negatives.push(`line ${index}`)
    if (Math.abs(line.debit) <= 1e-9 && Math.abs(line.credit) <= 1e-9) zeroLines.push(`line ${index}`)
    if (!line.accountId) {
      missingAccounts.push(`line ${index} has no account`)
      return
    }
    const account = accounts.get(line.accountId)
    if (!account) {
      missingAccounts.push(`line ${index} → account ${line.accountId} not in chart`)
      return
    }
    if (!account.postingAllowed) unpostableAccounts.push(`${account.code || account.id} ${account.name}`)
    if (!account.active) inactiveAccounts.push(`${account.code || account.id} ${account.name}`)
    if (normalised.isOpenBalanceEntry && classifyAccount(account).statement === 'income-statement') {
      nominalInOpening.push(`${account.code || account.id} ${account.name}`)
    }
  })

  checks.push(aggregateCheck('JW-LINE-SIDE', bothSides, { severity: 'high', note: 'Each line carries debit or credit, never both.', failMessage: 'Lines carrying both sides' }))
  checks.push(aggregateCheck('JW-LINE-AMOUNTS', negatives, { severity: 'high', note: 'Debit/credit amounts must be non-negative.', failMessage: 'Negative line amounts' }))
  checks.push(aggregateCheck('JW-ZERO-LINES', zeroLines, { severity: 'low', note: 'Zero-amount lines add no information.', failMessage: 'Zero-amount lines' }))
  checks.push(
    aggregateCheck('JW-ACCOUNT-EXISTS', missingAccounts, {
      severity: dataset.accounts.length === 0 ? 'info' : 'critical',
      note:
        dataset.accounts.length === 0
          ? 'No chart of accounts was supplied; account existence cannot be verified.'
          : 'Every line must reference an account from the tenant chart of accounts.',
      failMessage: 'Missing or unknown accounts',
    }),
  )
  checks.push(aggregateCheck('JW-ACCOUNT-POSTABLE', unpostableAccounts, { severity: 'high', note: 'postingAllowed=false accounts are summary/control accounts and must not receive manual postings.', failMessage: 'Non-postable accounts used' }))
  checks.push(aggregateCheck('JW-ACCOUNT-ACTIVE', inactiveAccounts, { severity: 'medium', note: 'Inactive accounts must not receive new postings.', failMessage: 'Inactive accounts used' }))
  checks.push(aggregateCheck('JW-OPENING-ENTRY-NOMINALS', nominalInOpening, { severity: 'low', note: 'Opening entries should only carry balance-sheet accounts.', failMessage: 'Nominal accounts in an opening entry' }))

  // Fiscal year / tenant / status context.
  if (normalised.date) {
    const date = normalised.date.slice(0, 10)
    const containing = dataset.fiscalYears.find(
      (fy) => fy.startDate.slice(0, 10) <= date && date <= fy.endDate.slice(0, 10),
    )
    if (dataset.fiscalYears.length === 0) {
      checks.push(
        check('JW-FISCAL-YEAR', true, {
          severity: 'info',
          note: 'No fiscal years were loaded, so the entry date cannot be checked against a fiscal calendar.',
        }),
      )
    } else {
      checks.push(
        check('JW-FISCAL-YEAR', Boolean(containing), {
          expected: 'date inside one of the loaded fiscal years',
          actual: containing ? `${containing.label} (${containing.status})` : date,
          severity: 'high',
          note: containing ? `Entry falls in fiscal year "${containing.label}".` : 'Entry date is outside every fiscal year of this tenant.',
        }),
      )
      if (normalised.fiscalYearId && containing && containing.id !== normalised.fiscalYearId) {
        checks.push(
          moneyCheck('JW-FISCAL-YEAR-MATCH', Number(containing.id), Number(normalised.fiscalYearId), 0.5, 'high', 'The entry’s fiscalYear relationship must be the fiscal year containing its date.'),
        )
      }
      if (containing && containing.status === 'closed' && normalised.status !== 'draft') {
        checks.push(
          check('JW-CLOSED-YEAR', false, {
            expected: 'no postings into a closed fiscal year',
            actual: `${containing.label} is closed`,
            severity: 'high',
            note: 'Posting a non-draft entry into a closed fiscal year must be refused or explicitly reopened.',
          }),
        )
      }
    }
  } else {
    checks.push(check('JW-DATE', false, { expected: 'a valid ISO date', actual: String((entry as Record<string, unknown>).date ?? ''), severity: 'high' }))
  }

  if (normalised.tenantId) {
    checks.push(
      check('JW-TENANT', normalised.tenantId === dataset.tenantId, {
        expected: dataset.tenantId,
        actual: normalised.tenantId,
        severity: 'critical',
        note: 'The entry must belong to the tenant being validated (cross-tenant writes are a data-integrity failure).',
      }),
    )
  } else {
    checks.push(check('JW-TENANT', true, { severity: 'info', note: 'Entry payload carries no tenant relationship; tenant scope is implied by the authenticated session.' }))
  }

  if (normalised.status) {
    checks.push(
      check('JW-STATUS', ['draft', 'posted', 'void'].includes(normalised.status), {
        expected: 'draft | posted | void',
        actual: normalised.status,
        severity: 'low',
      }),
    )
  }

  // Duplicate source document within the already-loaded ledger.
  if (normalised.sourceDocument && normalised.status === 'posted') {
    const duplicates = dataset.entries.filter(
      (existing) =>
        existing.status === 'posted' &&
        existing.sourceDocument === normalised.sourceDocument &&
        existing.id !== normalised.id,
    )
    checks.push(
      aggregateCheck(
        'JW-DUPLICATE-SOURCE',
        duplicates.map((existing) => `${existing.id}${existing.entryNumber ? ` #${existing.entryNumber}` : ''} already posted from ${normalised.sourceDocument}`),
        {
          severity: 'high',
          note: 'The same source document must not be posted twice.',
          failMessage: 'Duplicate posting of the same source document',
        },
      ),
    )
  }

  checks.push(
    infoCheck(
      'JW-SCOPE',
      `Validated entry ${normalised.id ?? '(new)'}${normalised.narration ? ` "${normalised.narration}"` : ''} with ${normalised.lines.length} line(s); debit ${totalDebit}, credit ${totalCredit}.`,
      { difference, status: normalised.status },
    ),
  )

  return checks
}
