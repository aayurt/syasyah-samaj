# 01 — Existing Account-Group Inventory

Phase 1.x — Chart of Accounts Group Integrity & Duplicate Heading Resolution
Date: 2026-12-03 · Database: `syasyah` (Postgres 16, local Docker) · Code: Payload 3.75 + Next 15

This document is the factual inventory produced in Stage A. Everything below was
read from the live dev database (`docker compose exec db psql`) and the current
source tree; nothing is inferred from the UI alone.

---

## 1. Group collections and code paths

| Concern | Location | Notes |
| --- | --- | --- |
| Collection definition | `src/collections/AccountGroups/index.ts` | slug `account-groups`; fields `code`, `name`, `type`, `parent`, `description`, `sortOrder`, `level`, optional `tenant` |
| Access control | same file → `src/access/tenantScoped.ts` | `scopedCreate/Read/Update/Delete`; COA-005 row scoping already fixed |
| Write hooks | `beforeValidate`, `beforeDelete` | see §3 for pre-fix gaps |
| Legacy seed endpoint | `POST /api/account-groups/seed-defaults` | hard-coded 25-heading tree |
| Canonical seeding | `src/utilities/defaultChartOfAccounts.ts` → `initializeChart()` | called by `POST /api/gl-accounts/initialize-chart` and legacy `/seed-defaults` |
| Data Ops seeding | `src/collections/DataOps/index.ts` → `ensureAccountGroups()` | for-profit/non-profit code sets `1`–`9` |
| Branch clone | `src/collections/Accounts/index.ts` → `POST /api/gl-accounts/clone-from-parent` | resolves group by name + type |
| CSV import | `src/collections/Accounts/index.ts` → `POST /api/gl-accounts/import` | resolved group by name **globally** (pre-fix) |
| Billing UI (legacy) | `apps/billing/src/pages/Accounts.tsx` | reads `account-groups` with tenant query; create/edit via modals |
| Billing UI (unified, flag off) | `apps/billing/src/features/accounting/coa/**` | read-only directory for this phase |
| Seed/setup UI | `apps/billing/src/components/CoaSetupModal.tsx` | creates/edits single groups; "apply standard" calls Data Ops seed |
| Group modal | `apps/billing/src/components/AccountGroupModal.tsx` | creates sub-groups from the legacy Accounts page |

## 2. Production-shaped data (live DB)

Totals:

| Metric | Count |
| --- | --- |
| `account_groups` rows | **61** |
| — company-owned (`tenant_id` not null) | **35** |
| — shared legacy (`tenant_id` null) | **26** |
| — with a non-null parent | **0** (every group is flat today) |
| GL accounts | 627 |
| — attached to a heading | 516 |
| — ungrouped (`group_id` null) | 111 |
| Accounts whose group belongs to a different tenant | **0** |
| Accounts attached to shared (`tenant_id` null) groups | **0** |

Group ownership by tenant:

| Tenant id | Code | Type | Headings | Grouped accounts | Total accounts |
| --- | --- | --- | ---: | ---: | ---: |
| 3 | SYAS-01 | illaka | 9 | 172 | 172 |
| 10 | SYAS-08 | illaka | 9 | 172 | 173 |
| 11 | SYAS-09 | illaka | 9 | 172 | 172 |
| 41 | ACC-A | central | 1 | 0 | 5 |
| 44 | ACC-B | central | 1 | 0 | 3 |
| 157 | P2 | central | 1 | 0 | 9 |
| 160 | FBND | central | 1 | 0 | 2 |
| 191 | P532 | central | 1 | 0 | 9 |
| 194 | PMIX532 | central | 1 | 0 | 1 |
| 197 | PR2 | central | 1 | 0 | 3 |
| 200 | BSEP | central | 1 | 0 | 2 |
| 1, 2, 4–9, 12, 42, 43, 45, 158, 159, 192, 193, 195, 198, 199 | — | — | 0 | 0 | 0–17 each |

Seeded canonical sets (tenants 3, 10, 11) contain exactly one heading per code:

```
1 Current Assets · 2 Fixed Assets · 3 Current Liabilities · 4 Long-term Liabilities
5 Capital & Reserves · 6 Direct Income · 7 Indirect Income · 8 Direct Expenses · 9 Indirect Expenses
```

Single-heading tenants:

| Tenant | Heading id | Code | Name | Created |
| --- | ---: | --- | --- | --- |
| 41 ACC-A | 38 | `ACC-G-ASSET` | Acceptance Assets | 2026-12-02 10:16 |
| 44 ACC-B | 39 | `ACC-G-ASSET-B` | Acceptance Assets B | 2026-12-02 10:16 |
| 157 P2 | 74 | `G` | G | 2026-12-02 16:53 |
| 160 FBND | 75 | `G` | G | 2026-12-02 16:53 |
| 191 P532 | 87 | `G532` | G532 | 2026-12-02 17:10 |
| 194 PMIX532 | 88 | `GMIX532` | GMIX532 | 2026-12-02 17:10 |
| 197 PR2 | 90 | `G` | G | 2026-12-02 17:22 |
| 200 BSEP | 91 | `G` | G | 2026-12-02 17:22 |

Shared legacy rows (all `tenant_id` null, zero children, zero accounts):

| Code | Name | Rows |
| --- | --- | ---: |
| `G` | G | 18 |
| `G532` | G532 | 5 |
| `GMIX532` | GMIX532 | 3 |
| **Total** | | **26** |

Created 2026-12-02 during integration/QA runs; no GL account or child heading
references any of them (`gl_accounts.group_id` count = 0, `parent_id` = null).

## 3. Duplicate findings (verified by SQL, not by eye)

| Check | Result |
| --- | --- |
| Duplicate `(tenant_id, lower(trim(code)))` among company-owned groups | **0** |
| Duplicate `(tenant_id, parent_id, lower(trim(name)))` among company-owned groups | **0** |
| Duplicate names within the same tenant (any parent) | **0** |
| Cross-tenant parent links (`parent` tenant ≠ child tenant) | **0** |
| Orphan parents / self-parents / cycles | **0** |
| Repeated codes across different tenants (`1`…`9` on 3/10/11) | 27 rows — **legitimate**, one chart per accounting entity |

Conclusion: there are **no duplicate headings inside any single entity**. The
repeated `Current Assets` / `Fixed Assets` / `G` headings the user saw were the
result of:

1. the legacy COA page and Settings summary reading `account-groups`
   **without a tenant filter**, so all 61 groups from every company rendered
   together (fixed earlier in this workstream by the tenant query + reload on
   company switch), and
2. 26 legacy shared (`tenant_id` null) rows created by test data, which every
   illaka/viewer read includes by design.

## 4. Pre-fix write-path gaps found in code (not in data)

| # | Gap | Consequence |
| --- | --- | --- |
| G1 | `beforeValidate` did not require `tenant` on create | API/UI could create shared headings (all 26 null rows came this way) |
| G2 | `beforeValidate` allowed changing `tenant` on update | a heading could be silently reassigned across entities |
| G3 | Parent lookup accepted any tenant; no cycle walk | cross-entity parents / loops possible via API |
| G4 | No uniqueness check on `code` per tenant or sibling `name` | retries/concurrent requests could create identical headings |
| G5 | `POST /account-groups/seed-defaults` matched existing rows by **code only** and created with **no tenant** | a second company's seed would collide with/reuse the first company's headings |
| G6 | `initializeChart` reused shared `tenant = null` headings by name | a company could pin accounts to global mutable headings |
| G7 | `clone-from-parent` resolved groups with `tenant own OR tenant null` | cloned accounts could land in shared headings |
| G8 | CSV import resolved `group` by name **globally** | an imported account could attach to another company's heading |
| G9 | Group modals sent `tenant` only when the page had one selected; updates always sent it | tenant-less creates, and future immutability violation |

These gaps are the actual defect; the data happened to be clean. See
`05-api-and-authorization-fixes.md` for the fixes and `06` for verification.

## 5. Reference surface (what must be preserved)

Foreign keys into `account_groups` (Postgres):

| Referencing table | Constraint |
| --- | --- |
| `account_groups` | `parent_id` → `account_groups(id)` `ON DELETE SET NULL` |
| `gl_accounts` | `group_id` → `account_groups(id)` `ON DELETE SET NULL` |
| `payload_locked_documents_rels` | admin document locks only |

No template, mapping, opening-balance or journal table references
`account_groups` directly (`account_mappings` has no `account_group_id` column;
templates use their own `coa_template_groups` collection). Therefore fixing
group ownership does not rewrite any GL, journal, opening-balance or mapping
record, and no heading needs to be deleted to make references consistent.

## 6. Out-of-scope observations (documented, untouched)

- **111 ungrouped accounts** exist across 10 entities that also have zero
  headings (tenants 1, 2, 8, 42, 43, 45, 158, 192, 193, 199). These are legacy
  accounts created before headings were seeded. Assigning them to headings is a
  data-classification decision, not a duplicate/ownership fix — left for a
  separate approved task.
- Tenants 41 and 44 have accounts but their single generated heading is not
  referenced by any account. Legitimate separate entities; retained.
