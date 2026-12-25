import { describe, expect, it } from 'vitest'
import { buildAnnualReportExportOptions } from './annualReportExport'
import { makeAnnualReport } from '../test/annualReportFixture'

const PAGE_INNER_WIDTH = 499

function build(
  target: 'pdf' | 'excel',
  options: { comparative?: boolean; comparisons?: number } = {},
) {
  return buildAnnualReportExportOptions(makeAnnualReport(options), {
    target,
    generatedLabel: '17 Jul 2026, 10:00',
  })
}

describe('annual report PDF export', () => {
  const opts = build('pdf')

  it('contains every statement, schedule, checks and signatories', () => {
    const titles = opts.tables.map((table) => table.title)
    expect(titles).toContain('Balance Sheet')
    expect(titles).toContain('Income & Expenditure')
    expect(titles).toContain('Schedule 1 — Memorial Fund and Other Funds')
    expect(titles).toContain('Schedule 3 — Fixed Assets')
    expect(titles).toContain('Details of Other Assets')
    expect(titles).toContain('Schedule 5 — Income and Expenditure Details')
    expect(titles).toContain('Basis of preparation and checks')
    expect(titles).toContain('Signatories')
    expect(titles?.some((title) => title?.startsWith('Schedule 6'))).toBe(true)
    expect(titles?.some((title) => title?.startsWith('Schedule 7'))).toBe(true)
  })

  it('splits the 12-column area matrices and repeats the Total column', () => {
    const s6 = opts.tables.filter((table) => table.title?.startsWith('Schedule 6'))
    expect(s6).toHaveLength(3)
    for (const table of s6) {
      expect(table.columns[0]).toBe('S.N.')
      expect(table.columns[1]).toBe('Particulars')
      expect(table.columns[table.columns.length - 1]).toBe('Total')
      expect(table.columns.length).toBeLessThanOrEqual(9)
      // Total is the final column, never a synthetic extra "Grand total".
      expect(table.columns.filter((c) => c === 'Total')).toHaveLength(1)
    }
    // Center + 10 areas + Total = 12 value columns across the three groups.
    const valueColumnCount = s6.reduce((sum, table) => sum + table.columns.length - 2, 0)
    expect(valueColumnCount).toBe(14) // (5 data + Total) * 2 + (1 data + Total)
    for (const table of s6) {
      const totalIndex = table.columns.length - 1
      const row = table.rows[0]
      expect(row[totalIndex]).toBe('1,00,000/-')
    }
  })

  it('keeps every PDF table within the 499pt content width', () => {
    for (const table of opts.tables) {
      expect(table.colWidths, table.title).toBeTruthy()
      const sum = (table.colWidths ?? []).reduce((a, b) => a + b, 0)
      expect(sum, table.title).toBeCloseTo(PAGE_INNER_WIDTH, 1)
    }
  })

  it('formats amounts with Indian grouping and keeps headings amount-free', () => {
    const balance = opts.tables.find((t) => t.title === 'Balance Sheet')!
    const cash = balance.rows.find((row) => row[1] === 'Cash in hand')!
    expect(cash[balance.columns.length - 1]).toBe('10,000/-')
    const heading = balance.rows.find((row) => row[1] === 'Assets')!
    expect(heading[balance.columns.length - 1]).toBe('')
  })

  it('puts the statement title, meta and comparative state above the tables', () => {
    expect(opts.title).toBe('Annual Financial Statement')
    expect(opts.subtitle).toContain('FY 2081/082')
    expect(opts.subtitle).toContain('comparative not available')
    expect(opts.meta).toContainEqual(['Comparative', 'Not available'])
    expect(opts.org).toBe('Shree Syasyah Dhuku')
  })
})

describe('annual report Excel export', () => {
  const opts = build('excel')

  it('exports Schedules 6/7 as one full matrix each with every column', () => {
    const s6 = opts.tables.filter((table) => table.title?.startsWith('Schedule 6'))
    expect(s6).toHaveLength(1)
    expect(s6[0].columns).toEqual([
      'S.N.',
      'Particulars',
      'Center',
      'Kobahal 1',
      'Mangal Bazar 2',
      'Nyokha 3',
      'Lagan 4',
      'Asan 5',
      'Indra Chowk 6',
      'Teku 7',
      'Kalimati 8',
      'Chabahil 9',
      'Boudha 10',
      'Total',
    ])
    expect(s6[0].rows).toHaveLength(3)
  })

  it('keeps amounts numeric so users can work with them in Excel', () => {
    const balance = opts.tables.find((t) => t.title === 'Balance Sheet')!
    const cash = balance.rows.find((row) => row[1] === 'Cash in hand')!
    expect(typeof cash[balance.columns.length - 1]).toBe('number')
    const s6 = opts.tables.find((t) => t.title?.startsWith('Schedule 6'))!
    expect(typeof s6.rows[0][s6.columns.length - 1]).toBe('number')
  })

  it('includes checks and warnings in the workbook', () => {
    const basis = opts.tables.find((t) => t.title === 'Basis of preparation and checks')!
    expect(basis.rows.some((row) => row[0] === 'Balance sheet' && row[1] === 'ok')).toBe(true)
    expect(basis.rows.some((row) => row[0] === 'NO_COMPARATIVE')).toBe(true)
  })
})

describe('comparative report', () => {
  it('adds the comparative column to statements and Schedule 1 in both targets', () => {
    for (const target of ['pdf', 'excel'] as const) {
      const opts = build(target, { comparative: true })
      const balance = opts.tables.find((t) => t.title === 'Balance Sheet')!
      expect(balance.columns.slice(-2)).toEqual(['FY 2081/082 (NPR)', 'FY 2080/081 (NPR)'])
      const s1 = opts.tables.find((t) => t.title === 'Schedule 1 — Memorial Fund and Other Funds')!
      expect(s1.columns.slice(-2)).toEqual(['FY 2081/082', 'FY 2080/081'])
    }
  })

  it('renders every comparison column from its dynamic column key', () => {
    for (const target of ['pdf', 'excel'] as const) {
      const opts = build(target, { comparisons: 2 })
      const balance = opts.tables.find((t) => t.title === 'Balance Sheet')!
      expect(balance.columns.slice(-3)).toEqual([
        'FY 2081/082 (NPR)',
        'FY 2080/081 (NPR)',
        'FY 2079/080 (NPR)',
      ])
      const cash = balance.rows.find((row) => row[1] === 'Cash in hand')!
      expect(cash.slice(-3)).toEqual(
        target === 'pdf' ? ['10,000/-', '9,000/-', '8,000/-'] : [10000, 9000, 8000],
      )
      const s1 = opts.tables.find((t) => t.title === 'Schedule 1 — Memorial Fund and Other Funds')!
      expect(s1.columns.slice(-3)).toEqual(['FY 2081/082', 'FY 2080/081', 'FY 2079/080'])
    }
  })

  it('lists every comparison in the subtitle and metadata', () => {
    const opts = build('pdf', { comparisons: 2 })
    expect(opts.subtitle).toBe(
      'FY 2081/082 compared with FY 2080/081, FY 2079/080',
    )
    expect(opts.meta).toContainEqual([
      'Comparatives',
      'FY 2080/081, FY 2079/080',
    ])
  })

  it('keeps a single comparison as a singular subtitle and meta row', () => {
    const opts = build('pdf', { comparative: true })
    expect(opts.subtitle).toBe('FY 2081/082 compared with FY 2080/081')
    expect(opts.meta).toContainEqual(['Comparative', 'FY 2080/081'])
  })
})
