/**
 * Double-entry integrity checks.
 *
 * These checks reason about journal evidence only: every posted journal entry
 * must balance, each line must hit exactly one side with a positive amount,
 * draft/void evidence must never reach reported balances (structurally enforced
 * by every statement computer filtering on `entryStatus === 'posted'`), voided
 * entries must be accompanied by a posted reversal, and the same source document
 * must not be posted twice.
 */

import type { AccountingDataset, JournalEntryRecord, LedgerLine } from './contract.js'
import type { CheckResult } from '../types.js'
import { classifyAccount } from './classify.js'
import { aggregateCheck, infoCheck } from './checks.js'
import { round2, TOLERANCE } from './util.js'

interface EntryEvidence {
  entry: JournalEntryRecord
  lines: LedgerLine[]
}

export function validateDoubleEntry(dataset: AccountingDataset): CheckResult[] {
  const accounts = new Map(dataset.accounts.map((account) => [account.id, account]))
  const evidence = new Map<string, EntryEvidence>()
  for (const entry of dataset.entries) evidence.set(entry.id, { entry, lines: [] })
  for (const line of dataset.lines) {
    const bucket = evidence.get(line.entryId)
    if (bucket) bucket.lines.push(line)
  }

  const unbalanced: string[] = []
  const bothSides: string[] = []
  const negatives: string[] = []
  const zeroLines: string[] = []
  const noLines: string[] = []
  const unknownAccounts = new Set<string>()
  const invalidStatuses: string[] = []
  const nominalInOpening: string[] = []

  for (const { entry, lines } of evidence.values()) {
    if (!['draft', 'posted', 'void'].includes(entry.status)) invalidStatuses.push(`${entry.id} status "${entry.status}"`)
    if (lines.length === 0) {
      noLines.push(`${entry.id} (${entry.status})`)
      continue
    }
    let debit = 0
    let credit = 0
    for (const line of lines) {
      debit += line.debit
      credit += line.credit
      if (line.debit > 0 && line.credit > 0) bothSides.push(`${entry.id} line ${line.lineIndex}`)
      if (line.debit < 0 || line.credit < 0) negatives.push(`${entry.id} line ${line.lineIndex} (debit ${line.debit}, credit ${line.credit})`)
      if (Math.abs(line.debit) <= 1e-9 && Math.abs(line.credit) <= 1e-9) zeroLines.push(`${entry.id} line ${line.lineIndex}`)
      if (line.accountId && !accounts.has(line.accountId)) unknownAccounts.add(line.accountId)
      if (entry.isOpenBalanceEntry && line.accountId && accounts.has(line.accountId)) {
        const account = accounts.get(line.accountId)!
        if (classifyAccount(account).statement === 'income-statement') {
          nominalInOpening.push(`${entry.id} → ${account.code || account.id} ${account.name}`)
        }
      }
    }
    const difference = round2(debit - credit)
    if (Math.abs(difference) > TOLERANCE) {
      unbalanced.push(`${entry.id}: debit ${round2(debit)} vs credit ${round2(credit)} (Δ ${difference})`)
    }
  }

  // Void evidence must be paired with a posted reversal of the exact opposite lines.
  const signature = (lines: LedgerLine[], flip: boolean): string => {
    const perAccount = new Map<string, number>()
    for (const line of lines) {
      perAccount.set(line.accountId, round2((perAccount.get(line.accountId) ?? 0) + line.debit - line.credit))
    }
    return [...perAccount.entries()]
      .filter(([, amount]) => Math.abs(amount) > TOLERANCE)
      .map(([accountId, amount]) => `${accountId}:${round2(flip ? -amount : amount)}`)
      .sort()
      .join('|')
  }
  const postedSignatures = new Set<string>()
  for (const { entry, lines } of evidence.values()) {
    if (entry.status === 'posted') postedSignatures.add(signature(lines, false))
  }
  const unmatchedVoids: string[] = []
  let matchedVoids = 0
  for (const { entry, lines } of evidence.values()) {
    if (entry.status !== 'void') continue
    const net = signature(lines, false)
    if (net === '') continue
    if (postedSignatures.has(signature(lines, true))) matchedVoids += 1
    else unmatchedVoids.push(`${entry.id}: no posted reversal matching lines exists`)
  }

  // Duplicate posting: one source document posted more than once.
  const bySource = new Map<string, string[]>()
  for (const { entry } of evidence.values()) {
    if (entry.status !== 'posted' || !entry.sourceDocument) continue
    const ids = bySource.get(entry.sourceDocument) ?? []
    ids.push(entry.id)
    bySource.set(entry.sourceDocument, ids)
  }
  const duplicatePostings = [...bySource.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([source, ids]) => `${source} posted ${ids.length}× (entries ${ids.join(', ')})`)

  const checks: CheckResult[] = []
  checks.push(
    aggregateCheck('DE-ENTRIES-BALANCED', unbalanced, {
      severity: 'critical',
      note: 'Every journal entry, whatever its status, must have total debit = total credit.',
      failMessage: 'Unbalanced journal entries',
      total: dataset.entries.length,
    }),
  )
  checks.push(
    aggregateCheck('DE-ONE-SIDE-PER-LINE', bothSides, {
      severity: 'high',
      note: 'A journal line must carry a debit or a credit, never both.',
      failMessage: 'Lines carrying both debit and credit',
    }),
  )
  checks.push(
    aggregateCheck('DE-POSITIVE-LINE-AMOUNTS', negatives, {
      severity: 'high',
      note: 'Debits and credits must be non-negative; negatives hide reversals inside a line.',
      failMessage: 'Lines with negative debit/credit',
    }),
  )
  checks.push(
    aggregateCheck('DE-ZERO-LINE-AMOUNTS', zeroLines, {
      severity: 'low',
      note: 'Lines with zero on both sides are noise and should be removed.',
      failMessage: 'Zero-amount lines',
    }),
  )
  checks.push(
    aggregateCheck('DE-ENTRIES-WITHOUT-LINES', noLines, {
      severity: 'medium',
      note: 'Journal entries with no lines carry no accounting meaning.',
      failMessage: 'Entries without lines',
    }),
  )
  checks.push(
    aggregateCheck('DE-VOID-REVERSALS', unmatchedVoids, {
      severity: 'high',
      note: 'The app voids an entry by posting a reversal (narration prefixed "VOID …") and marking the original void. A void entry with a net effect and no exact opposite posted entry leaves the ledger unbalanced.',
      failMessage: 'Voided entries without a posted reversal',
      total: matchedVoids,
    }),
  )
  checks.push(
    aggregateCheck('DE-DUPLICATE-POSTINGS', duplicatePostings, {
      severity: 'high',
      note: 'The same source document (referenceDoc) must not produce more than one posted journal entry.',
      failMessage: 'Source documents posted more than once',
    }),
  )
  checks.push(
    aggregateCheck('DE-UNKNOWN-ACCOUNTS', [...unknownAccounts].map((id) => `account ${id}`), {
      severity: dataset.accounts.length === 0 ? 'info' : 'high',
      note:
        dataset.accounts.length === 0
          ? 'No chart of accounts was loaded, so account existence cannot be verified.'
          : 'Journal lines reference accounts that are not present in the loaded chart of accounts (truncated load or deleted account).',
      failMessage: 'Journal lines pointing at unknown accounts',
    }),
  )
  checks.push(
    aggregateCheck('DE-INVALID-STATUS', invalidStatuses, {
      severity: 'low',
      note: 'Entry status must be one of draft / posted / void.',
      failMessage: 'Entries with invalid status',
    }),
  )
  checks.push(
    aggregateCheck('DE-OPENING-ENTRY-NOMINALS', nominalInOpening, {
      severity: 'low',
      note: 'Opening-balance entries should carry forward balance-sheet accounts only; nominal accounts are closed to equity, never brought forward.',
      failMessage: 'Opening entries touching nominal accounts',
    }),
  )

  const postedLines = dataset.lines.filter((line) => line.entryStatus === 'posted')
  const nonPostedLines = dataset.lines.filter((line) => line.entryStatus !== 'posted')
  checks.push(
    infoCheck(
      'DE-STATUS-ISOLATION',
      'Balance computations only use lines whose entry status is "posted"; draft and void lines are excluded by construction. Counts are reported here as evidence.',
      {
        entries: dataset.entries.length,
        postedEntryLines: postedLines.length,
        nonPostedEntryLines: nonPostedLines.length,
        draftEntries: dataset.entries.filter((entry) => entry.status === 'draft').length,
        voidEntries: dataset.entries.filter((entry) => entry.status === 'void').length,
        matchedVoidReversals: matchedVoids,
      },
    ),
  )
  checks.push(
    infoCheck(
      'DE-SCOPE',
      `${dataset.entries.length} journal entr(ies) and ${dataset.lines.length} line(s) validated${dataset.accounts.length > 0 ? ` against ${dataset.accounts.length} chart account(s)` : ''}.`,
    ),
  )

  return checks
}
