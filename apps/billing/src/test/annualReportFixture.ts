import type {
  AnnualFinancialReport,
  AnnualReportAmounts,
  AnnualReportAreaMatrix,
  AnnualReportColumn,
  AnnualReportLine,
} from '@shared/annualReport'

const comparisonYearDefs = [
  { id: 1181, label: 'FY 2080/081', startDate: '2023-07-17', endDate: '2024-07-16' },
  { id: 1180, label: 'FY 2079/080', startDate: '2022-07-17', endDate: '2023-07-16' },
  { id: 1179, label: 'FY 2078/079', startDate: '2021-07-17', endDate: '2022-07-16' },
]

const areaNames = [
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
]

function areaMatrix(): AnnualReportAreaMatrix {
  const columns = [
    { key: 'center', label: 'Center', kind: 'center' as const },
    ...areaNames.map((label, index) => ({
      key: `area${index + 1}`,
      label,
      kind: 'area' as const,
    })),
    { key: 'total', label: 'Total', kind: 'total' as const },
  ]

  const itemRow = (id: string, serial: number, label: string, amount: number, index: number) => {
    const values: Record<string, number | null> = {}
    for (const column of columns) {
      if (column.kind === 'center') values[column.key] = index === 0 ? amount : 0
      else if (column.kind === 'area') values[column.key] = index === 0 ? amount : 0
      else values[column.key] = amount
    }
    return {
      id,
      kind: 'item' as const,
      label,
      serial,
      values,
      total: amount,
    }
  }

  return {
    columns,
    rows: [
      itemRow('s6-1', 1, 'Membership fees', 100000, 0),
      itemRow('s6-2', 2, 'Donations', 50000, 0),
      {
        id: 's6-total',
        kind: 'total',
        label: 'Total',
        values: Object.fromEntries(
          columns.map((c) => [c.key, c.kind === 'total' ? 150000 : 100000]),
        ),
        total: 150000,
      },
    ],
  }
}

/**
 * A small, deterministic AnnualFinancialReport used by formatter and export
 * tests. It intentionally has 10 areas plus Center and Total, matching the
 * source book's 12-column matrices.
 */
