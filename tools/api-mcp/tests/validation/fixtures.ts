/**
 * Hand-computed fixtures for the independent validation engine.
 *
 * The main dataset is a deliberately small, fully hand-checkable company:
 *
 *   Opening (posted opening entry e1): Cash 10 000 Dr / Capital 10 000 Cr
 *   e2 2025-05-10  AR 5 000 Dr / Sales 5 000 Cr            (credit sale)
 *   e3 2025-06-01  Cash 3 000 Dr / AR 3 000 Cr             (receipt)
 *   e4 2025-06-30  Salaries 1 200 Dr / Cash 1 200 Cr
 *   e5 2025-07-01  Rent 800 Dr / Cash 800 Cr
 *   e6 2025-08-01  Bank 4 000 Dr / Capital 4 000 Cr        (capital injection)
 *   e7 2025-09-01  Equipment 2 000 Dr / Cash 2 000 Cr      (DRAFT — excluded)
 *   e8 2025-10-01  Cash 500 Dr / Service income 500 Cr
 *
 *   Posted totals: debit 24 500 = credit 24 500
 *   Cash       10 000 + 3 000 + 500 − 1 200 − 800 = 11 500
 *   Bank        4 000
 *   AR          5 000 − 3 000 = 2 000
 *   Capital    10 000 + 4 000 = 14 000
 *   Sales       5 000, Service income 500 → revenue 5 500
 *   Expenses    1 200 + 800 = 2 000 → net profit 3 500
 *   Balance sheet: assets 17 500 = liabilities 0 + equity 14 000 + result 3 500
 */

import type {
  AccountInfo,
  AccountingDataset,
  DocumentRecord,
  FiscalYearInfo,
  FixedAssetRecord,
  JournalEntryRecord,
  LedgerLine,
  OpeningBalanceRecord,
  StockMovementRecord,
  TaxTypeRecord,
} from '../../src/validation/contract.js'

export const TENANT = '1'

export const FY_2082_83: FiscalYearInfo = {
  id: 'fy1',
  label: '2082-83',
  bsYear: 2082,
  startDate: '2025-04-01',
  endDate: '2026-03-31',
  status: 'active',
}

export const FY_2081_82: FiscalYearInfo = {
  id: 'fy0',
  label: '2081-82',
  bsYear: 2081,
  startDate: '2024-04-01',
  endDate: '2025-03-31',
  status: 'closed',
}

export const ACCOUNTS: AccountInfo[] = [
  mkAccount({ id: 'a1', code: '1000', name: 'Cash', type: 'asset', class: 'cash' }),
  mkAccount({ id: 'a2', code: '1010', name: 'Bank', type: 'asset', class: 'bank' }),
  mkAccount({ id: 'a3', code: '1100', name: 'Accounts Receivable', type: 'asset' }),
  mkAccount({ id: 'a4', code: '1200', name: 'Inventory', type: 'asset' }),
  mkAccount({ id: 'a5', code: '1500', name: 'Equipment', type: 'asset' }),
  mkAccount({ id: 'a6', code: '2000', name: 'Accounts Payable', type: 'liability' }),
  mkAccount({ id: 'a7', code: '2100', name: 'VAT Payable', type: 'liability' }),
  mkAccount({ id: 'a8', code: '3000', name: 'Capital', type: 'equity' }),
  mkAccount({ id: 'a9', code: '3100', name: 'Retained Earnings', type: 'equity' }),
  mkAccount({ id: 'a10', code: '4000', name: 'Sales Revenue', type: 'income' }),
  mkAccount({ id: 'a11', code: '4100', name: 'Service Income', type: 'income' }),
  mkAccount({ id: 'a12', code: '5000', name: 'Cost of Sales', type: 'expense', statementSection: 'cost-of-sales' }),
  mkAccount({ id: 'a13', code: '5100', name: 'Salaries Expense', type: 'expense' }),
  mkAccount({ id: 'a14', code: '5200', name: 'Rent Expense', type: 'expense' }),
]

export function mkAccount(overrides: Partial<AccountInfo> & Pick<AccountInfo, 'id' | 'code' | 'name' | 'type'>): AccountInfo {
  return {
    class: null,
    parentId: null,
    groupId: null,
    normalBalance: null,
    statementSection: null,
    financialStatement: null,
    postingAllowed: true,
    active: true,
    ...overrides,
  }
}

let lineCounter = 0

export function mkLine(input: Partial<LedgerLine> & Pick<LedgerLine, 'entryId' | 'accountId'> & { debit?: number; credit?: number }): LedgerLine {
  lineCounter += 1
  return {
    lineIndex: lineCounter,
    date: '2025-05-01',
    debit: 0,
    credit: 0,
    entryStatus: 'posted',
    entryNumber: null,
    tenantId: TENANT,
    fiscalYearId: FY_2082_83.id,
    isOpenBalanceEntry: false,
    narration: null,
    sourceDocument: null,
    ...input,
  }
}

