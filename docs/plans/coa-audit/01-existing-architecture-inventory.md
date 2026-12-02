# 01 — Existing COA Architecture Inventory (backend)

Status: read-only audit artifact — Phase 5.3 COA architecture audit.
Scope: every backend surface that reads or writes chart-of-accounts data (collections,
endpoints, hooks, access helpers, utilities, seeds, migrations, backfills).
Evidence: `file:line` from the source tree plus SELECT-only queries against the local dev
database (`syasyah` via `docker compose exec -T db psql`). **No writes were performed.**
Companions: `02-current-coa-data-model.md` (model), `04-problem-risk-register.md` (risk IDs
`COA-0xx`), `03-existing-ui-comparison.md` (frontend), `09-reporting-field-dependencies.md`.

Notation: **VERIFIED** = read directly in source or reproduced with a query; **INFERRED** =
reasoned from source but not executed; **UNVERIFIED** = could not confirm in this environment.

---

## 1. Backend surface map (at a glance)

| Layer | Location | Role in COA |
|---|---|---|
| GL accounts collection | `src/collections/Accounts/index.ts` (1172 lines, slug `gl-accounts`) | Per-tenant posting accounts; the only collection journal lines point at |
| Account groups collection | `src/collections/AccountGroups/index.ts` (262 lines, `account-groups`) | Classification tree used by GL accounts (`group`) |
| COA template accounts | `src/collections/CoaTemplateAccounts/index.ts` (129 lines, `coa-template-accounts`) | Parent-owned account templates intended to be cloned into a branch chart |
| COA template groups | `src/collections/CoaTemplateGroups/index.ts` (66 lines, `coa-template-groups`) | Container tree for template accounts |
| Account mappings | `src/collections/AccountMappings/index.ts` (311 lines, `account-mappings`) | Branch GL account → parent template account bridge used by consolidation |
| Tenant scoping helpers | `src/access/tenantScoped.ts`, `src/utilities/tenantScope.ts`, `src/utilities/accountingEntity.ts` | Who may read/write which tenant's rows; parent-vs-branch resolution |
| Integrity/validation | `src/utilities/accountIntegrity.ts`, `accountingValidation.ts`, `accountMappingValidation.ts`, `tenantIntegrity.ts`, `journalValidation.ts` | Server-side COA rules |
| Classification taxonomy | `src/utilities/statementSections.ts`, `statementClassification.ts`, `statementTemplateSeeding.ts` | 16 presentation sections, canonical statement templates, deterministic backfill |
| Consolidated reporting | `src/utilities/consolidatedTrialBalance.ts`, `consolidatedFinancialStatements.ts` | Consume mappings → templates → sections |
| Seeding / provisioning | `src/collections/DataOps/index.ts`, `scripts/seed-local.ts`, `scripts/seed-accounting.sql`, collection `seed-*` endpoints | Duplicated account-creation paths |
| Migrations / backfills | `src/migrations/2026*_coa_*.ts`, `20261205_120000_account_mappings.ts`, `20261209_120000_phase531_classification_foundation.ts`, `src/migrations/phase531DataMigration.ts`, `scripts/phase531/*` | Schema + data evolution |
| UI (reference only) | `apps/billing/src/pages/Accounts.tsx`, `AccountMappings.tsx`, `components/CoaSetupModal.tsx`, `lib/api.ts`, `lib/dataOps.ts`, `lib/setup.tsx` | All calls go through the REST endpoints below |

There are **no** custom COA routes under `src/app/api`; only collection `endpoints` and the
generic Payload REST/local APIs are used.

---

## 2. Collections inventory

### 2.1 `gl-accounts` — GL accounts

- File: `src/collections/Accounts/index.ts`; slug declared at `:152-153` with an explicit
  comment that `accounts` was taken by the better-auth plugin.
- Access (`:159-164`): `create: scopedCreate`, `read: scopedRead`, `update: scopedUpdate`,
  `delete: scopedDelete` — all from `src/access/tenantScoped.ts`.
- DB uniqueness: Payload `indexes` declare `{ fields: ['tenant','code'], unique: true }`
  (`:167-172`); the live DB confirms `CREATE UNIQUE INDEX tenant_code_idx ON gl_accounts
  (tenant_id, code)` (VERIFIED, `pg_indexes`). This is the only DB-level COA uniqueness
  constraint.
- Fields (`:875-1124`): `code` (`:877`), `name` required (`:881`), `description` (`:886`),
  `group` → `account-groups` (`:893`), `parent` → self (`:898`), `level` (`:906`),
  `type` required (`:915`), `class` cash/bank/other (`:921`), `openingBalance` deprecated
  (`:934`), `active` (`:943`), `allowManualPosting` (`:948`), `normalBalance` (`:953`),
  `closingRole` (`:965`), `isSystem` (`:982`), `status` required active/inactive/blocked/
  archived (`:992`), `financialStatement` (`:1008`), `statementSection` nullable (`:1025`),
  `postingAllowed` (`:1035`), `controlAccount` (`:1045`), `reconciliationRequired` (`:1055`),
  `costCentreRequired` (`:1064`), `branchRequired` (`:1073`), `currencyCode` (`:1082`),
  `effectiveFrom` (`:1091`), `deletedAt` (`:1099`), `sourceTemplateAccount` →
  `coa-template-accounts` (`:1108`), `tenant` required (`:1119-1123`).
