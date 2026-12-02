# 02 — Current COA Data Model (as implemented)

Status: read-only audit artifact — Phase 5.3 COA architecture audit.
Companion to `01-existing-architecture-inventory.md` (surface inventory) and
`04-problem-risk-register.md` (risk IDs). Evidence is `file:line` plus SELECT-only queries
against the local dev database; DB figures are from the 2026-12-02 snapshot. **No writes.**

Labels: **VERIFIED** = confirmed in source or by query; **INFERRED** = reasoned from source
and consistent with observed data; **UNVERIFIED** = could not be confirmed here.

---

## 1. Vocabulary — five stores, four distinct business concepts

The word "COA" currently covers **four business concepts that are not interchangeable**, plus
a fifth container entity that exists only to hold template accounts.

| Business concept | Store (slug / table) | Owned by | What it really is | Not to be confused with |
|---|---|---|---|---|
| **GL account** | `gl-accounts` / `gl_accounts` | one **tenant** (parent or branch); `tenant` required | The actual posting account. Only this table is referenced by journals/reports | Not a template; not a mapping |
| **Account group / heading** | `account-groups` / `account_groups` | optional tenant; `NULL` = global/shared (metadata only) | Classification tree for GL accounts (`gl_accounts.group`). Accounts may also nest via `gl_accounts.parent` | Not a template group; not the account tree |
| **COA template account** | `coa-template-accounts` / `coa_template_accounts` | **parent accounting entity** (`tenant` optional, 39 NULL rows exist) | Parent-level blueprint intended to be cloned into branch GL accounts | Not a posting account; not a mapping |
| **COA template group** | `coa-template-groups` / `coa_template_groups` | parent entity (`tenant` optional, "metadata only") | Hierarchy container for template accounts only | Not an `account-groups` row |
| **Account mapping** | `account-mappings` / `account_mappings` | parent entity (`parentTenant`) + source tenant (`sourceTenant`) | The only cross-entity link: branch GL account ↔ parent template account, with compliance flags | Not a GL account; not a parent link |

Additional lineage field: `gl_accounts.source_template_account` → `coa-template-accounts`
(`src/collections/Accounts/index.ts:1106-1116`), written today only by migration backfill and
by the (broken) clone endpoint. It is **not** the mapping table, though the mapping seed in
`20261205_120000_account_mappings.ts` is derived from it.

There is **no** entity that represents "the chart of a tenant" as a first-class object; a
chart is the set of `gl_accounts` rows with a given `tenant_id`, optionally grouped, optionally
classified, optionally mapped.

---

## 2. Tenancy and ownership model

### 2.1 Entities

- Tenant (`tenants`, 30 rows locally): `type` is `central` for parent companies, `illaka` for
  branches; `tenants.parent` points a branch at its parent. Two-level hierarchy only: a branch
  cannot own sub-companies (`src/collections/Tenants/index.ts:150-156`).
- **Accounting entity** = the parent that owns the books. `resolveAccountingEntityId`
  (`src/utilities/accountingEntity.ts:9-32`) maps a branch to its parent and a parent to
  itself. Everything that must be shared across a parent + its branches (fiscal calendar,
  closing, consolidated reports) resolves through this function.
- `billing-settings` is a **global** (`src/globals/BillingSettings.ts`, no `tenant` field):
  default posting accounts (`:342`, `:429`) are shared by every tenant in the installation.
  There is no per-tenant settings row.

### 2.2 Ownership matrix

| Field / behaviour | GL accounts | Account groups | Template accounts | Template groups | Mappings |
|---|---|---|---|---|---|
| Ownership column | `tenant` **required** (`Accounts/index.ts:1119-1123`) | `tenant` optional, comment "metadata only in v1, not enforced" (`AccountGroups/index.ts:157-162`) | `tenant` optional (`CoaTemplateAccounts/index.ts:112-113`) | `tenant` optional, comment "metadata only" (`CoaTemplateGroups/index.ts:59-60`) | `parentTenant` + `sourceTenant` required, `tenant` required (`AccountMappings/index.ts:142-154`, `:231-238`) |
| Global (`tenant = NULL`) rows allowed? | No (required field) | Yes — 26 rows in DB | Yes — 39 rows in DB | Yes (0 rows) | No (required) |
| Enforced on write? | Yes — `assignTenant` + required field | **No** — no hook ties `tenant` to the caller | **No** — no `assignTenant`, no tenant predicate in access | **No** | Partially — `assignTenant` sets `tenant`; hook checks source-belongs-to-parent (`:247-261`) |
| Enforced on read? | Yes — `scopedRead` (`tenantScoped.ts:68-76`) | **No** — `isBillingUser` only | Role-only (super-admin/admin) | Role-only | Central: own `parentTenant`; illaka: own `tenant` (`:45-54`) |
| DB constraint | unique `(tenant_id, code)`; no FK tenant check | none | none | table exists, no unique | partial unique index on `source_account_id WHERE status='active'` |

Branch-specific facts:

- Branch rows carry the branch `tenant`; branch fiscal years do **not** exist — fiscal years
  are parent-owned (`src/collections/FiscalYears/index.ts:58`, `:137`;
  `20261201_120000_fiscal_year_parent_ownership.ts`). Journal entries persist a parent-owned
  `fiscalYear` relationship (hook at `JournalEntries/index.ts:1127-1151`).
- Branch GL accounts are expected to be reconciled to the parent's template accounts through
  `account-mappings` with `scope: 'branch'`; parent accounts use `scope: 'parent'`
  (`AccountMappings/index.ts:168-176`). DB: 13 branch, 12 parent, 1 inactive parent.
- Branch creation has **no COA provisioning**; the parent only has to be non-empty before a
  child may be created (see §9).

---

## 3. Entity schemas

### 3.1 GL accounts — `gl-accounts`

- **Purpose:** posting accounts for a tenant; single source of truth for journals and all
  financial reports.
- **File/lines:** `src/collections/Accounts/index.ts:875-1124` (fields), hooks `:1125-1171`.
- **Fields:**

| Field | Type | Required / default | Purpose / notes |
|---|---|---|---|
| `code` | text | required at DB? config: not required (`:877`) but validated (`accountingValidation.ts:58-...`); DB column NOT NULL (`information_schema`) | Unique per tenant via `tenant_code_idx` |
| `name` | text | required (`:881`) | Display name |
| `description` | textarea | optional (`:886`) | Free text |
| `group` | relationship → `account-groups` | optional (`:893`) | Presentation/classification group. Not tenant-validated |
| `parent` | relationship → self | optional (`:898`) | Account tree (separate from group tree); cycle-checked |
| `level` | number | auto from parent (`validateAccount:135-146`) | 0 = root |
| `type` | select asset/liability/equity/income/expense | required (`:915`) | Drives normal balance defaults and child-type compatibility |
| `class` | select cash/bank/other | default `other` (`:921`) | Cash-flow/report class |
| `openingBalance` | number | deprecated (`:934`) | Superseded by OpeningBalances collection |
| `active` | checkbox | default true (`:943`) | Legacy boolean; `status` is the intended field |
| `allowManualPosting` | checkbox | default true (`:948`) | Declared but not enforced in posting paths |
| `normalBalance` | select debit/credit | default debit (`:953`) | Natural side; contra accounts invert |
| `closingRole` | select none/retained_earnings/accumulated_fund | default none (`:965`) | Designates the equity account year-end closes into — **0 configured in DB** |
| `isSystem` | checkbox | default false (`:982`) | Freezes identity fields, blocks deletion |
| `status` | select active/inactive/blocked/archived | required, default active (`:992`) | Intended posting gate; **not checked at posting** |
| `financialStatement` | select balance-sheet/income-statement | optional, 520 NULL (`:1008`) | Statement classification |
| `statementSection` | select (16 sections) | nullable (`:1025`) | Presentation section; 58 NULL in DB |
| `postingAllowed` | checkbox | default true (`:1035`) | Marks headings/control accounts; **not enforced** |
| `controlAccount` | checkbox | default false (`:1045`) | Subledger control flag |
| `reconciliationRequired` | checkbox | default false (`:1055`) | Flag only |
| `costCentreRequired` | checkbox | default false (`:1064`) | Flag only |
| `branchRequired` | checkbox | default false (`:1073`) | Flag only |
| `currencyCode` | text | default `NPR` (`:1082`) | Single-currency in practice |
| `effectiveFrom` | date | optional (`:1091`) | Flag only |
| `deletedAt` | date | optional (`:1099`) | Soft-delete field — no writer found (UNVERIFIED usage) |
| `sourceTemplateAccount` | relationship → `coa-template-accounts` | optional (`:1106-1116`) | Lineage from template clone |
| `tenant` | relationship → `tenants` | **required** (`:1119-1123`) | Legal-entity scoping |

- **Relationships:** `group` (many-to-one), `parent` (self, bounded depth), `tenant`
  (many-to-one), `sourceTemplateAccount` (many-to-one to template), and inbound references
  from journal lines, opening balances, documents, bank statements, tax types, items, parties,
  payroll (`src/utilities/accountIntegrity.ts:22-47`).
- **Uniqueness:** `(tenant, code)` unique, declared in config (`Accounts/index.ts:167-172`)
  and present in DB; duplicate names permitted (`COA-014`). No uniqueness for `name` or for
  `statementSection`/`closingRole`.
- **Lifecycle:** create → validate (`validateAccount`) → use → protected-field freeze after
  accounting activity (`assertAccountUpdateAllowed`) → deactivate (`status`/`active`) → delete
  only when unreferenced (`assertAccountDeletable`). See `01 §6`.
- **Validation:** `validateAccount` (`:42-149`) → `validateAccountData`
  (`accountingValidation.ts:58`) for required fields/duplicate code/child type; section ↔
  statement agreement (`validateSectionForStatement`, `statementSections.ts:263`);
  `assertAccountUpdateAllowed` (`accountIntegrity.ts:249-294`).
- **API + access:** generic Payload CRUD under `scopedCreate/Read/Update/Delete`
  (`tenantScoped.ts:68-98`) plus the custom endpoints in `01 §3`. Branch users are forced to
  their own tenant; central users are unrestricted.
