# 05 — API and Authorization Fixes

Phase 1.x — Chart of Accounts Group Integrity
Date: 2026-12-03

All fixes are server-enforced. The billing modals were changed only so the
happy path matches the new contract; a client that bypasses them still gets the
same rejections from the API.

---

## 1. Files changed

| File | Change |
| --- | --- |
| `src/collections/AccountGroups/index.ts` | Rewrote `beforeValidate` for ownership, parent integrity, code generation and uniqueness; `POST /seed-defaults` now tenant-scoped and requires `{ tenant }`; field comment updated |
| `src/collections/Accounts/index.ts` | `clone-from-parent`: resolve destination group only within the destination company; `import`: resolve `group` by name **within the importing tenant** (was global) |
| `src/utilities/defaultChartOfAccounts.ts` | `initializeChart` resolves existing headings by `(name, tenant)` only; no adoption of shared rows |
| `apps/billing/src/components/AccountGroupModal.tsx` | Create fails fast without a selected company; sends `tenant` on create only |
| `apps/billing/src/components/CoaSetupModal.tsx` | Create requires company; sends `tenant` on create only; update no longer sends `tenant`; loading state set before request |
| `src/migrations/20261210_120000_account_groups_integrity.ts` | New: partial unique indexes (see `04`) |
| `src/migrations/index.ts` | Registered the new migration |

Untouched: `src/access/tenantScoped.ts`, collection access functions, field
access, billing read paths (`apps/billing/src/pages/Accounts.tsx` was already
scoped in prior work), reporting/classification code.

## 2. Server-side rules now enforced

### 2.1 Ownership required on create

`beforeValidate` rejects every create without a `tenant`
(`overrideAccess` call sites must pass it explicitly, which all internal
seeders now do).

Live verification (`POST /api/account-groups`, super-admin session, no tenant):

```json
HTTP 400
{"errors":[{"message":"An account heading must belong to a company. Select the active company and try again."}]}
```

### 2.2 Ownership is immutable

On update, if the payload supplies a `tenant` different from the stored one the
hook throws **before** any write. Omitting `tenant` on update is fine (the
original is used for parent/uniqueness checks).

Live verification (`PATCH /api/account-groups/91` with `{"tenant":3}`; the row
belongs to tenant 200):

```json
HTTP 400
{"errors":[{"message":"The company ownership of an account heading cannot be changed. Create a new heading instead."}]}
```

Re-read after the attempt: group 91 still `tenant: 200`, `updatedAt` unchanged.

Only a super-admin may edit a legacy shared (`tenant = null`) heading; illaka and
viewer users are rejected. Creating a new shared heading is impossible through
the API.

### 2.3 Parent must belong to the same company

Parent resolution now uses the effective tenant (`requested ?? stored`) and
fetches the parent with `overrideAccess: false` in the request context, then
compares `parent.tenant` with the child's company.

Live verification (create for tenant 10 with `parent: 27`, a tenant-3 heading):

```json
HTTP 400
{"errors":[{"message":"A parent heading must belong to the same company."}]}
```

### 2.4 No self-parent, no cycles

Self-reference is rejected (`currentId` guard, so create-time null/undefined
parents are not confused with an id), and the parent chain is walked up to 32
levels before saving; an ancestor reference throws
`"A parent heading cannot be its own ancestor."`. These are covered by unit
tests (`integrity.test.ts`).

### 2.5 Per-company uniqueness (code + sibling name)

Normalisation: `trim` + collapse internal whitespace + lowercase for comparison;
stored value keeps the user's capitalisation. Updates exclude the row itself via
`id: { not_equals }`.

| Rule | Error |
| --- | --- |
| Code duplicate in company | `A heading with the code "1" already exists in this company.` |
| Sibling name duplicate in company | `A heading named "current assets" already exists in this company.` |

Live verification (both HTTP 400, shown verbatim in `06`):

- `POST {name:"ZZZ Probe", code:"1", tenant:3}` → code duplicate rejected.
- `POST {name:"current assets", code:"zzz-probe2", tenant:3}` → case-insensitive
  name duplicate rejected.

The same two rules are backstopped by the database indexes from `04`, so a race
that slips past the hooks fails loudly instead of creating a duplicate.

### 2.6 Seed endpoint

`POST /api/account-groups/seed-defaults`:

- `before`: matched existing headings by code alone and created rows with no
  tenant, so seeding a second company could reuse/skip the first company's
  headings.
- `after`: requires body `{ tenant }`, validates the tenant exists
  (`payload.findByID('tenants')`), resolves existing parents by
  `(code, tenant)`, creates every heading with that tenant, and reports
  `{ message, created, skipped, tenant }`. It is idempotent per company and
  never returns another company's rows in `createdByCode`.

Live verification without tenant:

```json
HTTP 400 {"error":"A company (tenant) is required to seed account headings."}
```