export interface EntrySpec {
  id: string
  date: string
  status?: string
  isOpenBalanceEntry?: boolean
  narration?: string | null
  sourceDocument?: string | null
  fiscalYearId?: string
  tenantId?: string | null
  lines: Array<[accountId: string, debit: number, credit: number]>
}

export function mkEntry(spec: EntrySpec): { entry: JournalEntryRecord; lines: LedgerLine[] } {
  const status = spec.status ?? 'posted'
  const lines = spec.lines.map(([accountId, debit, credit], index) =>
    mkLine({
      entryId: spec.id,
      lineIndex: index,
      accountId,
      debit,
      credit,
      date: spec.date,
      entryStatus: status,
      tenantId: spec.tenantId ?? TENANT,
      fiscalYearId: spec.fiscalYearId ?? FY_2082_83.id,
      isOpenBalanceEntry: spec.isOpenBalanceEntry ?? false,
      narration: spec.narration ?? null,
      sourceDocument: spec.sourceDocument ?? null,
    }),
  )
  const entry: JournalEntryRecord = {
    id: spec.id,
    date: spec.date,
    status,
    entryNumber: null,
    tenantId: spec.tenantId ?? TENANT,
    fiscalYearId: spec.fiscalYearId ?? FY_2082_83.id,
    isOpenBalanceEntry: spec.isOpenBalanceEntry ?? false,
    narration: spec.narration ?? null,
    sourceDocument: spec.sourceDocument ?? null,
    linesCount: lines.length,
    totalDebit: round2(lines.reduce((total, line) => total + line.debit, 0)),
    totalCredit: round2(lines.reduce((total, line) => total + line.credit, 0)),
  }
  return { entry, lines }
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export const ENTRY_SPECS: EntrySpec[] = [
  {
    id: 'e1',
    date: '2025-04-01',
    isOpenBalanceEntry: true,
    narration: 'Opening balances',
    lines: [
      ['a1', 10000, 0],
      ['a8', 0, 10000],
    ],
  },
  {
    id: 'e2',
    date: '2025-05-10',
    narration: 'Credit sale INV-1',
    sourceDocument: 'INV-1',
    lines: [
      ['a3', 5000, 0],
      ['a10', 0, 5000],
    ],
  },
  {
    id: 'e3',
    date: '2025-06-01',
    narration: 'Receipt RCP-1',
    sourceDocument: 'RCP-1',
    lines: [
      ['a1', 3000, 0],
      ['a3', 0, 3000],
    ],
  },
  {
    id: 'e4',
    date: '2025-06-30',
    narration: 'Salaries',
    lines: [
      ['a13', 1200, 0],
      ['a1', 0, 1200],
    ],
  },
  {
    id: 'e5',
    date: '2025-07-01',
    narration: 'Rent',
    lines: [
      ['a14', 800, 0],
      ['a1', 0, 800],
    ],
  },
  {
    id: 'e6',
    date: '2025-08-01',
    narration: 'Capital injection',
    lines: [
      ['a2', 4000, 0],
      ['a8', 0, 4000],
    ],
  },
  {
    id: 'e7',
    date: '2025-09-01',
    status: 'draft',
    narration: 'Draft equipment purchase',
    lines: [
      ['a5', 2000, 0],
      ['a1', 0, 2000],
    ],
  },
  {
    id: 'e8',
    date: '2025-10-01',
    narration: 'Consulting income',
    lines: [
      ['a1', 500, 0],
      ['a11', 0, 500],
    ],
  },
  {
    id: 'e9',
    date: '2025-05-15',
    narration: 'Sales invoice doc1 with VAT',
    sourceDocument: 'doc1',
    lines: [
      ['a3', 1130, 0],
      ['a10', 0, 1000],
      ['a7', 0, 130],
    ],
  },
  {
    id: 'e10',
    date: '2025-06-20',
    narration: 'Purchase invoice doc3 with VAT',
    sourceDocument: 'doc3',
    lines: [
      ['a4', 2000, 0],
      ['a7', 260, 0],
      ['a6', 0, 2260],
    ],
  },
  {
    id: 'e11',
    date: '2025-06-25',
    narration: 'Credit note doc4',
    sourceDocument: 'doc4',
    lines: [
      ['a10', 200, 0],
      ['a7', 26, 0],
      ['a3', 0, 226],
    ],
  },
  {
    id: 'e12',
    date: '2025-05-15',
    narration: 'Cost of goods sold for doc1',
    lines: [
      ['a12', 400, 0],
      ['a4', 0, 400],
    ],
  },
  {
    id: 'e13',
    date: '2025-06-25',
    narration: 'Stock returned by credit note doc4',
    lines: [
      ['a4', 200, 0],
      ['a12', 0, 200],
    ],
  },
]

export const OPENING_BALANCES: OpeningBalanceRecord[] = [
  mkOpeningBalance({ id: 'ob1', accountId: 'a1', amount: 10000, postedJournalEntry: 'e1', status: 'posted' }),
  mkOpeningBalance({ id: 'ob2', accountId: 'a8', amount: -10000, postedJournalEntry: 'e1', status: 'posted' }),
]

export function mkOpeningBalance(overrides: Partial<OpeningBalanceRecord> & Pick<OpeningBalanceRecord, 'id' | 'accountId' | 'amount'>): OpeningBalanceRecord {
  return {
    fiscalYearId: FY_2082_83.id,
    status: 'posted',
    postedJournalEntry: null,
    tenantId: TENANT,
    ...overrides,
  }
}

export const TAX_TYPES: TaxTypeRecord[] = [
  { id: 'tax1', name: 'VAT 13%', rate: 13, isVat: true },
]

export const DOCUMENTS: DocumentRecord[] = [
  mkDocument({
    id: 'doc1',
    docType: 'sales-invoice',
    date: '2025-05-15',
    status: 'posted',
    subTotal: 1000,
    taxTotal: 130,
    total: 1130,
    lines: [mkDocLine({ accountId: 'a10', quantity: 2, rate: 500, amount: 1000, taxRate: 13, taxAmount: 130 })],
  }),
  mkDocument({
    id: 'doc2',
    docType: 'sales-invoice',
    date: '2025-05-20',
    status: 'posted',
    subTotal: 500,
    taxTotal: 0,
    total: 500,
    lines: [mkDocLine({ accountId: 'a10', quantity: 1, rate: 500, amount: 500, taxRate: 0, taxAmount: 0 })],
  }),
  mkDocument({
    id: 'doc3',
    docType: 'purchase-invoice',
    date: '2025-06-20',
    status: 'posted',
    subTotal: 2000,
    taxTotal: 260,
    total: 2260,
    lines: [mkDocLine({ accountId: 'a4', quantity: 10, rate: 200, amount: 2000, taxRate: 13, taxAmount: 260 })],
  }),
  mkDocument({
    id: 'doc4',
    docType: 'credit-note',
    date: '2025-06-25',
    status: 'posted',
    subTotal: 200,
    taxTotal: 26,
    total: 226,
    lines: [mkDocLine({ accountId: 'a10', quantity: 1, rate: 200, amount: 200, taxRate: 13, taxAmount: 26 })],
  }),
]

export function mkDocument(overrides: Partial<DocumentRecord> & Pick<DocumentRecord, 'id' | 'docType' | 'date'>): DocumentRecord {
  return {
    status: 'posted',
    tenantId: TENANT,
    partyId: null,
    subTotal: 0,
    taxTotal: 0,
    total: 0,
    lines: [],
    postedAt: `${overrides.date}T00:00:00.000Z`,
    ...overrides,
  }
}

export function mkDocLine(overrides: Partial<DocumentRecord['lines'][number]> = {}): DocumentRecord['lines'][number] {
  return {
    accountId: null,
    itemId: null,
    description: null,
    quantity: 0,
    rate: 0,
    taxTypeId: null,
    taxRate: 0,
    taxAmount: 0,
    amount: 0,
    isTaxInclusive: false,
    ...overrides,
  }
}

export const STOCK_MOVEMENTS: StockMovementRecord[] = [
  mkStock({ id: 'sm1', itemId: 'item1', date: '2025-06-20', qtyIn: 10, qtyOut: 0, rate: 200, value: 2000 }),
  mkStock({ id: 'sm2', itemId: 'item1', date: '2025-05-15', qtyIn: 0, qtyOut: 2, rate: 200, value: -400 }),
  mkStock({ id: 'sm3', itemId: 'item1', date: '2025-06-25', qtyIn: 1, qtyOut: 0, rate: 200, value: 200 }),
]

export function mkStock(overrides: Partial<StockMovementRecord> & Pick<StockMovementRecord, 'id' | 'itemId' | 'date'>): StockMovementRecord {
  return {
    tenantId: TENANT,
    qtyIn: 0,
    qtyOut: 0,
    rate: 0,
    value: 0,
    reference: null,
    direction: null,
    ...overrides,
  }
}

export const FIXED_ASSETS: FixedAssetRecord[] = [
  mkFixedAsset({
    id: 'fa1',
    name: 'Delivery motorcycle',
    acquisitionDate: '2025-04-01',
    acquisitionCost: 12000,
    openingAccumulatedDepreciation: 0,
    usefulLifeYears: 5,
    residualValue: 0,
    status: 'active',
  }),
]

export function mkFixedAsset(overrides: Partial<FixedAssetRecord> & Pick<FixedAssetRecord, 'id' | 'name'>): FixedAssetRecord {
  return {
    acquisitionDate: '2025-04-01',
    acquisitionCost: 0,
    openingAccumulatedDepreciation: 0,
    usefulLifeYears: null,
    residualValue: 0,
    depreciationMethod: null,
    status: 'active',
    tenantId: TENANT,
    disposalDate: null,
    disposalProceeds: null,
    ...overrides,
  }
}

export interface DatasetOverrides {
  fiscalYears?: FiscalYearInfo[]
  accounts?: AccountInfo[]
  entries?: JournalEntryRecord[]
  lines?: LedgerLine[]
  taxes?: TaxTypeRecord[]
  documents?: DocumentRecord[]
  stockMovements?: StockMovementRecord[]
  fixedAssets?: FixedAssetRecord[]
  openingBalances?: OpeningBalanceRecord[]
  warnings?: string[]
}

export function mkDataset(overrides: DatasetOverrides = {}): AccountingDataset {
  const specs = overrides.entries ? null : ENTRY_SPECS
  const built = specs ? specs.map(mkEntry) : []
  return {
    tenantId: TENANT,
    fiscalYears: overrides.fiscalYears ?? [FY_2082_83],
    accounts: overrides.accounts ?? ACCOUNTS,
    entries: overrides.entries ?? built.map((item) => item.entry),
    lines: overrides.lines ?? built.flatMap((item) => item.lines),
    taxes: overrides.taxes ?? TAX_TYPES,
    documents: overrides.documents ?? DOCUMENTS,
    stockMovements: overrides.stockMovements ?? STOCK_MOVEMENTS,
    fixedAssets: overrides.fixedAssets ?? FIXED_ASSETS,
    openingBalances: overrides.openingBalances ?? OPENING_BALANCES,
    fetchedAt: '2026-01-01T00:00:00.000Z',
    warnings: overrides.warnings ?? [],
  }
}

/** Main scenario: single fiscal year, current-period posted evidence only. */
export function mainDataset(): AccountingDataset {
  return mkDataset()
}

/**
 * Two-year scenario for opening/closing carry-forward:
 * prior year contains the opening position (Cash 10 000 / Capital 10 000),
 * current year carries it forward via opening balances linked to e1.
 */
export function carryForwardDataset(): AccountingDataset {
  const prior = mkEntry({
    id: 'e0',
    date: '2024-04-15',
    narration: 'Prior year opening',
    fiscalYearId: FY_2081_82.id,
    isOpenBalanceEntry: true,
    lines: [
      ['a1', 10000, 0],
      ['a8', 0, 10000],
    ],
  })
  const current = ENTRY_SPECS.map(mkEntry)
  const currentEntries = current.map((item) => item.entry)
  const currentLines = current.flatMap((item) => item.lines)
  return mkDataset({
    fiscalYears: [FY_2081_82, FY_2082_83],
    entries: [prior.entry, ...currentEntries],
    lines: [...prior.lines, ...currentLines],
    openingBalances: [
      mkOpeningBalance({ id: 'ob1', accountId: 'a1', amount: 10000, postedJournalEntry: 'e1', status: 'posted' }),
      mkOpeningBalance({ id: 'ob2', accountId: 'a8', amount: -10000, postedJournalEntry: 'e1', status: 'posted' }),
    ],
  })
}

/** Dataset with a void entry and its posted reversal (for double-entry checks). */
export function voidReversalDataset(): AccountingDataset {
  const original = mkEntry({
    id: 'v1',
    date: '2025-07-10',
    status: 'void',
    narration: 'VOID wrong entry',
    lines: [
      ['a14', 900, 0],
      ['a1', 0, 900],
    ],
  })
  const reversal = mkEntry({
    id: 'v2',
    date: '2025-07-10',
    narration: 'VOID wrong entry',
    lines: [
      ['a1', 900, 0],
      ['a14', 0, 900],
    ],
  })
  return mkDataset({
    entries: [original.entry, reversal.entry],
    lines: [...original.lines, ...reversal.lines],
    openingBalances: [],
  })
}

/** Finds a check by name (fails the test when absent). */
export function findCheck<T extends { name: string }>(checks: T[], name: string): T {
  const found = checks.find((item) => item.name === name)
  if (!found) throw new Error(`check ${name} not found in [${checks.map((item) => item.name).join(', ')}]`)
  return found
}

export function checkPassed(checks: Array<{ name: string; passed: boolean }>, name: string): boolean {
  return findCheck(checks, name).passed
}
