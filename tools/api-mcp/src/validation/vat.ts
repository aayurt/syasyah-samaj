/**
 * VAT summary — recomputed from posted transaction documents.
 *
 * Mapping decision (documented in NOTES.md): the app has no dedicated
 * output/input VAT mapping collection (AccountMappings is a chart-of-accounts
 * template). Output VAT therefore comes from posted sales invoices, reduced by
 * posted credit notes; input VAT comes from posted purchase invoices, reduced by
 * posted debit notes. Withholding taxes (nature "withholding") are taxes on the
 * document but are not VAT payable to the tax office — they are included in
 * `taxTotal` by the app, so they are reported separately in a check note.
 *
 * VAT-inclusive documents: the loader recomputes per-line VAT from the line
 * amount when the line does not carry a taxAmount, using
 * `amount − amount / (1 + rate/100)`. Line-level VAT is then compared with the
 * document's own `taxTotal` with a **0.02 per-document** tolerance (the task
 * allows 0.01 per line or 0.02 per document; 0.02/doc is documented in NOTES).
 */

import type { AccountingDataset, DateRange, DocumentRecord, VatSummaryResult } from './contract.js'
import { accountIndex, postedLines, rangeOf } from './aggregate.js'
import { isVatAccount, vatAccountDirection } from './classify.js'
import { aggregateCheck, check, emptyDatasetCheck, infoCheck, moneyCheck } from './checks.js'
import { dateInRange, round2, TOLERANCE } from './util.js'

const SALES_DOC_TYPES = new Set(['sales-invoice'])
const SALES_REDUCING_DOC_TYPES = new Set(['credit-note'])
const PURCHASE_DOC_TYPES = new Set(['purchase-invoice'])
const PURCHASE_REDUCING_DOC_TYPES = new Set(['debit-note'])

const DOC_VAT_TOLERANCE = 0.02

