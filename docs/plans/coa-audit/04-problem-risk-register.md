# 04 — COA Problem & Risk Register

Status: read-only audit artifact (Phase 5.3 COA architecture audit)
Evidence: source `file:line` and SELECT-only SQL against the dev database. **No mutations were
performed.** Counts describe the audit database snapshot (627 `gl_accounts`, 108
`coa_template_accounts`, 26 `account_mappings`, 61 `account_groups`, 36 `opening_balances`).

Status values: **VERIFIED** = reproduced from code execution, DB query, or a definite code
path; **RISK** = plausible from code reading but not reproduced. Severity: Critical / High /
Medium / Low / Improvement.

Companions: `09-reporting-field-dependencies.md`, `08-regression-protection-plan.md`.

---

## 1. Critical

### COA-001 — No account is configured for year-end closing (all tenants)
- **Status:** VERIFIED (DB)
- **Evidence:** `SELECT closing_role, count(*) FROM gl_accounts GROUP BY 1` → `none: 627`.
  Closing requires a GL account whose `closing_role` matches the entity class
  (`retained_earnings` commercial, `accumulated_fund` non-profit):
  `src/collections/ClosingBatches/index.ts:313-340` resolves it and throws
  `no GL account configured with closing role '…'`; `src/utilities/closingReadiness.ts:168-172`,
  `:192`, `:215`, `:450-473` produce `CLOSING_ACCOUNT_MISSING`/`CLOSING_ACCOUNT_DUPLICATE`
  blockers. `coa_template_accounts` has **no** `closingRole` column at all
  (`src/collections/CoaTemplateAccounts/index.ts:107-125`), so no new tenant can be seeded with
  closing accounts.
- **Impact:** every fiscal-year closing is blocked; current-year result can never be transferred
  to equity; consolidated BS relies on the unclosed `currentYearResult` line
  (`src/utilities/consolidatedFinancialStatements.ts:1217`, `:1260`). Non-profit tenants
  (`tenant.is_non_profit = true`, e.g. 195) additionally need `accumulated_fund`.
- **Affected workflows:** Closing Batches, consolidated BS, opening balances for the next FY,
  financial-year lock/freeze.
- **Suggested direction:** seed closing accounts per entity class; add `closingRole` to template
  accounts and the canonical template seed; surface a readiness check before `POST` closing.

### COA-002 — No posting-eligibility gate: journal lines can post to non-posting accounts
- **Status:** VERIFIED (DB + code)
- **Evidence:** `src/utilities/journalValidation.ts` (65 lines) validates only line count,
  balance, non-negative amount and one-sidedness — no `active`, `status`, `postingAllowed`,
  `allowManualPosting` or `controlAccount` check. `src/collections/JournalEntries/index.ts`
  beforeValidate (`:1127+`) validates tenant/FY/balance and account ownership
  (`assertAccountsBelongToTenant`) but never posting eligibility. `Documents` posting path has
  no such check either. DB proof: account `id=53`, tenant 8, code `1000` "Assets",
  `posting_allowed=false`, has **2 posted journal lines**
  (`SELECT … FROM journal_entries_lines l JOIN journal_entries je … WHERE a.posting_allowed=false`).
  There are 30 such non-posting accounts (mostly control/heading rows) and 0 inactive accounts.
- **Impact:** postings can land on heading/control accounts, corrupting sub-ledger vs GL
  reconciliation; opening balances correctly reject these accounts
  (`src/collections/OpeningBalances/index.ts:130`, `src/utilities/accountingValidation.ts:342`)
  so the two entry paths disagree; automatic document postings can use `cogsAccount`-style
  defaults regardless of flags.
- **Affected workflows:** manual JE, voucher/document posting, imports/backfills, closing.
- **Suggested direction:** add a posting-eligibility check to journal line validation (shared by
  JE create/update and Documents posting), with a documented exemption path for system postings.

---

## 2. High

