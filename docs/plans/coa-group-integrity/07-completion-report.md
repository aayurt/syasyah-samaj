# 07 — Completion Report

Phase 1.x — Chart of Accounts Group Integrity & Duplicate Heading Resolution
Completed: 2026-12-03 · Origin: `https://sysyah.local` · Database: `syasyah` (Postgres 16, local Docker)

---

## 1. Outcome in one paragraph

The reported duplicate/inconsistent headings were **not** in-entity duplicates:
the database contains 35 company-owned headings and 26 legacy shared
(`tenant_id = null`) test rows, with zero duplicate codes, zero duplicate
sibling names, zero cross-tenant parents and zero cross-tenant account links.
What generated the repeated `Current Assets` / `Fixed Assets` / `G` headings was
(a) a legacy COA page that read groups without a tenant filter (fixed earlier in
this workstream) and (b) legacy shared rows that every non-central reader is
allowed to see. The real defect was in the write paths — headings could be
created without an owner, could be moved between companies, parents were not
tenant-checked, duplicates were not rejected, and seeding/cloning/importing
could adopt shared or foreign headings. Those paths are now server-enforced and
backed by two partial unique indexes. No heading, account, mapping, opening
balance or transaction was deleted, moved or reclassified.

## 2. Deliverables

| Doc | Contents |
| --- | --- |
| `01-existing-group-inventory.md` | live DB inventory (61 groups), code-path map, duplicate findings |
| `02-canonical-hierarchy-and-ownership.md` | target ownership/hierarchy/uniqueness policy |
| `03-duplicate-resolution-matrix.md` | row-level classification: resolved / retained / manual |
| `04-data-migration-plan.md` | index migration, pre-flight, apply/rollback, verification |
| `05-api-and-authorization-fixes.md` | every server/UI change + live API evidence |
| `06-test-and-regression-report.md` | tests, regressions, migration verification, UI verification |
| `07-completion-report.md` | this report |

## 3. Files changed

Source:

1. `src/collections/AccountGroups/index.ts` — ownership required/immutable,
   same-company parents, cycle/self-parent guards, level derivation, per-company
   code + sibling-name uniqueness (case/whitespace-insensitive), super-admin-only
   edits of shared rows, tenant-required/tenant-scoped `seed-defaults`.
2. `src/collections/Accounts/index.ts` — `clone-from-parent` resolves groups in
   the destination company only; CSV `import` resolves `group` by
   `(name, tenant)` instead of a global name lookup.
3. `src/utilities/defaultChartOfAccounts.ts` — `initializeChart` looks up
   existing headings by `(name, tenant)` only; no shared-row adoption.
4. `apps/billing/src/components/AccountGroupModal.tsx` — no tenant-less create;
   sends `tenant` on create only.
5. `apps/billing/src/components/CoaSetupModal.tsx` — company required for
   create; tenant not sent on update; loading guard added.

Schema / migration:

6. `src/migrations/20261210_120000_account_groups_integrity.ts` — **new**.
7. `src/migrations/index.ts` — registers the migration.

Tests:

8. `src/collections/AccountGroups/integrity.test.ts` — **new** (17 tests).
9. `src/utilities/defaultChartOfAccounts.test.ts` — updated (8 tests).

Unrelated pre-existing uncommitted edits (`apps/billing/src/pages/Accounts.tsx`,
`Settings.tsx` from the earlier tenant-scoping fix) were left as-is. No commit
was made.

## 4. Migration ids

| Migration | Registered as | Applied in dev |
| --- | --- | --- |
| `20261210_120000_account_groups_integrity` | `migration_20261210_120000_account_groups_integrity` (`src/migrations/index.ts`, last entry) | Yes — the two `CREATE UNIQUE INDEX` statements were run directly via `psql` on 2026-12-03 and verified in `pg_indexes` |

Reason for direct application: this dev database is maintained by Payload's dev
push flow (`payload_migrations` contains only the bootstrap `dev` row) and the
`payload migrate` CLI currently crashes on an unrelated pre-existing test file
in the migrations directory (risk R1 below). The migration file remains the
source of truth for environment-based deploys.

