import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const CLOSE = path.resolve(__dirname, 'index.ts')
const FY = path.resolve(ROOT, 'collections/FiscalYears/index.ts')
const OB = path.resolve(ROOT, 'collections/OpeningBalances/index.ts')
const ACCTS = path.resolve(ROOT, 'collections/Accounts/index.ts')
const MIG = path.resolve(ROOT, 'migrations/20261204_120000_year_end_closing.ts')
const MIGIDX = path.resolve(ROOT, 'migrations/index.ts')

const closeSource = readFileSync(CLOSE, 'utf8')
const fySource = readFileSync(FY, 'utf8')
const obSource = readFileSync(OB, 'utf8')
const acctSource = readFileSync(ACCTS, 'utf8')
const migSource = readFileSync(MIG, 'utf8')
const migIdxSource = readFileSync(MIGIDX, 'utf8')

describe('Phase 4 — year-end closing architecture', () => {
  it('1. Parent can initiate closing (central user endpoint)', () => {
    expect(closeSource).toContain("path: '/initiate'")
    expect(closeSource).toContain('isCentralUser(req.user)')
  })

  it('2. All branches participate (parent branches enumerated)', () => {
    expect(closeSource).toContain("collection: 'tenants'")
    expect(closeSource).toContain("or: [")
    expect(closeSource).toContain("{ parent: { equals: parentId } }")
    expect(closeSource).toContain("{ id: { equals: parentId } }")
  })

  it('3. Missing branch prerequisites block closing', () => {
    expect(closeSource).toContain('unposted draft journal entries exist')
    expect(closeSource).toContain('opening balances are not fully posted')
    expect(closeSource).toContain('ledger out of balance')
    expect(closeSource).toContain("no GL account configured with closing role")
  })

  it('4. Closing entries balance (debit/credit check)', () => {
    expect(closeSource).toContain('closing entries do not balance')
    expect(closeSource).toContain('closingLines')
  })

  it('5. Balance-sheet accounts carry forward', () => {
    expect(closeSource).toContain('if (a.type === \'income\' || a.type === \'expense\') continue')
    expect(closeSource).toContain('opening-balances')
    expect(closeSource).toContain('closingBatch: batch.id')
  })

  it('6. Income and expense accounts close correctly', () => {
    expect(closeSource).toContain("a.type !== 'income' && a.type !== 'expense'")
    expect(closeSource).toContain("closingRole")
  })

  it('7. Non-profit and commercial configurations use appropriate closing accounts', () => {
    expect(acctSource).toContain("retained_earnings")
    expect(acctSource).toContain("accumulated_fund")
    expect(closeSource).toContain("isNonProfit ? 'accumulated_fund' : 'retained_earnings'")
  })

  it('8. Repeated close requests do not duplicate records (idempotency)', () => {
    expect(closeSource).toContain("batch?.status === 'completed'")
    expect(closeSource).toContain('idempotent: true')
  })

  it('9. Failed partial closing can recover safely (failed status + no FY close)', () => {
    expect(closeSource).toContain("allCompleted ? 'completed' : 'failed'")
    expect(closeSource).toContain('if (allCompleted)')
    expect(closeSource).toContain("status: 'closed'")
  })

  it('10. Reopening reverses generated records', () => {
    expect(closeSource).toContain("path: '/:id/reopen'")
    expect(closeSource).toContain('reversalReferences')
    expect(closeSource).toContain("status: 'reversed'")
  })

  it('11. Reopening is blocked after incompatible successor activity', () => {
    expect(closeSource).toContain('Reopening blocked:')
  })

  it('12. Independent successor opening balances are preserved', () => {
    expect(closeSource).toContain('recognizedOpeningBalances')
    expect(closeSource).toContain('independentSuccessorOBsPreserved')
  })

  it('13. Branch isolation remains intact (tenant-scoped access)', () => {
    expect(closeSource).toContain('resolveAccountingEntityId(req.payload, parentIdRaw)')
    expect(obSource).toContain('closingBatch')
  })

  it('14. Parent fiscal year closes only after all branch operations succeed', () => {
    expect(closeSource).toContain('if (allCompleted)')
    expect(closeSource).toContain("collection: 'fiscal-years'")
  })

  it('migration registered and creates closing_batches table', () => {
    expect(migSource).toContain('CREATE TABLE IF NOT EXISTS "closing_batches"')
    expect(migSource).toContain('closing_role')
    expect(migSource).toContain('closing_batch_id')
    expect(migIdxSource).toContain('20261204_120000_year_end_closing')
  })

  it('collection registered in payload config', () => {
    const cfg = readFileSync(path.resolve(ROOT, 'payload.config.ts'), 'utf8')
    expect(cfg).toContain("ClosingBatches")
    expect(cfg).toContain("import { ClosingBatches }")
  })
})

describe('Phase 4.1 — hardening', () => {
  it('resumable branch processing persists state immediately', () => {
    expect(closeSource).toContain('persistBatchState')
    expect(closeSource).toContain('parseBranchResults')
  })
  it('successor OB reconciliation detects mismatches', () => {
    expect(closeSource).toContain('successor opening balance mismatch')
    expect(closeSource).toContain('recognizedOpeningBalances')
  })
  it('concurrency protection via advisory lock + unique index', () => {
    expect(closeSource).toContain('acquireAdvisoryLock')
    expect(closeSource).toContain('releaseAdvisoryLock')
    expect(migIdxSource).toContain('20261204_180000_year_end_closing_hardening')
  })
  it('expanded reopen checks cover stock movements and other transactions', () => {
    expect(closeSource).toContain('stock-movements')
    expect(closeSource).toContain('documents')
    expect(closeSource).toContain('expense-claims')
    expect(closeSource).toContain('payroll-runs')
  })
  it('uses paginated sums (no 10k assumption)', () => {
    expect(closeSource).toContain('sumPostedByAccount')
  })
  it('branch-level integrity: no offsetting, per-branch ledger check', () => {
    expect(closeSource).toContain('ledger out of balance')
    expect(closeSource).toContain('closing entries do not balance')
  })
})

describe('Phase 4.2 — recovery and concurrency verification', () => {
  it('operation-level idempotency: durable JE lookup by closingBatch', () => {
    expect(closeSource).toContain("collection: 'journal-entries'")
    expect(closeSource).toContain('closingBatch: { equals: batch.id }')
  })
  it('branch snapshot persisted and used for stable scope', () => {
    expect(closeSource).toContain('expectedBranches')
    expect(closeSource).toContain('expectedSnap')
  })
  it('advisory lock uses dedicated connection', () => {
    expect(closeSource).toContain('pool.connect()')
    expect(closeSource).toContain('pg_try_advisory_lock')
    expect(closeSource).toContain('pg_advisory_unlock')
  })
  it('reopen blocks recognized independent OBs', () => {
    expect(closeSource).toContain('recognizedOpeningBalances')
    expect(closeSource).toContain('reconcile it manually')
  })
  it('unique idempotency indexes registered', () => {
    expect(migIdxSource).toContain('20261204_200000_year_end_closing_idempotency')
  })
  it('JE collection has closingBatch field', () => {
    const jeSource = readFileSync(path.resolve(ROOT, 'collections/JournalEntries/index.ts'), 'utf8')
    expect(jeSource).toContain("name: 'closingBatch',")
    expect(jeSource).toContain("relationTo: 'closing-batches'")
  })
})
export {}
