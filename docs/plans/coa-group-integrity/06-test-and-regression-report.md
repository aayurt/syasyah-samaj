# 06 — Test and Regression Report

Phase 1.x — Chart of Accounts Group Integrity
Date: 2026-12-03 · Environment: local Docker stack (`proxy`, `app`, `billing`, `db`), origin `https://sysyah.local`

---

## 1. Automated tests added / updated

| File | Type | What it locks down |
| --- | --- | --- |
| `src/collections/AccountGroups/integrity.test.ts` | **new**, root Jest, mocked Payload | 17 tests: create requires tenant; update cannot change tenant; shared (`tenant=null`) rows edit only by super-admin; parent must be same company; level derived from parent; self-parent and cycle rejected; duplicate code per company rejected; same code across companies allowed; duplicate sibling name (case/whitespace variants) rejected; same name under different parent allowed; seed-defaults requires tenant, is idempotent per company, never reuses another company's headings |
| `src/collections/AccountGroups/access.test.ts` | existing | access/authorization helpers unchanged — still passes |
| `src/utilities/defaultChartOfAccounts.test.ts` | updated | `initializeChart` creates company-owned headings instead of adopting legacy shared (`tenant = null`) rows; shared row remains untouched; canonical heading count preserved |

The tests use an in-memory Payload stub (same pattern as the existing
`access.test.ts` / `defaultChartOfAccounts.test.ts`) so they need no database
and run in CI.

## 2. Targeted test run

```
pnpm exec jest src/collections/AccountGroups src/utilities/defaultChartOfAccounts.test.ts

PASS src/collections/AccountGroups/integrity.test.ts
PASS src/collections/AccountGroups/access.test.ts
PASS src/utilities/defaultChartOfAccounts.test.ts
Test Suites: 3 passed, 3 total
Tests:       29 passed, 29 total
```

## 3. Full regression suites

### 3.1 Root Jest (server)

Command: `pnpm exec jest --silent` (Jest + ts-jest, `**/*.test.ts`, `apps/billing` excluded)

```
Test Suites: 17 failed, 25 passed, 42 total
Tests:       110 failed, 368 passed, 478 total
```

**These are the same 17 suites / 110 tests that fail on the untouched baseline**
(before this phase's changes) and none of them is caused by this work:

| Failing suites | Category | Why it fails here |
| --- | --- | --- |
| 14 `*.pg.integration.test.ts` / `*.integration.test.ts` suites (AccountMappings ×4, ClosingBatches ×2, migrations phase531, balance-sheet ×2, consolidated ×4, fiscal-boundary, http-e2e) | PostgreSQL integration | Run from the host, which has no access to the `db` container / no `pg` module at root. Pre-existing environment limitation (they fail, not skip). |
| `src/collections/PayrollRuns/index.test.ts` | pre-existing stale unit test | Asserts `/generate`, `/:id/post`, `/:id/void` endpoints; the collection exposes `/batchNumber` / `approvalStatus` shape (failed before this phase). |
| `src/collections/JournalEntries/fiscal-year-persistence.test.ts` | pre-existing | Timezone comparison `2082-07-17T00:00:00.000Z` vs `2082-07-16T18:15:00.000Z` (failed before this phase). |

No failing suite or failing assertion is in a file changed by this phase, and
the failure count is unchanged from baseline. (The PG suites are additionally
not executable this way at all; their DB paths are exercised manually against
the Docker stack in §5 instead.)

### 3.2 Billing Vitest (UI)

Command: `cd apps/billing && pnpm exec vitest run`

```
Test Files  85 passed (85)
     Tests  769 passed (769)
```

Green. No test was skipped, removed or loosened for this phase.

### 3.3 Type checks

| Command | Result |
| --- | --- |
| `cd apps/billing && pnpm exec tsc --noEmit` | exit 0, clean |
| `pnpm exec tsc --noEmit` (root) | 10 errors, **all pre-existing** in integration tests only: `src/utilities/consolidated-statements.integration.test.ts` (8), `src/collections/AccountMappings/account-mappings.pg.integration.test.ts` (1), `src/collections/ClosingBatches/year-end-closing.pg.integration.test.ts` (1) — `Cannot find module 'pg'` / possibly-undefined. **0 errors in any changed file.** |

### 3.4 Formatting

`prettier --check` on changed root source/tests is clean. The generated file
`src/migrations/index.ts` keeps Payload's generated style (single added
import/registration line, not re-formatted). Billing files were not run through
the root Prettier config, per repo convention.