- **UI consumers:** `Accounts.tsx`, `AccountFormModal.tsx`, `SetupWizard.tsx`,
  `GeneralLedger.tsx`, `TrialBalance.tsx`, `Journal.tsx`, `VoucherForm.tsx`,
  `SetupOpeningBalances.tsx`, `AccountMappings.tsx`, imports/exports (`03`).

### 3.2 Account groups — `account-groups`

- **Purpose:** reusable classification/heading tree for GL accounts; presentation grouping and
  the lookup key behind `gl_accounts.group`.
- **File/lines:** `src/collections/AccountGroups/index.ts:105-163`; hooks `:40-103`.
- **Fields:** `code` (indexed, auto from name if empty `:79-85`), `name` required, `type`
  required (same five types), `parent` (self), `description`, `sortOrder`, `level`
  (auto-computed, `:88-99`), `tenant` optional metadata.
- **Relationships:** `parent` self; inbound `gl_accounts.group`.
- **Uniqueness:** none (not even code); `code` is only indexed.
- **Lifecycle:** create with auto code/level; delete blocked while child groups or any GL
  account (across all tenants — no tenant filter) references it
  (`AccountGroups/index.ts:43-67`). No status field.
- **Validation:** self-parent ban (`:74-76`), code generation (`:79-85`), level computation
  (`:88-99`). No tenant/type-consistency validation, no cycle walk deeper than one hop for
  level but cycles can be created (A.parent=B, B.parent=A would yield level 1 for both).
- **API + access:** CRUD + `POST /seed-defaults`. Access is the anomaly documented in
  `01 §4.3`: read = `isBillingUser` (all rows), update/delete = `scopedCreate` (boolean, no
  tenant filter) — `AccountGroups/index.ts:34-39`.
- **Observed DB:** 61 rows; **all 61 have `parent_id IS NULL` and `level = 0`** — the intended
  hierarchy is not used in practice; 26 rows are global (`tenant NULL`) from the seed-defaults
  endpoint, the rest are per-tenant numeric-code groups (1–9) from DataOps seeding.
- **UI consumers:** `AccountGroupModal.tsx`, `CoaSetupModal.tsx` (custom heading tab),
  `Accounts.tsx`, `SetupWizard.tsx`.

### 3.3 COA template accounts — `coa-template-accounts`

- **Purpose:** a parent entity's blueprint of accounts that a branch should create/clone;
  intended bridge for consolidation.
- **File/lines:** `src/collections/CoaTemplateAccounts/index.ts:104-125`; hooks `:62-103`.
- **Fields:** `name` required, `code` required (comment claims "unique per tenant" — **not
  enforced**, `:106`), `type` required, `class`, `parentTemplateGroup` →
  `coa-template-groups`, `sourceTemplateAccountId` text, `level`, `tenant` optional,
  `sortOrder`, `isSystem`, `active`, `financialStatement`, `statementSection` nullable,
  `normalBalance`, `currencyCode` (NPR), `description`.
- **Notable absences:** no `closingRole` (so templates cannot seed closing equity), no
  `postingAllowed`/`controlAccount`/`status`, no unique/index definitions, no `closingRole`.
- **Relationships:** inbound from `gl_accounts.sourceTemplateAccount` and
  `account_mappings.parentTemplateAccount`; outbound `parentTemplateGroup` (currently unset on
  all 108 rows because the group table is empty).
- **Uniqueness:** none at DB or hook level.
- **Lifecycle:** super-admin create/update/delete; `afterChange` best-effort revalidation of
  mappings; no delete guard, so deleting a template can strand active mappings (only flags are
  recomputed best-effort).
- **Validation:** auto-code, level from group, section↔statement consistency (`:97-99`);
  no tenant/ownership check, no code uniqueness check.
- **API + access:** generic CRUD, super-admin write / super-admin|admin read (`:31-36`), plus
  `POST /seed-statement-templates`.
- **Observed DB:** 108 rows: 16 canonical `STMT-*` for tenants 1 and 2; 19 for 41 (`ACT-T*`);
  18 for 44; **39 with `tenant_id IS NULL`** (legacy/global test fixtures, e.g.
  `ACT-T100 "Cash — consolidated"`, `T532-ASSET`); 40 rows `statement_section IS NULL`;
  2 inactive. No row is assigned to a template group.
- **UI consumers:** `AccountMappings.tsx` (read list), `CoaSetupModal.tsx` "Templates" tab
  (incomplete; template-group create is stubbed), `AIWorkspaceModal.tsx`.

### 3.4 COA template groups — `coa-template-groups`

- **Purpose:** hierarchy container for template accounts only (not used by GL accounts).
- **File/lines:** `src/collections/CoaTemplateGroups/index.ts:53-62`; hooks `:22-52`.
- **Fields:** `name` required, `type` required, `parent` self, `code` required, `level`,
  `tenant` optional ("metadata only"), `sortOrder`.