Indexes created:

- `account_groups_tenant_code_uidx` — unique `(tenant_id, lower(btrim(code)))`
  where tenant and code are non-empty; shared rows excluded.
- `account_groups_tenant_parent_name_uidx` — unique
  `(tenant_id, COALESCE(parent_id,0), lower(btrim(name)))` where tenant exists.

## 5. Group counts by tenant — before / after

No group row was created, deleted or moved, so before = after. Verified by SQL
after migration and probes.

| Tenant | Code | Type | Headings before | Headings after | Decision |
| --- | --- | --- | ---: | ---: | --- |
| 3 | SYAS-01 | illaka | 9 | 9 | retain (canonical) |
| 10 | SYAS-08 | illaka | 9 | 9 | retain (canonical) |
| 11 | SYAS-09 | illaka | 9 | 9 | retain (canonical) |
| 41 | ACC-A | central | 1 | 1 | retain (independent entity) |
| 44 | ACC-B | central | 1 | 1 | retain (independent entity) |
| 157 | P2 | central | 1 | 1 | manual — empty QA heading |
| 160 | FBND | central | 1 | 1 | manual — empty QA heading |
| 191 | P532 | central | 1 | 1 | manual — empty QA heading |
| 194 | PMIX532 | central | 1 | 1 | manual — empty QA heading |
| 197 | PR2 | central | 1 | 1 | manual — empty QA heading |
| 200 | BSEP | central | 1 | 1 | manual — empty QA heading |
| 20 other tenants | — | — | 0 | 0 | none |
| **shared (`tenant_id` null)** | — | — | **26** | **26** | manual — legacy QA rows |
| **Total** | | | **61** | **61** | |

Account linkage (unchanged): 627 GL accounts, 516 grouped, 111 ungrouped;
0 accounts attached to a group of another tenant; 0 accounts attached to shared
groups.

## 6. Disposition of every group

| Disposition | Rows | Notes |
| --- | ---: | --- |
| Resolved by code (no row required deletion) | 0 data rows | the defect was in write paths; duplicates were prevented/blocked going forward |
| Retained — valid owned headings | 35 | 27 canonical (`1`–`9` × 3 entities) + 2 Acceptance entities + 6 empty owned QA headings (manual) |
| Manual decision — legacy shared rows | 26 | `G`×18, `G532`×5, `GMIX532`×3; inert, unreferenced, excluded from uniqueness; safe to delete only with owner approval |
| Manual decision — empty owned QA headings | 6 | tenants 157/160/191/194/197/200; no references; entity-level test data |
| Out of scope — ungrouped accounts | 111 | 10 entities with accounts but no headings; classification task, not a duplicate fix |

No two groups were merged, no name-only merge was performed, no empty group was
deleted, no tenant reassignment happened.

## 7. Preserved references

| Reference | Before | After |
| --- | --- | --- |
| `gl_accounts.group_id` → headings | 516 accounts, 0 cross-tenant, 0 shared-group | unchanged (verified after migration) |
| `account_groups.parent_id` | all null | unchanged |
| Mappings / templates | no FK to `account_groups`; template groups unchanged | unchanged |
| Journal entries, opening balances, transactions | untouched | untouched |
| Heading ids used by reports | all 35 owned ids | unchanged |

## 8. Authorization test results

| Test | Result |
| --- | --- |
| Create without company (API) | rejected 400 `An account heading must belong to a company.` |
| Change company ownership (API) | rejected 400 `The company ownership of an account heading cannot be changed.` — row unchanged |
| Parent in another company (API) | rejected 400 `A parent heading must belong to the same company.` |
| Duplicate code in company (API) | rejected 400 `A heading with the code "1" already exists in this company.` |
| Duplicate sibling name, different case (API) | rejected 400 `A heading named "current assets" already exists in this company.` |
| `seed-defaults` without company | rejected 400 `A company (tenant) is required to seed account headings.` |
| Access functions / roles | unchanged; no `overrideAccess` relaxation; shared-row edits super-admin only |

