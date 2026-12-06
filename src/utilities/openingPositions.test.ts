import {
  idOf,
  isDebitNormal,
  resolveOpeningAmounts,
  summarizeOpeningPositions,
} from './openingPositions'

describe('idOf', () => {
  it('resolves numbers, strings and { id } relationship objects', () => {
    expect(idOf(7)).toBe(7)
    expect(idOf('7')).toBe(7)
    expect(idOf({ id: 7 })).toBe(7)
    expect(idOf({ id: '7' })).toBe(7)
  })

  it('returns null for absent/invalid values', () => {
    expect(idOf(null)).toBeNull()
    expect(idOf(undefined)).toBeNull()
    expect(idOf('')).toBeNull()
    expect(idOf({ id: '' })).toBeNull()
    expect(idOf({})).toBeNull()
    expect(idOf('abc')).toBeNull()
  })
})

describe('isDebitNormal', () => {
  it('treats assets and expenses as debit-normal only', () => {
    expect(isDebitNormal('asset')).toBe(true)
    expect(isDebitNormal('expense')).toBe(true)
    expect(isDebitNormal('liability')).toBe(false)
    expect(isDebitNormal('equity')).toBe(false)
    expect(isDebitNormal('income')).toBe(false)
    expect(isDebitNormal(null)).toBe(false)
  })
})

