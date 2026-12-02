# 07 — Migration and Implementation Roadmap

**Status:** Implementation plan only. No production code, schema, migration or UI was changed by this audit.
**Date:** 2026-12-02
**Depends on:** `04-problem-risk-register.md` (defect IDs), `05-proposed-unified-coa-architecture.md`, `06-ui-wireframe-specification.md`, `08-regression-protection-plan.md`.

---

## 1. Sequencing principles

1. **Fix the data-safety defects before the UI relies on the flows.** Several current workflows (account create validation, group edit, clone-from-parent, mapping create, import/export) are broken or unsafe; building the unified UI on top of them would only make wrong behaviour prettier.
2. **Read endpoints first, writes untouched.** New GET endpoints (`/meta`, `/:id/integrity`) unblock the UI without changing any write contract.
3. **One visible phase at a time.** Each phase is independently testable, independently revertible, and ends with the old path still available until its replacement is verified. Use a single feature flag `coa.unifiedUi` for the module shell; per-tab flags only if needed.
4. **No schema change to reach UI parity.** The unified experience is achievable on the existing collections. Any schema/backfill proposal is a separate decision after the UI is stable (Phase 9).
5. **Accounting engines are read-only consumers.** No phase changes `consolidatedTrialBalance.ts`, `consolidatedFinancialStatements.ts`, closing, opening balances or voucher posting. The only backend arithmetic touched is validation (and only where defective).
6. **Regression evidence per phase.** Every phase lists the tests that must pass before the next begins; doc 08 defines the full protection matrix.

Regression baselines to capture in Phase 0 (read-only, no fixture runs):

```
DB row counts: gl-accounts / account-groups / coa-template-accounts / account-mappings / journal-entries
Report snapshots (JSON) for the active fixture companies: trial-balance, consolidated-trial-balance,
consolidated balance-sheet, consolidated profit-loss, closing-readiness
Mappings snapshot: all 26 rows with validation flags
```

These snapshots are the comparison target for every later phase.

---

## 2. Phase 0 — Baseline, guardrails and rollback plan

**Goal:** make regressions detectable before touching code. No product changes.

| Item | Detail |
|---|---|
| Scope | Capture DB counts, report snapshots, mapping snapshot, current role matrix, current route/redirect inventory |
| Files | New: `docs/plans/coa-audit/baseline-*.json` (evidence only, or attach in PR description). No source edits |
| Backend | None |
| UI | None |
| DB/migration | None. SELECT-only scripts |
| Dependencies | none |
| Regression tests | Run existing unit suites and record results: root `pnpm test` (jest unit only — **do not run fixture-purging integration suites** during the audit; during implementation, run them only in an isolated test DB), `apps/billing` `pnpm test` (vitest) |
| Acceptance | Baseline artifacts committed with the first PR; rollback = revert the PR (no persistent state) |
| Risks | None (read-only). The main risk is skipping this phase and being unable to prove "unchanged". |

Also decide in Phase 0:

- The **feature flag mechanism** (existing `feature` nav support in `AnimatedSidebar`; add a build/runtime flag or query-param override for review).
- The **redirect policy** for `/account-mappings` (permanent redirect after Phase 6; keep 307 so query strings survive).
- The **offline policy** for structural writes (05 §6.2): descriptive edits queue, structural writes blocked.

---

## 3. Phase 1 — Backend safety and read support (no UI change)

**Goal:** correct the defects the unified UI depends on, and add the two read endpoints. Small PRs, each independently testable.

### 1a. `ACCT-009` false rejection (Critical, data-path)

- File: `src/utilities/accountingValidation.ts` L201 (`parentTenant !== tenant`).
- Change: normalise both sides (`extractID` / `String(...)`) before comparing; add a regression test reproducing the numeric parent tenant vs string form tenant case. Verified during audit by direct invocation with `parentTenant: 3, tenant: '3'` → currently rejected.
- Test: unit test in `src/utilities/__tests__/accountingValidation.test.ts` (or the existing validation test file).
- Acceptance: same-tenant child create passes; cross-tenant child still rejected with the same message.

### 1b. Account-group write authorization (Critical, security)

- File: `src/collections/AccountGroups/index.ts` L36-L38 (`update: scopedCreate`, `delete: scopedCreate`).
- Change: use `scopedUpdate`/`scopedDelete`, and add an ownership check in the hooks: a non-central user may only update/delete a group whose `tenant` equals the resolved tenant (or that is shared/global — then **super-admin only** until the ownership decision). Prefer a small helper in `src/access/tenantScoped.ts` rather than duplicating logic.
- Test: access unit tests (Jest) for illaka A trying to PATCH/DELETE illaka B's group → 403; central → allowed; shared group → super-admin only.
- Acceptance: existing group CRUD still works for the owning tenant; no cross-tenant write.

