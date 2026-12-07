import { describe, expect, it } from 'vitest'
import {
  AI_IMPORT_SUPPORTED_TYPES,
  buildTransactionDocument,
  buildTransactionImportPrompt,
  findTransactionDuplicates,
  grossAmountOf,
  parseTransactionImport,
  transactionCommitMode,
  type AITransactionRow,
  type AccountRef,
} from '../ai/transactionsImport'

const DOC_TYPES = [
  { value: 'sales-invoice', label: 'Sales Invoice' },
  { value: 'purchase-invoice', label: 'Purchase Invoice' },
  { value: 'payment-voucher', label: 'Payment Voucher' },
  { value: 'receipt-voucher', label: 'Receipt Voucher' },
  { value: 'journal-voucher', label: 'Journal Voucher' },
  { value: 'sales-order', label: 'Sales Order' },
  { value: 'contra-voucher', label: 'Contra Voucher' },
]

const PARTIES = [{ name: 'Hari Traders' }, { name: 'Ram Store' }]

const ACCOUNTS: AccountRef[] = [
  { id: 101, code: '1100', name: 'Cash', class: 'cash' },
  { id: 102, code: '1200', name: 'Accounts Receivable', class: 'other' },
  { id: 103, code: '4000', name: 'Sales Revenue', class: 'other' },
]

const row = (overrides: Partial<AITransactionRow> = {}): AITransactionRow => ({
  key: overrides.key ?? 'row-1',
  date: overrides.date ?? '2026-04-01',
  docType: overrides.docType ?? 'sales-invoice',
  number: overrides.number ?? '',
  party: overrides.party ?? 'Hari Traders',
  narration: overrides.narration ?? 'Opening invoice',
  amount: overrides.amount ?? '1000',
  taxRate: overrides.taxRate ?? '0',
  journalLines: overrides.journalLines ?? [],
})

describe('buildTransactionImportPrompt', () => {
  it('seeds the prompt with company, fiscal year, types, parties and accounts', () => {
    const prompt = buildTransactionImportPrompt({
      companyName: 'Syasyah Samaj',
      fiscalYear: { label: '2082-83', startDate: '2025-04-14', endDate: '2026-04-13' },
      docTypes: DOC_TYPES,
      parties: PARTIES,
      accounts: ACCOUNTS,
    })

    expect(prompt).toContain('Syasyah Samaj')
    expect(prompt).toContain('2082-83')
    expect(prompt).toContain('2025-04-14 to 2026-04-13')
    expect(prompt).toContain('sales-invoice — Sales Invoice')
    expect(prompt).toContain('- Hari Traders')
    expect(prompt).toContain('1100 — Cash')
    expect(prompt).toContain('"docs"')
    expect(prompt).toContain('journalLines')
    expect(prompt).toContain('before tax')
  })

  it('never advertises contra vouchers and marks journal lines as required', () => {
    const prompt = buildTransactionImportPrompt({ docTypes: DOC_TYPES, parties: PARTIES, accounts: ACCOUNTS })
    expect(prompt).not.toContain('contra-voucher —')
    expect(prompt).toContain('REQUIRED for docType "journal-voucher"')
  })

  it('falls back to generic wording when company and fiscal year are unknown', () => {
    const prompt = buildTransactionImportPrompt({ docTypes: DOC_TYPES })
    expect(prompt).toContain('this company')
    expect(prompt).toContain('the current fiscal year')
    expect(prompt).toContain('(none configured)')
  })
})