- Hooks (`:1125-1171`): `beforeValidate = [assignTenant, validateAccount, "what an account is
  cannot change once it has activity" (assertAccountUpdateAllowed), validateSectionForStatement]`;
  `afterChange` → `revalidateMappingsForAccount` best-effort (`:1151-1158`); `beforeDelete` →
  `assertAccountDeletable` (`:1159-1170`).
- `validateAccount` (`:42-149`): field rules via `validateAccountData`, self-parent ban
  (`:109-112`), bounded parent-cycle walk (50 hops, `:114-133`), level auto-compute
  (`:135-146`), skips field validation under `req.context.phase531ClassificationBackfill`
  (`:55`).
- Endpoints (`:173-874`): see §3.

### 2.2 `account-groups` — account groups / headings

- File: `src/collections/AccountGroups/index.ts`; `accountTypeOptions` exported at `:18-24`.
- Access (`:34-39`) — **exact semantics matter** (see §4.3):
  - `create: scopedCreate`
  - `read: ({req}) => isBillingUser(req.user)` — any billing user, no tenant filter
  - `update: scopedCreate` — *not* `scopedUpdate`
  - `delete: scopedCreate` — *not* `scopedDelete`
- `beforeDelete` (`:43-67`): blocks deletion while any child group (`parent` = id) or any
  `gl-accounts` row (`group` = id) references it. Counts are **not tenant-filtered**.
- `beforeValidate` (`:68-103`): self-parent ban (`:74-76`), auto-generates `code` from name
  (`:79-85`), auto-computes `level` from parent (`:88-99`).
- Fields (`:105-163`): `code` indexed (`:107`), `name` required (`:115`), `type` required
  (`:120`), `parent` → self (`:126`), `description` (`:134`), `sortOrder` (`:141`),
  `level` (`:149`), `tenant` optional — comment says "metadata only in v1, not enforced"
  (`:157-162`).
- Endpoint `POST /seed-defaults` (`:164-235`): super-admin only; creates up to ~33 groups
  with **no tenant** and de-dupes by `code` alone (`:222-231`), so after the first run for a
  tenant later runs skip everything.

### 2.3 `coa-template-accounts` — COA template accounts

- File: `src/collections/CoaTemplateAccounts/index.ts` (129 lines).
- Access (`:31-36`): create/update/delete **super-admin only**; read super-admin **or admin**.
  No tenant/parent-entity constraint on any operation (VERIFIED by reading; no hooks add one).
- Endpoint `POST /seed-statement-templates` (`:37-60`): super-admin only; delegates to
  `seedStatementTemplatesForParent` / `seedStatementTemplatesForAllParents`.
- Hooks (`:62-103`): `afterChange` → `revalidateMappingsForTemplate` best-effort (`:63-70`);
  `beforeValidate` auto-code (`:76-82`), level from `parentTemplateGroup` (`:85-95`),
  `validateSectionForStatement` consistency (`:97-99`).
- Fields (`:104-125`): `name` required (`:105`), `code` required (`:106`) — comment claims
  "unique per tenant" but no index or hook enforces it; `type` required (`:107`), `class`
  (`:108`), `parentTemplateGroup` → `coa-template-groups` (`:109`),
  `sourceTemplateAccountId` text (`:110`), `level` (`:111`), `tenant` **optional** (`:112-113`),
  `sortOrder` (`:114`), `isSystem` (`:116`), `active` (`:117`), `financialStatement` (`:118`),
  `statementSection` nullable (`:121`), `normalBalance` (`:122`), `currencyCode` (`:123`),
  `description` (`:124`).
- No `unique`, no `indexes`, no `closingRole` on templates.

### 2.4 `coa-template-groups` — COA template groups

- File: `src/collections/CoaTemplateGroups/index.ts` (66 lines).
- Access (`:16-21`): super-admin-only writes; super-admin/admin read. Role-only, no tenant
  constraint.
- `beforeValidate` (`:22-52`): auto-code (`:27-34`), level from parent (`:36-48`).
- Fields (`:53-62`): `name` required, `type` required, `parent` self, `code` required,
  `level`, `tenant` optional with comment "metadata only in v1" (`:59-60`), `sortOrder`.
- Drift: the migration that creates the table marks `tenant` **required: true**
  (`src/migrations/20261201_080000_coa_templates.ts:24`), while the current collection
  config marks it optional (`:60`). The live table allows NULL (`information_schema`).
- **Verified DB state: the table has 0 rows**, so every template account's
  `parent_template_group` is unset (0/108).

### 2.5 `account-mappings` — branch→parent template mappings

- File: `src/collections/AccountMappings/index.ts` (311 lines).
- Access (`:35-79`):
  - create: central only, and only when `data.parentTenant` equals the caller's accounting
    entity (`:38-44`);
  - read: central constrained `parentTenant = own entity` (`:45-50`); illaka/viewer
    constrained `tenant = own tenant` (`:51-54`);
  - update/delete: central only, doc's `parentTenant` must equal own entity (`:57-78`).
- `GET /unmapped` (`:80-138`): billing-user auth; central sees own entity + children
  (`:97-102`), illaka only own tenant (`:103-110`); returns GL accounts with no **active**
  mapping.
- Fields (`:140-238`): `parentTenant` required, `sourceTenant` required, `sourceAccount`
  → `gl-accounts` required, `parentTemplateAccount` → `coa-template-accounts` required,
  `scope` parent|branch required (`:168`), `status` required (`:178`), `source` (`:191`),
  `validation` group of 12 booleans/date (`:203-219`), `auditHistory` array (`:221-230`),
  `tenant` required (`:231-238`).
