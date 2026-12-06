import { validateAccountData, validateOpeningBatch } from './accountingValidation'

const postableAccount = { accountId: 101, isPosting: true, isActive: true, amount: 1000 }
const creditAccount = { accountId: 102, isPosting: true, isActive: true, amount: -1000 }

describe('Opening Balance Workflow — validateOpeningBatch', () => {
  it('accepts a balanced batch', () => {
    const result = validateOpeningBatch({
      lines: [postableAccount, creditAccount],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.valid).toBe(true)
    expect(result.issues).toHaveLength(0)
  })

  it('rejects an unbalanced batch (debits ≠ credits)', () => {
    const result = validateOpeningBatch({
      lines: [
        { accountId: 101, amount: 1000 },
        { accountId: 102, amount: -500 },
      ],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-010')).toBe(true)
  })

  it('rejects a closed fiscal year (OPEN-001)', () => {
    const result = validateOpeningBatch({
      lines: [postableAccount, creditAccount],
      fiscalYearStatus: 'closed',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-001')).toBe(true)
  })

  it('rejects when a batch already exists for the FY (OPEN-002)', () => {
    const result = validateOpeningBatch({
      lines: [postableAccount, creditAccount],
      existingBatch: true,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-002')).toBe(true)
  })

  it('rejects a line with no account (OPEN-003)', () => {
    const result = validateOpeningBatch({
      lines: [{ amount: 1000 }, { accountId: 102, amount: -1000 }],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-003')).toBe(true)
  })

  it('rejects a non-posting account (OPEN-004)', () => {
    const result = validateOpeningBatch({
      lines: [{ accountId: 101, isPosting: false, amount: 1000 }, creditAccount],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-004')).toBe(true)
  })

  it('rejects an inactive account (OPEN-005)', () => {
    const result = validateOpeningBatch({
      lines: [{ accountId: 101, isActive: false, amount: 1000 }, creditAccount],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-005')).toBe(true)
  })

  it('rejects a zero amount (OPEN-008)', () => {
    const result = validateOpeningBatch({
      lines: [
        { accountId: 101, amount: 0 },
        { accountId: 102, amount: 0 },
      ],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-008')).toBe(true)
  })

  it('rejects a duplicate account in the batch (OPEN-009)', () => {
    const result = validateOpeningBatch({
      lines: [
        { accountId: 101, amount: 500 },
        { accountId: 101, amount: 500 },
        { accountId: 102, amount: -1000 },
      ],
      fiscalYearStatus: 'open',
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-009')).toBe(true)
  })

  it('rejects posting when not authorized (OPEN-011)', () => {
    const result = validateOpeningBatch({
      lines: [postableAccount, creditAccount],
      postingAllowed: false,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'OPEN-011')).toBe(true)
  })
})

// ponytail: OPEN-006 (negative amount) and OPEN-007 (debit & credit both positive) are unreachable
// with signed amounts — amount is always non-negative after sign split into debit/credit.
// Add these tests back if validateOpeningBatch ever switches to explicit debit/credit fields.

describe('COA Master Validation — validateAccountData', () => {
  const base = {
    data: { name: 'Cash', code: '1110', type: 'asset', normalBalance: 'debit' },
    existingCodes: ['1110'],
    tenant: 1,
  }

  it('rejects duplicate code per tenant (ACCT-003)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Bank', code: '1110', type: 'asset' },
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-003')).toBe(true)
  })

  it('rejects invalid account type (ACCT-005)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Cash', code: '1111', type: 'crypto' },
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-005')).toBe(true)
  })

  it('rejects blank name (ACCT-001)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: '', code: '1111', type: 'asset' },
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-001')).toBe(true)
  })

  it('rejects parent from another company (ACCT-009)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Branch Cash', code: '1112', type: 'asset' },
      parentId: 5,
      parentTenant: 2,
      tenant: 1,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-009')).toBe(true)
  })

  it('accepts a same-company parent when the tenant is a numeric string (ACCT-009 regression)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Branch Cash', code: '1113', type: 'asset' },
      parentId: 5,
      parentType: 'asset',
      parentTenant: 3,
      tenant: '3' as unknown as number,
    })
    expect(result.issues.some((i) => i.code === 'ACCT-009')).toBe(false)
    expect(result.valid).toBe(true)
  })

  it('accepts a same-company parent when the parent tenant is a string', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Branch Cash', code: '1114', type: 'asset' },
      parentId: 5,
      parentType: 'asset',
      parentTenant: '3' as unknown as number,
      tenant: 3,
    })
    expect(result.issues.some((i) => i.code === 'ACCT-009')).toBe(false)
  })

  it('rejects deleting an account with children (ACCT-010)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Cash', code: '1110', type: 'asset' },
      hasChildren: true,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-010')).toBe(true)
  })

  it('rejects deleting an account with activity (ACCT-011)', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Cash', code: '1110', type: 'asset' },
      hasActivity: true,
    })
    expect(result.valid).toBe(false)
    expect(result.issues.some((i) => i.code === 'ACCT-011')).toBe(true)
  })

  it('accepts a valid new account', () => {
    const result = validateAccountData({
      ...base,
      data: { name: 'Bank', code: '1112', type: 'asset' },
    })
    expect(result.valid).toBe(true)
  })
})