describe('parseTransactionImport', () => {
  it('parses a {docs:[…]} JSON object into editable rows', () => {
    const { rows, issues, format } = parseTransactionImport(
      JSON.stringify({
        docs: [
          {
            date: '2026-04-01',
            docType: 'sales-invoice',
            party: 'Hari Traders',
            narration: 'Opening invoice',
            amount: 1500,
            taxRate: 13,
          },
        ],
      }),
      { docTypes: DOC_TYPES, parties: PARTIES },
    )

    expect(format).toBe('json')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      date: '2026-04-01',
      docType: 'sales-invoice',
      party: 'Hari Traders',
      amount: '1500',
      taxRate: '13',
    })
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  it('accepts a bare JSON array and camelCase keys', () => {
    const { rows, format } = parseTransactionImport(
      JSON.stringify([
        { transactionDate: '2026/04/02', transactionType: 'payment-voucher', amount: 'Rs 1,250.50', memo: 'Rent' },
      ]),
      { docTypes: DOC_TYPES, parties: PARTIES },
    )
    expect(format).toBe('json')
    expect(rows[0].date).toBe('2026-04-02')
    expect(rows[0].docType).toBe('payment-voucher')
    expect(rows[0].amount).toBe('1250.5')
    expect(rows[0].narration).toBe('Rent')
  })

  it('parses CSV with human header aliases', () => {
    const csv = [
      'Date,Type,Party,Particulars,Amount,VAT Rate',
      '2026-04-03,Sales Invoice,Hari Traders,Membership fee,"2,000",13',
    ].join('\n')
    const { rows, issues, format } = parseTransactionImport(csv, {
      docTypes: DOC_TYPES,
      parties: PARTIES,
    })
    expect(format).toBe('csv')
    expect(rows[0]).toMatchObject({
      date: '2026-04-03',
      docType: 'sales-invoice',
      party: 'Hari Traders',
      narration: 'Membership fee',
      amount: '2000',
      taxRate: '13',
    })
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  it('resolves a document type from its label', () => {
    const { rows, issues } = parseTransactionImport(
      JSON.stringify([{ date: '2026-04-01', docType: 'Payment Voucher', amount: 10 }]),
      { docTypes: DOC_TYPES },
    )
    expect(rows[0].docType).toBe('payment-voucher')
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  it('reports missing dates and unknown document types as row errors', () => {
    const { issues } = parseTransactionImport(
      JSON.stringify([
        { docType: 'sales-invoice', amount: 100 },
        { date: '2026-04-01', docType: 'money-laundering', amount: 100 },
      ]),
      { docTypes: DOC_TYPES },
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'date', severity: 'error' }),
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 1, field: 'docType', severity: 'error' }),
    )
  })

  it('refuses document types that need details an LLM cannot supply', () => {
    const { issues } = parseTransactionImport(
      JSON.stringify([{ date: '2026-04-01', docType: 'contra-voucher', amount: 100 }]),
      { docTypes: DOC_TYPES },
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'docType', severity: 'error' }),
    )
  })

  it('requires balanced journal lines for journal vouchers', () => {
    const missing = parseTransactionImport(
      JSON.stringify([{ date: '2026-04-01', docType: 'journal-voucher', amount: 100 }]),
      { docTypes: DOC_TYPES },
    )
    expect(missing.issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'journalLines', severity: 'error' }),
    )

    const unbalanced = parseTransactionImport(
      JSON.stringify([
        {
          date: '2026-04-01',
          docType: 'journal-voucher',
          amount: 100,
          journalLines: [
            { accountCode: '1100', debit: 100, credit: 0 },
            { accountCode: '4000', debit: 0, credit: 90 },
          ],
        },
      ]),
      { docTypes: DOC_TYPES, accounts: ACCOUNTS },
    )
    expect(unbalanced.issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'journalLines', severity: 'error' }),
    )
  })

  it('derives a journal voucher amount from its debit lines', () => {
    const { rows, issues } = parseTransactionImport(
      JSON.stringify([
        {
          date: '2026-04-01',
          docType: 'journal-voucher',
          journalLines: [
            { accountCode: '1100', debit: 250, credit: 0 },
            { accountCode: '4000', debit: 0, credit: 250 },
          ],
        },
      ]),
      { docTypes: DOC_TYPES },
    )
    expect(rows[0].amount).toBe('250')
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  it('warns about unknown parties and out-of-year dates without blocking', () => {
    const { issues } = parseTransactionImport(
      JSON.stringify([{ date: '2026-07-01', docType: 'sales-invoice', party: 'New Vendor', amount: 50 }]),
      {
        docTypes: DOC_TYPES,
        parties: PARTIES,
        fiscalYear: { startDate: '2025-04-14', endDate: '2026-04-13' },
      },
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'party', severity: 'warning' }),
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'date', severity: 'warning' }),
    )
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  it('rejects an empty amount on non-journal rows', () => {
    const { issues } = parseTransactionImport(
      JSON.stringify([{ date: '2026-04-01', docType: 'sales-invoice', amount: 0 }]),
      { docTypes: DOC_TYPES },
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ row: 0, field: 'amount', severity: 'error' }),
    )
  })

  it('throws a readable error for malformed JSON or empty input', () => {
    expect(() => parseTransactionImport('', { docTypes: DOC_TYPES })).toThrow(/Paste the AI response/)
    expect(() => parseTransactionImport('{oops', { docTypes: DOC_TYPES })).toThrow(/valid JSON/)
    expect(() => parseTransactionImport('{"foo":1}', { docTypes: DOC_TYPES })).toThrow(/docs/)
    expect(() => parseTransactionImport('{"docs":[]}', { docTypes: DOC_TYPES })).toThrow(/No transaction rows/)
  })
})