### COA-003 — Opening balances flagged "posted" with no journal entry (provenance gap)
- **Status:** VERIFIED (DB)
- **Evidence:** 6 rows with `posted_to_journal = true AND posted_journal_entry_id IS NULL`:
  ids 32/35 (tenant 41, FY 33/35), 217/218 (tenant 157, FY 162), 305/306 (tenant 197, FY 224).
  The consolidated BS loader detects this pattern and warns, then includes the amount as an
  *unposted* opening position (`src/utilities/consolidatedFinancialStatements.ts:418-462`);
  `reconciled` becomes false when warnings exist (`:1310`). The legacy BS endpoint emits
  `Opening balance … is unresolved` (`src/collections/JournalEntries/index.ts:560-575`).
- **Impact:** opening balances are not auditable against a posted JE; a posted OB may be counted
  or not counted depending on which loader handles it; `reconciled=false` on affected tenants;
  double-counting risk if a JE is later re-created.
- **Affected workflows:** OB wizard/`/for-year`/`/save-wizard`, opening-balance approval,
  consolidated BS, legacy BS, TB provenance.
- **Suggested direction:** enforce `posted_to_journal=true ⇒ postedJournalEntry` as a data
  invariant (validation + backfill check), and repair the 6 rows under audit.

### COA-004 — 22 cross-tenant parent links in the chart
- **Status:** VERIFIED (DB)
- **Evidence:**
  ```sql
  SELECT a.tenant_id, a.code, p.tenant_id FROM gl_accounts a JOIN gl_accounts p ON p.id=a.parent_id
  WHERE a.tenant_id <> p.tenant_id;  -- 22 rows
  ```
  All 22 are tenants 1 and 2 accounts parented into tenant 8's headings (`1000 Assets`,
  `1100 Current Assets`, …, `5100 Office Expenses`). Own-parent links 0, cycles 0, level
  mismatches 0, missing parents 0.
- **Impact:** a tenant's chart hierarchy is owned by another tenant; deleting/deactivating an
  illaka's heading is blocked by `assertAccountDeletable` (`src/utilities/accountIntegrity.ts:22-47`)
  and `ACCT-010`; the UI renders foreign headings; classification fallback that walks parents/
  groups can cross tenant boundaries (group ownership is checked inside the query, not on the
  parent edge).
- **Affected workflows:** COA management UI, seed/copy flows, delete/deactivate guards,
  classification backfill, any future parent-trail reporting.
- **Suggested direction:** repair the 22 links (tenant-local parents), then enforce
  parent-tenant equality in validation **and** a DB check/trigger; add a regression query.

### COA-005 — Account-group update/delete authorized by `scopedCreate` (no row filter)
- **Status:** VERIFIED (code)
- **Evidence:** `src/collections/AccountGroups/index.ts:39-44`:
  `create: scopedCreate, read: isBillingUser, update: scopedCreate, delete: scopedCreate`.
  `scopedCreate` (`src/access/tenantScoped.ts:79-86`) returns `true` for any illaka user with a
  tenant and performs **no** row-level tenant filter. Contrast `scopedUpdate`/`scopedDelete`
  (`:88-98`), which return `{ tenant: { equals: id } }`, used by `gl-accounts`.
- **Impact:** any illaka role can PATCH/DELETE any account-group row, including other tenants'
  groups and the 26 global (`tenant_id IS NULL`) groups. Deletion is partly mitigated by the
  `beforeDelete` child check (`AccountGroups/index.ts:47-70`) but renaming/reparenting is not.
- **Affected workflows:** COA group management API/UI; cross-tenant data isolation.
- **Suggested direction:** use `scopedUpdate`/`scopedDelete`; consider a super-admin-only path
  for global groups.

### COA-006 — `ACCT-009` blocks creating sub-accounts from the SPA (string/number comparison)
- **Status:** VERIFIED (code; unit-reproducible)
- **Evidence:** `src/utilities/accountingValidation.ts:201`:
  `if (parentId != null && tenant != null && parentTenant != null && parentTenant !== tenant)`.
  `tenant` arrives from the SPA as a **string** (`apps/billing/src/lib/tenant.tsx:13-16`,
  `getActiveTenantId(): string`; body built at `apps/billing/src/components/AccountFormModal.tsx:235`),
  while `parentTenant` is a number from `findByID` (`src/collections/Accounts/index.ts:82-93`).
  `'3' !== 3` → `ACCT-009 "Parent account must belong to the same company."` for a legitimate
  same-tenant parent.
