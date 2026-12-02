# 05 — Proposed Unified Chart of Accounts Architecture

**Status:** Design proposal for the next implementation phase. Nothing in this document has been implemented; this audit was read-only.
**Date:** 2026-12-02
**Repo:** `syasyah-samaj` @ `4e242915`
**Companion evidence:** `01-existing-architecture-inventory.md`, `02-current-coa-data-model.md`, `03-existing-ui-comparison.md`, `04-problem-risk-register.md`, `08-regression-protection-plan.md`, `09-reporting-field-dependencies.md`.

---

## 1. Goal and constraints

The goal is **one common, consistent Chart of Accounts (COA) management experience** in `apps/billing`, without:

- merging the existing Payload collections (`gl-accounts`, `account-groups`, `coa-template-accounts`, `coa-template-groups`, `account-mappings`) into one entity;
- redesigning accepted accounting calculations (Phase 5.2.x consolidated Trial Balance, Phase 5.3.1 `statementSection` classification and closing roles, Phase 5.3.2 consolidated BS/P&L);
- weakening tenant / parent-entity authorization to make the UI easier to reuse;
- discarding account fields or legacy data.

The audit established that the system already has the **right four concepts**, but four *separate and inconsistent* front ends:

| Concept | Collection | Real owner | Current UI |
|---|---|---|---|
| GL accounts | `gl-accounts` | Tenant (parent entity or branch) | **two** CRUD screens: `pages/Accounts.tsx` + `AccountFormModal` + `AccountsTable`, and `pages/Settings.tsx` L2512-L2745 (a smaller second editor, see 03 §4) |
| Account groups | `account-groups` | Tenant (intended; not enforced) | three UIs: `AccountGroupModal`, `CoaSetupModal` "manual" tab, inline state in `Accounts.tsx` |
| COA template accounts/groups | `coa-template-accounts`, `coa-template-groups` | Parent accounting entity (intended; only role-scoped) | no dedicated UI; half-built "templates" tab in `CoaSetupModal` |
| Account mappings | `account-mappings` | Parent accounting entity | bare-bones `pages/AccountMappings.tsx` |

**Recommendation:** unify the *experience* (navigation, layout, shared components, validation, terminology, permissions presentation) while keeping the *entities, collections, permissions and accounting semantics separate*. One module, four tabs, four responsibilities.

---

## 2. Design principles

1. **Server is the only authority.** UI capability checks exist to avoid dead actions, never to grant access. Every write keeps its existing collection access + hooks. The UI must not add a "tenant override" anywhere.
2. **One concept, one interface.** A GL account is created/edited in exactly one component (`AccountForm`), used from every entry point (Accounts tab, details drawer, voucher "new account" if added later). An account group has one manager. A template has one manager. A mapping has one manager.
3. **Four entities, four tabs, no conflation.** Templates are a reference chart, not accounts. Mappings are consolidation metadata, not account fields. Groups classify accounts; they are not accounts.
4. **Scope comes from the server context.** `useTenant()`/`IllakaSwitcher` continue to define the active company. Server access helpers (`scopedRead`, `scopedUpdate`, `resolveUserAccountingEntityId`) stay authoritative. Parent-level tabs (Templates, Mappings) resolve the **parent accounting entity** from the authenticated user, not from a client-supplied tenant.
5. **Preserve protected history.** Descriptive edits stay possible; structural/classification edits follow `PROTECTED_ACCOUNT_FIELDS` and `validateSectionForStatement`. The UI explains *why* a field is locked instead of failing after save.
6. **No dead UI.** Empty states, disabled actions, permission-denied states are explicit; remove the placeholder/broken paths rather than polishing them (`alert("Feature coming soon")`, dead tabs, dead components).
7. **Boring, low-risk technology.** Reuse the existing UI kit (`LiquidButton`, `Modal`, `Drawer`, `SearchBox`, `Pagination`, `DataStatus`, `useSortSearch`, `usePagination`, `ReportFilterBar`) and existing endpoints. No new state library, no schema change in the first implementation phase.

---

## 3. Information architecture

### 3.1 Navigation

Current navigation (`apps/billing/src/App.tsx` L139-L142) has two Masters items: **Accounts** and **Account Mappings**. Both are visible to every billing user and are not role-gated (only `centralOnly` items are, e.g. consolidated reports L151-L153).

Proposed:

- **Masters → Chart of Accounts** (single item, `FolderTree` icon, `to: '/accounts'`). Keep `/accounts` as the canonical entry so existing bookmarks, command palette entries and tests continue to work.
- Remove the separate **Account Mappings** nav item; `/account-mappings` becomes a redirect to `/accounts/mappings` (see 3.2).
- The module shell renders tabs; **tab visibility is capability-driven** (Section 5) and the server still returns 401/403 for anything hidden incorrectly.

### 3.2 Routes and deep links

| Route | Tab | Audience | Notes |
|---|---|---|---|
| `/accounts` | Accounts | All billing roles (read); central + illaka writers | Default tab. Keeps current URL. |
| `/accounts/groups` | Groups | All billing roles (read); writers as scoped | Dedicated group hierarchy manager. |
| `/accounts/templates` | Templates | Parent-level only: `super-admin`, `admin` (read); `super-admin` (write) | Matches `CoaTemplateAccounts` access today (L32-L36). |
| `/accounts/mappings` | Mappings | Parent-level only: central roles (read/write); illaka/viewer read-only only if explicitly enabled later | Matches `AccountMappings` access (L37-L84). |
| `/account-mappings` | — | redirect | Server-side/replace redirect to `/accounts/mappings`, preserving any `?tenant=` query. |

Implementation options considered:

- **A. Separate pages per concept (status quo + cleanup).** Rejected: keeps four different layouts and duplicated components, which is the problem being solved.
- **B. One page with local tab state (no URL).** Rejected: breaks deep links, the back button, and existing external links; makes "open mappings" impossible to link.
- **C. One module, four sub-routes, one shell (recommended).** Shared header/tabs/components; each tab lazy-loads; URL state preserved for search/sort/filter; redirects protect old links.

Use `useSearchParams` for tab-local state (`q`, `sort`, `dir`, `type`, `status`, `class`, `group`, `page`) exactly as `Accounts.tsx` does today (L501-L520) so refresh/back/deep-link behave consistently.

### 3.3 Page shell

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Masters / Chart of Accounts                                                  │
│ Chart of Accounts                          [Company: SYAS-01 · Parent  ▾]   │
│ Manage the accounts, headings, parent templates and consolidation mappings.  │
│                                                                              │
│ [ Accounts 627 ] [ Groups 61 ] [ Templates 108 ] [ Mappings 26 ]             │
├──────────────────────────────────────────────────────────────────────────────┤
│ toolbar (tab-specific)                                                       │
├──────────────────────────────────────────────────────────────────────────────┤
│ tab content                                                                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

- Header shows the **active accounting scope** (parent vs branch) from `useTenant()` and the existing `IllakaSwitcher`; no new scope override.
- Tabs render only if the capability matrix allows; counts come from the same list calls the tab needs (no extra endpoints).
- The shell owns shared state: active scope, capability object, toast, error boundary, `DataStatus`.
- Tab content is a separate lazy component; each tab owns its data fetching to keep payloads small.

---

## 4. Concept model and ownership

### 4.1 GL account (`gl-accounts`)

The posting unit. Owned by exactly one tenant (parent entity or branch); code unique per tenant (`indexes: [tenant, code]`, `Accounts/index.ts` L146-L153). Lifecycle: create → activate/post → deactivate (no new postings, history kept) → optional delete only if unreferenced (`assertAccountDeletable`, `accountIntegrity.ts` L216-L246). Structural fields freeze after activity (`PROTECTED_ACCOUNT_FIELDS`, L58-L68), except descriptive fields.

The unified UI must make the **scope explicit**: an account in a branch is labelled "Branch SYAS-08"; a parent account is labelled "Parent". Cross-scope creation is never offered.

### 4.2 Account group (`account-groups`)

Classification heading (category / group / subgroup in the UI, levels 0-2). Groups can have a parent and a `level` (L110-L135), but in the current dev database **all 61 rows are level 0 with `parent_id` null** — the hierarchy exists in code, not in data. Groups are intended to be tenant-owned ("metadata only in v1" comment, `AccountGroups/index.ts` L232), and 26 rows currently have `tenant_id` null and are shared across tenants through `scopedRead`'s `tenant null` branch (`tenantScoped.ts` L70-L78).

Proposal: treat groups as **owned by the accounting entity** (parent entity for parent and branch operations), with the shared/global legacy rows kept read-only for compatibility until a separate data decision. The Groups tab labels a group's ownership ("Parent: SYAS-01", "Shared (legacy)") so users stop seeing duplicated `G` codes without explanation.

### 4.3 COA template account / template group

