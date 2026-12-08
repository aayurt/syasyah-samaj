/**
 * Unit tests for scripts/renumber-documents.ts.
 *
 * The planner is pure, so every case below runs against plain objects: no
 * database, no `pg` driver, no filesystem writes.
 *
 * Run: pnpm exec jest scripts/__tests__/renumber-documents.test.ts
 */
import {
  buildReversalCsv,
  composeDocumentNumber,
  isCliEntrypoint,
  parseArgs,
  pickGoverningSeries,
  planRenumber,
  type DocumentRow,
  type FiscalYearRow,
  type SeriesRow,
} from '../renumber-documents'

const FISCAL_YEARS: FiscalYearRow[] = [
  { id: 10, label: '2081-82' },
  { id: 11, label: '2082-83' },
]

function doc(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: 1,
    number: null,
    docType: 'journal-voucher',
    date: '2081-04-01T00:00:00.000Z',
    fiscalYearId: 10,
    tenantId: 1,
    status: 'posted',
    ...overrides,
  }
}

function series(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 100,
    key: 'journal-voucher:10:1',
    docType: 'journal-voucher',
    prefix: 'JV',
    startNumber: 1,
    incremental: true,
    status: 'enabled',
    lastNumber: 0,
    fiscalYearId: 10,
    tenantId: 1,
    ...overrides,
  }
}

describe('composeDocumentNumber', () => {
  it('renders PREFIX-FY-SERIAL with four-digit zero padding', () => {
    expect(composeDocumentNumber('JV', '2081-82', 7)).toBe('JV-2081-82-0007')
  })

  it('normalizes the prefix through the transaction catalog rules', () => {
    expect(composeDocumentNumber(' si- ', '2081-82', 1)).toBe('SI-2081-82-0001')
  })

  it('does not truncate serials wider than the pad width', () => {
    expect(composeDocumentNumber('JV', '2081-82', 12345)).toBe('JV-2081-82-12345')
    expect(composeDocumentNumber('JV', '2081-82', 7, 6)).toBe('JV-2081-82-000007')
  })
})

describe('pickGoverningSeries', () => {
  it('prefers a tenant/branch row over a company-wide row', () => {
    const global = series({ id: 1, tenantId: null, startNumber: 10 })
    const branch = series({ id: 2, tenantId: 1, startNumber: 20 })
    expect(pickGoverningSeries([global, branch], 'journal-voucher', 1, 10)?.id).toBe(2)
  })

  it('prefers a fiscal-year row over a fiscal-year-less row', () => {
    const legacy = series({ id: 1, fiscalYearId: null, startNumber: 10 })
    const forYear = series({ id: 2, fiscalYearId: 10, startNumber: 20 })
    expect(pickGoverningSeries([legacy, forYear], 'journal-voucher', 1, 10)?.id).toBe(2)
  })

  it('returns null when no series matches the doc type', () => {
    expect(pickGoverningSeries([series()], 'contra', 1, 10)).toBeNull()
  })
})

describe('planRenumber — ordering', () => {
  it('assigns serials by date ASC then id ASC, not by id order', () => {
    const plan = planRenumber(
      [
        doc({ id: 3, date: '2081-05-01T00:00:00.000Z' }), // later
        doc({ id: 1, date: '2081-04-01T00:00:00.000Z' }), // earlier
        doc({ id: 2, date: '2081-04-01T00:00:00.000Z' }), // same day, lower id
      ],
      [series({ fiscalYearId: null })],
      FISCAL_YEARS,
    )

    expect(plan.errors).toEqual([])
    expect(plan.updates.map((update) => update.id)).toEqual([1, 2, 3])
    expect(plan.updates.map((update) => update.newNumber)).toEqual([
      'JV-2081-82-0001',
      'JV-2081-82-0002',
      'JV-2081-82-0003',
    ])
    expect(plan.updates.map((update) => update.serial)).toEqual([1, 2, 3])
    expect(plan.stats.plannedUpdates).toBe(3)
  })

  it('keeps separate sequences per tenant and per fiscal year', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, tenantId: 1 }),
        doc({ id: 2, tenantId: 1, fiscalYearId: 11, date: '2082-04-01T00:00:00.000Z' }),
        doc({ id: 3, tenantId: 2 }),
      ],
      [series({ fiscalYearId: null, tenantId: null })],
      FISCAL_YEARS,
    )

    expect(plan.errors).toEqual([])
    expect(plan.stats.groups).toBe(3)
    expect(plan.updates.map((update) => update.newNumber).sort()).toEqual(
      ['JV-2081-82-0001', 'JV-2081-82-0001', 'JV-2082-83-0001'].sort(),
    )
  })
})