- **Impact:** users cannot create sub-accounts from the UI; parent selector appears broken;
  workaround is direct API with numeric tenant. The same raw `tenant` value is also used for the
  duplicate-code query (`Accounts/index.ts:66-78`), so the pre-check can silently miss
  duplicates (the DB unique index `tenant_code_idx` remains the last line of defence).
- **Affected workflows:** COA create/sub-account, import validation, any SPA-driven account save.
- **Suggested direction:** normalise tenant/parent ids before comparison (`Number(...)`), and
  add a regression case for string-typed tenant payloads.

### COA-007 — Wrong `normalBalance` on the two main illakas inverts legacy P&L/balance sheet
- **Status:** VERIFIED (DB + code)
- **Evidence:** accounting conflicts between `normal_balance` and the `statementSection`
  taxonomy (`SECTION_META`, `src/utilities/statementSections.ts:79-207`): tenant 3 = 6,
  tenant 10 = 62, tenant 11 = 62 (SQL: contra sections vs plain sections, unclassified rows
  compared to type defaults). Tenants 10/11 have **all** liability (25), equity (8) and income
  (26+3) accounts on `debit`. The legacy endpoints use `normalBalance` as the sign authority
  (`src/collections/JournalEntries/index.ts:430`, `:442`, `:610-650`) and the live UI calls them
  (`apps/billing/src/pages/reports/ProfitLoss.tsx:36`, `BalanceSheet.tsx:50`, `Dashboard.tsx:258`).
  Simulation of the legacy P&L from posted lines:
  tenant 11 → **-24,000** (normalBalance-driven) vs **+24,000** (type-driven); tenant 3 →
  8,500 vs 11,500; tenant 191 → 820 vs 1,880; tenant 192 → 190 vs 310.
- **Impact:** dashboard, Profit & Loss and Balance Sheet show inverted/incorrect income and
  liabilities for the main illakas; consolidated statements are *not* affected because they use
  `SECTION_META[section].normalBalance`
  (`src/utilities/consolidatedFinancialStatements.ts:201`, `:975`). This is the clearest example
  of two reporting engines disagreeing on the same chart.
- **Affected workflows:** Dashboard, Profit & Loss, Balance Sheet, Income/Expense category
  reports; any accountant reconciliation between legacy and consolidated reports.
- **Suggested direction:** repair `normalBalance` for tenants 10/11 (seed defect), then either
  retire `normalBalance` from legacy sign math in favour of section/type, or add a validation
  that a section/type mismatch is an error rather than a warning
  (`src/utilities/accountingValidation.ts:186-192` is warning-only).

### COA-008 — 10 active mappings point at unclassified template accounts
- **Status:** VERIFIED (DB + code)
- **Evidence:** mapping ids 218-225 and 252-253 are `status='active'` and their
  `parent_template_account` rows have `statement_section IS NULL`
  (`coa_template_accounts.tenant_id IS NULL` for all ten). `computeMappingValidation` sets
  `classificationUnresolved: true` (`src/utilities/accountMappingValidation.ts:45`);
  `isMappingActivatable` (`:67-78`) does not require section when the source also lacks it —
  null is tolerated on both sides. The consolidated engine emits an exception row and presents
  the account on its own row
  (`src/utilities/consolidatedFinancialStatements.ts:890-930`, `:930-938`).
- **Impact:** consolidated grouping silently degrades to per-account rows; `reconciled` stays
  true while presentation is bespoke; templates are the intended canonical mapping targets and
  half of the global set is unclassified (40/108 null, 35 of 39 global rows null — see COA-013).
- **Affected workflows:** consolidated BS/P&L, mapping activation UI, template seeding.
- **Suggested direction:** classify global templates (or forbid activating mappings to
  unclassified templates); treat `classificationUnresolved` as a blocker in activation.

