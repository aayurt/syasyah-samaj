# Phase 5.3.1 — Classification & Closing Readiness Foundation

## Completion Report

**Date:** 2026-12-02
**Mode:** Controlled implementation
**Verdict:** **PHASE 5.3.1 COMPLETE**

Decisions are recorded in
[`docs/plans/phase-5.3.1-classification-closing-readiness.md`](./phase-5.3.1-classification-closing-readiness.md)
(Phase 5.3.0.1 acceptance criterion #9).

---

## 1. Pre-implementation audit

Audited against the dev PostgreSQL database and Payload schema before any write:

| Item | Finding |
| --- | --- |
| `gl-accounts` statement classification | none existed |
| `coa-template-accounts` statement classification | none existed |
| Accounts in dev DB | 752 (8 parent entities + branches) |
| Templates in dev DB | 154 total, 26 lacking statement columns (15 legacy `tenant = NULL`, 11 forked mapping copies) |
| `account_mappings` | 22 across 8 parent tenants |
| Closing accounts | **0** accounts carried `retained_earnings` / `accumulated_fund` |
| Closing account selection | `ClosingBatches` used first-match `docs?.[0]` → duplicate/conflict ambiguity |
| Existing mapping validation | type / financialStatement / currency / template-active only; no statement-section awareness |
| Dev schema management | Payload **push** (`NODE_ENV=development`); `payload_migrations` holds only the dev row; `payload migrate` is not used in dev |
| Migration baseline | latest pre-existing `20261208_120000_coa_template_financial_columns` |

No existing report engine, CTB calculation, consolidated BS/P&L, or interbranch elimination
code was touched.

## 2. Classification schema (nullable, validated)

- New nullable select `statementSection` on **both** `gl-accounts` and
  `coa-template-accounts`, placed after `financialStatement`.
- 16 agreed sections (9 balance-sheet, 7 income-statement); single source of truth
  `src/utilities/statementSections.ts` (`SECTION_META`, `validateSectionForStatement`,
  `sectionCompatibleWithStatement`, `CANONICAL_STATEMENT_TEMPLATES`, `sectionClosingRole`).
- Section is validated against `financialStatement` in `beforeValidate` on both collections;
  conflicting writes are rejected (`statementSection 'contra_income' conflicts with
  financialStatement 'balance-sheet'`).
- `statementSection` is deliberately **not** in `PROTECTED_ACCOUNT_FIELDS`, keeps `null`
  allowed, and no `type` / `normalBalance` / code / history field is modified by
  classification writes.
- Migration adds PostgreSQL enums `enum_gl_accounts_statement_section`,
  `enum_coa_template_accounts_statement_section` plus section indexes; `payload-types.ts`
  regenerated.

## 3. Template ownership and seeding

- Ownership resolved before seeding (see decision log D4/D5):
  canonical `STMT-1000 … STMT-8000` templates are seeded **per parent accounting entity**
  (16 each), keyed by `(tenant, code)`, idempotent and cross-parent isolated.
- Legacy `tenant = NULL` templates are retained read-only and are never used for new
  mappings; pre-existing forked mapping copies are preserved, not re-parented.
- Mappings reference templates by document id, so duplicate codes cannot mis-resolve.
- Seeding utility `src/utilities/statementTemplateSeeding.ts`; super-admin endpoint
  `POST /api/coa-template-accounts/seed-statement-templates`; migration
  `PHASE531_SEED_TEMPLATES_SQL`.
- Verified final state: 4 parent entities × 16 canonical templates = 64; 5 forked templates
  for the two mapping parents; 21 legacy `tenant = NULL` templates retained unused.

## 4. Classification backfill

Deterministic precedence (decision log D6/D7), pure `classifyAccount()` +
`planStatementSectionBackfill()` / `applyStatementSectionBackfill()`:

explicit valid section → contra-name inference → account group → closing role →
ambiguous-name guard → verified type (single-section cases only) → **unresolved** (`null`,
`requiresReview`). Invalid or conflicting explicit sections fall through for review and are
never allowed to silently override a valid stored classification. Ambiguous names
(suspense/clearing/adjustment/unallocated/temporary/contra/general expense/miscellaneous/
interbranch/due to/from) are never guessed; assets/liabilities without current/non-current
signal stay unresolved. "Sales Returns"/"Sales Discounts Allowed" resolve to `contra_income`;
"Purchase Returns"/"Purchase Discounts Received" resolve to `contra_cost_of_sales`;
"Accumulated Depreciation" resolves to `contra_asset`. None may become ordinary `income`,
`cost_of_sales` or `operating_expense`, and purchase returns may not become `contra_income`.

Evidence (`scripts/phase531/reports/`):

| Run | Result |
| --- | --- |
| Dry-run (initial) | `scanned=752`, `changed=546`, bySource `{explicit:128, contra-inferred:33, group:483, type:30, unresolved:78}` |
| Apply | `applied=14`, `failed=0` (remaining rows after first apply); 14 pre-existing cross-tenant `parent` links handled via classification-context only |
| Dry-run (re-run) | `scanned=752`, `changed=0`, `unresolved=78`, all unresolved `requiresReview` → **idempotent** |
| Current dev DB after fixture cleanup | 582 accounts, 546 classified, 36 unresolved (`null`) |

Dry-run output includes tenant id, account id, code, name, previous section, proposed section,
source, confidence, reason and manual-review flag, for GL accounts and templates.
No automatic resolution and no report calculation change.

## 5. Mapping validation extension

`src/utilities/accountMappingValidation.ts` adds `sectionCompatible`, `contraCompatible`,
`legacyTypeTolerated`, `classificationUnresolved` (stored as flat `validation_*` columns):

- conflicting explicit sections invalidate activation; matching sections tolerate a legacy
  `type` mismatch (immutable after activity);
- a missing source section may fall back to the template section; both-null is surfaced, not
  silently assumed compatible;
- inactive templates remain invalid; existing type / financialStatement / currency /
  template-active checks are not weakened;
- activation requires all existing checks **plus** section and contra agreement
  (`isMappingActivatable` / `mappingActivationError`), and both sides are revalidated when
  either account changes.
- No CTB calculation or response contract changed. Current dev data: 12 mappings, all
  `sectionCompatible = true`, `contraCompatible = true`.

## 6. Closing-account readiness

`src/utilities/closingReadiness.ts` provides one reusable rule set:

- expected role per entity model (`isNonProfit` commercial → `retained_earnings` /
  `equity_retained_earnings`; non-profit → `accumulated_fund` /
  `equity_accumulated_fund`);
- exactly one account with the expected role, no duplicate, no dual role, correct tenant,
  `type = equity`, matching statement section, active, posting-eligible, role agrees with the
  entity model;
- returns **all** applicable blocker codes in one pass:
  `MISSING_CLOSING_ROLE`, `DUPLICATE_CLOSING_ROLE`, `DUAL_CLOSING_ROLE`,
  `CLOSING_ACCOUNT_WRONG_TENANT`, `CLOSING_ACCOUNT_NOT_EQUITY`, `CLOSING_ACCOUNT_INACTIVE`,
  `CLOSING_ACCOUNT_NOT_POSTABLE`, `CLOSING_ROLE_FLAG_MISMATCH`, `MIXED_ORGANISATION_MODEL`;
- unresolved closing-account section is a non-blocking warning
  (`CLOSING_ACCOUNT_SECTION_UNRESOLVED`);
- **read-only**: never creates, selects a default, or reassigns an account.

Read-only endpoint `GET /api/closing-batches/readiness?tenant=<id>` evaluates the parent and
every selected branch independently (billing roles, tenant-scoped). `ClosingBatches` now uses
the same `evaluateClosingCandidates()` instead of `docs?.[0]`; ambiguous/duplicate accounts
cause a clear year-end closing error with no writes. No closing calculation changed.

Live checks: all three new routes are registered on the canonical origin
(`https://sysyah.local/api/...` returns `401` unauthenticated instead of `404`), and handler
contracts are covered by integration tests (200 body shape for authorized super-admin/billing
user, 401 otherwise).

Dev data currently has no closing-role account, so every selected entity reports
`MISSING_CLOSING_ROLE` (expected; no auto-creation). Sample from
`scripts/phase531/readiness-check.ts`: 10 parent scopes evaluated pre-cleanup, 25 entities,
all `MISSING_CLOSING_ROLE`.

## 7. Mixed-model readiness

The readiness report returns `generatedAt`, `ready`, `mixedModel`, `modelGroups`,
`selectedEntities` (parent + selected branches with codes/names/`isNonProfit`), per-entity
readiness (`checks`, `blockers`, `warnings`) and the aggregated scope `blockers` + `warnings`.
Mixed commercial/non-profit scopes add `MIXED_ORGANISATION_MODEL` to the scope blockers and a
warning; no 409 and no override in this phase. Readiness only.

## 8. Tests

Never silently skipped; all require a live Payload/PostgreSQL and fail if unavailable.

| Suite | Result |
| --- | --- |
| `src/utilities/statementClassification.test.ts` (unit) | 16/16 pass |
| Related unit suites (`accountIntegrity`, `accountingValidation`, `Accounts/index`, `AccountMappings/account-mappings`, `ClosingBatches/year-end-closing{,.acceptance}`) | 7 suites / 119 tests pass |
| `src/utilities/phase531Classification.integration.test.ts` (Payload/PG) | **13/13 pass** — seeding (16/parent, idempotent, cross-parent isolation), invalid section/FS rejection, contra backfill, tenant scoping, idempotency, accumulated depreciation → `contra_asset`, mapping legacy-type tolerance/conflict/both-null/inactive template, all 9 blocker codes, ambiguity refusal, parent+branch report, mixed model, all 16 sections, endpoint contracts |
| `src/migrations/phase531Classification.pg.integration.test.ts` (PostgreSQL) | **6/6 pass** — columns nullable + enum taxonomy, mapping validation columns, indexes, migration SQL idempotent across repeated replay, canonical template coverage, no invalid section values |
| Phase 5.2.x core regression (integration) | **8 suites / 56 tests pass** — CTB, consolidated TB reconciliation, balance-sheet provenance, fiscal boundary, account-mapping validation + payload |
| `balance-sheet-endpoint.integration.test.ts` | 6/7 pass (1 pre-existing failure, see §9) |
| `account-mappings.pg.integration.test.ts` | 4/5 pass (1 pre-existing schema-drift failure) |
| `year-end-closing.pg.integration.test.ts` | 4/7 pass (3 pre-existing missing-index failures) |

Full unit-config run additionally reports failures for integration-style files because the
unit Jest config cannot bootstrap Payload/PostgreSQL (pre-existing harness mismatch, unrelated
to this phase); the same files pass under `jest.integration.config.cjs`.

## 9. Preservation & regression

- Phase 5.2.1 Consolidated Trial Balance calculations: unchanged, regression suite passes.
- Phase 5.2.2.2 CTB UI/API contracts: unchanged; no report response fields altered.
- FY / opening-balance provenance: unchanged; provenance suite passes.
- Year-end closing calculations: unchanged (only the account-selection readiness check was
  replaced); acceptance/unit closing suites pass.
- Tenant security: unchanged; new endpoints are super-admin (seeding/backfill) and billing-role
  (readiness) gated with tenant scoping.
- `src/utilities/fiscalPeriod.ts` boundary defect: **not fixed** (explicitly excluded).
- No new consolidated BS/P&L engine, no interbranch elimination, no existing report contract
  changes.

Pre-existing failures observed and **not caused by this phase** (attributable to uncommitted
Phase 5.2.x/test-harness work present before Phase 5.3.1 and to push-managed dev schema drift):

1. `balance-sheet-endpoint.integration.test.ts` — "unposted OB included as unposted opening
   balance": handler returns 0 instead of 400 (the shared fiscal-period/opening-balance
   boundary defect excluded from scope). The other 6 tests pass once `SEED_LOCAL=true`
   preserves the privileged test user role.