- **Relationships:** parent self; inbound `coa_template_accounts.parent_template_group`.
- **Uniqueness:** none.
- **Lifecycle:** super-admin CRUD, no delete guard, no status.
- **Validation:** auto-code and level only.
- **API + access:** generic CRUD, role-only access (`:16-21`).
- **Observed DB:** **0 rows**; schema drift: migration marks `tenant` required
  (`20261201_080000_coa_templates.ts:24`), current config optional (`:60`), physical column
  nullable.
- **UI consumers:** `CoaSetupModal.tsx` (super-admin stub only).

### 3.5 Account mappings — `account-mappings`

- **Purpose:** explicit bridge from a source GL account (branch or parent) to the parent's
  template account; drives consolidated reporting and integration compliance checks.
- **File/lines:** `src/collections/AccountMappings/index.ts:140-238` (fields), `:240-299`
  (hooks), `:80-138` (`/unmapped`).
- **Fields:**

| Field | Type | Required | Notes |
|---|---|---|---|
| `parentTenant` | relationship → tenants | yes | Parent accounting entity |
| `sourceTenant` | relationship → tenants | yes | Tenant that owns `sourceAccount` (branch or parent) |
| `sourceAccount` | relationship → gl-accounts | yes | The GL side |
| `parentTemplateAccount` | relationship → coa-template-accounts | yes | The template side — **ownership not validated** |
| `scope` | select parent\|branch | yes | Must be `parent` when source is the parent itself |
| `status` | select (active/inactive/…) | yes (default active) | Only `active` is used for reporting |
| `source` | text/select (e.g. `template-generated`, `manually-mapped`) | optional | Provenance |
| `validation.*` | group: `typeCompatible`, `financialStatementCompatible`, `normalBalanceCompatible`, `currencyCompatible`, `postingEligible`, `templateActive`, `sectionCompatible`, `contraCompatible`, `legacyTypeTolerated`, `classificationUnresolved`, `lastValidatedAt` | defaults true/false | Recomputed on activation; persisted flags |
| `auditHistory[]` | array: actor, timestamp, previousStatus, newStatus, reason | optional | Status-change audit |
| `tenant` | relationship → tenants | yes | Auto-assigned (`assignTenant`); DB equals `sourceTenant` in all 26 rows |

- **Relationships:** the join between `gl-accounts` and `coa-template-accounts`, anchored by
  two tenant relationships.
- **Uniqueness:** partial unique index on `source_account_id WHERE status='active'`
  (`20261205_120000_account_mappings.ts:35`); the hook also rejects duplicates on
  (parentTenant, sourceTenant, sourceAccount, parentTemplateAccount) for creates
  (`AccountMappings/index.ts:263-283`).
- **Lifecycle:** central create/update; activation recomputes validation and refuses
  incompatible mappings (`:285-296`); deactivate by status; delete by central. No cascade when
  a template/account is deleted.
- **Validation gaps:** source-belongs-to-parent and parent-scope rule enforced
  (`:247-261`); **template ownership not checked**; **source account tenant not checked
  against `sourceTenant`**; validation compares classification fields only
  (`accountMappingValidation.ts:16-60`).
- **Observed DB:** 26 rows (13 branch + 12 parent active, 1 inactive parent), all
  `manually-mapped`; **14 of 26 point at a template owned by a different tenant** than
  `parentTenant`; 0 source-tenant mismatches.
- **API + access:** collection access in `01 §4.2`; `GET /unmapped`; consolidation reads
  active mappings.
- **UI consumers:** `AccountMappings.tsx` only.

---

## 4. Relationship diagram

```mermaid
erDiagram
    TENANTS ||--o{ GL_ACCOUNTS : "tenant (required)"
    TENANTS ||--o{ ACCOUNT_GROUPS : "tenant (optional / NULL=global)"
    TENANTS ||--o{ COA_TEMPLATE_ACCOUNTS : "tenant (optional, parent entity)"
    TENANTS ||--o{ COA_TEMPLATE_GROUPS : "tenant (optional, metadata)"
    TENANTS ||--o{ ACCOUNT_MAPPINGS : "parentTenant + sourceTenant"

    ACCOUNT_GROUPS ||--o{ ACCOUNT_GROUPS : "parent (defined, unused in DB)"
    ACCOUNT_GROUPS ||--o{ GL_ACCOUNTS : "group"
    GL_ACCOUNTS  ||--o{ GL_ACCOUNTS : "parent (heading/child)"

    COA_TEMPLATE_GROUPS ||--o{ COA_TEMPLATE_GROUPS : "parent"
    COA_TEMPLATE_GROUPS ||--o{ COA_TEMPLATE_ACCOUNTS : "parentTemplateGroup (0% used)"

    COA_TEMPLATE_ACCOUNTS ||--o{ GL_ACCOUNTS : "sourceTemplateAccount (lineage)"
    GL_ACCOUNTS ||--o{ ACCOUNT_MAPPINGS : "sourceAccount"
    COA_TEMPLATE_ACCOUNTS ||--o{ ACCOUNT_MAPPINGS : "parentTemplateAccount"

    GL_ACCOUNTS ||--o{ JOURNAL_LINES : "lines.account"
    GL_ACCOUNTS ||--o{ OPENING_BALANCES : "account"
    FISCAL_YEARS }o--|| TENANTS : "owned by parent entity"
```