A parent-level **reference chart** used for mapping and (intended) cloning. Not an account; never appears in postings or balances. Templates are role-scoped today (super-admin/admin read; super-admin write, `CoaTemplateAccounts/index.ts` L32-L36) but not entity-scoped, and 39 of 108 template accounts have no tenant. The mapping engine accepts any template (`accountMappingValidation.ts` L20-L58) — see risk register.

Proposal: keep templates as a separate entity and a separate tab. Introduce an explicit **parent entity scope** on template groups/accounts (already modelled via `parentTemplateGroup.tenant`) and filter the UI by the resolved accounting entity. Mapping write validation must reject a template that does not belong to the mapping's parent entity. The data confirms the need: **14 of 26 existing mappings point at a template account whose `tenant_id` differs from the mapping's `parent_tenant_id`** (verified via SELECT), and the consolidated engine only reports this as a report-time exception (`mapping-scope-mismatch`), not as a write-time rejection.

### 4.4 Account mapping (`account-mappings`)

Consolidation metadata: source GL account (branch or parent) → parent template account. It is **not** a COA field and must not be editable from the account form. It stays a parent-level responsibility (create/update/delete restricted to central roles, L37-L84) because consolidated reporting depends on it (Phase 5.2.x).

Proposal: one Mappings tab with a parent-entity banner, a branch/source-account worklist, template picker, validation chips, activation/deactivation and an unmapped worklist. This replaces `AccountMappings.tsx`.

### 4.5 What is *not* merged

- Collections, Payload access rules, hooks and endpoints remain per entity.
- Templates remain a reference chart, not a shadow copy of `gl-accounts`.
- Groups remain a classification entity; mapping tables remain consolidation metadata.
- No account field is moved to a group/template/mapping, and no legacy field is deleted by this design.
- Fiscal years remain parent-owned (`FiscalYears`); the COA module does not change FY behaviour. Opening balances stay in `opening-balances`, not on the account.

### 4.6 Settings must stop being a second chart editor

`apps/billing/src/pages/Settings.tsx` L2512-L2745 contains a second, smaller GL-account CRUD surface (create form + inline list) whose field coverage does not overlap the full form: it can set `name`, `code`, `type`, `class`, `group`, but not description/opening balance/active/posting controls; the Accounts page form can set the rest but not `class`. The result is that **neither screen alone can create a complete account**, and the two screens read the chart differently (Settings uses `depth: 1` and no tenant query, with a silent `catch {}`; Accounts uses `depth: 0` and `useTenantQuery`).

Proposal: keep **only** the 14 posting-role default account mappings in Settings (they are a distinct concept — `BillingSettings` default posting accounts, not consolidated mappings), rename that section "Default posting accounts", and replace the inline chart editor with a "Manage chart" link to `/accounts` plus a read-only account count. This removes one of the two duplicate CRUD screens without touching the default-account workflow that blocks posting. The dead inline form state in `Accounts.tsx` is removed at the same time.

---

## 5. Permission and scope model

The UI renders **capabilities**, computed from the authenticated role (`useTenant()` exposes `isSuperAdmin`, `isAdmin`, `isCentral`, `isIllaka`, `isViewer`) plus the active scope. The server remains authoritative.

| Capability | super-admin | admin | central-exec / treasurer / auditor | viewer | illaka roles |
|---|---|---|---|---|---|
| View GL accounts (active scope) | ✅ all | ✅ all | ✅ all | ✅ read-only | ✅ own tenant only |
| Create / edit / deactivate GL accounts | ✅ | ✅ | ✅ | ❌ | ✅ own tenant only (server forces tenant) |
| Delete GL account | ✅ | ✅ | ✅ | ❌ | ✅ own tenant (server rules) |
| View groups | ✅ | ✅ | ✅ | ✅ | ✅ shared + own (server read allows all) |
| Create / edit / delete groups | ✅ | ✅ | ✅ | ❌ | ✅ own scope only (after fixing access, Section 8) |
| View templates | ✅ | ✅ | ⚠️ needs scoped read for mapping UI | ❌ | ❌ |
| Manage templates | ✅ | ❌ | ❌ | ❌ | ❌ |
| View mappings | ✅ | ✅ | ✅ (own accounting entity) | ⚠️ read-only, own tenant if assigned | ⚠️ own tenant read-only (server allows) |
| Manage mappings | ✅ | ✅ | ✅ | ❌ | ❌ |

Rules:

1. Tabs are shown only when at least read capability exists. Write actions are hidden/disabled with a reason; the server stays the final gate.
2. **Templates and Mappings are parent-level.** Their data source is `resolveUserAccountingEntityId(req.user)` on the server. The UI must not send an arbitrary `parentTenant`; it uses the resolved entity (for a branch-assigned central user, the parent). Today `AccountMappings.tsx` sends the *active tenant* for `tenant`, `parentTenant` and `sourceTenant` (L66-L90), which breaks when a branch is active — this is fixed by resolving the accounting entity, not by bypassing access.
3. **No tenant override in the UI.** The active company selector remains a navigation aid; list queries keep using `useTenantQuery()`; server-side scoping continues to filter.
4. Mapping creation must validate server-side that:
   - `parentTenant` equals the caller's accounting entity;
   - `sourceTenant` is the parent or one of its children;
   - `sourceAccount.tenant` equals `sourceTenant`;
   - `parentTemplateAccount` belongs to `parentTenant`;
   - `scope` is derived from `sourceTenant` (`parent` iff source tenant = parentTenant).
5. Deactivation/deletion of a group or account must be blocked with a **dependency reason**, not a raw error: existing `assertAccountDeletable` counts are surfaced through a read-only integrity endpoint (Section 7).

---

## 6. Component architecture

All components live under `apps/billing/src/features/accounting/coa/` (new folder) except generic primitives which stay in `components/`. Existing pages are migrated onto them and then deleted.

### 6.1 Shared components

| Component | Responsibility | Replaces / source |
|---|---|---|
| `CoaModulePage` | Route shell, header, scope badge, tabs, capability object, error boundary | new; replaces page-level chrome in `Accounts.tsx`, `AccountMappings.tsx` |
| `AccountTree` | Hierarchical rendering (type → group → parent → child), expand/collapse, keyboard support, row actions slot | tree logic currently embedded in `AccountsTable.tsx` |
| `AccountTable` | Flat sortable/paginated table with optional tree indentation, row click → details | table mode of `AccountsTable.tsx` |
| `AccountSearch` | Code/name search with debounced URL state; optionally searches group/description | `SearchBox` + `useSortSearch` (keep) |
| `AccountFilters` | Type, class, status, classification completeness, group, template-linked, branch | new (replaces ad-hoc filtering) |
| `AccountForm` | Single create/edit form + client-side mirror of server validation; classification section; protected-field locking | replaces `AccountFormModal.tsx` and the dead inline form in `Accounts.tsx`; recovers `AccountClassificationForm.tsx` |
| `AccountDetailsDrawer` | Read view: identity, classification, hierarchy, posting controls, balances, recent activity, mapping, dependencies; entry point for edit/deactivate | new; reuses `Drawer.tsx`, `LedgerModal` data endpoint |
| `AccountStatusBadge` | active / inactive / system / has-activity / protected | new |
| `AccountClassificationFields` | `type`→`class`→`financialStatement`→`statementSection` (options filtered by statement/type/contra) → `normalBalance` → `closingRole`; shows warning for unusual normal balance | rewrite of dead `AccountClassificationForm.tsx` |
| `AccountDependencyWarning` | Preflight dialog: references list, "deactivate instead", protected-field explanation | new; feeds from `GET /gl-accounts/:id/integrity` |
| `AccountPicker` | Searchable account selector with type/scope filters, code + name; used by vouchers, settings, opening balances, mappings | extend `AccountSelect.tsx` (currently used by `TransactionLine`, `VoucherForm`, `Settings`) |
| `AccountScopeBadge` | "Parent · SYAS-01" / "Branch · SYAS-08 of SYAS-01" / "Shared (legacy)" | new |
| `GroupTree` / `GroupForm` | Heading hierarchy manager with usage counts, type, code, parent, sort order; delete dependency message | replaces `AccountGroupModal.tsx`, `CoaSetupModal` manual tab, inline group state in `Accounts.tsx` |
| `TemplateAccountTable` / `TemplateAccountForm` | Parent reference chart, entity-scoped | new |
| `TemplateGroupTree` | Template classification groups, entity-scoped | new |
| `MappingTable` / `MappingForm` / `MappingStatusBadge` | Source-account worklist, template picker, validation chips, activate/deactivate, unmapped list | replaces `AccountMappings.tsx` |
| `AccountImportDialog` | Canonical CSV/XLSX import: column mapping, row-level errors, no partial surprises | reuse `ImportPreviewModal` + `importExport` |
| `useAccountDirectory` | Load accounts+groups for the active scope (cache via `useSyncState`); exposes tree, indexes, group paths | new hook; replaces per-page fetch logic |
| `useAccountCapabilities` | UI-only capability object | new |
| `useAccountTaxonomy` | Section/closing-role metadata from the server (`GET /gl-accounts/meta`) so UI options cannot drift from `statementSections.ts` | new |