### COA-009 — Mapping creation from the SPA is effectively impossible for branch scope
- **Status:** VERIFIED (code)
- **Evidence:** `apps/billing/src/pages/AccountMappings.tsx:66-90` posts
  `tenant = parentTenant = sourceTenant = active tenantId`, while
  `AccountMappings` create access requires `parentTenant` to equal the caller's accounting entity
  (`src/collections/AccountMappings/index.ts:38-44`) and `beforeValidate` requires
  `source.scope`/tenant consistency (`:248-270`). With a branch active the `parentTenant` check
  fails; with the parent active the branch's accounts are not selectable, so branch mappings
  cannot be expressed. Templates are fetched unscoped (`AccountMappings.tsx:49`).
- **Impact:** 13 of 26 existing mappings are branch-scope but were not created through this UI
  path (seeded/dataOps); operators cannot add or repair branch mappings; consolidated
  consolidation of branch accounts must use pre-seeded rows.
- **Affected workflows:** mapping management, consolidated statements, tenant onboarding.
- **Suggested direction:** derive `tenant`/`sourceTenant` from the selected source account and
  `parentTenant` from the selected template/parent; or provide explicit scope UI fields server-validated.

---

## 3. Medium

### COA-010 — `POST /api/gl-accounts/clone-from-parent` is broken and untested
- **Status:** VERIFIED (code)
- **Evidence:** `src/collections/Accounts/index.ts:674-700`: `findByID` returns the document, but
  the code checks `template.docs || template.docs.length === 0` → always 400
  "Template account not found." Same `.docs` misuse for the parent (`:722-727`) and the template
  group (`:741-748`). It writes `data.group` from a `coa-template-groups` id into
  `gl-accounts.group`, which relates to `account-groups` (cross-collection relation mismatch),
  and copies no `statementSection`/`financialStatement`/`normalBalance`/`closingRole`.
  Only caller is a placeholder `alert("Feature coming soon")` in `CoaSetupModal.tsx`.
- **Impact:** dead endpoint that will corrupt `group` relations if re-enabled as-is; no coverage.
- **Suggested direction:** remove or repair with `.docs` handling, correct group mapping, and
  classification copy; add unit tests.

### COA-011 — `statementSection` and `closingRole` are not protected once activity exists
- **Status:** VERIFIED (code)
- **Evidence:** `PROTECTED_ACCOUNT_FIELDS` (`src/utilities/accountIntegrity.ts:58-68`) =
  `code, type, group, parent, class, normalBalance, financialStatement, postingAllowed,
  controlAccount` — `statementSection` and `closingRole` are absent, so
  `assertAccountUpdateAllowed` (`:250-294`) permits changing them after posted activity.
- **Impact:** retroactive restatement of consolidated statements (silent, no audit trail);
  closing role can be moved away from an account after a closing entry was posted, breaking
  `resolveClosingAccountForEntity` (`closingReadiness.ts:450-473`); classification backfill uses
  this freedom intentionally (`src/utilities/statementClassification.ts:600-651`,
  `req.context.phase531ClassificationBackfill`).
- **Affected workflows:** consolidated reports, year-end closing, classification backfill, audit.
- **Suggested direction:** decide the policy explicitly — section: editable with warning when no
  activity, otherwise protected or audit-logged; closingRole: protected once a closing JE exists
  for the account (check `journal_entries_lines` / `closing_batches`).

### COA-012 — Mapping validation does not check template ownership/scope
- **Status:** VERIFIED (code)
- **Evidence:** `computeMappingValidation` (`src/utilities/accountMappingValidation.ts:16-60`)
  checks type, financial statement, currency, template active, normal balance, section, contra,
  and null tolerance — never `template.tenant` vs `mapping.parentTenant`. Collection create access
  only checks `parentTenant === accounting entity` (`AccountMappings/index.ts:38-44`), and
  templates are globally readable by billing users. The consolidated engine *does* detect a
  parent-scope mismatch at report time (`src/utilities/consolidatedFinancialStatements.ts:905-925`,
  exception `mapping-scope-mismatch`), but only after the bad row exists.