describe('findTransactionDuplicates', () => {
  it('flags a row whose voucher number already exists', () => {
    const duplicates = findTransactionDuplicates(
      [row({ number: 'SI-0001' })],
      [{ number: 'SI-0001', docType: 'sales-invoice', date: '2026-04-01', grossTotal: 1000 }],
    )
    expect(duplicates.get('row-1')).toMatchObject({ kind: 'existing' })
  })

  it('flags an unnumbered row that matches an existing draft header', () => {
    const duplicates = findTransactionDuplicates(
      [row({ amount: '1000' })],
      [
        {
          number: null,
          docType: 'sales-invoice',
          date: '2026-04-01',
          narration: 'Opening invoice',
          grossTotal: 1000,
          party: 7,
        },
      ],
      { partyIdByName: new Map([['hari traders', 7]]) },
    )
    expect(duplicates.get('row-1')?.kind).toBe('existing')
  })

  it('compares the gross amount so a tax-bearing row matches the stored total', () => {
    const duplicates = findTransactionDuplicates(
      [row({ amount: '1000', taxRate: '13' })],
      [{ number: null, docType: 'sales-invoice', date: '2026-04-01', narration: 'Opening invoice', grossTotal: 1130 }],
    )
    expect(duplicates.get('row-1')?.kind).toBe('existing')
  })

  it('flags repeated rows inside the same paste', () => {
    const duplicates = findTransactionDuplicates(
      [row({ key: 'a' }), row({ key: 'b' })],
      [],
    )
    expect(duplicates.has('a')).toBe(false)
    expect(duplicates.get('b')).toMatchObject({ kind: 'batch' })
  })

  it('leaves genuinely different rows alone', () => {
    const duplicates = findTransactionDuplicates(
      [row({ key: 'a', narration: 'First' }), row({ key: 'b', narration: 'Second' })],
      [],
    )
    expect(duplicates.size).toBe(0)
  })
})