The two trees (`gl_accounts.parent` and `account_groups.parent`) are independent; the group
tree is effectively flat in the live DB, and GL trees in the large charts are also mostly
flat (46 roots out of 172 accounts in the 172-account charts — VERIFIED by
`parent_id IS NULL` counting).

---

## 5. Template → GL linkage and the mapping bridge

Intended flow (per code comments and migration intent):

```
canonical STMT-* templates (parent)  ──clone──▶  GL accounts (branch)  ──mapping──▶ template account
        coa-template-accounts                 gl-accounts(sourceTemplateAccount)        account-mappings
```

Actual state:

1. **Clone path is non-functional.** `POST /gl-accounts/clone-from-parent` reads the template
   with `findByID` but tests `template.docs` (`Accounts/index.ts:680-689`), so it always
   returns 400. Even if fixed, it would put a `coa-template-groups` id into the
   `account-groups` relationship (`:743-753`, same `{docs}` bug) and would not copy
   `financialStatement`, `statementSection`, `normalBalance`, `postingAllowed`, `controlAccount`
   or `currencyCode` (`:704-715`). No code path today sets `sourceTemplateAccount` from the UI.
2. **Lineage is sparse.** Only 16 of 627 GL accounts have `source_template_account_id` set
   (DB), and those come from migration seeding, not from cloning.
3. **Mappings are the real bridge and are manually operated.** Mapping creation is central-only
   (`AccountMappings/index.ts:38-44`), which branches cannot do; the migration's
   `template-generated` source exists in the code (`20261205_120000_account_mappings.ts:43`)
   but 0 rows in the DB have that source.
4. **Consolidation depends on mappings.** `consolidatedTrialBalance.ts:168-226` and
   `consolidatedFinancialStatements.ts:713-798` prefer the mapped template's
   `statement_section`, falling back to the GL account's own section. Unmapped accounts are
   surfaced by `/unmapped` and degrade to the account-level classification.
5. **Ownership is not part of the mapping contract.** The mapping can (and in the DB does)
   point at a template from another tenant; consolidation then groups that source account under
   another parent's template section.

---

## 6. Classification model

### 6.1 Classification fields (stored on GL accounts and mirrored on templates)

| Field | Values | Stored where | Default / derivation | Completeness in DB |
|---|---|---|---|---|
| `type` | asset, liability, equity, income, expense | GL + template | required; seed defaults derive from group | complete |
| `class` | cash, bank, other | GL + template | default other | complete by default |
| `financialStatement` | balance-sheet, income-statement | GL + template | optional; not auto-derived by hooks | **520 of 627 GL accounts NULL** |
| `statementSection` | 16 sections (`statementSections.ts:12-28`) | GL + template | optional/nullable; must agree with `financialStatement` when both set (`:263-286`) | **58 GL NULL**, **40 template NULL** |
| `normalBalance` | debit, credit | GL + template | default debit; `defaultNormalBalance` from type (`accountingValidation.ts`) | complete by default, some wrong (`COA-007`) |
| `closingRole` | none, retained_earnings, accumulated_fund | GL **only** — templates have no such field | default none | **0 configured in DB** (`COA-001`) |
| `group` | → account-groups | GL only | optional | present where DataOps seeded |
| `parent` | → GL self | GL only | computed from parentCode at seed time | tree largely flat |
| `status` / `active` | active/inactive/blocked/archived | GL only | active | **0 inactive in DB** |
| `postingAllowed` / `allowManualPosting` / `controlAccount` | booleans | GL only | true/true/false | 30 non-posting accounts; flags **not enforced at posting** |

### 6.2 The 16 statement sections

Balance sheet (9): `current_asset`, `non_current_asset`, `contra_asset`, `current_liability`,
`non_current_liability`, `equity_capital`, `equity_retained_earnings`,
`equity_accumulated_fund`, `equity_other` (`statementSections.ts:35-45`).
P&L (7): `income`, `contra_income`, `cost_of_sales`, `contra_cost_of_sales`,
`operating_expense`, `other_income`, `other_expense` (`:47-55`).
`SECTION_META` (`:79-212`) supplies each section's expected default type, normal balance,
contra flag and implied closing role; `validateSectionForStatement` (`:263-286`) rejects
mismatched pairings.

### 6.3 Authority rules that hold today

- `type` + `normalBalance` + `financialStatement` are **protected** once activity exists;
  `statementSection` and `closingRole` are deliberately **not** protected so the backfill can
  run after activity (`Accounts/index.ts:1020-1023`, `accountIntegrity.ts:58-68`).
- Templates mirror `financialStatement`/`statementSection`/`normalBalance`/`currencyCode`
  (`CoaTemplateAccounts/index.ts:118-123`) but **not** `closingRole`, `postingAllowed`,
  `controlAccount`, or `status`.
- Section vs statement consistency is enforced on both GL accounts and templates; there is no
  requirement that classification be *complete* (NULL allowed by design for legacy rows).

---

## 7. Lifecycle and state model

### 7.1 GL account states and rules