2. `account-mappings.pg.integration.test.ts` — `parent_template_account_id` NOT NULL violates
   in the current push-managed dev schema (column nullable in code; pre-existing drift).
3. `year-end-closing.pg.integration.test.ts` — three hand-created indexes
   (`closing_batches_parent_source_successor_active_idx`,
   `journal_entries_closing_batch_tenant_uidx`,
   `opening_balances_closing_batch_fy_acct_uidx`) absent from the push-managed dev schema
   (pre-existing drift).

## 10. Migration and PostgreSQL verification

- Migrations: `src/migrations/20261209_120000_phase531_classification_foundation.ts` +
  `src/migrations/phase531DataMigration.ts`, registered in `src/migrations/index.ts`.
- Applied twice through `scripts/phase531/apply-data-migration.ts` (Payload Drizzle
  connection); verified `information_schema` columns, enums and indexes exist; repeated replay
  leaves row counts unchanged (PostgreSQL integration test).
- Down SQL provided (`PHASE531_DOWN_SQL`) and exported migration `down`.
- Backfill CLI/endpoint produce deterministic JSON reports; live endpoints verified over
  `https://sysyah.local`.

## Files

**Created**

- `src/utilities/statementSections.ts`
- `src/utilities/statementClassification.ts`
- `src/utilities/statementTemplateSeeding.ts`
- `src/utilities/closingReadiness.ts`
- `src/migrations/20261209_120000_phase531_classification_foundation.ts`
- `src/migrations/phase531DataMigration.ts`
- `src/utilities/statementClassification.test.ts`
- `src/utilities/phase531Classification.integration.test.ts`
- `src/migrations/phase531Classification.pg.integration.test.ts`
- `scripts/phase531/apply-data-migration.ts`
- `scripts/phase531/backfill-statement-sections.ts`
- `scripts/phase531/readiness-check.ts`
- `docs/plans/phase-5.3.1-classification-closing-readiness.md`
- `docs/plans/phase-5.3.1-completion-report.md`