export function computeVatSummary(dataset: AccountingDataset, range?: DateRange): VatSummaryResult {
  const accounts = accountIndex(dataset)
  const normalised = rangeOf(range)
  const postedDocs = dataset.documents.filter(
    (doc) => doc.status === 'posted' && (!normalised.from && !normalised.to ? true : dateInRange(doc.date, normalised)),
  )

  let outputVat = 0
  let inputVat = 0
  let taxableSales = 0
  let taxablePurchases = 0
  let exemptSales = 0
  let withholdingTax = 0
  const documents: VatSummaryResult['documents'] = []
  const roundingFailures: string[] = []
  const totalFailures: string[] = []
  const unclassifiedDocTypes = new Map<string, number>()
  const counts = new Map<string, number>()

  for (const doc of postedDocs) {
    counts.set(doc.docType, (counts.get(doc.docType) ?? 0) + 1)
    const tax = round2(doc.taxTotal)
    const taxable = round2(doc.subTotal)
    let contribution = 0
    let included = true
    if (SALES_DOC_TYPES.has(doc.docType)) {
      contribution = tax
      outputVat += tax
      if (tax !== 0) taxableSales += taxable
      else if (taxable !== 0) exemptSales += taxable
    } else if (SALES_REDUCING_DOC_TYPES.has(doc.docType)) {
      contribution = -tax
      outputVat -= tax
      if (tax !== 0) taxableSales -= taxable
      else if (taxable !== 0) exemptSales -= taxable
    } else if (PURCHASE_DOC_TYPES.has(doc.docType)) {
      contribution = tax
      inputVat += tax
      if (tax !== 0) taxablePurchases += taxable
    } else if (PURCHASE_REDUCING_DOC_TYPES.has(doc.docType)) {
      contribution = -tax
      inputVat -= tax
      if (tax !== 0) taxablePurchases -= taxable
    } else {
      included = false
      if (tax !== 0) unclassifiedDocTypes.set(doc.docType, (unclassifiedDocTypes.get(doc.docType) ?? 0) + 1)
    }
    if (!included) continue

    if (hasWithholding(doc)) withholdingTax += tax

    const lineTaxSum = round2(doc.lines.reduce((total, line) => total + line.taxAmount, 0))
    if (doc.lines.length > 0 && Math.abs(lineTaxSum - tax) > DOC_VAT_TOLERANCE) {
      roundingFailures.push(
        `${doc.docType} ${doc.id}: line VAT ${lineTaxSum} vs document taxTotal ${tax} (Δ ${round2(lineTaxSum - tax)})`,
      )
    }
    if (!hasWithholding(doc)) {
      const expectedTotal = round2(doc.subTotal + tax)
      if (Math.abs(doc.total - expectedTotal) > DOC_VAT_TOLERANCE) {
        totalFailures.push(
          `${doc.docType} ${doc.id}: grossTotal ${doc.total} vs netTotal+VAT ${expectedTotal} (Δ ${round2(doc.total - expectedTotal)})`,
        )
      }
    }
    documents.push({ id: doc.id, docType: doc.docType, taxAmount: round2(contribution), taxableAmount: round2(taxable) })
  }

  outputVat = round2(outputVat)
  inputVat = round2(inputVat)
  const netPayable = round2(outputVat - inputVat)
  taxableSales = round2(taxableSales)
  taxablePurchases = round2(taxablePurchases)
  exemptSales = round2(exemptSales)

  // Ledger-side independent cross-check: net credit movement on VAT accounts.
  const vatAccountIds = new Set(dataset.accounts.filter((account) => isVatAccount(account)).map((account) => account.id))
  const rangeLines = postedLines(dataset, range).filter((line) => vatAccountIds.has(line.accountId))
  let ledgerNetCredit = 0
  let outputLedgerCredit = 0
  let inputLedgerDebit = 0
  for (const line of rangeLines) {
    const account = accounts.get(line.accountId)
    const netCredit = round2(line.credit - line.debit)
    ledgerNetCredit += netCredit
    if (account) {
      const direction = vatAccountDirection(account)
      if (direction === 'input') inputLedgerDebit += line.debit - line.credit
      else outputLedgerCredit += line.credit - line.debit
    }
  }
  ledgerNetCredit = round2(ledgerNetCredit)
  outputLedgerCredit = round2(outputLedgerCredit)
  inputLedgerDebit = round2(inputLedgerDebit)

  const unclassifiedList = [...unclassifiedDocTypes.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([docType, count]) => `${docType} (${count} doc(s))`)
  const countSummary = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([docType, count]) => `${docType}:${count}`)
    .join(', ')

  const checks = []
  checks.push(
    aggregateCheck('VAT-LINE-ROUNDING', roundingFailures, {
      severity: 'medium',
      note: `Sum of per-line VAT must agree with the document taxTotal within ${DOC_VAT_TOLERANCE} per document (rounding tolerance).`,
      failMessage: 'Documents whose line-level VAT disagrees with taxTotal',
    }),
  )
  checks.push(
    aggregateCheck('VAT-DOC-TOTALS', totalFailures, {
      severity: 'medium',
      note: 'Document grossTotal must equal netTotal + taxTotal within the rounding tolerance (withholding documents are excluded because the app nets withheld tax out of grossTotal).',
      failMessage: 'Documents whose totals do not add up',
    }),
  )
  checks.push(
    moneyCheck(
      'VAT-LEDGER-RECONCILE',
      netPayable,
      ledgerNetCredit,
      TOLERANCE,
      'low',
      'Net payable from documents vs net credit movement on VAT-named accounts in the ledger. The mapping is name-based because the app has no explicit output/input VAT account mapping; a mismatch means documents and journal postings disagree or the tax account is not named VAT.',
    ),
  )
  checks.push(
    aggregateCheck('VAT-UNCLASSIFIED-DOC-TYPES', unclassifiedList, {
      severity: 'low',
      note: 'Posted documents with VAT but whose docType is not one of sales-invoice / credit-note / purchase-invoice / debit-note; they are excluded from output/input VAT.',
      failMessage: 'Documents with tax in unknown document types',
    }),
  )
  checks.push(
    check('VAT-DOCUMENT-BASIS', true, {
      severity: 'info',
      note: `VAT is computed from ${postedDocs.length} posted document(s)${countSummary ? ` (${countSummary})` : ''}${normalised.from || normalised.to ? ` in ${normalised.from ?? '…'} → ${normalised.to ?? '…'}` : ''}; output VAT − input VAT = net payable.`,
      actual: { outputVat, inputVat, netPayable, taxableSales, taxablePurchases, exemptSales, ledgerNetCredit },
    }),
  )
  if (withholdingTax !== 0) {
    checks.push(
      infoCheck(
        'VAT-WITHHOLDING-PRESENT',
        'Some posted documents carry withholding-nature tax. It is included in taxTotal but is not VAT payable to the tax office; the withholding component is reported here for transparency (exact split requires the document taxLines, which the dataset normaliser keeps only as a flag).',
        round2(withholdingTax),
      ),
    )
  }
  if (vatAccountIds.size === 0) {
    checks.push(
      check('VAT-ACCOUNT-MAPPING', postedDocs.length === 0, {
        expected: 'at least one VAT-named gl account',
        actual: 0,
        severity: 'low',
        note: 'No account name/code contains "VAT"; the ledger reconciliation is therefore zero. This is expected on charts that post tax to a differently named account.',
      }),
    )
  }
  if (postedDocs.length === 0) {
    checks.push(emptyDatasetCheck('VAT', 'No posted documents were loaded for this tenant/range.'))
  }

  return {
    outputVat,
    inputVat,
    netPayable,
    taxableSales,
    taxablePurchases,
    exemptSales,
    documents,
    checks,
  }
}

function hasWithholding(doc: DocumentRecord): boolean {
  return (doc as DocumentRecord & { _hasWithholding?: boolean })._hasWithholding === true
}