- `beforeValidate` (`:240-299`): `assignTenant`; cross-parent rejection and parent-scope
  rule (`:247-261`); duplicate-active check keyed on
  parentTenant+sourceTenant+sourceAccount+parentTemplateAccount (`:263-283`); on activation,
  recomputes `computeMappingValidation` and refuses activation unless `isMappingActivatable`
  (`:285-296`).
- **Gap (VERIFIED):** the hook checks that `sourceTenant` belongs to `parentTenant`
  (`:251-256`), but never checks that `parentTemplateAccount` belongs to `parentTenant`, nor
  that `sourceAccount` belongs to `sourceTenant`. `computeMappingValidation`
  (`src/utilities/accountMappingValidation.ts:16-60`) compares classification fields only.
  DB shows 14 of 26 mappings point at a template owned by a different tenant (see §5).
- Uniqueness: migration creates partial unique index
  `account_mappings_source_account_active_uidx` on `source_account_id WHERE status='active'`
  (`src/migrations/20261205_120000_account_mappings.ts:35`).
- Dead code: `resolveParentId` (`:303-311`) is defined but never referenced (repo-wide grep).

---

## 3. HTTP endpoint inventory (COA-relevant)

All paths are Payload collection endpoints (`/api/<slug>/<path>`) unless noted. Authorization
is enforced inside each handler in addition to collection access.

| Endpoint | Method | Auth | Tenant scoping | Notes / evidence |
|---|---|---|---|---|
| `/api/gl-accounts/balances` | GET | billing user | `resolveScopedTenant` (`:185`) | Net signed balance per account from posted JEs + opening balance; FY filter via `fiscalYear` param (`:178-226`) |
| `/api/gl-accounts/seed-defaults` | POST | **super-admin** (`:235`) | explicit `body.tenant` required (`:237-242`) | Inline ~19-account default list (`:246-282`); de-dupes per tenant/code (`:289-304`); resolves group **by name with no tenant filter** (`:306-319`) → can attach another tenant's group; does not set `financialStatement`/`postingAllowed`/`status` |
| `/api/gl-accounts/tree` | GET | billing user | scoped (`:368`) | Flat list → in-memory root/children tree (`:360-398`) |
| `/api/gl-accounts/:id/children` | GET | billing user | scoped (`:409`) | `parent = id` + optional tenant filter (`:403-429`) |
| `/api/gl-accounts/:id/ledger` | GET | billing user | scoped (`:434-493`) | Delegates to `journal-entries` `/ledger` by rewriting `account` param |
| `/api/gl-accounts/import` | POST | billing user | explicit tenant required (`:508-511`) | CSV / base64 XLSX / `rows[]`; validates via **same** `validateAccountData` (`:614-625`); supports code, name, type, normalBalance, financialStatement, postingAllowed, controlAccount, currencyCode, status, effectiveFrom, description; **does not accept** `group` id, `class`, `statementSection`, `closingRole`; resolves `group` by **name with no tenant filter** (`:627-638`); `parentCode` resolves only within the same import batch (`:607-612`); `skipped` is never incremented (duplicates become validation errors) |
| `/api/gl-accounts/clone-from-parent` | POST | billing user (`:668`) | resolves tenant from body/scoped user (`:691-702`) | **Broken**: `findByID` returns a doc, but the code tests `template.docs` (`:680-689`) → always 400 "Template account not found". If it ran, it would copy `group` from a **`coa-template-groups` id into the `account-groups` relationship** (`:743-753`, same `{docs}` bug there) and copy **no** classification fields (`financialStatement`, `statementSection`, `normalBalance`, `postingAllowed`, `controlAccount`, `currencyCode`) — `:704-715`. Sets `isSystem: tmpl.isSystem` (`:713`) |
| `/api/gl-accounts/export` | GET | billing user | explicit tenant required (`:794-797`) | CSV fields: code, name, type, parentCode, group **name**, normalBalance, financialStatement, postingAllowed, controlAccount, currencyCode, status, effectiveFrom, description (`:808-822`). **Omits** `class`, `statementSection`, `closingRole`, `sourceTemplateAccount` |
| `/api/gl-accounts/backfill-statement-sections` | POST | **super-admin** (`:841`) | optional `tenant`/`tenantIds`; `includeTemplates` default true (`:844-860`) | Dry-run by default, `apply: true` persists; uses `planStatementSectionBackfill`/`applyStatementSectionBackfill` |
| `/api/account-groups/seed-defaults` | POST | **super-admin** (`:170`) | **none** — creates `tenant: null` rows | ~33 hard-coded groups (`:174-217`); de-dup by code only (`:222-231`); explains 26 global rows in DB |
| `/api/coa-template-accounts/seed-statement-templates` | POST | **super-admin** (`:44`) | optional `tenant` else all parents | Idempotent per (parent, canonical code): `src/utilities/statementTemplateSeeding.ts:61-98`, `:101-121` |
| `/api/account-mappings/unmapped` | GET | billing user | see §2.5 | Lists unmapped GL accounts |
| `/api/data-ops/seed-demo` | POST | billing user (`:1154`) | central must pass `tenant` (`:1155-1161`) | Seeds groups/accounts/tax/parties/items/vouchers/members/fiscal year; `chartOnly` skips demo-only seeds; honors global `demoSeedEnabled` (`:1170-1176`); chart engine `ensureAccountGroups`/`ensureChart` at `:713`, `:751` |
| `/api/data-ops/cleanup`, `/api/data-ops/reset` | POST | billing user / guarded | tenant | Destructive demo utilities (`:1120`, `:1255`) |
| `POST /api/tenants` (create) | — | tenant access | parent/child gate | Child companies can only be created after the parent has ≥1 account group and ≥1 GL account (`src/collections/Tenants/index.ts:159-183`); **no chart is copied to the child** |
| `/api/journal-entries/*` | GET/POST | scoped | branch→parent for FY/reporting | Consumes COA: `/ledger`, `/trial-balance`, `/profit-loss`, `/balance-sheet`, `/consolidated-*`, `/daybook`, void/reopen (see §9) |
| Generic REST/local API | * | collection access | collection access | `payload.create/find/update/delete` used by seeds, DataOps, migrations (`overrideAccess: true` in system paths) |

