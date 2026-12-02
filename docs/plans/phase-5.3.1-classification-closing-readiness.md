# Phase 5.3.1 — Classification & Closing Readiness Foundation

**Status:** implemented (controlled implementation)
**Date:** 2026-12-02
**Scope owner:** Syasya Accounting
**Related:** Phase 5.2.1 (Consolidated Trial Balance), Phase 5.2.2.2 (Consolidated TB UI/API),
Phase 5.3.0.1 (design addendum, acceptance criterion #9)

This document records the decisions required before and during Phase 5.3.1. It is the
"decisions recorded in a plan document" artefact required by acceptance criterion #9 of the
Phase 5.3.0.1 addendum. It intentionally does **not** describe consolidated Balance Sheet /
P&L, interbranch elimination, or any change to existing report calculations — those remain
out of scope.

---

## 1. Problem statement

Before this phase, GL accounts and COA template accounts had no statement-level
classification. Any future consolidated Balance Sheet / P&L would therefore have had to
improvise grouping from `type`, `class` and account names. Closing accounts
(`retained_earnings` / `accumulated_fund`) were selected with a first-match query
(`docs?.[0]`), so duplicate or conflicting role accounts silently produced the wrong closing
target.

Phase 5.3.1 therefore establishes:

1. a nullable, validated 16-value statement-section taxonomy on both account collections;
2. deterministic, tenant-scoped statement-section templates;
3. a deterministic, idempotent classification backfill with an explicit unresolved bucket;
4. mapping compatibility rules that keep legacy `type` mismatches from blocking valid
   mappings while still catching true conflicts;
5. one reusable closing-account readiness rule set, exposed read-only and reused by
   year-end closing instead of first-match selection.

## 2. Decision log

| ID | Decision | Rationale |
| --- | --- | --- |
| D1 | Use a fixed 16-section taxonomy (9 balance-sheet + 7 P&L), see §3. | Matches the agreed addendum taxonomy; enough structure for future consolidated statements without inventing report engines now. |
| D2 | `statementSection` is a **nullable** select on `gl-accounts` and `coa-template-accounts`, and is **not** added to `PROTECTED_ACCOUNT_FIELDS`. | Classification is derived metadata that may be unknown (unresolved); keeping it writable means the backfill and admins can correct it without touching immutable identity fields. Nullable keeps existing rows and reports valid. |
| D3 | Section is validated against `financialStatement` in `beforeValidate`; conflicting values are rejected on write. Backfill only ever writes `statementSection` and classification context. | Prevents `contra_income` on a balance-sheet account or P&L sections on balance-sheet accounts entering the data set. |
| D4 | Template ownership is resolved **before** seeding: canonical templates are tenant-scoped (`STMT-*` codes per parent accounting entity). Legacy `tenant = NULL` templates are retained read-only (never used by new mappings) and existing forked mapping copies are preserved. | The old shared NULL-tenant templates could not represent per-entity classification. Tenant-scoped canonical rows are deterministic and cross-parent isolated. |
| D5 | Seeding is keyed by `(tenant, code)` and idempotent; duplicate template codes cannot mis-resolve because every reference is by document id. | Re-running deployment or the seed endpoint must never duplicate or rewire rows; id-based references make duplicate codes harmless. |
| D6 | Backfill precedence is explicit valid section → conservative contra-name inference → account group → closing role → ambiguous-name guard → verified type (single-section cases only) → unresolved. Invalid or conflicting explicit sections fall through for review and are never allowed to silently override a valid stored classification. | Matches the actual deterministic order (contra inference must beat generic groups/types, and ambiguous names are refused before the type fallback) and keeps inferred values auditable with `source`, `confidence`, `reason`, `requiresReview`. |
| D7 | Contra-name inference runs **before** generic group/type fallbacks, and ambiguous names are never guessed. | "Sales Returns", "Purchase Returns", "Accumulated Depreciation" must not become ordinary income/expense/assets; ambiguous buckets stay `null` for manual review. |
| D8 | Mapping validation gains `sectionCompatible`, `contraCompatible`, `legacyTypeTolerated`, `classificationUnresolved`; activation requires all existing checks plus section/contra agreement, while a legacy `type` mismatch is tolerated **only** when both explicit sections agree. | Account `type` / `financialStatement` are immutable once activity exists, so legacy mismatches are expected; section agreement proves the mapping is semantically right without weakening currency/statement/template checks. |
| D9 | Closing readiness is one reusable rule set used by both the read-only endpoint and `ClosingBatches`; it never creates, auto-selects, or reassigns an account. | Single source of truth removes the `docs?.[0]` first-match ambiguity and keeps year-end behaviour explainable. |
| D10 | Mixed commercial/non-profit scopes are **reported** (`mixedModel`, `modelGroups`, per-entity readiness, blockers + warnings) but not blocked with 409/override. | Readiness only in this phase; consolidated statements are out of scope. |

## 3. Statement-section taxonomy (D1/D2/D3)

`src/utilities/statementSections.ts` is the single source of truth.

| Section | Financial statement | Closing role implied |
| --- | --- | --- |
| `current_asset` | balance-sheet | — |
| `non_current_asset` | balance-sheet | — |
| `contra_asset` | balance-sheet | — |
| `current_liability` | balance-sheet | — |
| `non_current_liability` | balance-sheet | — |
| `equity_capital` | balance-sheet | — |
| `equity_retained_earnings` | balance-sheet | `retained_earnings` |
| `equity_accumulated_fund` | balance-sheet | `accumulated_fund` |
| `equity_other` | balance-sheet | — |
| `income` | income-statement | — |
| `contra_income` | income-statement | — |
| `cost_of_sales` | income-statement | — |
| `contra_cost_of_sales` | income-statement | — |
| `operating_expense` | income-statement | — |
| `other_income` | income-statement | — |
| `other_expense` | income-statement | — |

Rules:

- `financialStatement` remains `balance-sheet | income-statement`; a section belonging to
  the other statement is rejected (collection `beforeValidate`, plus pure helper
  `validateSectionForStatement`).
- `PROTECTED_ACCOUNT_FIELDS` is unchanged; `statementSection` is editable metadata.
- Existing `type`, `normalBalance`, code and history fields are never modified by this
  phase's writes.

## 4. Template ownership resolution (D4/D5)

Pre-implementation inventory (dev database at the time):

- 154 `coa_template_accounts` rows; 26 of them without any statement columns:
  - 15 legacy `tenant = NULL` templates shared across entities;
  - 11 forked copies created for existing mapping parents.
- 22 `account_mappings` rows across 8 parent tenants.

Deterministic ownership rule applied:

1. Canonical seed templates use codes `STMT-1000 … STMT-8000` and are created **per parent
   accounting entity** (`tenant = parent tenant id`), 16 rows each.
2. Legacy `tenant = NULL` templates are **retained untouched** (do not delete, do not
   repurpose). They are not used for new mappings and remain visible for audit.
3. Forked templates that already back an existing mapping are left attached to that mapping
   parent (no re-parenting, no reassignment).
4. Mappings always reference templates by document id; therefore duplicate/flat codes
   (e.g. two `TL` rows for different parents, or legacy vs canonical) cannot cause a
   mapping to resolve to the wrong parent's template.
5. Seeding is idempotent on `(tenant, code)` and exposes `created[]` / `existing[]` so
   operators can see exactly what each run did. Cross-parent isolation is covered by an
   integration test.

## 5. Classification backfill (D6/D7)

`src/utilities/statementClassification.ts` implements a **pure** `classifyAccount()` with the
agreed precedence:

1. **explicit** — existing valid `statementSection` that is compatible with
   `financialStatement` (source `explicit`, confidence `high`). A conflicting or invalid
   explicit section is not accepted, falls through the chain below for review, and never
   silently overrides a valid stored classification;
2. **contra-name inference** — conservative regexes for accumulated depreciation,
   provision/allowance for doubtful/bad debts, sales returns/discounts/allowances, purchase
   returns/discounts (source `contra-inferred`, confidence `high`);
3. **account group** — verified group type/trail mapping to a section (source `group`);
4. **closing role** — `retained_earnings` / `accumulated_fund` equity (source
   `closing-role`, confidence `high`);
5. **ambiguous-name guard** — names that are genuinely ambiguous are refused and left
   unresolved with `requiresReview: true` (never guessed);
6. **verified type** — only where the type determines a single section (cash/bank asset →
   current asset, income, expense, equity-other; source `type`, confidence `medium`/`low`,
   `requiresReview: true`);
7. **unresolved** — no section, `requiresReview: true` (never guessed).

Additional rules:

- Ambiguous names are explicitly refused: suspense, clearing, adjustment, unallocated,
  temporary, "contra", generic "general expense", miscellaneous, interbranch, due to/from.
- "Sales Returns" / "Sales Discounts Allowed" resolve to `contra_income`; "Purchase Returns" /
  "Purchase Discounts Received" resolve to `contra_cost_of_sales`. None may become ordinary
  `income`, `cost_of_sales` or `operating_expense`; purchase returns must not become
  `contra_income` (sales returns legitimately are `contra_income`).
- "Accumulated Depreciation" resolves to `contra_asset`.
- Assets/liabilities with no current/non-current signal stay unresolved rather than guessed.

Execution and evidence (dev PostgreSQL):

- Dry-run (first): `scanned=752`, `changed=546`, `bySource={explicit:128,
  contra-inferred:33, group:483, type:30, unresolved:78}`, `requiresReview=135`.
- Apply: `applied=14` for the remaining rows (the earlier bulk had been written by the
  first apply), `failed=0` after allowing classification-context writes to legacy accounts
  whose historical `parent` link crosses tenants.
- Re-run dry-run: `scanned=752`, `changed=0`, `unresolved=78`, all unresolved
  `requiresReview` → idempotent.
- Reports: `scripts/phase531/reports/backfill-*.json`; endpoint
  `POST /api/gl-accounts/backfill-statement-sections` (`apply` defaults to dry-run).

Unresolved policy: `null` section + `requiresReview` in the report. No automatic
resolution, no default section, no report calculation change.

## 6. Mapping validation semantics (D8)

`src/utilities/accountMappingValidation.ts` adds:

- `sectionCompatible` — when both sides have an explicit section they must be equal;
  missing side may fall back to the template's section; both-null stays visible via
  `classificationUnresolved`.
- `contraCompatible` — a contra section never matches an ordinary section (and vice versa).
- `legacyTypeTolerated` — `type` mismatch is tolerated only when the sections agree
  (legacy accounts have immutable type after activity).
- `classificationUnresolved` — both sides unresolved is surfaced, not silently treated as
  compatible.

Activation (`isMappingActivatable`) = existing checks (`typeCompatible || legacyTypeTolerated`,
`financialStatementCompatible`, `currencyCompatible`, `templateActive`) **plus**
`sectionCompatible` and `contraCompatible`. Inactive templates remain invalid. Both sides are
revalidated whenever either account changes. Error text for blocked activation contains
"cannot be activated". No CTB calculation or CTB response contract changed.

## 7. Closing-account readiness (D9/D10)

Expected role per entity model:

| Entity (`isNonProfit`) | Expected `closingRole` | Expected section |
| --- | --- | --- |
| `false` (commercial) | `retained_earnings` | `equity_retained_earnings` |
| `true` (non-profit) | `accumulated_fund` | `equity_accumulated_fund` |

Readiness checks (all blocker codes are returned together, never short-circuited):

| Blocker | Meaning |
| --- | --- |
| `MISSING_CLOSING_ROLE` | no active account carries the expected role for this entity |
| `DUPLICATE_CLOSING_ROLE` | more than one account carries the expected role |
| `DUAL_CLOSING_ROLE` | both `retained_earnings` and `accumulated_fund` are configured |
| `CLOSING_ACCOUNT_WRONG_TENANT` | selected account belongs to another tenant (defensive) |
| `CLOSING_ACCOUNT_NOT_EQUITY` | selected account is not `type = equity`, or its section does not match the role |
| `CLOSING_ACCOUNT_INACTIVE` | selected account is not active |
| `CLOSING_ACCOUNT_NOT_POSTABLE` | `postingAllowed === false` |
| `CLOSING_ROLE_FLAG_MISMATCH` | expected role missing while the other role is configured |
| `MIXED_ORGANISATION_MODEL` | selected scope mixes commercial and non-profit entities (scope-level, reported only) |

Warnings: unresolved section on the closing account
(`CLOSING_ACCOUNT_SECTION_UNRESOLVED`) and the mixed-model explanation are warnings, not
blockers. Readiness never creates, selects, or reassigns accounts. The read-only endpoint is
`GET /api/closing-batches/readiness` (parent + every selected branch evaluated
independently). `ClosingBatches` now calls the same `evaluateClosingCandidates()` and refuses
(year-end closing error, no writes) when readiness is not `ready`; no closing calculation
changed.

Dev-data note: no account currently carries a closing role in the dev database, so every
entity reports `MISSING_CLOSING_ROLE`. This is expected and by design — no account is
auto-created.

## 8. Migration, scripts and endpoints

- Migration `src/migrations/20261209_120000_phase531_classification_foundation.ts`
  registered in `src/migrations/index.ts`; SQL in
  `src/migrations/phase531DataMigration.ts` (`PHASE531_SCHEMA_SQL`,
  `PHASE531_FORK_TEMPLATES_SQL`, `PHASE531_SEED_TEMPLATES_SQL`, `PHASE531_DATA_SQL`,
  `PHASE531_DOWN_SQL`). Environment-driven seeding delegates to
  `src/utilities/statementTemplateSeeding.ts`.
- `scripts/phase531/apply-data-migration.ts` — applies the same idempotent SQL through the
  Payload Drizzle connection (verified against PostgreSQL, safe to re-run).
- `scripts/phase531/backfill-statement-sections.ts` — dry-run/apply CLI producing the JSON
  reports under `scripts/phase531/reports/`.
- `scripts/phase531/readiness-check.ts` — read-only per-entity readiness summary.
- `POST /api/coa-template-accounts/seed-statement-templates` (super-admin) — idempotent
  seeding for an existing parent or all parents.
- `POST /api/gl-accounts/backfill-statement-sections` (super-admin) — dry-run by default.

Dev-only exception recorded: the classification apply context
(`phase531ClassificationBackfill`) bypasses unrelated legacy account validation (cross-tenant
`parent` links present in dev data) **only** for `statementSection` writes through the
backfill path. No other write path uses this context, and no account identity field is
touched.

## 9. Traceability to Phase 5.3.0.1 acceptance criterion #9

> "Decisions recorded in a plan document."

Satisfied by this document: taxonomy (D1/D2/D3), template ownership (D4/D5), backfill
precedence/unresolved handling (D6/D7), mapping tolerance policy (D8), readiness semantics and
mixed-model reporting (D9/D10), plus the dev-data exception and the explicit exclusions below.

## 10. Explicit exclusions

- No consolidated Balance Sheet or consolidated P&L implementation.
- No interbranch elimination.
- No change to existing report calculations or their response contracts (CTB, BS, P&L).
- No change to year-end closing calculations.
- No fix of the shared fiscal-period boundary defect in `src/utilities/fiscalPeriod.ts`.
- No automatic creation/selection/reassignment of closing accounts.
- No promoted mandatory (non-null) `statementSection`.