| State | Entered by | Effects / guards |
|---|---|---|
| active | default; seed paths | intended (but not enforced) posting target |
| inactive / blocked / archived | `status`; `active=false` | history stays readable; **no posting gate** (`COA-002`); system accounts may not be deactivated (`accountIntegrity.ts:276-294`) |
| protected identity | any accounting activity (journal, opening balance, document, bank statement) | `code/type/group/parent/class/normalBalance/financialStatement/postingAllowed/controlAccount` cannot change (`:249-294`) |
| system | `isSystem=true` or referenced by a `billing-settings` default account field | identity frozen, cannot delete or deactivate (`:196-242`, `:269-294`) |
| deletable | no child accounts, no activity, not a default, not system | hard delete only; `deletedAt` field unused |
| closed-out | fiscal year closing | closing moves nominal balances to the account with matching `closingRole`; requires configuration (0 today) |

### 7.2 Other entities

- **Group:** create → reference → delete guard. No state, no history.
- **Template account:** create (super-admin) → optional mapping → delete (unguarded).
- **Template group:** create/delete by super-admin; unused.
- **Mapping:** create → active (validation must pass) → inactive/active transitions recorded in
  `auditHistory` → delete. Reporting only uses `status = active`.

### 7.3 Fiscal-year coupling

Fiscal years belong to the parent accounting entity, not to branches
(`FiscalYears/index.ts:58`, `:137`). Journal entries resolve and persist the parent-owned FY at
write time (`JournalEntries/index.ts:1127-1151`), and closed-year / freeze-date guards reject
posted entries in closed periods (`:1210-1305`). Therefore **a branch cannot have its own
accounting calendar**, and any branch chart must be consistent with the parent's closing roles
and sections. The consolidated statements aggregate branch GL accounts through mappings
(`01 §9`).

---

## 8. Referential integrity — what is enforced where

| Invariant | Enforced by | Gap |
|---|---|---|
| GL code unique per tenant | DB unique index `(tenant_id, code)` (+ app validation for message) | none (race-safe) |
| Template code unique per tenant | **nothing** (comment only, `CoaTemplateAccounts/index.ts:106`) | duplicates possible |
| One active mapping per source account | partial unique index + hook | hook duplicate check only on create |
| Mapping template belongs to parent entity | **nothing** | 14/26 mismatches in DB |
| Mapping source account belongs to `sourceTenant` | **nothing** | currently 0 violations by luck |
| GL parent belongs to same tenant | **nothing** in hook/DB | 22 cross-tenant parent links (`COA-004`) |
| GL group belongs to same tenant / is global | **nothing** (seed/import resolve by name without tenant) | cross-tenant group attachment possible |
| GL account referenced by journals cannot be deleted | hook `assertAccountDeletable` | app-level only; raw SQL can bypass |
| Child account cannot be deleted while parent exists? | child is blocked because its `parent` reference counts the account as a reference — deleting a **parent** is blocked by "child accounts" (`accountIntegrity.ts:27`) |
| Group cannot be deleted while used | hook | counts are not tenant-filtered (over-blocks globally) |
| Template/group referenced by mapping cannot be deleted | **nothing**; only best-effort revalidation | stranded mappings possible |
| Tenant on a row matches caller | `assignTenant` for GL accounts/mappings; **absent** for groups/templates | access holes / orphan rows |
| `statementSection` agrees with `financialStatement` | hooks on GL accounts and templates | both nullable; completeness not required |

DB-level foreign keys exist for Payload relationship columns, but there are **no CHECK
constraints** encoding any of the tenant/ownership/hierarchy rules above.

---

## 9. Provisioning, seed and migration behaviour (model impact)

### 9.1 What each path creates (model view)

| Path | Creates | Tenant of created rows | Classification set | Group linkage |
|---|---|---|---|---|
| `DataOps.ensureAccountGroups` + `ensureChart` (`DataOps/index.ts:713-816`) via `POST /data-ops/seed-demo` | 9 groups + 172 (for-profit) or 213 (non-profit) GL accounts | target tenant; groups may reuse **global** (`NULL`) group with same code (`:715-736`) | type, class, parentCode, normalBalance (computed); **no financialStatement/section/status/postingAllowed** (defaults apply) | numeric group code 1–9 |
| `POST /gl-accounts/seed-defaults` | ~19 accounts | explicit tenant | type, class, group **name**, normalBalance; no FS/section | group resolved by **name, no tenant filter** |
| `POST /account-groups/seed-defaults` | ~33 groups | **NULL (global)** | type only | no parent links |
| `POST /coa-template-accounts/seed-statement-templates` | 16 canonical templates per parent (`STMT-*`) | parent entity | FS, section, normalBalance, currency, isSystem | no template group |
| `scripts/seed-local.ts` | 16 heading GL accounts | each tenant | FS, normalBalance, status, postingAllowed, controlAccount; **no section** | none |
| Migration `20261205_120000_account_mappings` | mappings from `source_template_account_id` | source account's tenant | — | — |
| Migration `20261209_120000_phase531_classification_foundation` | forked templates + canonical `STMT-*` templates per parent; adds `statement_section` columns | parent entity | section where deterministically inferred | template groups not created |
| `scripts/phase531/backfill-statement-sections.ts` | updates `statement_section` only | selected tenants/templates | deterministic inference, NULL when ambiguous | — |