No COA endpoints exist under `src/app/api/**`; verified by directory listing plus grep for
`gl-accounts|account-groups|coa-template|account-mappings` (only UI `lib/*` references).

---

## 4. Access-control inventory

### 4.1 Roles and helpers

- `src/access/tenantScoped.ts`: `CENTRAL_ROLES` (`:13-19`), `ILLAKA_ROLES` (`:21-27`),
  `isCentralUser`, `isIllakaUser`, `userTenantId` (`:41-47`), `isBillingUser` (`:50-51`,
  includes `viewer`), `resolveScopedTenant` (`:58-65`, illaka forced to own tenant),
  `scopedRead` (`:68-76`), `scopedCreate` (`:80-85`), `scopedUpdate` (`:88-96`),
  `scopedDelete = scopedUpdate` (`:98`).
- `src/utilities/tenantScope.ts`: `assignTenant` (`beforeValidate` hook) hard-scopes illaka
  users to their own tenant, requires explicit tenant on create, forbids moving a row between
  tenants on update (`TENANT_REQUIRED_MESSAGE`).
- `src/utilities/accountingEntity.ts`: `resolveAccountingEntityId` (`:9-32`, branch→parent,
  parent→itself) and `resolveUserAccountingEntityId` (`:37-45`, first tenant membership).
- `src/utilities/tenantIntegrity.ts`: `assertAccountsBelongToTenant` throws when journal/
  document lines reference GL accounts that are missing or owned by another tenant.

### 4.2 Per-collection matrix (as configured)

| Collection | Create | Read | Update | Delete |
|---|---|---|---|---|
| `gl-accounts` | scopedCreate (central any; illaka own tenant) | scopedRead (central all; illaka/viewer own tenant or NULL) | scopedUpdate (central all; illaka own tenant) | scopedDelete (= scopedUpdate) |
| `account-groups` | scopedCreate | `isBillingUser` (all rows, all tenants) | **scopedCreate** (central any; illaka boolean own-tenant check only) | **scopedCreate** |
| `coa-template-accounts` | super-admin | super-admin \| admin (all rows) | super-admin | super-admin |
| `coa-template-groups` | super-admin | super-admin \| admin (all rows) | super-admin | super-admin |
| `account-mappings` | central, parentTenant = own entity | central own entity; illaka/viewer own tenant | central, doc parentTenant = own entity | same as update |

### 4.3 Verified access-control anomalies (explicit, per Lead checklist item 1/5)

1. **`account-groups` update/delete cross-tenant hole — VERIFIED.**
   `read` is `isBillingUser` (`AccountGroups/index.ts:36`) so **every** billing user of any
   tenant can read **all** groups including other tenants' and global (`tenant = NULL`) ones.
   `update` and `delete` are wired to `scopedCreate` (`:37-38`), whose semantics are
   `central ⇒ true; illaka ⇒ Boolean(userTenantId(user)); else false`
   (`tenantScoped.ts:80-85`). It returns a **boolean**, so Payload applies **no where-clause
   filter**: any illaka billing user who can supply a group `id` may update or hard-delete
   that row regardless of `tenant` (including groups owned by another parent, and the 26
   global groups). This is logged as `COA-005` in `04-problem-risk-register.md`. Consequence
   for the data model: `account-groups.tenant` is not a security boundary today.
2. **Templates are role-only, not ownership-scoped — VERIFIED.** `coa-template-accounts`
   and `coa-template-groups` grant super-admin writes and super-admin/admin reads
   (`CoaTemplateAccounts/index.ts:31-36`, `CoaTemplateGroups/index.ts:16-21`). There is no
   `tenant`/`parentTenant` predicate and no `assignTenant` hook on either collection, so an
   `admin` can read every parent's templates and a super-admin can write orphan/NULL-tenant
   templates (39 exist in the DB).
3. **Mappings do not validate template ownership — VERIFIED.** See §2.5; this is `COA-012`
   in the risk register. The only tenant checks are source-tenant-belongs-to-parent and the
   parent-scope source rule.
4. **`gl-accounts` read includes `tenant = NULL`** (`scopedRead:73`), but `gl_accounts.tenant`
   is required in the config (`:1119-1123`) and nullable only at the physical level, so the
   NULL clause is currently moot for GL accounts.

---

## 5. Validation & integrity layer inventory