describe('Opening Balance Workflow — balance tolerance and accumulation', () => {
  const line = (over: Record<string, unknown> = {}) => ({
    accountId: 101,
    accountCode: '1010',
    accountName: 'Cash',
    amount: 100,
    isPosting: true,
    isActive: true,
    ...over,
  })

  it('accepts a balanced multi-line batch', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: 125000.5 }),
        line({ accountId: 201, accountCode: '2010', amount: -80000 }),
        line({ accountId: 301, accountCode: '3010', amount: -45000.5 }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.valid).toBe(true)
  })

  it('accepts a float difference of exactly 0.01 (round2 boundary)', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: 100.01 }),
        line({ accountId: 102, accountCode: '2010', amount: -100 }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.issues.some((i) => i.code === 'OPEN-010')).toBe(false)
  })

  it('rejects a difference of 0.02 (just over tolerance)', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: 100.02 }),
        line({ accountId: 102, accountCode: '2010', amount: -100 }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.issues.some((i) => i.code === 'OPEN-010')).toBe(true)
  })

  it('reports OPEN-010 once for the whole batch, not per line', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: 10 }),
        line({ accountId: 102, accountCode: '1020', amount: -5 }),
        line({ accountId: 201, accountCode: '2010', amount: -1 }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.issues.filter((i) => i.code === 'OPEN-010')).toHaveLength(1)
  })

  it('parses numeric strings before checking the balance', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: '1000.25' }),
        line({ accountId: 102, accountCode: '2010', amount: '-1000.25' }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.valid).toBe(true)
  })

  it('detects duplicate account ids when no account code is supplied', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 42, accountCode: '', amount: 10 }),
        line({ accountId: 42, accountCode: '', amount: -10 }),
      ],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.issues.some((i) => i.code === 'OPEN-009')).toBe(true)
  })

  it('accumulates independent violations instead of stopping at the first', () => {
    const result = validateOpeningBatch({
      lines: [
        line({ accountId: 101, accountCode: '1010', amount: 10, isPosting: false }),
        line({ accountId: 102, accountCode: '2010', amount: -10, isActive: false }),
      ],
      fiscalYearStatus: 'closed',
      existingBatch: true,
      postingAllowed: false,
    })
    expect(result.valid).toBe(false)
    expect(new Set(result.issues.map((i) => i.code))).toEqual(
      new Set(['OPEN-001', 'OPEN-002', 'OPEN-004', 'OPEN-005', 'OPEN-011']),
    )
  })

  it('keeps every issue actionable (code, field, message, suggestion)', () => {
    const result = validateOpeningBatch({
      lines: [line({ accountId: 101, accountCode: '1010', amount: 5 })],
      fiscalYearStatus: 'open',
      postingAllowed: true,
    })
    expect(result.issues.length).toBeGreaterThan(0)
    for (const issue of result.issues) {
      expect(issue.code).toMatch(/^OPEN-/)
      expect(issue.field.length).toBeGreaterThan(0)
      expect(issue.message.length).toBeGreaterThan(0)
      expect(issue.suggestion).toBeTruthy()
    }
  })
})