### 9.2 Provisioning gaps

1. **Branch creation provisions nothing.** `Tenants.beforeValidate` requires the parent to have
   ≥1 group and ≥1 GL account (`src/collections/Tenants/index.ts:159-183`) but no hook copies
   anything. Branches are seeded post-hoc by whichever path an operator/UI invokes.
2. **Setup flags lie.** `accountGroupsConfigured`, `chartOfAccountsConfigured`,
   `fiscalYearConfigured` (`Tenants/index.ts:383`, `:392`, `:401`) are never written by server
   code; UI reads them as readiness signals (`CompanyCard.tsx`, `AccountingReadyField.tsx`,
   `companyService.ts`) so they read false/default even after a chart exists.
3. **Three incompatible chart shapes** coexist (16-heading, 172/213-account, ~19-account),
   evidenced by the per-tenant counts in `01 §12`. Choosing a different seed path for a
   branch determines its codes, groups, and classification completeness.
4. **Template/group provisioning is inert**: template groups are never seeded
   (`seedStatementTemplatesForParent` writes only `coa-template-accounts`,
   `statementTemplateSeeding.ts:29-98`), and canonical templates carry no `closingRole`, so a
   fresh parent cannot satisfy year-end closing requirements from the canonical set.
5. **Defaults are global.** `ensureDefaults` fills the one global `billing-settings` record
   from the first GL account matching each code (no tenant filter,
   `DataOps/index.ts:832-841`), and `/seed-defaults` similarly resolves groups by name
   (`Accounts/index.ts:306-319`). With multiple tenants this mixes charts.

### 9.3 Migration/backfill chronology (model changes)

`20260818_p1_illaka` (tenant columns, C00 backfill) → `20261115_gl_accounts_normal_balance` →
`20261116_100000_coa_opening_balance_columns` (parent/level/normal balance) →
`20261117_100000_coa_account_master_fields` (class/status/posting/control/currency/
`source_template_account_id`) → `20261117_120000_account_groups_level` →
`20261130_120000_coa_integrity` → `20261201_080000_coa_templates` (template-groups table) →
`20261201_120000_fiscal_year_parent_ownership` (FY moves to parent) →
`20261205_120000_account_mappings` (mapping table + partial unique index + seeded mappings
from `source_template_account_id`) → `20261208_120000_coa_template_financial_columns`
(FS/section/normalBalance/currency on templates) → `20261209_120000_phase531_classification_foundation`
(`statement_section` on both account tables, four validation flags on mappings, fork/seed
canonical templates). Full descriptions in `01 §8`.

The migration set never creates a `coa_template_accounts` table explicitly (only groups,
`20261201_080000_coa_templates.ts:3-38`) — the accounts table exists through Payload
schema push history. On a fresh deployment this is a **fresh-start risk** (OPEN QUESTION OQ-3).

---

## 10. Observed data state (model implications)

| Observation (VERIFIED) | Implication |
|---|---|
| 627 GL accounts; 520 `financialStatement` NULL; 58 `statementSection` NULL; 627 `closingRole = none`; 0 inactive | Classification model is largely unpopulated; reports fall back to legacy type logic and closing cannot run (`COA-001`, `COA-013`) |
| 61 groups, all `parent_id NULL`/`level 0`; 26 global | Group hierarchy is flat and global rows are shared; hierarchy fields are decorative |
| 108 templates: 39 NULL-tenant, 40 unclassified, 0 assigned to a template group | Template model is effectively unused/test-fixture data; template groups empty |
| 26 mappings: 25 active, all `manually-mapped`; 14 template-tenant mismatches | Mappings are a partial manual workaround, not a generated bridge; ownership is unvalidated (`COA-012`) |
| 16 GL accounts have `source_template_account_id`; clone endpoint broken | Lineage exists only from migration seeding |
| 22 GL accounts have a cross-tenant `parent` | Parent tree can leak across entities (`COA-004`) |
| 30 non-posting accounts; postings exist on non-posting accounts | `postingAllowed`/`status` are not authoritative today (`COA-002`) |
| Per-tenant chart shapes 16 / 172 / small mixed charts | No single provisioning contract; the data model is path-dependent |

---

## 11. "Never conflate" — decision rules for the target design

1. **GL account ≠ template account.** Only `gl-accounts` rows can be posted to; templates are
   parent-owned blueprints. `gl_accounts.source_template_account` is lineage, not a live link
   for balances.
2. **Account group ≠ template group.** `gl_accounts.group` points at `account-groups`; template
   accounts point at `coa-template-groups`. They are separate trees with separate semantics
   (one classifies postings, the other organizes blueprints).
3. **Mapping ≠ parent relationship.** `account-mappings` is the explicit branch→parent bridge
   for consolidation and carries validation/compliance state; `gl_accounts.parent` is a
   presentation hierarchy inside one tenant.
