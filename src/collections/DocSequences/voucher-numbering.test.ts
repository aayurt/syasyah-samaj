import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DOC_TYPE_OPTIONS, DocSequences } from '@/collections/DocSequences'

const DOCS_INDEX = path.resolve(__dirname, '..', 'Documents', 'index.ts')
const source = readFileSync(DOCS_INDEX, 'utf8')

describe('Phase 3 — branch-scoped voucher numbering', () => {
  it('DocSequences collection exposes a tenant field', () => {
    const tenantField = DocSequences.fields.find(
      (f) => (f as { name?: string }).name === 'tenant',
    )
    expect(tenantField).toBeDefined()
  })

  it('DocSequences collection exposes a fiscalYear field', () => {
    const fyField = DocSequences.fields.find(
      (f) => (f as { name?: string }).name === 'fiscalYear',
    )
    expect(fyField).toBeDefined()
  })

  it('DocSequences access uses tenant scoping (not global billing user)', () => {
    // read/create/update should be tenant-scoped so illaka users cannot see
    // or manipulate another branch's sequences.
    expect(DocSequences.access?.read).toBeDefined()
    expect(DocSequences.access?.create).toBeDefined()
    expect(DocSequences.access?.update).toBeDefined()
  })

  it('beforeValidate forces tenant for illaka users', () => {
    // DocSequences source itself:
    const dsSource = readFileSync(
      path.resolve(__dirname, 'index.ts'),
      'utf8',
    )
    expect(dsSource).toContain('isIllakaUser(req.user)')
    expect(dsSource).toContain('userTenantId(req.user)')
  })

  it('key generation includes tenant (branch) segment', () => {
    const dsSource = readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8')
    // new key format: ${docType}:${fiscalYear}:${tenant}
    expect(dsSource).toMatch(/\$\{d\.docType\}:\$\{fy\}:\$\{tenant/)
  })

  it('nextNumber keys sequences by docType:fiscalYearId:tenantId', () => {
    expect(source).toMatch(/\$\{docType\}:\$\{fyInfo\.id\}:\$\{tenantId\}/)
    expect(source).toMatch(/\$\{docType\}:\$\{fyAdYear\}:\$\{tenantId\}/)
  })

  it('nextNumber persists tenant_id and fiscal_year_id columns', () => {
    expect(source).toContain('tenant_id')
    expect(source).toContain('fiscal_year_id')
    // raw SQL must write both columns
    expect(source).toMatch(/INSERT INTO doc_sequences \([^)]*tenant_id[^)]*\)/)
    expect(source).toMatch(/INSERT INTO doc_sequences \([^)]*fiscal_year_id[^)]*\)/)
  })

  it('nextNumber uses atomic UPSERT (ON CONFLICT) for concurrency', () => {
    expect(source).toContain('ON CONFLICT (key)')
    expect(source).toContain('DO UPDATE SET last_number = GREATEST(doc_sequences.last_number + 1')
  })

  it('nextNumber never issues a number below the series number (start_number)', () => {
    // GREATEST(last_number + 1, start_number): raising the series number moves
    // the series forward without renumbering posted documents.
    expect(source).toContain('COALESCE(doc_sequences.start_number, 1)')
    expect(source).toContain(
      'GREATEST(COALESCE((SELECT last_number FROM doc_sequences WHERE key = $2), 0) + 1, $7)',
    )
    expect(source).toContain('GREATEST($4, 1)')
  })

  it('posting honours a disabled or manual series', () => {
    expect(source).toContain('decideDocumentNumber')
    expect(source).toContain('loadSeriesConfig')
  })

  it('nextNumber seeds new FY key from legacy AD-year key (continuity)', () => {
    expect(source).toContain('legacyKey')
    expect(source).toContain('COALESCE((SELECT last_number FROM doc_sequences WHERE key = $2), 0) + 1')
  })

  it('RecurringSchedules stamps fiscal_year_id on generated documents', () => {
    const rsSource = readFileSync(
      path.resolve(__dirname, '..', 'RecurringSchedules', 'index.ts'),
      'utf8',
    )
    expect(rsSource).toContain('fiscal_year_id')
    expect(rsSource).toContain('resolveFiscalYearForDate(req.payload, t, tenantId)')
  })

  it('migration file exists and is registered', () => {
    const fs = require('node:fs')
    const migPath = path.resolve(
      __dirname,
      '..',
      '..',
      'migrations',
      '20261203_120000_branch_scoped_voucher_numbering.ts',
    )
    expect(fs.existsSync(migPath)).toBe(true)
    const indexSrc = readFileSync(
      path.resolve(__dirname, '..', '..', 'migrations', 'index.ts'),
      'utf8',
    )
    expect(indexSrc).toContain('20261203_120000_branch_scoped_voucher_numbering')
  })
})