Keep as-is: `LiquidButton`, `Modal`, `Drawer`, `SearchBox`, `Pagination`, `DataStatus`, `useSortSearch`, `usePagination`, `ReportFilterBar`, `ImportPreviewModal`, `ExportModal`, `PageGuide`.

Delete after migration (verified dead / duplicated):
- `components/AccountClassificationForm.tsx` (471 lines, only self-reference, `console.log` at L333/L405);
- `hooks/useAccountSelection.ts` (138 lines, never imported; it is a company/tenant hook misnamed as account selection);
- the unused `form`/`save`/`editing` state and `emptyForm` in `Accounts.tsx`;
- the "templates" and group-editing tabs of `CoaSetupModal.tsx`;
- `pages/AccountMappings.tsx` (replaced by the Mappings tab; redirect kept).

### 6.2 Data flow

```
useTenant() ──► active tenant (required for list calls)
      │
      ├─ Accounts tab: list('gl-accounts', {tenant}) + list('account-groups') ──► useAccountDirectory
      │      └─ writes: POST/PATCH/DELETE /gl-accounts via existing collection API
      │
      ├─ Groups tab: list('account-groups') + usage counts from gl-accounts
      │      └─ writes: /account-groups
      │
      ├─ Templates tab: resolve parent entity (server; capability) ──► list('coa-template-accounts', {parentEntity})
      │      └─ writes: /coa-template-accounts (super-admin only)
      │
      └─ Mappings tab: list('account-mappings') + /account-mappings/unmapped + list templates for entity
             └─ writes: /account-mappings (server validates entity + compatibility)

Details drawer: GET /gl-accounts/:id (depth 1) + GET /gl-accounts/:id/integrity + /journal-entries/ledger?account=…
```

All mutations continue through `lib/api.ts` (offline outbox + optimistic invalidation). **Offline policy for COA writes:** allow descriptive edits (name, description) to queue; block create/structural/classification/status/mapping changes while offline with an explicit toast ("Reconnect to change the chart structure"). Rationale: the server owns uniqueness, tenant assignment, protected-field and mapping compatibility checks; an offline structural write can only fail later and would leave the local cache inconsistent.

### 6.3 Validation responsibilities (mirror, never replace)

The form mirrors server rules for immediate feedback, but the server error remains displayed verbatim if it differs:

- required `name`, `code`, `type`; unique `code` per tenant (`ACCT-001..003`);
- parent same tenant + compatible type + no cycle (`ACCT-006..009`, cycle detection in `validateAccount` L96-L124);
- `statementSection` compatible with `financialStatement` (`validateSectionForStatement` in `statementSections.ts`, wired in `Accounts/index.ts` L1143-L1150);
- `normalBalance` unusual-for-type is a **warning**, not a block (`ACCT-008`, L184-L196) — currently never surfaced by the UI;
- protected fields after activity (`PROTECTED_ACCOUNT_FIELDS`), system accounts also cannot be deactivated (`assertAccountUpdateAllowed` L285-L305);
- delete blocked by references (`collectAccountReferences` L95-L140, `assertAccountDeletable`);
- group delete blocked by child groups/accounts (`AccountGroups/index.ts` L53-L74);
- mapping activation blocked by compatibility (`isMappingActivatable`, `mappingActivationError`).

Client-side validation must be a pure module (`coaValidation.ts`) with unit tests, so the same rules can be reused by `AccountForm`, the import dialog and the mapping form. The server modules stay the single source of truth where possible (single shared taxonomy endpoint).

---

## 7. Backend / API architecture

**No schema changes are required for the first implementation phase.** The unified UI can be built on the existing collections and endpoints. The following additive/safety changes are proposed.

### 7.1 New read-only endpoints

| Endpoint | Purpose | Why |
|---|---|---|
| `GET /api/gl-accounts/meta` | Return `STATEMENT_SECTIONS` metadata (label, statement, default type, normal balance, contra, closing role), account enums, `PROTECTED_ACCOUNT_FIELDS`, and the warning codes | Prevents the frontend from duplicating `statementSections.ts` and drifting; supports `useAccountTaxonomy` |
| `GET /api/gl-accounts/:id/integrity` | Return account id, hasActivity, system-account flag, references (`collectAccountReferences`), default-account bindings, mapping usage, protected/editable field list, group usage | Enables preflight UX for deactivate/delete/edit and the details drawer without guessing |
| `GET /api/account-groups/:id/usage` | Child groups + account counts (or include in integrity) | Group deactivate/delete preflight |