export function makeAnnualReport(
  options: { comparative?: boolean; comparisons?: number } = {},
): AnnualFinancialReport {
  // `comparative: true` is shorthand for one comparison. `comparisons: 2`
  // produces current + two prior years (three value columns) for multi-year
  // coverage.
  const comparisonCount = options.comparisons ?? (options.comparative ? 1 : 0)
  const comparisonYears = comparisonYearDefs.slice(0, Math.max(0, Math.min(comparisonCount, 3)))
  const hasComparisons = comparisonYears.length > 0
  const comparisonKey = (index: number) =>
    index === 0 ? 'comparative' : `comparative-${comparisonYears[index].id}`

  const columns: AnnualReportColumn[] = [
    { key: 'current', label: 'FY 2081/082 (NPR)', fiscalYearId: 1182 },
    ...comparisonYears.map((year, index) => ({
      key: comparisonKey(index) as AnnualReportColumn['key'],
      label: `${year.label} (NPR)`,
      fiscalYearId: year.id,
    })),
  ]

  const comparisonAmount = (current: number, index: number) => current - (index + 1) * 1000

  const amount = (current: number | null): AnnualReportAmounts => {
    const amounts: AnnualReportAmounts = { current, comparative: null }
    comparisonYears.forEach((_, index) => {
      amounts[comparisonKey(index)] = current == null ? null : comparisonAmount(current, index)
    })
    return amounts
  }

  const scheduleValues = (current: number): Record<string, number> => {
    const values: Record<string, number> = { current }
    comparisonYears.forEach((_, index) => {
      values[comparisonKey(index)] = comparisonAmount(current, index)
    })
    return values
  }

  const line = (
    id: string,
    label: string,
    current: number | null,
    kind: AnnualReportLine['kind'] = 'item',
    extra: Partial<AnnualReportLine> = {},
  ): AnnualReportLine => ({
    id,
    kind,
    label,
    amounts: amount(current),
    ...extra,
  })

  return {
    version: 1,
    organisation: {
      name: 'Shree Syasyah Dhuku',
      address: 'Kobahal, Kathmandu',
      pan: '123456789',
    },
    currency: 'NPR',
    generatedAt: '2026-07-17T10:00:00.000Z',
    fiscalYears: {
      current: {
        id: 1182,
        label: 'FY 2081/082',
        startDate: '2024-07-17',
        endDate: '2025-07-16',
      },
      comparative: comparisonYears[0] ?? null,
      comparatives: comparisonYears,
    },
    columns,
    balanceSheet: {
      sections: [
        {
          id: 'assets',
          label: 'Assets',
          lines: [
            line('a1', 'Cash in hand', 10000),
            line('a2', 'Bank balance', 40000, 'item', {
              scheduleRef: '5',
              scheduleKey: 'schedule5',
            }),
            line('a-total', 'Total Assets', 50000, 'total'),
          ],
        },
        {
          id: 'liabilities',
          label: 'Liabilities and Funds',
          lines: [
            line('l1', 'Payables', 20000),
            line('l2', 'Accumulated fund', 30000),
            line('l-total', 'Total Liabilities and Funds', 50000, 'total'),
          ],
        },
      ],
    },
    incomeExpenditure: {
      sections: [
        {
          id: 'income',
          label: 'Income',
          lines: [
            line('i1', 'Membership fees', 60000, 'item', {
              scheduleRef: '1',
              scheduleKey: 'schedule1',
            }),
            line('i-total', 'Total income', 60000, 'total'),
          ],
        },
        {
          id: 'expenditure',
          label: 'Expenditure',
          lines: [
            line('e1', 'Office expenses', 40000),
            line('e-total', 'Total expenditure', 40000, 'total'),
          ],
        },
        {
          id: 'surplus',
          label: '',
          lines: [line('s1', 'Surplus for the year', 20000, 'total')],
        },
      ],
    },
    schedules: {
      schedule1: {
        columns: [
          { key: 'current', label: 'FY 2081/082', align: 'right' },
          ...comparisonYears.map((year, index) => ({
            key: comparisonKey(index),
            label: year.label,
            align: 'right' as const,
          })),
        ],
        rows: [
          {
            id: 's1-1',
            kind: 'item',
            label: 'Memorial fund',
            serial: 1,
            values: scheduleValues(15000),
          },
          {
            id: 's1-2',
            kind: 'item',
            label: 'General fund',
            serial: 2,
            values: scheduleValues(30000),
          },
          {
            id: 's1-total',
            kind: 'total',
            label: 'Total',
            values: scheduleValues(45000),
          },
        ],
      },
      schedule3: {
        summary: {
          columns: [
            { key: 'cost', label: 'Cost', align: 'right' },
            { key: 'beforeDep', label: 'Value before depreciation', align: 'right' },
            { key: 'dep', label: 'Depreciation', align: 'right' },
            { key: 'closing', label: 'Closing balance', align: 'right' },
          ],
          rows: [
            {
              id: 's3-land',
              kind: 'item',
              label: 'Land',
              values: { cost: 100000, beforeDep: 100000, dep: 0, closing: 100000 },
            },
            {
              id: 's3-total',
              kind: 'total',
              label: 'Total',
              values: { cost: 100000, beforeDep: 100000, dep: 0, closing: 100000 },
            },
          ],
        },
        otherAssets: {
          columns: [
            { key: 'cost', label: 'Cost', align: 'right' },
            { key: 'closing', label: 'Closing balance', align: 'right' },
          ],
          rows: [
            {
              id: 's3-other-1',
              label: 'Furniture',
              values: { cost: 136400, closing: 82425 },
            },
          ],
          total: { cost: 136400, closing: 82425 },
        },
      },
      schedule5: {
        columns: [{ key: 'current', label: 'FY 2081/082', align: 'right' }],
        rows: [
          { id: 's5-1', kind: 'item', label: 'Rent', serial: 1, values: { current: 12000 } },
          { id: 's5-total', kind: 'total', label: 'Total', values: { current: 12000 } },
        ],
      },
      schedule6: areaMatrix(),
      schedule7: areaMatrix(),
    },
    signatories: [],
    reconciliation: {
      balanced: true,
      checks: [
        {
          id: 'bs',
          label: 'Balance sheet balances',
          status: 'ok',
          detail: 'Assets = Liabilities + Funds',
        },
        { id: 'ie', label: 'Income and expenditure tie', status: 'ok', detail: null },
      ],
    },
    warnings: hasComparisons
      ? []
      : [
          {
            code: 'NO_COMPARATIVE',
            severity: 'info',
            message: 'Comparative fiscal year books are not available.',
          },
        ],
  }
}