## 4. Migration verification (live DB)

See `04-data-migration-plan.md` for the full plan. Executed 2026-12-03:

| Step | Evidence |
| --- | --- |
| Pre-flight duplicates | `dup_tenant_code = 0`, `dup_tenant_parent_name = 0`, cross-tenant parents = 0 |
| Index creation | both `CREATE INDEX` succeeded (data satisfied the constraints) |
| Index presence | `pg_indexes`: `account_groups_tenant_code_uidx`, `account_groups_tenant_parent_name_uidx` |
| Duplicate rejected | inserting `code = ' 1 '` for tenant 3 → `23505` on `account_groups_tenant_code_uidx` |
| Cross-company allowed | same new code for tenants 3 and 10 → both accepted (rolled back) |
| Shared rows unaffected | 26 `tenant_id IS NULL` rows still present; index creation did not fail on duplicate `G` rows because the index is partial |
| No data drift | after all probes: 61 groups (35 owned + 26 shared), 627 accounts (516 grouped), 0 cross-tenant group links |

All probe statements ran inside `BEGIN … ROLLBACK`; the database row counts and
the group 91 audit timestamp are unchanged.

## 5. Live API verification

Real super-admin HTTP session against `https://sysyah.local` (better-auth
`/api/auth/sign-in/email`, cookie + Origin header). Details and messages in
`05-api-and-authorization-fixes.md` §5. All seven cases behaved as specified;
six were rejected writes and the seventh confirmed nothing changed. Verified
afterwards: `SELECT count(*) FROM account_groups WHERE code LIKE 'zzz%'` = 0.

## 6. UI verification (COA)

Opened `https://sysyah.local/app/accounts?coa=unified` in an authenticated
browser session for **Illaka 1 (SYAS-01)** after the changes:

- page renders the COA with `172 accounts` (matches DB for tenant 3);
- the headings filter lists exactly the nine canonical headings, each once:
  `Capital & Reserves, Current Assets, Current Liabilities, Direct Expenses,
  Direct Income, Fixed Assets, Indirect Expenses, Indirect Income,
  Long-term Liabilities` — the reported repeated `Current Assets` / `Fixed
  Assets` headings no longer appear;
- no shared legacy `G` headings are rendered in the entity's chart;
- the company switcher / tenant-scoped read still works (no auth or origin
  errors; no CORS/URL fallback needed).

The UI reads were already tenant-scoped before this phase; this run confirms no
regression from the hook/API changes.

## 7. Regression statement

- Accounting calculations, statement classification, closing roles, journal
  posting, opening balances and consolidated reporting code paths were **not
  modified**; billing Vitest (which covers reporting components) is fully green.
- No GL account or transaction was created, deleted or reclassified during
  testing; all API probes were rejected writes or rolled-back SQL.
- References preserved: 516 grouped accounts still point at the same heading
  ids; 0 cross-tenant links; 0 accounts attached to shared headings before and
  after.

## 8. Follow-up run (2026-12-03): view filter + seed cache freshness

- New helper `apps/billing/src/lib/coaInUse.ts` (`activityAccountIds`,
  `filterInUseAccounts`) covered by `apps/billing/src/lib/coaInUse.test.ts`
  (6 tests: debit/credit activity, zero rows, opening balances, ancestor
  retention, heading-chain retention, detached root account).
- `AccountsTable.emptyState.test.tsx` extended to 6 tests: in-use empty state
  with "Show all accounts", no account-based callout while filtered, and
  `accounts in use` header label.
- Billing Vitest: **87 files / 781 tests pass**; billing `tsc --noEmit` exit 0.
- No server collection, migration, calculation or access code changed in this
  follow-up; root targeted Jest re-run not required (reported in `07`).
