/**
 * PrintVoucher component tests (MISSION.md M6).
 * Prints the voucher: doc label, number, in-words text, local-id offline badge.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import PrintVoucher from './PrintVoucher'
import { LangContext } from '../lib/i18n'
import type { Document, Account } from '../lib/types'

const apiMock = vi.hoisted(() => vi.fn<() => Promise<{ nepaliWordsOnPrintEnabled?: boolean }>>())
const getEngineMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/api', () => ({
  api: apiMock,
  getEngine: getEngineMock,
}))

vi.mock('../lib/nepaliNumbers', () => ({
  numberToNepaliWords: (n: number) => `Nepali Words ${n}`,
}))

beforeEach(() => {
  vi.clearAllMocks()
  getEngineMock.mockReturnValue({
    resolveLocalId: vi.fn().mockResolvedValue(null),
    readDoc: vi.fn().mockResolvedValue({}),
  })
})

const baseDoc: Document = {
  id: 7,
  docType: 'sales-invoice',
  number: 'INV-007',
  date: '2026-01-15',
  status: 'posted',
  narration: 'Weekly sale',
  lines: [{ id: 'l1', description: 'Rice', qty: 2, rate: 500, amount: 1000 }],
  grossTotal: 1000,
  netTotal: 1000,
  taxTotal: 0,
  party: { id: 1, name: 'Aama', type: 'customer' } as const,
}

const accounts: Account[] = [
  { id: 1, code: '1000', name: 'Cash in Hand', type: 'asset' },
]

describe('PrintVoucher', () => {
  it('renders the doc type label and number', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={baseDoc} accounts={accounts} partyName="Aama Gurung" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Sales Invoice')).toBeInTheDocument()
    expect(screen.getByText('INV-007')).toBeInTheDocument()
  })

  it('renders the amount in words (English) when nepaliWordsOnPrintEnabled is off', async () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={{ ...baseDoc, grossTotal: 1000 }} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    // numToWords(1000) = "One Thousand Only"
    expect(screen.getByText(/One Thousand Only/)).toBeInTheDocument()
  })

  it('renders the Nepali in-words text when the setting is on', async () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: true })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={{ ...baseDoc, grossTotal: 1000 }} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    // The setting arrives from the cache-first globals read — wait for it.
    // Mocked Nepali words helper returns "Nepali Words 1000".
    expect(await screen.findByText('Nepali Words 1000')).toBeInTheDocument()
  })

  it('renders the local-id offline badge when the doc id starts with "local-"', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, id: 'local-000000000007' as any, number: undefined }}
          accounts={accounts}
          partyName="Aama"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('LOCAL-000000000007')).toBeInTheDocument()
  })

  it('does not show the offline badge for a server (numeric) id', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, id: 123, number: undefined }}
          accounts={accounts}
          partyName="Aama"
        />
      </LangContext.Provider>,
    )
    // Numeric ids are already synced — no LOCAL- prefix, just the draft mark.
    expect(screen.queryByText(/LOCAL-/)).not.toBeInTheDocument()
    expect(screen.getByText('— draft —')).toBeInTheDocument()
  })

  it('renders a draft number fallback when the document has no number and is not local', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={{ ...baseDoc, number: undefined, id: 999 }} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    // Non-local docs with no number show "— draft —"
    expect(screen.getByText('— draft —')).toBeInTheDocument()
  })

  it('renders the party name', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={baseDoc} accounts={accounts} partyName="Aama Gurung" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Aama Gurung')).toBeInTheDocument()
  })

  it('renders the narration', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={baseDoc} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Weekly sale')).toBeInTheDocument()
  })

  it('renders the item line table', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={baseDoc} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Rice')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    // Rate and amount cells include the "Rs. " prefix.
    expect(screen.getByText('Rs. 500')).toBeInTheDocument()
    expect(screen.getAllByText(/Rs\. 1,000/).length).toBeGreaterThan(0)
  })

  it('renders the full company header when optional org fields are supplied', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    const { getByAltText } = render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={baseDoc}
          accounts={accounts}
          partyName="Aama"
          orgName="Syasyah Samaj"
          orgAddress="Kathmandu"
          orgPan="123456789"
          orgContact="9800000000"
          orgEmail="info@example.com"
          orgLogo="https://example.com/logo.png"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Syasyah Samaj')).toBeInTheDocument()
    expect(screen.getByText('Kathmandu')).toBeInTheDocument()
    expect(screen.getByText('PAN: 123456789')).toBeInTheDocument()
    expect(screen.getByText('Tel: 9800000000')).toBeInTheDocument()
    expect(screen.getByText('info@example.com')).toBeInTheDocument()
    expect(getByAltText('Company logo')).toBeInTheDocument()
  })

  it('renders additive tax and withholding rows plus the TDS total', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{
            ...baseDoc,
            taxLines: [
              { id: 't1', nature: 'additive', rate: 13, amount: 130 },
              { id: 't2', nature: 'withholding', rate: 1.5, amount: 15 },
            ] as any,
          }}
          accounts={accounts}
          partyName="Aama"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Tax (13%)')).toBeInTheDocument()
    expect(screen.getByText('Rs. 130')).toBeInTheDocument()
    expect(screen.getByText('(Rs. 15)')).toBeInTheDocument()
  })

  it('renders journal lines resolved from the account list and raw ids', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{
            ...baseDoc,
            docType: 'journal-voucher',
            journalLines: [
              { id: 'j1', account: { id: 1 }, debit: 1000, credit: 0, memo: 'cash leg' },
              { id: 'j2', account: 999, debit: 0, credit: 1000, memo: '' },
            ] as any,
          }}
          accounts={accounts}
          partyName="—"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('1000 · Cash in Hand')).toBeInTheDocument()
    expect(screen.getByText('#999')).toBeInTheDocument()
    expect(screen.getByText('cash leg')).toBeInTheDocument()
  })

  it('renders contra account names and falls back to raw ids', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, docType: 'contra', fromAccount: 1, toAccount: 999 } as any}
          accounts={accounts}
          partyName=""
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('Cash in Hand')).toBeInTheDocument()
    expect(screen.getByText('#999')).toBeInTheDocument()
  })

  it('shows void and draft status badges', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    const { rerender } = render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={{ ...baseDoc, status: 'void' }} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('VOID')).toBeInTheDocument()
    rerender(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher doc={{ ...baseDoc, status: 'draft' }} accounts={accounts} partyName="Aama" />
      </LangContext.Provider>,
    )
    expect(screen.getByText('DRAFT')).toBeInTheDocument()
  })

  it('renders a document with no lines, no narration and an unknown doc type', () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, docType: 'unknown-type' as any, lines: [], narration: '' }}
          accounts={accounts}
          partyName="—"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('unknown-type')).toBeInTheDocument()
    expect(screen.queryByText('Weekly sale')).not.toBeInTheDocument()
  })

  it('upgrades a temporary local receipt to the server number once resolved', async () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    const readDoc = vi.fn().mockResolvedValue({ id: 5, number: 'INV-005' })
    const resolveLocalId = vi.fn().mockResolvedValue(5)
    getEngineMock.mockReturnValue({ readDoc, resolveLocalId })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, id: 'local-000000000042' as any, number: undefined }}
          accounts={accounts}
          partyName="Aama"
        />
      </LangContext.Provider>,
    )
    expect(await screen.findByText('INV-005')).toBeInTheDocument()
    expect(screen.getByText(/synced/)).toBeInTheDocument()
    expect(resolveLocalId).toHaveBeenCalledWith('local-000000000042')
    expect(readDoc).toHaveBeenCalledWith('documents', '5')
  })

  it('keeps the temporary badge when the local id cannot be resolved', async () => {
    apiMock.mockResolvedValue({ nepaliWordsOnPrintEnabled: false })
    const resolveLocalId = vi.fn().mockRejectedValue(new Error('offline'))
    getEngineMock.mockReturnValue({ readDoc: vi.fn(), resolveLocalId })
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <PrintVoucher
          doc={{ ...baseDoc, id: 'local-000000000043' as any, number: undefined }}
          accounts={accounts}
          partyName="Aama"
        />
      </LangContext.Provider>,
    )
    expect(screen.getByText('LOCAL-000000000043')).toBeInTheDocument()
    expect(screen.getByText(/Temporary receipt/)).toBeInTheDocument()
  })
})
