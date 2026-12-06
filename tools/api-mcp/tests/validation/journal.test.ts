import { describe, expect, it } from 'vitest'
import type { AccountingDataset } from '../../src/validation/contract.js'
import { validateJournal } from '../../src/validation/journal.js'
import { checkPassed, findCheck, FY_2081_82, mainDataset, mkDataset } from './fixtures.js'

const VALID_ENTRY = {
  id: 'j-new',
  date: '2025-05-10',
  narration: 'Valid balanced journal',
  status: 'posted',
  tenant: '1',
  fiscalYear: 'fy1',
  isOpenBalanceEntry: false,
  lines: [
    { account: 'a1', debit: 500, credit: 0 },
    { account: 'a11', debit: 0, credit: 500 },
  ],
}

function withAccounts(dataset: AccountingDataset, overrides: Array<{ id: string; patch: Record<string, unknown> }>): AccountingDataset {
  dataset.accounts = dataset.accounts.map((account) => {
    const override = overrides.find((item) => item.id === account.id)
    return override ? { ...account, ...override.patch } : account
  })
  return dataset
}

describe('journal validation', () => {
  it('accepts a balanced posted entry', () => {
    const checks = validateJournal(VALID_ENTRY, mainDataset())
    for (const check of checks) expect(check.passed, `${check.name}: ${check.note ?? ''}`).toBe(true)
    expect(checkPassed(checks, 'JW-BALANCED')).toBe(true)
    expect(checkPassed(checks, 'JW-HAS-LINES')).toBe(true)
  })

  it('accepts a normalised JournalEntryRecord shaped payload', () => {
    const checks = validateJournal(
      {
        id: 'j-rec',
        date: '2025-05-10',
        status: 'posted',
        entryNumber: 'JV-1',
        tenantId: '1',
        fiscalYearId: 'fy1',
        isOpenBalanceEntry: false,
        narration: 'Contract record',
        sourceDocument: null,
        linesCount: 2,
        totalDebit: 300,
        totalCredit: 300,
      },
      mainDataset(),
    )
    expect(checkPassed(checks, 'JW-BALANCED')).toBe(true)
  })

  it('rejects an unbalanced entry as critical', () => {
    const entry = { ...VALID_ENTRY, lines: [{ account: 'a1', debit: 500, credit: 0 }, { account: 'a11', debit: 0, credit: 450 }] }
    const checks = validateJournal(entry, mainDataset())
    const balanced = findCheck(checks, 'JW-BALANCED')
    expect(balanced.passed).toBe(false)
    expect(balanced.severity).toBe('critical')
    expect(balanced.difference).toBe(-50)
  })

  it('rejects an entry without lines', () => {
    const checks = validateJournal({ ...VALID_ENTRY, lines: [] }, mainDataset())
    expect(findCheck(checks, 'JW-HAS-LINES').passed).toBe(false)
  })

  it('rejects double-sided, negative and zero lines', () => {
    const entry = {
      ...VALID_ENTRY,
      lines: [
        { account: 'a1', debit: 500, credit: 500 },
        { account: 'a11', debit: -50, credit: 0 },
        { account: 'a2', debit: 0, credit: 0 },
      ],
    }
    const checks = validateJournal(entry, mainDataset())
    expect(findCheck(checks, 'JW-LINE-SIDE').passed).toBe(false)
    expect(findCheck(checks, 'JW-LINE-AMOUNTS').passed).toBe(false)
    expect(findCheck(checks, 'JW-ZERO-LINES').passed).toBe(false)
  })

  it('rejects unknown, non-postable and inactive accounts', () => {
    const dataset = withAccounts(mainDataset(), [
      { id: 'a1', patch: { postingAllowed: false } },
      { id: 'a2', patch: { active: false } },
    ])
    const unknown = validateJournal(
      { ...VALID_ENTRY, lines: [{ account: 'nope', debit: 100, credit: 0 }, { account: 'a11', debit: 0, credit: 100 }] },
      dataset,
    )
    expect(findCheck(unknown, 'JW-ACCOUNT-EXISTS').passed).toBe(false)
    expect(findCheck(unknown, 'JW-ACCOUNT-EXISTS').severity).toBe('critical')

    const restricted = validateJournal(
      { ...VALID_ENTRY, lines: [{ account: 'a1', debit: 100, credit: 0 }, { account: 'a2', debit: 0, credit: 100 }] },
      dataset,
    )
    expect(findCheck(restricted, 'JW-ACCOUNT-POSTABLE').passed).toBe(false)
    expect(findCheck(restricted, 'JW-ACCOUNT-ACTIVE').passed).toBe(false)
  })

  it('rejects nominal accounts on an opening entry', () => {
    const entry = { ...VALID_ENTRY, isOpenBalanceEntry: true, lines: [{ account: 'a1', debit: 100, credit: 0 }, { account: 'a10', debit: 0, credit: 100 }] }
    const checks = validateJournal(entry, mainDataset())
    expect(findCheck(checks, 'JW-OPENING-ENTRY-NOMINALS').passed).toBe(false)
  })

  it('rejects a date outside the fiscal calendar', () => {
    const checks = validateJournal({ ...VALID_ENTRY, date: '2030-01-01' }, mainDataset())
    const fiscal = findCheck(checks, 'JW-FISCAL-YEAR')
    expect(fiscal.passed).toBe(false)
    expect(fiscal.severity).toBe('high')
  })

  it('rejects postings into a closed fiscal year but allows drafts', () => {
    const dataset = mkDataset({ fiscalYears: [FY_2081_82, mainDataset().fiscalYears[0]] })
    const closed = { ...VALID_ENTRY, date: '2024-05-10', fiscalYear: 'fy0' }
    expect(findCheck(validateJournal(closed, dataset), 'JW-CLOSED-YEAR').passed).toBe(false)
    expect(validateJournal({ ...closed, status: 'draft' }, dataset).some((check) => check.name === 'JW-CLOSED-YEAR')).toBe(false)
  })

  it('flags a fiscalYear relationship that disagrees with the date', () => {
    const dataset = mkDataset({
      fiscalYears: [{ ...mainDataset().fiscalYears[0], id: '7' }, { ...FY_2081_82, id: '6' }],
    })
    const checks = validateJournal({ ...VALID_ENTRY, fiscalYear: '6' }, dataset)
    expect(findCheck(checks, 'JW-FISCAL-YEAR-MATCH').passed).toBe(false)

    // When the relationship matches the date there is nothing to flag.
    const matched = validateJournal({ ...VALID_ENTRY, fiscalYear: '7' }, dataset)
    expect(matched.some((check) => check.name === 'JW-FISCAL-YEAR-MATCH')).toBe(false)
    expect(checkPassed(matched, 'JW-FISCAL-YEAR')).toBe(true)
  })

  it('rejects cross-tenant entries as critical and unknown status as low', () => {
    const foreign = validateJournal({ ...VALID_ENTRY, tenant: '2' }, mainDataset())
    const tenant = findCheck(foreign, 'JW-TENANT')
    expect(tenant.passed).toBe(false)
    expect(tenant.severity).toBe('critical')

    const badStatus = validateJournal({ ...VALID_ENTRY, status: 'approved' }, mainDataset())
    expect(findCheck(badStatus, 'JW-STATUS').passed).toBe(false)
  })

  it('detects a duplicate posting of the same source document', () => {
    // e2 in the fixture dataset was posted from INV-1.
    const checks = validateJournal({ ...VALID_ENTRY, sourceDocument: 'INV-1' }, mainDataset())
    const duplicate = findCheck(checks, 'JW-DUPLICATE-SOURCE')
    expect(duplicate.passed).toBe(false)
    expect(duplicate.severity).toBe('high')
    expect(JSON.stringify(duplicate.actual)).toContain('e2')
  })

  it('rejects an entry without a date', () => {
    const untyped = { ...VALID_ENTRY, date: 'not-a-date' }
    const checks = validateJournal(untyped, mainDataset())
    expect(findCheck(checks, 'JW-DATE').passed).toBe(false)
  })
})