A re-run for the same company is covered by the unit test
(`integrity.test.ts` — "is idempotent per company"), and the write path is the
same tenant-guarded create.

### 2.7 Seeding and cloning create owned headings only

- `initializeChart`: existing group lookup is
  `{ and: [{ name }, { tenant }] }`; a shared legacy row is no longer adopted.
  Test: "creates company-owned headings instead of adopting legacy shared
  (tenant = null) rows".
- `clone-from-parent`: destination group is resolved within the destination
  tenant only.
- CSV `import`: group is resolved by `(name, tenant)` — previously a global
  name lookup could attach an imported account to another company's heading.
  (No such bad data exists; verified 0 cross-tenant group links.)

## 3. Authorization review (no weakening)

| Control | Before | After |
| --- | --- | --- |
| Collection access | `scopedCreate/Read/Update/Delete` | unchanged |
| Tenant immutability on update | not enforced | enforced — stricter |
| Create requires ownership | not enforced | enforced — stricter |
| Shared row edits | any allowed editor | super-admin only — stricter |
| Central roles | central may read/write via `resolveScopedTenant` | unchanged |
| Illaka/viewer read scope | own + shared legacy | unchanged (read-only shared) |
| Delete guard (children/accounts) | `beforeDelete` throws | unchanged |

No access function, role list or tenant-resolution helper was relaxed. The only
`overrideAccess` usages are internal seeders/migrations that already passed an
explicit tenant; no endpoint gained `overrideAccess: true`.

## 4. Client changes

`AccountGroupModal.tsx`:

- clicking Create/Save without a selected company now shows
  `Select a company before creating an account heading.` and sends no request;
- `tenant` is included in the create body, never in the update body (update
  omitting ownership is valid and protects against stale-session reassignment).

`CoaSetupModal.tsx`:

- custom heading creation requires the active company (error, no request);
- edit sends only mutable fields (`name`, `code`, `type`, parent, description);
- `setLoading(true)` is called before the request in both handlers so the modal
  cannot double-submit (the button is disabled while loading).

## 5. Live API verification summary

All calls used a real super-admin session against `https://sysyah.local` on
2026-12-03. Every case below was a **rejected write**, so the dev data is
unchanged (verified: no `zzz%` rows exist; group 91 unchanged).

| # | Request | Expected | Observed |
| --- | --- | --- | --- |
| 1 | `POST /api/account-groups` without tenant | 400 ownership required | ✅ 400, message 2.1 |
| 2 | `POST` duplicate code for same company | 400 | ✅ 400, message 2.5 |
| 3 | `POST` duplicate sibling name, different case | 400 | ✅ 400, message 2.5 |
| 4 | `POST /seed-defaults` without tenant | 400 | ✅ 400, message 2.6 |
| 5 | `PATCH` crossing company ownership | 400 | ✅ 400, message 2.2 |
| 6 | `POST` with parent from another company | 400 | ✅ 400, message 2.3 |
| 7 | Re-read mutated rows | unchanged | ✅ id 91 tenant 200, timestamps intact |

## 7. Follow-up (2026-12-03): DataOps seed ownership

`ensureAccountGroups()` in `src/collections/DataOps/index.ts` formerly fell back
to a shared (`tenant = null`) heading when the company had none with that code.
That was the last write path that could attach owned accounts to a shared
heading (and re-create cross-entity confusion). The fallback is removed: seeding
now reuses only the company's own rows and otherwise creates an owned copy,
matching the ownership policy in doc 02. `/data-ops/seed-demo` with
`seeds: ['accountGroups']` is the headings-only path used by the COA empty state
(no accounts, postings or balances created).

## 8. Follow-up (2026-12-03, Option A): same-tenant account parents

Cross-tenant `gl_accounts.parent_id` links made child accounts invisible in the
COA tree: 22 rows (11 in Parent SYASYAJ, 11 in ABCCOMP) inherited `parent_id`
values pointing at tenant 8 (SYAS-08) accounts from an earlier seeded copy.
Tenant-scoped reads cannot see those parents, so the accounts were neither
roots nor children: counted in the total, never rendered.

Applied repair (deterministic, no name matching):

- new migration `src/migrations/20261210_130000_account_parent_same_tenant.ts`
  (registered in `src/migrations/index.ts`) re-points a cross-tenant parent to
  the **same company's** account with the same `code`, only when the existing
  parent belongs to a different tenant. Idempotent; `down` is a no-op because
  restoring cross-company parents is never correct.
- applied to the dev database in one transaction; pre-change values were
  captured in `docs/plans/coa-group-integrity/assets/cross-tenant-parent-backup-20261203.csv`.

Verified: 0 cross-tenant parent links remain; every account in both companies is
reachable from a natural root (5 roots / 16 accounts per company; depth 2); no
cycles; no account, group, mapping, opening balance, journal or posting changed.