**Modified**

- `src/collections/Accounts/index.ts` — nullable field, beforeValidate, backfill endpoint
- `src/collections/CoaTemplateAccounts/index.ts` — nullable field, beforeValidate, seed endpoint
- `src/collections/AccountMappings/index.ts` — new validation fields + activation gate
- `src/collections/ClosingBatches/index.ts` — readiness-based closing account selection,
  `/readiness` endpoint
- `src/utilities/accountMappingValidation.ts` — section/contra/legacy-tolerance rules
- `src/migrations/index.ts`
- `src/payload-types.ts`
- `src/payload.config.ts` (dev-only push setting already present in the working tree)

Generated evidence: `scripts/phase531/reports/backfill-*.json` (dry-run, applied, re-run).

## Risks / follow-ups (not blocking this phase)

- Parent entities created **after** the migration need the idempotent seed endpoint (or the
  migration replay) to receive canonical templates; this is deliberate to avoid implicit
  writes in request paths.
- Closing accounts must be configured (and given a closing role) by an administrator;
  readiness intentionally reports `MISSING_CLOSING_ROLE` instead of creating one.
- Dev data still contains legacy `tenant = NULL` templates and cross-tenant parent links on a
  few historical accounts; classification writes are allowed through a scoped context, but
  general account edits still surface the legacy validation.
- Pre-existing test-harness drift listed in §9 should be addressed in a separate hardening
  task (push schema vs hand-written indexes, `pg` resolution in the app container).

**PHASE 5.3.1 COMPLETE**