| Utility | Key exports / lines | What it enforces | What it does **not** enforce |
|---|---|---|---|
| `src/utilities/accountingValidation.ts` (482 lines) | `validateAccountData` (`:58`), `validateOpeningBatch` (`:263`), `mergeResults` (`:49`) | Required name/code/type; duplicate code (ACCT-003); child-type compatibility (`isCompatibleChildType`, same type only); normal-balance defaulting | Group/tenant consistency; DB race uniqueness (delegated to DB index); classification completeness beyond section/statement agreement |
| `src/utilities/accountIntegrity.ts` (294 lines) | `ACCOUNT_REFERENCES` (`:22-47`), `ACTIVITY_COLLECTIONS` (`:50-55`), `PROTECTED_ACCOUNT_FIELDS` (`:58-68`), `isSystemAccount` (`:196-204`), `assertAccountDeletable` (`:216-242`), `assertAccountUpdateAllowed` (`:249-294`) | Delete blocked by children/usage/defaults/system; protected fields frozen once activity exists; system accounts cannot be deactivated | Does not protect `statementSection` or `closingRole` (deliberate, see `Accounts/index.ts:1020-1023`); activity is only `journal-entries`, `opening-balances`, `documents`, `bank-statements` (`:50-55`) |
| `src/utilities/accountMappingValidation.ts` (127 lines) | `computeMappingValidation` (`:16-60`), `isMappingActivatable` (`:67-77`), `revalidateMappingsForAccount` (`:97-105`), `revalidateMappingsForTemplate` (`:119-127`) | Type/statement/normalBalance/currency/section/contra compatibility + template active; writes `validation` flags | Template tenant ownership; source-account tenant ownership; no atomicity — revalidation errors are swallowed by callers |
| `src/utilities/journalValidation.ts` (65 lines) | `validateJournalLines` (`:6-64`) | ≥1 line, account present, non-negative, one side per line, debits = credits (±0.001) | Account `status`, `active`, `postingAllowed`, `allowManualPosting`, `controlAccount`, parent-ness — **no posting-eligibility gate** (`COA-002`) |
| `src/utilities/statementSections.ts` (456 lines) | `StatementSection` 16 values (`:12-28`), `BALANCE_SHEET_SECTIONS` (`:35-45`), `PNL_SECTIONS` (`:47-55`), `SECTION_META` (`:79`), `validateSectionForStatement` (`:263`), `statementSectionOptions` (`:453`) | Section ↔ financialStatement consistency; section metadata (default type, normal balance, contra, equity/closing role) | Section completeness; does not require a section |
| `src/utilities/statementClassification.ts` (662 lines) | `classifyAccount` (`:261`), `planStatementSectionBackfill` (`:504`), `applyStatementSectionBackfill` (`:595`), `canonicalTemplateSections` (`:654`) | Deterministic section inference from code/name/type; dry-run plan vs apply | Never guesses when ambiguous (leaves NULL by design) |
| `src/utilities/statementTemplateSeeding.ts` (123 lines) | `canonicalTemplateData` (`:29`), `seedStatementTemplatesForParent` (`:61-98`), `seedStatementTemplatesForAllParents` (`:101-121`) | Idempotent canonical `STMT-*` templates per parent (16 canonical rows, `statementSections.ts:305-451`) | Does not create `coa-template-groups`; does not create GL accounts |
| `src/utilities/tenantIntegrity.ts` (85 lines) | `assertAccountsBelongToTenant` | Line-account tenant ownership for journal/documents | Parent-vs-branch legality (branch posting to parent account is allowed if same entity) |
| `src/utilities/consolidatedTrialBalance.ts` | `computeConsolidatedTrialBalance` (`:28`) | Consolidation uses active mappings → template (`:168-178`, `:218-226`) | Mappings whose template is unclassified degrade to account classification |
| `src/utilities/consolidatedFinancialStatements.ts` | `computeConsolidatedProfitLoss` (`:1130`), `computeConsolidatedBalanceSheet` (`:1189`) | Section resolution: mapping→template section first, else account section (`:747-798`, `:922`) | — |
| `src/utilities/billingSettings.ts`, `src/globals/BillingSettings.ts` | default-account fields (`:342`, `:429`) | Default posting roles used by documents/payroll | **Global, not per tenant** — no `tenant` field on the global |

---

## 6. Lifecycle & protection inventory

**GL account**

1. Create: access-scoped; `assignTenant` forces branch tenant; `validateAccount` validates
   fields/code/parent; DB unique `(tenant, code)`.
2. Use: referenced by journal lines, opening balances, documents, bank statements, tax types,
   items, parties, payroll (list at `accountIntegrity.ts:22-47`).
3. Update: protected-field freeze after activity (`code`, `type`, `group`, `parent`, `class`,
   `normalBalance`, `financialStatement`, `postingAllowed`, `controlAccount` —
   `accountIntegrity.ts:58-68`); system accounts (isSystem or billing-settings default) can
   only have descriptive fields changed and cannot be deactivated (`:269-294`).
4. Deactivate: `status` inactive/blocked/archived, or `active=false`; no server rule prevents
   posting to inactive accounts (`COA-002`).
5. Delete: blocked by references, billing-settings defaults, or `isSystem`
   (`assertAccountDeletable:216-242`); no soft delete is implemented (`deletedAt` field exists
   but nothing writes it — UNVERIFIED usage; repo grep shows no writer).
6. Year-end: `FiscalYears` `POST /:id/close` closes nominal accounts and carries balance-sheet
   balances (`src/collections/FiscalYears/index.ts:228-360`); depends on `closingRole`
   configuration (currently 0 accounts have a closing role → `COA-001`).