These are GET-only and reuse existing helpers (`collectAccountReferences`, `defaultMappingLabels`, `isSystemAccount`, `PROTECTED_ACCOUNT_FIELDS`). They must enforce the same scoping as `scopedRead` (never expose another tenant's references). Do not add a second write path.

### 7.2 Required safety fixes before the UI relies on the flows

1. **`ACCT-009` strict comparison (COA-006)** — `src/utilities/accountingValidation.ts` L201 compares `parentTenant !== tenant`; the SPA sends `tenant` as a numeric string (`AccountFormModal` body: `tenant: tenantId`), while parent `tenant` is a number. A same-tenant child account is rejected with "Parent account must belong to the same company." Normalise with `extractID`/`String()` on both sides. Add a regression unit test (verified by direct invocation during this audit).
2. **Account-group write authorization (COA-005)** — `src/collections/AccountGroups/index.ts` L37-L38 sets `update: scopedCreate` and `delete: scopedCreate`; `scopedCreate` does not filter by row tenant. Any illaka user can update/delete any group (including another tenant's). Use `scopedUpdate`/`scopedDelete` plus a tenant-ownership check in the hook; keep global (tenant-null) rows editable only by super-admin until the ownership data decision is made.
3. **Mapping template ownership and scope (COA-009, COA-012)** — `accountMappingValidation.ts` must require `parentTemplateAccount` to belong to `parentTenant` (via its template group / explicit entity field), and `sourceAccount.tenant` to equal `sourceTenant`; `scope` must be derived server-side, not trusted from the body.
4. **Template read scope (COA-012, COA-015)** — `coa-template-accounts`/`coa-template-groups` read is currently role-based only (`super-admin`, `admin`) with no tenant filter. Parent-level roles that may manage mappings (central-exec/treasurer/auditor) cannot read templates, so the current Mappings UI is empty for them; and an admin of one parent can read every parent's templates. Add an entity-scoped read rule for the mapping roles and filter by `parentTemplateGroup.tenant`/accounting entity.
5. **`clone-from-parent` endpoint (COA-010)** — currently always 400 (`findByID` result treated as `{docs}`, `Accounts/index.ts` L685-L689), assigns `data.group` from a `coa-template-groups` id into the `account-groups` relationship (L733-L742), and copies no classification fields. Either fix it (preferred, it is the "create branch account from parent template" workflow) or remove it and implement template→account creation in the unified UI explicitly. The current UI button is `alert("Feature coming soon")`.
6. **Import/export integrity (COA-022 plus export depth/classification gaps)** — export uses `depth: 0` (`Accounts/index.ts` L787-L834), so `parentCode`/`group` are always blank, and it omits `class`, `statementSection`, `closingRole`, `active`, `allowManualPosting`. Import (`L500-L660`) ignores `statementSection`/`closingRole`, silently drops an unknown `parentCode` or unknown group name (no row error), resolves groups by name without tenant scoping, and is non-atomic (partial creates + `skipped` counter never incremented). Fix export columns and import validation before advertising import/export as a safe bulk workflow; class/opening balance remain read-only/legacy in import.
7. **Seed consolidation** — six divergent seeding paths exist (see 02). The unified UI should expose **one** "Initialize standard chart" action, implemented by one server routine that is idempotent and tenant-scoped, reusing the existing seed data. Do not leave "Seed Demo Data" as a primary button in production (`Accounts.tsx` L560-L575 currently shows it when the account list is empty, but it seeds parties/items/vouchers too).
8. **Statement classification edit policy (COA-011)** — `statementSection`/`closingRole` are not in `PROTECTED_ACCOUNT_FIELDS` (deliberate for the Phase 5.3.1 backfill). The form should allow changing `statementSection` with a warning ("changes how this account appears in BS/P&L and mappings; confirm"), and `closingRole` only when no closing entry exists (or restrict to super-admin). This needs a policy decision; the recommended default is: statementSection editable by writers with warning + no history rewrite (reports recalculate presentation, not amounts); closingRole editable by super-admin/admin only, and protected once a closing batch has posted.
9. **Second chart editor in Settings** — `Settings.tsx` L2512-L2745 duplicates the account CRUD with a different field set and an unscoped, silently-failing read (`L808-L819`). Remove the editor, keep default posting accounts (see §4.6).
10. **Account form group dropdowns are empty** — `AccountFormModal.tsx` L192-L205 filters accounts/groups expecting object relations, but `Accounts.tsx` loads accounts at `depth: 0` (numeric `group`), so the category/group/subgroup selects render empty on `/accounts` (verified in 03). The unified form must build its hierarchy from the `useAccountDirectory` data (accounts + groups loaded together), not from mixed-depth relations.
11. **`AccountGroupModal` edits groups via the wrong collection** — for `level !== 'category'` it PATCHes `/gl-accounts/:id` (`AccountGroupModal.tsx` L155-L161), i.e. a group id is sent to the accounts collection. The unified Groups tab replaces this modal; until then, group editing is unreliable and must not be presented as working.
12. **Wrong collection slug `accounts`** — `TransactionHealth.tsx` L57 and `TaxReconciliation.tsx` L90 query `accounts` (taken by the auth plugin), not `gl-accounts`; those views silently show nothing. Fix or remove as part of the cleanup, not as part of the COA module.

### 7.3 Existing endpoints retained as-is

`GET /gl-accounts` (+ filters), `/balances`, `/:id/children`, `/:id/ledger`, `/tree`, `/export`, `/import` (with fixes), `/seed-defaults` (super-admin), `/backfill-statement-sections` (super-admin), `account-groups` CRUD + `/seed-defaults`, `coa-template-accounts`/`coa-template-groups` CRUD + `/seed-statement-templates`, `account-mappings` CRUD + `/unmapped`.

`/tree`, `/:id/children` and `/:id/ledger` are currently unused by the frontend (only `/journal-entries/ledger` is used by reports); they are a valid read-only basis for the details drawer, but the module can keep using the list response for the tree. Do not duplicate endpoints.

---

## 8. Canonical account field contract

Legend: **A** authoritative for accounting; **D** display/grouping; **V** validation; **L** legacy; **E** editable in form; **P** protected after activity (`PROTECTED_ACCOUNT_FIELDS`); **R** read-only.

| Field | Authority | Form behaviour | Notes |
|---|---|---|---|
| `tenant` | A (ownership) | R (scope badge) | Server-assigned for illaka; never a client override |
| `code` | A (identity) | E, P | Unique per tenant (`indexes`) |
| `name` | A/D | E (always) | Safe after activity |
| `description` | D | E (always) | Safe |
| `type` | A | E, P | Drives reporting/defaults; cannot change after activity |
| `class` | A/V | E, P | Compatibility with type; keep enum |
| `group` | A/D | E, P | Relation to `account-groups`; heading classification |
| `parent` | A/D | E, P | Self relation; same tenant + type compatibility + no cycles |
| `level` | D (derived) | R | Computed from parent chain by hook |
| `financialStatement` | A | E, P | Must be compatible with `statementSection` |
| `statementSection` | A (presentation) | E with warning (policy: not P) | Drives BS/P&L section and mapping compatibility |
| `normalBalance` | A | E, P; warning if unusual | Contra accounts are legitimate |
| `closingRole` | A | E (admin-only policy), not P today | Only `none`/`retained_earnings`/`accumulated_fund`; validated by closing readiness |
| `postingAllowed` / `allowManualPosting` | V (mapping/opening-balance validation only; **not enforced at posting**) | E, P (`postingAllowed`) | Do **not** label as a posting control; `allowManualPosting` is decorative today (doc 09 §4) |
| `controlAccount` | L (no consumer) | E, P | Decorative today; label as "subledger marker", not an enforced control |
| `reconciliationRequired`, `costCentreRequired`, `branchRequired`, `currencyCode`, `effectiveFrom` | V (currency/mapping) / L (effectiveFrom has no consumer) | E | No activity protection today; safe to keep editable; currency is validation-only (mono-currency product) |
| `status`, `active` | A (lifecycle intent; **not enforced at posting/reporting today**) | E (system/deactivation rules) | Prefer `status`; keep `active` in sync for compatibility; doc 09 flags the missing posting gate as a defect |
| `isSystem` | A | R | System flag |
| `openingBalance` | L | R (deprecated) | Do not edit from COA; opening balances live in `opening-balances` |
| `sourceTemplateAccount` | D (lineage) | R | Template lineage for audit; never inferred |
| `deletedAt` | L | R | Soft-delete marker; unused until a delete policy needs it |

The form is organised in these sections: **Identity** (code, name, description), **Classification** (type, class, financialStatement, statementSection, normalBalance, closingRole), **Hierarchy** (parent account tree picker, group select), **Posting & controls** (postingAllowed, controlAccount, reconciliationRequired, costCentreRequired, branchRequired, currencyCode, effectiveFrom), **Lifecycle** (active/status, isSystem read-only, source template read-only), **Context** (scope badge, created/updated).

The **classification** block must be the same component used for all account types; labels must use one vocabulary: "Account type", "Class", "Financial statement", "Statement section", "Normal balance", "Closing role". This removes the current drift (the page header says "Chart of Accounts", the form says "Class", the group modal says "category/group/subgroup", and templates use "template group").

---

## 9. Target workflows (contract for docs 06/07)

| # | Workflow | Primary tab | Server boundary | UI guard |
|---|---|---|---|---|
| 1 | Create a parent entity and initialize its COA | Accounts (empty state) | super-admin tenant create + one seed routine | "Initialize standard chart" explanation, no demo data |
| 2 | Create a branch and initialize its GL | Accounts | tenant create requires parent chart (Tenants hook) + template seeding/clone | explain branch inherits fiscal calendar; offer "create accounts from parent template" |
| 3 | Create a GL account | Accounts → New | `POST /gl-accounts` | shared `AccountForm`, scope-locked tenant |
| 4 | Edit details/classification | Details → Edit | `PATCH /gl-accounts/:id` | protected-field lock + warning |
| 5 | Manage groups | Groups | `account-groups` CRUD | usage counts, dependency block |
| 6 | Manage parent template accounts | Templates | `coa-template-accounts` CRUD | super-admin only, entity-scoped |
| 7 | Map branch → parent template | Mappings | `POST/PATCH /account-mappings` | entity-scoped pickers, validation chips |
| 8 | Resolve unmapped/incompatible accounts | Mappings | `/unmapped` + validation recompute | worklist, fix links |
| 9 | Safe deactivate account | Details / row action | `PATCH` status + integrity read | dependency dialog, "history kept" copy |
| 10 | View balances/transaction history | Details drawer | `/balances`, `/journal-entries/ledger` | read-only |
| 11 | Import/export bulk | Accounts toolbar | `/import`, `/export` | preview errors, canonical columns, atomic policy |
| 12 | Seed/initialize canonical chart | Accounts empty state | one seed routine | idempotent, tenant-scoped |
| 13 | Manage fiscal-year opening balances | existing Opening Balances page | unchanged | cross-link from Accounts, do not duplicate |

---

## 10. What remains separate (explicit)

- **Entities:** `gl-accounts`, `account-groups`, `coa-template-accounts`, `coa-template-groups`, `account-mappings` stay separate collections.
- **Responsibilities:** account lifecycle vs classification headings vs parent reference chart vs consolidation mapping. Only the *experience* is unified.
- **Permissions:** templates and mappings stay parent-level; branch users never get template/mapping write access. GL accounts stay tenant-scoped.
- **Accounting engines:** consolidated TB, BS/P&L, closing and opening-balance flows are not redesigned; this plan only reads their fields and preserves them (doc 08).
- **Legacy fields/data:** `openingBalance`, global account groups, global template rows and `active`/`status` duality are preserved; cleanup is a separate data decision.

---

## 11. Risks and non-goals

- **Risk: scope confusion.** Users may believe the active company selector grants cross-company editing. Mitigation: explicit `AccountScopeBadge`, disabled create when scope is branch/read-only, and no tenant input in forms.
- **Risk: hidden actions vs 403s.** Capability-driven rendering can drift from server rules. Mitigation: shared capability tests asserting each role sees only permitted actions; server errors still displayed.
- **Risk: mapping regressions.** Any change to mapping write validation can break consolidation. Mitigation: additive validation first, existing mappings revalidated read-only, never auto-deactivate, doc 08 regression suite.
- **Risk: import/export format changes.** Users may have saved templates. Mitigation: canonical columns are a superset; import accepts aliases; export adds columns, never removes existing ones.
- **Risk: removing the Settings chart editor** (05 §4.6) breaks users who create accounts from Settings. Mitigation: replace it in the same release with a prominent "Manage chart" link and keep the default-posting-accounts section there unchanged.
- **Risk: ACL tightening on groups/templates** removes a capability some users relied on (even if wrongly). Mitigation: ship the fix with the UI that shows the intended scope, and keep super-admin access to legacy global rows.
- **Non-goals:** new schema (Phase 1), merging entities, new accounting calculations, changing fiscal-year ownership, building a generic tree component library, redesigning vouchers/reports.
