# 08 — COA Regression Protection Plan

Status: read-only audit artifact (Phase 5.3 COA architecture audit)
Goal: prevent the defects in `04-problem-risk-register.md` from recurring, and prove the COA
invariants that the consolidated reporting stack (5.2.x / 5.3.1 / 5.3.2) depends on.

Layers, cheapest first:

1. **Unit invariants** (pure functions, no DB) — fast, run on every save.
2. **DB constraints/indexes** — the only layer that survives `overrideAccess` seeds, migrations
   and scripts.
3. **Payload integration suites** — hooks + real Postgres, but fixture-destructive; run only in
   an isolated environment.
4. **Read-only SQL audits** — run after any migration, seed or data repair; also used as
   production smoke checks.

Do **not** run `*.integration.test.ts` suites against a database that holds data you care about:
they bootstrap Payload and purge their own fixtures (`jest.integration.config.cjs` header).

---

## 1. Existing coverage inventory

Run with:

- Unit: `node_modules/.bin/jest --config jest.config.cjs`
- Integration: `NODE_OPTIONS=--experimental-vm-modules node_modules/.bin/jest --config jest.integration.config.cjs --forceExit`

| Layer | Suite | What it already protects | Gaps relevant to this audit |
|---|---|---|---|
| Unit | `src/utilities/statementClassification.test.ts` | 16-section taxonomy, `SECTION_META` completeness, contra/equity detection, closing-role→section mapping, section-vs-statement validation, canonical template seeding, classification precedence | no test for "explicit section wins over wrong template section" (COA-008); no null-section-reporting test |
| Unit | `src/utilities/contraClassificationCorrection.test.ts` | contra_income / contra_cost_of_sales / contra_asset correction, no-op and "never overwrite admin choice" | no test that a contra row in a non-contra section is rejected/warned (COA-007 class) |
| Unit | `src/utilities/accountingValidation.test.ts` | ACCT-001/002/003/004/005/006/007/009/010/011/013, opening batch validation | **no ACCT-009 test with string-typed `tenant`** (COA-006) |
| Unit | `src/utilities/accountIntegrity.test.ts` (18 its) | reference collection, deletability, protected-field updates, system accounts | **no test that `statementSection`/`closingRole` are (or deliberately are not) protected after activity** (COA-011) |
| Unit | `src/utilities/tenantIntegrity.test.ts` | `assertAccountsBelongToTenant` existence + same-tenant checks | no cross-tenant *parent* link test (COA-004) |
| Unit | `src/utilities/tenantScope.test.ts` | `assignTenant` hard-scoping, no tenant moves | no AccountGroups update/delete access test (COA-005) |
| Unit | `src/collections/Accounts/index.test.ts` (54 lines) | minimal import/parse helpers | no clone-from-parent tests (COA-010), no cross-tenant parent test |
| Unit | `src/collections/ClosingBatches/year-end-closing.test.ts` | 14 architecture expectations (mostly mocked) | mocked only; real behaviour is in the PG/acceptance suites |
| Unit | `src/collections/JournalEntries/fiscal-year-persistence.test.ts` | FY stamped on JE from date | no posting-eligibility test (COA-002) |
| Unit | `src/collections/Documents/posting-rules.test.ts` | voucher posting rules | no inactive/non-posting account rejection (COA-002) |
| Missing | **`src/utilities/accountMappingValidation.test.ts`** | — | `computeMappingValidation`/`isMappingActivatable` have **no unit tests**, so COA-012's missing template-tenant rule would not be caught |
| Integration (PG) | `src/utilities/phase531Classification.integration.test.ts` | classification columns, backfill context flag, mapping revalidation | no fixture for cross-tenant parents, no null-template-section activation case |
| Integration | `src/utilities/consolidated-statements.integration.test.ts` | consolidated P&L/BS, consolidation policy, central-only endpoints | no negative test for "unclassified template → invalid mapping", normalBalance-vs-section divergence |
| Integration | `src/utilities/consolidated-trial-balance.integration.test.ts` | consolidated TB scope, sums, mapping validity | mapping validity here is weaker than activation policy (`consolidatedTrialBalance.ts:211`) — no test for section/contra mismatch |
| Integration | `src/utilities/consolidated-tb-reconciliation.integration.test.ts` | TB↔FS mid-year reconciliation | no opening-balance provenance fixture (COA-003) |
| Integration | `src/utilities/balance-sheet-endpoint.integration.test.ts` | legacy BS endpoint incl. OBs | no "posted OB without JE" case |
| Integration | `src/utilities/balance-sheet-provenance.integration.test.ts` | OB→JE provenance | does not assert the `posted_to_journal=true, JE=null` failure mode |
| Integration | `src/utilities/fiscal-boundary.integration.test.ts` | FY boundaries in reports | no parent-owned FY vs branch query case |
| Integration | `src/utilities/http-e2e.integration.test.ts` | end-to-end HTTP flows | no COA/Access/E2E for AccountGroups PATCH/DELETE (COA-005) |
| Integration | `src/collections/ClosingBatches/year-end-closing.pg.integration.test.ts`, `year-end-closing.acceptance.test.ts` (12 its) | sequential branch closing, snapshot, recovery, branch isolation | closing account must exist — currently impossible in real data (COA-001); add readiness-lock test |
| Migration | `src/migrations/phase531Classification.pg.integration.test.ts` | additive migration application | no idempotent re-run assertion for backfills |