- **Impact:** a mapping can target another parent entity's template; the report flags it, but the
  mapping remains "active" and the exception may be ignored. Cross-parent data leakage of
  template names/codes to other entities.
- **Suggested direction:** validate template tenant scope at create/update/activation; make
  scope mismatch a non-activatable state.

### COA-013 — Classification data is incomplete across tenant charts and templates
- **Status:** VERIFIED (DB)
- **Evidence:** `gl_accounts`: 58/627 `statement_section IS NULL`, **520/627**
  `financial_statement IS NULL`; tenants 3 and 11 (172 rows each) and 10 (173) have section set
  but `financial_statement` null. `coa_template_accounts`: 40/108 `statement_section` null
  (35 of 39 global templates; tenant 41: 3; tenant 44: 2). Fixture tenants (41-45, 157-160,
  187-193) have almost entirely null sections; main charts are classified. Account section/FS
  contradictions = 0; incompatible type/section = 0.
- **Impact:** mapping activation and consolidated grouping fall back to heuristics
  (`classifyForReport`, `src/utilities/consolidatedFinancialStatements.ts:679-700`) for half the
  templates; `financial_statement` being null is tolerated everywhere (so 520 rows are "valid"
  but not self-describing); new-tenant seeding inherits partial classification.
- **Affected workflows:** tenant onboarding/seed, mappings, consolidated BS/P&L, backfill.
- **Suggested direction:** run/compose the Phase 5.3.1 backfill for all tenants **and** templates;
  add a readiness metric (null-section count) to onboarding; decided idempotent additive migration.

### COA-014 — Duplicate account names within a tenant; no DB uniqueness beyond code
- **Status:** VERIFIED (DB)
- **Evidence:** `SELECT tenant_id, name, count(*) … GROUP BY 1,2 HAVING count(*)>1` → 3 rows:
  name `Internet` twice in tenants 3, 10 and 11 (codes 7303 and 7602, type expense, section
  operating_expense). Duplicate codes per tenant = 0 (enforced by unique index
  `tenant_code_idx (tenant_id, code)`), but 183 codes are shared across tenants (expected for a
  shared chart). No unique constraint on `(tenant_id, name)`.
- **Impact:** ambiguous account pickers in vouchers/JEs and imports; wrong account selection
  produces misclassified expenses that no validator catches (same code shape).
- **Suggested direction:** keep code as the identity; add a name-uniqueness or warning-only
  check in the account form; correct the seeded duplicates.

### COA-015 — Account-group and template seeding is structurally incomplete
- **Status:** VERIFIED (DB)
- **Evidence:** `account_groups`: 61 rows, **all** `parent_id IS NULL` / `level=0` (the tree
  fields exist but were never populated); code `G` appears **22 times** (plus `G532` ×6,
  `GMIX532` ×4), 26 groups have `tenant_id IS NULL`; 35 spread over 11 tenants.
  `coa_template_accounts`: 108 rows, 39 global (`tenant_id IS NULL`), no `closingRole` field
  (COA-001), 40 unclassified (COA-013). `gl_accounts`: 16/627 rows have
  `source_template_account` linked, i.e. template provenance is mostly unused.
- **Impact:** the intended 2-level grouping cannot be used for classification (`GROUP_RULES`
  walks group names, and a flat/duplicated `G` code weakens the heuristic); new tenants get
  global templates mixed with partial tenant templates; no closing template accounts.
- **Affected workflows:** seeding, classification fallback, mapping selection, onboarding.
- **Suggested direction:** decide whether `account_groups` is a real hierarchy or a label;
  make codes unique per tenant (or global), populate the tree (or drop the fields), and add
  closing-role templates.

### COA-016 — No database-level integrity constraints on the COA graph
- **Status:** VERIFIED (DB schema)
- **Evidence:** `pg_indexes` on `gl_accounts` shows only PK and `tenant_code_idx`
  (unique tenant+code); no CHECK/unique on `(parent)`, parent tenant equality, section/type
  consistency, mapping uniqueness, or opening-balance uniqueness. All constraints on these
  tables are FK/PK only. Duplicate checks today: 0 duplicate `(tenant, account, fiscal_year)`
  opening balances, 0 duplicate `(source_account, parent_template_account, scope)` mappings —
  i.e. the data is clean only by convention, and COA-004 proves the convention can break.