**Account group**: create (auto code/level) → reference by accounts → delete only when no
child groups/accounts (`AccountGroups/index.ts:43-67`); no status field; update/delete access
anomaly above.

**Template account**: create by super-admin (auto code, level, section check) → optionally
mapped → delete by super-admin with no reference guard (mappings pointing at it are only
re-validated best-effort via `afterChange`); templates have no clone-into-GL working path
(`clone-from-parent` broken).

**Template group**: super-admin CRUD only; no delete guard; currently unused (0 rows).

**Mapping**: create/update by central (validation on activation) → used by consolidated
reports and `/unmapped` → delete by central. Duplicate-active prevented in hook and by partial
unique index. Inactive mappings are retained.

---

## 7. Provisioning / seeding / branch-creation behaviour (per Lead checklist item 3)

There is **no single provisioning path**. Full matrix:

| Path | Trigger / auth | Scope | What it writes | Idempotency key | Evidence |
|---|---|---|---|---|---|
| `POST /data-ops/seed-demo` (`chartOnly` or full) | billing user; central must pass tenant | one tenant | up to **172 for-profit** or **213 non-profit** GL accounts + 9 groups (`groupsFor`/`accountsFor`, `DataOps/index.ts:197-221`, `:413`, `:646-652`), plus defaults/tax/parties/items/vouchers/members/FY | per (tenant, account code); per (tenant, group code) then global group fallback (`:713-749`) | `:713-816`, `:1151-1230` |
| `POST /gl-accounts/seed-defaults` | super-admin | explicit tenant | ~19 accounts with codes 1001/1002/1101/… | per (tenant, code) | `Accounts/index.ts:228-357` |
| `POST /account-groups/seed-defaults` | super-admin | **global** (`tenant` omitted) | up to 33 groups, all `tenant = NULL` | per code **only** → effectively once globally | `AccountGroups/index.ts:164-235` |
| `POST /coa-template-accounts/seed-statement-templates` | super-admin | parent (or all parents) | 16 canonical `STMT-*` template accounts per parent | per (parent, code) | `statementTemplateSeeding.ts:61-121` |
| `scripts/seed-local.ts` | CLI `SEED_LOCAL=true` | all tenants | `scripts/seeds/chart-of-accounts.json` → **16 heading accounts** + tenants + fiscal years + users | per (code, tenant) | `scripts/seed-local.ts:67-90` |
| `scripts/seed-accounting.sql` | CLI psql | explicit | raw SQL account inserts | SQL `ON CONFLICT`? **UNVERIFIED** — not executed | file present |
| Migration backfills | `payload migrate` | phase-specific | mapping seed from `gl_accounts.source_template_account_id` (`20261205_120000_account_mappings.ts:43-…`); canonical template forks/seeds (`20261209…` + `phase531DataMigration.ts:75-93`, `:118`) | SQL guards / `IF NOT EXISTS` | see §8 |
| `scripts/phase531/*` | operator CLI | tenant sets | statement-section data backfill, contra correction, readiness report | dry-run then apply | `scripts/phase531/{apply-data-migration,backfill-statement-sections,correct-contra-classifications,readiness-check}.ts` |
| Manual UI POST/PATCH | billing/central users | own tenant (GL/account groups) | single rows | — | `apps/billing/src/pages/Accounts.tsx:369-390`, `CoaSetupModal.tsx:88-150` |

**Branch creation does not provision a chart.** `Tenants` `beforeValidate` only *requires* the
parent to already have ≥1 account group and ≥1 GL account before a child can be created
(`src/collections/Tenants/index.ts:159-183`); no hook copies groups, accounts, templates, or
mappings to the child. The `accountGroupsConfigured` / `chartOfAccountsConfigured` /
`fiscalYearConfigured` flags on `tenants` (`:383`, `:392`, `:401`) are declared but never
written by server code (repo-wide grep; only read by UI: `CompanyCard.tsx`,
`AccountingReadyField.tsx`, `companyService.ts`). Consequence: every branch starts empty and
its chart comes from one of the divergent seed paths above, invoked manually or by DataOps.

**Divergences that matter**

1. Three different account catalogs: `scripts/seeds/chart-of-accounts.json` (16 headings,
   `postingAllowed: false` roots), `DataOps` inline `FOR_PROFIT_ACCOUNTS` (172) /
   `NON_PROFIT_ACCOUNTS` (213) with numeric group codes 1–9, and `Accounts.seed-defaults`
   (~19 accounts with 4-digit codes + **named** groups). The DB reflects all three shapes.
2. Group seeds are incompatible: `AccountGroups.seed-defaults` creates global groups named
   "Cash & Cash Equivalents" etc.; `DataOps` creates per-tenant groups with codes "1"–"9".
   `/gl-accounts/seed-defaults` and `/gl-accounts/import` resolve groups **by name with no
   tenant filter** (`Accounts/index.ts:306-319`, `:627-638`), so a branch's account can be
   attached to another tenant's (or a global) group.
3. `ensureDefaults` (`DataOps/index.ts:818-859`) maps account **codes** to the **global**
   billing-settings default-account fields with `payload.find({code})` and **no tenant
   filter** — first matching account across any tenant wins, and the resulting defaults are
   global (single `billing-settings` global), so one tenant's chart supplies every tenant's
   default posting accounts. This is a cross-tenant contamination risk (not in the current
   04 register; see §11 note).
4. `ensureChart` passes `draft: true` to `payload.create` (`DataOps/index.ts:809`) for a
   collection without drafts configured — observed effect is unverified; treat as suspect.