---

## 2. Invariants to protect (I-01 … I-20)

Each invariant should be asserted at the lowest feasible layer; ★ marks invariants that today
have **no** coverage.

**Isolation / ownership**

- **I-01 ★** Every `gl-accounts.parent` is in the same `tenant` as the child (active data today
  violates this 22×). Enforce: validation error + DB trigger/check (COA-004), unit test,
  integration test, audit SQL Q1.
- **I-02** No account may be its own parent and no parent cycle may exist. Exists:
  `Accounts/index.ts:108-111`; add cycle test (depth 2+).
- **I-03** `account-groups` update/delete must be tenant-filtered for illaka roles; global
  (tenant-null) groups must be super-admin-only. ★ Tests: unit access matrix, HTTP E2E
  (COA-005).
- **I-04** `assignTenant` never moves an existing row to another tenant; create requires an
  explicit tenant for central users. Covered by `tenantScope.test.ts`; extend to
  `account-groups`, `coa-template-accounts`.

**Fiscal year (parent-owned)**

- **I-05** Fiscal years are owned by the parent accounting entity; branch users read the parent
  calendar but cannot manage it (`src/collections/FiscalYears/index.ts:58-70`, `:137-141`).
- **I-06** Exactly one active FY per tenant; activating one deactivates the rest
  (`FiscalYears/index.ts:158-180`).
- **I-07** A closed FY rejects JE create/update (closed-FY guard in
  `src/collections/JournalEntries/index.ts`). ★ Add regression for the "closed FY + new JE via
  Documents posting" path.

**GL immutability**

- **I-08** Posted JEs are immutable (beforeChange guard `JournalEntries/index.ts:1176+`);
  void/reopen are the only transitions. Covered indirectly; add explicit attempt tests (patch
  lines, delete, change tenant/FY/date on posted).
- **I-09** An account with activity cannot change identity fields; deletion is blocked by
  references and children (`accountIntegrity.ts:213-294`, `accountingValidation.ts:215-243`).
  Covered by `accountIntegrity.test.ts`; add `statementSection`/`closingRole` policy test
  (COA-011).
- **I-10 ★** No posted journal line may reference an account with `active=false`,
  `status!=='active'`, or `postingAllowed=false` (COA-002). Enforce in
  `journalValidation.ts`/JE hooks; unit + DB audit Q4.

**Mappings + compatibility**

- **I-11** A mapping is activatable only when: same-parent tenant scope, source/template type
  match, financial statement compatible, currency compatible, template active, section resolved
  and compatible, contra flag compatible (`accountMappingValidation.ts:67-78` + COA-012 fix).
  ★ Add unit tests for the whole matrix incl. null-tolerance rules.
- **I-12 ★** An active mapping's source account cannot be reassigned or deleted without
  invalidating/deactivating the mapping (revalidation exists via
  `revalidateMappingsForAccount`, `Accounts/index.ts:1151-1157`; no test asserts the active
  mapping becomes non-activatable).
- **I-13** Consolidated TB marks a mapping invalid unless type+FS+currency+template-active pass
  (`consolidatedTrialBalance.ts:211`); consolidated FS additionally requires activatability and
  `template.active !== false` (`consolidatedFinancialStatements.ts:756`). Align these two
  policies or add a test documenting the difference.

**statementSection / classification**

- **I-14** `statementSection` ⇒ compatible `financialStatement` (or null), enforced by
  `validateSectionForStatement` on gl-accounts (`Accounts/index.ts:1143-1148`) and templates
  (`CoaTemplateAccounts/index.ts:98`). Add template+account unit cases.