### 1c. Mapping integrity (High, consolidation)

- Files: `src/utilities/accountMappingValidation.ts`, `src/collections/AccountMappings/index.ts` hooks.
- Change:
  - require `parentTemplateAccount` to belong to `parentTenant` (explicit entity field if present, otherwise via `parentTemplateGroup.tenant`; if the template has no entity, reject with a clear message);
  - require `sourceAccount.tenant` to equal `sourceTenant`;
  - derive `scope` server-side from `sourceTenant`/`parentTenant` (`branch` unless equal), reject a client mismatch;
  - keep activation policy and all existing validation flags; never auto-deactivate existing mappings, only block activations/new writes.
- Also amend `coa-template-accounts`/`coa-template-groups` read access for mappers: `super-admin`, `admin`, and central roles scoped to their accounting entity (read-only). This is required for the Mappings tab to show a template picker for non-super-admin users; today the mapping write roles and template read roles do not overlap (audit finding).
- Test: mapping validation unit tests (existing + new ownership cases); collection access tests; a read-only revalidation of the 26 existing mappings to confirm none flip (if any flip, report, do not mutate).
- Acceptance: existing active mappings stay active; a cross-parent template is rejected with a reason; central-exec can list the entity's templates.

### 1d. New read endpoints

| Endpoint | Files | Contract |
|---|---|---|
| `GET /api/gl-accounts/meta` | `src/collections/Accounts/index.ts` (endpoint + `statementSections.ts` import) | `{ sections, sectionMeta, types, classes, normalBalances, closingRoles, protectedFields, warningCodes }`; same access as account read (`isBillingUser`); no tenant data |
| `GET /api/gl-accounts/:id/integrity` | same + `accountIntegrity.ts` | `{ hasActivity, isSystem, references, defaults, mappings, protectedFields, editableFields, canDeactivate, canDelete, deleteReasons }`; tenant-scoped to the account's tenant |
| `GET /api/account-groups/:id/usage` (optional) | `AccountGroups/index.ts` | `{ accounts, childGroups }` for the delete dialog |

- Both endpoints must use the same scoping as `scopedRead`; a branch user cannot read another tenant's integrity.
- Test: endpoint tests with a tenant-scoped user and a central user.

### 1e. `clone-from-parent` repair (High, broken workflow)

- File: `src/collections/Accounts/index.ts` L665-L780.
- Decision: **fix it** as the canonical "create account from parent template" path (preferred; the UI spec relies on it) rather than deleting it and reimplementing in the client.
- Change: use the object returned by `findByID` directly (not `{docs}`), resolve the target `account-groups` heading by name/type under the destination tenant (not by copying a `coa-template-groups` id into the `group` relation), copy classification (`class`, `financialStatement`, `statementSection`, `normalBalance`, `closingRole`, `currencyCode`, `postingAllowed`), set `sourceTemplateAccount`, and run normal validation/hooks (no `overrideAccess` bypass of tenant/validation).
- Test: unit/integration for a parent template → branch account; assert classification copied, group relation valid, second clone of the same code rejected.
- Acceptance: UI "Create from template" succeeds for a branch account; no template-group id ever reaches `gl-accounts.group`.

### 1f. Export correctness (High, bulk workflow)

- File: `src/collections/Accounts/index.ts` L787-L834.
- Change: export via `depth: 1` (or join in code) so `parentCode`/`groupPath` are populated; add `class`, `statementSection`, `closingRole`, `active`, `allowManualPosting`, `effectiveFrom` columns; stable column order; same tenant scoping; keep `?format=csv`.
- Test: unit test over a small fixture (or call the endpoint as super-admin and assert non-empty parent code where the DB has one).

### 1g. One canonical initialization routine (Medium)

- Current state: six divergent seeds (`/gl-accounts/seed-defaults`, `/account-groups/seed-defaults`, `/data-ops/seed-demo`, SetupWizard backfill, `statementTemplateSeeding`, `/seed-statement-templates`).
- Change: add **one** idempotent server action `POST /api/gl-accounts/initialize-chart` (name TBD) that creates the standard headings + accounts for the resolved tenant only (no parties/items/vouchers/FY), reusing the existing canonical seed data. Keep the old endpoints for compatibility but stop calling them from the unified UI.
- Test: call twice → second is a no-op (no duplicate codes); non-central users denied; tenant forced.