describe('planRenumber — serials from start_number', () => {
  it('starts at start_number and raises last_number to the last serial issued', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, date: '2081-04-01T00:00:00.000Z' }),
        doc({ id: 2, date: '2081-04-02T00:00:00.000Z' }),
      ],
      [series({ startNumber: 501, lastNumber: 400 })],
      FISCAL_YEARS,
    )

    expect(plan.updates.map((update) => update.newNumber)).toEqual([
      'JV-2081-82-0501',
      'JV-2081-82-0502',
    ])
    expect(plan.seriesUpdates).toEqual([
      {
        id: 100,
        key: 'journal-voucher:10:1',
        docType: 'journal-voucher',
        tenantId: 1,
        fiscalYearId: 10,
        oldLastNumber: 400,
        newLastNumber: 502,
      },
    ])
  })

  it('never lowers doc_sequences.last_number', () => {
    const plan = planRenumber(
      [doc({ id: 1, number: 'JV-2081-82-0001' })],
      [series({ lastNumber: 500 })],
      FISCAL_YEARS,
    )
    expect(plan.seriesUpdates).toEqual([])
    expect(plan.updates).toEqual([])
  })
})

describe('planRenumber — manual and disabled series are preserved', () => {
  it('skips manual (incremental=false) series', () => {
    const manual = series({ id: 100, incremental: false })
    const plan = planRenumber(
      [doc({ id: 1, number: 'TYPED-1', docType: 'journal-voucher' })],
      [manual],
      FISCAL_YEARS,
    )

    expect(plan.updates).toEqual([])
    expect(plan.skippedGroups).toEqual([
      {
        tenantId: 1,
        docType: 'journal-voucher',
        fiscalYearId: 10,
        seriesId: 100,
        reason: 'series-manual',
        documentCount: 1,
      },
    ])
    expect(plan.stats.skippedDocuments).toBe(1)
  })

  it('skips disabled series even when incremental', () => {
    const disabled = series({ id: 100, status: 'disabled', incremental: true })
    const plan = planRenumber([doc({ id: 1, number: 'KEEP-ME' })], [disabled], FISCAL_YEARS)

    expect(plan.updates).toEqual([])
    expect(plan.skippedGroups[0]?.reason).toBe('series-disabled')
  })

  it('still renumbers other groups when one group is manual', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: 'TYPED-1', docType: 'journal-voucher' }),
        doc({ id: 2, number: null, docType: 'contra', tenantId: 1 }),
      ],
      [series({ id: 100, docType: 'journal-voucher', incremental: false })],
      FISCAL_YEARS,
    )

    // No series row for contra: the catalog prefix CV is used.
    expect(plan.updates).toEqual([
      expect.objectContaining({ id: 2, newNumber: 'CV-2081-82-0001', seriesId: null }),
    ])
    expect(plan.skippedGroups).toHaveLength(1)
  })
})

describe('planRenumber — prefixes', () => {
  it('uses the series prefix (normalized) when one is set', () => {
    const plan = planRenumber([doc({ id: 1 })], [series({ prefix: ' jv- ' })], FISCAL_YEARS)
    expect(plan.updates[0]?.newNumber).toBe('JV-2081-82-0001')
  })

  it('falls back to the canonical catalog prefix when the series prefix is blank', () => {
    const plan = planRenumber(
      [doc({ id: 1, docType: 'journal-voucher' })],
      [series({ prefix: '' })],
      FISCAL_YEARS,
    )
    expect(plan.updates[0]?.newNumber).toBe('JV-2081-82-0001')
  })

  it('uses the catalog prefix when there is no series row at all (contra -> CV)', () => {
    const plan = planRenumber([doc({ id: 1, docType: 'contra' })], [], FISCAL_YEARS)
    expect(plan.updates[0]?.newNumber).toBe('CV-2081-82-0001')
  })
})

describe('planRenumber — idempotency', () => {
  it('produces no updates and no series updates when every number already matches', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: 'JV-2081-82-0001', date: '2081-04-01T00:00:00.000Z' }),
        doc({ id: 2, number: 'JV-2081-82-0002', date: '2081-04-02T00:00:00.000Z' }),
      ],
      [series({ lastNumber: 2 })],
      FISCAL_YEARS,
    )

    expect(plan.errors).toEqual([])
    expect(plan.updates).toEqual([])
    expect(plan.seriesUpdates).toEqual([])
    expect(plan.stats).toMatchObject({
      inScopeDocuments: 2,
      plannedUpdates: 0,
      unchangedDocuments: 2,
    })
  })

  it('only updates the rows that differ (a second run is a no-op)', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: 'JV-2081-82-0001', date: '2081-04-01T00:00:00.000Z' }),
        doc({ id: 2, number: 'JV-wrong', date: '2081-04-02T00:00:00.000Z' }),
      ],
      [series()],
      FISCAL_YEARS,
    )

    expect(plan.updates).toHaveLength(1)
    expect(plan.updates[0]).toMatchObject({
      id: 2,
      oldNumber: 'JV-wrong',
      newNumber: 'JV-2081-82-0002',
    })
  })
})