describe('buildTransactionDocument', () => {
  const partyIdByName = new Map([['hari traders', 7]])
  const accountsByCode = new Map(ACCOUNTS.map((a) => [a.code, a]))

  it('builds a tax-aware draft body with totals pre-supplied', () => {
    const { body, issues } = buildTransactionDocument(row({ amount: '1000', taxRate: '13' }), {
      partyIdByName,
      accountsByCode,
    })
    expect(issues).toEqual([])
    expect(body).toMatchObject({
      docType: 'sales-invoice',
      date: '2026-04-01',
      status: 'draft',
      party: 7,
      narration: 'Opening invoice',
      netTotal: 1000,
      taxRate: 13,
      taxTotal: 130,
      grossTotal: 1130,
    })
  })

  it('keeps the voucher number when the AI found one', () => {
    const { body } = buildTransactionDocument(row({ number: 'SI-2082-0007' }), {
      partyIdByName,
      accountsByCode,
    })
    expect(body.number).toBe('SI-2082-0007')
  })

  it('drops an unknown party with a warning instead of failing the row', () => {
    const { body, issues } = buildTransactionDocument(row({ party: 'Ghost Vendor' }), {
      partyIdByName,
      accountsByCode,
    })
    expect(body.party).toBeUndefined()
    expect(issues).toContainEqual(
      expect.objectContaining({ field: 'party', severity: 'warning' }),
    )
  })

  it('resolves journal lines to account ids and derives the total', () => {
    const { body, issues } = buildTransactionDocument(
      row({
        docType: 'journal-voucher',
        party: '',
        amount: '250',
        journalLines: [
          { accountCode: '1100', debit: '250', credit: '', memo: 'Cash in' },
          { accountCode: '4000', debit: '', credit: '250', memo: 'Revenue' },
        ],
      }),
      { partyIdByName, accountsByCode },
    )
    expect(issues).toEqual([])
    expect(body.journalLines).toEqual([
      { account: 101, debit: 250, credit: 0, memo: 'Cash in' },
      { account: 103, debit: 0, credit: 250, memo: 'Revenue' },
    ])
    expect(body.netTotal).toBe(250)
    expect(body.grossTotal).toBe(250)
  })

  it('reports unknown journal accounts and unbalanced entries as errors', () => {
    const { issues } = buildTransactionDocument(
      row({
        docType: 'journal-voucher',
        journalLines: [
          { accountCode: '9999', debit: '100', credit: '', memo: '' },
          { accountCode: '4000', debit: '', credit: '90', memo: '' },
        ],
      }),
      { partyIdByName, accountsByCode },
    )
    expect(issues).toContainEqual(
      expect.objectContaining({ field: 'journalLines', severity: 'error' }),
    )
    expect(issues.filter((i) => i.severity === 'error').length).toBe(2)
  })

  it('rejects types the wizard cannot save', () => {
    const { issues } = buildTransactionDocument(row({ docType: 'contra-voucher' }), {
      partyIdByName,
      accountsByCode,
    })
    expect(issues).toContainEqual(expect.objectContaining({ field: 'docType', severity: 'error' }))
  })
})

describe('transactionCommitMode', () => {
  it('posts vouchers, confirms orders and refuses quotes/contra', () => {
    expect(transactionCommitMode('sales-invoice')).toBe('post')
    expect(transactionCommitMode('journal-voucher')).toBe('post')
    expect(transactionCommitMode('sales-order')).toBe('confirm')
    expect(transactionCommitMode('contra-voucher')).toBe('none')
    expect(transactionCommitMode('sales-quote')).toBe('none')
  })
})

describe('grossAmountOf', () => {
  it('adds tax to the net amount and rounds to paisa', () => {
    expect(grossAmountOf({ amount: '1000', taxRate: '13' })).toBe(1130)
    expect(grossAmountOf({ amount: '99.99', taxRate: '13' })).toBe(112.99)
  })
})

describe('AI_IMPORT_SUPPORTED_TYPES', () => {
  it('excludes contra and quotes', () => {
    expect(AI_IMPORT_SUPPORTED_TYPES.has('sales-invoice')).toBe(true)
    expect(AI_IMPORT_SUPPORTED_TYPES.has('contra-voucher')).toBe(false)
    expect(AI_IMPORT_SUPPORTED_TYPES.has('sales-quote')).toBe(false)
  })
})