- **I-15** Each section's `SECTION_META.normalBalance` is the only sign authority for consolidated
  statements; a chart row whose `normalBalance` disagrees is a *data* defect, not a report
  defect (COA-007). Add a test that fixes a deliberately wrong `normalBalance` and asserts the
  consolidated statements do **not** change while the legacy endpoint does.
- **I-16 ★** Rows without a resolvable section are reported as `unclassified`, excluded from
  totals and force `reconciled=false` (`consolidatedFinancialStatements.ts:1180`, `:1260`,
  `:1310`). Covered only implicitly; add fixture with one unclassified account.
- **I-17 ★** Contra sections net correctly: `contra_income` reduces income,
  `contra_cost_of_sales` reduces cost of sales, `contra_asset` reduces assets
  (`consolidatedFinancialStatements.ts:1149-1153`, `:1217-1220`). Add sign tests with both debit
  and credit movements.

**Closing role**

- **I-18 ★** Every commercial entity has exactly one active `retained_earnings` equity account
  and every non-profit exactly one `accumulated_fund` account, with the expected section
  (`equity_retained_earnings` / `equity_accumulated_fund`), `postingAllowed=true`, same tenant
  (`closingReadiness.ts:124-271`). Add readiness test fixtures for commercial + non-profit, and
  for duplicate/missing role (COA-001).
- **I-19 ★** Closing-account `closingRole` is frozen once a closing batch posted to it
  (`closingReadiness.ts:450-473` resolves fail-closed; currently
  `resolveClosingAccountForEntity` can silently switch accounts if a role moves — protect it).

**Opening balances**

- **I-20 ★** `posted_to_journal=true` ⇒ `postedJournalEntry` exists and is `status='posted'`;
  a posted OB contributes exactly once to reports (COA-003). Enforce in
  `OpeningBalances` beforeChange + a DB audit query; add fixture for the failure mode.

---

## 3. Test plan by area (additions, not rewrites)

### 3.1 Parent/branch isolation
- Unit (`tenantScope.test.ts`, new `accountGroupsAccess.test.ts`): illaka may read own+
  global groups but PATCH/DELETE only own; central unrestricted (documented); viewer read-only.
- Unit (`tenantIntegrity.test.ts`): parent/child same tenant (string vs numeric id normalised).
- Integration (`http-e2e.integration.test.ts` or new `coa-isolation.e2e.test.ts`): illaka PATCH
  another tenant's group → 403/not-found; PATCH own → 200.
- Audit: Q1/Q2.

### 3.2 Parent-owned fiscal year
- Unit (`FiscalYears/index.test.ts`): branch user create/update/delete FY denied; parent
  user allowed; activation uniqueness.
- Integration (`fiscal-boundary.integration.test.ts`): branch JE posted with parent-owned FY;
  consolidated scope selects the same calendar; closing a parent FY blocks branch-only paths
  that bypass the guard.

### 3.3 GL immutability
- Integration (new `journal-immutability.integration.test.ts`): PATCH/DELETE posted JE → error;
  reopen/void transitions; attempt to change `tenant`, `fiscalYear`, `date`, `lines`.
- Unit (`accountIntegrity.test.ts`): add `statementSection`/`closingRole` cases once policy is
  chosen (COA-011): classification editable-with-audit when no activity; blocked when a closing
  JE exists for a closing-role account.
- Audit: Q3 (approved-but-editable rows).

### 3.4 Mappings + compatibility
- **New** `src/utilities/accountMappingValidation.test.ts` (missing today): every flag
  (`typeOk/fsOk/currOk/tmplActive/nbOk/postingOk/sectionOk/contraOk/legacyTypeTolerated/
  classificationUnresolved`), `isMappingActivatable` truth table, `mappingActivationError`
  messages, null-tolerance, and the new template-tenant-scope rule (COA-012).
- Integration (`account-mappings.validation.integration.test.ts`, existing): activating a mapping
  to a wrong-tenant template rejected; activating an unclassified template rejected (COA-008);
  source account reparent/type change invalidates the mapping (COA-012).
- UI/API: `AccountMappings.tsx` create path — branch active + branch source must produce a
  `parentTenant`-correct body (COA-009). Add a component test or E2E.

### 3.5 statementSection / classification
- Unit: `statementClassification.test.ts` — add "explicit section wins over wrong template
  section", null/unknown section tolerance, template-section-vs-name precedence.
