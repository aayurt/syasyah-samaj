/**
 * Opening / closing balances and year-to-year carry-forward.
 *
 * The app has two representations of opening positions:
 *  1. `opening-balances` rows (amount stored **debit-positive**: a positive
 *     amount is a debit, a negative amount a credit — confirmed live: cash
 *     +10 000, capital −10 000), linked to a posted opening journal entry when
 *     `postedJournalEntry` is set;
 *  2. posted journal lines flagged `isOpenBalanceEntry`.
 *
 * Effective opening treatment follows the app's GL-balances semantics: draft,
 * rejected and reversed rows are ignored; posted-linked rows are represented by
 * their journal entry; approved-but-unposted rows are added on top.
 *
 * Carry-forward is checked per balance-sheet account: prior fiscal year closing
 * (debit-positive, cumulative through the prior year end) must equal the chosen
 * year's effective opening for the same account.
 */

import type { AccountingDataset, OpeningClosingResult } from './contract.js'
import { classifyAccount } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { dateOnly, round2, TOLERANCE } from './util.js'

const IGNORED_OPENING_STATUSES = new Set(['draft', 'rejected', 'reversed'])

export function computeOpeningClosing(dataset: AccountingDataset, fiscalYearId?: string | number): OpeningClosingResult {
  const wantedId = fiscalYearId != null ? String(fiscalYearId) : null
  const fiscalYears = [...dataset.fiscalYears].sort((a, b) => a.startDate.localeCompare(b.startDate))
  const chosen =
    (wantedId ? fiscalYears.find((fy) => fy.id === wantedId) : undefined) ??
    [...fiscalYears].filter((fy) => fy.status === 'active').at(-1) ??
    fiscalYears.at(-1) ??
    null

  const accounts = new Map(dataset.accounts.map((account) => [account.id, account]))
  const isBalanceSheetAccount = (accountId: string): boolean => {
    const account = accounts.get(accountId)
    if (!account) return false
    const type = (account.type ?? '').toLowerCase()
    if (type === 'asset' || type === 'liability' || type === 'equity') return true
    return classifyAccount(account).statement === 'balance-sheet'
  }
  const accountLabel = (accountId: string): string => {
    const account = accounts.get(accountId)
    return account ? `${account.code || account.id} ${account.name}` : accountId
  }

  const allOpeningRows = chosen
    ? dataset.openingBalances.filter((row) => row.fiscalYearId === chosen.id)
    : dataset.openingBalances
  const effectiveRows = allOpeningRows.filter((row) => !IGNORED_OPENING_STATUSES.has(row.status))
  const ignoredDraft = allOpeningRows.filter((row) => row.status === 'draft').length
  const ignoredReversed = allOpeningRows.filter((row) => row.status === 'reversed').length
  const ignoredRejected = allOpeningRows.filter((row) => row.status === 'rejected').length

  const openingBalanceTotal = round2(effectiveRows.reduce((total, row) => total + row.amount, 0))
  const postedLinkedAccounts = new Map<string, number>()
  let unpostedOpening = 0
  for (const row of effectiveRows) {
    if (!row.accountId) continue
    if (row.postedJournalEntry) {
      postedLinkedAccounts.set(row.accountId, round2((postedLinkedAccounts.get(row.accountId) ?? 0) + row.amount))
    } else {
      unpostedOpening += row.amount
    }
  }

  // Posted opening journal lines (isOpenBalanceEntry) for the chosen year.
  const postedOpeningLines = dataset.lines.filter(
    (line) => line.entryStatus === 'posted' && line.isOpenBalanceEntry && (!chosen ? true : line.fiscalYearId === chosen.id),
  )
  const postedOpeningTotal = round2(postedOpeningLines.reduce((total, line) => total + line.debit - line.credit, 0))

  // Prior-year closing per balance-sheet account (debit-positive).
  const prior =
    chosen != null
      ? [...fiscalYears]
          .filter((fy) => fy.endDate.slice(0, 10) < chosen.startDate.slice(0, 10))
          .sort((a, b) => b.endDate.localeCompare(a.endDate))
          .at(0) ?? null
      : null
  const priorClosingByAccount = new Map<string, number>()
  let priorDataAvailable = false
  if (prior) {
    const throughDay = prior.endDate.slice(0, 10)
    const priorLines = dataset.lines.filter(
      (line) => line.entryStatus === 'posted' && line.date.slice(0, 10) <= throughDay && isBalanceSheetAccount(line.accountId),
    )
    priorDataAvailable = priorLines.length > 0 || dataset.entries.some((entry) => entry.status === 'posted' && dateOnly(entry.date) <= throughDay)
    for (const line of priorLines) {
      priorClosingByAccount.set(line.accountId, round2((priorClosingByAccount.get(line.accountId) ?? 0) + line.debit - line.credit))
    }
  }
  const priorYearClosing = priorDataAvailable ? round2([...priorClosingByAccount.values()].reduce((total, amount) => total + amount, 0)) : null

  // Current opening per account: posted opening JE + approved unposted rows.
  const currentOpeningByAccount = new Map<string, number>()
  for (const line of postedOpeningLines) {
    currentOpeningByAccount.set(line.accountId, round2((currentOpeningByAccount.get(line.accountId) ?? 0) + line.debit - line.credit))
  }
  for (const row of effectiveRows) {
    if (!row.accountId || row.postedJournalEntry) continue
    currentOpeningByAccount.set(row.accountId, round2((currentOpeningByAccount.get(row.accountId) ?? 0) + row.amount))
  }
  const currentYearOpening = chosen ? openingBalanceTotal : null

  // Per-account carry-forward comparison.
  const carryForwardFailures: string[] = []
  if (prior && priorDataAvailable) {
    const accountIds = new Set([...priorClosingByAccount.keys(), ...currentOpeningByAccount.keys()])
    for (const accountId of accountIds) {
      if (!isBalanceSheetAccount(accountId)) continue
      const priorClosing = priorClosingByAccount.get(accountId) ?? 0
      const opening = currentOpeningByAccount.get(accountId) ?? 0
      if (Math.abs(priorClosing - opening) > TOLERANCE) {
        carryForwardFailures.push(
          `${accountLabel(accountId)}: prior-year closing ${priorClosing} vs current opening ${opening} (Δ ${round2(opening - priorClosing)})`,
        )
      }
    }
  }

  const transitions = fiscalYears.map((fy) => {
    const rows = dataset.openingBalances.filter((row) => row.fiscalYearId === fy.id && !IGNORED_OPENING_STATUSES.has(row.status))
    const openingTotal = round2(rows.reduce((total, row) => total + row.amount, 0))
    const throughDay = fy.endDate.slice(0, 10)
    const closingLines = dataset.lines.filter(
      (line) => line.entryStatus === 'posted' && line.date.slice(0, 10) <= throughDay && isBalanceSheetAccount(line.accountId),
    )
    const closingTotal = round2(closingLines.reduce((total, line) => total + line.debit - line.credit, 0))
    const allLines = dataset.lines.filter((line) => line.entryStatus === 'posted' && line.date.slice(0, 10) <= throughDay)
    const allNet = round2(allLines.reduce((total, line) => total + line.debit - line.credit, 0))
    return {
      fiscalYearId: fy.id,
      label: fy.label,
      status: fy.status,
      startDate: fy.startDate.slice(0, 10),
      endDate: fy.endDate.slice(0, 10),
      openingBalanceRows: rows.length,
      openingBalanceTotal: openingTotal,
      postedOpeningTotal: round2(
        dataset.lines
          .filter((line) => line.entryStatus === 'posted' && line.isOpenBalanceEntry && line.fiscalYearId === fy.id)
          .reduce((total, line) => total + line.debit - line.credit, 0),
      ),
      balanceSheetClosingTotal: closingTotal,
      allAccountsNet: allNet,
    }
  })

  const cumulativeClosing = chosen
    ? round2(
        dataset.lines
          .filter((line) => line.entryStatus === 'posted' && line.date.slice(0, 10) <= chosen.endDate.slice(0, 10) && isBalanceSheetAccount(line.accountId))
          .reduce((total, line) => total + line.debit - line.credit, 0),
      )
    : null

  const nominalInOpening: string[] = []
  for (const row of effectiveRows) {
    if (row.accountId && !isBalanceSheetAccount(row.accountId)) {
      nominalInOpening.push(`${accountLabel(row.accountId)} amount ${row.amount}`)
    }
  }

  const checks = []
  checks.push(
    moneyCheck(
      'OC-OPENING-NETS-ZERO',
      0,
      openingBalanceTotal,
      TOLERANCE,
      'medium',
      'Effective opening balances (debit-positive signed) must net to zero across balance-sheet accounts; a non-zero total means the opening position is unbalanced.',
    ),
  )
  checks.push(
    moneyCheck(
      'OC-OPENING-VS-POSTED',
      round2([...postedLinkedAccounts.values()].reduce((total, amount) => total + amount, 0)),
      postedOpeningTotal,
      TOLERANCE,
      'low',
      'Opening-balance rows linked to a posted journal entry should equal the posted opening journal lines (isOpenBalanceEntry). A difference means a linked opening row is not represented by a posted entry, or extra opening entries were posted.',
    ),
  )
  checks.push(
    moneyCheck(
      'OC-OPENING-EFFECTIVE',
      round2(postedOpeningTotal + unpostedOpening),
      openingBalanceTotal,
      TOLERANCE,
      'low',
      'Effective opening = posted opening journal lines + approved-but-unposted opening rows. A difference means draft/rejected/reversed rows were included or a posted row lacks a journal entry.',
    ),
  )
  checks.push(
    aggregateCheck('OC-NOMINAL-OPENING', nominalInOpening, {
      severity: 'low',
      note: 'Opening balances are being carried for income-statement accounts. Year-to-year carry-forward normally covers balance-sheet accounts only; nominal balances should be closed to equity.',
      failMessage: 'Nominal accounts present in opening balances',
    }),
  )
  if (carryForwardFailures.length > 0) {
    checks.push(
      aggregateCheck('OC-CARRY-FORWARD', carryForwardFailures, {
        severity: 'high',
        note: 'Prior-year balance-sheet closing (cumulative debit-positive) vs current-year effective opening, per account.',
        failMessage: 'Accounts whose carry-forward does not match the prior year closing',
      }),
    )
  } else if (prior && priorDataAvailable) {
    checks.push(
      check('OC-CARRY-FORWARD', true, {
        severity: 'info',
        note: `Carry-forward agrees for every balance-sheet account: prior year "${prior.label}" closing matches "${chosen?.label ?? 'current year'}" opening.`,
      }),
    )
  } else {
    checks.push(
      check('OC-CARRY-FORWARD', true, {
        severity: 'low',
        note:
          prior == null
            ? 'No prior fiscal year is loaded, so carry-forward could not be compared.'
            : 'No posted prior-year lines were loaded for this tenant, so carry-forward could not be compared. Load the prior fiscal year to validate it.',
      }),
    )
  }
  checks.push(
    check('OC-OPENING-SOURCES', true, {
      severity: 'info',
      note: `Fiscal year ${chosen ? `${chosen.label} (${chosen.status})` : '(none)'}: ${effectiveRows.length} effective opening row(s), ${postedLinkedAccounts.size} posted-linked account(s), ${ignoredDraft} draft ignored, ${ignoredReversed} reversed ignored, ${ignoredRejected} rejected ignored.`,
      actual: { openingBalanceTotal, postedOpeningTotal, unpostedOpening: round2(unpostedOpening) },
    }),
  )
  checks.push(
    check('OC-TRANSITIONS', true, {
      severity: 'info',
      note: `${transitions.length} fiscal year(s) described; closing per year uses cumulative posted balance-sheet movements.`,
      actual: transitions,
    }),
  )
  if (!chosen) {
    checks.push(emptyDatasetCheck('OC', 'No fiscal years were loaded for this tenant; opening/closing cannot be scoped.'))
  }
  if (cumulativeClosing !== null) {
    checks.push(
      infoCheck(
        'OC-CUMULATIVE-CLOSING',
        `Cumulative balance-sheet closing through ${chosen ? chosen.endDate.slice(0, 10) : ''} is ${cumulativeClosing} (debit-positive; a healthy balance sheet nets to zero across A/L/E in this signed presentation).`,
        cumulativeClosing,
      ),
    )
  }

  return {
    openingBalanceTotal,
    postedOpeningTotal,
    priorYearClosing,
    currentYearOpening,
    checks,
    transitions,
  }
}
