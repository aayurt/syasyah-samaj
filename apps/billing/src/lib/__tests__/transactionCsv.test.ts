import { describe, expect, it } from 'vitest'
import {
  TRANSACTION_CSV_HEADERS,
  mapTransactionRows,
  transactionExportRows,
  transactionSignature,
} from '../transactionCsv'

const DOC_TYPES = [
  { value: 'sales-invoice', label: 'Sales Invoice' },
  { value: 'payment-voucher', label: 'Payment' },
]

describe('transactionExportRows', () => {
  it('writes one row per document in the table column order', () => {
    const rows = transactionExportRows(
      [
        {
          date: '2026-04-01T00:00:00.000Z',
          number: 'SI-2083-84-0001',
          docType: 'sales-invoice',
          party: { id: 7, name: 'Hari Traders' },
          narration: 'Opening invoice',
          grossTotal: 1500,
          status: 'posted',
        },
      ],
      () => 'Hari Traders',
    )
    expect(rows).toEqual([
      ['2026-04-01', 'SI-2083-84-0001', 'sales-invoice', 'Hari Traders', 'Opening invoice', 1500, 'posted'],
    ])
  })

  it('falls back to netTotal and blanks for missing values', () => {
    const rows = transactionExportRows([{ date: '2026-05-02', netTotal: 250 }])
    expect(rows[0]).toEqual(['2026-05-02', '', '', '', '', 250, ''])
  })

  it('keeps the header list aligned with the row shape', () => {
    const [row] = transactionExportRows([{ date: '2026-05-02' }])
    expect(row).toHaveLength(TRANSACTION_CSV_HEADERS.length)
  })
})

describe('mapTransactionRows', () => {
  const partyIdByName = new Map([['hari traders', 7]])

  it('maps export headers back to a draft document body', () => {
    const { docs, errors } = mapTransactionRows(
      [
        {
          Date: '2026-04-01',
          'Voucher No': 'SI-2083-84-0001',
          'Doc Type': 'Sales Invoice',
          Party: 'Hari Traders',
          Narration: 'Opening invoice',
          Amount: '1,500.50',
          Status: 'posted',
        },
      ],
      { docTypes: DOC_TYPES, partyIdByName },
    )

    expect(errors).toEqual([])
    expect(docs).toEqual([
      {
        docType: 'sales-invoice',
        date: '2026-04-01',
        status: 'draft',
        number: 'SI-2083-84-0001',
        narration: 'Opening invoice',
        party: 7,
        netTotal: 1500.5,
        taxTotal: 0,
        grossTotal: 1500.5,
      },
    ])
  })

  it('never imports a posted row as posted', () => {
    const { docs } = mapTransactionRows(
      [{ Date: '2026-04-01', Type: 'sales-invoice', Status: 'posted' }],
      { docTypes: DOC_TYPES },
    )
    expect(docs[0]?.status).toBe('draft')
  })

  it('accepts the stored type value as well as the display label', () => {
    const { docs, errors } = mapTransactionRows(
      [
        { date: '2026-04-01', 'transaction type': 'payment-voucher' },
        { date: '2026-04-01', 'Transaction Type': 'Payment' },
      ],
      { docTypes: DOC_TYPES },
    )
    expect(errors).toEqual([])
    expect(docs.map((d) => d.docType)).toEqual(['payment-voucher', 'payment-voucher'])
  })

  it('reports rows with an unknown type or bad date and skips them', () => {
    const { docs, errors } = mapTransactionRows(
      [
        { Date: '2026-04-01', 'Doc Type': 'unicorn-receipt' },
        { Date: '01/04/2026', 'Doc Type': 'Sales Invoice' },
        { 'Doc Type': 'Sales Invoice' },
      ],
      { docTypes: DOC_TYPES },
    )
    expect(docs).toEqual([])
    expect(errors.map((e) => e.row)).toEqual([2, 3, 4])
    expect(errors.every((e) => e.severity === 'error')).toBe(true)
  })

  it('warns but still imports when the party is not found', () => {
    const { docs, errors } = mapTransactionRows(
      [{ Date: '2026-04-01', 'Doc Type': 'Sales Invoice', Party: 'Ghost Ltd' }],
      { docTypes: DOC_TYPES, partyIdByName },
    )
    expect(docs).toHaveLength(1)
    expect(docs[0]).not.toHaveProperty('party')
    expect(errors).toEqual([
      {
        row: 2,
        field: 'party',
        message: 'Party "Ghost Ltd" was not found — the row imports without a party.',
        severity: 'warning',
      },
    ])
  })

  it('skips rows that already exist in the company', () => {
    const existingKeys = new Set([
      transactionSignature({
        docType: 'sales-invoice',
        date: '2026-04-01',
        narration: 'Opening invoice',
        grossTotal: 1500.5,
      }),
    ])
    const { docs, skipped, errors } = mapTransactionRows(
      [
        {
          Date: '2026-04-01',
          'Doc Type': 'Sales Invoice',
          Narration: 'Opening invoice',
          Amount: '1500.50',
        },
        { Date: '2026-04-02', 'Doc Type': 'Sales Invoice', Narration: 'A different row' },
      ],
      { docTypes: DOC_TYPES, existingKeys },
    )
    expect(skipped).toBe(1)
    expect(errors).toEqual([])
    expect(docs).toHaveLength(1)
    expect(docs[0]?.narration).toBe('A different row')
  })

  it('ignores columns it does not know', () => {
    const { docs, errors } = mapTransactionRows(
      [{ Date: '2026-04-01', 'Doc Type': 'Sales Invoice', 'Internal Ref': 'x-1', Amount: '' }],
      { docTypes: DOC_TYPES },
    )
    expect(errors).toEqual([])
    expect(docs[0]).toEqual({ docType: 'sales-invoice', date: '2026-04-01', status: 'draft' })
  })
})
