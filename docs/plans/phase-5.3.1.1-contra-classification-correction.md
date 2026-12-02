# Phase 5.3.1.1 — Contra Classification Correction & Evidence Reconciliation

**Date:** 2026-12-02
**Mode:** Controlled implementation
**Prerequisite:** Phase 5.3.1
**Verdict:** **COMPLETE**

---

## 1. Pre-change audit (read-only)

Inspected before any write:

- `src/utilities/statementClassification.ts`
- `src/utilities/statementSections.ts`
- `src/utilities/statementTemplateSeeding.ts`
- `src/utilities/accountMappingValidation.ts`
- `docs/plans/phase-5.3.1-classification-closing-readiness.md`
- `docs/plans/phase-5.3.1-completion-report.md`
- Live PostgreSQL (`docker compose exec db psql`, database `syasyah`).

### Finding

The **pure classification helper was already correct**: purchase returns resolve to
`contra_cost_of_sales`, sales returns to `contra_income`, and accumulated depreciation to
`contra_asset`. No accounting or classification code needed changing. The defects were:

1. **Documentation drift.** Decision log D6 described a precedence (`… group → verified type →
   contra-name inference → unresolved`) that contradicted both the implementation and §5 of the
   same document. §5 also stated purchase returns resolve to `contra_income`.
2. **Missing test coverage** for purchase/sales *discounts*, mapping-time contra rejection against
   ordinary income/operating-expense, and the correction idempotency.
3. **No narrow, idempotent correction path** for a contra account that is currently unclassified
   (the generic backfill preserves any valid stored section, so it cannot correct one).

## 2. Documentation reconciliation

Both Phase 5.3.1 documents now state one authoritative precedence, matching the implementation:

> explicit valid section → conservative contra-name inference → account group → closing role →
> verified type (single-section cases only) → unresolved

Contra examples now agree: **Sales Returns / Sales Discounts Allowed → `contra_income`**;
**Purchase Returns / Purchase Discounts Received → `contra_cost_of_sales`**;
**Accumulated Depreciation / provisions → `contra_asset`**.

- `docs/plans/phase-5.3.1-classification-closing-readiness.md` D6 and §5 corrected.
- `docs/plans/phase-5.3.1-completion-report.md` §4 corrected.

## 3. Narrow correction and before/after counts

New controlled, idempotent correction path:

- `src/utilities/contraClassificationCorrection.ts`
- `scripts/phase531/correct-contra-classifications.ts` (dry-run by default; `--apply`)

Rules: only contra‑named rows are considered; a `null` section is corrected; an already-correct
section is a no-op; **any other explicit section is reported as a conflict and never
overwritten**; contra-like names that do not match a specific rule are reported ambiguous.

Live PostgreSQL (`gl_accounts`, contra-named):

| Category | Section | Count |
| --- | --- | --- |
| Purchase returns | `contra_cost_of_sales` | 9 |
| Sales returns | `contra_income` | 9 |
| Accumulated depreciation | `contra_asset` | 15 |
| `Service Returns` (ambiguous) | `income` (unchanged, reported) | 3 |

Correction result: `scanned=672`, `eligible=0`, `already correct=45`, `conflicts=0`,
`ambiguous=3`, **`applied=0`**, `failed=0`. A second `--apply` also applied zero changes.

**Before-state = after-state by design:** no eligible (null) contra row existed, so no account ID
was changed. The three `Service Returns` rows (ids 175, 349, 521 — tenants 10, 11, 3) are left
untouched and flagged for manual review.

## 4. Preservation

- No account `type`, `normalBalance`, code, history or journal entry was modified.
- No explicit administrator classification was overwritten (conflicts are reported only).
- No template or mapping was re-parented; existing mapping references still resolve to the same
  template document IDs.
- Legacy `tenant = NULL` templates were not deleted.

## 5. Parent inventory and the four-versus-eight discrepancy

Persistent parent accounting entities (central, `parent_id IS NULL`, canonical coverage):

| Tenant id | Code | Canonical `STMT-*` templates |
| --- | --- | --- |
| 1 | SYASYAJ | 16 |
| 2 | ABCCOMP | 16 |
| 41 | ACC-A | 16 |
| 44 | ACC-B | 16 |