- **Impact:** cross-tenant parents (COA-004), duplicate OBs/mappings and invalid
  section→statement pairs can be inserted by any migration/backfill/API path that bypasses
  hooks; `overrideAccess` is used widely in seeds/migrations.
- **Suggested direction:** additive constraints/trigger for parent tenant equality and
  unique partial indexes for mappings and OBs, after repairing existing rows.

### COA-017 — Account lifecycle (deactivate/retire) is unused and unverified
- **Status:** VERIFIED (DB) / RISK (behaviour)
- **Evidence:** `SELECT status, active, posting_allowed, count(*)` → all 627 accounts are
  `status='active'`, `active=true`; 30 are `posting_allowed=false`; 0 inactive. References block
  deletion (`src/utilities/accountIntegrity.ts:213-243`) and instruct "deactivate it instead",
  but there is no deactivation workflow/test, and deactivation does not stop posting (COA-002).
- **Impact:** accounts that must be retired cannot safely be (posting continues or deletion
  blocked); lifecycle testing is absent from the suites (`accountIntegrity.test.ts` covers the
  guards only). Could hide a bug on first real deactivation.
- **Suggested direction:** test and document deactivation semantics; enforce in posting; add E2E
  case.

---

## 4. Low / Improvement

### COA-018 — Dead fields presented as controls (`allowManualPosting`, `controlAccount`, `effectiveFrom/To`)
- **Status:** VERIFIED (grep)
- **Evidence:** `allowManualPosting` (`src/collections/Accounts/index.ts:948`) and
  `controlAccount` (`:1045`) have **zero** consumers in `src/` besides field definition and the
  protected-field list (`src/utilities/accountIntegrity.ts:67`); `effectiveFrom`/`effectiveTo`
  are schema-only. `postingAllowed` is the only flag the validators use.
- **Impact:** operators reasonably assume these flags are enforced; they are not. Wasted
  validation/mapping semantics.
- **Suggested direction:** implement or remove; document the true posting control surface.

### COA-019 — Cross-tenant read surface for global (`tenant = NULL`) rows
- **Status:** RISK (design intent unclear)
- **Evidence:** `scopedRead` (`src/access/tenantScoped.ts:68-77`) returns
  `{ or: [{ tenant: { equals: id } }, { tenant: { equals: null } }] }` for illaka users, so
  global `account_groups` rows (26) are visible to every tenant; `gl_accounts` has 0 global rows
  today. Account groups' read access is `isBillingUser` (all rows), not scoped
  (`src/collections/AccountGroups/index.ts:40`).
- **Impact:** if a global row ever holds tenant-specific data, it leaks to every illaka; today
  it appears to be intentional shared grouping.
- **Suggested direction:** confirm intent; if shared, mark global groups read-only for illakas.

### COA-020 — Code uniqueness relies on the DB index only (race benign)
- **Status:** RISK (low)
- **Evidence:** duplicate check is a read-then-write (`src/collections/Accounts/index.ts:60-78`)
  with no transaction; concurrent creates can pass the check and then hit `tenant_code_idx`.
  Currently 0 duplicates per tenant (COA-014), so only the error message would be uglier than
  a 400 validation error.
- **Suggested direction:** rely on the DB error and map it to `ACCT-003`; no functional change.

### COA-021 — Central roles are not entity-scoped in read access (by design?)
- **Status:** RISK (documented design, confidentiality question)
- **Evidence:** `src/access/tenantScoped.ts:8-11` comments "Central roles … see and write
  everything"; `resolveScopedTenant` (`:58-65`) lets central users pass any tenant to legacy
  report endpoints (`JournalEntries/index.ts:97-165`, `:383-679`). Only `AccountMappings` narrows
  central access to their accounting entity (`AccountMappings/index.ts:38-80`), and consolidated
  TB validates the parent/child allow-list (`src/utilities/consolidatedTrialBalance.ts:29-43`).