**Phase 1 exit criteria:** all listed unit tests green; existing mappings unchanged; report snapshots identical; no UI changes.

---

## 4. Phase 2 — Shared components and taxonomy (no visible change)

**Goal:** build the primitives in a new folder, unused by pages yet (or behind the flag), fully tested.

| Step | Files (new under `apps/billing/src/features/accounting/coa/`) | Reuse |
|---|---|---|
| 2a. Taxonomy hook | `lib/useAccountTaxonomy.ts` (calls `/gl-accounts/meta`) | none |
| 2b. Client validation | `lib/coaValidation.ts` + `lib/coaValidation.test.ts` | mirrors server rules, warning codes |
| 2c. Directory hook | `lib/useAccountDirectory.ts` (accounts + groups for active scope; tree/index builders; group paths) | `lib/api`, `useSyncState` |
| 2d. Capabilities | `lib/capabilities.ts`, `lib/useCapabilities.ts` + tests per role | `useTenant` |
| 2e. Primitives | `AccountStatusBadge`, `AccountScopeBadge`, `AccountSearch`, `AccountFilters`, `AccountTree`, `AccountTable` | `SearchBox`, `useSortSearch`, `usePagination`, `Pagination` |
| 2f. Classification fields | `AccountClassificationFields` (rewrite of dead `AccountClassificationForm`) | taxonomy hook |
| 2g. Picker | extend `components/AccountSelect.tsx` with type/scope filters, keep backward compatibility | existing consumers (`VoucherForm`, `TransactionLine`, `Settings`) |
| 2h. Details/integrity | `AccountDetailsDrawer` skeleton with Overview/Balance/Activity/Mapping/Dependencies | `Drawer`, `/balances`, `/journal-entries/ledger`, `/:id/integrity` |
| 2i. Form | `AccountForm` (all sections, protected locks, warnings) + tests | 2f, 2g, 2c |

- Tests: component tests with vitest + Testing Library (pattern: `AccountSelect.test.tsx`, `DataStatus.test.tsx`); snapshot-free assertions on labels/disabled states; role-by-role capability tests.
- Acceptance: components render in isolation; no page imports them yet; `pnpm --filter billing test` green; no bundle regressions beyond the new lazy chunk.
- Risk: scope creep in primitives. Keep them COA-specific where needed (`features/accounting/coa`), not generic.

---

## 5. Phase 3 — Module shell + Accounts tab (first visible change)

**Goal:** one place to manage GL accounts, replacing the Accounts page and its inline form under the flag.

| Step | Files | Detail |
|---|---|---|
| 3a. Shell | `CoaModulePage.tsx`, routes in `App.tsx` (replace L606 with `/accounts` shell + `/accounts/groups`, `/accounts/templates`, `/accounts/mappings` routes), tab gating | Reuse `PageGuide`/`DataStatus`; header/scope badge; permission panel |
| 3b. Accounts tab | `tabs/AccountsTab.tsx` | tree/table toggle, search/filters, URL state, load-all |
| 3c. Details + form wiring | `AccountDetailsDrawer.tsx`, `AccountForm.tsx` | create/edit/deactivate/delete preflight, inventory of protected fields |
| 3d. Empty state/init | accounts empty panel → `/gl-accounts/initialize-chart` | no demo data |
| 3e. Settings cleanup | `pages/Settings.tsx` L2512-L2745 → summary + link; rename default accounts section | keep `BillingSettings` defaults |
| 3f. Seed button removal | `pages/Accounts.tsx`/new tab: remove "Seed Demo Data" primary path | demo seeding stays in SetupWizard/DataOps |
| 3g. Offline policy | write blocking for structural mutations | `lib/api`/online detection; toasts |

- Backend: Phase 1d/1g only. No writes added.
- DB/migration: none.
- Depends on: Phase 1a, 1b, 1d, 1g, Phase 2.
- Regression tests: form validation (unit), created account appears in tree and reports unchanged; protected-field edit blocked; viewer sees no actions; illaka cannot create for another tenant; existing `/accounts` URL and `?q=`/`?sort=` deep links work; old page available if flag off (rollback).
- Acceptance (doc 06 §13 items 1-8 for Accounts): create/edit/deactivate/delete-preflight; scope badge correct for parent and branch; empty state initializes exactly groups+accounts; no duplicate form remains reachable.
- Risk: the flag must default **off** in production until sign-off. Rollback is flipping the flag; no data migration.

---

## 6. Phase 4 — Groups tab

**Goal:** one group manager; delete the two broken/duplicate ones.