5. `seed-local`'s 16-account chart creates no groups at all (JSON rows carry no `group`), so
   those tenants have GL accounts with no group reference (DB: tenants 1/2/8).

---

## 8. Migration inventory (COA-relevant, in order)

All register in `src/migrations/index.ts`. **None were executed by this audit.**

| Migration | Purpose (source-verified) |
|---|---|
| `20260818_p1_illaka.ts` | Introduces tenant columns and the `C00` central row; backfills `tenant_id = C00` on existing accounting tables |
| `20261115_gl_accounts_normal_balance.ts` | Adds `normal_balance` to `gl_accounts` |
| `20261116_100000_coa_opening_balance_columns.ts` | Adds `gl_accounts.parent_id/level/normal_balance` + opening-balance workflow columns |
| `20261117_100000_coa_account_master_fields.ts` | Account master fields (`class`, `status`, posting/control flags, `currency_code`, `effective_from`, `source_template_account_id`, …) |
| `20261117_120000_account_groups_level.ts` | Adds `level` to `account_groups` |
| `20261130_120000_coa_integrity.ts` | Integrity/index changes for COA |
| `20261201_080000_coa_templates.ts` | `payload.createCollection` for **`coa-template-groups` only** (despite the name; `:3-38`), with `tenant` required (`:24`) |
| `20261201_120000_fiscal_year_parent_ownership.ts` | Fiscal years become parent-owned |
| `20261205_120000_account_mappings.ts` | Creates `account_mappings` (`:13-27`), indexes (`:29-33`), partial unique active index (`:35`), **seeds mappings** from `gl_accounts.source_template_account_id` joined to tenants with `source='template-generated'` (`:43-…`) |
| `20261208_120000_coa_template_financial_columns.ts` | Adds `financial_statement`/`normal_balance`/`currency_code`/`is_system`/`active`/`sort_order` to `coa_template_accounts` |
| `20261209_120000_phase531_classification_foundation.ts` | Adds `statement_section` to `gl_accounts` + `coa_template_accounts`, four `validation_*` booleans to mappings; forks legacy/global and cross-parent templates into the mapping's parent entity and seeds canonical templates per parent (`:29-36`, SQL in `phase531DataMigration.ts:40-120`) |
| `20261204_120000_year_end_closing.ts` (+ `_hardening`, `_idempotency`) | Closing batches / year-end closing storage consumed by `FiscalYears /:id/close` |
| `20261206_120000_opening_balance_provenance.ts` (+ `_corrective`) | Opening-balance provenance fields |
| `scripts/phase531/backfill-statement-sections.ts` | Operator backfill (dry-run first) for `statement_section` |
| `scripts/phase531/apply-data-migration.ts` | Applies the phase531 data SQL with checks |
| `scripts/phase531/correct-contra-classifications.ts` | Contra classification correction |
| `scripts/phase531/readiness-check.ts` | Readiness report (closing/classification) |

Uncertainty: `coa_template_accounts` and `coa_template_groups` physical tables also exist via
Payload dev-push history; `20261201_080000` only creates the groups collection. Whether a
fresh deployment creates `coa_template_accounts` through a migration or only through `push`
is **UNVERIFIED** (see 02 §12).

---

## 9. Backend consumers of COA data

- **Journal entries** (`src/collections/JournalEntries/index.ts`, 1485 lines): access scoped
  (`:89-95`); endpoints `/trial-balance` (`:97`), `/consolidated-trial-balance` (`:170`),
  `/consolidated-profit-loss` (`:200`), `/consolidated-balance-sheet` (`:236`), `/ledger`
  (`:270`), `/profit-loss` (`:383`), `/balance-sheet` (`:485`), `/daybook` (`:680`),
  `/transfers` (`:837`), `/transfers/:ref/void` (`:956`), `/:id/void` (`:1061`),
  `/:id/reopen` (`:1094`). Consolidated endpoints are central-only (`:175-242`). Hooks:
  `assignTenant`; parent-owned FY persistence/guards (`:1127-1175`); line balance validation
  (`:1152-1166`); `assertAccountsBelongToTenant` (`:1167-1175`); closed-year/freeze checks
  (`:1210-1305`). No posting-eligibility check (COA-002).
- **Fiscal years** (`src/collections/FiscalYears/index.ts`): parent-owned (`:58`, `:137`);
  close endpoint (`:228`) zeroes nominal accounts and carries BS balances, requiring
  `closingRole` configuration.
- **Documents/vouchers, OpeningBalances, BankStatements, TaxTypes, Items, Parties, Payroll**:
  all reference `gl-accounts` and are covered by delete-protection (`accountIntegrity.ts:22-47`).
- **DataOps** (`DataOps/index.ts`, 1350 lines): `/cleanup` (`:1120`), `/seed-demo` (`:1151`),
  `/reset` (`:1255`); seed helpers `ensureAccountGroups` (`:713`), `ensureChart` (`:751`),
  `ensureDefaults` (`:818`), `ensureSeedTaxTypes` (`:687`), `ensureMembershipTypes` (`:864`),
  `ensureMembers` (`:892`), `ensureFiscalYear` (`:928`), `ensureSeedParties` (`:960`),
  `ensureSeedItems` (`:994`), `seedDraftVouchers` (`:1026`).
- **Tenants** (`src/collections/Tenants/index.ts`): parent/branch hierarchy guards
  (`:97-117`, `:140-183`), setup flags (`:383`, `:392`, `:401`) — declared, never written by
  server code.