- **Impact:** a central officer of one parent entity can read another entity's legacy TB/BS/P&L
  by passing `?tenant=`; consistent with documented "central sees everything", but inconsistent
  with the entity-scoped mapping model — confirm whether that is intended.
- **Suggested direction:** document or narrow; add an access test matrix for central roles.

### COA-022 — Import path accepts arbitrary classification fields
- **Status:** RISK (not reproduced end-to-end)
- **Evidence:** CSV import (`src/collections/Accounts/index.ts:524-600`) builds `data` from the
  parsed row and calls `payload.create({ overrideAccess: true })`; Payload hooks still run, so
  `validateAccount` executes, but `normalBalance`/`financialStatement`/`postingAllowed` come
  straight from the CSV with only ACCT-008 warning-level checking. A file can therefore add
  accounts-inconsistent with the tenant's taxonomy (as already happened in tenants 10/11).
- **Impact:** bulk import can recreate COA-007/COA-013-class defects and bypass the intended
  taxonomy; no import-level classification validation is claimed.
- **Suggested direction:** validate per-row classification (`validateSectionForStatement`,
  section∩type compatibility, normalBalance expected) and report row-level errors.

---

## 5. Verified-vs-possible summary

| ID | Severity | Status | One-line |
|---|---|---|---|
| COA-001 | Critical | VERIFIED | No closing-role accounts anywhere; closing blocked |
| COA-002 | Critical | VERIFIED | Posted lines exist on `posting_allowed=false` account; no posting gate |
| COA-003 | High | VERIFIED | 6 "posted" OBs without JE provenance |
| COA-004 | High | VERIFIED | 22 cross-tenant parent links |
| COA-005 | High | VERIFIED | Illaka can update/delete any account group |
| COA-006 | High | VERIFIED | ACCT-009 strict compare blocks UI sub-accounts |
| COA-007 | High | VERIFIED | Wrong normalBalance inverts legacy P&L (tenant 11: −24k vs +24k) |
| COA-008 | High | VERIFIED | 10 active mappings to unclassified templates |
| COA-009 | High | VERIFIED | Branch mappings cannot be created from the SPA |
| COA-010 | Medium | VERIFIED | clone-from-parent always 400 + group relation mismatch |
| COA-011 | Medium | VERIFIED | statementSection/closingRole unprotected after activity |
| COA-012 | Medium | VERIFIED | Mapping validation ignores template tenant scope |
| COA-013 | Medium | VERIFIED | 520/627 null financial_statement, 40/108 null template sections |
| COA-014 | Medium | VERIFIED | Duplicate name "Internet" in 3 tenants; no name uniqueness |
| COA-015 | Medium | VERIFIED | Group tree never populated, `G` code ×22, templates global/partial |
| COA-016 | Medium | VERIFIED | No CHECK constraints on COA graph |
| COA-017 | Medium | VERIFIED/RISK | 0 inactive accounts; deactivation untested and unenforced |
| COA-018 | Low | VERIFIED | `allowManualPosting`/`controlAccount`/`effective*` dead |
| COA-019 | Low | RISK | Global `tenant=null` groups visible to all illakas |
| COA-020 | Improvement | RISK | Non-transactional code duplicate pre-check (DB index saves it) |
| COA-021 | Low | RISK | Central roles not entity-scoped on legacy reports |
| COA-022 | Low | RISK | CSV import can inject inconsistent classification fields |

## 6. Unverifiable claims (not asserted)

- Root cause of tenants 10/11 all-debit seeding was not identified; the seed scripts that
  created the 172-account charts were not executed (read-only). Whether the seed still produces
  this shape today is unverified.
- `closing_batches`/`journal_entries` had no closing JEs to test (`closing_batches` empty or
  unrelated fixtures were not inspected for closing-specific rows beyond the OB/JE counts).
- Whether the React UI can set `statementSection`/`closingRole` was not exercised; the fields
  are writable through the generic collection API for billing roles, which is what matters for
  the integrity argument.