## 9. Migration verification

Pre-flight (0 duplicates in both dimensions) → indexes created → presence
confirmed in `pg_indexes` → duplicate-insert probe rejected with `23505` →
cross-company same-code probe accepted inside a rolled-back transaction →
post-probe data identical (61 groups, 627 accounts, 0 cross-tenant links).
Details in `04` §4 and `06` §4.

## 10. Regression results

| Suite | Result |
| --- | --- |
| Targeted root Jest (AccountGroups + initializeChart) | **3 suites / 29 tests pass** |
| Full root Jest | 25 suites / 368 tests pass; 17 suites / 110 tests fail — **identical to pre-existing baseline**, all in unrelated DB-integration suites plus two pre-existing stale unit tests (`PayrollRuns`, `JournalEntries` fiscal-year timezone) |
| Billing Vitest | **85 files / 769 tests pass** |
| Billing `tsc --noEmit` | exit 0 |
| Root `tsc --noEmit` | 10 pre-existing errors, all in untouched integration tests; 0 in changed files |
| COA UI (Illaka 1) | 172 accounts, 9 canonical headings each once, no shared headings, no origin/auth errors |

Accounting calculations, statement classification/closing roles, journal/OB
history and consolidated reporting were not modified.

## 11. Remaining risks and manual decisions

1. **26 legacy shared rows** (`tenant_id` null) and **6 empty owned QA headings**
   remain. Safe-removal candidates; deletion requires explicit owner approval
   (no destructive data action was taken). They are read-only for non-super-admins
   and excluded from the uniqueness indexes, so they cannot cause duplicates.
2. **111 ungrouped accounts** on 10 legacy entities need a separate
   classification/heading-assignment task; not part of this scope.
