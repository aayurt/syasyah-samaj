# 02 — Canonical Hierarchy and Ownership Rules

Phase 1.x — Chart of Accounts Group Integrity
Date: 2026-12-03

This document defines the target model. It is derived from the Phase 0–3 audit
(`docs/plans/coa-audit/05-proposed-unified-coa-architecture.md`,
`09-reporting-field-dependencies.md`) and from what the existing data and
reporting code actually support.

---

## 1. Ownership: a heading belongs to exactly one accounting entity

- Every `account_groups` row created from now on has a non-null `tenant`
  (company). The owning company is the **only** entity that can read the row for
  write purposes; illaka/viewer reads also see legacy shared rows (read-only).
- "Accounting entity" = the tenant whose books the chart belongs to. A parent
  (central) company and each branch (illaka) are **independent accounting
  entities**, each with its own chart. A branch's chart is **not** an alias of
  its parent's headings.
- Cross-entity reuse is a *copy*, not a *share*: seeds/clones create rows owned
  by the destination company (`initializeChart`, `ensureAccountGroups`,
  `clone-from-parent`, `import`).
- Rationale: a heading is part of an entity's chart structure. Sharing one row
  across entities means one entity's rename/reparent is visible in another's
  books and breaks per-entity reporting/authorization. The audit's field
  authority matrix already treats `tenant` as authoritative (`AUTH`), not
  display metadata.

## 2. Legacy shared rows (`tenant_id IS NULL`)

- Existing shared rows are **retained unchanged** and remain readable as
  "Shared (legacy)" data. They are compatibility data, not part of any entity's
  chart.
- No new shared rows can be created through the API (create without tenant is
  rejected server-side). No entity adopts a shared row: seeding and cloning
  create owned copies.
- They are read-only for non-super-admins. Super-admins may edit/delete them
  only as an explicit administrative cleanup, which is intentionally **not**
  performed in this phase (see `03-duplicate-resolution-matrix.md` — manual
  decision).

## 3. Hierarchy rules

1. **Parent must belong to the same company** as the child. Cross-entity
   parents are rejected.
2. **No cycles and no self-parent.** The write hook walks the parent chain
   (bounded to 32 levels) when a parent is set/moved.
3. `level` is derived from the parent chain (`parent.level + 1`; roots = 0) and
   is server-computed, not client-supplied.
4. Deletion stays guarded: a heading with child headings or accounts cannot be
   deleted (existing `beforeDelete`). Renaming/reparenting never deletes or
   moves GL accounts.
5. Current data is flat (all `parent_id` null, all `level` 0). The hierarchy is
   supported by validation but not imposed: creating a flat chart remains valid.

## 4. Uniqueness policy

| Constraint | Scope | Enforced by |
| --- | --- | --- |
| Heading **code** unique per company (case/whitespace-insensitive) | `(tenant, lower(btrim(code)))`, tenant non-null and code non-empty | write hook + partial unique index `account_groups_tenant_code_uidx` |
| Heading **name** unique among siblings (case/whitespace-insensitive) | `(tenant, parent, lower(btrim(name)))`; root siblings share the `parent = null` namespace | write hook + partial unique index `account_groups_tenant_parent_name_uidx` |
| Same code/name in **different** companies | allowed | — |
| Same name under **different parents** in one company | allowed | — |
| Legacy shared rows | excluded from both indexes | `WHERE tenant_id IS NOT NULL` |
| Auto-generated code (from name, slug style) | still checked against the per-company code rule | write hook |

Non-goals: no uniqueness is imposed across parents for names; no global code
uniqueness (would break the canonical `1`…`9` chart on every entity); no name
normalisation beyond trim/collapse-spaces/lowercase is stored (the stored value
keeps the user's capitalisation).

## 5. Field authority (unchanged from audit doc 09)

| Field | Authority | Notes |
| --- | --- | --- |
| `tenant` | **AUTH** | required on create; immutable on update (dedicated migration only) |
| `code` | **AUTH** | unique per company; auto-generated if blank |
| `type` | **AUTH** | drives normal balance; validated against parent/account use |
| `parent` | **AUTH** | same-company + acyclic; server recomputes `level` |
| `level` | derived | server-computed from parent chain |
| `name` | display | trim/collapse; sibling-unique |
| `description`, `sortOrder` | display | unchanged |

## 6. What intentionally did not change

- Statement classification (`statementSections.ts`,
  `statementClassification.ts`), closing roles, journal posting, opening
  balances and consolidated reporting logic — no changes.
- `account_groups` schema columns — no new column, no data rewrite. The only
  schema addition is two partial unique indexes (migration
  `20261210_120000_account_groups_integrity`).
- The 26 shared legacy rows and the 8 single-heading QA entities — retained.
- GL accounts, their mappings, history and balances — untouched; no IDs change.

## 7. Consequences for existing data

- All 35 company-owned headings already satisfy the new rules (verified: zero
  duplicate code/name-sibling rows, zero cross-tenant parents).
- The 26 shared rows are excluded from uniqueness — so the migration cannot
  fail on them, and duplicate `G` rows in the shared namespace remain allowed
  (pending a separate cleanup decision).
- Entities that seed via `initializeChart` after this change get owned copies
  instead of adopting shared rows; in the current database nothing referenced
  shared rows, so no account is re-pointed.
- Existing API clients that created groups without a tenant now receive a clear
  400 instead of silently creating shared data.