describe('planRenumber — duplicate detection', () => {
  it('reports pre-existing duplicates that the plan repairs as a warning, not a collision', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: 'JV-2081-82-0001', date: '2081-04-01T00:00:00.000Z' }),
        doc({ id: 2, number: 'JV-2081-82-0001', date: '2081-04-02T00:00:00.000Z' }),
      ],
      [series()],
      FISCAL_YEARS,
    )

    // #1 already canonical, #2 gets the next serial: the duplicate is repaired.
    expect(plan.updates).toHaveLength(1)
    expect(plan.updates[0]?.newNumber).toBe('JV-2081-82-0002')
    expect(plan.collisions).toEqual([])
    expect(plan.warnings.join('\n')).toContain('already share the number JV-2081-82-0001')
  })

  it('flags a collision when two groups would end up with the same number', () => {
    // Two different document types configured with the same prefix in the same
    // fiscal year: each restarts its serial at 1, so both targets are JV-...-0001.
    const plan = planRenumber(
      [doc({ id: 1, docType: 'journal-voucher' }), doc({ id: 2, docType: 'contra' })],
      [
        series({ id: 100, docType: 'journal-voucher', prefix: 'JV' }),
        series({ id: 101, docType: 'contra', prefix: 'JV' }),
      ],
      FISCAL_YEARS,
    )

    expect(plan.collisions).toEqual([
      { number: 'JV-2081-82-0001', scope: '1:10', documentIds: [1, 2] },
    ])
  })

  it('does not treat the same number in different branches as a collision', () => {
    // Numbering is per tenant branch, so JV-2081-82-0001 legitimately repeats in
    // every branch — this is exactly the shape of the production data.
    const plan = planRenumber(
      [
        doc({ id: 1, tenantId: 761, number: 'JV-2081-82-0001' }),
        doc({ id: 2, tenantId: 762, number: 'JV-2081-82-0001' }),
      ],
      [
        series({ id: 100, tenantId: 761, key: 'journal-voucher:10:761', lastNumber: 1 }),
        series({ id: 101, tenantId: 762, key: 'journal-voucher:10:762', lastNumber: 1 }),
      ],
      FISCAL_YEARS,
    )

    expect(plan.collisions).toEqual([])
    expect(plan.warnings).toEqual([])
    expect(plan.updates).toEqual([])
  })

  it('ignores documents outside the status filter', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: null, status: 'draft' }),
        doc({ id: 2, number: 'KEEP', status: 'void' }),
      ],
      [series()],
      FISCAL_YEARS,
    )
    expect(plan.stats.inScopeDocuments).toBe(0)
    expect(plan.updates).toEqual([])
  })
})

describe('planRenumber — fatal errors', () => {
  it('aborts when a posted document has a NULL fiscal_year_id', () => {
    const plan = planRenumber([doc({ id: 7, fiscalYearId: null })], [series()], FISCAL_YEARS)

    expect(plan.errors).toHaveLength(1)
    expect(plan.errors[0]).toContain('Document #7')
    expect(plan.errors[0]).toContain('no fiscal_year_id')
    expect(plan.updates).toEqual([])
  })

  it('aborts when the fiscal year label is missing', () => {
    const plan = planRenumber([doc({ id: 1, fiscalYearId: 99 })], [series()], FISCAL_YEARS)
    expect(plan.errors).toHaveLength(1)
    expect(plan.errors[0]).toContain('fiscal year 99')
  })
})

describe('buildReversalCsv', () => {
  it('writes a reversible before/after CSV row per update', () => {
    const plan = planRenumber(
      [
        doc({ id: 1, number: 'OLD-1', date: '2081-04-01T00:00:00.000Z' }),
        doc({ id: 2, number: null, date: '2081-04-02T00:00:00.000Z' }),
      ],
      [series()],
      FISCAL_YEARS,
    )
    const csv = buildReversalCsv(plan.updates)

    expect(csv.split('\n')[0]).toBe('id,doc_type,tenant_id,fiscal_year_id,old_number,new_number')
    expect(csv).toContain('1,journal-voucher,1,10,OLD-1,JV-2081-82-0001')
    expect(csv).toContain('2,journal-voucher,1,10,,JV-2081-82-0002')
  })
})

describe('CLI helpers', () => {
  it('defaults to a dry run', () => {
    const options = parseArgs([])
    expect(options.apply).toBe(false)
    expect(options.help).toBe(false)
    expect(options.maxBackupAgeHours).toBe(24)
  })

  it('parses --apply and its safety flags', () => {
    const options = parseArgs([
      '--apply',
      '--i-know',
      '--backup',
      'backups/x.dump',
      '--database-uri',
      'postgresql://u:p@localhost:5433/db',
      '--csv',
      'logs/x.csv',
      '--verbose',
    ])
    expect(options).toMatchObject({
      apply: true,
      iKnow: true,
      verbose: true,
      backupPath: 'backups/x.dump',
      databaseUri: 'postgresql://u:p@localhost:5433/db',
      csvPath: 'logs/x.csv',
    })
  })

  it('rejects --apply together with --dry-run and unknown arguments', () => {
    expect(() => parseArgs(['--apply', '--dry-run'])).toThrow('mutually exclusive')
    expect(() => parseArgs(['--nope'])).toThrow('Unknown argument')
  })

  it('detects direct execution but not a jest import', () => {
    expect(isCliEntrypoint(['node', '/repo/scripts/renumber-documents.ts'])).toBe(true)
    expect(isCliEntrypoint(['node', '/repo/node_modules/jest/bin/jest.js'])).toBe(false)
    expect(isCliEntrypoint(['node'])).toBe(false)
  })
})