- Integration (`phase531Classification.integration.test.ts`): backfill is idempotent (run twice →
  same result), never touches protected fields, and resolves the same sections as the classifier
  (COA-013). Add fixtures from tenants 3/10/11 shapes (contra income, contra cost).
- Enforcement: add a one-off audit Q5 to the release gate.

### 3.6 closing-role validation
- Unit (`closingReadiness` — add `src/utilities/closingReadiness.test.ts` if absent; currently
  none): missing role, duplicate roles, wrong section, non-equity account, inactive,
  `postingAllowed=false`, tenant mismatch, commercial vs non-profit expectations
  (`closingReadiness.ts:21-42`, `:124-271`).
- Integration (`year-end-closing.acceptance.test.ts`): closing blocked when the role account is
  missing (today's data), succeeds after seeding ready accounts; reopening preserves successor
  OBs.
- Audit: Q6.

### 3.7 Opening-balance provenance
- Integration (`balance-sheet-provenance.integration.test.ts`): create OB with
  `posted_to_journal=true` but no JE → validation error (after fix) and, pre-fix, report warning
  + `reconciled=false`. Add the exact 6-row shape from COA-003.
- Unit (`accountingValidation.test.ts`): `validateOpeningBatch` rejects non-posting accounts
  (already covered) and provenance mismatch (new).
- Audit: Q7.

### 3.8 Trial balance + consolidated reporting
- Integration (`consolidated-trial-balance.integration.test.ts`): parent + branch scope, branch
  allow-list rejection, opening balances per FY/tenant, mapping validity, `reconciled`.
- Integration (`consolidated-statements.integration.test.ts`): P&L sections and totals
  (`income − contra_income`, `cost_of_sales − contra_cost_of_sales`, other income/expense),
  BS totals (`currentAssets = current_asset − contra_asset`, `assets = liabilities + equity`),
  unclassified exclusion (I-16), wrong-normalBalance invariance (I-15), and the reconciliation
  indicator (`reconciled = balanced && no warnings && no unclassified`).
- Integration (`consolidated-tb-reconciliation.integration.test.ts`): mid-year OB batch
  reconciliation; assert the two engines agree on the same chart (the COA-007 divergence must
  not reappear in consolidated output).

### 3.9 Legacy BS/P&L (still used by UI)
- Integration (`balance-sheet-endpoint.integration.test.ts`): normalBalance-based sign; add a
  case with an income account whose `normalBalance='debit'` to freeze the current (defective)
  behaviour and fail once fixed deliberately (COA-007), so the fix is a conscious decision.
- New `src/utilities/legacy-reports-parity.integration.test.ts` (proposal): compare legacy and
  consolidated net profit on a well-formed chart (post-fix they must agree); on the current
  tenant-10/11 shape they disagree — the test should be marked `it.failing` until repaired.

### 3.10 Voucher workflows
- Unit (`Documents/posting-rules.test.ts`): posting rules; add posting-eligibility rejection
  (`postingAllowed`, `active`, `status`) for purchase/sales/payment vouchers (COA-002).
- Integration (`http-e2e.integration.test.ts`): voucher → JE → TB/consolidated; void/reopen
  through the voucher endpoints; ensure no line lands on control/heading accounts.
- Daybook (`JournalEntries/index.ts:680+`): assert cash/bank/daybook grouping uses the same
  account-class semantics as reports.

---

## 4. Read-only SQL audit pack

Run on a restored copy (or a read replica) after every migration/seed/repair. All queries are
SELECT-only and were executed against the audit DB.

```sql
-- Q1 cross-tenant parent links (invariant I-01; expect 0)
SELECT a.id, a.tenant_id, a.code, p.id AS parent_id, p.tenant_id AS parent_tenant
FROM gl_accounts a JOIN gl_accounts p ON p.id = a.parent_id
WHERE a.tenant_id IS DISTINCT FROM p.tenant_id;

-- Q2 group ownership/anomalies (I-03)
SELECT tenant_id, count(*) FROM account_groups GROUP BY 1 ORDER BY 1;
SELECT code, count(*) FROM account_groups GROUP BY code HAVING count(*) > 1 ORDER BY 2 DESC;

-- Q3 protection drift (I-09): accounts with activity that changed identity since creation
SELECT a.id, a.tenant_id, a.code, a.type, a.normal_balance, a.statement_section
FROM gl_accounts a
WHERE EXISTS (SELECT 1 FROM journal_entries_lines l JOIN journal_entries je ON je.id=l._parent_id
              WHERE l.account_id=a.id AND je.status='posted');

-- Q4 postings on ineligible accounts (I-10; expect 0)
SELECT a.id, a.tenant_id, a.code, a.name, count(l.id) AS posted_lines
FROM gl_accounts a
JOIN journal_entries_lines l ON l.account_id = a.id
JOIN journal_entries je ON je.id = l._parent_id AND je.status = 'posted'
WHERE a.active = false OR a.status <> 'active' OR a.posting_allowed = false
GROUP BY 1,2,3,4;

-- Q5 classification completeness (I-14..I-16)
SELECT tenant_id,
       count(*) FILTER (WHERE statement_section IS NULL) AS null_section,
       count(*) FILTER (WHERE financial_statement IS NULL) AS null_fs
FROM gl_accounts GROUP BY 1 ORDER BY 1;
SELECT tenant_id, count(*) FILTER (WHERE statement_section IS NULL) AS null_template_sections
FROM coa_template_accounts GROUP BY 1 ORDER BY 1;

-- Q5b normalBalance vs section taxonomy (legacy-report risk, COA-007)
SELECT tenant_id, count(*) FILTER (WHERE
  (statement_section IN ('contra_asset','contra_cost_of_sales') AND normal_balance::text <> 'credit')
  OR (statement_section = 'contra_income' AND normal_balance::text <> 'debit')
  OR (statement_section IN ('current_asset','non_current_asset','equity_capital',
       'equity_retained_earnings','equity_accumulated_fund','equity_other','income',
       'cost_of_sales','operating_expense','other_income','other_expense',
       'current_liability','non_current_liability')
      AND normal_balance::text <> CASE WHEN statement_section IN
        ('current_asset','non_current_asset','cost_of_sales','operating_expense','other_expense')
        THEN 'debit' ELSE 'credit' END)) AS conflicts
FROM gl_accounts GROUP BY 1 HAVING count(*) > 0 ORDER BY 1;

-- Q6 closing-role readiness (I-18; expect exactly 1 per entity class)
SELECT t.id AS tenant_id, t.is_non_profit, a.closing_role, count(*) AS accounts
FROM tenants t LEFT JOIN gl_accounts a
  ON a.tenant_id = t.id AND a.closing_role <> 'none'
GROUP BY 1,2,3 ORDER BY 1;

-- Q7 opening-balance provenance (I-20; expect 0)
SELECT id, tenant_id, account_id, fiscal_year_id, status, amount
FROM opening_balances
WHERE posted_to_journal = true AND posted_journal_entry_id IS NULL;

-- Q8 mapping validity (I-11)
SELECT m.id, m.tenant_id, m.parent_tenant_id, m.scope, m.status,
       s.tenant_id AS source_tenant, t.tenant_id AS template_tenant,
       t.statement_section, t.active AS template_active
FROM account_mappings m
JOIN gl_accounts s ON s.id = m.source_account_id
JOIN coa_template_accounts t ON t.id = m.parent_template_account_id
WHERE m.status='active' AND (
      s.tenant_id <> m.tenant_id
   OR (m.scope='parent' AND m.parent_tenant_id <> m.tenant_id)
   OR t.tenant_id IS DISTINCT FROM m.parent_tenant_id AND t.tenant_id IS NOT NULL
   OR t.active = false
   OR t.statement_section IS NULL
   OR s.type <> t.type);

-- Q9 duplicate account names within a tenant (COA-014)
SELECT tenant_id, name, count(*) FROM gl_accounts GROUP BY 1,2 HAVING count(*) > 1;

-- Q10 global rows visible to every illaka (COA-019 review)
SELECT 'account_groups' AS coll, count(*) FROM account_groups WHERE tenant_id IS NULL
UNION ALL SELECT 'coa_template_accounts', count(*) FROM coa_template_accounts WHERE tenant_id IS NULL
UNION ALL SELECT 'gl_accounts', count(*) FROM gl_accounts WHERE tenant_id IS NULL;
```

Pass criteria: Q1, Q4, Q7, Q8 = 0 rows; Q5/Q5b trend to 0 (or documented exceptions);
Q6 shows exactly one closing account per entity that runs closing; Q9 duplicates accepted and
documented (code is the identity); Q10 reviewed.

---

## 5. Migration safety rules

Every COA change ships as an **additive migration + idempotent backfill**, never as a
destructive rewrite.

1. **Additive only.** New nullable columns/relations, new tables, new indexes. No column drops,
   type changes or renames in the same release as the code that uses them. Follow the pattern of
   `src/migrations/20261209_120000_phase531_classification_foundation.ts` (nullable
   `statement_section`) and `20261208_120000_coa_template_financial_columns.ts`.
2. **Idempotent.** `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
   `ADD COLUMN IF NOT EXISTS`, and `INSERT … ON CONFLICT DO NOTHING` keyed on
   `(tenant, code)` for seeds. Re-running the full migration chain must be a no-op.
3. **Backfills behind a context flag.** Data writes that must bypass identity protection use
   `req.context.phase531ClassificationBackfill` (see `src/utilities/statementClassification.ts`
   `applyStatementSectionBackfill`, `Accounts/index.ts:42-60` early-return). Each backfill:
   - selects candidates read-only first (`planStatementSectionBackfill`),
   - writes only `statement_section` (never `type`/`code`/`normalBalance`/`financialStatement`),
   - is re-runnable and converges (second run reports 0 changes),
   - logs before/after counts (see `scripts/phase531/backfill-statement-sections.ts` pattern).
4. **Never backfill inside a migration transaction that also drops/renames.** Split:
   schema migration → backfill run → verification queries → optional cleanup migration.
5. **Repairs are data migrations with evidence.** For COA-004 (22 cross-tenant parents) and
   COA-003 (6 OB provenance rows), write a one-shot corrective migration that:
   records the affected ids in the migration log, is idempotent (`WHERE parent_id = … AND
   tenant_id <> …`), and can be dry-run via a `--check` script. Mirror
   `src/migrations/20261207_..._corrective.ts`.
6. **Constraint ordering.** Add CHECKs/triggers/uniques **after** repairing existing rows and
   **after** a full audit pass; use `NOT VALID` + `VALIDATE CONSTRAINT` for CHECKs on large
   tables, and partial unique indexes for mappings/OBs where legacy duplicates must be excluded.
7. **Seed parity.** Any change to `gl-accounts` fields must be mirrored in
   `coa_template_accounts` + `src/utilities/statementTemplateSeeding.ts` + the canonical
   template seed (`src/utilities/statementSections.ts:300-452`) and `src/collections/DataOps`
   seeds; a new tenant must never start with null sections or no closing role.
8. **Rollback story.** For additive migrations rollback = leave columns unused + code flag off.
   For corrective data migrations record inverse SQL in the plan.

---

## 6. Acceptance gates

A COA change may merge only when all of these pass.

**Gate 1 — Static/units.** `jest --config jest.config.cjs` green; new unit tests in §3 cover the
changed function; `tsc`/typecheck clean.

**Gate 2 — Invariants.** New/updated tests fail on the old code and pass on the new (write the
regression first). At minimum: I-01, I-03, I-06, I-09, I-11, I-14, I-18, I-20.

**Gate 3 — Integration.** Targeted `*.integration.test.ts` suites green in an isolated DB
(classification, mappings, consolidated statements/TB, closing acceptance, BS provenance,
fiscal boundary), plus `http-e2e` for any access change.

**Gate 4 — Data.** Run SQL Q1–Q10 on a restored copy: Q1/Q4/Q7/Q8 empty; Q5/Q5b no worse than
baseline and moving toward 0; Q6 one closing account per closing-capable entity.

**Gate 5 — Reporting parity.** On a well-formed chart (after repairing COA-007-class data),
legacy P&L/BS totals equal consolidated P&L/BS totals for the same tenant/period; on a
deliberately inconsistent chart the legacy report may differ **only** where documented, and the
consolidated output must stay correct and flag unresolved rows (no silent drop).

**Gate 6 — Migration.** Full migration chain runs on a fresh DB and on a copy of the audit DB;
second run is a no-op; backfill re-run reports zero changes; no destructive statement.

**Gate 7 — Access matrix.** Central / illaka × read/create/update/delete for
`gl-accounts`, `account-groups`, `coa-template-accounts`, `account-mappings`,
`fiscal-years`, `opening-balances` is asserted; no role can mutate another tenant's COA
identity rows (except documented super-admin).

**Gate 8 — Documentation.** `09-reporting-field-dependencies.md` updated for any field whose
authority changes; the risk register status flipped (VERIFIED → FIXED) with the fixing commit
and test ids.