- **Reports**: consolidated statements consume `account-mappings` → `coa-template-accounts` →
  `statement_section` (`consolidatedTrialBalance.ts:168-226`;
  `consolidatedFinancialStatements.ts:713-798`, `:922`), falling back to the account's own
  `statement_section`.

---

## 10. UI consumers (reference only — see 03)

`apps/billing/src/pages/Accounts.tsx` (list/create/update/delete GL accounts and groups,
`/data-ops/seed-demo` at `:220`, import at `:660`), `AccountMappings.tsx` (lists
`gl-accounts` + `coa-template-accounts`, `:48-49`), `components/AccountFormModal.tsx`,
`components/AccountGroupModal.tsx`, `components/CoaSetupModal.tsx` (standard/custom/templates
tabs; `POST /account-groups` `:123`, PATCH `:144`, `POST /coa-template-groups` at `:73` and
`:452` — the latter sends an **empty body** and is a super-admin stub, and the template tab's
"Create Account" button is `alert("Feature coming soon")`), `components/SetupWizard.tsx`
(seed steps / `runSeedSelective`), `lib/setup.tsx:90`, `lib/dataOps.ts`,
`lib/excel/entities.ts`, `lib/importExport.ts`, `lib/api.ts` (collection label/list map
`:15-16`, `:75-77`), `lib/ai/*`.

---

## 11. Findings hand-off (does not replace 04)

| Verified here | Risk-register ID |
|---|---|
| Account-group update/delete via `scopedCreate` (cross-tenant) | `COA-005` |
| No posting-eligibility gate on journal lines | `COA-002` |
| `clone-from-parent` broken (`{docs}` misuse, wrong group relation, no classification copy) | `COA-010` |
| Mapping validation ignores template/account ownership | `COA-012` |
| No DB constraints on parent/group/template graphs; only unique (tenant, code) | `COA-016` |
| Classification gaps: 58 section-null GL accounts, 520 `financial_statement` null, all 627 `closing_role = none` | `COA-001`, `COA-013` |
| 22 cross-tenant `gl_accounts.parent` links | `COA-004` |
| Seed paths divergent; branch creation has no provisioning | `COA-015` |
| Template tables effectively unused (`coa_template_groups` 0 rows, 0/108 accounts assigned to a template group) | `COA-015`, `COA-018` |
| Additional: `ensureDefaults` global cross-tenant default hijack; `/seed-defaults` and `/import` resolve groups by name across tenants; `resolveParentId` dead code | not yet in 04 (candidate entries) |

---

## 12. Verified DB snapshot used in this document

Local dev DB (`syasyah`), read-only queries, 2026-12-02:

| Fact | Value | Query source |
|---|---|---|
| GL accounts | 627 | `SELECT count(*) FROM gl_accounts` |
| `gl_accounts.statement_section IS NULL` | 58 | `count(*) filter (...)` |
| `gl_accounts.financial_statement IS NULL` | 520 | idem |
| `gl_accounts.closing_role = 'none'` (or NULL) | 627 | idem |
| `gl_accounts.active = false` | 0 | idem |
| `gl_accounts.posting_allowed = false` | 30 | idem |
| GL accounts created from a template (`source_template_account_id`) | 16 | idem |
| Account groups | 61 | `SELECT count(*) FROM account_groups` |
| Groups with `parent_id IS NULL` / `level = 0` | 61 / 61 | `count(*) filter (...)` |
| Groups with `tenant_id IS NULL` (global) | 26 | idem |
| Template accounts | 108 | `SELECT count(*) FROM coa_template_accounts` |
| Template accounts with `tenant_id IS NULL` | 39 | idem |
| Template accounts unclassified (`statement_section IS NULL`) | 40 | idem |
| Template accounts assigned to a template group | 0 of 108 | `parent_template_group_id IS NOT NULL` |
| Template groups | 0 | `SELECT count(*) FROM coa_template_groups` |
| Account mappings | 26 (25 active, 1 inactive) | `SELECT status, count(*) … GROUP BY 1` |
| Mappings whose template belongs to a different tenant than `parentTenant` | 14 of 26 | join `account_mappings` → `coa_template_accounts` |
| Mappings whose source account tenant ≠ `sourceTenant` | 0 | join `gl_accounts` |
| Cross-tenant GL `parent` links | 22 | self-join on `parent_id` |
| Unique index on GL accounts | `tenant_code_idx (tenant_id, code)` | `pg_indexes` |
| Tenants | 30 | `SELECT count(*) FROM tenants` |

Per-tenant GL shapes observed: 16-account heading charts (tenants 1, 2, 8), 172/173-account
for-profit charts (tenants 3, 10, 11) and mixed small charts (41-45, 157-160, 191-200). This
is direct evidence of the divergent seed paths in §7.

---

## 13. Not verified / limitations

1. No runtime calls were made; endpoint behaviour beyond handler reading is INFERRED except
   where a DB shape proves it (e.g. broken clone endpoint is a code-path certainty).
2. `draft: true` in `ensureChart` — effect on a non-versioned collection unverified.
3. `scripts/seed-accounting.sql` contents/guards were not executed (read-only audit).
4. Payload's exact argument shape for `findByID` (`doc` vs `{docs}`) is treated as the
   documented behaviour; the clone handler's own code confirms it expects `{docs}`.
5. UI-side state and the SPA's POST payloads are documented in 03, not re-derived here.