UI follow-up (same option): `AccountsTable.tsx` no longer presents an account-only
chart as a warning. The amber "No account headings set up for this company"
callout is replaced by a neutral sky-blue **Account-based chart of accounts**
note explaining that the accounts themselves form the hierarchy. The header now
shows `N of M accounts · 5 root accounts` instead of `· 0 headings`, and type
cards show `N accounts · account hierarchy` when that class has no headings.
"Create standard headings (no accounts)" remains available, but no heading rows
were created: no duplicates, no empty headings, and the zero-heading companies
stay as accepted in the owner decision (see `07`).

## 9. Follow-up (2026-12-03): cache invalidation after chart seeding

Chart seeding runs server-side (`POST /data-ops/seed-demo`), but the billing SPA
is cache-first: `list()` serves the IndexedDB copy until its 5-minute TTL
expires. After a seed the page therefore kept showing pre-seed counts
(e.g. `2 of 2 accounts`) even though the API/DB had 174 accounts.

Fix: both seeding paths now drop the tenant-scoped caches before reloading, so
the next `load()` is a cache miss and fetches fresh rows immediately.

| File | Change |
| --- | --- |
| `apps/billing/src/pages/Accounts.tsx` | `invalidateChartCache()` → `getEngine().invalidate('gl-accounts' / 'account-groups' / 'tax-types', tenant)` after `seedRecommendedCoa` and `seedStandardHeadings`, then `await load()` |
| `apps/billing/src/components/CoaSetupModal.tsx` | Same invalidation after `handleApplyStandard()` succeeds, before `onSuccess()` |

This is client cache hygiene only — no collection read path, access rule or
server response changed, so the authorization rules in sections 1–3 are
unaffected. Verified live: seeding ACC-B1 ("Acceptance Branch B1") then
reloading shows `15 of 174 accounts · 9 headings` with no manual IndexedDB
clear.

## 10. Follow-up (2026-12-03): seed actions silently queued offline

Owner report: "nothing is being seeded" after clicking the chart-of-accounts
seed buttons. The API and DB were healthy; the write never left the browser.

Root cause: `POST /data-ops/seed-demo` is a **two-segment** custom endpoint
(`/data-ops/seed-demo`). The outbox classifier treats writes with `≤ 2`
segments as standard CRUD, so the seed was queued as a `data-ops` collection
create. Batch sync has no `data-ops` collection and silently drops that
operation, so the click produced a success toast and no server write (confirmed:
outbox held `{collection:'data-ops', seq:1, conflict:null}` for >5 minutes,
`account_groups` count unchanged). The `lib/dataOps.ts` wrappers already passed
`immediate: true`; the two page-level call sites in `Accounts.tsx` (banner
"Create standard headings", "Seed Recommended Chart") and
`CoaSetupModal.handleApplyStandard()` did not.

Fix (client-side only, no server/collection/migration change):

| File | Change |
| --- | --- |
| `apps/billing/src/pages/Accounts.tsx` | Both seed actions now call `runSeedSelective()` (which sends `immediate: true`, invalidates the tenant caches and bumps the epoch) instead of raw `api()`; server `{ok:false,error}` is surfaced as a toast |
| `apps/billing/src/components/CoaSetupModal.tsx` | `handleApplyStandard()` now calls `runSeedSelective(tenant, ['accountGroups','accounts','taxTypes'])`, surfacing `{ok:false}` in the modal error area |
| `apps/billing/src/lib/dataOps.ts` | `SeedKey` gains `'vouchers'` so the full-chart seed list (which already sent it) stays type-checked |
| `apps/billing/src/lib/offline/index.ts` | `offlineRequest` throws "This action needs a server connection…" for data-ops paths instead of queueing them |
| `apps/billing/src/lib/offline/syncEngine.ts` | New pure helpers `isServerSynchronousPath()` + `partitionStrandedDataOps()` |
| `apps/billing/src/lib/sync/SyncEngine.ts` | `doFlush()` purges stranded `data-ops` outbox rows so older builds' mis-queued seeds cannot sit forever or replay later |

Verification: `apps/billing/src/lib/offline/syncEngine.test.ts` (4 tests) covers
the path classifier and stale-row partition. Full billing Vitest **88 files /
785 tests pass**; billing `tsc --noEmit` clean.

Live verification on `https://sysyah.local/app/accounts` (Parent **SYASYAJ**,
tenant 1, 16 accounts, 0 headings): clicking "Create standard headings" now
issues `POST /api/data-ops/seed-demo` immediately → `200
{ok:true, groups:9, chartOnly:true}`; header updates from `15 of 16 accounts ·
5 root accounts` to `15 of 16 accounts · 9 headings`; DB `account_groups`
tenant 1 = 9 rows; outbox empty; the stranded `data-ops` row was purged on the
next flush. No accounts, balances, mappings or journals were changed.