- Total: **4 parents × 16 = 64** canonical templates; every parent has 16 **distinct** codes.
- Branch/child tenants own **0** templates (no cross-parent leakage).
- Legacy `tenant = NULL` templates: 21, retained unused.
- Forked templates: tenant 41 has 3 (ACT-T100/T200/T900), tenant 44 has 2 (ACT-T100/T200), all
  with `tenant = mapping parent`.

**Why the earlier audit said eight:** the pre-cleanup dev database included ephemeral
integration-test parents (e.g. `P2`, `PR2`, and the Phase 5.2.x `p2`/`htpa`/`htpb` fixtures).
Those test tenants are transient; after fixture cleanup the persistent inventory is four. Live
DB currently still shows two residue tenants (`P2` id 138, `PR2` id 141) and legacy NULL-template
mappings created by integration tests — pre-existing test-harness residue, not persistent
entities, and **not** seeded (excluded from scope).

## 6. Migration files and idempotency

- No new schema migration was required: the taxonomy and columns already exist, and the
  correction produced zero data changes.
- The controlled correction uses the existing `scripts/phase531` data-script approach, is
  idempotent, and writes only `statementSection`.
- Evidence: `scripts/phase531/reports/contra-correction-dry-run-2026-12-02T16-24-26-555Z.json`
  and `contra-correction-applied-2026-12-02T16-24-38-926Z.json` (`applied: 0`).

## 7. Test results (real PostgreSQL / Payload, never skipped)

| Suite | Result |
| --- | --- |
| `src/utilities/statementClassification.test.ts` (unit) | pass (includes new discount + explicit-preservation cases) |
| `src/utilities/contraClassificationCorrection.test.ts` (unit, new) | pass (9 tests) |
| Combined unit run (2 files) | **28/28 passed** |
| `src/utilities/phase531Classification.integration.test.ts` | **16/16 passed** (3 new: purchase-return backfill, mapping rejection/tolerance, correction idempotency) |
| Phase 5.2.x regression (`consolidated-trial-balance`, `consolidated-tb-reconciliation`, `balance-sheet-provenance`, `account-mappings.payload/isolation/validation`) | **5 suites / 31 tests passed** |

Skipped tests: **0**. The integration suites fail loudly when Payload/PostgreSQL is unavailable.

Commands (host, Docker PostgreSQL exposed on 5433):

```bash
npx jest src/utilities/contraClassificationCorrection.test.ts src/utilities/statementClassification.test.ts
CI=true DATABASE_URI=postgresql://postgres:postgres@localhost:5433/syasyah \
  RESEND_API_KEY=re_test_dummy PAYLOAD_SECRET=test-secret \
  NODE_OPTIONS=--experimental-vm-modules npx jest \
  --config jest.integration.config.cjs phase531Classification.integration --runInBand --forceExit
DATABASE_URI=postgresql://postgres:postgres@localhost:5433/syasyah \
  RESEND_API_KEY=re_test_dummy PAYLOAD_SECRET=test-secret \
  node_modules/.bin/tsx scripts/phase531/correct-contra-classifications.ts [--apply]
```

Note: the default integration DB URL (`localhost:5432`) points at an older database without the
`statement_section` column; the live Docker database is on **5433**. The test bootstrap also
requires a non-empty `RESEND_API_KEY`, because `src/lib/email/resend.ts` constructs the client at
import time.

## 8. TypeScript comparison

Root `tsc --noEmit`: **21 pre-existing errors** (`src/collections/Accounts/index.ts`, missing `pg`
types). No new errors in any file touched by this phase.

## 9. Remaining drift / harness failures (pre-existing, not new)

- `src/collections/Accounts/index.ts` `docs`/type errors and the missing `pg` module types.
- Integration-test residue tenants (`P2`, `PR2`) and legacy NULL-template mappings in the dev
  database, plus ephemeral parents created by suites whose `afterAll` does not purge them.
- The default integration DB URL / `RESEND_API_KEY` harness requirements noted above.

None are caused by this phase.

## 10. Verdict

**COMPLETE.** Purchase-return classification is semantically correct and already persisted,
documentation matches the implementation, canonical template coverage is accounted for across the
four persistent parents, and all changes are verified against PostgreSQL without altering accepted
accounting calculations.