describe('summarizeOpeningPositions — provenance rules', () => {
  it('skips opening rows represented by a posted linked journal entry (counted once)', () => {
    const summary = summarizeOpeningPositions(
      [
        {
          id: 1,
          account: 10,
          tenant: 1,
          amount: 500,
          status: 'posted',
          postedToJournal: true,
          postedJournalEntry: 100,
        },
      ],
      [{ id: 100, status: 'posted' }],
    )

    expect(summary.openingSums.size).toBe(0)
    expect(summary.postedLinked).toBe(1)
    expect(summary.unpostedAdded).toBe(0)
    expect(summary.draftIgnored).toBe(0)
    expect(summary.reversedIgnored).toBe(0)
  })

  it('adds approved-unposted rows with directional sign rules (debit-positive)', () => {
    const summary = summarizeOpeningPositions(
      [
        { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
        { id: 2, account: 20, tenant: 1, amount: -300, status: 'approved' },
      ],
      [],
    )

    // Positive amount → debit bucket; negative amount → credit bucket.
    expect(summary.openingSums.get(10)).toEqual({ debit: 500, credit: 0 })
    expect(summary.openingSums.get(20)).toEqual({ debit: 0, credit: 300 })
    expect(summary.unpostedAdded).toBe(2)
    expect(summary.postedLinked).toBe(0)
  })

  it('ignores draft rows and reports them', () => {
    const summary = summarizeOpeningPositions(
      [{ id: 3, account: 30, tenant: 1, amount: 750, status: 'draft' }],
      [],
    )

    expect(summary.openingSums.size).toBe(0)
    expect(summary.draftIgnored).toBe(1)
    expect(summary.warnings.some((w) => /draft/i.test(w))).toBe(true)
  })

  it('ignores reversed and rejected rows and counts them', () => {
    const summary = summarizeOpeningPositions(
      [
        { id: 4, account: 40, tenant: 1, amount: 100, status: 'reversed' },
        { id: 5, account: 50, tenant: 1, amount: 200, status: 'rejected' },
      ],
      [],
    )

    expect(summary.openingSums.size).toBe(0)
    expect(summary.reversedIgnored).toBe(2)
    expect(summary.draftIgnored).toBe(0)
    expect(summary.warnings).toHaveLength(2)
    expect(summary.warnings.some((w) => /reversed/.test(w))).toBe(true)
    expect(summary.warnings.some((w) => /rejected/.test(w))).toBe(true)
  })

  it('warns when a posted row references a journal entry that no longer exists', () => {
    const summary = summarizeOpeningPositions(
      [
        {
          id: 6,
          account: 60,
          tenant: 1,
          amount: 100,
          status: 'posted',
          postedToJournal: true,
          postedJournalEntry: 999,
        },
      ],
      [],
    )

    // Dangling provenance still contributes as an unposted opening position...
    expect(summary.unpostedAdded).toBe(1)
    expect(summary.openingSums.get(60)).toEqual({ debit: 100, credit: 0 })
    // ...and is disclosed.
    expect(summary.warnings.some((w) => /no longer exists/i.test(w))).toBe(true)
  })

  it('warns when a row is flagged postedToJournal without a linked journal entry', () => {
    const summary = summarizeOpeningPositions(
      [
        {
          id: 7,
          account: 70,
          tenant: 1,
          amount: -100,
          status: 'approved',
          postedToJournal: true,
        },
      ],
      [],
    )

    expect(summary.openingSums.get(70)).toEqual({ debit: 0, credit: 100 })
    expect(summary.warnings.some((w) => /flagged postedToJournal/i.test(w))).toBe(true)
  })

  it('skips zero-amount rows but still registers the tenant as having an opening position', () => {
    const summary = summarizeOpeningPositions(
      [{ id: 8, account: 80, tenant: 3, amount: 0, status: 'approved' }],
      [],
    )

    expect(summary.openingSums.size).toBe(0)
    expect(summary.unpostedAdded).toBe(0)
    expect(summary.tenantsWithPositions.has(3)).toBe(true)
  })

  it('aggregates multiple approved rows for the same account', () => {
    const summary = summarizeOpeningPositions(
      [
        { id: 9, account: 90, tenant: 1, amount: 100, status: 'approved' },
        { id: 10, account: 90, tenant: 1, amount: -40, status: 'approved' },
      ],
      [],
    )

    expect(summary.openingSums.get(90)).toEqual({ debit: 100, credit: 40 })
  })
})

describe('resolveOpeningAmounts — store precedence', () => {
  const positionsFor = (
    obDocs: Parameters<typeof summarizeOpeningPositions>[0],
    linkedJes: Parameters<typeof summarizeOpeningPositions>[1] = [],
  ) => summarizeOpeningPositions(obDocs, linkedJes)

  it('uses opening-balances for every account when every in-scope tenant has FY rows', () => {
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
      { id: 2, account: 20, tenant: 1, amount: -500, status: 'approved' },
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset', openingBalance: 0 },
        { id: 20, tenant: 1, type: 'liability', openingBalance: 0 },
      ],
      positions,
      fiscalYearScoped: true,
      fiscalYearLabel: '2082-83',
    })

    expect(resolution.openingSource).toBe('opening-balances')
    expect(resolution.openingByAccount.get(10)).toBe(500)
    // Credit-normal account: the OB credit bucket is presented credit-positive.
    expect(resolution.openingByAccount.get(20)).toBe(500)
    expect(resolution.legacyFallbackAccountIds).toHaveLength(0)
    expect(resolution.warnings.some((w) => /legacy/i.test(w))).toBe(false)
  })

  it('selects the legacy field per tenant and never mixes stores for one account', () => {
    // Tenant 1 has opening-balances rows this FY; tenant 2 has none.
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset', openingBalance: 999 },
        { id: 20, tenant: 2, type: 'asset', openingBalance: 250 },
      ],
      positions,
      fiscalYearScoped: true,
      fiscalYearLabel: '2082-83',
    })

    expect(resolution.openingSource).toBe('mixed')
    expect(resolution.openingByAccount.get(10)).toBe(500) // OB wins, legacy 999 ignored
    expect(resolution.openingByAccount.get(20)).toBe(250) // legacy fallback
    expect(resolution.openingBalancesAccountIds).toEqual([10])
    expect(resolution.legacyFallbackAccountIds).toEqual([20])
    expect(
      resolution.warnings.some(
        (w) => w.includes('Account 10') && /legacy value was ignored/i.test(w),
      ),
    ).toBe(true)
    expect(resolution.warnings.some((w) => /mixed opening sources/i.test(w))).toBe(true)
  })

  it('falls back to the legacy field for all accounts when no tenant has FY rows', () => {
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset', openingBalance: 100 },
        { id: 20, tenant: 2, type: 'liability', openingBalance: 100 },
      ],
      positions: positionsFor([]),
      fiscalYearScoped: true,
      fiscalYearLabel: '2082-83',
    })

    expect(resolution.openingSource).toBe('legacy-field')
    expect(resolution.openingByAccount.get(10)).toBe(100)
    expect(resolution.openingByAccount.get(20)).toBe(100)
    expect(resolution.legacyFallbackAccountIds).toEqual([10, 20])
    expect(resolution.warnings.some((w) => /fell back to the legacy/i.test(w))).toBe(true)
  })

  it('opens an account at zero from opening-balances when its tenant has FY rows (no legacy mixing)', () => {
    // Tenant 1 has a row for account 10 only; account 11 has a legacy value but
    // must not use it because the tenant owns the FY-scoped store.
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset', openingBalance: 0 },
        { id: 11, tenant: 1, type: 'asset', openingBalance: 777 },
      ],
      positions,
      fiscalYearScoped: true,
    })

    expect(resolution.openingSource).toBe('opening-balances')
    expect(resolution.openingByAccount.get(11)).toBe(0)
    expect(resolution.legacyFallbackAccountIds).toHaveLength(0)
    expect(resolution.warnings.some((w) => w.includes('Account 11'))).toBe(true)
  })

  it('preserves the all-time legacy view when no fiscal year is scoped', () => {
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset', openingBalance: 42 },
        { id: 20, tenant: 1, type: 'liability', openingBalance: 8 },
      ],
      // The endpoint does not even load the collection in this mode.
      positions,
      fiscalYearScoped: false,
    })

    expect(resolution.openingSource).toBe('legacy-field')
    expect(resolution.openingByAccount.get(10)).toBe(42)
    expect(resolution.openingByAccount.get(20)).toBe(8)
    expect(resolution.openingBalancesAccountIds).toHaveLength(0)
    expect(resolution.warnings.some((w) => /No fiscalYear filter supplied/i.test(w))).toBe(true)
  })

  it('reports "none" when there is no opening data at all', () => {
    const resolution = resolveOpeningAmounts({
      accounts: [{ id: 10, tenant: 1, type: 'asset', openingBalance: 0 }],
      positions: positionsFor([]),
      fiscalYearScoped: true,
    })

    expect(resolution.openingSource).toBe('none')
    expect(resolution.openingByAccount.get(10)).toBe(0)
  })

  it('surfaces provenance counts as aggregate warnings', () => {
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' },
      { id: 2, account: 11, tenant: 1, amount: 100, status: 'draft' },
      { id: 3, account: 12, tenant: 1, amount: 200, status: 'reversed' },
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset' },
        { id: 11, tenant: 1, type: 'asset' },
        { id: 12, tenant: 1, type: 'asset' },
      ],
      positions,
      fiscalYearScoped: true,
    })

    expect(positions?.unpostedAdded).toBe(1)
    expect(positions?.draftIgnored).toBe(1)
    expect(positions?.reversedIgnored).toBe(1)
    expect(
      resolution.warnings.some((w) => /approved opening-balance row\(s\).*included as opening/i.test(w)),
    ).toBe(true)
    expect(resolution.warnings.some((w) => /draft opening-balance row\(s\).*ignored/i.test(w))).toBe(
      true,
    )
    expect(
      resolution.warnings.some((w) => /reversed\/rejected opening-balance row\(s\).*ignored/i.test(w)),
    ).toBe(true)
  })

  it('presents debit-normal and credit-normal accounts in their own orientation', () => {
    const positions = positionsFor([
      { id: 1, account: 10, tenant: 1, amount: 500, status: 'approved' }, // debit 500
      { id: 2, account: 20, tenant: 1, amount: -500, status: 'approved' }, // credit 500
      { id: 3, account: 30, tenant: 1, amount: 250, status: 'approved' }, // debit 250 (income contra)
    ])
    const resolution = resolveOpeningAmounts({
      accounts: [
        { id: 10, tenant: 1, type: 'asset' },
        { id: 20, tenant: 1, type: 'liability' },
        { id: 30, tenant: 1, type: 'income' },
      ],
      positions,
      fiscalYearScoped: true,
    })

    expect(resolution.openingByAccount.get(10)).toBe(500) // asset debit-positive
    expect(resolution.openingByAccount.get(20)).toBe(500) // liability credit-positive
    expect(resolution.openingByAccount.get(30)).toBe(-250) // income debit → negative normal balance
  })
})
