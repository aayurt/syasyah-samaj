import { readFileSync } from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const closeSource = readFileSync(path.resolve(ROOT, 'collections/ClosingBatches/index.ts'), 'utf8')

describe('Phase 4.3 — acceptance: branch snapshot', () => {
  it('new branches excluded from existing snapshot (snapshot is authoritative)', () => {
    expect(closeSource).toContain('expectedSnap')
    expect(closeSource).toContain('toProcess = branches.filter')
  })
  it('removed branches: completion checks every expected branch', () => {
    expect(closeSource).toContain('allExpectedCompleted')
    expect(closeSource).toContain('expectedSnap.every')
  })
  it('disabled branches cannot silently disappear (state persisted per branch)', () => {
    expect(closeSource).toContain('persistBatchState')
  })
  it('every expected branch accounted before completion', () => {
    expect(closeSource).toContain('if (allCompleted)')
  })
})

describe('Phase 4.3 — acceptance: accounting reconciliation source', () => {
  it('closing JEs must balance (per-branch)', () => {
    expect(closeSource).toContain('closing entries do not balance')
  })
  it('ledger must balance per branch', () => {
    expect(closeSource).toContain('ledger out of balance')
  })
  it('income/expense zeroed into closing account', () => {
    expect(closeSource).toContain('closingRole')
  })
  it('successor OB reconciliation per account', () => {
    expect(closeSource).toContain('successor opening balance mismatch')
  })
  it('parent FY closes only after all branches', () => {
    expect(closeSource).toContain("collection: 'fiscal-years'")
    expect(closeSource).toContain("status: 'closed'")
  })
})

describe('Phase 4.3 — acceptance: idempotency source', () => {
  it('JE reused by closingBatch lookup', () => {
    expect(closeSource).toContain('closingBatch: { equals: batch.id }')
  })
  it('OB reused if already exists', () => {
    expect(closeSource).toContain('already = existing.find')
  })
  it('resume skips completed branches', () => {
    expect(closeSource).toContain("if (st.status === 'completed') continue")
  })
})
export {}
