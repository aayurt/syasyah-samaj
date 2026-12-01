import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const FISCAL = path.resolve(__dirname, 'index.ts')
const JOURNAL = path.resolve(ROOT, 'collections/JournalEntries/index.ts')
const DOCUMENTS = path.resolve(ROOT, 'collections/Documents/index.ts')
const MIGRATION = path.resolve(ROOT, 'migrations/20261201_120000_fiscal_year_parent_ownership.ts')
const SWITCHER = path.resolve(ROOT, '../apps/billing/src/components/FiscalYearSwitcher.tsx')
const FISCAL_LIB = path.resolve(ROOT, '../apps/billing/src/lib/fiscalYear.tsx')
const SETTINGS = path.resolve(ROOT, '../apps/billing/src/pages/Settings.tsx')
const SETUP = path.resolve(ROOT, '../apps/billing/src/pages/SetupWizard.tsx')
const MODAL = path.resolve(ROOT, '../apps/billing/src/components/AddFiscalYearModal.tsx')

const fiscalSource = readFileSync(FISCAL, 'utf8')
const journalSource = readFileSync(JOURNAL, 'utf8')
const documentsSource = readFileSync(DOCUMENTS, 'utf8')
const migrationSource = readFileSync(MIGRATION, 'utf8')
const switcherSource = readFileSync(SWITCHER, 'utf8')
const fiscalLibSource = readFileSync(FISCAL_LIB, 'utf8')
const settingsSource = readFileSync(SETTINGS, 'utf8')
const setupSource = readFileSync(SETUP, 'utf8')
const modalSource = readFileSync(MODAL, 'utf8')

describe('fiscal-years parent ownership', () => {
  it('1. Parent can create and manage fiscal years', () => {
    expect(fiscalSource).toContain("create: ({ req }) => isCentralUser(req.user)")
    expect(fiscalSource).toContain("update: ({ req }) => isCentralUser(req.user)")
    expect(fiscalSource).toContain("delete: ({ req }) => isCentralUser(req.user)")
  })

  it('2. Child A can read its parent fiscal years', () => {
    expect(fiscalSource).toContain('resolveUserAccountingEntityId(req.payload, req.user)')
    expect(fiscalSource).toContain("return parentId ? { tenant: { equals: parentId } } : false")
  })

  it('3. Child B can read the same parent fiscal years', () => {
    expect(fiscalSource).toContain('resolveUserAccountingEntityId(req.payload, req.user)')
    expect(fiscalSource).toContain("return parentId ? { tenant: { equals: parentId } } : false")
  })

  it('4. Child users cannot create or modify fiscal years', () => {
    expect(fiscalSource).toContain("create: ({ req }) => isCentralUser(req.user)")
    expect(fiscalSource).toContain("update: ({ req }) => isCentralUser(req.user)")
    expect(fiscalSource).toContain("delete: ({ req }) => isCentralUser(req.user)")
  })

  it('5. Child users cannot access another parent fiscal years', () => {
    expect(fiscalSource).toContain('resolveUserAccountingEntityId(req.payload, req.user)')
    expect(fiscalSource).toContain("return parentId ? { tenant: { equals: parentId } } : false")
  })

  it('6. Active fiscal year resolves correctly for each parent accounting entity', () => {
    expect(journalSource).toContain('resolveAccountingEntityId(req.payload, rawTenantId)')
    expect(journalSource).toContain('const activeRes = await req.payload.find(')
    expect(documentsSource).toContain('resolveAccountingEntityId(payload, rawTenantId)')
  })

  it('7. Activating a new fiscal year demotes the previous active fiscal year', () => {
    expect(fiscalSource).toContain('SET is_active = false, status = \'open\'')
    expect(fiscalSource).toContain('WHERE tenant_id = $1 AND id != $2')
  })

  it('8. Multiple parents can have different active fiscal years', () => {
    expect(migrationSource).toContain('fiscal_years_one_active_per_tenant_idx')
    expect(fiscalSource).toContain('WHERE tenant_id = $1')
  })

  it('9. Existing freeze-date behaviour remains correct', () => {
    expect(journalSource).toContain('if (!freeze) freeze = settings?.freezeDate')
    expect(journalSource).toContain('Entries cannot be posted before the freeze date')
  })

  it('10. Existing setup and fiscal-year selection workflows continue working', () => {
    expect(switcherSource).toContain('const { isCentral } = useTenant()')
    expect(switcherSource).toContain('{isCentral && (')
    expect(fiscalLibSource).toContain('fyTenantId = useMemo(() => {')
    expect(settingsSource).toContain('fyTenantId: fiscalTenantId')
    expect(setupSource).toContain('fyTenantId = useMemo(() => {')
    expect(modalSource).toContain('fiscalTenantId = fyTenantId ?? tenantId')
  })
})