- Files: `tabs/GroupsTab.tsx`, `GroupTree.tsx`, `GroupForm.tsx`; remove `AccountGroupModal` usage, the `manual`/group tabs of `CoaSetupModal`, and inline group state in `Accounts.tsx`.
- Backend: Phase 1b (authorization); optional `/account-groups/:id/usage`.
- Depends on: Phase 3 shell; Phase 1b.
- Tests: create/edit heading; delete blocked with children/accounts; shared (tenant-null) group read-only for non-super-admin; ownership badge; duplicate code warning shown (no false uniqueness claim).
- Acceptance: group hierarchy edits reflect immediately in Accounts tree; `AccountGroupModal` no longer imported anywhere; no PATCH to `/gl-accounts` from group editing.
- Risk: users relying on the old `CoaSetupModal` entry point lose it — replace with the Groups tab; keep the setup flow's "initialize" action reachable from the empty state.

---

## 7. Phase 5 — Templates tab

**Goal:** dedicated parent-level template management; delete the half-built CoaSetupModal templates tab.

- Files: `tabs/TemplatesTab.tsx`, `TemplateTable.tsx`, `TemplateForm.tsx`, `TemplateGroupTree` if groups are manageable (decide: template groups editable only if server supports it safely; otherwise read-only grouping).
- Backend: Phase 1c (entity-scoped read), Phase 1e (clone path).
- Depends on: Phase 2, Phase 1c/1e; tab shell from Phase 3.
- Tests: non-super-admin cannot write; entity scoping (parent A admin cannot see parent B rows after the access change); "Create from template" produces a valid branch account with copied classification; unassigned templates visible in an "Unassigned" bucket.
- Acceptance: template CRUD only where authorized; no `alert("Feature coming soon")`; no empty-body POST.
- Risk: changing template read access is an ACL change; test it explicitly. Roll back by reverting the access rule only.

---

## 8. Phase 6 — Mappings tab

**Goal:** consolidate mapping CRUD + unmapped triage into the module; retire `pages/AccountMappings.tsx`.

- Files: `tabs/MappingsTab.tsx`, `MappingTable.tsx`, `MappingDialog.tsx`, `MappingStatusBadge.tsx`; route redirect `/account-mappings` → `/accounts/mappings`.
- Backend: Phase 1c.
- Depends on: Phase 5 (template picker + entity-scoped templates), Phase 3 shell.
- Tests: create mapping for a branch source while parent is active (the current UI bug — fixed by resolving the accounting entity, not the active tenant); scope derived correctly; incompatible combos blocked with server reason; activate/deactivate; unmapped worklist matches `/unmapped`; illaka/viewer cannot see the tab.
- Acceptance: every existing active mapping still displays; no mapping rows are mutated by the UI phase; consolidated TB/BS/P&L snapshots unchanged; redirect preserves query string.
- Risk: highest regression surface (consolidation). Keep all validation server-side; do not "fix" existing mapping data in this phase.

---

## 9. Phase 7 — Import/export and bulk workflows

**Goal:** make bulk safe and consistent with the unified form.

- Export: wire the fixed export endpoint (Phase 1f) to `AccountExportDialog`; preview + count.
- Import (`src/collections/Accounts/index.ts` L500-L660):
  - unknown `parentCode` → row error (no silent null);
  - group lookup scoped by tenant (no cross-tenant attach by name);
  - unknown group → row error or explicit "create heading" choice, not silent;
  - row-level `errors` returned; `skipped` counter fixed;
  - atomic by default + explicit partial-import option (doc 06 §9);
  - classification columns (`statementSection`, `closingRole`) importable only after this phase; `class` unchanged; never import `openingBalance`;
  - predicates/hooks still run (`overrideAccess` does not bypass collection hooks — verified).
- UI: `AccountImportDialog` three-step flow; remove the old file-input path from the Accounts page.
- Depends on: Phase 3 (toolbar), Phase 1f, Phase 1d (`/meta` for validating section values).
- Tests: import fixtures for duplicate code, unknown parent, cross-tenant group name, missing required fields, classification columns; export round-trip (export → import into an empty test tenant) when an isolated DB is available.
- Acceptance: no partial "mystery" imports; every rejected row has a reason and row number; exported columns round-trip.
- Risk: users may have existing CSV templates; accept aliases, keep columns additive.

---

## 10. Phase 8 — Decommission, hardening and rollout

**Goal:** remove the old world, verify the whole experience, ship.

Steps:

1. Remove legacy components/pages: `pages/Accounts.tsx` (inline form + group state), `AccountFormModal.tsx`, `AccountsTable.tsx`, `AccountGroupModal.tsx`, `CoaSetupModal.tsx`, `pages/AccountMappings.tsx`, `AccountClassificationForm.tsx`, `hooks/useAccountSelection.ts`; remove their tests or migrate assertions to the new components.
2. Fix the two wrong-slug views (`TransactionHealth.tsx` L57, `TaxReconciliation.tsx` L90 → `gl-accounts`) or remove them from nav if out of scope.
3. Remove the `coa.unifiedUi` flag and the old `/accounts` render path; keep the `/account-mappings` redirect.
4. Full regression per doc 08: parent/branch isolation, parent-owned FY, existing GL/history, mappings/compatibility, `statementSection`, closing-role, opening-balance provenance, TB + consolidated, BS/P&L, vouchers.
5. Accessibility and responsive pass (doc 06 §11): keyboard, focus, 375/768/1440 widths, offline states.
6. Permission matrix test: one test per role asserting tabs and actions (UI) plus server 403s for direct calls.
7. Documentation: update `docs/coa-architecture-and-implementation-plan.md` with the "implemented reality" section; add a short admin guide for the unified module.

- DB/migration: none.
- Acceptance: no duplicate COA entry points remain in nav/routes; doc 06 §13 criteria all met; report snapshots unchanged except for the intentional export-format changes.

---

## 11. Phase 9 (optional, separate decision) — Data and classification cleanup

Not part of the UI implementation and not authorized by this audit. After the module ships, run a **read-only** data-quality report and decide separately:

| Finding (doc 04 / 09) | Candidate action | Why separate |
|---|---|---|
| 58/627 accounts with null `statement_section`; 520/627 null `financial_statement`; 40/108 unclassified templates | Re-run/fix classification backfill; surface "needs classification" filter | Changes report presentation; needs accounting sign-off |
| `closingRole = 'none'` on all 627 accounts | Closing setup workflow/data fill | Year-end behaviour |
| 62 normal-balance conflicts each in tenants 10/11; legacy reports inverted | Data correction + report regression | Changes live legacy reports |
| 26/61 groups tenant-null; 22 groups code `G` | Ownership backfill + uniqueness policy | Cross-tenant data decision |
| `postingAllowed`/`active` not enforced at posting (1 account has postings despite `posting_allowed=false`) | Add posting gate (journal validation) | Accounting engine change; separate phase |
| Account-level `openingBalance` vs `opening-balances` collection | Deprecate field (read-only in UI already) | Data provenance |

Any of these requires its own plan, backup and accounting sign-off.

---

## 12. Dependency and risk summary

| Phase | Depends on | Main risk | Rollback |
|---|---|---|---|
| 0 Baseline | — | none | revert PR |
| 1 Backend safety | 0 | ACL change on groups/templates could surprise users; mapping validation could block a legitimate new write | per-defect revert; no data mutation |
| 2 Components | 1d, 1g | unused code drift; bundle size | revert (unused) |
| 3 Accounts tab | 2, 1a/1b/1d/1g | visible UI change; empty-state seeding touches data (idempotent, tenant-scoped) | flag off → old page |
| 4 Groups | 3, 1b | loss of old setup entry point | flag off |
| 5 Templates | 3, 1c/1e | ACL/template scope behaviour | flag/per-tab off |
| 6 Mappings | 3, 5, 1c | consolidation regressions (highest) | flag off; redirect back to old page |
| 7 Import/export | 3, 1f, 1d | CSV compatibility | keep old import path until round-trip verified |
| 8 Decommission | all | deleting a still-referenced component | revert commit |
| 9 Data cleanup | separate | accounting/report changes | separate plan |

**Stop conditions:** if any report snapshot changes in a phase that is not supposed to change reports (all phases 1-8), stop and investigate before proceeding. If an existing mapping flips status or disappears, stop. If a role gains a capability not listed in 05 §5, stop.

---

## 13. Implementation checklist (copy into the first PR)

- [ ] Baseline snapshots captured (Phase 0)
- [ ] Phase 1 defects fixed with tests; report snapshots identical
- [ ] `/gl-accounts/meta` and `/:id/integrity` documented in the API notes
- [ ] Feature flag exists and defaults off
- [ ] Shared components have vitest coverage; capability tests per role
- [ ] No duplicate account/group form reachable with the flag on
- [ ] `/account-mappings` redirect preserves query strings
- [ ] Settings COA editor replaced by a link; default posting accounts untouched
- [ ] Offline structural-write blocking verified
- [ ] doc 08 regression suite executed and attached to the PR
- [ ] Legacy files deleted only after one release cycle with the flag on