3. **Migration CLI landmine (pre-existing):** `pnpm payload migrate:*` fails to
   load because `src/migrations/phase531Classification.pg.integration.test.ts`
   is picked up by Payload's migration reader (`ReferenceError: beforeAll is not
   defined`). Before relying on `payload migrate` in CI/production, move that
   test out of `src/migrations/` (e.g. to `src/utilities/`). This predates the
   change and is unrelated to the new migration; dev was migrated via equivalent
   SQL.
4. **Payload dev push vs custom indexes:** the two indexes are not part of the
   Payload schema snapshot but are ordinary Postgres objects; the pre-existing
   custom index `gl_accounts_tenant_code_idx` demonstrates dev push does not
   drop them. If a future `payload db:push` ever drops them, re-run the
   migration/SQL.
5. **One code per company** is now a hard policy; if a legitimate use case for
   duplicate codes within an entity appears, it requires a policy revision and a
   new migration.
6. **Appearance of duplicates across entities is correct by design** — canonical
   `1`…`9` repeat per accounting entity and must not be merged. Any future
   "duplicate heading" report must query within a tenant.

## 12. Acceptance checklist

| Criterion | Status |
| --- | --- |
| Coherent per-entity hierarchy / ownership | ✅ required + immutable + same-company parents + acyclic; seeded data already coherent |
| In-scope duplicates resolved or documented | ✅ zero in-entity duplicates found; 26+6 ambiguous rows documented as manual decision |
| Cross-parent repeats independent | ✅ policy enforced; cross-tenant repeats allowed and documented as legitimate |
| Uniqueness policy enforced | ✅ hooks + both partial unique indexes verified live |
| Server-side parent/branch authorization | ✅ same-company parent, immutable tenant, scoped reads; live-tested |
| Idempotent init | ✅ `initializeChart` / `ensureAccountGroups` / `seed-defaults` tenant-scoped; covered by tests |
| No GL/transaction reference loss | ✅ 516 grouped accounts unchanged; no rows deleted or moved |
| COA UI shows no unintended duplicate headings | ✅ UI check on Illaka 1 |
| Automated tests | ✅ added 17 integrity tests; 769 billing tests green |
| Accounting/consolidated reporting regressions pass | ✅ reporting code untouched; full billing suite green; root failures identical to baseline |

## 13. Follow-up: "headings disappeared" confusion (2026-12-03)

After the ownership fix, the COA page correctly showed **0 headings** for
companies that never owned any. The old page had filled that gap with every
other company's headings plus the 26 legacy shared rows — the same unscoped read
that produced the duplicate-heading confusion. Verified per company:

| Entity | Accounts | Owned headings | COA page |
| --- | --- | --- | --- |
| Illaka 1 (SYAS-01) | 172 | 9 | headings rendered once each, no callout |
| Parent SYASYAJ | 16 | 0 | 16 accounts shown ungrouped + new explanatory callout |
| ABCCOMP, SYAS-06, POB532, B532, ACC-A1/A2, ACC-B1, B2, PBP | 2–17 | 0 | same callout |

Those zero-heading companies created **accounts that act as their own
structure** (e.g. `1000 Assets`, `1100 Current Assets`, `1110 Cash in Hand`), so
they never used `account_groups`. Bulk-seeding 25 standard headings into them
would add empty headings (the same "empty zero-account headings" annoyance) —
so no data was seeded automatically.

Changes in this follow-up:

- `apps/billing/src/components/AccountsTable.tsx` — when a company has accounts
  but zero headings, show an explicit callout (accounts are ungrouped, balances
  and postings unaffected, headings are never shared across companies) with
  **Create standard headings (no accounts)** and **Structure & Headings**
  actions.
- `apps/billing/src/pages/Accounts.tsx` — `seedStandardHeadings()` calls
  `POST /data-ops/seed-demo` with `{ chartOnly: true, seeds: ['accountGroups'] }`,
  i.e. headings-only, tenant-scoped; no accounts, postings or balances touched.
- `src/collections/DataOps/index.ts` — `ensureAccountGroups` no longer falls
  back to shared (`tenant = null`) rows; seeding always creates the company's
  own copy. Closes the last shared-adoption path in the write layer.
- New test `apps/billing/src/components/AccountsTable.emptyState.test.tsx`
  (3 tests: callout shown + action fires; hidden with headings; hidden with no
  accounts).

Verification: billing `tsc` clean; billing Vitest 86 files / 772 tests pass;
targeted root Jest 2 suites / 22 tests pass. No data changes.

**Remaining manual decision:** whether to (a) leave zero-heading companies as
account-as-structure, (b) run the headings-only action for specific companies,
and (c) delete the 26 legacy shared + 6 empty owned QA headings. None of these
is performed automatically.

**Owner decision (2026-12-03):** leave zero-heading companies as
accounts-as-structure. No automatic heading seeding, no legacy/shared heading
deletion, and no account→heading remapping was performed; the explanatory COA
callout is the accepted UX.

**Follow-up accepted (2026-12-03): Option A — fix links + clean hierarchy.**
The owner chose to keep account-only company charts but repair their hierarchy
instead of seeding headings. Applied and verified:

- 22 cross-tenant `gl_accounts.parent_id` links repaired to the same company's
  same-`code` account (11 Parent SYASYAJ, 11 ABCCOMP) by migration
  `20261210_130000_account_parent_same_tenant`; 0 cross-tenant parents remain,
  all 16 accounts per company reachable from 5 natural roots, no cycles.
- COA UI presents those charts as account-based hierarchy with a neutral
  explanatory note and `N root accounts` counts; the amber warning callout is
  gone, no headings are created, no empty headings or duplicate codes appear.
- Other zero-heading companies (SYAS-06, POB532, B532, ACC-A1/A2, ACC-B1, B2,
  PBP) receive the same presentation automatically; companies with headings
  (Illaka 1/8/9) are unchanged (e.g. Illaka 1 still `15 of 172 accounts ·
  9 headings`, no banner).
- Verification: billing `tsc` clean; billing Vitest 86 files / 773 tests pass;
  targeted root Jest 2 suites / 22 tests pass. No GL account, group, mapping,
  opening balance, journal or posting was created, deleted or remapped.

**Follow-up accepted (2026-12-03): "view all vs only with data" toggle + seed
freshness.** Owner asked for a view toggle on the COA page and a recommendation;
default view is **All accounts**, with an opt-in "Only with balances or
activity" filter.

- New `apps/billing/src/lib/coaInUse.ts` — pure, display-only filter.
  "In use" = non-zero opening balance for the selected fiscal year **or** any
  non-zero journal debit/credit (all-time trial balance). Ancestor accounts and
  their group/heading chain are always kept, so hierarchy never breaks; headings
  without remaining accounts are dropped from the count. Nothing is written,
  hidden at the database level, deleted or reclassified.
- `apps/billing/src/pages/Accounts.tsx` — toggle in the toolbar (persisted to
  `localStorage` `billing.coa.inUseOnly`), lazily fetches
  `/journal-entries/trial-balance?from=1970-01-01&to=<today>` on first use,
  resets when the company switches, and reverts the filter with a toast if the
  activity fetch fails.
- `apps/billing/src/components/AccountsTable.tsx` — header reads
  `N of M accounts in use · K headings`; dedicated neutral empty state ("No
  accounts with balances or activity" + "Show all accounts") when the filter
  matches nothing; the account-based-chart callout is suppressed while filtered.
- Cache freshness: after `seed-demo` (standard chart from the COA page, headings
  only, and from `CoaSetupModal`) the tenant-scoped `gl-accounts`,
  `account-groups` and `tax-types` caches are invalidated before `load()`, so
  counts update immediately instead of after the 5-minute TTL (see `05` §9).
- Tests: `coaInUse.test.ts` (6) + `AccountsTable.emptyState.test.tsx` extended to
  6; billing Vitest **87 files / 781 tests pass**; billing `tsc --noEmit` clean.
- Live verified on `https://sysyah.local/app/accounts` for **ACC-B1
  (Acceptance Branch B1, tenant 45)** after seeding the standard structure:
  all-accounts view `15 of 174 accounts · 9 headings`; in-use view
  `2 of 2 accounts in use · 2 root accounts` (the two pre-existing
  `ACC-B1-CASH` / `ACC-B1-DUES` accounts, which carry data); toggling back
  restores `15 of 174 accounts · 9 headings`; the choice survives reload.