4. **`tenant` means different things per store**: required legal-entity scoping for GL
   accounts/mappings; optional metadata/global sharing for groups/templates. Any query that
   treats `tenant` uniformly across all five stores is wrong.
5. **`financialStatement` and `statementSection` are distinct**: statement is the report,
   section is the presentation bucket inside that report; `closingRole` is a third, separate
   concept that exists only on GL accounts.
6. **Classification + posting flags are stored, not derived at posting time**: `status`,
   `active`, `postingAllowed`, `allowManualPosting` are declarations that the journal path
   currently ignores — do not assume they are enforced.

---

## 12. Open questions / uncertainty

| ID | Question | Why uncertain | How to resolve |
|---|---|---|---|
| OQ-1 | Is `coa_template_accounts` created by a migration on a fresh DB? | No migration calls `createCollection`/DDL for it; only `coa-template-groups` is created (`20261201_080000_coa_templates.ts:3-38`) | Run a clean `payload migrate` against an empty DB and inspect schema; or inspect Payload migration snapshots |
| OQ-2 | What is the intended ownership of the 39 NULL-tenant templates? | They look like legacy/test fixtures (`ACT-T100 "Cash — consolidated"`, `T532-ASSET`) | Owner decision + data cleanup plan |
| OQ-3 | Should `coa-template-groups.tenant` be required? | Migration says required (`:24`), config says optional (`:60`), DB nullable | Decide and align migration/config in the target design |
| OQ-4 | Is `ensureChart`'s `draft: true` a no-op? | Collection has no versions/drafts configured (`Accounts/index.ts` has no `versions`) | Source-level check of Payload create semantics or runtime log on a scratch tenant |
| OQ-5 | Are the 22 cross-tenant parent links intentional global headings? | They exist in data; no code path creates them deliberately | Inspect the specific rows (ids/tenants) and decide whether they are data or design |
| OQ-6 | Is a per-tenant default-account model required? | `billing-settings` is global today; multi-tenant correctness requires per-tenant defaults | Product decision; 04/05 propose per-entity defaults |
| OQ-7 | Which seed path is canonical for a new branch? | Three paths produce different charts and no provisioning automation exists | Target design decision (see 05/06); record the chosen seed as the single entry point |
| OQ-8 | Does any consumer rely on `account_groups.tenant = NULL` globals? | 26 such rows exist and reads are role-only | Search UI/services and run a read-path audit before changing scoping |
| OQ-9 | Is `deletedAt` intended as soft delete? | Field exists but nothing writes it; hard delete is used | Product decision; if yes, implement a delete hook replacing hard delete |
| OQ-10 | Should `statementSection`/`closingRole` become protected after activity? | Deliberately unprotected to allow backfill (`Accounts/index.ts:1020-1023`) | Decide after backfill rollout; current risk logged as `COA-011` |

---

## 13. Evidence appendix (primary citations)

- Collections: `src/collections/Accounts/index.ts:151-1171`,
  `AccountGroups/index.ts:26-262`, `CoaTemplateAccounts/index.ts:24-129`,
  `CoaTemplateGroups/index.ts:9-66`, `AccountMappings/index.ts:30-311`.
- Access: `src/access/tenantScoped.ts:13-98`, `src/utilities/tenantScope.ts`,
  `src/utilities/accountingEntity.ts:9-45`.
- Validation: `src/utilities/accountingValidation.ts:49-263`,
  `accountIntegrity.ts:22-294`, `accountMappingValidation.ts:16-127`,
  `journalValidation.ts:6-64`, `statementSections.ts:12-456`,
  `statementClassification.ts:261-660`, `statementTemplateSeeding.ts:29-121`,
  `tenantIntegrity.ts`.
- Seeds/provisioning: `src/collections/DataOps/index.ts:197-221`, `:413`, `:646-859`,
  `:1120-1255`; `src/collections/Tenants/index.ts:97-183`, `:383-401`;
  `scripts/seed-local.ts:67-90`; `scripts/seeds/chart-of-accounts.json`.
- Migrations: `src/migrations/20260818_p1_illaka.ts`,
  `20261115_gl_accounts_normal_balance.ts`, `20261116_100000_coa_opening_balance_columns.ts`,
  `20261117_100000_coa_account_master_fields.ts`, `20261117_120000_account_groups_level.ts`,
  `20261130_120000_coa_integrity.ts`, `20261201_080000_coa_templates.ts:3-38`,
  `20261201_120000_fiscal_year_parent_ownership.ts`,
  `20261205_120000_account_mappings.ts:13-43`,
  `20261208_120000_coa_template_financial_columns.ts`,
  `20261209_120000_phase531_classification_foundation.ts`, `phase531DataMigration.ts:40-120`.
- Fiscal year/reporting coupling: `src/collections/FiscalYears/index.ts:58-360`,
  `src/collections/JournalEntries/index.ts:89-242`, `:1127-1305`,
  `src/utilities/consolidatedTrialBalance.ts:28-226`,
  `src/utilities/consolidatedFinancialStatements.ts:713-798`, `:1130-1260`.
- DB snapshot: SELECT-only queries enumerated in `01 §12`.