Screenshot: `assets/coa-in-use-filter.png` — ACC-B1 (tenant 45) with "Only with
balances or activity" enabled: header `2 of 2 accounts in use · 2 root
accounts`, showing `ACC-B1-CASH` and `ACC-B1-DUES` only.

## 14. Follow-up: chart seed buttons did nothing (2026-12-03)

Owner report after the toggle work: "nothing is being seeded". The seed never
reached the server — `POST /data-ops/seed-demo` (two path segments) was
misclassified by the outbox as a standard CRUD write and queued as a
`data-ops` collection create that batch sync silently drops. The
`lib/dataOps.ts` wrappers already used `immediate: true`; the page/modal call
sites did not.

Fix: `Accounts.tsx` (both seed actions) and `CoaSetupModal.handleApplyStandard`
now go through `runSeedSelective()`, `SeedKey` includes `'vouchers'`, and the
offline engine refuses to queue data-ops paths while `doFlush()` purges rows
stranded by older builds. New pure helpers in `lib/offline/syncEngine.ts` are
unit-tested (`syncEngine.test.ts`, 4 tests).

Verification: billing Vitest **88 files / 785 tests pass**, `tsc --noEmit`
clean. Live on tenant 1 (Parent SYASYAJ, 16 accounts / 0 headings): "Create
standard headings" → immediate `200 {ok:true, groups:9}`, header `15 of 16
accounts · 9 headings`, DB `account_groups` = 9 rows, outbox empty. No
accounts/balances/mappings/journals touched. Details: `05` §10.
